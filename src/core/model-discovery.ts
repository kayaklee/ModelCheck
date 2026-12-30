import type { ApiFormat, DiscoveredModel, ModelDiscoveryResult } from './types.js';
import { DEFAULT_PROTOCOL_MODEL_CONCURRENCY, resolveModelConcurrency } from './concurrency.js';
import { collectSecretsFromHeaders, executeInstrumentedRequest, redactSecrets } from './http-client.js';
import { probeCatalogProtocols } from './protocol/availability.js';
import { benchmarkHarness } from './harness/benchmark.js';
import { resolveEndpoints } from './url-resolver.js';

const KNOWN_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

export function inferModelFamily(id: string): string {
  const lower = id.trim().toLowerCase().replace(/^.*\//, '');
  const agent = benchmarkHarness(id);
  if (agent === 'codex') return 'gpt';
  if (agent === 'agy') return 'gemini';
  if (agent === 'claude' || lower.startsWith('claude') || lower.includes('anthropic')) return 'claude';
  if (/^(gpt|o1|o3|o4|codex|chatgpt)/.test(lower)) return 'gpt';
  if (lower.startsWith('gemini') || lower.startsWith('gemma')) return 'gemini';
  if (lower.startsWith('deepseek')) return 'deepseek';
  if (lower.startsWith('qwen') || lower.startsWith('qwq')) return 'qwen';
  if (lower.startsWith('glm') || lower.startsWith('chatglm')) return 'glm';
  if (lower.startsWith('grok')) return 'grok';
  if (lower.startsWith('kimi') || lower.startsWith('moonshot')) return 'kimi';
  if (lower.startsWith('minimax')) return 'minimax';
  if (lower.startsWith('llama') || lower.startsWith('meta')) return 'llama';
  if (lower.startsWith('mistral') || lower.startsWith('mixtral')) return 'mistral';
  if (lower.startsWith('seed') || lower.startsWith('doubao')) return 'seed';
  if (lower.startsWith('step')) return 'step';
  if (lower.startsWith('hy') || lower.startsWith('hunyuan')) return 'hunyuan';
  return 'other';
}

export function inferProtocolsForModel(id: string, family: string): ApiFormat[] {
  const lower = id.toLowerCase();
  if (family === 'claude') return ['anthropic', 'openai'];
  if (family === 'gemini') return ['gemini', 'openai'];
  if (family === 'gpt') {
    if (lower.includes('codex') || /gpt-(5|6)/.test(lower)) return ['responses', 'openai'];
    return ['openai', 'responses'];
  }
  return ['openai'];
}

export function fallbackReasoningEfforts(id: string): string[] {
  const name = id.trim().toLowerCase().replace(/^.*\//, '').replace(/:\w+$/, '').replace(/-\d{8}$/, '');
  if (/^o[134](-|$)/.test(name)) return ['low', 'medium', 'high'];
  if (/^gpt-5([.-]|$)/.test(name)) return ['none', 'minimal', 'low', 'medium', 'high'];
  if (/^gpt-6([.-]|$)/.test(name) || /(^|-)(sol|astra|terra|luna)([.-]|$)/.test(name)) {
    return ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
  }
  if (/^claude-/.test(name)) {
    if (/thinking|3[.-]7|(sonnet|opus|haiku|fable)[.-][45]|claude-[45]/.test(name)) {
      return ['low', 'medium', 'high'];
    }
    return [];
  }
  if (/^gemini-/.test(name)) {
    if (/thinking|2[.-]5|^gemini-[34]|neon|argon|carbon|hydrogen|helium/.test(name)) {
      return ['low', 'medium', 'high'];
    }
    return [];
  }
  if (/^grok-(3-mini|4)/.test(name)) return ['low', 'high'];
  if (/qwq|qwen.*thinking|kimi.*thinking|k2\.5|k3/.test(name)) return ['low', 'medium', 'high'];
  return [];
}

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function strVal(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function parseEffortsFromApi(item: Record<string, unknown>): string[] | undefined {
  const candidates = [
    item.supported_reasoning_efforts,
    item.reasoning_efforts,
    item.supported_efforts,
    isObj(item.reasoning) ? item.reasoning.supported_efforts : undefined,
    isObj(item.reasoning) ? item.reasoning.efforts : undefined,
  ];
  for (const bucket of candidates) {
    if (!Array.isArray(bucket)) continue;
    const out: string[] = [];
    for (const entry of bucket) {
      const label = typeof entry === 'string' ? entry : isObj(entry) ? strVal(entry.name) || strVal(entry.id) : '';
      const norm = label.toLowerCase().replace(/[\s_]+/g, '').replace('x-high', 'xhigh');
      const matched = KNOWN_EFFORTS.find((e) => e === norm) ?? label.trim();
      if (matched && !out.includes(matched)) out.push(matched);
    }
    if (out.length > 0) return out;
  }
  return undefined;
}

function extractModelItems(payload: unknown): unknown[] | undefined {
  if (Array.isArray(payload)) return payload;
  if (!isObj(payload)) return undefined;
  if (Array.isArray(payload.data)) return payload.data;
  if (Array.isArray(payload.models)) return payload.models;
  if (isObj(payload.data) && Array.isArray(payload.data.data)) return payload.data.data;
  if (isObj(payload.data) && Array.isArray(payload.data.models)) return payload.data.models;
  return undefined;
}

function modelId(item: unknown): string {
  if (!isObj(item)) return strVal(item);
  return strVal(item.id) || strVal(item.model) || strVal(item.model_id) || strVal(item.name).replace(/^models\//, '');
}

function nextPaginationCursor(payload: unknown): { param: string; value: string } | undefined {
  if (!isObj(payload)) return undefined;
  const lastId = strVal(payload.last_id) || strVal(payload.lastId);
  if ((payload.has_more === true || payload.hasMore === true) && lastId) {
    return { param: 'after_id', value: lastId };
  }
  const startingAfter = strVal(payload.starting_after) || strVal(payload.startingAfter);
  if (startingAfter) return { param: 'starting_after', value: startingAfter };
  const nextPageToken = strVal(payload.next_page_token);
  if (nextPageToken && !/^https?:/i.test(nextPageToken)) return { param: 'page_token', value: nextPageToken };
  const nextPageTokenCamel = strVal(payload.nextPageToken);
  if (nextPageTokenCamel && !/^https?:/i.test(nextPageTokenCamel)) return { param: 'pageToken', value: nextPageTokenCamel };
  return undefined;
}

export interface DiscoverModelsOptions {
  baseUrl: string;
  apiKey: string;
  /** Opt in to billable generation requests for every unique model. */
  probeProtocols?: boolean;
  /** Maximum simultaneous models during protocol checks. Catalog GETs are independent. */
  modelConcurrency?: number;
  onProtocolProgress?: (completed: number, total: number) => void;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  /** Optional matcher callback to tag models that exist in the bundled fingerprint bank */
  matchExpectedBankCategory?: (modelId: string) => string | undefined;
}

export async function discoverModels(opts: DiscoverModelsOptions): Promise<ModelDiscoveryResult> {
  const modelConcurrency = resolveModelConcurrency(opts, DEFAULT_PROTOCOL_MODEL_CONCURRENCY);
  const endpoints = resolveEndpoints(opts.baseUrl);
  const timeoutMs = Math.min(opts.timeoutMs ?? 30_000, 30_000);

  const tryList = async (
    surface: string,
    url: string,
    authMode: 'bearer' | 'x-api-key' | 'x-goog-api-key',
  ) => {
    const headers: Record<string, string> = { Accept: 'application/json', ...(opts.extraHeaders ?? {}) };
    if (authMode === 'bearer') headers.Authorization = `Bearer ${opts.apiKey}`;
    else if (authMode === 'x-api-key') {
      headers['x-api-key'] = opts.apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      headers['x-goog-api-key'] = opts.apiKey;
    }

    const firstRes = await executeInstrumentedRequest({
      method: 'GET',
      url,
      format: 'raw',
      headers,
      apiKeyToRedact: opts.apiKey,
      timeoutMs,
      signal: opts.signal,
    });
    const firstItems = firstRes.ok ? extractModelItems(firstRes.json) : undefined;
    const items = firstItems ? [...firstItems] : [];
    let detail = firstRes.error ?? (firstItems ? undefined : 'Expected a JSON model list.');
    let pages = 1;
    let totalLatency = firstRes.timing.totalMs;

    if (firstItems) {
      let cursor = nextPaginationCursor(firstRes.json);
      const visited = new Set<string>();
      while (cursor && !opts.signal?.aborted) {
        const nextUrl = new URL(url);
        nextUrl.searchParams.set(cursor.param, cursor.value);
        if (pages >= 10 || items.length >= 2000 || visited.has(nextUrl.href)) {
          detail = 'Partial catalog: pagination limit or repeated cursor.';
          break;
        }
        visited.add(nextUrl.href);
        const pageRes = await executeInstrumentedRequest({
          method: 'GET',
          url: nextUrl.href,
          format: 'raw',
          headers,
          apiKeyToRedact: opts.apiKey,
          timeoutMs,
          signal: opts.signal,
        });
        totalLatency += pageRes.timing.totalMs;
        const pageItems = pageRes.ok ? extractModelItems(pageRes.json) : undefined;
        if (!pageItems) {
          detail = `Partial catalog: ${pageRes.error ?? 'Expected a JSON model list.'}`;
          break;
        }
        items.push(...pageItems);
        pages += 1;
        cursor = nextPaginationCursor(pageRes.json);
      }
    }

    const check = {
      surface,
      url,
      httpStatus: firstRes.httpStatus,
      ok: firstItems !== undefined,
      modelCount: items.length,
      latencyMs: Math.round(totalLatency),
      detail,
    };
    return { check, items, pages, authMode, headers: firstRes.responseHeaders };
  };

  // Probe in parallel. Merge in a stable order, preferring OpenAI, then Anthropic, then Gemini.
  const attempts = await Promise.all([
    tryList('OpenAI /v1/models (Bearer)', endpoints.modelsListOpenAI, 'bearer'),
    tryList('Anthropic /v1/models (x-api-key)', endpoints.modelsListOpenAI, 'x-api-key'),
    tryList('Gemini /v1beta/models (x-goog-api-key)', endpoints.modelsListGemini, 'x-goog-api-key'),
  ]);

  const primary = attempts.find((a) => a.items.length > 0) ?? attempts.find((a) => a.check.ok) ?? attempts[0];
  const surfaceChecks = attempts.map((a) => a.check);
  const partial = surfaceChecks.some((s) => s.ok && s.detail);
  const secrets = collectSecretsFromHeaders(opts.extraHeaders ?? {}, opts.apiKey);

  const seen = new Set<string>();
  const models: DiscoveredModel[] = [];
  const families: Record<string, number> = {};

  const ingest = (items: unknown[]) => {
    for (const rawItem of items) {
      const id = modelId(rawItem);
      if (!id || seen.has(id) || secrets.includes(id)) continue;
      seen.add(id);

      let displayName: string | undefined;
      let ownedBy: string | undefined;
      let created: number | undefined;
      let type: string | undefined;
      let rawRecord: Record<string, unknown> | undefined;

      if (isObj(rawItem)) {
        // Mask echoed credentials in metadata without rewriting model IDs containing a local placeholder key.
        rawRecord = JSON.parse(JSON.stringify(rawItem, (_, value) =>
          typeof value === 'string' ? redactSecrets(value, secrets) : value,
        )) as Record<string, unknown>;
        displayName =
          strVal(rawRecord.display_name) ||
          strVal(rawRecord.displayName) ||
          (strVal(rawRecord.name) !== id ? strVal(rawRecord.name) : '') ||
          undefined;
        ownedBy = strVal(rawRecord.owned_by) || strVal(rawRecord.ownedBy) || strVal(rawRecord.publisher) || undefined;
        created = typeof rawRecord.created === 'number' ? rawRecord.created : undefined;
        type = strVal(rawRecord.type) || undefined;
      }

      const family = inferModelFamily(id);
      families[family] = (families[family] ?? 0) + 1;

      const apiEfforts = rawRecord ? parseEffortsFromApi(rawRecord) : undefined;
      const fbEfforts = apiEfforts ? [] : fallbackReasoningEfforts(id);
      const supportedEfforts = apiEfforts ?? fbEfforts;
      const effortSource: DiscoveredModel['effortSource'] = apiEfforts
        ? 'api'
        : fbEfforts.length > 0
          ? 'fallback'
          : 'none';

      const expectedBankCategory = opts.matchExpectedBankCategory?.(id);

      models.push({
        id,
        displayName,
        ownedBy,
        created,
        type,
        family,
        inferredProtocols: inferProtocolsForModel(id, family),
        supportedEfforts,
        effortSource,
        inFingerprintBank: Boolean(expectedBankCategory),
        expectedBankCategory,
        raw: rawRecord,
      });
    }
  };

  for (const attempt of attempts) ingest(attempt.items);

  models.sort((a, b) => a.id.localeCompare(b.id));
  if (opts.probeProtocols === true && models.length > 0) {
    await probeCatalogProtocols(models, {
      endpoints, apiKey: opts.apiKey, timeoutMs, signal: opts.signal, extraHeaders: opts.extraHeaders, modelConcurrency,
    }, opts.onProtocolProgress);
  }

  return {
    status: !primary.check.ok ? 'fail' : models.length === 0 || partial ? 'warn' : 'pass',
    endpointUrl: primary.check.url,
    authModeUsed: primary.authMode,
    httpStatus: primary.check.httpStatus,
    latencyMs: primary.check.latencyMs,
    models,
    totalCount: models.length,
    families,
    paginationPages: primary.pages,
    headers: primary.headers,
    error: models.length === 0 ? primary.check.detail ?? 'Model list endpoint returned 0 models.' : undefined,
    surfaceChecks,
  };
}
