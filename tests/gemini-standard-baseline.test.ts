import { describe, expect, it } from 'vitest';
import baseline from '../data/gemini_standard_baseline.json';
import {
  buildTaskSpecsForSession,
  classifyCapabilityTier,
  computeBenchmarkComparison,
  EMPIRICAL_REFERENCE_ANCHORS,
} from '../src/core/intelligence/anti-degradation.js';

describe('Gemini Golden-12 references', () => {
  const specs = buildTaskSpecsForSession('zh', 1, '', 'standard');
  const references = EMPIRICAL_REFERENCE_ANCHORS.standard.filter(a => a.family === 'gemini');

  it('only includes Gemini in the measured preset', () => {
    expect(baseline).toMatchObject({ preset: 'standard', harness: 'agy', effort: 'medium', rounds: 4, questionMode: 'repeat' });
    expect(baseline.groups).toHaveLength(12);
    expect(baseline.groups).toEqual(specs.map(({ id, weight, variantId }) => ({ id, weight, variantId })));
    expect(baseline.groups.reduce((sum, group) => sum + group.weight, 0)).toBe(100);
    const models = ['gemini-4-carbon-medium', 'gemini-4-hydrogen-medium', 'gemini-4-neon-medium'];
    expect(baseline.models.map(m => m.model).sort()).toEqual(models);
    expect(references.map(r => r.model + '-medium').sort()).toEqual(models);
    for (const preset of ['quick', 'deep'] as const) {
      expect(EMPIRICAL_REFERENCE_ANCHORS[preset].some(a => a.family === 'gemini')).toBe(false);
    }
  });

  it.each(baseline.models)('reproduces $model from all 48 graded groups', entry => {
    const scores: Record<string, number[]> = entry.scores;
    expect(Object.keys(scores).sort()).toEqual(specs.map(t => t.id).sort());
    expect(entry.recoveredGroups).toHaveLength(baseline.rounds);
    for (const retried of entry.recoveredGroups) {
      expect(new Set(retried).size).toBe(retried.length);
      expect(Object.keys(scores)).toEqual(expect.arrayContaining(retried));
    }
    const totals: number[] = Array(baseline.rounds).fill(0);
    for (const spec of specs) {
      const group = scores[spec.id];
      expect(group).toHaveLength(baseline.rounds);
      group.forEach((score, i) => {
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
        totals[i] += score * spec.weight;
      });
    }
    const rounds = totals.map(total => total / 100);
    expect(rounds.map(Math.round)).toEqual(entry.roundScores);
    const mean = rounds.reduce((sum, score) => sum + score, 0) / rounds.length;
    const weighted = Math.round(mean * 10) / 10;
    expect(weighted).toBe(entry.weightedScore);
    const match = computeBenchmarkComparison(weighted, 'standard').closestAnchors;
    expect(match).toContainEqual(expect.objectContaining({
      model: entry.model.replace(/-medium$/, ''), family: 'gemini', score: weighted, tier: classifyCapabilityTier(weighted),
    }));
  });
});
