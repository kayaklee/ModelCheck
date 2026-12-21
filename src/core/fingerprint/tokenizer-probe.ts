import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ApiFormat, NormalizedUsage, TokenizerProbeSummary } from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';
import { addUsage, emptyUsage } from '../stats.js';

export interface TokenizerProbeEntry {
  id: string;
  category: string;
  text: string;
}

export interface TokenizerClassEntry {
  id: string;
  lab: string;
  lab_name: string;
  series: string;
  series_zh: string;
  members: string[];
  aliases: string[];
  counts: number[];
  alternatives?: Record<string, number[]>;
}

export interface TokenizerBank {
  schema: 'tokenizer-bank-v1';
  generated_at: string;
  wrapper: { prefix: string; suffix: string };
  probes: TokenizerProbeEntry[];
  classes: TokenizerClassEntry[];
  api_models: { pattern: string; vendor: string; class: string | null }[];
}

export interface TokenizerObservation {
  probe: string | null;
  tokens: number;
  responseModel?: string;
}

const TOKENIZER_MODEL = {
  prior: { known: 0.8, relative: 0.1, alien: 0.1 },
  knownRates: [
    [0.02, 0.4],
    [0.06, 0.4],
    [0.15, 0.2],
  ] as const,
  relativeRates: [
    [0.2, 0.3],
    [0.4, 0.4],
    [0.7, 0.3],
  ] as const,
  narrow: 0.02,
  wide: 0.85,
  floor: 1e-6,
  offsetWindow: 3,
  alienSpread: 0.15,
  minimumProbes: 4,
  maximumProbes: 16,
  stopAt: 0.99,
  minimumGain: 1e-4,
  planned: 24,
} as const;

let cachedTokenizerBank: TokenizerBank | undefined;

export function loadTokenizerBank(): TokenizerBank {
  if (!cachedTokenizerBank) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const file = path.resolve(here, '../../../data/tokenizer_bank.json');
    cachedTokenizerBank = JSON.parse(readFileSync(file, 'utf8')) as TokenizerBank;
  }
  return cachedTokenizerBank;
}

const logSumExp = (values: number[]) => {
  const top = Math.max(...values);
  return top === -Infinity ? top : top + Math.log(values.reduce((s, v) => s + Math.exp(v - top), 0));
};
const logGeometric = (distance: number, p: number) => Math.log((1 - p) / (1 + p)) + Math.abs(distance) * Math.log(p);
const logResidual = (distance: number, rate: number) =>
  logSumExp([
    Math.log(1 - rate) + logGeometric(distance, TOKENIZER_MODEL.narrow),
    Math.log(rate) + logGeometric(distance, TOKENIZER_MODEL.wide),
    Math.log(TOKENIZER_MODEL.floor),
  ]);
const nearestDelta = (delta: number, allowed: number[]) =>
  allowed.reduce((best, value) => (Math.abs(delta - value) < Math.abs(best) ? delta - value : best), Infinity);

interface PreparedBank {
  index: Map<string, number>;
  values: number[][][];
  alienScale: number[];
}

const preparedCache = new WeakMap<TokenizerBank, PreparedBank>();
function prepareBank(bank: TokenizerBank): PreparedBank {
  let state = preparedCache.get(bank);
  if (!state) {
    const index = new Map(bank.probes.map((p, j) => [p.id, j]));
    const values = bank.classes.map((c) => c.counts.map((v, j) => c.alternatives?.[String(j)] ?? [v]));
    const alienScale = bank.probes.map((_, j) => {
      const sorted = bank.classes.map((c) => c.counts[j]).sort((a, b) => a - b);
      return Math.exp(-1 / Math.max(1.5, TOKENIZER_MODEL.alienSpread * sorted[Math.floor(sorted.length / 2)]));
    });
    state = { index, values, alienScale };
    preparedCache.set(bank, state);
  }
  return state;
}

export interface ClassPosterior {
  id: string;
  lab: string;
  series: string;
  exact: number;
  related: number;
  matched: number;
  compared: number;
  overhead: number;
}

export interface TokenizerPosteriorResult {
  classes: ClassPosterior[];
  unknown: number;
  alien: number;
  answered: number;
}

export function computeTokenizerPosterior(
  bank: TokenizerBank,
  observations: TokenizerObservation[],
): TokenizerPosteriorResult | null {
  const state = prepareBank(bank);
  const rows = observations.map((obs) => {
    if (obs.probe === null) return { j: -1, tokens: obs.tokens };
    const j = state.index.get(obs.probe);
    if (j === undefined) throw new Error(`Unknown probe ${obs.probe}`);
    return { j, tokens: obs.tokens };
  });
  const first = rows.find((r) => r.j === -1);
  if (!first) return null;

  const size = bank.classes.length;
  const baseline = first.tokens;
  const offsets = Array.from({ length: 2 * TOKENIZER_MODEL.offsetWindow + 1 }, (_, i) => baseline - TOKENIZER_MODEL.offsetWindow + i);
  const offsetPrior = -Math.log(offsets.length);
  const baselineRate = TOKENIZER_MODEL.knownRates[0][0];

  const classEvidence = (c: number, grid: readonly (readonly [number, number])[]) => {
    const terms: number[] = [];
    let best = { log: -Infinity, offset: baseline };
    for (const offset of offsets) {
      const residuals = rows.map((r) => nearestDelta(r.tokens - offset, r.j === -1 ? [0] : state.values[c][r.j]));
      for (const [rate, weight] of grid) {
        const log = residuals.reduce((sum, val, idx) => sum + logResidual(val, rows[idx].j === -1 ? baselineRate : rate), 0);
        terms.push(offsetPrior + Math.log(weight) + log);
        if (log > best.log) best = { log, offset };
      }
    }
    return { log: logSumExp(terms), offset: best.offset };
  };

  const alienLog = logSumExp(
    offsets.map(
      (offset) =>
        offsetPrior +
        rows.reduce((sum, r) => {
          if (r.j === -1) return sum + logResidual(r.tokens - offset, baselineRate);
          const density =
            state.values.reduce(
              (tot, _, c) => tot + Math.exp(logGeometric(nearestDelta(r.tokens - offset, state.values[c][r.j]), state.alienScale[r.j])),
              0,
            ) / size;
          return sum + Math.log(density + TOKENIZER_MODEL.floor);
        }, 0),
    ),
  );

  const known = bank.classes.map((_, c) => classEvidence(c, TOKENIZER_MODEL.knownRates));
  const relative = bank.classes.map((_, c) => classEvidence(c, TOKENIZER_MODEL.relativeRates));
  const logKnown = known.map((k) => Math.log(TOKENIZER_MODEL.prior.known / size) + k.log);
  const logRelative = relative.map((r) => Math.log(TOKENIZER_MODEL.prior.relative / size) + r.log);
  const logAlien = Math.log(TOKENIZER_MODEL.prior.alien) + alienLog;
  const evidence = logSumExp([...logKnown, ...logRelative, logAlien]);

  const probes = rows.filter((r) => r.j !== -1);
  const classes: ClassPosterior[] = bank.classes
    .map((item, c) => ({
      id: item.id,
      lab: item.lab_name,
      series: item.series,
      exact: Math.exp(logKnown[c] - evidence),
      related: Math.exp(logRelative[c] - evidence),
      matched: probes.filter((r) => nearestDelta(r.tokens - known[c].offset, state.values[c][r.j]) === 0).length,
      compared: probes.length,
      overhead: known[c].offset,
    }))
    .sort((a, b) => b.exact + b.related - (a.exact + a.related));

  const alien = Math.exp(logAlien - evidence);
  return {
    classes,
    alien,
    unknown: alien + classes.reduce((s, c) => s + c.related, 0),
    answered: probes.length,
  };
}

const PLAN_RATE = { known: 0.06, relative: 0.4 } as const;
const PLAN_WINDOW = 24;
const densityTables = new Map<number, Float64Array>();
function densityOf(distance: number, rate: number): number {
  let table = densityTables.get(rate);
  if (!table) {
    table = Float64Array.from({ length: 2048 }, (_, d) => Math.exp(logResidual(d, rate)));
    densityTables.set(rate, table);
  }
  return table[Math.min(Math.abs(distance), 2047)];
}

export function selectNextTokenizerProbes(
  bank: TokenizerBank,
  posterior: TokenizerPosteriorResult | null,
  asked: Set<string>,
  count: number,
): string[] {
  const state = prepareBank(bank);
  const posMap = new Map(bank.classes.map((item, idx) => [item.id, idx]));
  const scores =
    posterior?.classes.slice(0, TOKENIZER_MODEL.planned) ??
    bank.classes.map((item) => ({ id: item.id, exact: 1, related: 0 }));

  type Atom = { group: string; weight: number; kind: 'known' | 'relative' | 'alien'; c: number };
  const atoms: Atom[] = [];
  for (const s of scores) {
    const c = posMap.get(s.id)!;
    atoms.push({ group: s.id, weight: s.exact, kind: 'known', c });
    if (s.related > 0) atoms.push({ group: 'unknown', weight: s.related, kind: 'relative', c });
  }
  if (posterior && posterior.alien > 0) atoms.push({ group: 'unknown', weight: posterior.alien, kind: 'alien', c: -1 });
  const total = atoms.reduce((s, a) => s + a.weight, 0) || 1;

  const pairs: { a: number; b: number; weight: number }[] = [];
  for (let a = 0; a < atoms.length; a += 1) {
    for (let b = a + 1; b < atoms.length; b += 1) {
      if (atoms[a].group !== atoms[b].group) {
        pairs.push({ a, b, weight: Math.sqrt(atoms[a].weight * atoms[b].weight) / total });
      }
    }
  }

  const candidates = bank.probes.map((p, j) => ({ id: p.id, j })).filter((c) => !asked.has(c.id));
  const dot = (x: Float64Array, y: Float64Array) => {
    let s = 0;
    for (let i = 0; i < x.length; i += 1) s += x[i] * y[i];
    return s;
  };

  const bcMap = new Map<string, number[]>();
  for (const { id, j } of candidates) {
    const vals = state.values.map((v) => v[j][0]);
    const low = Math.min(...vals) - PLAN_WINDOW;
    const size = Math.max(...vals) + PLAN_WINDOW - low + 1;
    const roots = atoms.map((atom) => {
      const raw = Float64Array.from({ length: size }, (_, i) => {
        const y = low + i;
        if (atom.kind !== 'alien') return densityOf(y - state.values[atom.c][j][0], PLAN_RATE[atom.kind]);
        return state.values.reduce((sum, item) => sum + Math.exp(logGeometric(y - item[j][0], state.alienScale[j])), 0);
      });
      const normSum = raw.reduce((s, v) => s + v, 0) || 1;
      return raw.map((v) => Math.sqrt(v / normSum));
    });
    bcMap.set(id, pairs.map(({ a, b }) => dot(roots[a], roots[b])));
  }

  const remaining = pairs.map(() => 1);
  const chosen: string[] = [];
  while (chosen.length < count) {
    let best: { id: string; gain: number } | undefined;
    for (const { id } of candidates) {
      if (chosen.includes(id)) continue;
      const bc = bcMap.get(id)!;
      const gain = pairs.reduce((sum, pair, t) => sum + pair.weight * remaining[t] * (1 - bc[t]), 0);
      if (!best || gain > best.gain) best = { id, gain };
    }
    if (!best || best.gain < TOKENIZER_MODEL.minimumGain) break;
    chosen.push(best.id);
    const bc = bcMap.get(best.id)!;
    bc.forEach((v, t) => {
      remaining[t] *= v;
    });
  }
  return chosen;
}

export function evaluateTokenizerClaim(
  bank: TokenizerBank,
  posterior: TokenizerPosteriorResult,
  claimedModel: string,
): TokenizerProbeSummary['claimCheck'] {
  const id = claimedModel.trim().toLowerCase().replace(/^.*\//, '').replace(/:.*$/, '');
  if (!id) return null;
  let expected: { expected: string[]; vendor: string; firstParty: boolean } | null = null;
  const vendor = bank.api_models.find((entry) => new RegExp(entry.pattern, 'i').test(id));
  if (vendor) {
    expected = { expected: vendor.class ? [vendor.class] : [], vendor: vendor.vendor, firstParty: true };
  } else {
    const matchedClasses = bank.classes.filter((item) => item.aliases.some((alias) => new RegExp(alias, 'i').test(id)));
    if (matchedClasses.length > 0) {
      expected = { expected: matchedClasses.map((c) => c.id), vendor: matchedClasses[0].lab_name, firstParty: false };
    }
  }
  if (!expected) return null;

  const prob = expected.expected.length
    ? posterior.classes
        .filter((s) => expected!.expected.includes(s.id))
        .reduce((sum, s) => sum + s.exact + (expected!.firstParty ? 0 : s.related), 0)
    : posterior.unknown;
  return {
    ...expected,
    probability: Math.round(prob * 10000) / 10000,
    status: prob >= 0.9 ? 'consistent' : prob <= 0.1 ? 'inconsistent' : 'uncertain',
  };
}

function buildProbePayload(format: ApiFormat, model: string, text: string): { headers: Record<string, string>; body: unknown } {
  if (format === 'anthropic') {
    return {
      headers: { 'anthropic-version': '2023-06-01', Accept: 'application/json' },
      body: { model, max_tokens: 16, stream: false, messages: [{ role: 'user', content: text }] },
    };
  }
  if (format === 'responses') {
    return {
      headers: { Accept: 'application/json' },
      body: { model, input: [{ role: 'user', content: text }], max_output_tokens: 16, stream: false, store: false },
    };
  }
  if (format === 'gemini') {
    return {
      headers: { Accept: 'application/json' },
      body: { contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { maxOutputTokens: 16 } },
    };
  }
  return {
    headers: { Accept: 'application/json' },
    body: { model, messages: [{ role: 'user', content: text }], max_tokens: 16, stream: false },
  };
}

export interface RunTokenizerProbeOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  format: ApiFormat;
  maxProbes?: number;
  concurrency?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onProgress?: (probesDone: number, message: string) => void;
}

export async function runTokenizerProbe(opts: RunTokenizerProbeOptions): Promise<TokenizerProbeSummary> {
  const bank = loadTokenizerBank();
  const endpoints = resolveEndpoints(opts.baseUrl);
  const url = endpointForFormat(endpoints, opts.format, opts.model, false);
  const maxProbes = Math.min(opts.maxProbes ?? 12, TOKENIZER_MODEL.maximumProbes);
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 3, 4));
  const texts = new Map(bank.probes.map((p) => [p.id, p.text]));
  const asked = new Set<string>();
  const observations: TokenizerObservation[] = [];
  const totalUsage: NormalizedUsage = emptyUsage();
  const stateRef: { posterior: TokenizerPosteriorResult | null } = { posterior: null };
  let errorMsg: string | undefined;

  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
  else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
  else authHeaders.Authorization = `Bearer ${opts.apiKey}`;

  const ask = async (probeId: string | null): Promise<boolean> => {
    const rawText = probeId === null ? '' : texts.get(probeId);
    if (rawText === undefined) return false;
    if (probeId !== null) asked.add(probeId);
    const wrapped = bank.wrapper.prefix + rawText + bank.wrapper.suffix;
    const { headers, body } = buildProbePayload(opts.format, opts.model, wrapped);
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: opts.format,
      headers: { ...authHeaders, ...headers },
      body,
      apiKeyToRedact: opts.apiKey,
      timeoutMs: opts.timeoutMs ?? 45_000,
      signal: opts.signal,
    });
    addUsage(totalUsage, res.usage);
    if (!res.ok) {
      errorMsg ??= res.error ?? `HTTP ${res.httpStatus}`;
      return false;
    }
    if (!res.usage.reportedUsagePresent || res.usage.inputTokens <= 0) {
      errorMsg ??= 'Upstream did not return input token usage count; tokenizer probe requires input token counts.';
      return false;
    }
    observations.push({
      probe: probeId,
      tokens: res.usage.inputTokens,
      responseModel: res.provenance.reportedModel,
    });
    stateRef.posterior = computeTokenizerPosterior(bank, observations);
    opts.onProgress?.(observations.length, `Tokenizer probe ${observations.length}: ${probeId ?? 'baseline'} -> ${res.usage.inputTokens} tokens`);
    return true;
  };

  const runBatch = async (ids: (string | null)[]) => {
    const results = await Promise.all(ids.map((id) => ask(id)));
    return results.every(Boolean);
  };

  const initialProbes = selectNextTokenizerProbes(bank, null, asked, Math.min(concurrency - 1 || 1, maxProbes));
  const okFirst = await runBatch([null, ...initialProbes]);

  if (okFirst) {
    while (
      stateRef.posterior &&
      stateRef.posterior.answered < maxProbes &&
      !(
        stateRef.posterior.answered >= TOKENIZER_MODEL.minimumProbes &&
        Math.max(stateRef.posterior.classes[0].exact, stateRef.posterior.unknown) >= TOKENIZER_MODEL.stopAt
      )
    ) {
      const next = selectNextTokenizerProbes(
        bank,
        stateRef.posterior,
        asked,
        Math.min(concurrency, maxProbes - stateRef.posterior.answered),
      );
      if (next.length === 0 || !(await runBatch(next))) break;
    }
    // Repeat baseline to detect dynamic hidden prompt drift
    if (!errorMsg) {
      await ask(null);
    }
  }

  const posterior = stateRef.posterior;

  const baselineTokens = observations.filter((o) => o.probe === null).map((o) => o.tokens);
  const baselineDrift = new Set(baselineTokens).size > 1;
  // Empty wrapper prompt itself is ~16–28 tokens depending on chat template; anything > 60 tokens strongly suggests hidden prompt injection
  const estimatedHiddenOverheadTokens =
    baselineTokens.length > 0 ? Math.max(0, Math.min(...baselineTokens) - 25) : undefined;

  if (!posterior || posterior.answered === 0) {
    return {
      status: 'fail',
      protocolUsed: opts.format,
      probesSent: observations.length,
      baselineTokens,
      baselineDrift,
      estimatedHiddenOverheadTokens,
      topClasses: [],
      usage: totalUsage,
      error: errorMsg ?? 'Insufficient tokenizer probe observations',
    };
  }

  const byExact = posterior.classes.reduce((best, s) => (s.exact > best.exact ? s : best));
  const byRelated = posterior.classes.reduce((best, s) => (s.related > best.related ? s : best));
  const [verdictKind, top, confidence]: ['exact' | 'related' | 'unknown', ClassPosterior, number] =
    byExact.exact >= posterior.unknown
      ? ['exact', byExact, byExact.exact]
      : byRelated.related >= posterior.alien
        ? ['related', byRelated, byRelated.related]
        : ['unknown', posterior.classes[0], posterior.unknown];

  const claimCheck = evaluateTokenizerClaim(bank, posterior, opts.model);
  const status =
    claimCheck?.status === 'inconsistent'
      ? 'fail'
      : baselineDrift || (estimatedHiddenOverheadTokens ?? 0) > 100
        ? 'warn'
        : 'pass';

  return {
    status,
    protocolUsed: opts.format,
    probesSent: observations.length,
    baselineTokens,
    baselineDrift,
    estimatedHiddenOverheadTokens,
    verdictKind,
    topClassId: top.id,
    topClassSeries: top.series,
    topLab: top.lab,
    confidence: Math.round(confidence * 10000) / 10000,
    unknownProbability: Math.round(posterior.unknown * 10000) / 10000,
    matchedProbes: top.matched,
    comparedProbes: top.compared,
    claimCheck,
    topClasses: posterior.classes.slice(0, 6).map((c) => ({
      id: c.id,
      lab: c.lab,
      series: c.series,
      exact: Math.round(c.exact * 10000) / 10000,
      related: Math.round(c.related * 10000) / 10000,
      matched: c.matched,
      compared: c.compared,
    })),
    usage: totalUsage,
    error: errorMsg,
  };
}
