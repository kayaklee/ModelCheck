import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codexQualityView } from '../src/core/codex-quality-view.js';
import { calibrationFor, evaluateCalibration, gridQuestion, summarizeQuality } from '../src/core/intelligence/codex-calibration.js';
import type { CodexQualityReport, CodexQualitySample } from '../src/core/types.js';

const fixture = JSON.parse(readFileSync(new URL('../data/codex_quality_openai_reference.json', import.meta.url), 'utf8')) as {
  models: Record<string, CodexQualitySample[]>;
};
const sol = 'gpt-6.2-sol';

function sample(overrides: Partial<CodexQualitySample> = {}, model = sol) {
  const s: CodexQualitySample = {
    round: 1, question: 'P2_grid_dp-1', expectedAnswer: '105', actualAnswer: '105',
    reportedModel: model, outcome: 'completed', httpStatus: 200, latencyMs: 4000,
    reasoningTokens: 94, outputTokens: 106, summaryChars: 0, encryptedContentBytes: 3364,
    ruleVerdict: 'unknown', evidence: [], ...overrides,
  };
  evaluateCalibration(s, model, calibrationFor(model).limits);
  return s;
}

describe('OpenAI grid references and the per-round rule boundary', () => {
  it.each([
    ['gpt-6.2-astra', 78, 96, 9.82, 40, 7, 0],
    ['gpt-6.2-sol', 74, 105, 9.99, 37, 6, 3],
    ['gpt-6.3-astra', 36, 63, 11.77, 40, 1, 0],
  ] as const)('replays all four grids for %s and preserves raw scores', (model, p50, p95, tpot, n, summaries, ratios) => {
    const ref = calibrationFor('proxy/' + model + '-2026-12-30').openaiReference!;
    expect(ref.model).toBe(model);
    expect(ref.sampleCount).toBe(40);
    expect(ref.overall.reasoningTokens).toEqual({ count: 40, p50, p95 });
    expect(ref.overall.tpotMs).toMatchObject({ count: n, p50: tpot });
    expect(Object.keys(ref.byQuestion)).toHaveLength(4);
    const rows = fixture.models[model];
    expect(rows).toHaveLength(40);
    const results = rows.map((s, i) => {
      const grid = gridQuestion(i % 4);
      expect(s.question).toBe(grid.id);
      expect(s.actualAnswer).toBe(grid.answer);
      expect(ref.byQuestion[grid.id].reasoningTokens.count).toBe(10);
      const result = sample({ ...s, round: i + 1, expectedAnswer: grid.answer }, model);
      expect(result.score).toBe(result.evidence.length ? 65 : 100);
      return result;
    });
    const summary = summarizeQuality(results, 40, model);
    expect(summary.verdict).toBe('normal');
    expect(summary.ruleCounts).toEqual({ normal: 40 - summaries - ratios, suspect: summaries + ratios, degraded: 0, unknown: 0 });
    expect(summary.observationRounds).toHaveLength(summaries + ratios);
    expect(results.filter(s => s.evidence.includes('summaryChars'))).toHaveLength(summaries);
    expect(results.filter(s => s.evidence.includes('reasoningRatio'))).toHaveLength(ratios);
  });

  it('compares only the same SKU and grid, omits unavailable TPOT and keeps snapshots compact', () => {
    expect(calibrationFor(sol + '-mini').openaiReference).toBeUndefined();
    expect(calibrationFor('constructor').openaiReference).toBeUndefined();
    const ref = calibrationFor(sol).openaiReference!;
    expect(ref.byQuestion['P2_grid_dp-1'].tpotMs.count).toBe(7);
    expect(ref.byQuestion['P2_grid_dp-2'].tpotMs.count).toBe(10);
    expect(ref.byQuestion['P2_grid_dp-1'].reasoningTokens.p50).toBe(87);
    expect(ref).not.toHaveProperty('models');
    expect(ref).not.toHaveProperty('samples');
  });

  it('replays the two different single warnings from build 5 without erasing the original evidence', () => {
    const samples = [
      sample({ question:'P2_grid_dp-3', expectedAnswer:'88', actualAnswer:'88', reasoningTokens:116, outputTokens:281, encryptedContentBytes:3684 }),
      sample({ round:2, question:'P2_grid_dp-2', reasoningTokens:106, outputTokens:118, encryptedContentBytes:3492 }),
      sample({ round:3, question:'P2_grid_dp-2', reasoningTokens:71, outputTokens:253, summaryChars:223, encryptedContentBytes:3084 }),
    ];
    const q: CodexQualityReport = { ...calibrationFor(sol), protocol:'responses', effort:'high', samples,
      plannedRounds:3, ...summarizeQuality(samples, 3, sol) };
    expect(q.verdict).toBe('normal');
    expect(q.observationRounds).toEqual([2, 3]);
    expect(samples.map(s=>s.score)).toEqual([100, 65, 65]);
    expect(samples.map(s=>s.evidence)).toEqual([[], ['reasoningRatio'], ['summaryChars']]);
    const view = codexQualityView(q);
    expect(view.label).toBe('正常（观察 2 轮）');
    expect(view.ruleSummary).toContain('疑似 2');
    expect(view.tables.every(t=>t.rows.every(r=>r.length===t.columns.length))).toBe(true);
    const gridRows = view.tables.find(t=>t.columns[0].startsWith('OpenAI 直连'))!.rows;
    expect(gridRows[0][1]).toBe('—');
    expect(gridRows[1][1]).toBe('71 (2)');
    expect(gridRows[2][1]).toBe('116 (1)');
    expect(codexQualityView({ ...q, verdict:'suspect', observationRounds:undefined }).label).toBe('疑似降智');
  });

  it('requires both core measurements and a verified target, never waiving hard or combined evidence', () => {
    for (const args of [
      { encryptedContentBytes:undefined }, { encryptedContentBytes:0 }, { reasoningTokens:0, summaryChars:90 },
      { reasoningTokens:undefined, summaryChars:90 }, { reportedModel:undefined }, { httpStatus:403 },
      { reasoningTokens:195, outputTokens:350 }, { encryptedContentBytes:4501, outputTokens:280 },
      { summaryChars:230 }, { actualAnswer:'0' }, { reportedModel:'gpt-6-astra' },
      { reasoningTokens:326, outputTokens:421, encryptedContentBytes:5930, summaryChars:118 },
    ]) {
      const result = summarizeQuality([sample(args)], 1, sol);
      expect(result.observationRounds).toEqual([]);
      expect(result.verdict).not.toBe('normal');
    }
    expect(summarizeQuality([sample()],1).verdict).toBe('suspect');
    expect(summarizeQuality([sample()],1,'other').verdict).toBe('suspect');
    expect(summarizeQuality([sample()],1,'provider/'+sol+'-latest').verdict).toBe('normal');
    expect(summarizeQuality([sample()],2,sol).verdict).toBe('unknown');
    const hard = sample({ round:2, actualAnswer:'0' });
    expect(summarizeQuality([sample(),hard],2,sol).verdict).toBe('suspect');
    expect(summarizeQuality([sample(),hard,{...hard,round:3}],3,sol).verdict).toBe('degraded');
  });
});
