import { describe, expect, it } from 'vitest';
import { formatCapabilityOverview } from '../src/core/capability-comparison.js';
import { formatInteractiveHtmlReport } from '../src/core/html-reporter.js';
import type { AuditReport } from '../src/core/types.js';

const report = (...runs: unknown[]) => ({
  id: 'overview', preset: 'quick', baseUrl: 'https://example.invalid/v1',
  models: runs.map((antiDegradation, i) => ({
    model: 'model-' + i, overallScore: 92, protocolSummary: { overallCompatibilityScore: 89 },
    authenticity: { antiDegradation },
  })),
}) as AuditReport;

describe('task scores in the audit overview', () => {
  it('uses the weighted score and separate graded and passed counts, including in print', () => {
    const r = report({ overallScore: 82, sessions: [78, 82, 85].map(score => ({ score })),
      validCount: 18, passedCount: 16, plannedCount: 18, execution: { harness: 'mini-swe-agent' } });
    const summary = formatCapabilityOverview(r, 'zh');
    for (const value of ['做题得分', '82 <small>/ 100', '78 · 82 · 85', '16 / 18', '18 / 18', 'mini-swe-agent']) {
      expect(summary).toContain(value);
    }
    expect(summary).not.toMatch(/92|89/);
    for (const printMode of [true, false]) {
      const html = formatInteractiveHtmlReport(r, { locale: 'zh', printMode });
      expect(html).toContain(summary);
      expect(html).toContain('Capability score');
    }
  });

  it('retains real zeros, excludes missing scores and counts all models', () => {
    const r = report({ overallScore: 0 }, { overallScore: 81 }, { overallScore: null }, undefined);
    const summary = formatCapabilityOverview(r, 'zh');
    expect(summary).toContain('40.5 <small>/ 100');
    expect(summary).toContain('2 / 4');
    expect(summary).toContain('0 – 81');
    expect(formatCapabilityOverview(report(undefined), 'zh')).toBe('');
    expect(formatCapabilityOverview(report({ overallScore: null, validCount: 0, plannedCount: 18 }), 'zh'))
      .toContain('未评分');
    expect(formatCapabilityOverview(report({ overallScore: null }, undefined), 'en')).toContain('Not scored');
  });

  it('reports hits from graded instant items without a comparable score across different sets', () => {
    const r = report({ overallScore: null, plannedCount: 3, validCount: 2, passedCount: 1 });
    r.preset = 'instant';
    const summary = formatCapabilityOverview(r, 'zh');
    expect(summary).toContain('区分题答对数');
    expect(summary).toContain('1 / 2');
    expect(summary).toContain('2 / 3');
    expect(summary).not.toContain('/ 100');
    r.models.push(report({ selection: { reason: '无基线' }, validCount: 0 }).models[0]);
    expect(formatCapabilityOverview(r, 'en')).toContain('Models with graded items');
    expect(formatCapabilityOverview(r, 'zh')).not.toContain('平均');
  });

  it('explains skipped items as text without manufacturing a grade', () => {
    const r = report({ selection: { reason: '</aside><img src=x>' }, validCount: 0, plannedCount: 0 });
    r.preset = 'instant';
    const html = formatCapabilityOverview(r, 'zh');
    expect(html).toContain('未选题');
    expect(html).toContain('&lt;/aside&gt;&lt;img');
    expect(html).not.toMatch(/<img|0 \/ 0/);
  });
});
