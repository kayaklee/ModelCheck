import type {
  AntiDegradationSummary,
  ApiFormat,
  AuditPreset,
  AuthenticityReport,
  AuthenticityVerdict,
  FingerprintSampleRecord,
  FingerprintRound,
  FingerprintSummary,
  ForensicsSignalSummary,
  HarnessName,
  NormalizedUsage,
  PromptInjectionReport,
  TokenizerProbeSummary,
} from '../types.js';
import { generateText } from '../generation.js';
import { budgets, evaluationRounds } from '../evaluation-policy.js';
import { pickText, type ReportLocale } from '../locale.js';
import { generateFingerprintChallenges, minimumValidNumbers } from './challenges.js';
import { analyzeWithDubias, parseNumbers } from './dubias-core.js';
import { analyzeWithModelTraceOpenSet } from './modeltrace-v6.js';
import { modelsMatchLoosely } from './expected-model.js';
import { runTokenizerProbe } from './tokenizer-probe.js';
import { runPromptInjectionProbe } from './prompt-injection.js';
import {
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
  fingerprintRounds?: number;
  questionMode?: 'repeat' | 'variant';
  /** Forensics signals already collected from protocol probes (thinking signature tamper, drop-thinking, etc.) */
  protocolForensics?: Partial<ForensicsSignalSummary>;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onProgress?: (phase: 'fingerprint' | 'tokenizer' | 'prompt_injection' | 'anti_degradation', message: string) => void;
}

// A calibrated result belongs to ONE triple. Never pool samples or multiply correlated probabilities.
// Only a strict majority of all planned rounds votes. Use its lower median confidence as the example.
export function fingerprintConsensus<T extends { probability: number | null }>(
  results: (T | undefined)[], key: (result: T) => string, planned: number,
) {
  const votes = new Map<string, T[]>();
  for (const result of results) {
    if (!result) continue;
    const id = key(result);
    if (!votes.has(id)) votes.set(id, []);
    votes.get(id)!.push(result);
  }
  const group = [...votes.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  group.sort((a,b) => (a.probability ?? 0) - (b.probability ?? 0));
  return {
    votes: group.length,
    result: group.length > planned / 2 ? group[Math.floor((group.length-1)/2)] : undefined,
  };
}

export async function runAuthenticityAudit(opts: RunAuthenticityOptions): Promise<{
  report: AuthenticityReport;
  usageEntries: { module: string; success: boolean; usage?: NormalizedUsage }[];
}> {
  const locale: ReportLocale = opts.locale ?? 'zh';
  const isHarness = Boolean(opts.harness);
  const preset = opts.antiDegradationPreset ?? (opts.quickAntiDegradation ? 'quick' : 'standard');
  const plannedRounds = evaluationRounds(preset, opts.fingerprintRounds);
  let fingerprintSummary: FingerprintSummary | undefined;
  const usageEntries: { module: string; success: boolean; usage?: NormalizedUsage }[] = [];
  const fingerprintSamples: FingerprintSampleRecord[] = [];
  const observedModels = new Set<string>(opts.protocolForensics?.reportedModelsObserved ?? []);
  const provenanceFields = new Set<string>(opts.protocolForensics?.provenanceFieldsFound ?? []);
  let proxyBufferingIncidents = opts.protocolForensics?.proxyBufferingIncidents ?? 0;

  let dubiasResult: AuthenticityReport['dubias'];
  let modelTraceResult: AuthenticityReport['modelTraceOpenSet'];

  // ---------- Layer 1: Active Behavioral Number Fingerprinting ----------
  if (opts.runFingerprint && !opts.signal?.aborted) {
    const challenges = generateFingerprintChallenges(3);
    const rounds: FingerprintRound[] = [];
    for (let round = 1; round <= plannedRounds && !opts.signal?.aborted; round++) {
      const valid: { text: string; expectedCount: number }[] = [];
      const queue = [...challenges];
      for (const ch of queue) {
        if (opts.signal?.aborted) break;
        const sampleIndex = challenges.indexOf(ch) + 1;
        opts.onProgress?.('fingerprint', pickText(locale,
          `指纹第 ${round}/${plannedRounds} 轮 · 样本 ${sampleIndex}/3`,
          `Fingerprint round ${round}/${plannedRounds} · sample ${sampleIndex}/3`));
        let capped = false;
        const { res, attempts, latencyMs, outcome } = await generateText({
          ...opts, prompt: ch.prompt, effort: opts.reasoningEffort,
          maxTokens: budgets.short.maxTokens,
          timeoutMs: opts.timeoutMs ?? budgets.short.recommendedTimeoutMs,
          idleTimeoutMs: budgets.short.idleTimeoutMs,
          onTextDelta(text) {
            capped = parseNumbers(text.replace(/\d+$/, '')).length >= ch.expectedCount;
            return capped;
          },
        });
        if (res.provenance.reportedModel) observedModels.add(res.provenance.reportedModel);
        res.provenance.signalPaths.forEach(p => provenanceFields.add(p.path));
        if (res.timing.proxyBufferingDetected) proxyBufferingIncidents++;
        const nums = parseNumbers(res.text);
        const minimumRequired = minimumValidNumbers(ch.expectedCount);
        const accepted = outcome === 'completed' && nums.length >= minimumRequired;
        for (const a of attempts) usageEntries.push({
          module: 'fingerprint', success: accepted && a === attempts.at(-1), usage: a.usage,
        });
        fingerprintSamples.push({
          index: fingerprintSamples.length + 1, round, sampleIndex, attempts,
          challengeId: ch.id, expectedCount: ch.expectedCount, parsedCount: nums.length, minimumRequired,
          accepted, state: accepted ? (capped ? 'truncated' : 'complete') : 'failed',
          latencyMs, ttftMs: res.timing.ttftMs, tpotMs: res.timing.tpotMs,
          tokensPerSecond: res.timing.tokensPerSecond, responseModel: res.provenance.reportedModel,
          responseId: res.provenance.responseId, usage: res.usage, rawExcerpt: res.text.slice(0, 240),
          error: accepted ? undefined : res.error ?? `${outcome} (${nums.length}/${minimumRequired})`,
        });
        if (accepted) {
          valid.push({ text: nums.slice(0, ch.expectedCount).join(', '), expectedCount: ch.expectedCount });
        } else if (queue.length === 3 && outcome === 'completed') {
          queue.push(ch); // one replacement for malformed numbers, never a fourth vote
        }
      }
      const record: FingerprintRound = { round, acceptedCount: valid.length };
      if (valid.length === 3) {
        const claimed = opts.model === 'default' ? [...observedModels][0] ?? opts.model : opts.model;
        record.dubias = analyzeWithDubias(valid, claimed);
        record.modelTraceOpenSet = await analyzeWithModelTraceOpenSet(valid, claimed);
      }
      rounds.push(record);
      opts.onProgress?.('fingerprint', `Dubias + ModelTrace v6 · ${round}/${plannedRounds} · ${valid.length}/3`);
    }
    const dubias = fingerprintConsensus(rounds.map(r => r.dubias),
      d => [d.decision, d.prediction, d.expectedMatch].join('/'), plannedRounds);
    const trace = fingerprintConsensus(rounds.map(r => r.modelTraceOpenSet),
      m => m.acceptedModel ?? 'rejected', plannedRounds);
    dubiasResult = dubias.result;
    modelTraceResult = trace.result;
    fingerprintSummary = { plannedRounds, rounds, dubiasVotes: dubias.votes, modelTraceVotes: trace.votes };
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
    const degPreset = preset;
    const plannedRounds = evaluationRounds(degPreset, opts.antiDegradationRounds);
    const suiteLabel = suiteNameForPreset(degPreset, locale);
    opts.onProgress?.(
      'anti_degradation',
      degPreset === 'instant' ? suiteLabel : pickText(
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
      questionMode: opts.questionMode,
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
      extraHeaders: opts.extraHeaders,
      onTaskComplete: (task, meta) =>
        opts.onProgress?.(
          'anti_degradation',
          pickText(
            locale,
            `能力体检 [Session ${meta.sessionIndex}/${meta.totalSessions} · ${task.name}]: ${task.score === null ? task.outcome : task.score + '/100'}`,
            `Capability check [Session ${meta.sessionIndex}/${meta.totalSessions} · ${task.name}]: ${task.score === null ? task.outcome : task.score + '/100'}`,
          ),
        ),
    });
    antiDegradationResult = deg.summary;
    if (deg.summary.selection?.reason) opts.onProgress?.('anti_degradation', deg.summary.selection.reason);
    if (deg.summary.execution?.error) opts.onProgress?.('anti_degradation', deg.summary.execution.error);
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
    instant: preset === 'instant',
    fingerprintSummary,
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
      fingerprintSummary,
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
  instant: boolean;
  fingerprintSummary?: FingerprintSummary;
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

  if (!input.fingerprintSummary && !input.dubias && !input.tokenizer && !input.promptInjection && !input.antiDegradation) {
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

  const fp = input.fingerprintSummary;
  if (fp && (!input.dubias || !input.modelTrace)) {
    warnings.push(pickText(locale,
      '部分指纹检测缺少足够的有效样本或未取得过半一致结论，请查看各轮结果。',
      'Some fingerprint checks lack enough samples or a strict majority. Review the individual rounds.'));
  }

  // 1. Dubias fingerprint evidence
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
          `Dubias ${d.bankModelCount} 模型指纹匹配：最接近 ${d.predictionName}（${pct}），与声明型号一致。`,
          `Dubias ${d.bankModelCount}-model fingerprint match: top candidate ${d.predictionName} (${pct}) matches claimed model.`,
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
          `声明模型 ${input.claimedModel} 未收录于 ${d.bankModelCount} 模型指纹库，库内最接近模型为 ${d.predictionName}。`,
          `Claimed model ${input.claimedModel} is not in the ${d.bankModelCount}-model reference bank; nearest in-bank model is ${d.predictionName}.`,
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
    if (deg.selection && deg.overallScore !== null) {
      // A few deliberately selected items are not calibrated evidence of model identity.
      reasons.push(pickText(locale,
        `极速筛查答对 ${deg.passedCount}/${deg.validCount} 题。单轮结果不参与真实性评分或能力定档。`,
        `Instant screening: ${deg.passedCount}/${deg.validCount} correct. This single round does not affect identity or tier.`));
    } else if (deg.overallScore === null || (deg.validCount ?? deg.totalCount) < (deg.plannedCount ?? deg.totalCount)) {
      warnings.push(...deg.degradationFlags);
    } else {
      const result = pickText(locale,
        `能力得分 ${deg.overallScore}/100，完成 ${deg.sessionCount} 轮测试。`,
        `Capability score ${deg.overallScore}/100 across ${deg.sessionCount} round(s).`);
      const rate = deg.degradationProbabilityPct ?? 0;
      if (deg.intermittentDegradationDetected) {
        score -= 16;
        warnings.push(result);
      } else if (deg.overallScore >= 55 && rate === 0) {
        score += deg.overallScore >= 70 ? 8 : 4;
        reasons.push(result);
      } else {
        score -= deg.overallScore < 40 ? 25 : rate >= 50 ? 12 : 6;
        warnings.push(result + pickText(locale, '单凭得分不能判断是否更换了模型。', ' Scores alone cannot establish a model change.'));
      }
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
      `现有证据与 ${input.claimedModel} 的特征高度一致（${confidenceScore}/100）。`,
      `Available evidence is consistent with ${input.claimedModel} (${confidenceScore}/100).`,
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
    summary: input.instant && (overallVerdict === 'likely_spoofed' || overallVerdict === 'suspected_mismatch')
      ? pickText(locale,
        `单轮指纹与 ${input.claimedModel} 不符（${confidenceScore}/100）。建议用标准档复核，单轮结果不能确认换模。`,
        `One fingerprint round conflicts with ${input.claimedModel} (${confidenceScore}/100). Verify with a standard audit before concluding substitution.`)
      : summaryMap[overallVerdict],
    reasons,
    warnings,
  };
}
