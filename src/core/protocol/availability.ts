import { executeInstrumentedRequest } from '../http-client.js';
import { DEFAULT_PROTOCOL_MODEL_CONCURRENCY, resolveModelConcurrency, runWithConcurrency } from '../concurrency.js';
import type { DiscoveredModel, HttpApiFormat, ModelProtocolCheck, ProtocolSampleResult } from '../types.js';
import { endpointForFormat, type ResolvedEndpoints } from '../url-resolver.js';
import { assessSample, reportedReasoningTokens } from './helpers.js';

const FORMATS: HttpApiFormat[] = ['openai', 'responses', 'anthropic', 'gemini'];
// Reasoning can consume the entire budget before the first visible token.
const PROBE_MAX_TOKENS = 256;
const RETRY_MAX_TOKENS = 1024;

interface SampleOptions {
  endpoints: ResolvedEndpoints;
  apiKey: string;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
}

/** One small text request, also used when an audit needs to select a working format. */
export async function requestProtocolSample(
  opts: SampleOptions & { prompt?: string; maxTokens?: number; stream?: boolean },
  model: string,
  format: HttpApiFormat,
  fallback = false,
) {
  const { endpoints, apiKey, signal, prompt = 'Reply only OK.', maxTokens = PROBE_MAX_TOKENS, stream = false } = opts;
  const headers: Record<string, string> = { Accept: stream ? 'text/event-stream' : 'application/json', ...opts.extraHeaders };
  let url = endpointForFormat(endpoints, format, model, stream);
  const messages = [{ role: 'user', content: prompt }];
  let body: Record<string, unknown>;
  if (format === 'gemini') {
    if (fallback) url = endpoints.geminiGenerateV1Fallback(model, stream);
    headers['x-goog-api-key'] = apiKey;
    body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: maxTokens } };
  } else if (format === 'anthropic') {
    if (fallback) headers.Authorization = `Bearer ${apiKey}`;
    else headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    body = { model, messages, max_tokens: maxTokens };
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
    body = format === 'responses'
      ? { model, input: prompt, max_output_tokens: maxTokens, store: false }
      : { model, messages, [fallback ? 'max_completion_tokens' : 'max_tokens']: maxTokens };
  }
  if (stream && format !== 'gemini') body.stream = true;
  return executeInstrumentedRequest({
    method: 'POST', url, format, headers, body, apiKeyToRedact: apiKey,
    timeoutMs: Math.min(opts.timeoutMs, 25_000), signal,
  });
}

function sampleResult(
  res: Awaited<ReturnType<typeof requestProtocolSample>>, protocol: HttpApiFormat,
  fallback: boolean, stream: boolean, maxTokens: number,
): ProtocolSampleResult {
  const outcome = assessSample(res, protocol, stream, maxTokens);
  // Normalized usage defaults missing counts to zero. Keep unreported counts distinct
  // from a provider explicitly reporting zero, without retaining its raw payload.
  const raw = res.usage.rawUsage;
  const output = raw?.output_tokens ?? raw?.completion_tokens ?? raw?.candidatesTokenCount;
  return {
    ...outcome,
    endpointUrl: res.evidence.url,
    authMode: protocol === 'gemini' ? 'x-goog-api-key' : protocol === 'anthropic' && !fallback ? 'x-api-key' : 'bearer',
    httpStatus: res.httpStatus,
    latencyMs: Math.round(res.timing.totalMs),
    maxTokens,
    finishReason: res.finishReason,
    incompleteReason: res.incompleteReason,
    outputTokens: typeof output === 'number' && output >= 0 ? res.usage.outputTokens : undefined,
    reasoningTokens: reportedReasoningTokens(res.usage),
    error: outcome.status === 'supported' ? undefined : (res.error ??
      (outcome.textStatus === 'truncated' ? 'Output budget exhausted.' :
        stream ? 'Missing or incomplete SSE response.' : 'Missing text or normal completion.')).slice(0, 300),
  };
}

async function sampleWithBudget(
  opts: SampleOptions, model: string, protocol: HttpApiFormat, stream: boolean, fallback: boolean,
): Promise<ProtocolSampleResult> {
  const run = async (maxTokens: number) => {
    opts.signal?.throwIfAborted();
    const res = await requestProtocolSample({ ...opts, stream, maxTokens }, model, protocol, fallback);
    return sampleResult(res, protocol, fallback, stream, maxTokens);
  };
  const first = await run(PROBE_MAX_TOKENS);
  if (first.textStatus !== 'truncated') return first;
  const retry = await run(RETRY_MAX_TOKENS);
  const { maxTokens, finishReason, incompleteReason, textStatus, outputTokens, reasoningTokens } = first;
  retry.initialAttempt = { maxTokens, finishReason, incompleteReason, textStatus, outputTokens, reasoningTokens };
  retry.latencyMs += first.latencyMs;
  return retry;
}

/** Auto-selection must use the same wire format as downstream modules. */
export async function probeProtocolText(opts: SampleOptions, model: string, protocol: HttpApiFormat) {
  return sampleWithBudget(opts, model, protocol, false, false);
}

async function checkProtocol(opts: SampleOptions, model: string, protocol: HttpApiFormat): Promise<ModelProtocolCheck> {
  let result = await probeProtocolText(opts, model, protocol);
  // Keep the working endpoint, credential header and token parameter for SSE and budget retries.
  const fallback = !result.initialAttempt && (
    (protocol === 'gemini' && result.httpStatus === 404) ||
    (protocol === 'anthropic' && [401, 403].includes(result.httpStatus)) ||
    (protocol === 'openai' && [400, 422].includes(result.httpStatus) && /max_completion_tokens/i.test(result.error ?? ''))
  );
  if (fallback) {
    const priorMs = result.latencyMs;
    result = await sampleWithBudget(opts, model, protocol, false, true);
    result.latencyMs += priorMs;
  }
  const stream = result.status === 'supported'
    ? await sampleWithBudget(opts, model, protocol, true, fallback) : null;
  return { protocol, ...result, stream };
}

/** Probe the merged catalog, keeping both the request count and result order predictable. */
export async function probeCatalogProtocols(
  models: DiscoveredModel[],
  opts: SampleOptions & { modelConcurrency?: number },
  onProgress?: (completed: number, total: number) => void,
): Promise<void> {
  const limit = resolveModelConcurrency(opts, DEFAULT_PROTOCOL_MODEL_CONCURRENCY);
  let completed = 0;
  onProgress?.(completed, models.length);
  await runWithConcurrency(models, limit, opts.signal, async (model, signal) => {
    // One active request per model, including compatibility retries.
    const sample = { ...opts, signal };
    const checks: ModelProtocolCheck[] = [];
    for (const format of FORMATS) {
      signal.throwIfAborted();
      checks.push(await checkProtocol(sample, model.id, format));
    }
    signal.throwIfAborted();
    model.protocolChecks = checks;
    model.supportedProtocols = checks.filter((c) => c.status === 'supported').map((c) => c.protocol);
    onProgress?.(++completed, models.length);
  });
  opts.signal?.throwIfAborted();
}
