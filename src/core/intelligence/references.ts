import type { AntiDegradationReferenceAnchor, AuditPreset } from '../types.js';

/**
 * GPT and Claude references come from 619 historical tool-disabled runs.
 * Gemini references use the four local agy rounds in data/gemini_standard_baseline.json.
 */
export const EMPIRICAL_REFERENCE_ANCHORS: Record<Exclude<AuditPreset, 'instant'>, readonly AntiDegradationReferenceAnchor[]> = {
  // Golden-12 (standard, exact measured scores)
  standard: [
    { model: 'gemini-4-neon', family: 'gemini', tier: 'frontier', score: 82.1, note: 'agy 1.6.4 · medium', dimensions: [75.6, 100, 53.1, 100, 100] },
    { model: 'gpt-6.3-astra (high)', family: 'gpt', tier: 'frontier', score: 80.5, note: 'High reasoning', dimensions: [76.3, 86.7, 31.3, 83.3, 100] },
    { model: 'gemini-4-carbon', family: 'gemini', tier: 'frontier', score: 79.2, note: 'agy 1.6.4 · medium', dimensions: [65.6, 100, 75, 75, 100] },
    { model: 'gpt-6.3-astra', family: 'gpt', tier: 'frontier', score: 76.5, note: 'Medium reasoning', dimensions: [76.3, 86.7, 31.3, 74.3, 100] },
    { model: 'claude-opus-5.5', family: 'claude', tier: 'frontier', score: 72.4, dimensions: [62.5, 80, 37.5, 50, 83.3] },
    { model: 'gemini-4-hydrogen', family: 'gemini', tier: 'strong', score: 68.3, note: 'agy 1.6.4 · medium', dimensions: [60.6, 100, 53.1, 43.3, 100] },
    { model: 'gpt-6.2-sol', family: 'gpt', tier: 'strong', score: 68.0, dimensions: [66.3, 83.3, 31.3, 50, 100] },
    { model: 'claude-sonnet-5.5', family: 'claude', tier: 'strong', score: 57.9, dimensions: [56.3, 83.3, 31.3, 33.3, 66.7] },
    { model: 'claude-fable-5.2', family: 'claude', tier: 'lightweight', score: 49.5, note: 'Code-focused gen', dimensions: [53.8, 80, 18.8, 33.3, 75] },
    { model: 'claude-haiku-5.5', family: 'claude', tier: 'lightweight', score: 39.4, dimensions: [47.5, 83.3, 12.5, 33.3, 50] },
    { model: 'gpt-6-luna', family: 'gpt', tier: 'degraded_or_weak', score: 31.6, dimensions: [26.3, 36.7, 25, 0, 0] },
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
