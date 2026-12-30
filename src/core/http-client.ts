import { Agent } from 'undici';
import { progressTimeout } from './progress-timeout.js';
import { deflateSync } from 'node:zlib';
import type {
  ApiFormat,
  NormalizedUsage,
  ProvenanceSignals,
  RequestEvidence,
  TimingMetrics,
} from './types.js';
import { computeDistribution, emptyUsage, round2 } from './stats.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

export interface InstrumentedRequestOptions {
  method?: 'GET' | 'POST';
  url: string;
  format: ApiFormat | 'raw';
  headers: Record<string, string>;
  body?: unknown;
  apiKeyToRedact?: string;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  /** Optional early stop callback for streaming (e.g. number cap in fingerprinting). */
  onTextDelta?: (accumulatedText: string, delta: string) => boolean | void;
  /** 终帧可能晚于调试用的前 40 个事件。探针在读取时统计长度，避免扩大报告留存范围。 */
  onResponsesEvent?: (event: Record<string, unknown>) => void;
  /** Optional grace period (ms) to keep draining stream for usage after early stop. */
  usageGraceMs?: number;
}

export interface StreamToolCallAccum {
  index: number;
  id: string;
  name: string;
  argumentsJson: string;
}

export interface InstrumentedResponse {
  ok: boolean;
  httpStatus: number;
  contentType: string;
  isStream: boolean;
  streamCompleted: boolean;
  hasDoneSentinel: boolean;
  rawText: string;
  json: Record<string, unknown> | null;
  text: string;
  reasoningText: string;
  toolCalls: StreamToolCallAccum[];
  finishReason?: string;
  incompleteReason?: string;
  stopSequence?: string;
  sseEventTypes: string[];
  sseEvents: Record<string, unknown>[];
  usage: NormalizedUsage;
  timing: TimingMetrics;
  provenance: ProvenanceSignals;
  responseHeaders: Record<string, string>;
  evidence: RequestEvidence;
  error?: string;
  errorCategory?: 'timeout' | 'aborted' | 'network' | 'http_4xx' | 'http_429' | 'http_5xx' | 'stream_error' | 'parse_error' | 'refusal';
}

const MIN_BUFFER_WINDOW_MS = 120;
const MIN_BUFFER_EVENTS = 3;
const MIN_BUFFER_TOKENS = 20;
const USAGE_RATIO_BOUNDS: [number, number] = [0.4, 2.5];

/**
 * Independent BPE-style token estimator (matches o200k/cl100k pre-tokenization closely:
 * digit runs in groups of 3, Latin words ~4 chars/token, CJK ~1.5 chars/token, punctuation/ws 1).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let tokens = 0;
  for (const [part] of text.matchAll(/ ?[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]| ?\p{L}+|\p{N}+|\s+|[^\s\p{L}\p{N}]+/gu)) {
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(part)) {
      tokens += 1;
    } else if (/\p{N}/u.test(part)) {
      tokens += Math.ceil(part.length / 3);
    } else if (/\p{L}/u.test(part)) {
      tokens += Math.ceil(part.length / 4);
    } else {
      tokens += 1;
    }
  }
  return tokens;
}

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'x-goog-api-key',
  'api-key',
  'x-auth-token',
  'cookie',
  'set-cookie',
]);

const SENSITIVE_QUERY_KEYS = new Set([
  'key',
  'api_key',
  'apikey',
  'token',
  'access_token',
  'auth',
  'secret',
]);

export function redactSecret(value: string, secret?: string): string {
  if (!secret || secret.length < 4) return value;
  return value.replaceAll(secret, '[REDACTED]');
}

export function redactSecrets(value: string, secrets: Iterable<string>): string {
  let out = value;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      out = out.replaceAll(secret, '[REDACTED]');
    }
  }
  return out;
}

export function collectSecretsFromHeaders(headers: Record<string, string>, explicitSecret?: string): string[] {
  const secrets = new Set<string>();
  if (explicitSecret && explicitSecret.length >= 4) {
    secrets.add(explicitSecret);
  }
  for (const [k, v] of Object.entries(headers)) {
    if (!SENSITIVE_HEADER_NAMES.has(k.toLowerCase())) continue;
    const trimmed = v.trim();
    if (!trimmed) continue;
    const stripped = trimmed.replace(/^(?:Bearer|Basic)\s+/i, '').trim();
    if (stripped.length >= 4) secrets.add(stripped);
    if (trimmed.length >= 4) secrets.add(trimmed);
  }
  return Array.from(secrets);
}

export function redactUrl(rawUrl: string, secrets: Iterable<string> = []): string {
  let safeUrl = redactSecrets(rawUrl, secrets);
  try {
    const parsed = new URL(safeUrl);
    let mutated = false;
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
      mutated = true;
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, 'REDACTED');
        mutated = true;
      }
    }
    if (mutated) safeUrl = parsed.href;
  } catch {
    // Keep redacted string if URL parsing fails
  }
  return safeUrl;
}

export function redactHeaders(headers: Record<string, string>, secret?: string | Iterable<string>): Record<string, string> {
  const secretList = typeof secret === 'string' ? [secret] : secret ? Array.from(secret) : [];
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (SENSITIVE_HEADER_NAMES.has(lk)) {
      out[k] = maskCredential(v);
    } else {
      out[k] = redactSecrets(v, secretList);
    }
  }
  return out;
}

function maskCredential(v: string): string {
  const trimmed = v.trim();
  const prefixMatch = /^((?:Bearer|Basic)\s+)/i.exec(trimmed);
  const prefix = prefixMatch ? prefixMatch[1] : '';
  return `${prefix}[REDACTED]`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function asObj(v: unknown): Record<string, unknown> {
  return isObject(v) ? v : {};
}

function asArr(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.map(asObj) : [];
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function asInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
}

function normalizeUsageObject(
  raw: Record<string, unknown> | undefined,
  format: ApiFormat | 'raw',
  promptEstimate: number,
  outputEstimate: number,
): NormalizedUsage {
  const base = emptyUsage();
  base.estimatedInputTokens = promptEstimate;
  base.estimatedOutputTokens = outputEstimate;
  if (!raw || Object.keys(raw).length === 0) return base;

  base.rawUsage = raw;

  if (format === 'gemini') {
    const prompt = asInt(raw.promptTokenCount);
    const candidates = asInt(raw.candidatesTokenCount);
    const thoughts = asInt(raw.thoughtsTokenCount) ?? 0;
    const cached = asInt(raw.cachedContentTokenCount) ?? 0;
    const total = asInt(raw.totalTokenCount);
    if (prompt !== undefined || candidates !== undefined || total !== undefined) {
      base.reportedUsagePresent = true;
      base.inputTokens = prompt ?? 0;
      base.cacheReadTokens = cached;
      base.uncachedInputTokens = Math.max(0, base.inputTokens - cached);
      base.visibleOutputTokens = candidates ?? 0;
      base.reasoningTokens = thoughts;
      base.outputTokens = (candidates ?? 0) + thoughts;
      base.totalTokens = total ?? base.inputTokens + base.outputTokens;
      if (total !== undefined && prompt !== undefined && candidates !== undefined) {
        base.totalArithmeticMatches = Math.abs(total - (prompt + candidates + thoughts)) <= 2;
      }
    }
  } else if (format === 'anthropic') {
    const inp = asInt(raw.input_tokens);
    const cacheRead = asInt(raw.cache_read_input_tokens) ?? 0;
    const cacheWrite = asInt(raw.cache_creation_input_tokens) ?? 0;
    const out = asInt(raw.output_tokens);
    const outDetails = asObj(raw.output_tokens_details);
    const thinking = asInt(outDetails.thinking_tokens) ?? asInt(outDetails.reasoning_tokens) ?? 0;
    if (inp !== undefined || out !== undefined) {
      base.reportedUsagePresent = true;
      // Anthropic reports uncached input_tokens separately from cache_creation and cache_read
      base.uncachedInputTokens = inp ?? 0;
      base.cacheReadTokens = cacheRead;
      base.cacheWriteTokens = cacheWrite;
      base.inputTokens = base.uncachedInputTokens + cacheRead + cacheWrite;
      base.outputTokens = out ?? 0;
      base.reasoningTokens = thinking;
      base.visibleOutputTokens = Math.max(0, base.outputTokens - thinking);
      base.totalTokens = base.inputTokens + base.outputTokens;
      base.totalArithmeticMatches = true;
    }
  } else if (format === 'responses') {
    const inp = asInt(raw.input_tokens) ?? asInt(raw.prompt_tokens);
    const out = asInt(raw.output_tokens) ?? asInt(raw.completion_tokens);
    const total = asInt(raw.total_tokens);
    const inDetails = asObj(raw.input_tokens_details ?? raw.prompt_tokens_details);
    const outDetails = asObj(raw.output_tokens_details ?? raw.completion_tokens_details);
    const cached = asInt(inDetails.cached_tokens) ?? 0;
    const reasoning = asInt(outDetails.reasoning_tokens) ?? 0;
    if (inp !== undefined || out !== undefined || total !== undefined) {
      base.reportedUsagePresent = true;
      base.inputTokens = inp ?? 0;
      base.cacheReadTokens = cached;
      base.uncachedInputTokens = Math.max(0, base.inputTokens - cached);
      base.outputTokens = out ?? 0;
      base.reasoningTokens = reasoning;
      base.visibleOutputTokens = Math.max(0, base.outputTokens - reasoning);
      base.totalTokens = total ?? base.inputTokens + base.outputTokens;
      if (total !== undefined && inp !== undefined && out !== undefined) {
        base.totalArithmeticMatches = Math.abs(total - (inp + out)) <= 2;
      }
    }
  } else {
    // OpenAI Chat Completions (and generic raw)
    const inp = asInt(raw.prompt_tokens) ?? asInt(raw.input_tokens);
    const out = asInt(raw.completion_tokens) ?? asInt(raw.output_tokens);
    const total = asInt(raw.total_tokens);
    const inDetails = asObj(raw.prompt_tokens_details ?? raw.input_tokens_details);
    const outDetails = asObj(raw.completion_tokens_details ?? raw.output_tokens_details);
    const cached = asInt(inDetails.cached_tokens) ?? asInt(raw.prompt_cache_hit_tokens) ?? 0;
    const cacheWrite = asInt(raw.cache_creation_input_tokens) ?? 0;
    const reasoning = asInt(outDetails.reasoning_tokens) ?? 0;
    if (inp !== undefined || out !== undefined || total !== undefined) {
      base.reportedUsagePresent = true;
      base.inputTokens = inp ?? 0;
      base.cacheReadTokens = cached;
      base.cacheWriteTokens = cacheWrite;
      base.uncachedInputTokens = Math.max(0, base.inputTokens - cached);
      base.outputTokens = out ?? 0;
      base.reasoningTokens = reasoning;
      base.visibleOutputTokens = Math.max(0, base.outputTokens - reasoning);
      base.totalTokens = total ?? base.inputTokens + base.outputTokens;
      if (total !== undefined && inp !== undefined && out !== undefined) {
        base.totalArithmeticMatches = Math.abs(total - (inp + out)) <= 2;
      }
    }
  }

  if (base.reportedUsagePresent && promptEstimate >= 20 && base.inputTokens > 0) {
    base.inputTokenRatio = round2(base.inputTokens / promptEstimate);
  }
  if (base.reportedUsagePresent && outputEstimate >= 10 && base.visibleOutputTokens > 0) {
    base.outputTokenRatio = round2(base.visibleOutputTokens / outputEstimate);
  }
  return base;
}

function collectProvenancePaths(value: unknown, path: string, out: { path: string; type: string }[], depth = 0): void {
  if (depth > 8 || out.length >= 24) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < Math.min(value.length, 6); i += 1) {
      collectProvenancePaths(value[i], `${path}[]`, out, depth + 1);
    }
    return;
  }
  if (!isObject(value)) return;
  for (const [k, v] of Object.entries(value)) {
    const childPath = `${path}.${k}`;
    const norm = k.toLowerCase().replace(/[_-]/g, '');
    if (
      norm.includes('signature') ||
      norm.includes('fingerprint') ||
      norm.includes('encryptedcontent') ||
      norm.includes('redactedcontent') ||
      norm.includes('redactedthinking') ||
      norm.includes('amazonbedrockinvocationmetrics')
    ) {
      const t = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
      if (!out.some((x) => x.path === childPath)) {
        out.push({ path: childPath, type: t });
      }
    }
    collectProvenancePaths(v, childPath, out, depth + 1);
  }
}

function extractResponseHeaders(headers: Headers, secrets: string[]): {
  all: Record<string, string>;
  rateLimits: Record<string, string>;
  upstreamRequestId?: string;
  serverHeader?: string;
  contentEncoding?: string;
} {
  const all: Record<string, string> = {};
  const rateLimits: Record<string, string> = {};
  let upstreamRequestId: string | undefined;
  let serverHeader: string | undefined;
  let contentEncoding: string | undefined;

  headers.forEach((value, key) => {
    const lk = key.toLowerCase();
    const safeVal = SENSITIVE_HEADER_NAMES.has(lk) ? '[REDACTED]' : redactSecrets(value, secrets);
    all[lk] = safeVal;
    if (lk.includes('ratelimit') || lk.includes('rate-limit') || lk === 'retry-after') {
      rateLimits[lk] = safeVal;
    }
    if (
      !upstreamRequestId &&
      (lk === 'x-request-id' ||
        lk === 'request-id' ||
        lk === 'openai-request-id' ||
        lk === 'anthropic-request-id' ||
        lk === 'eo-log-uuid' ||
        lk === 'cf-ray')
    ) {
      upstreamRequestId = safeVal;
    }
    if (lk === 'server') serverHeader = safeVal;
    if (lk === 'content-encoding') contentEncoding = safeVal;
  });

  return { all, rateLimits, upstreamRequestId, serverHeader, contentEncoding };
}

function extractGeminiCandidate(d: Record<string, unknown>): {
  text: string;
  reasoning: string;
  finishReason: string;
  toolCalls: { id: string; name: string; args: Record<string, unknown>; thoughtSignature?: string }[];
} {
  const candidates = asArr(d.candidates);
  const cand = candidates.find((c) => c.index === 0) ?? candidates[0] ?? {};
  const parts = asArr(asObj(cand.content).parts);
  let text = '';
  let reasoning = '';
  const toolCalls: { id: string; name: string; args: Record<string, unknown>; thoughtSignature?: string }[] = [];

  for (const part of parts) {
    if (part.thought === true && typeof part.text === 'string') {
      reasoning += part.text;
    } else if (typeof part.text === 'string') {
      text += part.text;
    }
    if (isObject(part.functionCall)) {
      const fc = part.functionCall;
      toolCalls.push({
        id: asStr(fc.id) || `gemini_call_${toolCalls.length}`,
        name: asStr(fc.name),
        args: asObj(fc.args),
        thoughtSignature: asStr(part.thoughtSignature) || undefined,
      });
    }
  }

  const blocked = asStr(asObj(d.promptFeedback).blockReason);
  let finish = asStr(cand.finishReason);
  if (blocked && blocked !== 'BLOCK_REASON_UNSPECIFIED') {
    finish = 'content_filter';
  }
  return { text, reasoning, finishReason: finish, toolCalls };
}

function extractResponsesOutput(resp: Record<string, unknown>): {
  text: string;
  reasoning: string;
  toolCalls: StreamToolCallAccum[];
} {
  let text = '';
  let reasoning = '';
  const toolCalls: StreamToolCallAccum[] = [];
  const items = asArr(resp.output);
  for (const item of items) {
    const type = asStr(item.type);
    if (type === 'message') {
      for (const block of asArr(item.content)) {
        const btype = asStr(block.type);
        if (btype === 'output_text' || btype === 'text') {
          text += asStr(block.text);
        }
      }
    } else if (type === 'reasoning') {
      for (const summary of asArr(item.summary)) {
        reasoning += asStr(summary.text);
      }
    } else if (type === 'function_call') {
      toolCalls.push({
        index: toolCalls.length,
        id: asStr(item.call_id) || asStr(item.id),
        name: asStr(item.name),
        argumentsJson: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments ?? {}),
      });
    }
  }
  if (!text && typeof resp.output_text === 'string') {
    text = resp.output_text;
  }
  return { text, reasoning, toolCalls };
}

function mergeUsageRaw(prev: Record<string, unknown>, next: unknown): Record<string, unknown> {
  if (!isObject(next)) return prev;
  const merged: Record<string, unknown> = { ...prev };
  for (const [k, v] of Object.entries(next)) {
    if (v === null || v === undefined) continue;
    if (isObject(v) && isObject(merged[k])) {
      merged[k] = { ...asObj(merged[k]), ...v };
    } else {
      merged[k] = v;
    }
  }
  return merged;
}

function bodyPreviewText(body: unknown, secrets: string[]): string | undefined {
  if (body === undefined || body === null) return undefined;
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  const safe = redactSecrets(serialized, secrets);
  return safe.length > 2400 ? `${safe.slice(0, 2400)}... [truncated ${safe.length} chars]` : safe;
}

/**
 * Extracts only human/prompt text from OpenAI Chat, Responses, Anthropic, and Gemini request payloads
 * (skipping JSON syntax keys and base64 image/PDF blobs) + realistic chat-template overhead (~4 tok/msg).
 */
export function estimatePromptTextTokens(body: unknown): number {
  if (!isObject(body)) return typeof body === 'string' ? estimateTokens(body) : 0;
  let tokens = 0;
  let msgCount = 0;

  const walkContent = (c: unknown): void => {
    if (typeof c === 'string') {
      if (!c.startsWith('data:') && c.length > 0) tokens += estimateTokens(c);
      return;
    }
    if (Array.isArray(c)) {
      for (const item of c) walkContent(item);
      return;
    }
    if (!isObject(c)) return;
    const t = asStr(c.type);
    if (t === 'image' || t === 'image_url' || t === 'input_image' || t === 'file' || t === 'input_file') return;
    if (t === 'document') {
      const src = asObj(c.source);
      if (asStr(src.media_type) === 'text/plain' && typeof src.data === 'string') {
        tokens += estimateTokens(src.data);
      }
      return;
    }
    if (typeof c.text === 'string') tokens += estimateTokens(c.text);
    if (typeof c.content === 'string') tokens += estimateTokens(c.content);
    else if (Array.isArray(c.content)) walkContent(c.content);
    if (Array.isArray(c.parts)) walkContent(c.parts);
    if (typeof c.output === 'string') tokens += estimateTokens(c.output);
  };

  if (body.system !== undefined) {
    msgCount += 1;
    walkContent(body.system);
  }
  if (typeof body.instructions === 'string') {
    msgCount += 1;
    tokens += estimateTokens(body.instructions);
  }
  if (body.systemInstruction !== undefined) {
    msgCount += 1;
    walkContent(body.systemInstruction);
  }
  if (Array.isArray(body.messages)) {
    for (const m of body.messages) {
      msgCount += 1;
      walkContent(m);
    }
  }
  if (body.input !== undefined) {
    if (typeof body.input === 'string') {
      msgCount += 1;
      tokens += estimateTokens(body.input);
    } else if (Array.isArray(body.input)) {
      for (const m of body.input) {
        msgCount += 1;
        walkContent(m);
      }
    }
  }
  if (Array.isArray(body.contents)) {
    for (const c of body.contents) {
      msgCount += 1;
      walkContent(c);
    }
  }

  return tokens + msgCount * 4 + (msgCount > 0 ? 4 : 0);
}

// Node fetch otherwise has its own five-minute header/body deadlines.
const longRequestDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

export async function executeInstrumentedRequest(
  opts: InstrumentedRequestOptions,
): Promise<InstrumentedResponse> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const startedEpoch = Date.now();
  const t0 = performance.now();

  const reqHeaders: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    ...opts.headers,
  };
  if (opts.body !== undefined && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  const secretsToRedact = collectSecretsFromHeaders(reqHeaders, opts.apiKeyToRedact);

  const promptEstimate = opts.body ? estimatePromptTextTokens(opts.body) : 0;

  const controller = new AbortController();
  let timedOut = false;
  const deadline = progressTimeout(timeoutMs, opts.idleTimeoutMs, () => {
    timedOut = true;
    controller.abort();
  });
  const combinedSignal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal;

  let httpStatus = 0;
  let contentType = '';
  let isStream = false;
  let streamCompleted = false;
  let hasDoneSentinel = false;
  let rawText = '';
  let json: Record<string, unknown> | null = null;
  let text = '';
  let reasoningText = '';
  const toolCallMap = new Map<number, StreamToolCallAccum>();
  let finishReason: string | undefined;
  let incompleteReason: string | undefined;
  let stopSequence: string | undefined;
  const sseEventTypes: string[] = [];
  const sseEvents: Record<string, unknown>[] = [];
  let rawUsage: Record<string, unknown> = {};

  let ttfbMs = 0;
  let firstVisibleAt: number | undefined;
  let firstVisibleChunkChars = 0;
  let lastVisibleAt: number | undefined;
  let firstReasoningAt: number | undefined;
  let chunkCount = 0;
  let contentChunkCount = 0;
  const itlDeltas: number[] = [];

  let responseHeaders: Record<string, string> = {};
  const provenance: ProvenanceSignals = {
    rateLimitHeaders: {},
    signalPaths: [],
  };

  let error: string | undefined;
  let errorCategory: InstrumentedResponse['errorCategory'];

  const recordVisibleDelta = (delta: string) => {
    if (!delta) return;
    deadline.progress();
    const now = performance.now();
    if (firstVisibleAt === undefined) {
      firstVisibleAt = now;
      firstVisibleChunkChars = delta.length;
    } else if (lastVisibleAt !== undefined) {
      itlDeltas.push(Math.max(0, now - lastVisibleAt));
    }
    lastVisibleAt = now;
    contentChunkCount += 1;
    text += delta;
  };

  const recordReasoningDelta = (delta: string) => {
    if (!delta) return;
    deadline.progress();
    if (firstReasoningAt === undefined) firstReasoningAt = performance.now();
    reasoningText += delta;
  };

  const recordMetadata = (obj: Record<string, unknown>) => {
    const modelField =
      opts.format === 'gemini'
        ? asStr(obj.modelVersion)
        : asStr(obj.model) || asStr(asObj(obj.message).model) || asStr(asObj(obj.response).model);
    if (modelField) provenance.reportedModel = modelField;
    const idField =
      opts.format === 'gemini'
        ? asStr(obj.responseId)
        : asStr(obj.id) || asStr(asObj(obj.message).id) || asStr(asObj(obj.response).id);
    if (idField && !provenance.responseId) provenance.responseId = idField;
    const fp = asStr(obj.system_fingerprint);
    if (fp) provenance.systemFingerprint = fp;
  };

  try {
    const fetchRes = await fetch(opts.url, {
      method,
      headers: reqHeaders,
      body: opts.body !== undefined ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined,
      signal: combinedSignal,
      redirect: 'follow',
      ...(Math.max(timeoutMs, opts.idleTimeoutMs ?? 0) >= 300_000 ? { dispatcher: longRequestDispatcher } : {}),
    });

    ttfbMs = performance.now() - t0;
    httpStatus = fetchRes.status;
    contentType = fetchRes.headers.get('content-type') ?? '';
    const hdrs = extractResponseHeaders(fetchRes.headers, secretsToRedact);
    responseHeaders = hdrs.all;
    provenance.rateLimitHeaders = hdrs.rateLimits;
    provenance.upstreamRequestId = hdrs.upstreamRequestId;
    provenance.serverHeader = hdrs.serverHeader;
    provenance.contentEncoding = hdrs.contentEncoding;

    if (!fetchRes.ok) {
      rawText = await fetchRes.text();
      try {
        const parsed = JSON.parse(rawText);
        if (isObject(parsed)) json = parsed;
      } catch {
        // non-JSON error body
      }
      const errObj = asObj(json?.error);
      const errMsg =
        asStr(errObj.message) ||
        asStr(json?.message) ||
        asStr(json?.detail) ||
        rawText.trim().slice(0, 400) ||
        fetchRes.statusText;
      error = redactSecrets(`HTTP ${httpStatus}: ${errMsg}`, secretsToRedact);
      errorCategory = httpStatus === 429 ? 'http_429' : httpStatus >= 500 ? 'http_5xx' : 'http_4xx';
    } else if (contentType.toLowerCase().includes('text/event-stream')) {
      isStream = true;
      if (!fetchRes.body) {
        error = 'Empty SSE stream body';
        errorCategory = 'stream_error';
      } else {
        const reader = fetchRes.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let earlyStopped = false;
        let graceDeadline = Infinity;
        let activeAnthropicToolIndex = -1;

        const handleSseFrame = (frame: string) => {
          const lines = frame.split(/\r\n|\r|\n/);
          let eventName = '';
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
          }
          const payload = dataLines.join('\n').trim();
          if (!payload) return;
          chunkCount += 1;

          if (payload === '[DONE]') {
            hasDoneSentinel = true;
            streamCompleted = true;
            sseEventTypes.push('[DONE]');
            return;
          }

          let data: Record<string, unknown>;
          try {
            const parsed = JSON.parse(payload);
            if (!isObject(parsed)) return;
            data = parsed;
          } catch {
            if (!earlyStopped) {
              error = redactSecrets(`Invalid JSON in SSE chunk: ${payload.slice(0, 120)}`, secretsToRedact);
              errorCategory = 'parse_error';
            }
            return;
          }

          const evType = asStr(data.type) || eventName || 'chunk';
          if (sseEventTypes.length < 400) sseEventTypes.push(evType);
          if (sseEvents.length < 40) sseEvents.push(data);

          const usage = asObj(data.usage ?? asObj(data.response).usage ?? asObj(data.message).usage);
          const details = asObj(usage.output_tokens_details ?? usage.completion_tokens_details);
          const geminiUsage = asObj(data.usageMetadata);
          deadline.observeTokens(
            asInt(usage.output_tokens) ?? asInt(usage.completion_tokens) ?? asInt(geminiUsage.candidatesTokenCount),
            asInt(details.thinking_tokens) ?? asInt(details.reasoning_tokens) ?? asInt(geminiUsage.thoughtsTokenCount),
            evType === 'message_start',
          );
          recordMetadata(data);
          collectProvenancePaths(data, 'sse', provenance.signalPaths);

          if (data.error || data.type === 'error') {
            if (!earlyStopped) {
              const eObj = asObj(data.error);
              error = redactSecrets(
                asStr(eObj.message) || asStr(data.message) || 'Upstream stream error event',
                secretsToRedact,
              );
              errorCategory = 'stream_error';
            }
            return;
          }

          if (opts.format === 'openai') {
            if (data.usage) rawUsage = mergeUsageRaw(rawUsage, data.usage);
            const choices = asArr(data.choices);
            const choice = choices.find((c) => c.index === 0) ?? choices[0];
            if (choice) {
              const delta = asObj(choice.delta);
              if (asStr(delta.reasoning_content)) recordReasoningDelta(asStr(delta.reasoning_content));
              else if (asStr(delta.reasoning)) recordReasoningDelta(asStr(delta.reasoning));
              if (asStr(delta.refusal)) {
                finishReason = 'refusal';
                error = redactSecrets(`Model refused: ${asStr(delta.refusal)}`, secretsToRedact);
                errorCategory = 'refusal';
              }
              if (typeof delta.content === 'string' && delta.content.length > 0) {
                recordVisibleDelta(delta.content);
                if (!earlyStopped && opts.onTextDelta?.(text, delta.content) === true) {
                  earlyStopped = true;
                  graceDeadline = performance.now() + (opts.usageGraceMs ?? 1500);
                }
              }
              if (Array.isArray(delta.tool_calls)) {
                for (const tc of asArr(delta.tool_calls)) {
                  const idx = asInt(tc.index) ?? 0;
                  const existing = toolCallMap.get(idx) ?? { index: idx, id: '', name: '', argumentsJson: '' };
                  if (asStr(tc.id)) existing.id = asStr(tc.id);
                  const fn = asObj(tc.function);
                  if (asStr(fn.name)) { deadline.progress(); existing.name += asStr(fn.name); }
                  if (typeof fn.arguments === 'string') {
                    if (fn.arguments) deadline.progress();
                    existing.argumentsJson += fn.arguments;
                    if (firstVisibleAt === undefined) firstVisibleAt = performance.now();
                    lastVisibleAt = performance.now();
                    contentChunkCount += 1;
                  }
                  toolCallMap.set(idx, existing);
                }
              }
              if (asStr(choice.finish_reason)) finishReason = asStr(choice.finish_reason);
            }
          } else if (opts.format === 'anthropic') {
            if (data.type === 'message_start') {
              const msg = asObj(data.message);
              recordMetadata(msg);
              if (msg.usage) rawUsage = mergeUsageRaw(rawUsage, msg.usage);
            } else if (data.type === 'content_block_start') {
              const block = asObj(data.content_block);
              const idx = asInt(data.index) ?? toolCallMap.size;
              if (block.type === 'thinking' || block.type === 'redacted_thinking') {
                if (firstReasoningAt === undefined) firstReasoningAt = performance.now();
                if (asStr(block.thinking)) recordReasoningDelta(asStr(block.thinking));
              } else if (block.type === 'text' && asStr(block.text)) {
                recordVisibleDelta(asStr(block.text));
              } else if (block.type === 'tool_use') {
                deadline.progress();
                activeAnthropicToolIndex = idx;
                toolCallMap.set(idx, {
                  index: idx,
                  id: asStr(block.id),
                  name: asStr(block.name),
                  argumentsJson: '',
                });
              }
            } else if (data.type === 'content_block_delta') {
              const delta = asObj(data.delta);
              if (delta.type === 'thinking_delta') {
                recordReasoningDelta(asStr(delta.thinking));
              } else if (delta.type === 'text_delta') {
                const part = asStr(delta.text);
                if (part) {
                  recordVisibleDelta(part);
                  if (!earlyStopped && opts.onTextDelta?.(text, part) === true) {
                    earlyStopped = true;
                    graceDeadline = performance.now() + (opts.usageGraceMs ?? 1500);
                  }
                }
              } else if (delta.type === 'input_json_delta') {
                const idx = asInt(data.index) ?? activeAnthropicToolIndex;
                const existing = toolCallMap.get(idx);
                if (existing) {
                  if (asStr(delta.partial_json)) deadline.progress();
                  existing.argumentsJson += asStr(delta.partial_json);
                  if (firstVisibleAt === undefined) firstVisibleAt = performance.now();
                  lastVisibleAt = performance.now();
                  contentChunkCount += 1;
                }
              }
            } else if (data.type === 'message_delta') {
              const delta = asObj(data.delta);
              if (asStr(delta.stop_reason)) finishReason = asStr(delta.stop_reason);
              if (asStr(delta.stop_sequence)) stopSequence = asStr(delta.stop_sequence);
              if (data.usage) rawUsage = mergeUsageRaw(rawUsage, data.usage);
            } else if (data.type === 'message_stop') {
              streamCompleted = true;
            }
          } else if (opts.format === 'responses') {
            const type = asStr(data.type);
            opts.onResponsesEvent?.(data);
            if (type === 'response.created' || type === 'response.in_progress') {
              recordMetadata(asObj(data.response));
            } else if (type.startsWith('response.reasoning')) {
              if (firstReasoningAt === undefined) firstReasoningAt = performance.now();
              if (typeof data.delta === 'string') recordReasoningDelta(data.delta);
            } else if (type === 'response.output_text.delta') {
              const part = asStr(data.delta);
              if (part) {
                recordVisibleDelta(part);
                if (!earlyStopped && opts.onTextDelta?.(text, part) === true) {
                  earlyStopped = true;
                  graceDeadline = performance.now() + (opts.usageGraceMs ?? 1500);
                }
              }
            } else if (type === 'response.output_text.done' && !text && typeof data.text === 'string') {
              recordVisibleDelta(data.text);
            } else if (type === 'response.function_call_arguments.delta') {
              const idx = asInt(data.output_index) ?? 0;
              const existing = toolCallMap.get(idx) ?? {
                index: idx,
                id: asStr(data.item_id),
                name: '',
                argumentsJson: '',
              };
              if (asStr(data.delta)) deadline.progress();
              existing.argumentsJson += asStr(data.delta);
              toolCallMap.set(idx, existing);
            } else if (type === 'response.output_item.done') {
              const item = asObj(data.item);
              if (item.type === 'function_call') {
                const idx = asInt(data.output_index) ?? toolCallMap.size;
                toolCallMap.set(idx, {
                  index: idx,
                  id: asStr(item.call_id) || asStr(item.id),
                  name: asStr(item.name),
                  argumentsJson: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments ?? {}),
                });
              }
            } else if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') {
              const resp = asObj(data.response);
              recordMetadata(resp);
              if (resp.usage) rawUsage = mergeUsageRaw(rawUsage, resp.usage);
              incompleteReason = asStr(asObj(resp.incomplete_details).reason) || undefined;
              finishReason = asStr(resp.status) || type.slice('response.'.length);
              streamCompleted = type === 'response.completed';
              const extracted = extractResponsesOutput(resp);
              if (!text && extracted.text) text = extracted.text;
              if (!toolCallMap.size && extracted.toolCalls.length) {
                extracted.toolCalls.forEach((tc, i) => toolCallMap.set(i, tc));
              }
              if (type === 'response.failed') {
                error = redactSecrets(
                  asStr(asObj(resp.error).message) || 'Responses stream failed',
                  secretsToRedact,
                );
                errorCategory = 'stream_error';
              }
            }
          } else if (opts.format === 'gemini') {
            if (data.usageMetadata) rawUsage = mergeUsageRaw(rawUsage, data.usageMetadata);
            const g = extractGeminiCandidate(data);
            if (g.reasoning) recordReasoningDelta(g.reasoning);
            if (g.text) {
              recordVisibleDelta(g.text);
              if (!earlyStopped && opts.onTextDelta?.(text, g.text) === true) {
                earlyStopped = true;
                graceDeadline = performance.now() + (opts.usageGraceMs ?? 1500);
              }
            }
            if (g.toolCalls.length) {
              deadline.progress();
              for (const tc of g.toolCalls) {
                const idx = toolCallMap.size;
                toolCallMap.set(idx, { index: idx, id: tc.id, name: tc.name, argumentsJson: JSON.stringify(tc.args) });
              }
            }
            if (g.finishReason) {
              finishReason = g.finishReason;
              streamCompleted = true;
            }
          }
        };

        try {
          while (true) {
            const readRes = await readWithDeadline(reader, graceDeadline);
            if (!readRes) break; // grace deadline expired after early stop
            const { done, value } = readRes;
            if (value) {
              buffer += decoder.decode(value, { stream: true });
              let match: RegExpExecArray | null;
              while ((match = /\r\n\r\n|\n\n|\r\r/.exec(buffer))) {
                const frame = buffer.slice(0, match.index);
                buffer = buffer.slice(match.index + match[0].length);
                handleSseFrame(frame);
                if (error && !earlyStopped) break;
              }
            }
            if (error && !earlyStopped) break;
            if (done) {
              buffer += decoder.decode();
              if (buffer.trim()) handleSseFrame(buffer);
              break;
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        rawText = text;
        // For OpenAI/Gemini streams where finish_reason arrived even without [DONE], treat cleanly completed finish_reason
        if (!streamCompleted && opts.format === 'openai' && finishReason && ['stop', 'tool_calls', 'length'].includes(finishReason)) {
          streamCompleted = true;
        }
      }
    } else {
      // Non-stream JSON / text response
      rawText = await fetchRes.text();
      try {
        const parsed = JSON.parse(rawText);
        if (isObject(parsed)) {
          json = parsed;
        } else if (Array.isArray(parsed)) {
          json = { data: parsed };
        }
      } catch {
        if (opts.format !== 'raw') {
          error = redactSecrets(
            `Non-JSON response (Content-Type: ${contentType || 'none'}): ${rawText.slice(0, 160)}`,
            secretsToRedact,
          );
          errorCategory = 'parse_error';
        }
      }

      if (json && !error) {
        recordMetadata(json);
        collectProvenancePaths(json, 'response', provenance.signalPaths);
        if (json.error || json.type === 'error') {
          const eObj = asObj(json.error);
          error = redactSecrets(
            asStr(eObj.message) || asStr(json.message) || 'Upstream returned error payload with HTTP 200',
            secretsToRedact,
          );
          errorCategory = 'http_4xx';
        } else if (opts.format === 'openai') {
          if (json.usage) rawUsage = mergeUsageRaw(rawUsage, json.usage);
          const choice = asArr(json.choices)[0] ?? {};
          const msg = asObj(choice.message);
          if (typeof msg.content === 'string') text = msg.content;
          else if (Array.isArray(msg.content)) {
            text = asArr(msg.content).map((b) => asStr(b.text)).join('');
          }
          if (asStr(msg.reasoning_content)) reasoningText = asStr(msg.reasoning_content);
          else if (asStr(msg.reasoning)) reasoningText = asStr(msg.reasoning);
          finishReason = asStr(msg.refusal) ? 'refusal' : asStr(choice.finish_reason) || undefined;
          if (Array.isArray(msg.tool_calls)) {
            asArr(msg.tool_calls).forEach((tc, i) => {
              const fn = asObj(tc.function);
              toolCallMap.set(i, {
                index: i,
                id: asStr(tc.id),
                name: asStr(fn.name),
                argumentsJson: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {}),
              });
            });
          }
        } else if (opts.format === 'anthropic') {
          if (json.usage) rawUsage = mergeUsageRaw(rawUsage, json.usage);
          finishReason = asStr(json.stop_reason) || undefined;
          stopSequence = asStr(json.stop_sequence) || undefined;
          const blocks = asArr(json.content);
          blocks.forEach((b, i) => {
            if (b.type === 'text') text += asStr(b.text);
            else if (b.type === 'thinking') reasoningText += asStr(b.thinking);
            else if (b.type === 'tool_use') {
              toolCallMap.set(i, {
                index: i,
                id: asStr(b.id),
                name: asStr(b.name),
                argumentsJson: JSON.stringify(b.input ?? {}),
              });
            }
          });
        } else if (opts.format === 'responses') {
          if (json.usage) rawUsage = mergeUsageRaw(rawUsage, json.usage);
          incompleteReason = asStr(asObj(json.incomplete_details).reason) || undefined;
          finishReason = asStr(json.status) || undefined;
          const extracted = extractResponsesOutput(json);
          text = extracted.text;
          reasoningText = extracted.reasoning;
          extracted.toolCalls.forEach((tc, i) => toolCallMap.set(i, tc));
        } else if (opts.format === 'gemini') {
          if (json.usageMetadata) rawUsage = mergeUsageRaw(rawUsage, json.usageMetadata);
          const g = extractGeminiCandidate(json);
          text = g.text;
          reasoningText = g.reasoning;
          finishReason = g.finishReason || undefined;
          g.toolCalls.forEach((tc, i) => {
            toolCallMap.set(i, { index: i, id: tc.id, name: tc.name, argumentsJson: JSON.stringify(tc.args) });
          });
        }
      }
    }
  } catch (err) {
    if (opts.signal?.aborted) {
      error = 'Request aborted';
      errorCategory = 'aborted';
    } else if (timedOut) {
      error = 'Request ' + deadline.describe();
      errorCategory = 'timeout';
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      error = redactSecrets(`Network error: ${msg}`, secretsToRedact);
      errorCategory = 'network';
    }
  } finally {
    deadline.stop();
  }

  const totalMs = round2(performance.now() - t0);
  const outputEstimate = estimateTokens(text + Array.from(toolCallMap.values()).map((t) => t.argumentsJson).join(''));
  const usage = normalizeUsageObject(rawUsage, opts.format, promptEstimate, outputEstimate);

  // Compute precise timing, TTFT, TPOT, TPS & proxy buffering diagnostics
  const ttftMs = firstVisibleAt !== undefined ? round2(firstVisibleAt - t0) : undefined;
  const firstReasoningMs = firstReasoningAt !== undefined ? round2(firstReasoningAt - t0) : undefined;
  const firstAnyTokenMs =
    firstVisibleAt !== undefined && firstReasoningAt !== undefined
      ? round2(Math.min(firstVisibleAt, firstReasoningAt) - t0)
      : ttftMs ?? firstReasoningMs;
  const decodeWindowMs =
    firstVisibleAt !== undefined && lastVisibleAt !== undefined && lastVisibleAt >= firstVisibleAt
      ? round2(lastVisibleAt - firstVisibleAt)
      : undefined;

  let proxyBufferingDetected = false;
  let proxyBufferingReason: string | undefined;
  let tpotMs: number | undefined;
  let tokensPerSecond: number | undefined;
  let totalTokensPerSecond: number | undefined;
  let tpotBasis: TimingMetrics['tpotBasis'] = isStream ? undefined : 'non_stream';

  if (isStream && firstVisibleAt !== undefined && lastVisibleAt !== undefined) {
    const windowMs = lastVisibleAt - firstVisibleAt;
    const totalEstTokens = Math.max(1, outputEstimate);
    const firstChunkEst = estimateTokens(text.slice(0, firstVisibleChunkChars));
    const windowShare = Math.max(0.1, (totalEstTokens - firstChunkEst) / totalEstTokens);

    let decodeTokens = totalEstTokens * windowShare;
    let basis: TimingMetrics['tpotBasis'] = 'estimated_tokens';

    if (usage.reportedUsagePresent && usage.outputTokens > 0) {
      const plausible = (c: number) =>
        c >= USAGE_RATIO_BOUNDS[0] * totalEstTokens && c <= USAGE_RATIO_BOUNDS[1] * totalEstTokens;
      if (usage.reasoningTokens > 0 && plausible(usage.visibleOutputTokens)) {
        decodeTokens = Math.max(1, usage.visibleOutputTokens * windowShare);
        basis = 'reported_with_reasoning_split';
      } else if (usage.reasoningTokens === 0 && plausible(usage.outputTokens)) {
        decodeTokens = Math.max(1, usage.outputTokens * windowShare);
        basis = 'reported_usage';
      }
    }

    const effectiveOutTokens = usage.reportedUsagePresent && usage.visibleOutputTokens > 0
      ? usage.visibleOutputTokens
      : outputEstimate;

    if (effectiveOutTokens >= MIN_BUFFER_TOKENS && (contentChunkCount < MIN_BUFFER_EVENTS || windowMs < MIN_BUFFER_WINDOW_MS)) {
      proxyBufferingDetected = true;
      proxyBufferingReason = `Stream delivered ~${effectiveOutTokens} tokens across only ${contentChunkCount} chunk(s) in ${round2(windowMs)}ms (likely buffered proxy/fake SSE).`;
      tpotBasis = 'buffered_unreliable';
    } else if (decodeTokens >= 4 && windowMs >= 50) {
      tpotMs = round2(windowMs / decodeTokens);
      tokensPerSecond = round2((decodeTokens * 1000) / windowMs);
      tpotBasis = basis;
    }

    if (usage.reportedUsagePresent && usage.outputTokens > 0 && firstAnyTokenMs !== undefined) {
      const fullGenWindow = Math.max(50, totalMs - firstAnyTokenMs);
      if (!proxyBufferingDetected) {
        totalTokensPerSecond = round2((usage.outputTokens * 1000) / fullGenWindow);
      }
    }
  } else if (!isStream && usage.reportedUsagePresent && usage.outputTokens > 1 && totalMs > 0) {
    // Non-stream average ms/token (includes prefill, clearly marked non_stream)
    totalTokensPerSecond = round2((usage.outputTokens * 1000) / totalMs);
  }

  const timing: TimingMetrics = {
    startedAt: new Date(startedEpoch).toISOString(),
    totalMs,
    ttfbMs: round2(ttfbMs),
    ttftMs,
    firstReasoningMs,
    firstAnyTokenMs,
    decodeWindowMs,
    tpotMs,
    tokensPerSecond,
    totalTokensPerSecond,
    tpotBasis,
    chunkCount,
    contentChunkCount,
    itlDistribution: itlDeltas.length > 0 ? computeDistribution(itlDeltas) : undefined,
    maxChunkStallMs: itlDeltas.length > 0 ? round2(Math.max(...itlDeltas)) : undefined,
    proxyBufferingDetected,
    proxyBufferingReason,
  };

  const responsePreviewRaw = isStream
    ? text || JSON.stringify(sseEvents.slice(-2))
    : rawText;
  const responseBodyPreview = responsePreviewRaw
    ? redactSecrets(
        responsePreviewRaw.length > 2000
          ? `${responsePreviewRaw.slice(0, 2000)}... [truncated ${responsePreviewRaw.length} chars]`
          : responsePreviewRaw,
        secretsToRedact,
      )
    : undefined;

  const evidence: RequestEvidence = {
    method,
    url: redactUrl(opts.url, secretsToRedact),
    headers: redactHeaders(reqHeaders, secretsToRedact),
    bodyPreview: bodyPreviewText(opts.body, secretsToRedact),
    httpStatus,
    responseHeaders,
    responseBodyPreview,
    sseEventTypes: sseEventTypes.length > 0 ? sseEventTypes.slice(0, 30) : undefined,
    finishReason,
    latencyMs: totalMs,
    ttftMs,
    usage,
    provenance,
  };

  const ok = !error && httpStatus >= 200 && httpStatus < 300;
  return {
    ok,
    httpStatus,
    contentType,
    isStream,
    streamCompleted,
    hasDoneSentinel,
    rawText,
    json,
    text,
    reasoningText,
    toolCalls: Array.from(toolCallMap.values()).sort((a, b) => a.index - b.index),
    finishReason,
    incompleteReason,
    stopSequence,
    sseEventTypes,
    sseEvents,
    usage,
    timing,
    provenance,
    responseHeaders,
    evidence,
    error,
    errorCategory,
  };
}

async function readWithDeadline(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
): Promise<ReadableStreamReadResult<Uint8Array> | undefined> {
  if (deadline === Infinity) return reader.read();
  const remaining = deadline - performance.now();
  if (remaining <= 0) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), remaining);
  });
  try {
    return await Promise.race([reader.read(), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Generates a valid, self-contained 64x64 solid crimson red (#E52424) PNG encoded as base64.
 * Zero external dependencies — built directly using Node's native zlib.
 */
let cachedRedPngBase64: string | undefined;
export function buildSolidRedTestPngBase64(): string {
  if (cachedRedPngBase64) return cachedRedPngBase64;
  const width = 64;
  const height = 64;
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3;
      raw[px] = 229;     // R
      raw[px + 1] = 36;  // G
      raw[px + 2] = 36;  // B
    }
  }
  const idatData = deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idatData),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  cachedRedPngBase64 = png.toString('base64');
  return cachedRedPngBase64;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}
