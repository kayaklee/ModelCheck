import { generationAttempt } from '../generation.js';
import { inferModelFamily } from '../model-discovery.js';
import { executeInstrumentedRequest, redactSecrets } from '../http-client.js';
import type { UsageLedgerEntry } from '../stats.js';
import type { AuditConfig, AuthenticityReport, CodexQualityReport, CodexQualitySample } from '../types.js';
import { resolveEndpoints } from '../url-resolver.js';
import { calibrationFor, evaluateCalibration, finalAnswer, gridQuestion, grids, summarizeQuality } from './codex-calibration.js';

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

// Responses 的完成帧与增量通常含有同一份摘要。优先完成帧，缺失时才用流式摘要，避免重复计数。
function reasoningMeter() {
  let streamedChars: number | undefined;
  let summaryChars: number | undefined;
  let encryptedContentBytes: number | undefined;
  let effortMismatch = false;
  let completed = false;
  let refused = false;

  function finish(response: Record<string, unknown>) {
    completed = true;
    const effort = object(response.reasoning).effort;
    effortMismatch = typeof effort === 'string' && effort !== 'high';
    for (const value of Array.isArray(response.output) ? response.output : []) {
      const item = object(value);
      if (item.type === 'message' && Array.isArray(item.content)) {
        if (item.content.some(part => object(part).type === 'refusal')) refused = true;
      }
      if (item.type !== 'reasoning') continue;
      if (typeof item.encrypted_content === 'string' && item.encrypted_content) {
        encryptedContentBytes = (encryptedContentBytes ?? 0) + Buffer.byteLength(item.encrypted_content);
      }
      if (Array.isArray(item.summary)) {
        summaryChars ??= 0;
        for (const part of item.summary) {
          const text = object(part).text;
          if (typeof text === 'string') summaryChars += Array.from(text).length;
        }
      }
    }
  }

  function event(data: Record<string, unknown>) {
    if (data.type === 'response.reasoning_summary_text.delta' && typeof data.delta === 'string') {
      streamedChars = (streamedChars ?? 0) + Array.from(data.delta).length;
    }
    if (data.type === 'response.completed' && data.response) finish(object(data.response));
  }
  return { event, finish, read: () => ({
    completed, refused, effortMismatch, encryptedContentBytes,
    summaryChars: summaryChars || (streamedChars ?? summaryChars),
  }) };
}

export function qualityRounds(config: AuditConfig) {
  const n = config.codexQualityRounds;
  return n !== undefined && Number.isInteger(n) && n >= 1 && n <= 10 ? n : 3;
}

// CLI 与 Jenkins 共用专项配置，避免新增任务暗中开启协议试探、指纹或自诊断。
export const codexQualityOnly = {
  modules: {
    discovery: false, protocol: false, fingerprint: false, tokenizer: false, promptInjection: false,
    antiDegradation: false, codexQuality: true, performance: false, stability: false, boundary: false,
  },
  diagnosisMode: 'none',
} as const satisfies Partial<AuditConfig>;

type Fingerprints = Pick<AuthenticityReport, 'dubias' | 'modelTraceOpenSet'>;

export function qualityMatch(model: string, auth?: Fingerprints): CodexQualityReport['detectedBy'] {
  const family = inferModelFamily(model);
  if (family === 'gpt') return 'name';
  if (family !== 'other' || !auth) return;
  // 只读真实性模块已经过计划轮次多数投票的结果。开集拒绝时不采纳闭集最近邻。
  const { dubias, modelTraceOpenSet: trace } = auth;
  if (dubias?.decision === 'not_model' || (trace && !trace.acceptedModel)) return;
  const strong = dubias?.decision === 'calibrated' && (dubias.probability ?? 0) >= 0.8;
  if (strong && dubias.familyPrediction !== 'gpt') return;
  if (trace?.acceptedModel && inferModelFamily(trace.acceptedModel) !== 'gpt') return;
  if (strong || (trace?.acceptedModel && trace.probability >= 0.8)) return 'fingerprint';
}

export function qualitySkipReason(config: AuditConfig, model: string, auth?: Fingerprints): CodexQualityReport['skipped'] {
  if (config.harness) return 'harness';
  if ((config.preferredProtocol && !['auto', 'responses'].includes(config.preferredProtocol)) ||
      (config.protocolSurfaces?.length && !config.protocolSurfaces.includes('openai_responses'))) return 'protocol';
  if (!qualityMatch(model, auth)) return 'model';
}

export async function runCodexQuality(
  config: AuditConfig, model: string, signal: AbortSignal, onSample: (sample: CodexQualitySample) => void,
  auth?: Fingerprints,
) {
  const ledger: UsageLedgerEntry[] = [];
  const report: CodexQualityReport = {
    ...calibrationFor(model), protocol: 'responses', effort: 'high', plannedRounds: qualityRounds(config),
    questionMode: config.questionMode ?? 'random',
    detectedBy: qualityMatch(model, auth), skipped: qualitySkipReason(config, model, auth), samples: [], verdict: 'unknown',
  };
  if (report.skipped) return { report, ledger };
  const { apiKey, baseUrl, extraHeaders } = config;
  if (!baseUrl || !apiKey) throw new Error('Codex quality requires an API endpoint and API key.');
  const url = resolveEndpoints(baseUrl).responses;
  const headers = { ...extraHeaders, Authorization: 'Bearer ' + apiKey, Accept: 'text/event-stream' };
  // 不透明别名的指纹只能确认家族，不能核实具体型号或据此豁免告警。
  const expectedModel = report.detectedBy === 'name' ? model : undefined;

  // 与 sub-club 的默认题库一样每轮独立抽题，允许重复。每轮只有一次可计费请求。
  for (let i = 0; i < report.plannedRounds && !signal.aborted; i++) {
    const index = report.questionMode === 'random' ? Math.floor(Math.random() * grids.length)
      : report.questionMode === 'variant' ? i % grids.length : 0;
    const question = gridQuestion(index);
    const meter = reasoningMeter();
    const result = await executeInstrumentedRequest({
      url, headers, apiKeyToRedact: apiKey, method: 'POST', format: 'responses',
      body: {
        model, store: false, stream: true, reasoning: { effort: report.effort, summary: 'auto' },
        include: ['reasoning.encrypted_content'], input: [{ role: 'user', content: question.prompt }],
      },
      timeoutMs: config.timeoutMs ?? 75_000, idleTimeoutMs: 75_000, signal, onResponsesEvent: meter.event,
    });
    if (!result.isStream && result.json) meter.finish(result.json);
    const metrics = meter.read();
    const attempt = generationAttempt(result);
    let outcome = attempt.outcome;
    if (metrics.refused) outcome = 'refusal';
    else if (outcome === 'completed' && (!metrics.completed || result.toolCalls.length)) outcome = 'incomplete';
    const raw = result.usage.rawUsage ?? {};
    const details = object(raw.output_tokens_details ?? raw.completion_tokens_details);
    const timing = result.timing;
    // 只保存数值与必要的模型标识。不要把完整事件、摘要、密文、错误正文或凭据写入报告。
    const sample: CodexQualitySample = {
      round: i + 1, question: question.id, expectedAnswer: question.answer,
      actualAnswer: outcome === 'completed' ? finalAnswer(result.text) : undefined,
      reportedModel: result.provenance.reportedModel
        ? redactSecrets(result.provenance.reportedModel, [apiKey, ...Object.values(extraHeaders ?? {})])
          .replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200) : undefined,
      httpStatus: result.httpStatus, outcome, reasoningTokens: count(details.reasoning_tokens),
      outputTokens: count(raw.output_tokens ?? raw.completion_tokens),
      summaryChars: metrics.summaryChars, encryptedContentBytes: metrics.encryptedContentBytes,
      latencyMs: timing.totalMs, ttftMs: timing.ttftMs, tpotBasis: timing.tpotBasis,
      tpotMs: outcome === 'completed' && !timing.proxyBufferingDetected ? timing.tpotMs : undefined,
      ruleVerdict: 'unknown', evidence: metrics.effortMismatch ? ['effort_mismatch'] : [],
    };
    evaluateCalibration(sample, expectedModel, report.limits);
    report.samples.push(sample);
    ledger.push({ module: 'codex_quality', model, success: outcome === 'completed', pureText: false,
      label: question.id + '/' + sample.round, usage: result.usage });
    onSample(sample);
  }
  return { report: { ...report, ...summarizeQuality(report.samples, report.plannedRounds, expectedModel) }, ledger };
}
