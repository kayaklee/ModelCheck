import type { ApiFormat, DiscoveredModel, ModelDiscoveryResult } from './types.js';
import { executeInstrumentedRequest } from './http-client.js';
import { resolveEndpoints } from './url-resolver.js';

const KNOWN_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

export function inferModelFamily(id: string): string {
  const lower = id.trim().toLowerCase().replace(/^.*\//, '');
  if (lower.startsWith('claude') || lower.includes('anthropic')) return 'claude';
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

function extractModelItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!isObj(payload)) return [];
  if (Array.isArray(payload.data)) return payload.data;
  if (Array.isArray(payload.models)) return payload.models;
  if (isObj(payload.data) && Array.isArray(payload.data.data)) return payload.data.data;
  return [];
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
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  /** Optional matcher callback to tag models that exist in the bundled fingerprint bank */
  matchExpectedBankCategory?: (modelId: string) => string | undefined;
}

export async function discoverModels(opts: DiscoverModelsOptions): Promise<ModelDiscoveryResult> {
  const endpoints = resolveEndpoints(opts.baseUrl);
  const timeoutMs = Math.min(opts.timeoutMs ?? 30_000, 30_000);
  const surfaceChecks: ModelDiscoveryResult['surfaceChecks'] = [];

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

    const allItems: unknown[] = [];
    let pages = 0;
    let cursor: { param: string; value: string } | undefined;
    let firstRes = await executeInstrumentedRequest({
      method: 'GET',
      url,
      format: 'raw',
      headers,
      apiKeyToRedact: opts.apiKey,
      timeoutMs,
      signal: opts.signal,
    });
    pages = 1;
    let totalLatency = firstRes.timing.totalMs;

    if (firstRes.ok && firstRes.json) {
      allItems.push(...extractModelItems(firstRes.json));
      cursor = nextPaginationCursor(firstRes.json);
      while (cursor && pages < 10 && allItems.length < 2000) {
        const nextUrl = new URL(url);
        nextUrl.searchParams.set(cursor.param, cursor.value);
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
        if (!pageRes.ok || !pageRes.json) break;
        allItems.push(...extractModelItems(pageRes.json));
        pages += 1;
        const nextCur = nextPaginationCursor(pageRes.json);
        if (!nextCur || (nextCur.param === cursor.param && nextCur.value === cursor.value)) break;
        cursor = nextCur;
      }
    }

    surfaceChecks.push({
      surface,
      url,
      httpStatus: firstRes.httpStatus,
      ok: firstRes.ok,
      modelCount: allItems.length,
      latencyMs: Math.round(totalLatency),
      detail: firstRes.error,
    });

    return { res: firstRes, items: allItems, pages, totalLatency, authMode, url };
  };

  // Probe OpenAI Bearer /v1/models first, then Anthropic x-api-key /v1/models, then Gemini /v1beta/models
  const [openaiTry, anthropicTry, geminiTry] = await Promise.all([
    tryList('OpenAI /v1/models (Bearer)', endpoints.modelsListOpenAI, 'bearer'),
    tryList('Anthropic /v1/models (x-api-key)', endpoints.modelsListOpenAI, 'x-api-key'),
    tryList('Gemini /v1beta/models (x-goog-api-key)', endpoints.modelsListGemini, 'x-goog-api-key'),
  ]);

  // Merge unique models, prioritizing OpenAI -> Anthropic -> Gemini
  const primary =
    (openaiTry.res.ok && openaiTry.items.length > 0 && openaiTry) ||
    (anthropicTry.res.ok && anthropicTry.items.length > 0 && anthropicTry) ||
    (geminiTry.res.ok && geminiTry.items.length > 0 && geminiTry) ||
    openaiTry;

  const seen = new Set<string>();
  const models: DiscoveredModel[] = [];
  const families: Record<string, number> = {};

  const ingest = (items: unknown[]) => {
    for (const rawItem of items) {
      let id = '';
      let displayName: string | undefined;
      let ownedBy: string | undefined;
      let created: number | undefined;
      let type: string | undefined;
      let rawRecord: Record<string, unknown> | undefined;

      if (typeof rawItem === 'string') {
        id = rawItem.trim();
      } else if (isObj(rawItem)) {
        rawRecord = rawItem;
        id =
          strVal(rawItem.id) ||
          strVal(rawItem.model) ||
          strVal(rawItem.model_id) ||
          strVal(rawItem.name).replace(/^models\//, '');
        displayName =
          strVal(rawItem.display_name) ||
          strVal(rawItem.displayName) ||
          (strVal(rawItem.name) !== id ? strVal(rawItem.name) : '') ||
          undefined;
        ownedBy = strVal(rawItem.owned_by) || strVal(rawItem.ownedBy) || strVal(rawItem.publisher) || undefined;
        created = typeof rawItem.created === 'number' ? rawItem.created : undefined;
        type = strVal(rawItem.type) || undefined;
      }

      if (!id || seen.has(id)) continue;
      seen.add(id);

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

  ingest(openaiTry.items);
  ingest(anthropicTry.items);
  ingest(geminiTry.items);

  models.sort((a, b) => a.id.localeCompare(b.id));

  return {
    status: models.length > 0 ? 'pass' : primary.res.ok ? 'warn' : 'fail',
    endpointUrl: primary.url,
    authModeUsed: primary.authMode,
    httpStatus: primary.res.httpStatus,
    latencyMs: Math.round(primary.totalLatency),
    models,
    totalCount: models.length,
    families,
    paginationPages: primary.pages,
    headers: primary.res.responseHeaders,
    error: models.length === 0 ? primary.res.error ?? 'Model list endpoint returned 0 models.' : undefined,
    surfaceChecks,
  };
}
