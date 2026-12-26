import { budgets } from '../evaluation-policy.js';
import { reachedOutputLimit } from '../generation.js';
import type {
  ApiFormat,
  BenchmarkSampleRecord,
  HarnessName,
  NormalizedUsage,
  PerformanceReport,
} from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import { executeHarnessPrompt } from '../harness/runner.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';
import { computeDistribution, round2 } from '../stats.js';

export interface RunPerformanceBenchmarkOptions {
  baseUrl?: string;
  apiKey?: string;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  model: string;
  format: ApiFormat;
  samples?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onSample?: (sample: BenchmarkSampleRecord) => void;
}

interface WorkloadPrompt {
  profile: BenchmarkSampleRecord['promptProfile'];
  maxTokens: number;
  prompt: string;
}

const WORKLOADS: WorkloadPrompt[] = [
  {
    profile: 'short',
    maxTokens: budgets.basic.maxTokens,
    prompt: 'Briefly explain in 3 concise sentences the difference between latency and throughput in distributed systems.',
  },
  {
    profile: 'medium_generation',
    maxTokens: budgets.basic.maxTokens,
    prompt: 'Explain step by step how an HTTP/2 connection multiplexes multiple streams over a single TCP socket, including flow control and head-of-line blocking. Write roughly 140 words.',
  },
  {
    profile: 'code_generation',
    maxTokens: budgets.basic.maxTokens,
    prompt: 'Write a clean, well-commented TypeScript implementation of an LRU cache with O(1) get and put methods using Map. Keep it concise.',
  },
];

function buildStreamRequest(format: ApiFormat, model: string, w: WorkloadPrompt): { headers: Record<string, string>; body: unknown } {
  if (format === 'anthropic') {
    return {
      headers: { 'anthropic-version': '2023-06-01', Accept: 'text/event-stream' },
      body: {
        model,
        max_tokens: w.maxTokens,
        stream: true,
        messages: [{ role: 'user', content: w.prompt }],
      },
    };
  }
  if (format === 'responses') {
    return {
      headers: { Accept: 'text/event-stream' },
      body: {
        model,
        input: [{ role: 'user', content: w.prompt }],
        max_output_tokens: w.maxTokens,
        stream: true,
        store: false,
      },
    };
  }
  if (format === 'gemini') {
    return {
      headers: { Accept: 'text/event-stream' },
      body: {
        contents: [{ role: 'user', parts: [{ text: w.prompt }] }],
        generationConfig: { maxOutputTokens: w.maxTokens },
      },
    };
  }
  return {
    headers: { Accept: 'text/event-stream' },
    body: {
      model,
      max_tokens: w.maxTokens,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: w.prompt }],
    },
  };
}

export async function runPerformanceBenchmark(opts: RunPerformanceBenchmarkOptions): Promise<{
  report: PerformanceReport;
  usages: { success: boolean; usage?: NormalizedUsage }[];
}> {
  const sampleCount = Math.max(1, Math.min(opts.samples ?? 3, 20));
  const isHarness = Boolean(opts.harness);
  const endpoints = !isHarness && opts.baseUrl ? resolveEndpoints(opts.baseUrl) : undefined;
  const url = endpoints ? endpointForFormat(endpoints, opts.format, opts.model, true) : '';

  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (!isHarness && opts.apiKey) {
    if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
    else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
    else authHeaders.Authorization = `Bearer ${opts.apiKey}`;
  }

  const records: BenchmarkSampleRecord[] = [];
  const usages: { success: boolean; usage?: NormalizedUsage }[] = [];

  for (let i = 0; i < sampleCount; i += 1) {
    if (opts.signal?.aborted) break;
    const workload = WORKLOADS[i % WORKLOADS.length];
    const res = opts.harness
      ? await executeHarnessPrompt({
          harness: opts.harness,
          binaryPath: opts.harnessBinaryPath,
          model: opts.model,
          prompt: workload.prompt,
          timeoutMs: opts.timeoutMs ?? 90_000,
          signal: opts.signal,
        })
      : await (() => {
          const { headers, body } = buildStreamRequest(opts.format, opts.model, workload);
          return executeInstrumentedRequest({
            method: 'POST',
            url,
            format: opts.format,
            headers: { ...authHeaders, ...headers },
            body,
            apiKeyToRedact: opts.apiKey,
            timeoutMs: opts.timeoutMs ?? 90_000,
            signal: opts.signal,
          });
        })();

    const truncated = reachedOutputLimit(res, isHarness ? undefined : workload.maxTokens);
    const success = res.ok && !truncated && !!res.text.trim() && (!res.isStream || res.streamCompleted);
    usages.push({ success, usage: res.usage });
    const rec: BenchmarkSampleRecord = {
      index: i + 1,
      promptProfile: workload.profile,
      protocol: opts.format,
      success,
      httpStatus: res.httpStatus,
      totalMs: res.timing.totalMs,
      ttfbMs: res.timing.ttfbMs,
      ttftMs: res.timing.ttftMs,
      firstReasoningMs: res.timing.firstReasoningMs,
      decodeWindowMs: res.timing.decodeWindowMs,
      tpotMs: res.timing.tpotMs,
      tokensPerSecond: res.timing.tokensPerSecond,
      totalTokensPerSecond: res.timing.totalTokensPerSecond,
      tpotBasis: res.timing.tpotBasis,
      itlP50Ms: res.timing.itlDistribution?.p50 ?? undefined,
      itlP95Ms: res.timing.itlDistribution?.p95 ?? undefined,
      itlMaxMs: res.timing.itlDistribution?.max ?? undefined,
      chunkCount: res.timing.chunkCount,
      contentChunkCount: res.timing.contentChunkCount,
      proxyBufferingDetected: res.timing.proxyBufferingDetected,
      usage: res.usage,
      error: res.error ?? (truncated ? 'Output token budget exhausted' : success ? undefined : 'Incomplete response'),
    };
    records.push(rec);
    opts.onSample?.(rec);
  }

  const successful = records.filter((r) => r.success);
  const successCount = successful.length;
  const failureCount = records.length - successCount;
  const successRatePct = records.length > 0 ? round2((successCount / records.length) * 100) : 0;

  const ttfbMs = computeDistribution(successful.map((r) => r.ttfbMs));
  const ttftMs = computeDistribution(successful.map((r) => r.ttftMs).filter((v): v is number => v !== undefined));
  const firstReasoningMs = computeDistribution(
    successful.map((r) => r.firstReasoningMs).filter((v): v is number => v !== undefined),
  );
  const tpotMs = computeDistribution(successful.map((r) => r.tpotMs).filter((v): v is number => v !== undefined));
  const tokensPerSecond = computeDistribution(
    successful.map((r) => r.tokensPerSecond).filter((v): v is number => v !== undefined),
  );
  const totalLatencyMs = computeDistribution(successful.map((r) => r.totalMs));
  const itlP95Ms = computeDistribution(successful.map((r) => r.itlP95Ms).filter((v): v is number => v !== undefined));
  const bufferedStreamCount = successful.filter((r) => r.proxyBufferingDetected).length;

  const status =
    successCount === 0
      ? 'fail'
      : failureCount > 0 || bufferedStreamCount > 0
        ? 'warn'
        : 'pass';

  return {
    report: {
      status,
      protocolUsed: opts.format,
      sampleCount: records.length,
      successCount,
      failureCount,
      successRatePct,
      ttfbMs,
      ttftMs,
      firstReasoningMs,
      tpotMs,
      tokensPerSecond,
      totalLatencyMs,
      itlP95Ms,
      bufferedStreamCount,
      samples: records,
    },
    usages,
  };
}
