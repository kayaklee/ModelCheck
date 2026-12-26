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
import { executeInstrumentedRequest } from '../http-client.js';
import { executeHarnessPrompt } from '../harness/runner.js';
import { pickText, type ReportLocale } from '../locale.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';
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
  /** Number of independent isolated sessions (rounds) to evaluate degradation probability (default: 1 quick/standard, 2 deep). */
  rounds?: number;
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

export function defaultRoundsForPreset(preset: AuditPreset): number {
  return preset === 'deep' ? 2 : 1;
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
      `当前得分 ${overallScore}/100，持平或低于最低标定基准 ${bottom.model} (${bottom.score})，处于轻量弱模或明显降智区间。`,
      `Score ${overallScore}/100 is at or below lowest calibrated reference ${bottom.model} (${bottom.score}), indicating lightweight or degraded performance.`,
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
    anchors,
  };
}

function buildTextRequest(
  format: ApiFormat,
  model: string,
  prompt: string,
  maxTokens: number,
  enableReasoning = false,
): { headers: Record<string, string>; body: unknown } {
  if (format === 'anthropic') {
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      stream: false,
      messages: [{ role: 'user', content: prompt }],
    };
    if (enableReasoning) {
      body.thinking = { type: 'adaptive' };
      body.output_config = { effort: 'medium' };
    }
    return { headers: { 'anthropic-version': '2023-06-01', Accept: 'application/json' }, body };
  }
  if (format === 'responses') {
    const body: Record<string, unknown> = {
      model,
      input: [{ role: 'user', content: prompt }],
      max_output_tokens: maxTokens,
      stream: false,
      store: false,
    };
    if (enableReasoning) body.reasoning = { effort: 'medium' };
    return { headers: { Accept: 'application/json' }, body };
  }
  if (format === 'gemini') {
    return {
      headers: { Accept: 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      },
    };
  }
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content: prompt }],
    max_tokens: maxTokens,
    stream: false,
  };
  return { headers: { Accept: 'application/json' }, body };
}

/**
 * Builds the tiered MECE benchmark battery for an independent session:
 * - 'quick' (alias 'fast'): 6 fast high-signal calls (~40s at 4x concurrency)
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

function computeWeightedScore(tasks: readonly AntiDegradationTaskResult[]): number {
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

function computePillarScores(sessions: readonly AntiDegradationSessionRecord[]): AntiDegradationPillarScore[] | undefined {
  const allTasks = sessions.flatMap((s) => s.tasks);
  if (!allTasks.some((t) => Boolean(t.pillar))) return undefined;

  const sessionCount = Math.max(1, sessions.length);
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
    weight: round1(v.weightSum / sessionCount),
    taskCount: Math.round(v.taskCount / sessionCount),
    questionCount: Math.round(v.questionCount / sessionCount),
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
}): AntiDegradationSummary {
  const { locale, protocolUsed, sessions, presetUsed, suiteName } = input;
  const allTasks = sessions.flatMap((s) => s.tasks);
  const totalCount = allTasks.length;
  const passedCount = allTasks.filter((t) => t.passed).length;
  const failedCount = totalCount - passedCount;

  const sessionScores = sessions.map((s) => s.score);
  const overallScore =
    sessions.length > 0
      ? allTasks.every((t) => typeof t.weight === 'number' && t.weight > 0)
        ? Math.round(sessionScores.reduce((a, b) => a + b, 0) / sessions.length)
        : computeWeightedScore(allTasks)
      : 0;

  const sessionCount = sessions.length;
  const degradedSessionCount = sessions.filter((s) => s.degraded).length;
  const degradationProbabilityPct = sessionCount > 0 ? round1((degradedSessionCount / sessionCount) * 100) : 0;
  const sessionDegradationCi95 = wilsonIntervalPct(degradedSessionCount, sessionCount);

  const taskDegradationRatePct = totalCount > 0 ? round1((failedCount / totalCount) * 100) : 0;
  const taskDegradationCi95 = wilsonIntervalPct(failedCount, totalCount);

  const minSessionScore = sessionScores.length > 0 ? Math.min(...sessionScores) : 0;
  const maxSessionScore = sessionScores.length > 0 ? Math.max(...sessionScores) : 0;
  const meanSessionScore =
    sessionScores.length > 0 ? sessionScores.reduce((a, b) => a + b, 0) / sessionScores.length : 0;
  const sessionScoreStddev =
    sessionScores.length > 1
      ? round1(
          Math.sqrt(
            sessionScores.reduce((acc, v) => acc + (v - meanSessionScore) ** 2, 0) / sessionScores.length,
          ),
        )
      : 0;

  const intermittentDegradationDetected =
    sessionCount >= 2 &&
    degradedSessionCount > 0 &&
    degradedSessionCount < sessionCount &&
    maxSessionScore >= 60 &&
    (minSessionScore < 55 || maxSessionScore - minSessionScore >= 20);

  const observedModelsSet = new Set<string>();
  for (const s of sessions) {
    for (const m of s.observedModels) observedModelsSet.add(m);
  }
  const observedModelsAcrossSessions = Array.from(observedModelsSet);

  const byTaskId = new Map<string, AntiDegradationTaskResult[]>();
  for (const t of allTasks) {
    const arr = byTaskId.get(t.id) ?? [];
    arr.push(t);
    byTaskId.set(t.id, arr);
  }
  const taskAggregates: AntiDegradationTaskAggregate[] = Array.from(byTaskId.values()).map((runs) => {
    const first = runs[0];
    const passRuns = runs.filter((r) => r.passed).length;
    const failRuns = runs.length - passRuns;
    const reasoningRuns = runs.filter((r) => r.reasoningObserved).length;
    const scores = runs.map((r) => r.score);
    return {
      id: first.id,
      name: first.name,
      category: first.category,
      runs: runs.length,
      passedRuns: passRuns,
      failedRuns: failRuns,
      passRatePct: round1((passRuns / runs.length) * 100),
      degradationRatePct: round1((failRuns / runs.length) * 100),
      meanScore: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
      minScore: Math.min(...scores),
      maxScore: Math.max(...scores),
      reasoningRatePct: round1((reasoningRuns / runs.length) * 100),
    };
  });

  const pillarScores = computePillarScores(sessions);
  const capabilityTier = classifyCapabilityTier(overallScore);
  const benchmarkComparison = computeBenchmarkComparison(overallScore, presetUsed ?? 'standard', locale);

  const degradationFlags: string[] = [];
  if (intermittentDegradationDetected) {
    degradationFlags.push(
      pickText(
        locale,
        `🚨 检出跨独立 Session 间歇性/概率性降智：${degradedSessionCount}/${sessionCount} 个 Session 异常（降智概率 ${degradationProbabilityPct}%，95% CI ${sessionDegradationCi95[0]}%–${sessionDegradationCi95[1]}%），单轮得分在 ${minSessionScore}–${maxSessionScore} 间剧烈波动，疑似上游混合模型池切流或动态缩减推理预算！`,
        `🚨 Intermittent / probabilistic degradation across independent sessions: ${degradedSessionCount}/${sessionCount} sessions degraded (${degradationProbabilityPct}% prob, 95% CI ${sessionDegradationCi95[0]}%–${sessionDegradationCi95[1]}%), score spread ${minSessionScore}–${maxSessionScore}—suspected mixed-pool routing or dynamic reasoning throttling!`,
      ),
    );
  } else if (degradedSessionCount > 0 && sessionCount >= 2) {
    degradationFlags.push(
      pickText(
        locale,
        `多 Session 降智评估：${degradedSessionCount}/${sessionCount} 个独立 Session 未达标（降智概率 ${degradationProbabilityPct}%，95% CI ${sessionDegradationCi95[0]}%–${sessionDegradationCi95[1]}%，任务失效率 ${taskDegradationRatePct}%）。`,
        `Multi-session degradation audit: ${degradedSessionCount}/${sessionCount} independent sessions degraded (${degradationProbabilityPct}% prob, 95% CI ${sessionDegradationCi95[0]}%–${sessionDegradationCi95[1]}%, task failure rate ${taskDegradationRatePct}%).`,
      ),
    );
  }

  if (observedModelsAcrossSessions.length > 1) {
    degradationFlags.push(
      pickText(
        locale,
        `跨 Session 响应回传模型漂移：[${observedModelsAcrossSessions.join(', ')}]，疑似不同 Session 被路由至不同上游模型。`,
        `Cross-session echoed model drift observed: [${observedModelsAcrossSessions.join(', ')}], suggesting heterogeneous upstream routing across sessions.`,
      ),
    );
  }

  // Flag guard-task failures (and legacy tasks where isGuardTask is undefined) without false-alarming on open-ceiling frontier tasks
  for (const agg of taskAggregates) {
    const sampleRuns = byTaskId.get(agg.id) ?? [];
    const isGuard = sampleRuns.every((r) => r.isGuardTask !== false);
    if (!isGuard || agg.failedRuns === 0) continue;
    const rateNote = sessionCount > 1 ? ` (${agg.failedRuns}/${agg.runs} 轮失败, 失效率 ${agg.degradationRatePct}%)` : '';
    const rateNoteEn = sessionCount > 1 ? ` (${agg.failedRuns}/${agg.runs} sessions failed, ${agg.degradationRatePct}% fail rate)` : '';

    if (agg.category === 'long_context_ledger') {
      degradationFlags.push(
        pickText(
          locale,
          `超长上下文指针交换与时态聚合未达标${rateNote}（警惕上下文截断或注意力退化）`,
          `Long-context pointer swap & temporal ledger missed target${rateNoteEn} (possible context truncation or attention degradation)`,
        ),
      );
    } else if (agg.category === 'constraint_optimization') {
      degradationFlags.push(
        pickText(
          locale,
          `组合规划与博弈极小极大未达标${rateNote}（警惕推理深度被削弱或小模型替代）`,
          `Combinatorial planning & minimax guard missed target${rateNoteEn} (possible reduced reasoning depth or smaller-model substitution)`,
        ),
      );
    } else if (agg.category === 'algorithmic_reasoning') {
      degradationFlags.push(
        pickText(
          locale,
          `密文逆向与双指针图推演错误${rateNote}（警惕量化降智或思考预算受限）`,
          `Cipher inversion & functional-graph trace failed${rateNoteEn} (possible quantization degradation or constrained thinking budget)`,
        ),
      );
    } else if (agg.category === 'strict_instruction') {
      degradationFlags.push(
        pickText(
          locale,
          `多约束词环与抗注入指令遵循失分${rateNote}（警惕低配模型替换或系统提示干扰）`,
          `Strict 10-word ring & anti-injection guard lost points${rateNoteEn} (possible weaker model or system prompt interference)`,
        ),
      );
    } else if (agg.category === 'code_bug_diagnosis') {
      degradationFlags.push(
        pickText(
          locale,
          `依赖图深层缺陷反例构造未通过 VM 差分验证${rateNote}（警惕推理能力下降）`,
          `Reactive-graph state-downgrade counterexample failed VM differential check${rateNoteEn} (possible reasoning degradation)`,
        ),
      );
    } else if (agg.category === 'tool_routing') {
      degradationFlags.push(
        pickText(
          locale,
          `有状态队列 Agent 工具路由与权限锁失分${rateNote}（警惕状态追踪退化）`,
          `Stateful tool-queue routing & lock guard failed${rateNoteEn} (possible state-tracking degradation)`,
        ),
      );
    } else if (agg.category === 'formal_logic_abstention') {
      degradationFlags.push(
        pickText(
          locale,
          `最小冲突核与多世界边界拒答失分${rateNote}（警惕过度脑补或逻辑退化）`,
          `UNSAT core & multi-world abstention guard failed${rateNoteEn} (possible hallucination or logic degradation)`,
        ),
      );
    } else if (agg.category === 'graduate_reasoning' && agg.meanScore < 60) {
      degradationFlags.push(
        pickText(
          locale,
          `SuperGPQA-Hard 研究生跨学科推理得分偏低 (${agg.meanScore}/100)${rateNote}（疑似小模型或严重降智）`,
          `SuperGPQA-Hard graduate reasoning score unusually low (${agg.meanScore}/100)${rateNoteEn} (possible weak model substitution)`,
        ),
      );
    }
  }

  // Flag severe parametric knowledge collapse (strong signal of lightweight/mini model substitution)
  const sqaPillar = pillarScores?.find((p) => p.pillar === 'parametric_knowledge');
  if (sqaPillar && sqaPillar.score < 35) {
    degradationFlags.push(
      pickText(
        locale,
        `SimpleQA Verified 纯参数事实容量过低 (${sqaPillar.score}/100)，显著低于中高端模型基线（典型旗舰 60–80、中杯 55–68、轻量小模型 25–48），高度警惕被替换为小参数模型！`,
        `SimpleQA Verified parametric factuality is critically low (${sqaPillar.score}/100), well below mid/frontier baselines (typical frontier 60–80, mid-tier 55–68, lightweight 25–48)—strong indicator of lightweight model substitution!`,
      ),
    );
  }

  const status =
    overallScore >= 55 && !intermittentDegradationDetected && degradationProbabilityPct <= 20
      ? 'pass'
      : overallScore >= 40 && degradationProbabilityPct <= 50
        ? 'warn'
        : 'fail';

  return {
    status,
    protocolUsed,
    presetUsed,
    suiteName,
    capabilityTier,
    benchmarkComparison,
    pillarScores,
    overallScore,
    passedCount,
    totalCount,
    sessionCount,
    degradedSessionCount,
    degradationProbabilityPct,
    sessionDegradationCi95,
    taskDegradationRatePct,
    taskDegradationCi95,
    minSessionScore,
    maxSessionScore,
    sessionScoreStddev,
    intermittentDegradationDetected,
    observedModelsAcrossSessions,
    sessions,
    taskAggregates,
    degradationFlags,
    tasks: allTasks,
  };
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal | undefined,
  worker: (item: T, index: number) => Promise<R>,
): Promise<(R | undefined)[]> {
  const results = new Array<R | undefined>(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  const runLoop = async () => {
    while (cursor < items.length) {
      if (signal?.aborted) break;
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runLoop()));
  return results;
}

export async function runAntiDegradationSuite(opts: RunAntiDegradationOptions): Promise<{
  summary: AntiDegradationSummary;
  usages: { success: boolean; usage?: NormalizedUsage }[];
}> {
  const locale: ReportLocale = opts.locale ?? 'zh';
  const preset: AuditPreset = opts.preset ?? (opts.quick ? 'quick' : 'standard');
  const isHarness = Boolean(opts.harness);
  const endpoints = !isHarness && opts.baseUrl ? resolveEndpoints(opts.baseUrl) : undefined;
  const url = endpoints ? endpointForFormat(endpoints, opts.format, opts.model, false) : '';
  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (!isHarness && opts.apiKey) {
    if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
    else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
    else authHeaders.Authorization = `Bearer ${opts.apiKey}`;
  }

  const totalSessions = Math.max(1, Math.min(10, Math.round(opts.rounds ?? defaultRoundsForPreset(preset))));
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
    const specs = buildTaskSpecsForSession(locale, sIdx, sessionId, preset);
    const sessionObservedModels = new Set<string>();

    const rawResults = await runWithConcurrency(specs, concurrency, opts.signal, async (spec) => {
      const taskTimeoutMs = Math.max(opts.timeoutMs ?? 120_000, spec.recommendedTimeoutMs ?? 120_000);
      let res = opts.harness
        ? await executeHarnessPrompt({
            harness: opts.harness,
            binaryPath: opts.harnessBinaryPath,
            model: opts.model,
            prompt: spec.prompt,
            effort: spec.enableReasoning ? 'medium' : undefined,
            timeoutMs: taskTimeoutMs,
            signal: opts.signal,
          })
        : await (() => {
            const { headers, body } = buildTextRequest(opts.format, opts.model, spec.prompt, spec.maxTokens, spec.enableReasoning);
            return executeInstrumentedRequest({
              method: 'POST',
              url,
              format: opts.format,
              headers: { ...authHeaders, ...headers },
              body,
              apiKeyToRedact: opts.apiKey,
              timeoutMs: taskTimeoutMs,
              signal: opts.signal,
            });
          })();

      // If reasoning param caused HTTP 400 on a non-reasoning model, cleanly retry without reasoning param
      if (!isHarness && !res.ok && res.httpStatus === 400 && spec.enableReasoning) {
        const { headers, body } = buildTextRequest(opts.format, opts.model, spec.prompt, spec.maxTokens, false);
        res = await executeInstrumentedRequest({
          method: 'POST',
          url,
          format: opts.format,
          headers: { ...authHeaders, ...headers },
          body,
          apiKeyToRedact: opts.apiKey,
          timeoutMs: taskTimeoutMs,
          signal: opts.signal,
        });
      }

      usages.push({ success: res.ok, usage: res.usage });
      if (res.provenance.reportedModel) sessionObservedModels.add(res.provenance.reportedModel);

      let taskResult: AntiDegradationTaskResult;
      if (!res.ok) {
        taskResult = {
          id: spec.id,
          name: spec.name,
          category: spec.category,
          pillar: spec.pillar,
          pillarLabel: spec.pillarLabel,
          sourceBenchmark: spec.sourceBenchmark,
          weight: spec.weight,
          isGuardTask: spec.isGuardTask,
          questionCount: spec.questionCount,
          sessionIndex: sIdx,
          sessionId,
          variantId: spec.variantId,
          passed: false,
          score: 0,
          latencyMs: res.timing.totalMs,
          ttftMs: res.timing.ttftMs,
          reasoningObserved: false,
          reportedModel: res.provenance.reportedModel,
          usage: res.usage,
          assertions: [
            { name: 'http_ok', passed: false, severity: 'assertion', expected: '200', actual: String(res.httpStatus), message: res.error },
          ],
          error: res.error,
        };
      } else {
        const graded = spec.evaluate(res.text);
        const truncatedEmpty = !res.text.trim() && (res.finishReason === 'max_tokens' || res.finishReason === 'length');
        const passed = graded.passed ?? graded.score >= 80;
        taskResult = {
          id: spec.id,
          name: spec.name,
          category: spec.category,
          pillar: spec.pillar,
          pillarLabel: spec.pillarLabel,
          sourceBenchmark: spec.sourceBenchmark,
          weight: spec.weight,
          isGuardTask: spec.isGuardTask,
          questionCount: spec.questionCount,
          sessionIndex: sIdx,
          sessionId,
          variantId: spec.variantId,
          passed,
          score: graded.score,
          latencyMs: res.timing.totalMs,
          ttftMs: res.timing.ttftMs,
          reasoningObserved: Boolean(res.reasoningText.length > 0 || res.usage.reasoningTokens > 0),
          reportedModel: res.provenance.reportedModel,
          usage: res.usage,
          assertions: graded.assertions,
          diagnostic: truncatedEmpty
            ? pickText(
                locale,
                `输出被 max_tokens(${spec.maxTokens}) 截断，思考消耗 ${res.usage.reasoningTokens} tok 后无剩余正文预算。`,
                `Output truncated at max_tokens(${spec.maxTokens}) after consuming ${res.usage.reasoningTokens} reasoning tokens.`,
              )
            : graded.diagnostic,
          responseExcerpt: res.text.slice(0, 500),
        };
      }

      opts.onTaskComplete?.(taskResult, { sessionIndex: sIdx, totalSessions });
      return taskResult;
    });

    const sessionTasks = rawResults.filter((r): r is AntiDegradationTaskResult => Boolean(r));
    if (sessionTasks.length > 0) {
      const sScore = computeWeightedScore(sessionTasks);
      const sPassed = sessionTasks.filter((t) => t.passed).length;
      const guardTasks = sessionTasks.filter((t) => t.isGuardTask);
      const guardMean =
        guardTasks.length > 0
          ? Math.round(guardTasks.reduce((acc, t) => acc + t.score, 0) / guardTasks.length)
          : sScore;
      const degraded = sScore < 42 || (guardTasks.length > 0 && guardMean < 65);
      const degradationReasons: string[] = [];
      if (sScore < 42) degradationReasons.push(`weighted_score=${sScore}/100 (<42)`);
      if (guardTasks.length > 0 && guardMean < 65) {
        const missedGuards = guardTasks.filter((t) => t.score < 70).map((t) => `${t.id}:${t.score}`);
        degradationReasons.push(`guard_mean=${guardMean}/100 (<65)${missedGuards.length ? ` [${missedGuards.join(', ')}]` : ''}`);
      }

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

  return {
    summary: summarizeAntiDegradationSessions({
      locale,
      protocolUsed: opts.format,
      presetUsed: preset,
      suiteName: suiteNameForPreset(preset, locale),
      sessions,
    }),
    usages,
  };
}
