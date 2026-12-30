import type { AuditPreset } from './types.js';

export function defaultRoundsForPreset(preset: AuditPreset): number {
  if (preset === 'instant') return 1;
  return preset === 'quick' ? 3 : preset === 'deep' ? 5 : 4;
}

export function evaluationRounds(preset: AuditPreset, override?: number): number {
  if (preset === 'instant') return 1;
  return override !== undefined && Number.isFinite(override)
    ? Math.max(1, Math.min(10, Math.round(override)))
    : defaultRoundsForPreset(preset);
}

// A short JSON answer can hide work on ten facts or several hard semantic questions.
// Allow time for the whole batch without increasing token limits or the cost of short probes.
const batchTimeouts = { recommendedTimeoutMs: 480_000, idleTimeoutMs: 240_000 };

export const budgets = {
  basic: { maxTokens: 4096, recommendedTimeoutMs: 90_000, idleTimeoutMs: 60_000 },
  short: { maxTokens: 16384, recommendedTimeoutMs: 180_000, idleTimeoutMs: 120_000 },
  reasoning: { maxTokens: 32768, recommendedTimeoutMs: 300_000, idleTimeoutMs: 180_000 },
  simpleQA: { maxTokens: 16384, ...batchTimeouts },
  bbeh: { maxTokens: 32768, ...batchTimeouts },
  complex: { maxTokens: 32768, recommendedTimeoutMs: 600_000, idleTimeoutMs: 300_000 },
  spatial: { maxTokens: 32768, recommendedTimeoutMs: 900_000, idleTimeoutMs: 300_000 },
} as const;
