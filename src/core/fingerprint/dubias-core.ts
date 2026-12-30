import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import wasmBase64 from './rerank-wasm.js';
import type { DubiasAnalysisSummary } from '../types.js';
import { matchExpectedBankModel } from './expected-model.js';
import { minimumValidNumbers } from './challenges.js';

export const VALUE_MIN = 1;
export const VALUE_MAX = 355;
export const DIMENSION = VALUE_MAX - VALUE_MIN + 1;
export const ALPHA = 0.5;

type Vector = number[];
type Matrix = Vector[];
type Preprocessing = { mean: Vector; scale: Vector }[];
type FeatureBank = { feature_mean: Vector; feature_scale: Vector; nuisance_basis: Matrix; centroids: Matrix };
type PositionalHead = { params: { mean: number[]; scale: number[] }[]; weights: number[][]; bias: number[] };

interface SharedDetectorArtifact {
  schema: 'shared-detector-v2';
  source_run: string;
  base_sha256: string;
  source_reference_sha256: string;
  bank_built_at: string;
  model_ids: string[];
  response_counts: number[];
  rerank?: Matrix;
  rerank_version?: 1 | 2;
  calibration_sha256?: string | null;
  calibration?: null | {
    schema: 'shared-confidence-v2';
    method: 'ranking-temperature';
    tau: number;
    rerank_tau?: number;
    transition_tau?: number;
    binding: { base_sha256: string; reference_sha256: string; model_ids: string[] };
    calibration_run: string;
  };
  ranker: {
    head_params: Preprocessing;
    full_params: Preprocessing;
    lda_weights: Matrix;
    lda_bias: Vector;
    references: Matrix[];
    bank: {
      hellinger: FeatureBank;
      ordered_blocks: FeatureBank & { environment_centroids: Matrix[] };
    };
    blend: { frequency: number; positional: number };
    positional: PositionalHead;
  };
}

export interface BankMetaModel {
  id: string;
  display_name: string;
  family: string;
  family_name: string;
  response_count: number;
  valid_number_count: number;
}

export interface BankMeta {
  schema: string;
  built_at: string;
  reference_sha256?: string;
  models: BankMetaModel[];
}

export interface RawFingerprintOutput {
  text: string;
  expectedCount: number;
}

// ---------- Data paths & lazy singleton cache ----------

function resolveDataDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Works both from src/core/fingerprint (tsx) and dist/core/fingerprint (compiled)
  return path.resolve(here, '../../../data');
}

let cachedBankMeta: BankMeta | undefined;
let cachedDetector: SharedDetectorArtifact | undefined;

export function loadDubiasBankMeta(): BankMeta {
  if (!cachedBankMeta) {
    const file = path.join(resolveDataDir(), 'bank_meta.json');
    cachedBankMeta = JSON.parse(readFileSync(file, 'utf8')) as BankMeta;
  }
  return cachedBankMeta;
}

export function loadDubiasDetector(): SharedDetectorArtifact {
  if (!cachedDetector) {
    const file = path.join(resolveDataDir(), 'shared_detector.bin');
    const buf = readFileSync(file);
    cachedDetector = decodeDetector(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  }
  return cachedDetector;
}

export function decodeDetector(data: Uint8Array): SharedDetectorArtifact {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const headerLength = view.getUint32(0, true);
  const start = Math.ceil((4 + headerLength) / 4) * 4;
  const count = (data.length - start) / 4;
  const raw = new Uint8Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    for (let b = 0; b < 4; b += 1) {
      raw[i * 4 + b] = data[start + b * count + i];
    }
  }
  const little = new DataView(raw.buffer);
  const floats = new Float32Array(count);
  for (let i = 0; i < count; i += 1) floats[i] = little.getFloat32(i * 4, true);

  return JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + headerLength)), (_, value) =>
    value && typeof value === 'object' && '$f32' in value
      ? Array.from(floats.subarray(value.$f32, value.$f32 + value.n))
      : value,
  ) as SharedDetectorArtifact;
}

// ---------- Number parsing & feature extraction ----------

export function parseNumbers(text: string): number[] {
  const runs: number[][] = [];
  let current: number[] = [];
  let previousEnd = 0;
  for (const match of String(text).matchAll(/\d+/g)) {
    const separator = String(text).slice(previousEnd, match.index);
    const value = Number(match[0]);
    if (current.length && /\p{L}/u.test(separator)) {
      runs.push(current);
      current = [];
    }
    if (value >= VALUE_MIN && value <= VALUE_MAX) current.push(value);
    previousEnd = (match.index ?? 0) + match[0].length;
  }
  if (current.length) runs.push(current);
  return runs.reduce((best, run) => (run.length > best.length ? run : best), []);
}

export function requestedNumbers(numbers: number[], expectedCount: number): number[] {
  return expectedCount > 0 ? numbers.slice(0, expectedCount) : numbers;
}

export function countNumbers(numbers: number[]): number[] {
  const counts = Array<number>(DIMENSION).fill(0);
  for (const n of numbers) counts[n - VALUE_MIN] += 1;
  return counts;
}

export function hellingerFeature(counts: number[]): number[] {
  const total = counts.reduce((sum, v) => sum + v, 0) + ALPHA * DIMENSION;
  return counts.map((v) => Math.sqrt((v + ALPHA) / total));
}

function splitIntoFour(values: number[]): number[][] {
  const base = Math.floor(values.length / 4);
  const remainder = values.length % 4;
  const chunks: number[][] = [];
  let start = 0;
  for (let i = 0; i < 4; i += 1) {
    const size = base + (i < remainder ? 1 : 0);
    chunks.push(values.slice(start, start + size));
    start += size;
  }
  return chunks;
}

export function orderedBlockFeature(numbers: number[]): number[] {
  const pieces: number[] = [];
  for (const chunk of splitIntoFour(numbers)) {
    const bins = Array<number>(16).fill(0.5);
    for (const v of chunk) {
      const idx = Math.min(15, Math.floor(((v - 1) / 355) * 16));
      bins[idx] += 1;
    }
    const total = bins.reduce((s, v) => s + v, 0);
    pieces.push(...bins.map((v) => Math.sqrt(v / total)));
  }
  const lastDigits = Array<number>(10).fill(0.5);
  for (const v of numbers) lastDigits[v % 10] += 1;
  const lastTotal = lastDigits.reduce((s, v) => s + v, 0);
  pieces.push(...lastDigits.map((v) => Math.sqrt(v / lastTotal)));
  return pieces;
}

// ---------- Positional head ----------

const POSITIONAL_WEIGHTS = [0.6, 0.15, 0.125, 0.125];
const CENTRES = Array.from({ length: 24 }, (_, i) => 1 + (i * 354) / 23);
const LAGS = [1, 2, 3, 5, 8, 13, 21, 34];

const mean = (values: number[]) => values.reduce((s, x) => s + x, 0) / values.length;
const fraction = (length: number, test: (i: number) => boolean) => {
  let hits = 0;
  for (let i = 0; i < length; i += 1) if (test(i)) hits += 1;
  return hits / length;
};

function positionKernel(x: number[]): number[] {
  const n = x.length;
  const out = Array<number>(34 * 3).fill(0);
  x.forEach((value, position) => {
    const t = ((position + 0.5) * 2) / n - 1;
    const basis = [t, 0.5 * (3 * t * t - 1), 0.5 * (5 * t ** 3 - 3 * t)];
    const features = [
      ...CENTRES.map((centre) => Math.exp(-0.5 * ((value - centre) / 20) ** 2)),
      ...Array.from({ length: 10 }, (_, digit) => (digit === value % 10 ? 1 : 0)),
    ];
    features.forEach((weight, k) => {
      basis.forEach((b, j) => {
        out[k * 3 + j] += (weight * b) / n;
      });
    });
  });
  return out;
}

function centredTransitions(symbols: number[], bins: number): number[] {
  const joint = Array<number>(bins * bins).fill(0.5);
  const total = symbols.length - 1 + 0.5 * bins * bins;
  for (let i = 1; i < symbols.length; i += 1) joint[symbols[i - 1] * bins + symbols[i]] += 1;
  for (let i = 0; i < joint.length; i += 1) joint[i] /= total;
  const rows = Array.from({ length: bins }, (_, a) => joint.slice(a * bins, a * bins + bins).reduce((s, v) => s + v, 0));
  const columns = Array.from({ length: bins }, (_, b) => rows.reduce((s, _, a) => s + joint[a * bins + b], 0));
  return joint.map((value, i) => value - rows[Math.floor(i / bins)] * columns[i % bins]);
}

function sequenceFeatures(x: number[]): number[] {
  const n = x.length;
  const m = mean(x);
  const sd = Math.max(Math.sqrt(mean(x.map((v) => (v - m) ** 2))), 1);
  const s = x.map((v) => (v - m) / sd);
  const out: number[] = [];
  for (const lag of LAGS) {
    const count = n - lag;
    const d = Array.from({ length: count }, (_, i) => x[i + lag] - x[i]);
    out.push(
      mean(d.map((_, i) => s[i + lag] * s[i])),
      mean(d.map(Math.abs)) / 355,
      fraction(count, (i) => d[i] > 0),
      fraction(count, (i) => d[i] === 0),
      fraction(count, (i) => Math.abs(d[i]) <= 5),
      fraction(count, (i) => Math.abs(d[i]) <= 20),
    );
  }
  out.push(...centredTransitions(x.map((v) => Math.min(7, Math.floor(((v - 1) * 8) / 355))), 8));
  out.push(...centredTransitions(x.map((v) => v % 10), 10));
  const diff = Array.from({ length: n - 1 }, (_, i) => x[i + 1] - x[i]);
  const zStep = Array.from({ length: n - 1 }, (_, i) => Math.abs(s[i + 1] - s[i]));
  out.push(
    fraction(n - 2, (i) => Math.sign(diff[i + 1]) === Math.sign(diff[i])),
    fraction(n - 2, (i) => diff[i + 1] === diff[i]),
    fraction(n - 1, (i) => x[i] % 10 === x[i + 1] % 10),
    fraction(n - 1, (i) => zStep[i] > 1),
    fraction(n - 1, (i) => zStep[i] > 2),
  );
  const buckets = x.map((v) => Math.min(15, Math.floor(((v - 1) * 16) / 355)));
  for (const width of [4, 8, 16]) {
    let sum = 0;
    for (let i = 0; i + width <= n; i += 1) sum += new Set(buckets.slice(i, i + width)).size / width;
    out.push(sum / (n - width + 1));
  }
  return out;
}

function positionalDecision(numbers: number[], head: PositionalHead): number[] {
  const parts = [hellingerFeature(countNumbers(numbers)), orderedBlockFeature(numbers), positionKernel(numbers), sequenceFeatures(numbers)];
  const x = parts.flatMap((block, j) => {
    const p = head.params[j];
    const scaled = block.map((v, i) => (v - p.mean[i]) / p.scale[i]);
    const length = Math.max(Math.sqrt(scaled.reduce((s, v) => s + v * v, 0)), 1e-12);
    return scaled.map((v) => (v / length) * Math.sqrt(POSITIONAL_WEIGHTS[j]));
  });
  return head.weights.map((row, k) => row.reduce((sum, w, i) => sum + w * x[i], head.bias[k]));
}

// ---------- Wasm shortlist rerank ----------

interface WasmKernel {
  memory: WebAssembly.Memory;
  allocate: (words: number) => number;
  adjust: () => number;
  adjust_v2: () => number;
}

let wasmInstance: WasmKernel | undefined;
function getWasmKernel(): WasmKernel {
  if (!wasmInstance) {
    const bytes = Buffer.from(wasmBase64, 'base64');
    wasmInstance = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as WasmKernel;
  }
  return wasmInstance;
}

function rerankShortlist(scores: number[], answers: number[][], references: number[][], version: 1 | 2): number[] {
  if (answers.length !== 3 || answers.some((x) => x.length < 80)) return scores;
  const top = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]).slice(0, 4);
  const query = answers.flatMap((values) => [values.length, ...values]);
  const size = 1 + top.reduce((n, i) => n + references[i].length, 0) + query.length;
  const api = getWasmKernel();
  const offset = api.allocate(size);
  const input = new Uint32Array(api.memory.buffer, offset, size);
  input[0] = top.length;
  let pos = 1;
  for (const i of top) {
    input.set(references[i], pos);
    pos += references[i].length;
  }
  input.set(query, pos);
  const output = version === 2 ? api.adjust_v2() : api.adjust();
  if (!output) return scores;
  const delta = new Float64Array(api.memory.buffer, output, top.length);
  const ranking = scores.slice();
  top.forEach((i, j) => {
    ranking[i] += delta[j];
  });
  return ranking.every(Number.isFinite) ? ranking : scores;
}

// ---------- Main Dubias ranker & sequence-shape gate ----------

const dot = (a: Vector, b: Vector) => a.reduce((s, x, i) => s + x * b[i], 0);
const norm = (a: Vector) => {
  const n = Math.max(Math.sqrt(dot(a, a)), 1e-12);
  return a.map((x) => x / n);
};
const zScore = (a: Vector) => {
  const m = mean(a);
  const s = Math.max(Math.sqrt(mean(a.map((x) => (x - m) ** 2))), 1e-12);
  return a.map((x) => (x - m) / s);
};
const columnMean = (a: Matrix) => a[0].map((_, i) => mean(a.map((r) => r[i])));
const median = (a: Vector) => {
  const v = [...a].sort((x, y) => x - y);
  const i = Math.floor(v.length / 2);
  return v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2;
};

const blocksOf = (n: Vector): Matrix => [hellingerFeature(countNumbers(n)), orderedBlockFeature(n)];
const transformBlocks = (b: Matrix, p: Preprocessing): Vector =>
  b.flatMap((v, j) => norm(v.map((x, i) => (x - p[j].mean[i]) / p[j].scale[i])).map((x) => x * Math.sqrt(j === 0 ? 0.75 : 0.25)));
const centered = (v: Vector, p: FeatureBank) => v.map((x, i) => (x - p.feature_mean[i]) / p.feature_scale[i]);
const subtractBasis = (v: Vector, b: Matrix) => {
  const coeffs = b.map((row) => dot(v, row));
  return v.map((x, i) => x - b.reduce((sum, row, j) => sum + coeffs[j] * row[i], 0));
};

const referenceNorms = new WeakMap<Matrix, Vector>();
function nearestDistance(x: Vector, references: Matrix): number {
  let norms = referenceNorms.get(references);
  if (!norms) {
    norms = references.map((r) => dot(r, r));
    referenceNorms.set(references, norms);
  }
  const xx = dot(x, x);
  return mean(references.map((r, i) => Math.max(0, xx + norms[i] - 2 * dot(x, r))).sort((a, b) => a - b).slice(0, 7));
}

function baselineScore(b: Matrix, bank: SharedDetectorArtifact['ranker']['bank']): Vector {
  const h = bank.hellinger;
  const o = bank.ordered_blocks;
  const hUnit = norm(subtractBasis(centered(b[0], h), h.nuisance_basis));
  const marginal = h.centroids.map((row) => dot(hUnit, row));
  const oCentered = centered(b[1], o);
  const raw = norm(oCentered);
  const projected = norm(subtractBasis(oCentered, o.nuisance_basis));
  const templates = o.centroids.map((_, i) => Math.max(...o.environment_centroids.map((rows) => dot(raw, rows[i]))));
  const nuisance = o.centroids.map((row) => dot(projected, row));
  const tz = zScore(templates);
  const nz = zScore(nuisance);
  const ordered = zScore(tz.map((v, i) => 0.5 * v + 0.5 * nz[i]));
  const mz = zScore(marginal);
  return mz.map((v, i) => 0.5 * v + 0.5 * ordered[i]);
}

function rankNumbers(numbers: Matrix, artifact: SharedDetectorArtifact): Vector {
  const a = artifact.ranker;
  const full = numbers.map(blocksOf);
  const ax = full.map((b) => transformBlocks(b, a.full_params));
  const lda = numbers.map((n) => {
    const x = transformBlocks(blocksOf(n.slice(0, 128)), a.head_params);
    return zScore(a.lda_weights.map((row, i) => dot(row, x) + a.lda_bias[i]));
  });
  const l = zScore(columnMean(lda));
  const near = zScore(a.references.map((ref) => median(ax.map((x) => -nearestDistance(x, ref)))));
  const base = zScore(columnMean(full.map((b) => baselineScore(b, a.bank))));
  const frequency = zScore(l.map((x, i) => 0.5 * x + 0.25 * near[i] + 0.25 * base[i]));
  const positional = zScore(columnMean(numbers.map((n) => zScore(positionalDecision(n, a.positional)))));
  const scores = frequency.map((x, i) => a.blend.frequency * x + a.blend.positional * positional[i]);
  return artifact.rerank ? rerankShortlist(scores, numbers, artifact.rerank, artifact.rerank_version ?? 1) : scores;
}

function calibrateRanking(ranking: Vector, artifact: SharedDetectorArtifact): Vector | null {
  const head = artifact.calibration;
  const tau = !artifact.rerank
    ? head?.tau
    : artifact.rerank_version === 2
      ? head?.transition_tau
      : head?.rerank_tau;
  if (
    tau === undefined ||
    !head ||
    head.schema !== 'shared-confidence-v2' ||
    !Number.isFinite(tau) ||
    tau < 0.001 ||
    tau > 1000
  ) {
    return null;
  }
  const logits = ranking.map((score) => tau * score);
  const maxLogit = Math.max(...logits);
  const weights = logits.map((v) => Math.exp(v - maxLogit));
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((v) => v / sum);
}

const SEQUENCE_LIMITS = { autocorrelation: -0.23, smallStepShare: 0.05, nearbyPairShare: 0.07, rerankNearbyShare: 0.08 };

function nearbyPairShare(numbers: Vector): number {
  let close = 0;
  let pairs = 0;
  for (let lag = 1; lag <= 3; lag += 1) {
    for (let i = lag; i < numbers.length; i += 1) {
      if (Math.abs(numbers[i] - numbers[i - lag]) <= 20) close += 1;
      pairs += 1;
    }
  }
  return close / Math.max(1, pairs);
}

function sequenceShape(numbers: Matrix, hasRerank: boolean) {
  const shapes = numbers.map((n) => {
    const m = mean(n);
    const variance = mean(n.map((x) => (x - m) ** 2));
    const steps = n.slice(1).map((x, i) => x - n[i]);
    return {
      autocorrelation: variance ? mean(steps.map((_, i) => (n[i + 1] - m) * (n[i] - m))) / variance : 1,
      smallStepShare: mean(steps.map((d) => (Math.abs(d) <= 20 ? 1 : 0))),
    };
  });
  const autocorrelation = median(shapes.map((s) => s.autocorrelation));
  const smallStepShare = median(shapes.map((s) => s.smallStepShare));
  const modelLike =
    autocorrelation <= SEQUENCE_LIMITS.autocorrelation ||
    smallStepShare <= SEQUENCE_LIMITS.smallStepShare ||
    median(numbers.map(nearbyPairShare)) <= (hasRerank ? SEQUENCE_LIMITS.rerankNearbyShare : SEQUENCE_LIMITS.nearbyPairShare);
  return {
    autocorrelation: Math.round(autocorrelation * 1000) / 1000,
    smallStepShare: Math.round(smallStepShare * 1000) / 1000,
    modelLike,
  };
}

export function analyzeWithDubias(outputs: RawFingerprintOutput[], claimedModel?: string): DubiasAnalysisSummary {
  const bank = loadDubiasBankMeta();
  const artifact = loadDubiasDetector();

  const expectedCategory = claimedModel
    ? matchExpectedBankModel(
        claimedModel,
        bank.models.map((m) => ({ id: m.id, displayName: m.display_name })),
      )
    : undefined;

  const parsed = outputs.map((o) => parseNumbers(o.text));
  const acceptedFlags = outputs.map((o, idx) => parsed[idx].length >= minimumValidNumbers(o.expectedCount));
  const usedOutputs = acceptedFlags.filter(Boolean).length;
  const scored = parsed.map((nums, idx) => requestedNumbers(nums, outputs[idx].expectedCount));
  const accepted = scored.filter((_, idx) => acceptedFlags[idx]);
  const seq = usedOutputs > 0 ? sequenceShape(accepted, Boolean(artifact.rerank)) : null;

  if (usedOutputs === 0) {
    return {
      bankBuiltAt: bank.built_at,
      bankModelCount: bank.models.length,
      usedOutputs: 0,
      decision: 'unscorable',
      prediction: '',
      predictionName: '暂不可评分',
      familyPrediction: '',
      familyPredictionName: '',
      probability: null,
      probabilityStatus: 'unavailable',
      sequenceShape: null,
      expectedCategory,
      expectedMatch: expectedCategory ? 'uncertain' : 'unregistered',
      topCandidates: [],
      evidenceLabel: '有效样本不足',
      evidenceReason: '模型未能生成足够数量的有效整数序列。',
    };
  }

  if (seq && !seq.modelLike) {
    return {
      bankBuiltAt: bank.built_at,
      bankModelCount: bank.models.length,
      usedOutputs,
      decision: 'not_model',
      prediction: '',
      predictionName: '不像语言模型回答',
      familyPrediction: '',
      familyPredictionName: '',
      probability: null,
      probabilityStatus: 'unavailable',
      sequenceShape: seq,
      expectedCategory,
      expectedMatch: 'mismatch',
      topCandidates: [],
      evidenceLabel: '疑似非语言模型输出',
      evidenceReason: '相邻数字自相关与步长分布不符合真实 LLM 行为，常见于程序伪随机数生成器、排序或代码执行输出。',
    };
  }

  const isFullTriple = outputs.length === 3 && usedOutputs === 3;
  const ranking = rankNumbers(isFullTriple ? scored : accepted, artifact);
  const probabilities = isFullTriple ? calibrateRanking(ranking, artifact) : null;
  const order = artifact.model_ids.map((_, i) => i).sort((i, j) => ranking[j] - ranking[i]);
  const topCandidates = order.slice(0, 8).map((i) => ({
    model: artifact.model_ids[i],
    displayName: bank.models[i].display_name,
    family: bank.models[i].family,
    familyName: bank.models[i].family_name,
    score: Math.round(ranking[i] * 1000) / 1000,
    probability: probabilities ? Math.round(probabilities[i] * 10000) / 10000 : null,
  }));

  const top = topCandidates[0];
  let expectedMatch: DubiasAnalysisSummary['expectedMatch'] = 'unregistered';
  if (expectedCategory) {
    const prob = top.probability;
    if (top.model === expectedCategory && (prob === null || prob >= 0.4)) {
      expectedMatch = 'match';
    } else if (prob !== null && prob < 0.35) {
      expectedMatch = 'uncertain';
    } else if (top.model !== expectedCategory) {
      // Check if expected is close runner-up (e.g. > 0.25 probability)
      const expectedRank = topCandidates.find((c) => c.model === expectedCategory);
      if (expectedRank && expectedRank.probability !== null && expectedRank.probability >= 0.25) {
        expectedMatch = 'uncertain';
      } else {
        expectedMatch = 'mismatch';
      }
    } else {
      expectedMatch = 'uncertain';
    }
  }

  return {
    bankBuiltAt: bank.built_at,
    bankModelCount: bank.models.length,
    usedOutputs,
    decision: isFullTriple ? 'calibrated' : 'partial',
    prediction: top.model,
    predictionName: top.displayName,
    familyPrediction: top.family,
    familyPredictionName: top.familyName,
    probability: top.probability,
    probabilityStatus: probabilities ? 'reference_calibrated' : 'partial_uncalibrated',
    rankingScore: top.score,
    sequenceShape: seq,
    expectedCategory,
    expectedMatch,
    topCandidates,
    evidenceLabel: probabilities ? `${bank.models.length} 模型参考库校准排名` : `部分样本排名 (${usedOutputs}/3)`,
    evidenceReason: probabilities
      ? `置信度为 Dubias ${bank.models.length} 模型参考库内的闭集校准后验概率，需结合 ModelTrace 开集拒绝与分词器探针综合判断。`
      : `仅收集到 ${usedOutputs}/3 条合格回答，已给出相对排名但未计算闭集概率。`,
  };
}
