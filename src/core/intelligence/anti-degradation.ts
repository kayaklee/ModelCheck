import { randomBytes } from 'node:crypto';
import type {
  AntiDegradationBenchmarkComparison,
  AntiDegradationCapabilityTier,
  AntiDegradationPillarScore,
  AntiDegradationReferenceAnchor,
  AntiDegradationSessionRecord,
  AntiDegradationSummary,
  AntiDegradationTaskAggregate,
  AntiDegradationTaskResult,
  ApiFormat,
  AuditPreset,
  HarnessName,
  NormalizedUsage,
} from '../types.js';
import { generationAttempt } from '../generation.js';
import { runWithConcurrency } from '../concurrency.js';
import { benchmarkEffort, benchmarkHarness, nativeProtocol, type BenchmarkTarget } from '../harness/benchmark.js';
import { executeHarnessPrompt, resolveHarnessBinary } from '../harness/runner.js';
import { evaluationRounds } from '../evaluation-policy.js';
export { defaultRoundsForPreset } from '../evaluation-policy.js';
import { pickText, type ReportLocale } from '../locale.js';
import type { BenchmarkTaskSpec } from './task-types.js';
import {
  buildArcAgi2Task,
  buildBbehSemanticBatches,
  buildLiveCodeBenchTask,
  buildSimpleQABatches,
  buildSuperGPQABatches,
} from './industry-bank.js';
import {
  buildConstraintProblemForSession,
  buildT1CombinatorialPlanning,
  buildT2AlgorithmicInversion,
  buildT3CodeCounterexample,
  buildT4StrictInstruction,
  buildT5StatefulToolQueue,
  buildT6FormalLogicAbstention,
  buildT7LongContextMultihop,
  buildU1Arc4Optics,
} from './dynamic-v4.js';

export { buildConstraintProblemForSession };
export type { BenchmarkTaskSpec };

export interface RunAntiDegradationOptions {
  baseUrl?: string;
  apiKey?: string;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  locale?: ReportLocale;
  model: string;
  format: ApiFormat;
  /** Preset tier: 'quick' (6 fast groups), 'standard' (Golden-12), or 'deep' (Balanced-14 + Dynamic v4 7-dim). */
  preset?: AuditPreset;
  /** Legacy shorthand mapped to preset='quick' when `preset` is not explicitly supplied. */
  quick?: boolean;
  /** Number of independent isolated sessions (rounds) to evaluate degradation probability (default: 3 quick, 4 standard, 5 deep). */
  rounds?: number;
  questionMode?: 'repeat' | 'variant';
  /** Max concurrent benchmark calls inside each session (default: 4). */
  concurrency?: number;
  /** Delay between independent sessions in ms (default: 200). */
  sessionIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onTaskComplete?: (task: AntiDegradationTaskResult, meta: { sessionIndex: number; totalSessions: number }) => void;
}

export function normalizeAuditPreset(raw?: string): AuditPreset {
  const v = (raw ?? 'standard').trim().toLowerCase();
  if (v === 'fast' || v === 'quick') return 'quick';
  if (v === 'deep') return 'deep';
  return 'standard';
}

export function taskCountForPreset(preset: AuditPreset): number {
  if (preset === 'quick') return 6;
  if (preset === 'deep') return 21;
  return 12;
}

export function suiteNameForPreset(preset: AuditPreset, locale: ReportLocale): string {
  if (preset === 'quick') {
    return pickText(locale, 'Fast-6 极速核心体检 (6 组 · 33 题)', 'Fast-6 Rapid Core Suite (6 groups · 33 items)');
  }
  if (preset === 'deep') {
    return pickText(
      locale,
      'Balanced-14 + Dynamic v4 完整 7 维防降智 (21 组 · 115 项)',
      'Balanced-14 + Full Dynamic v4 7-Dim Suite (21 groups · 115 items)',
    );
  }
  return pickText(
    locale,
    'Golden-12 五维权威基准套件 (12 组 · 62 题)',
    'Golden-12 5-Pillar Frontier Suite (12 groups · 62 items)',
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Wilson score 95% confidence interval for binomial proportion k/n, returned in percentage [lowPct, highPct].
 */
export function wilsonIntervalPct(events: number, trials: number): [number, number] {
  if (trials <= 0) return [0, 0];
  const p = Math.max(0, Math.min(1, events / trials));
  const z = 1.96;
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denom;
  return [round1(Math.max(0, center - half) * 100), round1(Math.min(1, center + half) * 100)];
}

export function classifyCapabilityTier(score: number): AntiDegradationCapabilityTier {
  if (score >= 70) return 'frontier';
  if (score >= 55) return 'strong';
  if (score >= 38) return 'lightweight';
  return 'degraded_or_weak';
}

/**
 * GPT and Claude references come from 619 historical tool-disabled runs.
 * Gemini references use the four local agy rounds in data/gemini_standard_baseline.json.
 */
export const EMPIRICAL_REFERENCE_ANCHORS: Record<AuditPreset, readonly AntiDegradationReferenceAnchor[]> = {
  // Golden-12 (standard, exact measured scores)
  standard: [
    { model: 'gemini-4-neon', family: 'gemini', tier: 'frontier', score: 82.1, note: 'agy 1.6.4 · medium' },
    { model: 'gpt-6.3-astra (high)', family: 'gpt', tier: 'frontier', score: 80.5, note: 'High reasoning' },
    { model: 'gemini-4-carbon', family: 'gemini', tier: 'frontier', score: 79.2, note: 'agy 1.6.4 · medium' },
    { model: 'gpt-6.3-astra', family: 'gpt', tier: 'frontier', score: 76.5, note: 'Medium reasoning' },
    { model: 'claude-opus-5.5', family: 'claude', tier: 'frontier', score: 72.4 },
    { model: 'gemini-4-hydrogen', family: 'gemini', tier: 'strong', score: 68.3, note: 'agy 1.6.4 · medium' },
    { model: 'gpt-6.2-sol', family: 'gpt', tier: 'strong', score: 68.0 },
    { model: 'claude-sonnet-5.5', family: 'claude', tier: 'strong', score: 57.9 },
    { model: 'claude-fable-5.2', family: 'claude', tier: 'lightweight', score: 49.5, note: 'Code-focused gen' },
    { model: 'claude-haiku-5.5', family: 'claude', tier: 'lightweight', score: 39.4 },
    { model: 'gpt-6-luna', family: 'gpt', tier: 'degraded_or_weak', score: 31.6 },
  ],
  // Balanced-14 + Dynamic v4 7-Dim (deep: 76% Balanced-14 + 24% Dynamic v4 T1..T6)
  deep: [
    { model: 'gpt-6.3-astra', family: 'gpt', tier: 'frontier', score: 80.6 },
    { model: 'claude-opus-5.5', family: 'claude', tier: 'frontier', score: 74.7 },
    { model: 'gpt-6.2-sol', family: 'gpt', tier: 'frontier', score: 73.8 },
    { model: 'claude-sonnet-5.5', family: 'claude', tier: 'strong', score: 64.5 },
    { model: 'claude-fable-5.2', family: 'claude', tier: 'strong', score: 62.1, note: 'Code-focused gen' },
    { model: 'claude-haiku-5.5', family: 'claude', tier: 'lightweight', score: 52.9 },
    { model: 'gpt-6-luna', family: 'gpt', tier: 'degraded_or_weak', score: 28.7 },
  ],
  // Fast-6 (quick: 35% SimpleQA + 20% SuperGPQA + 15% BBEH + 30% Dynamic v4 T1/T3)
  quick: [
    { model: 'gpt-6.3-astra', family: 'gpt', tier: 'frontier', score: 78.7 },
    { model: 'gpt-6.2-sol', family: 'gpt', tier: 'frontier', score: 74.6 },
    { model: 'claude-opus-5.5', family: 'claude', tier: 'frontier', score: 73.5 },
    { model: 'claude-sonnet-5.5', family: 'claude', tier: 'frontier', score: 71.1 },
    { model: 'claude-fable-5.2', family: 'claude', tier: 'strong', score: 67.7 },
    { model: 'claude-haiku-5.5', family: 'claude', tier: 'strong', score: 65.2 },
    { model: 'gpt-6-luna', family: 'gpt', tier: 'degraded_or_weak', score: 31.5 },
  ],
};

export function computeBenchmarkComparison(
  overallScore: number,
  preset: AuditPreset = 'standard',
  locale: ReportLocale = 'zh',
): AntiDegradationBenchmarkComparison {
  const anchors = [...EMPIRICAL_REFERENCE_ANCHORS[preset]].sort((a, b) => b.score - a.score);
  const top = anchors[0];
  const bottom = anchors[anchors.length - 1];

  // Rank anchors by distance to overallScore
  const byDist = [...anchors].sort((a, b) => Math.abs(a.score - overallScore) - Math.abs(b.score - overallScore));
  const nearest = byDist[0];
  const closestAnchors = byDist.filter((a, idx) => idx === 0 || Math.abs(a.score - overallScore) <= 5.5).slice(0, 2);

  // Locate bracketing upper & lower anchors
  let upper: AntiDegradationReferenceAnchor | undefined;
  let lower: AntiDegradationReferenceAnchor | undefined;
  for (const a of anchors) {
    if (a.score >= overallScore) upper = a;
    else if (!lower) lower = a;
  }

  let positionSummary: string;
  if (overallScore >= top.score) {
    positionSummary = pickText(
      locale,
      `当前得分 ${overallScore}/100，达到或超过标定基准上限 ${top.model} (${top.score})，处于顶级旗舰区间。`,
      `Score ${overallScore}/100 meets or exceeds top calibrated reference ${top.model} (${top.score}) in the Frontier tier.`,
    );
  } else if (overallScore <= bottom.score) {
    positionSummary = pickText(
      locale,
      `当前得分 ${overallScore}/100，持平或低于最低标定基准 ${bottom.model} (${bottom.score})，仅凭分数无法判断模型是否被替换。`,
      `Score ${overallScore}/100 is at or below lowest calibrated reference ${bottom.model} (${bottom.score}). A low score alone cannot establish model substitution.`,
    );
  } else if (upper && lower) {
    if (Math.abs(overallScore - nearest.score) <= 2.5) {
      positionSummary = pickText(
        locale,
        `当前得分 ${overallScore}/100，与实测基准 ${nearest.model} (${nearest.score}) 高度接近（介于 ${lower.model} ${lower.score} 与 ${upper.model} ${upper.score} 之间）。`,
        `Score ${overallScore}/100 closely matches calibrated reference ${nearest.model} (${nearest.score}) (between ${lower.model} ${lower.score} and ${upper.model} ${upper.score}).`,
      );
    } else {
      positionSummary = pickText(
        locale,
        `当前得分 ${overallScore}/100，落于实测基准 ${lower.model} (${lower.score}) 与 ${upper.model} (${upper.score}) 之间，最接近 ${nearest.model} (${nearest.score})。`,
        `Score ${overallScore}/100 falls between calibrated references ${lower.model} (${lower.score}) and ${upper.model} (${upper.score}), closest to ${nearest.model} (${nearest.score}).`,
      );
    }
  } else {
    positionSummary = pickText(
      locale,
      `当前得分 ${overallScore}/100，最接近实测基准 ${nearest.model} (${nearest.score})。`,
      `Score ${overallScore}/100 is closest to calibrated reference ${nearest.model} (${nearest.score}).`,
    );
  }

  return {
    presetBasis: preset,
    closestAnchors,
    positionSummary,
    anchors: [...anchors].reverse(),
  };
}

/**
 * Builds the tiered MECE benchmark battery for an independent session:
 * - 'quick' (alias 'fast'): 6 calls per round
 * - 'standard' (default): Golden-12 (12 calls / 62 items across 5 empirically calibrated MECE pillars)
 * - 'deep': Balanced-14 + Full Dynamic v4 7-Dim Anti-Degradation Suite (21 calls, zero duplication of T7)
 */
export function buildTaskSpecsForSession(
  locale: ReportLocale,
  sessionIndex: number,
  sessionId: string,
  preset: AuditPreset = 'standard',
): BenchmarkTaskSpec[] {
  if (preset === 'quick') {
    // Fast-6 (weight sum = 100): 35% SQA (20Q) + 20% SuperGPQA (5Q) + 15% BBEH (4Q) + 30% Dynamic v4 (T1 + T3)
    return [
      ...buildSimpleQABatches(locale, sessionIndex, sessionId, 2, 17.5),
      ...buildSuperGPQABatches(locale, sessionIndex, sessionId, 1, 20),
      ...buildBbehSemanticBatches(locale, sessionIndex, sessionId, ['disamb_causal'], 15),
      buildT1CombinatorialPlanning(locale, sessionIndex, sessionId, 15),
      buildT3CodeCounterexample(locale, sessionIndex, sessionId, 15),
    ];
  }

  if (preset === 'deep') {
    // Balanced-14 + Full Dynamic v4 7-Dim (21 calls, zero duplication of T7, exact integer weight sum = 100):
    //   27% SQA (6x10=60Q) + 12% SuperGPQA (2x5=10Q) + 15% BBEH (3x4=12Q)
    // + 12% Fluid Spatial (ARC-AGI-2 + U1) + 10% Code & Long-Context (LCB arc193_b + T7 48k RULER)
    // + 24% Dynamic v4 Guards (T1, T2, T3, T4, T5, T6)
    return [
      ...buildSimpleQABatches(locale, sessionIndex, sessionId, 6, 4.5),
      ...buildSuperGPQABatches(locale, sessionIndex, sessionId, 2, 6),
      ...buildBbehSemanticBatches(locale, sessionIndex, sessionId, ['disamb_causal', 'movie_hyper', 'nycc_sarc'], 5),
      buildArcAgi2Task(locale, sessionIndex, sessionId, 6),
      buildU1Arc4Optics(locale, sessionIndex, sessionId, 6),
      buildLiveCodeBenchTask(locale, sessionIndex, sessionId, 5),
      buildT7LongContextMultihop(locale, sessionIndex, sessionId, 5, 'algorithmic_coding'),
      buildT1CombinatorialPlanning(locale, sessionIndex, sessionId, 4),
      buildT2AlgorithmicInversion(locale, sessionIndex, sessionId, 4),
      buildT3CodeCounterexample(locale, sessionIndex, sessionId, 4),
      buildT4StrictInstruction(locale, sessionIndex, sessionId, 4),
      buildT5StatefulToolQueue(locale, sessionIndex, sessionId, 4),
      buildT6FormalLogicAbstention(locale, sessionIndex, sessionId, 4),
    ];
  }

  // Standard (default): Golden-12 (12 calls / 62 items, 5 MECE pillars, weight sum = 100):
  //   35% SQA (4x10=40Q) + 15% SuperGPQA (2x5=10Q) + 20% BBEH (2x4=8Q)
  // + 15% Fluid Spatial (ARC-AGI-2 + U1) + 15% Code & Long-Context (LCB arc193_b + T7 48k RULER)
  return [
    ...buildSimpleQABatches(locale, sessionIndex, sessionId, 4, 8.75),
    ...buildSuperGPQABatches(locale, sessionIndex, sessionId, 2, 7.5),
    ...buildBbehSemanticBatches(locale, sessionIndex, sessionId, ['disamb_causal', 'movie_hyper'], 10),
    buildArcAgi2Task(locale, sessionIndex, sessionId, 7.5),
    buildU1Arc4Optics(locale, sessionIndex, sessionId, 7.5),
    buildLiveCodeBenchTask(locale, sessionIndex, sessionId, 7.5),
    buildT7LongContextMultihop(locale, sessionIndex, sessionId, 7.5, 'algorithmic_coding'),
  ];
}

type Scored = AntiDegradationTaskResult & { score: number };
function scored(t: AntiDegradationTaskResult): t is Scored {
  return t.score !== null && !t.error;
}

function computeWeightedScore(tasks: readonly Scored[]): number {
  if (tasks.length === 0) return 0;
  const weightedTasks = tasks.filter((t) => typeof t.weight === 'number' && t.weight > 0);
  if (weightedTasks.length === tasks.length) {
    const totalWeight = weightedTasks.reduce((sum, t) => sum + (t.weight ?? 0), 0);
    if (totalWeight > 0) {
      return Math.round(weightedTasks.reduce((sum, t) => sum + t.score * ((t.weight ?? 0) / totalWeight), 0));
    }
  }
  return Math.round(tasks.reduce((sum, t) => sum + t.score, 0) / tasks.length);
}

function computePillarScores(allTasks: readonly Scored[]): AntiDegradationPillarScore[] | undefined {
  if (!allTasks.some((t) => Boolean(t.pillar))) return undefined;

  const byPillar = new Map<
    string,
    { label: string; sources: Set<string>; weightedSum: number; weightSum: number; taskCount: number; questionCount: number }
  >();

  for (const t of allTasks) {
    const key = t.pillar ?? t.category;
    const entry = byPillar.get(key) ?? {
      label: t.pillarLabel ?? key,
      sources: new Set<string>(),
      weightedSum: 0,
      weightSum: 0,
      taskCount: 0,
      questionCount: 0,
    };
    const w = typeof t.weight === 'number' && t.weight > 0 ? t.weight : 1;
    entry.weightedSum += t.score * w;
    entry.weightSum += w;
    entry.taskCount += 1;
    entry.questionCount += t.questionCount ?? 1;
    if (t.sourceBenchmark) entry.sources.add(t.sourceBenchmark);
    byPillar.set(key, entry);
  }

  return Array.from(byPillar.entries()).map(([pillar, v]) => ({
    pillar,
    label: v.label,
    source: Array.from(v.sources).join(' + '),
    score: v.weightSum > 0 ? round1(v.weightedSum / v.weightSum) : 0,
    weight: round1(v.weightSum),
    taskCount: v.taskCount,
    questionCount: v.questionCount,
  }));
}

/**
 * Aggregates multi-session independent evaluations into a frontier capability & degradation summary with Wilson 95% CIs.
 */
export function summarizeAntiDegradationSessions(input: {
  locale: ReportLocale;
  protocolUsed: ApiFormat;
  presetUsed?: AuditPreset;
  suiteName?: string;
  sessions: AntiDegradationSessionRecord[];
  plannedRounds?: number;
  plannedCount?: number;
  questionMode?: 'repeat' | 'variant';
  questionIdsByTask?: Map<string, string[]>;
}): AntiDegradationSummary {
  const { locale, protocolUsed, sessions, presetUsed, suiteName } = input;
  const sessionCount = sessions.length;
  const plannedRounds = input.plannedRounds ?? sessionCount;
  const allTasks = sessions.flatMap((s) => s.tasks);
  const totalCount = allTasks.length;
  const plannedCount = input.plannedCount ?? totalCount;
  const valid = allTasks.filter(scored);
  const validCount = valid.length;
  const passedCount = valid.filter(t => t.passed).length;
  const coveragePct = plannedCount ? round1(100 * validCount / plannedCount) : 0;
  const questionMode = input.questionMode ?? 'repeat';
  const byTask = new Map<string, AntiDegradationTaskResult[]>();
  for (const task of allTasks) {
    if (!byTask.has(task.id)) byTask.set(task.id, []);
    byTask.get(task.id)!.push(task);
  }

  // Average within each task before weighting. Missing runs must not change the relative weights.
  const means: Scored[] = [];
  const taskAggregates: AntiDegradationTaskAggregate[] = Array.from(byTask.values(), runs => {
    const first = runs[0];
    const graded = runs.filter(scored);
    const scores = graded.map(t => t.score);
    const n = graded.length;
    const passedRuns = graded.filter(t => t.passed).length;
    const mean = n ? scores.reduce((a,b) => a+b, 0) / n : null;
    if (mean !== null) means.push({ ...first, score: mean });
    const byRound = new Map(runs.map((r, i) => [r.sessionIndex ?? i+1, r]));
    const ordered = Array.from({ length: plannedRounds }, (_, i) => byRound.get(i+1));
    const questionIds = questionMode === 'repeat'
      ? new Set(input.questionIdsByTask?.get(first.id) ??
          graded.flatMap(r => r.assertions.filter(a => /^Q\d+_/.test(a.name)).map(a => a.name)))
      : new Set<string>();
    return {
      id: first.id, name: first.name, category: first.category, runs: runs.length,
      validRuns: n, passedRuns, failedRuns: n-passedRuns,
      roundScores: ordered.map(t => t && scored(t) ? t.score : null),
      questions: Array.from(questionIds, id => ({
        id, roundScores: ordered.map(t => t && scored(t)
          ? (t.assertions.find(a => a.name === id)?.passed ? 100 : 0) : null),
      })),
      passRatePct: n ? round1(100 * passedRuns / n) : null,
      degradationRatePct: n ? round1(100 * (n-passedRuns) / n) : null,
      meanScore: mean === null ? null : round1(mean),
      minScore: n ? Math.min(...scores) : null, maxScore: n ? Math.max(...scores) : null,
      reasoningRatePct: round1(100 * runs.filter(t => t.reasoningObserved).length / runs.length),
    };
  });
  const sufficient = plannedCount > 0 && validCount >= plannedCount * 0.8 &&
    means.length === byTask.size && means.length * plannedRounds >= plannedCount && sessionCount === plannedRounds;
  const overallScore = sufficient ? computeWeightedScore(means) : null;
  const complete = sessions.filter((s): s is AntiDegradationSessionRecord & {score: number} =>
    s.score !== null && s.tasks.length > 0 && s.tasks.every(scored));
  const n = complete.length;
  const degradedSessionCount = complete.filter(s => s.degraded).length;
  const degradationProbabilityPct = sufficient && n >= 2 ? round1(100 * degradedSessionCount / n) : null;
  const scores = complete.map(s => s.score);
  const minSessionScore = n ? Math.min(...scores) : null;
  const maxSessionScore = n ? Math.max(...scores) : null;
  const avg = n ? scores.reduce((a,b) => a+b, 0) / n : 0;
  const sessionScoreStddev = n >= 2 ? round1(Math.sqrt(scores.reduce((a,b) => a + (b-avg)**2, 0) / n)) : null;
  const intermittentDegradationDetected = sufficient && degradedSessionCount > 0 && degradedSessionCount < n &&
    maxSessionScore !== null && minSessionScore !== null && maxSessionScore >= 60 &&
    (minSessionScore < 55 || maxSessionScore - minSessionScore >= 20);
  const observedModelsAcrossSessions = Array.from(new Set(sessions.flatMap(s => s.observedModels)));
  const degradationFlags: string[] = [];
  if (validCount < plannedCount) degradationFlags.push(pickText(locale,
    `可评分 ${validCount}/${plannedCount} 组，未完成的请求不计为答错。`,
    `${validCount}/${plannedCount} groups scored. Incomplete requests were excluded.`));
  if (intermittentDegradationDetected) degradationFlags.push(pickText(locale,
    `${n} 轮完整测试得分在 ${minSessionScore}–${maxSessionScore} 之间，建议复核表现波动。`,
    `Scores varied from ${minSessionScore} to ${maxSessionScore} across ${n} complete rounds.`));
  if (observedModelsAcrossSessions.length > 1) degradationFlags.push(pickText(locale,
    '接口返回了多个模型名，建议核对路由。', 'Multiple model names were reported. Check routing.'));
  const rate = degradationProbabilityPct ?? 0;
  return {
    status: overallScore === null ? 'evidence_insufficient'
      : overallScore >= 55 && !intermittentDegradationDetected && rate <= 20 && validCount === plannedCount ? 'pass'
        : overallScore >= 40 && rate <= 50 ? 'warn' : 'fail',
    protocolUsed, presetUsed, suiteName, questionMode, plannedRounds, plannedCount, validCount, coveragePct,
    capabilityTier: overallScore === null ? undefined : classifyCapabilityTier(overallScore),
    benchmarkComparison: overallScore === null ? undefined : computeBenchmarkComparison(overallScore, presetUsed, locale),
    pillarScores: sufficient ? computePillarScores(means) : undefined,
    overallScore, passedCount, totalCount, sessionCount, completeSessionCount: n, degradedSessionCount,
    degradationProbabilityPct, sessionDegradationCi95: wilsonIntervalPct(degradedSessionCount, n),
    taskDegradationRatePct: validCount ? round1(100 * (validCount - passedCount) / validCount) : null,
    taskDegradationCi95: wilsonIntervalPct(validCount - passedCount, validCount),
    minSessionScore, maxSessionScore, sessionScoreStddev, intermittentDegradationDetected,
    observedModelsAcrossSessions, sessions, taskAggregates, degradationFlags, tasks: allTasks,
  };
}

export async function runAntiDegradationSuite(opts: RunAntiDegradationOptions): Promise<{
  summary: AntiDegradationSummary;
  usages: { success: boolean; usage?: NormalizedUsage }[];
}> {
  const locale: ReportLocale = opts.locale ?? 'zh';
  const preset: AuditPreset = opts.preset ?? (opts.quick ? 'quick' : 'standard');
  const totalSessions = evaluationRounds(preset, opts.rounds);
  const harness = opts.harness ?? benchmarkHarness(opts.model);
  const binary = harness && (opts.harnessBinaryPath ?? resolveHarnessBinary(harness));
  const protocolUsed = opts.harness ? 'harness' : harness ? nativeProtocol[harness] : opts.format;
  const execution: NonNullable<AntiDegradationSummary['execution']> = {
    mode: opts.harness ? 'local' : 'remote', harness, effort: benchmarkEffort,
  };
  const plan = {
    locale, protocolUsed, presetUsed: preset, suiteName: suiteNameForPreset(preset, locale),
    questionMode: opts.questionMode, plannedRounds: totalSessions, plannedCount: totalSessions * taskCountForPreset(preset),
  };
  if (!harness || !binary || (!opts.harness && (!opts.baseUrl || !opts.apiKey))) {
    const error = !harness
      ? pickText(locale, '该模型没有对应的官方答题 CLI，能力题未运行。', 'No matching official CLI. Capability tasks were skipped.')
      : !binary
        ? pickText(locale, `未安装 ${harness}，能力题未运行。`, `Missing ${harness}. Capability tasks were skipped.`)
        : pickText(locale, '远程作答缺少 API 地址或密钥。', 'Remote benchmark requires a base URL and API key.');
    const summary = summarizeAntiDegradationSessions({ ...plan, sessions: [] });
    summary.execution = { ...execution, error };
    summary.degradationFlags.unshift(error);
    return { summary, usages: [] };
  }
  const benchmark: BenchmarkTarget = opts.harness ? { mode: 'local' } : {
    mode: 'remote', baseUrl: opts.baseUrl!, apiKey: opts.apiKey!, extraHeaders: opts.extraHeaders,
  };
  const fixed = opts.questionMode === 'variant' ? undefined : buildTaskSpecsForSession(locale, 1, '', preset);
  const concurrency = Math.max(1, Math.min(8, Math.round(opts.concurrency ?? 4)));
  const sessionIntervalMs = opts.sessionIntervalMs ?? 200;

  const sessions: AntiDegradationSessionRecord[] = [];
  const usages: { success: boolean; usage?: NormalizedUsage }[] = [];

  for (let sIdx = 1; sIdx <= totalSessions; sIdx += 1) {
    if (opts.signal?.aborted) break;
    if (sIdx > 1 && sessionIntervalMs > 0) {
      await sleep(sessionIntervalMs);
    }

    const sessionId = `deg-s${sIdx}-${randomBytes(4).toString('hex')}`;
    const sessionStart = performance.now();
    const specs = fixed ?? buildTaskSpecsForSession(locale, sIdx, sessionId, preset);
    const sessionObservedModels = new Set<string>();

    const sessionTasks = await runWithConcurrency(specs, concurrency, opts.signal, async (spec, signal) => {
      // One official client invocation per group. The client owns the conversation and any retries.
      const res = await executeHarnessPrompt({
        harness, binaryPath: binary, benchmark, model: opts.model, signal,
        prompt: fixed ? `[Independent Audit Session: ${sessionId}]\n${spec.prompt}` : spec.prompt,
        effort: benchmarkEffort,
        timeoutMs: opts.timeoutMs ?? spec.recommendedTimeoutMs ?? 180_000,
        idleTimeoutMs: spec.idleTimeoutMs ?? 120_000,
      });
      const attempt = generationAttempt(res);
      const { outcome, latencyMs } = attempt;
      usages.push({ success: outcome === 'completed', usage: res.usage });
      if (res.provenance.reportedModel) sessionObservedModels.add(res.provenance.reportedModel);

      const graded = outcome === 'completed' ? spec.evaluate(res.text) : undefined;
      const formatError = graded?.assertions.some(a => !a.passed && /^(valid_json|solve_function_present)/.test(a.name));
      const explanation = {
        completed: graded?.diagnostic,
        truncated: pickText(locale, '输出额度耗尽，未取得完整答案。', 'Output budget exhausted before a complete answer.'),
        unavailable: pickText(locale, '模型或接口不可用。', 'Model or endpoint unavailable.'),
        timeout: res.errorCategory !== 'timeout' ? pickText(locale, '上游网关超时。', 'Gateway timeout.')
          : res.error?.includes('idle timeout')
            ? pickText(locale, '已开始回答，但中途长时间没有新输出。', 'No further output after the response started.')
            : pickText(locale, '等待首次有效输出超时。', 'Timed out waiting for first output.'),
        service_error: pickText(locale, '请求失败，未取得答案。', 'Request failed.'),
        incomplete: pickText(locale, '未收到完整的回答。', 'No complete answer received.'),
        aborted: pickText(locale, '已取消。', 'Cancelled.'),
        refusal: pickText(locale, '请求被拒绝。', 'Request refused.'),
      }[outcome];
      const taskResult: AntiDegradationTaskResult = {
        id: spec.id, name: spec.name, category: spec.category, pillar: spec.pillar, pillarLabel: spec.pillarLabel,
        sourceBenchmark: spec.sourceBenchmark, weight: spec.weight, isGuardTask: spec.isGuardTask,
        questionCount: spec.questionCount, sessionIndex: sIdx, sessionId, variantId: spec.variantId,
        outcome: formatError ? 'format_error' : outcome, attempts: [attempt],
        passed: graded ? (graded.passed ?? graded.score >= 80) : false,
        score: graded?.score ?? null, latencyMs, ttftMs: res.timing.ttftMs,
        reasoningObserved: Boolean(res.reasoningText || res.usage.reasoningTokens),
        reportedModel: res.provenance.reportedModel, usage: res.usage, assertions: graded?.assertions ?? [],
        diagnostic: formatError ? pickText(locale, '答案格式不符合要求。', 'Invalid answer format.') : explanation,
        responseExcerpt: res.text.slice(0, 500), error: res.error,
      };
      opts.onTaskComplete?.(taskResult, { sessionIndex: sIdx, totalSessions });
      return taskResult;
    });

    if (sessionTasks.length > 0) {
      const valid = sessionTasks.filter(scored);
      const sScore = valid.length === specs.length ? computeWeightedScore(valid) : null;
      const sPassed = valid.filter(t => t.passed).length;
      const guardTasks = valid.filter(t => t.isGuardTask);
      const guardMean = guardTasks.length ? Math.round(guardTasks.reduce((acc,t) => acc + t.score, 0) / guardTasks.length) : null;
      const degradationReasons: string[] = [];
      if (sScore !== null && sScore < 42) degradationReasons.push(`weighted_score=${sScore}/100 (<42)`);
      if (sScore !== null && guardMean !== null && guardMean < 65) degradationReasons.push(`guard_mean=${guardMean}/100 (<65)`);
      const degraded = degradationReasons.length > 0;

      sessions.push({
        sessionIndex: sIdx,
        sessionId,
        score: sScore,
        passedCount: sPassed,
        totalCount: sessionTasks.length,
        degraded,
        degradationReasons,
        reasoningObservedCount: sessionTasks.filter((t) => t.reasoningObserved).length,
        observedModels: Array.from(sessionObservedModels),
        durationMs: Math.round(performance.now() - sessionStart),
        tasks: sessionTasks,
      });
    }
  }

  const summary = summarizeAntiDegradationSessions({
    ...plan, sessions,
    questionIdsByTask: fixed && new Map(fixed.map(task => [task.id, task.questionIds ?? []])),
  });
  summary.execution = execution;
  return { summary, usages };
}
