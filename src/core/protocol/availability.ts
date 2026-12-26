import { executeInstrumentedRequest } from '../http-client.js';
import { DEFAULT_PROTOCOL_MODEL_CONCURRENCY, resolveModelConcurrency, runWithConcurrency } from '../concurrency.js';
import type { DiscoveredModel, HttpApiFormat, ModelProtocolCheck } from '../types.js';
import { endpointForFormat, type ResolvedEndpoints } from '../url-resolver.js';
import { isUnsupportedHttp } from './helpers.js';

const FORMATS: HttpApiFormat[] = ['openai', 'responses', 'anthropic', 'gemini'];

interface SampleOptions {
  endpoints: ResolvedEndpoints;
  apiKey: string;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
}

/** One small text request, also used when an audit needs to select a working format. */
export async function requestProtocolSample(
  opts: SampleOptions & { prompt?: string; maxTokens?: number },
  model: string,
  format: HttpApiFormat,
  fallback = false,
) {
  const { endpoints, apiKey, signal, prompt = 'Reply only OK.', maxTokens = 32 } = opts;
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.extraHeaders };
  let url = endpointForFormat(endpoints, format, model, false);
  const messages = [{ role: 'user', content: prompt }];
  let body: Record<string, unknown>;
  if (format === 'gemini') {
    if (fallback) url = endpoints.geminiGenerateV1Fallback(model, false);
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
  return executeInstrumentedRequest({
    method: 'POST', url, format, headers, body, apiKeyToRedact: apiKey,
    timeoutMs: Math.min(opts.timeoutMs, 25_000), signal,
  });
}

async function checkProtocol(opts: SampleOptions, model: string, protocol: HttpApiFormat): Promise<ModelProtocolCheck> {
  let res = await requestProtocolSample(opts, model, protocol);
  let latencyMs = res.timing.totalMs;
  // Only retry a known compatibility mismatch. Quota, timeout and server errors stay inconclusive.
  const fallback =
    (protocol === 'gemini' && res.httpStatus === 404) ||
    (protocol === 'anthropic' && [401, 403].includes(res.httpStatus)) ||
    (protocol === 'openai' && [400, 422].includes(res.httpStatus) && /max_completion_tokens/i.test(res.error ?? ''));
  if (fallback && !opts.signal?.aborted) {
    res = await requestProtocolSample(opts, model, protocol, true);
    latencyMs += res.timing.totalMs;
  }

  // The HTTP client extracts text using the requested protocol's response schema.
  // A 200 from a generic proxy, an error envelope or an empty result is insufficient.
  const supported = res.ok && !!res.text.trim() && res.finishReason !== 'failed';
  const unsupported = !res.ok && (
    [404, 405, 501].includes(res.httpStatus) ||
    ([400, 422].includes(res.httpStatus) && isUnsupportedHttp(res))
  );
  return {
    protocol,
    status: supported ? 'supported' : unsupported ? 'unsupported' : 'unknown',
    endpointUrl: res.evidence.url,
    authMode: protocol === 'gemini' ? 'x-goog-api-key' : protocol === 'anthropic' && !fallback ? 'x-api-key' : 'bearer',
    httpStatus: res.httpStatus,
    latencyMs: Math.round(latencyMs),
    error: supported ? undefined : (res.error ?? 'No valid text response for this protocol.').slice(0, 300),
  };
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
