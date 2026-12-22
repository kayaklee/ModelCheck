import type {
  AntiDegradationSummary,
  ApiFormat,
  AuditPreset,
  AuthenticityReport,
  AuthenticityVerdict,
  FingerprintSampleRecord,
  ForensicsSignalSummary,
  HarnessName,
  NormalizedUsage,
  PromptInjectionReport,
  TokenizerProbeSummary,
} from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import { executeHarnessPrompt } from '../harness/runner.js';
import { pickText, type ReportLocale } from '../locale.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';
import { generateFingerprintChallenges, minimumValidNumbers } from './challenges.js';
import { analyzeWithDubias, parseNumbers } from './dubias-core.js';
import { analyzeWithModelTraceOpenSet } from './modeltrace-v6.js';
import { modelsMatchLoosely } from './expected-model.js';
import { runTokenizerProbe } from './tokenizer-probe.js';
import { runPromptInjectionProbe } from './prompt-injection.js';
import {
  defaultRoundsForPreset,
  runAntiDegradationSuite,
  suiteNameForPreset,
} from '../intelligence/anti-degradation.js';

export interface RunAuthenticityOptions {
  baseUrl?: string;
  apiKey?: string;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  locale?: ReportLocale;
  model: string;
  format: ApiFormat;
  reasoningEffort?: string;
  runFingerprint: boolean;
  runTokenizer: boolean;
  runPromptInjection?: boolean;
  runAntiDegradation: boolean;
  antiDegradationPreset?: AuditPreset;
  quickAntiDegradation?: boolean;
  antiDegradationRounds?: number;
  /** Forensics signals already collected from protocol probes (thinking signature tamper, drop-thinking, etc.) */
  protocolForensics?: Partial<ForensicsSignalSummary>;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onProgress?: (phase: 'fingerprint' | 'tokenizer' | 'prompt_injection' | 'anti_degradation', message: string) => void;
}

function buildFingerprintPayload(
  format: ApiFormat,
  model: string,
  prompt: string,
  effort?: string,
): { headers: Record<string, string>; body: unknown } {
  if (format === 'anthropic') {
    const body: Record<string, unknown> = {
      model,
      max_tokens: 4096,
      stream: true,
      messages: [{ role: 'user', content: prompt }],
    };
    if (effort && effort !== 'default' && effort !== 'none') {
      body.thinking = { type: 'adaptive' };
      body.output_config = { effort };
    }
    return {
      headers: { 'anthropic-version': '2023-06-01', Accept: 'text/event-stream' },
      body,
    };
  }
  if (format === 'responses') {
    const body: Record<string, unknown> = {
      model,
      input: [{ role: 'user', content: prompt }],
      stream: true,
      store: false,
    };
    if (effort && effort !== 'default') body.reasoning = { effort };
    return { headers: { Accept: 'text/event-stream' }, body };
  }
  if (format === 'gemini') {
    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
    };
    if (effort && effort !== 'default') {
      body.generationConfig = { thinkingConfig: { thinkingLevel: effort.toUpperCase() } };
    }
    return { headers: { Accept: 'text/event-stream' }, body };
  }
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content: prompt }],
    stream: true,
    stream_options: { include_usage: true },
  };
  if (effort && effort !== 'default') body.reasoning_effort = effort;
  return { headers: { Accept: 'text/event-stream' }, body };
}

export async function runAuthenticityAudit(opts: RunAuthenticityOptions): Promise<{
  report: AuthenticityReport;
  usageEntries: { module: string; success: boolean; usage?: NormalizedUsage }[];
}> {
  const locale: ReportLocale = opts.locale ?? 'zh';
  const isHarness = Boolean(opts.harness);
  const endpoints = !isHarness && opts.baseUrl ? resolveEndpoints(opts.baseUrl) : undefined;
  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (!isHarness && opts.apiKey) {
    if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
    else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
    else authHeaders.Authorization = `Bearer ${opts.apiKey}`;
  }

  const usageEntries: { module: string; success: boolean; usage?: NormalizedUsage }[] = [];
  const fingerprintSamples: FingerprintSampleRecord[] = [];
  const observedModels = new Set<string>(opts.protocolForensics?.reportedModelsObserved ?? []);
  const provenanceFields = new Set<string>(opts.protocolForensics?.provenanceFieldsFound ?? []);
  let proxyBufferingIncidents = opts.protocolForensics?.proxyBufferingIncidents ?? 0;

  let dubiasResult: AuthenticityReport['dubias'];
  let modelTraceResult: AuthenticityReport['modelTraceOpenSet'];

  // ---------- Layer 1: Active Behavioral Number Fingerprinting ----------
  if (opts.runFingerprint && !opts.signal?.aborted) {
    const streamUrl = endpoints ? endpointForFormat(endpoints, opts.format, opts.model, true) : '';
    const challenges = generateFingerprintChallenges(3);
    const usedLengths = challenges.map((c) => c.expectedCount);
    const validOutputs: { text: string; expectedCount: number }[] = [];

    // Run sequentially or with max 1 extra replacement retry so we don't overload upstream rate limits
    const queue = [...challenges];
    let replacementAttempts = 0;

    for (let i = 0; i < queue.length && validOutputs.length < 3; i += 1) {
      if (opts.signal?.aborted) break;
      const ch = queue[i];
      opts.onProgress?.(
        'fingerprint',
        pickText(
          locale,
          `指纹采样 ${i + 1}/3 (${ch.language}, 目标 ${ch.expectedCount} 个整数)...`,
          `Fingerprint sample ${i + 1}/3 (${ch.language}, target ${ch.expectedCount} ints)...`,
        ),
      );

      let capped = false;
      const onTextDelta = (accumulated: string) => {
        const completeNums = parseNumbers(accumulated.replace(/\d+$/, ''));
        if (completeNums.length >= ch.expectedCount) {
          capped = true;
          return true;
        }
        return false;
      };

      const res = opts.harness
        ? await executeHarnessPrompt({
            harness: opts.harness,
            binaryPath: opts.harnessBinaryPath,
            model: opts.model,
            prompt: ch.prompt,
            effort: opts.reasoningEffort,
            timeoutMs: Math.max(opts.timeoutMs ?? 90_000, 180_000),
            signal: opts.signal,
            usageGraceMs: 1500,
            onTextDelta,
          })
        : await (() => {
            const { headers, body } = buildFingerprintPayload(opts.format, opts.model, ch.prompt, opts.reasoningEffort);
            return executeInstrumentedRequest({
              method: 'POST',
              url: streamUrl,
              format: opts.format,
              headers: { ...authHeaders, ...headers },
              body,
              apiKeyToRedact: opts.apiKey,
              timeoutMs: Math.max(opts.timeoutMs ?? 90_000, 180_000),
              signal: opts.signal,
              usageGraceMs: 1500,
              onTextDelta,
            });
          })();

      usageEntries.push({ module: 'fingerprint', success: res.ok, usage: res.usage });
      if (res.provenance.reportedModel) observedModels.add(res.provenance.reportedModel);
      res.provenance.signalPaths.forEach((p) => provenanceFields.add(p.path));
      if (res.timing.proxyBufferingDetected) proxyBufferingIncidents += 1;

      const parsedNums = parseNumbers(res.text);
      const minRequired = minimumValidNumbers(ch.expectedCount);
      const accepted = res.ok && parsedNums.length >= minRequired;
      const normalizedText =
        parsedNums.length > ch.expectedCount
          ? parsedNums.slice(0, ch.expectedCount).join(', ')
          : res.text;

      fingerprintSamples.push({
        index: i + 1,
        challengeId: ch.id,
        expectedCount: ch.expectedCount,
        parsedCount: parsedNums.length,
        minimumRequired: minRequired,
        accepted,
        state: accepted ? (capped ? 'truncated' : 'complete') : 'failed',
        latencyMs: res.timing.totalMs,
        ttftMs: res.timing.ttftMs,
        tpotMs: res.timing.tpotMs,
        tokensPerSecond: res.timing.tokensPerSecond,
        responseModel: res.provenance.reportedModel,
        responseId: res.provenance.responseId,
        usage: res.usage,
        error: accepted ? undefined : res.error ?? `有效整数不足 (${parsedNums.length}/${minRequired})`,
        rawExcerpt: res.text.slice(0, 240),
      });

      if (accepted) {
        validOutputs.push({ text: normalizedText, expectedCount: ch.expectedCount });
      } else if (replacementAttempts < 1) {
        replacementAttempts += 1;
        const [replacement] = generateFingerprintChallenges(1, usedLengths);
        usedLengths.push(replacement.expectedCount);
        queue.push(replacement);
      }
    }

    const effectiveClaimedModel =
      opts.model === 'default' && observedModels.size > 0
        ? Array.from(observedModels)[0]
        : opts.model;
    if (validOutputs.length > 0) {
      opts.onProgress?.(
        'fingerprint',
        pickText(
          locale,
          `正在运行 Dubias (84 模型) + ModelTrace v6 开集归因计算...`,
          `Running Dubias (84-model) + ModelTrace v6 open-set attribution...`,
        ),
      );
      dubiasResult = analyzeWithDubias(validOutputs, effectiveClaimedModel);
      modelTraceResult = await analyzeWithModelTraceOpenSet(validOutputs, effectiveClaimedModel);
    }
  }

  // ---------- Layer 2: Adaptive Bayesian Tokenizer Probing ----------
  let tokenizerResult: TokenizerProbeSummary | undefined;
  if (opts.runTokenizer && !isHarness && opts.baseUrl && opts.apiKey && !opts.signal?.aborted) {
    opts.onProgress?.(
      'tokenizer',
      pickText(locale, '正在运行自适应贝叶斯分词器探针 (62 类分词器库)...', 'Running adaptive Bayesian tokenizer probe (62 classes)...'),
    );
    tokenizerResult = await runTokenizerProbe({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      model: opts.model,
      format: opts.format,
      maxProbes: 12,
      concurrency: 3,
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
      extraHeaders: opts.extraHeaders,
      onProgress: (_, msg) => opts.onProgress?.('tokenizer', msg),
    });
    usageEntries.push({
      module: 'tokenizer',
      success: tokenizerResult.status !== 'fail',
      usage: tokenizerResult.usage,
    });
  }

  // ---------- Layer 3B: Remote Extra Prompt Injection Forensics ----------
  let promptInjectionResult: PromptInjectionReport | undefined;
  if (opts.runPromptInjection && !opts.signal?.aborted) {
    promptInjectionResult = await runPromptInjectionProbe({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      harness: opts.harness,
      harnessBinaryPath: opts.harnessBinaryPath,
      locale,
      model: opts.model,
      format: opts.format,
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
      extraHeaders: opts.extraHeaders,
      onProgress: (msg) => opts.onProgress?.('prompt_injection', msg),
    });
    if (promptInjectionResult.usage.totalTokens > 0 || promptInjectionResult.usage.estimatedInputTokens > 0) {
      usageEntries.push({
        module: 'prompt_injection',
        success: promptInjectionResult.verdict !== 'inconclusive',
        usage: promptInjectionResult.usage,
      });
    }
  }

  // ---------- Layer 4: Frontier Industry + Dynamic v4 Anti-Degradation Battery ----------
  let antiDegradationResult: AntiDegradationSummary | undefined;
  if (opts.runAntiDegradation && !opts.signal?.aborted) {
    const degPreset: AuditPreset = opts.antiDegradationPreset ?? (opts.quickAntiDegradation ? 'quick' : 'standard');
    const plannedRounds = opts.antiDegradationRounds ?? defaultRoundsForPreset(degPreset);
    const suiteLabel = suiteNameForPreset(degPreset, locale);
    opts.onProgress?.(
      'anti_degradation',
      pickText(
        locale,
        `正在运行权威能力分级与防降智体检：${suiteLabel}（${plannedRounds} 轮独立 Session）...`,
        `Running tiered frontier capability & anti-degradation suite: ${suiteLabel} (${plannedRounds} independent session(s))...`,
      ),
    );
    const deg = await runAntiDegradationSuite({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      harness: opts.harness,
      harnessBinaryPath: opts.harnessBinaryPath,
      locale,
      model: opts.model,
      format: opts.format,
      preset: degPreset,
      quick: opts.quickAntiDegradation,
      rounds: plannedRounds,
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
      extraHeaders: opts.extraHeaders,
      onTaskComplete: (task, meta) =>
        opts.onProgress?.(
          'anti_degradation',
          pickText(
            locale,
            `能力体检 [Session ${meta.sessionIndex}/${meta.totalSessions} · ${task.name}]: ${task.score}/100`,
            `Capability check [Session ${meta.sessionIndex}/${meta.totalSessions} · ${task.name}]: ${task.score}/100`,
          ),
        ),
    });
    antiDegradationResult = deg.summary;
    deg.usages.forEach((u) => usageEntries.push({ module: 'anti_degradation', success: u.success, usage: u.usage }));
  }

  // ---------- Synthesize 4-Layer Composite Verdict ----------
  const reportedModelsObserved = Array.from(observedModels);
  const effectiveClaimed =
    opts.model === 'default' && reportedModelsObserved.length > 0 ? reportedModelsObserved[0] : opts.model;
  const modelEchoMatchesRequested =
    reportedModelsObserved.length === 0 ||
    opts.model === 'default' ||
    reportedModelsObserved.every((rep) => modelsMatchLoosely(effectiveClaimed, rep));

  const forensics: ForensicsSignalSummary = {
    reportedModelsObserved,
    modelEchoMatchesRequested,
    signatureIntegrityStatus: opts.protocolForensics?.signatureIntegrityStatus,
    signatureIntegrityDetail: opts.protocolForensics?.signatureIntegrityDetail,
    thinkingDropStatus: opts.protocolForensics?.thinkingDropStatus,
    thinkingDropDetail: opts.protocolForensics?.thinkingDropDetail,
    provenanceFieldsFound: Array.from(provenanceFields),
    proxyBufferingIncidents,
  };

  const synthesized = synthesizeAuthenticityVerdict({
    claimedModel: effectiveClaimed,
    locale,
    dubias: dubiasResult,
    modelTrace: modelTraceResult,
    tokenizer: tokenizerResult,
    promptInjection: promptInjectionResult,
    antiDegradation: antiDegradationResult,
    forensics,
  });

  return {
    report: {
      ...synthesized,
      protocolUsed: opts.format,
      fingerprintSamples,
      dubias: dubiasResult,
      modelTraceOpenSet: modelTraceResult,
      tokenizer: tokenizerResult,
      promptInjection: promptInjectionResult,
      antiDegradation: antiDegradationResult,
      forensics,
    },
    usageEntries,
  };
}

function synthesizeAuthenticityVerdict(input: {
  claimedModel: string;
  locale: ReportLocale;
  dubias?: AuthenticityReport['dubias'];
  modelTrace?: AuthenticityReport['modelTraceOpenSet'];
  tokenizer?: TokenizerProbeSummary;
  promptInjection?: PromptInjectionReport;
  antiDegradation?: AntiDegradationSummary;
  forensics: ForensicsSignalSummary;
}): {
  overallVerdict: AuthenticityVerdict;
  confidenceScore: number;
  summary: string;
  reasons: string[];
  warnings: string[];
} {
  const { locale } = input;
  const reasons: string[] = [];
  const warnings: string[] = [];

  if (!input.dubias && !input.tokenizer && !input.promptInjection && !input.antiDegradation) {
    return {
      overallVerdict: 'not_run',
      confidenceScore: 0,
      summary: pickText(locale, '未启用真实性与防降智检测模块。', 'Authenticity and anti-degradation modules were not enabled.'),
      reasons,
      warnings,
    };
  }

  let score = 70; // neutral baseline adjusted by hard evidence
  let hardSpoofEvidence = 0;
  let strongMatchEvidence = 0;

  // 1. Dubias 84-model fingerprint evidence
  if (input.dubias) {
    const d = input.dubias;
    if (d.decision === 'not_model') {
      hardSpoofEvidence += 2;
      score -= 45;
      warnings.push(
        pickText(
          locale,
          `数字指纹判定为非语言模型回答 (${d.evidenceReason})`,
          `Number fingerprint flagged output as non-LLM / synthetic sequence (${d.evidenceReason})`,
        ),
      );
    } else if (d.expectedMatch === 'match') {
      const pct = d.probability !== null ? `${(d.probability * 100).toFixed(1)}%` : pickText(locale, '排名第 1', 'Rank #1');
      strongMatchEvidence += d.probability !== null && d.probability >= 0.8 ? 2 : 1;
      score += d.probability !== null && d.probability >= 0.8 ? 22 : 14;
      reasons.push(
        pickText(
          locale,
          `Dubias 84 模型指纹匹配：最接近 ${d.predictionName}（${pct}），与声明型号一致。`,
          `Dubias 84-model fingerprint match: top candidate ${d.predictionName} (${pct}) matches claimed model.`,
        ),
      );
    } else if (d.expectedMatch === 'mismatch') {
      const pct = d.probability !== null ? `${(d.probability * 100).toFixed(1)}%` : pickText(locale, '排名第 1', 'Rank #1');
      hardSpoofEvidence += d.probability !== null && d.probability >= 0.75 ? 2 : 1;
      score -= d.probability !== null && d.probability >= 0.75 ? 45 : 30;
      warnings.push(
        pickText(
          locale,
          `Dubias 指纹偏离：声明 ${input.claimedModel}（期望 ${d.expectedCategory}），但实际输出最像 ${d.predictionName}（${pct}）。`,
          `Dubias fingerprint mismatch: claimed ${input.claimedModel} (expected ${d.expectedCategory}), but output best matches ${d.predictionName} (${pct}).`,
        ),
      );
    } else if (d.expectedMatch === 'unregistered') {
      reasons.push(
        pickText(
          locale,
          `声明模型 ${input.claimedModel} 未收录于 84 模型指纹库，库内最接近模型为 ${d.predictionName}。`,
          `Claimed model ${input.claimedModel} is not in the 84-model reference bank; nearest in-bank model is ${d.predictionName}.`,
        ),
      );
    } else {
      warnings.push(
        pickText(
          locale,
          `Dubias 指纹置信度不足（Top-1: ${d.predictionName}），无法仅凭数字指纹确认。`,
          `Dubias fingerprint confidence is insufficient (Top-1: ${d.predictionName}) for standalone attribution.`,
        ),
      );
    }
  }

  // 2. ModelTrace v6 open-set cross-check
  if (input.modelTrace && input.modelTrace.applicable) {
    const mt = input.modelTrace;
    if (mt.acceptedModel && mt.expectedCategory && mt.acceptedModel === mt.expectedCategory) {
      strongMatchEvidence += 1;
      score += 8;
      reasons.push(
        pickText(
          locale,
          `ModelTrace v6 开集检验通过：接受归因为 ${mt.acceptedModel}（p=${(mt.probability * 100).toFixed(1)}%，未知概率 ${(mt.unknownProbability * 100).toFixed(1)}%）。`,
          `ModelTrace v6 open-set check passed: attributed to ${mt.acceptedModel} (p=${(mt.probability * 100).toFixed(1)}%, unknown=${(mt.unknownProbability * 100).toFixed(1)}%).`,
        ),
      );
    } else if (mt.acceptedModel && mt.expectedCategory && mt.acceptedModel !== mt.expectedCategory) {
      hardSpoofEvidence += 1;
      score -= 20;
      warnings.push(
        pickText(
          locale,
          `ModelTrace v6 开集检验警报：显著归因到其他模型 ${mt.acceptedModel}（p=${(mt.probability * 100).toFixed(1)}%），而非 ${mt.expectedCategory}。`,
          `ModelTrace v6 open-set alert: strongly attributed to ${mt.acceptedModel} (p=${(mt.probability * 100).toFixed(1)}%) instead of ${mt.expectedCategory}.`,
        ),
      );
    } else if (mt.rejectReason || mt.rejectReasonZh) {
      reasons.push(
        pickText(
          locale,
          `ModelTrace v6 开集检验未达强接受阈值（${mt.rejectReasonZh ?? mt.rejectReason}，未知概率 ${(mt.unknownProbability * 100).toFixed(1)}%）。`,
          `ModelTrace v6 open-set did not reach strong acceptance (${mt.rejectReason ?? mt.rejectReasonZh}, unknown=${(mt.unknownProbability * 100).toFixed(1)}%).`,
        ),
      );
    }
  }

  // 3. Tokenizer Bayesian Probe evidence
  if (input.tokenizer) {
    const t = input.tokenizer;
    if (t.claimCheck?.status === 'consistent') {
      strongMatchEvidence += 1;
      score += 8;
      reasons.push(
        pickText(
          locale,
          `分词器探针一致：${t.verdictKind === 'unknown' ? '非开源专有分词器' : `${t.topClassSeries} (${t.topLab})`}，符合 ${t.claimCheck.vendor} 预期（后验 ${(t.claimCheck.probability * 100).toFixed(1)}%）。`,
          `Tokenizer probe consistent: ${t.verdictKind === 'unknown' ? 'proprietary/closed tokenizer' : `${t.topClassSeries} (${t.topLab})`}, matching ${t.claimCheck.vendor} (posterior ${(t.claimCheck.probability * 100).toFixed(1)}%).`,
        ),
      );
    } else if (t.claimCheck?.status === 'inconsistent') {
      hardSpoofEvidence += 2;
      score -= 35;
      warnings.push(
        pickText(
          locale,
          `分词器探针严重不一致！实际命中 ${t.topClassSeries ?? t.topClassId ?? '未知'}（${t.topLab ?? ''}），与声明模型预期分词器冲突（一致概率仅 ${(t.claimCheck.probability * 100).toFixed(1)}%）。`,
          `Tokenizer mismatch! Observed ${t.topClassSeries ?? t.topClassId ?? 'unknown'} (${t.topLab ?? ''}), conflicting with expected tokenizer (match prob ${(t.claimCheck.probability * 100).toFixed(1)}%).`,
        ),
      );
    }
    if (t.baselineDrift) {
      score -= 8;
      warnings.push(
        pickText(
          locale,
          `检测到输入基线 token 漂移 (${t.baselineTokens.join(' → ')})，上游可能存在动态隐式系统提示注入。`,
          `Input baseline token drift detected (${t.baselineTokens.join(' -> ')}), suggesting dynamic hidden system prompt injection.`,
        ),
      );
    }
    if ((t.estimatedHiddenOverheadTokens ?? 0) > 120) {
      score -= 6;
      warnings.push(
        pickText(
          locale,
          `空模板基线输入额外开销约 ${t.estimatedHiddenOverheadTokens} tokens，上游可能静默注入了隐藏 System Prompt。`,
          `Empty-wrapper baseline has ~${t.estimatedHiddenOverheadTokens} extra tokens of hidden system prompt overhead.`,
        ),
      );
    }
  }

  // 4. Cryptographic / Protocol Forensics
  if (!input.forensics.modelEchoMatchesRequested) {
    score -= 10;
    warnings.push(
      pickText(
        locale,
        `响应体回传模型名 (${input.forensics.reportedModelsObserved.join(', ')}) 与请求模型名 (${input.claimedModel}) 不一致。`,
        `Echoed model ID (${input.forensics.reportedModelsObserved.join(', ')}) differs from requested model (${input.claimedModel}).`,
      ),
    );
  }
  if (input.forensics.signatureIntegrityStatus === 'pass') {
    strongMatchEvidence += 1;
    score += 7;
    reasons.push(
      pickText(
        locale,
        'Thinking 签名篡改取证通过：上游严格校验签名并拒绝被篡改的 thinking block。',
        'Thinking signature tamper forensics passed: upstream strictly verified and rejected corrupted thinking signatures.',
      ),
    );
  } else if (input.forensics.signatureIntegrityStatus === 'fail') {
    hardSpoofEvidence += 1;
    score -= 22;
    warnings.push(
      pickText(
        locale,
        `Thinking 签名取证失败：${input.forensics.signatureIntegrityDetail ?? '篡改 signature 仍返回 HTTP 200，疑似思考块被丢弃或经非官方通道转译。'}`,
        `Thinking signature forensics failed: ${input.forensics.signatureIntegrityDetail ?? 'tampered signature returned HTTP 200 (possible thinking-block stripping or unofficial proxy).'}`,
      ),
    );
  }
  if (input.forensics.thinkingDropStatus === 'fail') {
    score -= 12;
    warnings.push(
      pickText(
        locale,
        `Thinking 回放计费异常：${input.forensics.thinkingDropDetail ?? '回放 thinking block 未增加输入 token，疑似上游静默丢弃思维链。'}`,
        `Thinking replay accounting anomaly: ${input.forensics.thinkingDropDetail ?? 'replaying thinking blocks did not affect input token accounting.'}`,
      ),
    );
  }
  if (input.forensics.proxyBufferingIncidents > 0) {
    warnings.push(
      pickText(
        locale,
        `检测到 ${input.forensics.proxyBufferingIncidents} 次疑似伪流式/代理缓冲现象（长回复在极短窗口或极少分片内突发吐完）。`,
        `Detected ${input.forensics.proxyBufferingIncidents} suspected proxy-buffered / fake SSE stream incident(s).`,
      ),
    );
  }

  // 4B. Remote Extra Prompt Injection Forensics
  if (input.promptInjection) {
    const pi = input.promptInjection;
    if (pi.verdict === 'confirmed') {
      score -= 12;
      warnings.push(pi.summary);
    } else if (pi.verdict === 'suspected') {
      score -= 5;
      warnings.push(pi.summary);
    } else if (pi.verdict === 'clean') {
      reasons.push(
        pickText(
          locale,
          `远端提示词注入检测干净：极简裸请求输入 ${pi.bareInputTokens.join('/') || '-'} tok、零幽灵工具、无第三方人设泄露，用户 System Prompt 正常生效。`,
          `Remote prompt-injection check clean: bare input ${pi.bareInputTokens.join('/') || '-'} tok, 0 phantom tools, no persona bleed, user system prompt honored.`,
        ),
      );
    } else if (pi.verdict === 'harness_expected') {
      reasons.push(pi.summary);
    }
  }

  // 5. Frontier Industry + Dynamic v4 Anti-Degradation Intelligence Battery
  if (input.antiDegradation) {
    const deg = input.antiDegradation;
    const tierNoteZh = deg.capabilityTier
      ? `（档位：${
          deg.capabilityTier === 'frontier'
            ? '旗舰 Frontier'
            : deg.capabilityTier === 'strong'
              ? '强力中杯 Strong'
              : deg.capabilityTier === 'lightweight'
                ? '轻量 Lightweight'
                : '降智/弱模型'
        }）`
      : '';
    const tierNoteEn = deg.capabilityTier ? ` (tier: ${deg.capabilityTier})` : '';
    const multiSessionNoteZh =
      deg.sessionCount > 1
        ? `（${deg.sessionCount} 轮独立 Session，降智概率 ${deg.degradationProbabilityPct}%，95% CI ${deg.sessionDegradationCi95[0]}%–${deg.sessionDegradationCi95[1]}%）`
        : '';
    const multiSessionNoteEn =
      deg.sessionCount > 1
        ? ` (${deg.sessionCount} independent sessions, degradation prob ${deg.degradationProbabilityPct}%, 95% CI ${deg.sessionDegradationCi95[0]}%–${deg.sessionDegradationCi95[1]}%)`
        : '';

    if (deg.intermittentDegradationDetected) {
      score -= 16;
      warnings.push(
        pickText(
          locale,
          `检测到跨独立 Session 间歇性/概率性降智：加权均值 ${deg.overallScore}/100，但 ${deg.degradedSessionCount}/${deg.sessionCount} 轮出现异常（降智概率 ${deg.degradationProbabilityPct}%，单轮得分波动 ${deg.minSessionScore}–${deg.maxSessionScore}），疑似混合池切流或动态缩减思考预算！`,
          `Intermittent / probabilistic degradation detected across independent sessions: weighted mean ${deg.overallScore}/100, ${deg.degradedSessionCount}/${deg.sessionCount} degraded (${deg.degradationProbabilityPct}% prob, spread ${deg.minSessionScore}–${deg.maxSessionScore})—suspected mixed-pool routing or dynamic reasoning throttling!`,
        ),
      );
      warnings.push(...deg.degradationFlags);
    } else if (deg.overallScore >= 70 && deg.degradationProbabilityPct === 0) {
      score += 8;
      reasons.push(
        pickText(
          locale,
          `前沿能力分级与防降智体检达旗舰档位：${deg.overallScore}/100${tierNoteZh}${multiSessionNoteZh}，通过 ${deg.passedCount}/${deg.totalCount} 组确定性基准评估，未检出降智。`,
          `Frontier capability & anti-degradation benchmark reached Frontier tier: ${deg.overallScore}/100${tierNoteEn}${multiSessionNoteEn} (${deg.passedCount}/${deg.totalCount} groups passed, zero degradation).`,
        ),
      );
    } else if (deg.overallScore >= 55 && deg.degradationProbabilityPct === 0) {
      score += 4;
      reasons.push(
        pickText(
          locale,
          `前沿能力分级与防降智体检达强力中杯档位：${deg.overallScore}/100${tierNoteZh}${multiSessionNoteZh}（通过 ${deg.passedCount}/${deg.totalCount} 组），动态防降智防线稳定。`,
          `Capability & anti-degradation benchmark reached Strong tier: ${deg.overallScore}/100${tierNoteEn}${multiSessionNoteEn} (${deg.passedCount}/${deg.totalCount} groups passed) with stable anti-degradation guards.`,
        ),
      );
      if (deg.degradationFlags.length > 0) warnings.push(...deg.degradationFlags);
    } else if (deg.overallScore >= 40) {
      score -= deg.degradationProbabilityPct >= 50 ? 12 : 6;
      warnings.push(
        pickText(
          locale,
          `能力分级与防降智体检落入轻量/偏弱档位：${deg.overallScore}/100${tierNoteZh}${multiSessionNoteZh}（通过 ${deg.passedCount}/${deg.totalCount} 组），如声明为旗舰模型请警惕推理预算受限或模型替身。`,
          `Capability & anti-degradation benchmark landed in Lightweight tier: ${deg.overallScore}/100${tierNoteEn}${multiSessionNoteEn} (${deg.passedCount}/${deg.totalCount} passed); if claiming a frontier model, inspect for throttled reasoning or substitution.`,
        ),
      );
      warnings.push(...deg.degradationFlags);
    } else {
      score -= 25;
      warnings.push(
        pickText(
          locale,
          `能力分级与防降智体检严重偏低：仅 ${deg.overallScore}/100${tierNoteZh}${multiSessionNoteZh}（通过 ${deg.passedCount}/${deg.totalCount} 组），疑似严重降智、强量化或被替换为低配小模型！`,
          `Capability & anti-degradation benchmark critically low: ${deg.overallScore}/100${tierNoteEn}${multiSessionNoteEn} (${deg.passedCount}/${deg.totalCount} passed); suspected heavy degradation, quantization, or lightweight model substitution!`,
        ),
      );
      warnings.push(...deg.degradationFlags);
    }
  }

  const confidenceScore = Math.max(0, Math.min(100, Math.round(score)));

  let overallVerdict: AuthenticityVerdict;
  if (hardSpoofEvidence >= 2) {
    overallVerdict = 'likely_spoofed';
  } else if (hardSpoofEvidence === 1) {
    overallVerdict = 'suspected_mismatch';
  } else if (input.dubias?.expectedMatch === 'unregistered' && strongMatchEvidence === 0) {
    overallVerdict = 'unregistered';
  } else if (strongMatchEvidence >= 2 && confidenceScore >= 82) {
    overallVerdict = 'verified_authentic';
  } else if (strongMatchEvidence >= 1 && confidenceScore >= 68) {
    overallVerdict = 'likely_authentic';
  } else {
    overallVerdict = 'uncertain';
  }

  const summaryMap: Record<AuthenticityVerdict, string> = {
    verified_authentic: pickText(
      locale,
      `多维交叉验证高度可信（${confidenceScore}/100）：数字行为指纹、分词器/协议取证及能力体检均符合 ${input.claimedModel}，未发现掺水或降智迹象。`,
      `High-confidence multi-layer verification (${confidenceScore}/100): behavioral fingerprint, forensics, and capability tests align with ${input.claimedModel} with no signs of spoofing or degradation.`,
    ),
    likely_authentic: pickText(
      locale,
      `基本符合预期模型 ${input.claimedModel}（${confidenceScore}/100），主要指标一致，建议结合告警明细持续抽检。`,
      `Likely authentic ${input.claimedModel} (${confidenceScore}/100): primary signals align; review any minor advisories below.`,
    ),
    suspected_mismatch: pickText(
      locale,
      `存在异常信号（${confidenceScore}/100）：部分核心证据与声明模型 ${input.claimedModel} 不符，疑似存在路由混用、参数阉割或降智。`,
      `Anomalous signals detected (${confidenceScore}/100): core evidence conflicts with claimed model ${input.claimedModel}; possible routing mix-up or degradation.`,
    ),
    likely_spoofed: pickText(
      locale,
      `高风险疑似偷换模型或严重掺水（${confidenceScore}/100）：多项独立指纹/分词器/取证信号与 ${input.claimedModel} 显著冲突！`,
      `High risk of model spoofing or severe degradation (${confidenceScore}/100): multiple independent signals contradict ${input.claimedModel}!`,
    ),
    uncertain: pickText(
      locale,
      `证据尚不足以给出强归因结论（${confidenceScore}/100），建议多轮抽检或补充协议取证。`,
      `Insufficient evidence for strong attribution (${confidenceScore}/100); run additional samples or full forensic checks.`,
    ),
    unregistered: pickText(
      locale,
      `模型 ${input.claimedModel} 未收录于默认数字指纹库，已给出最接近候选及能力体检评分（${confidenceScore}/100）。`,
      `Model ${input.claimedModel} is not in the bundled reference bank; nearest candidates and capability benchmark scores are reported (${confidenceScore}/100).`,
    ),
    not_run: pickText(locale, '未运行真实性检测。', 'Authenticity verification was not run.'),
  };

  return {
    overallVerdict,
    confidenceScore,
    summary: summaryMap[overallVerdict],
    reasons,
    warnings,
  };
}
