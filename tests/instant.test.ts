import { afterEach, describe, expect, it, vi } from 'vitest';
import baseline from '../data/instant_baseline.json';
import gemini from '../data/gemini_standard_baseline.json';
import { runFullAudit } from '../src/core/auditor.js';
import { formatCapabilityComparison } from '../src/core/capability-comparison.js';
import { defaultRoundsForPreset, evaluationRounds } from '../src/core/evaluation-policy.js';
import { loadDubiasBankMeta } from '../src/core/fingerprint/dubias-core.js';
import { matchExpectedBankModel } from '../src/core/fingerprint/expected-model.js';
import * as runner from '../src/core/harness/runner.js';
import { executeInstrumentedRequest } from '../src/core/http-client.js';
import {
  buildTaskSpecsForSession, computeBenchmarkComparison, normalizeAuditPreset, runAntiDegradationSuite,
  selectInstantQuestions, taskCountForPreset,
} from '../src/core/intelligence/anti-degradation.js';
import { inferModelFamily } from '../src/core/model-discovery.js';
import { formatHtmlReport, formatTerminalReport } from '../src/core/reporters.js';
import type { AuditReport } from '../src/core/types.js';

const alias = 'external-gpt-6.3-astra';
const target = { baseUrl: 'https://gateway.invalid/team/v1', apiKey: 'sk-test-secret' };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('instant screening', () => {
  it('preserves fast and pins instant to one round', () => {
    expect(normalizeAuditPreset('instant')).toBe('instant');
    expect(normalizeAuditPreset('fast')).toBe('quick');
    expect(defaultRoundsForPreset('instant')).toBe(1);
    expect(evaluationRounds('instant', 8)).toBe(1);
  });

  it('matches aliases but does not borrow evidence from other versions or sizes', () => {
    expect(inferModelFamily(alias)).toBe('gpt');
    expect(inferModelFamily('tenant/external-gemini-4-carbon')).toBe('gemini');
    expect(inferModelFamily('tenant/route-claude-opus-5-6')).toBe('claude');
    expect(matchExpectedBankModel(alias, loadDubiasBankMeta().models)).toBe('gpt-6.3-astra');
    const selection = selectInstantQuestions(alias);
    expect(selection.baselineModel).toBe('gpt-6.3-astra');
    expect(selection.questions.map(q => q.id)).toEqual(['sqa_23', 'ind.arc2_faa9f03d']);
    expect(selectInstantQuestions('tenant/API_GPT6_3_ASTRA-20260101:high')).toEqual(selection);
    for (const name of ['gpt-6.30-astra', 'gpt-6.3-astra-mini', 'gpt-6.3-astra-6.2', 'notgpt-6.3-astra', 'gpt-6.3-astra-claude', 'unknown', 'claude-opus-5.5']) {
      expect(selectInstantQuestions(name).questions).toHaveLength(0);
      expect(buildTaskSpecsForSession('zh', 1, '', 'instant', name)).toHaveLength(0);
    }
  });

  it('can reproduce the measured Gemini group scores from the per-item snapshot', () => {
    const specs = buildTaskSpecsForSession('en', 1, '', 'standard');
    for (const g of gemini.models) {
      const index = baseline.columns.indexOf(g.model.replace(/-medium$/, ''));
      for (const spec of specs.filter(s => s.questionIds || s.id.startsWith('ind.arc2'))) {
        const ids = spec.questionIds?.map(id => id.includes('bbeh') ? spec.id + '.' + id : id.replace(/^Q\d+_/, '')) ?? [spec.id];
        const counts = ids.map(id => (baseline.items as Record<string, number[][]>)[id][index]);
        expect(counts.every(([,valid]) => valid === gemini.rounds)).toBe(true);
        const actual = counts.reduce((s,[hits]) => s + hits, 0) * 100 / ids.length;
        expect(actual).toBe((g.scores as Record<string,number[]>)[spec.id].reduce((a,b) => a+b));
      }
    }
  });

  it.each(baseline.columns)('selects only discriminating, individually graded items for %s', model => {
    const plan = selectInstantQuestions(model);
    const specs = buildTaskSpecsForSession('zh', 1, '', 'instant', model);
    const expected = model.includes('fable') ? 0 : model.includes('neon') || model.includes('hydrogen') ? 1 :
      model.includes('sol') ? 3 : 2;
    expect(specs).toHaveLength(expected);
    expect(specs.length).toBe(taskCountForPreset('instant',model));
    expect(new Set(specs.map(t => t.id)).size).toBe(specs.length);
    for (const q of plan.questions) {
      const t = specs.find(s => s.id === q.id)!;
      expect(t.questionCount).toBe(1);
      expect(t.prompt).not.toMatch(/Answer ALL|Solve ALL|Q1\.\.Q/);
      expect(t.evaluate(JSON.stringify(t.groundTruth)).score).toBe(100);
      expect(t.evaluate('{}').score).toBe(0);
      expect(q.target.valid).toBeGreaterThanOrEqual(3);
      const ratio = q.target.correct / q.target.valid;
      expect(ratio).toBeGreaterThanOrEqual(0.75);
      expect(q.controls.length).toBeGreaterThan(0);
      for (const c of q.controls) {
        expect(c.valid).toBeGreaterThanOrEqual(3);
        expect(c.correct / c.valid).toBeLessThanOrEqual(0.5);
        expect(ratio - c.correct / c.valid).toBeGreaterThanOrEqual(0.4);
      }
    }
  });

  it('never sends extra generation probes or a diagnosis, and keeps the original model ID', async () => {
    const numbers = Array.from({length: 360}, (_,i) => 1 + (i*i + 37*i) % 355).join(', ');
    const requests: { url: string; body: any }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ url, body });
      if (String(url).endsWith('/responses')) return Response.json({
        model: 'gpt-6.3-astra', status: 'completed', output: [{type:'message',content:[{type:'output_text',text:numbers}]}],
      });
      return Response.json({ choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] });
    });
    vi.spyOn(runner, 'resolveHarnessBinary').mockReturnValue(process.execPath);
    const cli = vi.spyOn(runner, 'executeHarnessPrompt').mockImplementation(async opts => {
      expect(opts).toMatchObject({ model: alias, effort: 'medium', harness: 'codex' });
      return executeInstrumentedRequest({ format:'openai', url:'https://mock.invalid/answer', method:'POST',
        headers:{}, body:{prompt:opts.prompt} });
    });
    const events: string[] = [];
    const report = await runFullAudit({ ...target, baseUrl: target.baseUrl + '/?key=private#frag', models:[alias, alias],
      preset:'instant', antiDegradationRounds:5, fingerprintRounds:4, questionMode:'variant', diagnosisMode:'self',
      modules: { discovery:true, protocol:true, tokenizer:true, promptInjection:true, stability:true, performance:true, boundary:true },
    }, { onProgress:e => events.push(e.message) });
    const m = report.models[0];
    expect(requests.filter(r => r.url === target.baseUrl + '/responses' && r.body.model === alias)).toHaveLength(3);
    expect(cli).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(5);
    expect(m.authenticity?.antiDegradation).toMatchObject({plannedCount:2,validCount:2,overallScore:0,plannedRounds:1,
      sessionCount:1, questionMode:'repeat',degradationProbabilityPct:null,execution:{harness:'codex'}});
    expect(m.authenticity?.antiDegradation?.capabilityTier).toBeUndefined();
    expect(m.authenticity?.antiDegradation?.taskDegradationRatePct).toBeNull();
    expect(m.authenticity?.antiDegradation?.benchmarkComparison).toBeUndefined();
    expect(m.authenticity?.fingerprintSummary?.rounds[0].acceptedCount).toBe(3);
    expect(m.authenticity?.tokenizer ?? m.authenticity?.promptInjection ?? m.performance ?? m.stability ?? m.boundary ??
      report.diagnosis ?? report.discovery).toBeUndefined();
    expect(report.auxiliaryProbes).toEqual([]);
    expect(m.protocolSummary.totalProbes).toBe(0);
    const html = formatHtmlReport(report,{locale:'zh'});
    expect(html).toContain('极速评测 · 逐题对比');
    for (const value of [html,formatTerminalReport(report),events.join('\n')]) {
      expect(value).toContain('Base URL');
      expect(value).toContain(target.baseUrl);
      expect(value).not.toContain('key=private');
      expect(value).not.toContain(target.apiKey);
    }
  });

  it('reports a skipped suite without charging or scoring when no item qualifies', async () => {
    const cli = vi.spyOn(runner, 'executeHarnessPrompt');
    const { summary, usages } = await runAntiDegradationSuite({ ...target, preset:'instant', format:'openai', model:'mystery' });
    expect(summary).toMatchObject({status:'skipped', plannedCount:0, validCount:0, overallScore:null});
    expect(summary.selection?.reason).toBeTruthy();
    expect(usages).toEqual([]);
    expect(cli).not.toHaveBeenCalled();
  });

  it('shows same-suite references, missing scores, true zeros and escaped aliases without scripts', () => {
    const report = { preset: 'standard', models: [
      {model: '<img src=x>',authenticity:{antiDegradation:{overallScore:0,benchmarkComparison:computeBenchmarkComparison(0)}}},
      {model: 'missing',authenticity:{antiDegradation:{overallScore:null}}},
    ] } as AuditReport;
    const table = formatCapabilityComparison(report, 'zh');
    expect(table).toContain('能力评测对比表');
    expect(table).toContain('gemini-4-neon');
    expect(table).toContain('75.6');
    expect(table).toContain('&lt;img src=x&gt;</td><td>0</td>');
    expect(table).toContain('missing</td><td>—</td>');
    expect(table).not.toMatch(/<script|<img/);
    expect(formatCapabilityComparison(report,'en')).toContain('Capability comparison');
  });

  it('keeps supplementary retest scores separate from the ranking when re-rendering older audits', () => {
    const report = { preset: 'standard', models: [
      { model: alias, authenticity: { antiDegradation: { overallScore: null } } },
    ], supplements: [{
      model: alias, kind: 'retest', before: 40, after: 45, score: 70, rounds: [null, 71, null, null],
      used: 234111, cost: 0.773, tasks: [{ round: 1, name: '<example>', first: 'timeout', end: 'completed', seconds: 171.5, score: 50 }],
    }] } as AuditReport;
    const table = formatCapabilityComparison(report, 'zh');
    expect(table.match(/class="measured"/g)).toHaveLength(1);
    expect(table).toContain(alias + '</td><td>—</td>');
    expect(table).toContain('补测记录');
    expect(table).toContain('— / 71 / — / —');
    expect(table).toContain('&lt;example&gt;');
  });
});
