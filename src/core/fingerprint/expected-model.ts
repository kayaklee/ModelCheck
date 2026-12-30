const NAMESPACE_PREFIXES = new Set([
  'api',
  'anthropic',
  'openai',
  'google',
  'deepseek',
  'x',
  'xai',
  'qwen',
  'zhipu',
  'moonshot',
  'moonshotai',
  'minimax',
  'bytedance',
  'meta',
  'mistralai',
  'openrouter',
  'vertex',
  'bedrock',
  'v1',
  'v2',
  'vendor',
  'vendor2',
  'models',
  'official',
]);

/**
 * Normalizes a model name into atomic comparison tokens:
 * - Lowercase, unifies `/`, `_`, `.`, `-`
 * - Preserves adjacent numeric runs as ONE atomic version token (so "5.5" != "5", "4-6" -> "4.6")
 * - Strips 8-digit release date suffixes (e.g. -20251001) and `:tag` suffixes (e.g. :free, :thinking)
 */
export function normalizeModelTokens(name: string): Set<string> {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/(^|[-_./:])(gpt|gemini|claude)(?=\d)/g, '$1$2-')
    .replace(/:[^/]+$/, '')
    .replace(/(?:^|[-_])20\d{6}(?=$|[-_])/g, '');

  const raw = clean.replace(/[/_.\s]+/g, '-');
  const tokens = new Set<string>();
  let pendingDigits: string[] = [];

  const flushDigits = () => {
    if (pendingDigits.length === 0) return;
    const joined = pendingDigits.join('.');
    pendingDigits = [];
    if (!NAMESPACE_PREFIXES.has(joined)) {
      tokens.add(joined);
    }
  };

  for (const part of raw.split('-')) {
    if (!part) continue;
    if (/^\d+$/.test(part)) {
      pendingDigits.push(part);
      continue;
    }
    flushDigits();
    if (!NAMESPACE_PREFIXES.has(part)) {
      tokens.add(part);
    }
  }
  flushDigits();
  return tokens;
}

function isSubset(subset: Set<string>, superset: Set<string>): boolean {
  for (const token of subset) {
    if (!superset.has(token)) return false;
  }
  return true;
}

/**
 * Matches a claimed upstream model name to the most specific model ID in a fingerprint bank.
 * Example: "anthropic/claude-opus-5-5-20261101" -> "claude-opus-5.5"
 * Example: "claude-haiku-4-5" -> "claude-haiku-4.5"
 * Example: "gpt-6.1-sol" -> "gpt-6-astra" (when bank aliases "gpt-6-astra/6.1-sol")
 */
export function matchExpectedBankModel(claimedModel: string, bankModelIds: { id: string; displayName?: string }[]): string | undefined {
  const claimedTokens = normalizeModelTokens(claimedModel);
  if (claimedTokens.size === 0) return undefined;

  // 1. Exact token-set equality first (highest priority)
  for (const candidate of bankModelIds) {
    const variants = [candidate.id];
    if (candidate.displayName && candidate.displayName.includes('/')) {
      for (const piece of candidate.displayName.split('/')) {
        variants.push(piece.trim());
      }
    }
    for (const v of variants) {
      const candTokens = normalizeModelTokens(v);
      if (candTokens.size === claimedTokens.size && isSubset(candTokens, claimedTokens)) {
        return candidate.id;
      }
    }
  }

  // 2. Most-specific subset match (bank category tokens subset of claimed model tokens)
  let bestId: string | undefined;
  let bestSize = 0;
  for (const candidate of bankModelIds) {
    const candTokens = normalizeModelTokens(candidate.id);
    if (candTokens.size === 0 || candTokens.size <= bestSize) continue;
    if (isSubset(candTokens, claimedTokens)) {
      bestId = candidate.id;
      bestSize = candTokens.size;
    }
  }
  return bestId;
}

/**
 * Checks if two model IDs (e.g. requested model vs response.model) refer to the same logical model.
 */
export function modelsMatchLoosely(requested: string, reported: string): boolean {
  if (!requested || !reported) return true;
  if (requested.trim().toLowerCase() === reported.trim().toLowerCase()) return true;
  const reqTokens = normalizeModelTokens(requested);
  const repTokens = normalizeModelTokens(reported);
  if (reqTokens.size === 0 || repTokens.size === 0) return true;
  return isSubset(reqTokens, repTokens) || isSubset(repTokens, reqTokens);
}
