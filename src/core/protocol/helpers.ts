import type {
  AssertionResult,
  AuditPreset,
  HttpApiFormat,
  NormalizedUsage,
  ProtocolSampleOutcome,
  ProtocolProbeResult,
  ProtocolSurface,
  ProbeStatus,
} from '../types.js';
import type { InstrumentedResponse } from '../http-client.js';
import { addUsage, emptyUsage } from '../stats.js';
import { estimateCost } from '../pricing.js';
import type { ResolvedEndpoints } from '../url-resolver.js';

export interface ProtocolRunContext {
  baseUrl: string;
  apiKey: string;
  model: string;
  endpoints: ResolvedEndpoints;
  preset: AuditPreset;
  timeoutMs: number;
  includeCacheProbes: boolean;
  includeVisionProbes: boolean;
  includeForensicProbes: boolean;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
}

function transient(res: InstrumentedResponse): boolean {
  return res.errorCategory === 'timeout' || res.errorCategory === 'aborted' || res.errorCategory === 'network' ||
    [408, 429].includes(res.httpStatus) || (res.httpStatus >= 500 && res.httpStatus !== 501);
}

export function isUnsupportedHttp(res: InstrumentedResponse): boolean {
  if (transient(res)) return false;
  if (res.httpStatus === 404 || res.httpStatus === 405 || res.httpStatus === 501) return true;
  if (![400, 422].includes(res.httpStatus)) return false;
  const msg = (res.error ?? '').toLowerCase();
  return (
    msg.includes('not implemented') ||
    msg.includes('endpoint not found') ||
    msg.includes('protocol is not supported') ||
    msg.includes('capability_not_supported') ||
    msg.includes('codex_chat_not_supported') ||
    msg.includes('unsupported endpoint') ||
    msg.includes('route not found')
  );
}

const normalFinish = { openai: 'stop', responses: 'completed', anthropic: 'end_turn', gemini: 'STOP' };

// Some gateways report only the reasoning count, with no total or visible output count.
export function reportedReasoningTokens(usage: NormalizedUsage): number | undefined {
  const raw = usage.rawUsage;
  const details = (raw?.output_tokens_details ?? raw?.completion_tokens_details) as Record<string, unknown> | undefined;
  return [
    details?.reasoning_tokens, details?.thinking_tokens, raw?.thoughtsTokenCount, raw?.reasoning_tokens, raw?.thinking_tokens,
  ].find((count): count is number => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0);
}

/** Shared by catalog probes, automatic selection and the full protocol suites. */
export function assessSample(
  res: InstrumentedResponse, format: HttpApiFormat, stream: boolean, maxTokens: number,
): ProtocolSampleOutcome {
  const unsupported = !res.ok && isUnsupportedHttp(res);
  const endpointStatus = unsupported ? 'unsupported' :
    res.httpStatus >= 200 && res.httpStatus < 300 ? 'reachable' : 'unknown';
  let textStatus: ProtocolSampleOutcome['textStatus'] = 'unknown';
  if (res.ok && res.httpStatus === 200) {
    const visible = Boolean(res.text.trim());
    const truncated = /^(length|max_tokens|max_output_tokens)$/i.test(res.finishReason ?? '') ||
      res.incompleteReason === 'max_output_tokens' ||
      (!visible && !res.incompleteReason && (!res.finishReason || res.finishReason === normalFinish[format]) &&
        (reportedReasoningTokens(res.usage) ?? res.usage.reasoningTokens) >= maxTokens);
    if (truncated) textStatus = 'truncated';
    else if (!visible) textStatus = 'empty';
    else if (res.finishReason === normalFinish[format] && !res.incompleteReason) textStatus = 'ok';
  }
  const wireOK = stream ? res.isStream && res.streamCompleted && res.timing.contentChunkCount > 0 : !res.isStream;
  return { endpointStatus, textStatus, status: unsupported ? 'unsupported' :
    wireOK && textStatus === 'ok' ? 'supported' : 'unknown' };
}

export function parseJsonSafe(text: string): Record<string, unknown> | null {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // scan first object
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Strict JSON parser for json_schema structured output probes:
 * rejects markdown fences and surrounding commentary so gateways that silently drop json_schema are caught!
 */
export function parseStrictJsonOnly(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  return null;
}

/**
 * Corrupts a single non-padding byte in the middle of a base64 string while keeping valid base64 length & alphabet.
 * Mirrors ohmyrouter's BenchmarkBase64Mutation for cryptographic thinking signature tamper testing.
 */
export function corruptBase64Signature(b64: string): string {
  if (!b64 || b64.length < 8) return `${b64}XXXX`;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const chars = b64.split('');
  const mid = Math.max(2, Math.floor(chars.length / 2));
  const orig = chars[mid];
  const idx = alphabet.indexOf(orig);
  chars[mid] = idx >= 0 ? alphabet[(idx + 7) % alphabet.length] : 'A';
  if (mid + 1 < chars.length - 2) {
    const idx2 = alphabet.indexOf(chars[mid + 1]);
    chars[mid + 1] = idx2 >= 0 ? alphabet[(idx2 + 13) % alphabet.length] : 'B';
  }
  return chars.join('');
}

let cachedLongDocument: string | undefined;
/**
 * Deterministic ~2,400-token fictional fulfillment handbook + 80 order table for prompt-cache probes.
 * Exceeds both OpenAI (1024 tokens) and Anthropic (1024/2048 tokens) prompt-caching minimum prefix thresholds.
 */
export function getLongCacheDocument(): string {
  if (cachedLongDocument) return cachedLongDocument;
  const sections: string[] = [
    '# Fictional Meridian Logistics Fulfillment Reference Manual (v4.2)',
    'All records below are synthetic test fixtures used solely for protocol verification.',
    'Policy Section 1: Standard parcels depart within one business day of packing completion. Express air parcels depart on the same business day if sealed before 16:00 local hub time. Hazardous battery parcels require UN3481 labels and ground-only transit.',
    'Policy Section 2: Delivery estimates are non-binding unless marked Priority-Guaranteed. Weather holds at coastal hubs extend estimates by 24 hours automatically without requiring manual ticket escalation.',
    'Policy Section 3: Lost parcel investigations open 72 hours after the last carrier telemetry scan. Claims exceeding 500 USD require secondary supervisor verification and photo proof of outer carton integrity.',
    '',
    '## Synthetic Order Dispatch Table',
  ];
  const statuses = ['queued', 'packing', 'shipped', 'delivered'];
  const hubs = ['Singapore-Hub', 'Frankfurt-Hub', 'Tokyo-Hub', 'Chicago-Hub', 'Rotterdam-Hub'];
  const carriers = ['MeridianAir', 'NorthStarFreight', 'PacificParcel', 'AlpineExpress'];
  for (let i = 1; i <= 95; i += 1) {
    const id = `TR-${2000 + i}`;
    const status = id === 'TR-2048' ? 'shipped' : statuses[(i * 7 + 3) % statuses.length];
    const eta = id === 'TR-2048' ? 'Friday' : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'][(i * 3) % 5];
    const hub = hubs[i % hubs.length];
    const carrier = carriers[(i * 5) % carriers.length];
    sections.push(
      `Order ${id} | Status: ${status} | Hub: ${hub} | Carrier: ${carrier} | ETA: ${eta} | Weight: ${((i * 11) % 30) + 1}kg | Batch: B-${100 + (i % 15)} | AuditNote: Automated warehouse telemetry confirmed barcode integrity and pallet manifest reconciliation at gate ${(i % 9) + 1}.`,
    );
  }
  cachedLongDocument = sections.join('\n');
  return cachedLongDocument;
}

export function buildProbeResult(input: {
  id: string;
  name: string;
  surface: ProtocolSurface;
  category: ProtocolProbeResult['category'];
  description: string;
  model: string;
  responses: InstrumentedResponse[];
  assertions: AssertionResult[];
  sample?: ProtocolSampleOutcome;
  statusOverride?: ProbeStatus;
  diagnostic?: string;
}): ProtocolProbeResult {
  const totalUsage: NormalizedUsage = emptyUsage();
  let totalLatency = 0;
  let ttftMs: number | undefined;
  let tpotMs: number | undefined;

  for (const r of input.responses) {
    addUsage(totalUsage, r.usage);
    totalLatency += r.timing.totalMs;
    if (ttftMs === undefined && r.timing.ttftMs !== undefined) ttftMs = r.timing.ttftMs;
    if (tpotMs === undefined && r.timing.tpotMs !== undefined) tpotMs = r.timing.tpotMs;
  }

  let status: ProbeStatus;
  if (input.responses.some(transient)) {
    status = 'evidence_insufficient';
  } else if (input.sample?.status === 'unsupported') {
    status = 'unsupported';
  } else if (input.sample?.status === 'unknown') {
    status = 'evidence_insufficient';
  } else if (input.statusOverride) {
    status = input.statusOverride;
  } else {
    const hardAssertions = input.assertions.filter((a) => a.severity === 'assertion');
    const preconditions = input.assertions.filter((a) => a.severity === 'precondition');
    const observations = input.assertions.filter((a) => a.severity === 'observation');

    if (preconditions.some((p) => !p.passed)) {
      status = 'evidence_insufficient';
    } else if (hardAssertions.length > 0 && hardAssertions.every((a) => a.passed)) {
      status = observations.some((o) => !o.passed) ? 'warn' : 'pass';
    } else if (input.responses.length > 0 && input.responses.every((r) => isUnsupportedHttp(r))) {
      status = 'unsupported';
    } else {
      status = 'fail';
    }
  }

  return {
    id: input.id,
    name: input.name,
    surface: input.surface,
    category: input.category,
    description: input.description,
    status,
    sample: input.sample,
    latencyMs: Math.round(totalLatency),
    ttftMs,
    tpotMs,
    usage: totalUsage.reportedUsagePresent || totalUsage.estimatedInputTokens > 0 ? totalUsage : undefined,
    cost: totalUsage.reportedUsagePresent ? estimateCost(input.model, totalUsage) : undefined,
    assertions: input.assertions,
    diagnostic: input.diagnostic,
    turns: input.responses.map((r) => r.evidence),
  };
}

export function skipProbe(
  id: string,
  name: string,
  surface: ProtocolSurface,
  category: ProtocolProbeResult['category'],
  description: string,
  reason: string,
): ProtocolProbeResult {
  return {
    id,
    name,
    surface,
    category,
    description,
    status: 'skipped',
    latencyMs: 0,
    assertions: [],
    diagnostic: reason,
    turns: [],
  };
}
