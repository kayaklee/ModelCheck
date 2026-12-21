import type {
  AntiDegradationSummary,
  ApiFormat,
  AuthenticityReport,
  AuthenticityVerdict,
  FingerprintSampleRecord,
  ForensicsSignalSummary,
  NormalizedUsage,
  TokenizerProbeSummary,
} from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';
import { generateFingerprintChallenges, minimumValidNumbers } from './challenges.js';
import { analyzeWithDubias, parseNumbers } from './dubias-core.js';
import { analyzeWithModelTraceOpenSet } from './modeltrace-v6.js';
import { modelsMatchLoosely } from './expected-model.js';
import { runTokenizerProbe } from './tokenizer-probe.js';
import { runAntiDegradationSuite } from '../intelligence/anti-degradation.js';

export interface RunAuthenticityOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  format: ApiFormat;
  reasoningEffort?: string;
  runFingerprint: boolean;
  runTokenizer: boolean;
  runAntiDegradation: boolean;
  quickAntiDegradation?: boolean;
  /** Forensics signals already collected from protocol probes (thinking signature tamper, drop-thinking, etc.) */
  protocolForensics?: Partial<ForensicsSignalSummary>;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onProgress?: (phase: 'fingerprint' | 'tokenizer' | 'anti_degradation', message: string) => void;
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
  const endpoints = resolveEndpoints(opts.baseUrl);
  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
  else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
  else authHeaders.Authorization = `Bearer ${opts.apiKey}`;

  const usageEntries: { module: string; success: boolean; usage?: NormalizedUsage }[] = [];
  const fingerprintSamples: FingerprintSampleRecord[] = [];
  const observedModels = new Set<string>(opts.protocolForensics?.reportedModelsObserved ?? []);
  const provenanceFields = new Set<string>(opts.protocolForensics?.provenanceFieldsFound ?? []);
  let proxyBufferingIncidents = opts.protocolForensics?.proxyBufferingIncidents ?? 0;

  let dubiasResult: AuthenticityReport['dubias'];
  let modelTraceResult: AuthenticityReport['modelTraceOpenSet'];

  // ---------- Layer 1: Active Behavioral Number Fingerprinting ----------
  if (opts.runFingerprint && !opts.signal?.aborted) {
    const streamUrl = endpointForFormat(endpoints, opts.format, opts.model, true);
    const challenges = generateFingerprintChallenges(3);
    const usedLengths = challenges.map((c) => c.expectedCount);
    const validOutputs: { text: string; expectedCount: number }[] = [];

    // Run sequentially or with max 1 extra replacement retry so we don't overload upstream rate limits
    const queue = [...challenges];
    let replacementAttempts = 0;

    for (let i = 0; i < queue.length && validOutputs.length < 3; i += 1) {
      if (opts.signal?.aborted) break;
      const ch = queue[i];
      opts.onProgress?.('fingerprint', `指纹采样 ${i + 1}/3 (${ch.language}, 目标 ${ch.expectedCount} 个整数)...`);

      const { headers, body } = buildFingerprintPayload(opts.format, opts.model, ch.prompt, opts.reasoningEffort);
      let capped = false;
      const res = await executeInstrumentedRequest({
        method: 'POST',
        url: streamUrl,
        format: opts.format,
        headers: { ...authHeaders, ...headers },
        body,
        apiKeyToRedact: opts.apiKey,
        timeoutMs: Math.max(opts.timeoutMs ?? 90_000, 180_000),
        signal: opts.signal,
        usageGraceMs: 1500,
        onTextDelta: (accumulated) => {
          const completeNums = parseNumbers(accumulated.replace(/\d+$/, ''));
          if (completeNums.length >= ch.expectedCount) {
            capped = true;
            return true;
          }
          return false;
        },
      });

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

    if (validOutputs.length > 0) {
      opts.onProgress?.('fingerprint', `正在运行 Dubias (84 模型) + ModelTrace v6 开集归因计算...`);
      dubiasResult = analyzeWithDubias(validOutputs, opts.model);
      modelTraceResult = await analyzeWithModelTraceOpenSet(validOutputs, opts.model);
    }
  }

  // ---------- Layer 2: Adaptive Bayesian Tokenizer Probing ----------
  let tokenizerResult: TokenizerProbeSummary | undefined;
  if (opts.runTokenizer && !opts.signal?.aborted) {
    opts.onProgress?.('tokenizer', '正在运行自适应贝叶斯分词器探针 (62 类分词器库)...');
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

  // ---------- Layer 4: Anti-Degradation Intelligence Sanity Battery ----------
  let antiDegradationResult: AntiDegradationSummary | undefined;
  if (opts.runAntiDegradation && !opts.signal?.aborted) {
    opts.onProgress?.('anti_degradation', '正在运行防降智/能力体检套件...');
    const deg = await runAntiDegradationSuite({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      model: opts.model,
      format: opts.format,
      quick: opts.quickAntiDegradation,
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
      extraHeaders: opts.extraHeaders,
      onTaskComplete: (task) =>
        opts.onProgress?.('anti_degradation', `能力体检 [${task.name}]: ${task.score}/100`),
    });
    antiDegradationResult = deg.summary;
    deg.usages.forEach((u) => usageEntries.push({ module: 'anti_degradation', success: u.success, usage: u.usage }));
  }

  // ---------- Synthesize 4-Layer Composite Verdict ----------
  const reportedModelsObserved = Array.from(observedModels);
  const modelEchoMatchesRequested =
    reportedModelsObserved.length === 0 ||
    reportedModelsObserved.every((rep) => modelsMatchLoosely(opts.model, rep));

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
    claimedModel: opts.model,
    dubias: dubiasResult,
    modelTrace: modelTraceResult,
    tokenizer: tokenizerResult,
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
      antiDegradation: antiDegradationResult,
      forensics,
    },
    usageEntries,
  };
}

function synthesizeAuthenticityVerdict(input: {
  claimedModel: string;
  dubias?: AuthenticityReport['dubias'];
  modelTrace?: AuthenticityReport['modelTraceOpenSet'];
  tokenizer?: TokenizerProbeSummary;
  antiDegradation?: AntiDegradationSummary;
  forensics: ForensicsSignalSummary;
}): {
  overallVerdict: AuthenticityVerdict;
  confidenceScore: number;
  summary: string;
  reasons: string[];
  warnings: string[];
} {
  const reasons: string[] = [];
  const warnings: string[] = [];

  if (!input.dubias && !input.tokenizer && !input.antiDegradation) {
    return {
      overallVerdict: 'not_run',
      confidenceScore: 0,
      summary: '未启用真实性与防降智检测模块。',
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
      warnings.push(`数字指纹判定为非语言模型回答 (${d.evidenceReason})`);
    } else if (d.expectedMatch === 'match') {
      const pct = d.probability !== null ? `${(d.probability * 100).toFixed(1)}%` : '排名第 1';
      strongMatchEvidence += d.probability !== null && d.probability >= 0.8 ? 2 : 1;
      score += d.probability !== null && d.probability >= 0.8 ? 22 : 14;
      reasons.push(`Dubias 84 模型指纹匹配：最接近 ${d.predictionName}（${pct}），与声明型号一致。`);
    } else if (d.expectedMatch === 'mismatch') {
      const pct = d.probability !== null ? `${(d.probability * 100).toFixed(1)}%` : '排名第 1';
      hardSpoofEvidence += d.probability !== null && d.probability >= 0.75 ? 2 : 1;
      score -= d.probability !== null && d.probability >= 0.75 ? 45 : 30;
      warnings.push(
        `Dubias 指纹偏离：声明 ${input.claimedModel}（期望 ${d.expectedCategory}），但实际输出最像 ${d.predictionName}（${pct}）。`,
      );
    } else if (d.expectedMatch === 'unregistered') {
      reasons.push(`声明模型 ${input.claimedModel} 未收录于 84 模型指纹库，库内最接近模型为 ${d.predictionName}。`);
    } else {
      warnings.push(`Dubias 指纹置信度不足（Top-1: ${d.predictionName}），无法仅凭数字指纹确认。`);
    }
  }

  // 2. ModelTrace v6 open-set cross-check
  if (input.modelTrace && input.modelTrace.applicable) {
    const mt = input.modelTrace;
    if (mt.acceptedModel && mt.expectedCategory && mt.acceptedModel === mt.expectedCategory) {
      strongMatchEvidence += 1;
      score += 8;
      reasons.push(
        `ModelTrace v6 开集检验通过：接受归因为 ${mt.acceptedModel}（p=${(mt.probability * 100).toFixed(1)}%，未知概率 ${(mt.unknownProbability * 100).toFixed(1)}%）。`,
      );
    } else if (mt.acceptedModel && mt.expectedCategory && mt.acceptedModel !== mt.expectedCategory) {
      hardSpoofEvidence += 1;
      score -= 20;
      warnings.push(
        `ModelTrace v6 开集检验警报：显著归因到其他模型 ${mt.acceptedModel}（p=${(mt.probability * 100).toFixed(1)}%），而非 ${mt.expectedCategory}。`,
      );
    } else if (mt.rejectReasonZh) {
      reasons.push(`ModelTrace v6 开集检验未达强接受阈值（${mt.rejectReasonZh}，未知概率 ${(mt.unknownProbability * 100).toFixed(1)}%）。`);
    }
  }

  // 3. Tokenizer Bayesian Probe evidence
  if (input.tokenizer) {
    const t = input.tokenizer;
    if (t.claimCheck?.status === 'consistent') {
      strongMatchEvidence += 1;
      score += 8;
      reasons.push(
        `分词器探针一致：${t.verdictKind === 'unknown' ? '非开源专有分词器' : `${t.topClassSeries} (${t.topLab})`}，符合 ${t.claimCheck.vendor} 预期（后验 ${(t.claimCheck.probability * 100).toFixed(1)}%）。`,
      );
    } else if (t.claimCheck?.status === 'inconsistent') {
      hardSpoofEvidence += 2;
      score -= 35;
      warnings.push(
        `分词器探针严重不一致！实际命中 ${t.topClassSeries ?? t.topClassId ?? '未知'}（${t.topLab ?? ''}），与声明模型预期分词器冲突（一致概率仅 ${(t.claimCheck.probability * 100).toFixed(1)}%）。`,
      );
    }
    if (t.baselineDrift) {
      score -= 8;
      warnings.push(`检测到输入基线 token 漂移 (${t.baselineTokens.join(' → ')})，上游可能存在动态隐式系统提示注入。`);
    }
    if ((t.estimatedHiddenOverheadTokens ?? 0) > 120) {
      score -= 6;
      warnings.push(`空模板基线输入额外开销约 ${t.estimatedHiddenOverheadTokens} tokens，上游可能静默注入了隐藏 System Prompt。`);
    }
  }

  // 4. Cryptographic / Protocol Forensics
  if (!input.forensics.modelEchoMatchesRequested) {
    score -= 10;
    warnings.push(
      `响应体回传模型名 (${input.forensics.reportedModelsObserved.join(', ')}) 与请求模型名 (${input.claimedModel}) 不一致。`,
    );
  }
  if (input.forensics.signatureIntegrityStatus === 'pass') {
    strongMatchEvidence += 1;
    score += 7;
    reasons.push('Thinking 签名篡改取证通过：上游严格校验签名并拒绝被篡改的 thinking block。');
  } else if (input.forensics.signatureIntegrityStatus === 'fail') {
    hardSpoofEvidence += 1;
    score -= 22;
    warnings.push(
      `Thinking 签名取证失败：${input.forensics.signatureIntegrityDetail ?? '篡改 signature 仍返回 HTTP 200，疑似思考块被丢弃或经非官方通道转译。'}`,
    );
  }
  if (input.forensics.thinkingDropStatus === 'fail') {
    score -= 12;
    warnings.push(`Thinking 回放计费异常：${input.forensics.thinkingDropDetail ?? '回放 thinking block 未增加输入 token，疑似上游静默丢弃思维链。'}`);
  }
  if (input.forensics.proxyBufferingIncidents > 0) {
    warnings.push(`检测到 ${input.forensics.proxyBufferingIncidents} 次疑似伪流式/代理缓冲现象（长回复在极短窗口或极少分片内突发吐完）。`);
  }

  // 5. Anti-Degradation Intelligence Sanity Battery
  if (input.antiDegradation) {
    const deg = input.antiDegradation;
    if (deg.overallScore >= 85) {
      score += 8;
      reasons.push(`防降智能力体检优秀：${deg.overallScore}/100（通过 ${deg.passedCount}/${deg.totalCount} 项确定性高难度基准任务）。`);
    } else if (deg.overallScore >= 60) {
      score -= 8;
      warnings.push(`防降智能力体检偏弱：${deg.overallScore}/100（通过 ${deg.passedCount}/${deg.totalCount} 项），存在一定程度降智或推理受限风险。`);
      warnings.push(...deg.degradationFlags);
    } else {
      score -= 25;
      warnings.push(`防降智能力体检不及格：仅 ${deg.overallScore}/100（通过 ${deg.passedCount}/${deg.totalCount} 项），疑似严重降智、强量化或被替换为小模型！`);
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
    verified_authentic: `多维交叉验证高度可信（${confidenceScore}/100）：数字行为指纹、分词器/协议取证及能力体检均符合 ${input.claimedModel}，未发现掺水或降智迹象。`,
    likely_authentic: `基本符合预期模型 ${input.claimedModel}（${confidenceScore}/100），主要指标一致，建议结合告警明细持续抽检。`,
    suspected_mismatch: `存在异常信号（${confidenceScore}/100）：部分核心证据与声明模型 ${input.claimedModel} 不符，疑似存在路由混用、参数阉割或降智。`,
    likely_spoofed: `高风险疑似偷换模型或严重掺水（${confidenceScore}/100）：多项独立指纹/分词器/取证信号与 ${input.claimedModel} 显著冲突！`,
    uncertain: `证据尚不足以给出强归因结论（${confidenceScore}/100），建议多轮抽检或补充协议取证。`,
    unregistered: `模型 ${input.claimedModel} 未收录于默认数字指纹库，已给出最接近候选及能力体检评分（${confidenceScore}/100）。`,
    not_run: '未运行真实性检测。',
  };

  return {
    overallVerdict,
    confidenceScore,
    summary: summaryMap[overallVerdict],
    reasons,
    warnings,
  };
}
