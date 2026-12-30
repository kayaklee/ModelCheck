import type { ApiFormat, GenerationAttempt, HarnessName } from './types.js';
import { executeInstrumentedRequest, type InstrumentedResponse } from './http-client.js';
import { executeHarnessPrompt } from './harness/runner.js';
import { endpointForFormat, resolveEndpoints } from './url-resolver.js';

interface GenerationOptions {
  baseUrl?: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  model: string;
  format: ApiFormat;
  prompt: string;
  maxTokens: number;
  timeoutMs: number;
  idleTimeoutMs: number;
  signal?: AbortSignal;
  effort?: string;
  json?: boolean;
  onTextDelta?: (text: string, delta: string) => boolean | void;
}

export function reachedOutputLimit(res: InstrumentedResponse, limit?: number): boolean {
  const reason = res.finishReason?.toLowerCase();
  if (reason === 'length' || reason === 'max_tokens' || reason === 'max_output_tokens') return true;
  if (reason === 'incomplete' && res.incompleteReason === 'max_output_tokens') return true;
  // Some relays omit the finish signal. Never override a normal stop on a complete answer.
  return !reason && !!limit && res.usage.reportedUsagePresent && res.usage.outputTokens >= limit &&
    (!res.text.trim() || (res.text.trimStart().startsWith('{') && !res.text.trimEnd().endsWith('}')));
}

function outcomeOf(res: InstrumentedResponse, limit?: number): GenerationAttempt['outcome'] {
  if (res.errorCategory === 'aborted') return 'aborted';
  if (res.errorCategory === 'timeout' || [408, 504, 524].includes(res.httpStatus)) return 'timeout';
  if (res.httpStatus === 404) return 'unavailable';
  if (res.errorCategory === 'refusal' || /^(refusal|content_filter|safety|blocklist|prohibited_content|recitation)$/i.test(res.finishReason ?? '') ||
      res.incompleteReason === 'content_filter') return 'refusal';
  if (!res.ok || res.finishReason === 'failed') return 'service_error';
  if (reachedOutputLimit(res, limit)) return 'truncated';
  if (/^(incomplete|cancelled|in_progress|paused|pause_turn)$/i.test(res.finishReason ?? '') || (res.isStream && !res.streamCompleted) || !res.text.trim()) return 'incomplete';
  return 'completed';
}

/** Record the provider's outcome without initiating a request or retry. */
export function generationAttempt(res: InstrumentedResponse, maxTokens?: number, intentionallyStopped = false): GenerationAttempt {
  return {
    maxTokens, stream: res.isStream, httpStatus: res.httpStatus, latencyMs: res.timing.totalMs,
    finishReason: res.finishReason, incompleteReason: res.incompleteReason,
    outcome: intentionallyStopped && res.ok ? 'completed' : outcomeOf(res, maxTokens),
    usage: res.usage, error: res.error,
  };
}

/** Shared text generation for fingerprint samples and diagnosis.
 * Protocol conformance, performance and SLA probes deliberately measure the first attempt. */
export async function generateText(opts: GenerationOptions) {
  const attempts: GenerationAttempt[] = [];
  const endpoints = opts.harness ? undefined : resolveEndpoints(opts.baseUrl!);
  const { format, model, prompt, timeoutMs, idleTimeoutMs, signal } = opts;
  let intentionallyStopped = false;
  const onTextDelta = opts.onTextDelta && ((text: string, delta: string) => {
    intentionallyStopped = opts.onTextDelta!(text, delta) === true;
    return intentionallyStopped;
  });
  let stream = true;
  let effort = opts.effort === 'default' ? undefined : opts.effort;
  let limit = opts.maxTokens;
  let legacyChat = false;
  let includeStreamUsage = true;
  let expanded = false;
  let limited = false;
  async function invoke(): Promise<InstrumentedResponse> {
    const timing = { timeoutMs, idleTimeoutMs, signal, onTextDelta };
    if (opts.harness) {
      return executeHarnessPrompt({ ...timing, harness: opts.harness, binaryPath: opts.harnessBinaryPath,
        model, prompt, effort });
    }
    const headers: Record<string, string> = { ...opts.extraHeaders, Accept: stream ? 'text/event-stream' : 'application/json' };
    const messages = [{ role: 'user', content: prompt }];
    let body: Record<string, unknown>;
    if (format === 'anthropic') {
      headers['x-api-key'] = opts.apiKey!;
      headers['anthropic-version'] = '2023-06-01';
      body = { model, messages, stream, max_tokens: limit };
      if (effort && effort !== 'none') {
        body.thinking = { type: 'adaptive' };
        body.output_config = { effort };
      }
    } else if (format === 'gemini') {
      headers['x-goog-api-key'] = opts.apiKey!;
      const generationConfig: Record<string, unknown> = { maxOutputTokens: limit };
      if (opts.json) generationConfig.responseMimeType = 'application/json';
      if (effort) generationConfig.thinkingConfig = { thinkingLevel: effort.toUpperCase() };
      body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig };
    } else {
      headers.Authorization = 'Bearer ' + opts.apiKey;
      if (format === 'responses') {
        body = { model, input: messages, stream, store: false, max_output_tokens: limit };
        if (effort) body.reasoning = { effort };
      } else {
        body = { model, messages, stream, [legacyChat ? 'max_tokens' : 'max_completion_tokens']: limit };
        if (stream && includeStreamUsage) body.stream_options = { include_usage: true };
        if (effort) body.reasoning_effort = effort;
      }
    }
    return executeInstrumentedRequest({
      ...timing, method: 'POST', url: endpointForFormat(endpoints!, format, model, stream),
      format, headers, body, apiKeyToRedact: opts.apiKey,
    });
  }

  // Every transition is one-way. Compatibility fallbacks require explicit evidence.
  for (;;) {
    const res = await invoke();
    const maxTokens = opts.harness ? undefined : limit;
    // A fingerprint reader may already have the full requested number sequence.
    const attempt = generationAttempt(res, maxTokens, intentionallyStopped);
    attempts.push(attempt);
    const { outcome } = attempt;
    if (!signal?.aborted && !opts.harness) {
      const message = res.error ?? '';
      if (outcome === 'truncated' && !expanded && !limited && limit < 65536) {
        limit = Math.min(65536, limit * 2);
        expanded = true;
        continue;
      }
      if ([400, 404, 405, 422, 501].includes(res.httpStatus)) {
        if (format === 'openai' && !legacyChat && /max_completion_tokens/i.test(message) && /unsupported|unknown|unexpected|unrecognized/i.test(message)) {
          legacyChat = true;
          continue;
        }
        if (format === 'openai' && stream && includeStreamUsage && /stream_options|include_usage/i.test(message)) {
          includeStreamUsage = false;
          continue;
        }
        if (stream && /\bstream(?:ing|_options|GenerateContent)?\b|event-stream/i.test(message) &&
            !/model.+(?:does not exist|not found|unavailable)/i.test(message)) {
          stream = false;
          continue;
        }
        if (effort && /thinking|reasoning|effort|output_config/i.test(message)) {
          effort = undefined;
          continue;
        }
        const cap = /max[_ ]?(?:completion[_ ]?|output[_ ]?)?tokens.{0,80}?(?:at most|less than or equal to|<=|>|maximum(?: is)?|limit(?: is)?|only supports)\s*[:=]?\s*(\d+)/i.exec(message);
        if (!limited && cap && Number(cap[1]) > 0 && Number(cap[1]) < limit && (!expanded || Number(cap[1]) > opts.maxTokens)) {
          limit = Number(cap[1]);
          limited = true;
          continue;
        }
      }
    }
    return { res, attempts, outcome, latencyMs: attempts.reduce((sum, a) => sum + a.latencyMs, 0) };
  }
}
