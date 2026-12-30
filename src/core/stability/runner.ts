import { budgets } from '../evaluation-policy.js';
import { reachedOutputLimit } from '../generation.js';
import type {
  ApiFormat,
  HarnessName,
  NormalizedUsage,
  StabilityProbeRecord,
  StabilityReport,
  StabilityVerdict,
} from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import { executeHarnessPrompt } from '../harness/runner.js';
import { pickText, type ReportLocale } from '../locale.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';
import { computeDistribution, round2 } from '../stats.js';
import { modelsMatchLoosely } from '../fingerprint/expected-model.js';

export interface RunStabilityAuditOptions {
  baseUrl?: string;
  apiKey?: string;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  locale?: ReportLocale;
  model: string;
  format: ApiFormat;
  /** Number of sequential baseline streaming probes (default 4). */
  sequentialCount?: number;
  /** Number of concurrent burst waves (default 2). */
  burstWaves?: number;
  /** Simultaneous in-flight requests per burst wave (default 3). */
  concurrency?: number;
  /** Pacing delay (ms) between sequential probes and between burst waves (default 250). */
  intervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onProbe?: (probe: StabilityProbeRecord, totalPlanned: number) => void;
}

const STABILITY_TOPICS = [
  'TCP congestion control',
  'B-tree database indexes',
  'consistent hashing rings',
  'TLS 1.3 handshake latency',
  'Write-Ahead Logging (WAL)',
  'token bucket rate limiting',
  'Raft leader election',
  'CPU L1/L2 cache locality',
  'HTTP/3 QUIC streams',
  'bloom filter false positives',
  'MVCC snapshot isolation',
  'zero-copy sendfile I/O',
];

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

function buildStabilityStreamPayload(format: ApiFormat, model: string, probeIndex: number): { headers: Record<string, string>; body: unknown } {
  const topic = STABILITY_TOPICS[(probeIndex - 1) % STABILITY_TOPICS.length];
  // Unique nonce prevents gateway cache hits from masking real backend scheduling & queueing behavior.
  const prompt = `[Probe #${probeIndex}] In exactly 2 concise plain sentences, explain ${topic}.`;

  if (format === 'anthropic') {
    return {
      headers: { 'anthropic-version': '2023-06-01', Accept: 'text/event-stream' },
      body: {
        model,
        max_tokens: budgets.basic.maxTokens,
        stream: true,
        messages: [{ role: 'user', content: prompt }],
      },
    };
  }
  if (format === 'responses') {
    return {
      headers: { Accept: 'text/event-stream' },
      body: {
        model,
        input: [{ role: 'user', content: prompt }],
        max_output_tokens: budgets.basic.maxTokens,
        stream: true,
        store: false,
      },
    };
  }
  if (format === 'gemini') {
    return {
      headers: { Accept: 'text/event-stream' },
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
      },
    };
  }
  return {
    headers: { Accept: 'text/event-stream' },
    body: {
      model,
      max_tokens: budgets.basic.maxTokens,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: prompt }],
    },
  };
}

function computeCvPct(mean: number | null, stddev: number | null): number | null {
  if (mean === null || stddev === null || mean <= 0) return null;
  return round2((stddev / mean) * 100);
}

export async function runStabilityAudit(opts: RunStabilityAuditOptions): Promise<{
  report: StabilityReport;
  usages: { success: boolean; usage?: NormalizedUsage }[];
}> {
  const locale: ReportLocale = opts.locale ?? 'zh';
  const sequentialCount = Math.max(0, Math.min(opts.sequentialCount ?? 4, 50));
  const burstWaves = Math.max(0, Math.min(opts.burstWaves ?? 2, 20));
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 3, 20));
  const intervalMs = Math.max(0, Math.min(opts.intervalMs ?? 250, 10_000));
  const totalPlanned = sequentialCount + burstWaves * concurrency;

  const isHarness = Boolean(opts.harness);
  const endpoints = !isHarness && opts.baseUrl ? resolveEndpoints(opts.baseUrl) : undefined;
  const url = endpoints ? endpointForFormat(endpoints, opts.format, opts.model, true) : '';

  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (!isHarness && opts.apiKey) {
    if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
    else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
    else authHeaders.Authorization = `Bearer ${opts.apiKey}`;
  }

  const probes: StabilityProbeRecord[] = [];
  const usages: { success: boolean; usage?: NormalizedUsage }[] = [];
  let seqIndex = 0;

  const executeSingleProbe = async (
    probeIdx: number,
    phase: 'sequential' | 'burst',
    wave: number,
    slot: number,
  ): Promise<StabilityProbeRecord> => {
    const topic = STABILITY_TOPICS[(probeIdx - 1) % STABILITY_TOPICS.length];
    const prompt = `[Probe #${probeIdx}] In exactly 2 concise plain sentences, explain ${topic}.`;
    const res = opts.harness
      ? await executeHarnessPrompt({
          harness: opts.harness,
          binaryPath: opts.harnessBinaryPath,
          model: opts.model,
          prompt,
          timeoutMs: opts.timeoutMs ?? budgets.basic.recommendedTimeoutMs,
          signal: opts.signal,
        })
      : await (() => {
          const { headers, body } = buildStabilityStreamPayload(opts.format, opts.model, probeIdx);
          return executeInstrumentedRequest({
            method: 'POST',
            url,
            format: opts.format,
            headers: { ...authHeaders, ...headers },
            body,
            apiKeyToRedact: opts.apiKey,
            timeoutMs: opts.timeoutMs ?? budgets.basic.recommendedTimeoutMs,
            signal: opts.signal,
          });
        })();

    const visibleLen = res.text.trim().length;
    const emptyResponse = res.ok && visibleLen === 0;
    const truncated = reachedOutputLimit(res, isHarness ? undefined : budgets.basic.maxTokens);
    const streamCompleted = res.isStream ? res.streamCompleted : res.ok;
    const fullyOk = res.ok && !truncated && !emptyResponse && streamCompleted;

    let errorCategory: string | undefined = res.errorCategory ?? (truncated ? 'output_limit' : undefined);
    if (!errorCategory && res.ok && emptyResponse) errorCategory = 'empty_response';
    else if (!errorCategory && res.ok && !streamCompleted) errorCategory = 'incomplete_stream';

    let errMsg = res.error ?? (truncated ? 'Output token budget exhausted' : undefined);
    if (!errMsg && emptyResponse) errMsg = 'HTTP 200 returned empty content';
    else if (!errMsg && !streamCompleted) errMsg = 'SSE stream ended prematurely without completion sentinel';

    usages.push({ success: fullyOk, usage: res.usage });

    const rec: StabilityProbeRecord = {
      index: probeIdx,
      phase,
      wave,
      slot,
      startedAt: res.timing.startedAt,
      protocol: opts.format,
      ok: fullyOk,
      httpStatus: res.httpStatus,
      errorCategory,
      totalMs: res.timing.totalMs,
      ttfbMs: res.timing.ttfbMs,
      ttftMs: res.timing.ttftMs,
      tpotMs: res.timing.tpotMs,
      tokensPerSecond: res.timing.tokensPerSecond,
      maxChunkStallMs: res.timing.maxChunkStallMs,
      streamCompleted,
      emptyResponse,
      proxyBufferingDetected: res.timing.proxyBufferingDetected,
      reportedModel: res.provenance.reportedModel,
      requestId: res.provenance.upstreamRequestId ?? res.provenance.responseId,
      outputChars: visibleLen,
      usage: res.usage,
      error: errMsg,
    };
    return rec;
  };

  // Phase 1: Sequential Baseline Waves
  for (let i = 0; i < sequentialCount; i += 1) {
    if (opts.signal?.aborted) break;
    seqIndex += 1;
    const rec = await executeSingleProbe(seqIndex, 'sequential', 0, i + 1);
    probes.push(rec);
    opts.onProbe?.(rec, totalPlanned);
    if (i < sequentialCount - 1) await sleep(intervalMs, opts.signal);
  }

  // Phase 2: Concurrent Burst Waves (measures 429 throttling, 5xx errors, and load latency degradation)
  const burstWaveTpsValues: number[] = [];
  for (let w = 1; w <= burstWaves; w += 1) {
    if (opts.signal?.aborted) break;
    if (w > 1 || sequentialCount > 0) await sleep(Math.max(intervalMs, 350), opts.signal);
    if (opts.signal?.aborted) break;

    const waveStart = performance.now();
    const startIdx = seqIndex;
    seqIndex += concurrency;

    const wavePromises = Array.from({ length: concurrency }, (_, s) =>
      executeSingleProbe(startIdx + s + 1, 'burst', w, s + 1).then((rec) => {
        opts.onProbe?.(rec, totalPlanned);
        return rec;
      }),
    );
    const waveResults = await Promise.all(wavePromises);
    const waveWallMs = Math.max(50, performance.now() - waveStart);
    waveResults.sort((a, b) => a.index - b.index);
    probes.push(...waveResults);

    const waveOutputTokens = waveResults
      .filter((r) => r.ok)
      .reduce((acc, r) => acc + (r.usage?.outputTokens || r.usage?.estimatedOutputTokens || 0), 0);
    if (waveOutputTokens > 0) {
      burstWaveTpsValues.push((waveOutputTokens * 1000) / waveWallMs);
    }
  }

  // Aggregate stability analytics
  const totalRequests = probes.length;
  const successful = probes.filter((p) => p.ok);
  const successCount = successful.length;
  const failureCount = totalRequests - successCount;
  const availabilityPct = totalRequests > 0 ? round2((successCount / totalRequests) * 100) : 0;

  let rateLimitCount = 0;
  let serverErrorCount = 0;
  let clientErrorCount = 0;
  let timeoutCount = 0;
  let networkErrorCount = 0;
  let incompleteStreamCount = 0;
  let emptyResponseCount = 0;
  let bufferedStreamCount = 0;

  const httpStatusCounts: Record<string, number> = {};
  const errorCategoryCounts: Record<string, number> = {};
  let maxConsecutiveFailures = 0;
  let curStreak = 0;

  const observedModelSet = new Set<string>();

  for (const p of probes) {
    const codeKey = p.httpStatus > 0 ? String(p.httpStatus) : 'NET_ERR';
    httpStatusCounts[codeKey] = (httpStatusCounts[codeKey] ?? 0) + 1;

    if (p.reportedModel) observedModelSet.add(p.reportedModel);
    if (p.proxyBufferingDetected) bufferedStreamCount += 1;

    if (p.ok) {
      curStreak = 0;
    } else {
      curStreak += 1;
      if (curStreak > maxConsecutiveFailures) maxConsecutiveFailures = curStreak;
      const cat = p.errorCategory ?? 'unknown';
      errorCategoryCounts[cat] = (errorCategoryCounts[cat] ?? 0) + 1;

      if (p.httpStatus === 429 || cat === 'http_429') rateLimitCount += 1;
      else if (p.httpStatus >= 500 || cat === 'http_5xx') serverErrorCount += 1;
      else if (cat === 'timeout') timeoutCount += 1;
      else if (cat === 'network') networkErrorCount += 1;
      else if (cat === 'incomplete_stream') incompleteStreamCount += 1;
      else if (cat === 'empty_response') emptyResponseCount += 1;
      else if (p.httpStatus >= 400 && p.httpStatus < 500) clientErrorCount += 1;
    }
  }

  const seqOk = successful.filter((p) => p.phase === 'sequential');
  const burstOk = successful.filter((p) => p.phase === 'burst');

  const baselineTtftMs = computeDistribution(seqOk.map((p) => p.ttftMs).filter((v): v is number => v !== undefined));
  const burstTtftMs = computeDistribution(burstOk.map((p) => p.ttftMs).filter((v): v is number => v !== undefined));
  const baselineTpotMs = computeDistribution(seqOk.map((p) => p.tpotMs).filter((v): v is number => v !== undefined));
  const burstTpotMs = computeDistribution(burstOk.map((p) => p.tpotMs).filter((v): v is number => v !== undefined));

  const overallTtftMs = computeDistribution(successful.map((p) => p.ttftMs).filter((v): v is number => v !== undefined));
  const overallTpotMs = computeDistribution(successful.map((p) => p.tpotMs).filter((v): v is number => v !== undefined));
  const overallTotalMs = computeDistribution(successful.map((p) => p.totalMs));

  const ttftDegradationRatio =
    baselineTtftMs.p50 && baselineTtftMs.p50 > 0 && burstTtftMs.p50
      ? round2(burstTtftMs.p50 / baselineTtftMs.p50)
      : null;
  const tpotDegradationRatio =
    baselineTpotMs.p50 && baselineTpotMs.p50 > 0 && burstTpotMs.p50
      ? round2(burstTpotMs.p50 / baselineTpotMs.p50)
      : null;

  const ttftJitterCvPct = computeCvPct(overallTtftMs.mean, overallTtftMs.stddev);
  const totalLatencyJitterCvPct = computeCvPct(overallTotalMs.mean, overallTotalMs.stddev);

  const stalls = successful.map((p) => p.maxChunkStallMs).filter((v): v is number => v !== undefined);
  const maxChunkStallMs = stalls.length > 0 ? round2(Math.max(...stalls)) : null;

  const aggregateBurstTps =
    burstWaveTpsValues.length > 0
      ? round2(burstWaveTpsValues.reduce((a, b) => a + b, 0) / burstWaveTpsValues.length)
      : null;

  const observedModels = Array.from(observedModelSet);
  const routingDriftDetected =
    observedModels.length > 1 &&
    observedModels.some((m) => !modelsMatchLoosely(opts.model, m));

  // Compute composite stability score (0..100) & localized diagnostics
  const warnings: string[] = [];
  let score = availabilityPct;

  if (rateLimitCount > 0) {
    warnings.push(
      pickText(
        locale,
        `并发压测触发 ${rateLimitCount} 次 HTTP 429 限流（并发度 ${concurrency}）。`,
        `Concurrent stress test triggered ${rateLimitCount} HTTP 429 rate-limit error(s) (concurrency ${concurrency}).`,
      ),
    );
    score -= Math.min(20, rateLimitCount * 5);
  }
  if (serverErrorCount > 0) {
    warnings.push(
      pickText(
        locale,
        `出现 ${serverErrorCount} 次上游 5xx 服务错误。`,
        `Observed ${serverErrorCount} upstream 5xx server error(s).`,
      ),
    );
    score -= Math.min(25, serverErrorCount * 7);
  }
  if (timeoutCount > 0 || networkErrorCount > 0) {
    warnings.push(
      pickText(
        locale,
        `出现 ${timeoutCount} 次超时、${networkErrorCount} 次网络异常断开。`,
        `Observed ${timeoutCount} timeout(s) and ${networkErrorCount} network disconnect(s).`,
      ),
    );
    score -= Math.min(25, (timeoutCount + networkErrorCount) * 7);
  }
  if (incompleteStreamCount > 0 || emptyResponseCount > 0) {
    warnings.push(
      pickText(
        locale,
        `流式可靠性异常：${incompleteStreamCount} 次中途断流、${emptyResponseCount} 次空响应。`,
        `Streaming reliability issues: ${incompleteStreamCount} truncated stream(s) and ${emptyResponseCount} empty response(s).`,
      ),
    );
    score -= Math.min(20, (incompleteStreamCount + emptyResponseCount) * 6);
  }
  if (bufferedStreamCount > 0) {
    warnings.push(
      pickText(
        locale,
        `有 ${bufferedStreamCount}/${totalRequests} 次请求检测到代理缓冲/伪流式爆发。`,
        `Detected proxy-buffered / fake SSE bursts in ${bufferedStreamCount}/${totalRequests} request(s).`,
      ),
    );
    score -= Math.min(10, bufferedStreamCount * 2);
  }
  if (ttftDegradationRatio !== null && ttftDegradationRatio >= 2.2) {
    warnings.push(
      pickText(
        locale,
        `并发 (${concurrency}x) 下首 Token 耗时退化达 ${ttftDegradationRatio}x（基线 P50 ${baselineTtftMs.p50}ms → 并发 P50 ${burstTtftMs.p50}ms）。`,
        `TTFT degraded ${ttftDegradationRatio}x under ${concurrency}x concurrency (baseline P50 ${baselineTtftMs.p50}ms -> burst P50 ${burstTtftMs.p50}ms).`,
      ),
    );
    score -= ttftDegradationRatio >= 3.5 ? 12 : 6;
  }
  if (tpotDegradationRatio !== null && tpotDegradationRatio >= 2.0) {
    warnings.push(
      pickText(
        locale,
        `并发下平均单 Token 耗时退化达 ${tpotDegradationRatio}x（基线 ${baselineTpotMs.p50}ms → 并发 ${burstTpotMs.p50}ms）。`,
        `TPOT degraded ${tpotDegradationRatio}x under concurrency (baseline ${baselineTpotMs.p50}ms -> burst ${burstTpotMs.p50}ms).`,
      ),
    );
    score -= 6;
  }
  if (maxChunkStallMs !== null && maxChunkStallMs >= 4000) {
    warnings.push(
      pickText(
        locale,
        `流式输出中观测到最长 ${maxChunkStallMs}ms 的单次卡顿停顿。`,
        `Observed worst intra-stream pause of ${maxChunkStallMs}ms.`,
      ),
    );
    score -= maxChunkStallMs >= 8000 ? 10 : 5;
  }
  if (ttftJitterCvPct !== null && ttftJitterCvPct >= 55) {
    warnings.push(
      pickText(
        locale,
        `首 Token 延迟抖动较大（变异系数 CV=${ttftJitterCvPct}%）。`,
        `High TTFT latency jitter (CV=${ttftJitterCvPct}%).`,
      ),
    );
    score -= 5;
  }
  if (routingDriftDetected) {
    warnings.push(
      pickText(
        locale,
        `检测到疑似动态切流/路由漂移：响应回传了多个不同模型 ID (${observedModels.join(', ')})。`,
        `Suspected routing drift detected: responses echoed multiple distinct model IDs (${observedModels.join(', ')}).`,
      ),
    );
    score -= 20;
  }

  const stabilityScore = totalRequests === 0 ? 0 : Math.max(0, Math.min(100, Math.round(score)));
  let verdict: StabilityVerdict;
  if (availabilityPct >= 99 && stabilityScore >= 90 && !routingDriftDetected) verdict = 'rock_solid';
  else if (availabilityPct >= 95 && stabilityScore >= 75) verdict = 'stable';
  else if (availabilityPct >= 80 && stabilityScore >= 50) verdict = 'degraded';
  else verdict = 'unstable';

  const status = verdict === 'rock_solid' || verdict === 'stable'
    ? warnings.length > 0
      ? 'warn'
      : 'pass'
    : verdict === 'degraded'
      ? 'warn'
      : 'fail';

  return {
    report: {
      status,
      verdict,
      stabilityScore,
      protocolUsed: opts.format,
      totalRequests,
      successCount,
      failureCount,
      availabilityPct,
      sequentialCount,
      burstWaveCount: burstWaves,
      concurrency,
      rateLimitCount,
      serverErrorCount,
      clientErrorCount,
      timeoutCount,
      networkErrorCount,
      incompleteStreamCount,
      emptyResponseCount,
      bufferedStreamCount,
      maxConsecutiveFailures,
      httpStatusCounts,
      errorCategoryCounts,
      baselineTtftMs,
      burstTtftMs,
      ttftDegradationRatio,
      baselineTpotMs,
      burstTpotMs,
      tpotDegradationRatio,
      overallTtftMs,
      overallTpotMs,
      overallTotalMs,
      ttftJitterCvPct,
      totalLatencyJitterCvPct,
      maxChunkStallMs,
      aggregateBurstTps,
      observedModels,
      routingDriftDetected,
      warnings,
      probes,
    },
    usages,
  };
}
