import { afterEach, describe, expect, it, vi } from 'vitest';
import { Script } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runFullAudit } from '../src/core/auditor.js';
import { codexQualityView } from '../src/core/codex-quality-view.js';
import { calibrationFor, finalAnswer, gridQuestion, grids } from '../src/core/intelligence/codex-calibration.js';
import { qualityMatch, runCodexQuality } from '../src/core/intelligence/codex-quality.js';
import * as authenticity from '../src/core/fingerprint/authenticity.js';
import { formatHtmlReport, formatMarkdownReport, formatTerminalReport } from '../src/core/reporters.js';
import type { AuditConfig, AuthenticityReport } from '../src/core/types.js';
import { CodexQualityPanel } from '../web/src/components/CodexQualityPanel.js';

const model = 'gpt-6-astra';
const config: AuditConfig = {
  baseUrl: 'https://mock.invalid/gateway/v1', apiKey: 'not-a-real-key', models: [model],
  diagnosisMode: 'none', codexQualityRounds: 1, questionMode: 'repeat',
  modules: { discovery: false, protocol: false, promptInjection: false, fingerprint: false, tokenizer: false,
    antiDegradation: false, performance: false, stability: false, boundary: false, codexQuality: true },
};
const outputText = 'The counts are seven and fifteen. The product gives the result.\nFINAL_ANSWER: 105';
const usage = (reasoning: number | undefined, output: number) => ({
  input_tokens: 133, output_tokens: output, output_tokens_details: { reasoning_tokens: reasoning },
});
function reply(overrides: Record<string, unknown> = {}) {
  return { model: model + '-2026-11-01', status: 'completed', usage: usage(103, 287),
    output: [{ type: 'reasoning', summary: [{ text: '🚲'.repeat(25) }], encrypted_content: 'z'.repeat(3680) }],
    output_text: outputText, ...overrides };
}
const frame = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n';
function stream(response = reply(), before: object[] = []) {
  return new Response([...before, { type: 'response.completed', response }].map(frame).join(''),
    { headers: { 'content-type': 'text/event-stream' } });
}
function fake(responses: Response[]) {
  const fetcher = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('Extra request');
    return next;
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
async function probe(response: Response, id = model) {
  fake([response]);
  const { report } = await runCodexQuality(config, id, new AbortController().signal, () => {});
  return report.samples[0];
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sub-club P2_grid_dp calibration', () => {
  it('independently enumerates each checkpoint and obstacle set', () => {
    for (const grid of grids) {
      function walk(x: number, y: number, visited: boolean): number {
        if (x > 6 || y > 6 || grid.blocked.some(([a, b]) => a === x && b === y)) return 0;
        if (x === 6 && y === 6) return Number(visited);
        const ok = visited || (grid.checkpoint[0] === x && grid.checkpoint[1] === y);
        return walk(x + 1, y, ok) + walk(x, y + 1, ok);
      }
      expect(String(walk(0, 0, false))).toBe(grid.answer);
    }
    expect(finalAnswer('FINAL_ANSWER: 107\nFINAL_ANSWER：**105**.')).toBe('105');
    expect(finalAnswer('So \\boxed{105}.')).toBe('105');
    expect(finalAnswer('Thus 105')).toBe('105');
    expect(finalAnswer('FINAL_ANSWER: unsafe\n105')).toBeUndefined();
  });

  it('selects the right historical ranges without borrowing a different SKU', () => {
    expect(calibrationFor('openai/gpt-6-astra-latest').baseline?.normal.reasoningTokens).toEqual([88, 128]);
    const v62 = calibrationFor('vendor/gpt-6.2-astra-20261208').baseline;
    expect(v62?.normal.reasoningTokens).toEqual([41, 59]);
    expect(v62?.degraded.latencySeconds).toEqual([24, 35]);
    expect(calibrationFor('gpt-6.3-astra').baseline).toBeUndefined();
    expect(calibrationFor('gpt-6-astra-mini').baseline).toBeUndefined();
  });

  it('matches the healthy and degraded fixtures even when both answers are correct', async () => {
    const many = Array.from({ length: 55 }, () => ({ type: 'response.reasoning_summary_text.delta', delta: 'xx' }));
    const normal = await probe(stream(reply(), many));
    expect(normal).toMatchObject({ passed: true, score: 100, ruleVerdict: 'normal', reasoningTokens: 103,
      outputTokens: 287, summaryChars: 25, encryptedContentBytes: 3680, evidence: [] });
    const degraded = await probe(stream(reply({ usage: usage(326, 421), output: [
      { type: 'reasoning', summary: [{ text: 's'.repeat(118) }], encrypted_content: 'é'.repeat(2965) },
    ] })));
    expect(degraded).toMatchObject({ passed: true, ruleVerdict: 'degraded', score: 12,
      summaryChars: 118, encryptedContentBytes: 5930, evidence: ['reasoningTokens', 'reasoningRatio', 'summaryChars', 'encryptedContentBytes'] });
  });

  it('uses strict limits, summary deltas as fallback and per-sample hard failures', async () => {
    expect(await probe(stream(reply({ usage: usage(180, 300), output: [
      { type: 'reasoning', summary: [], encrypted_content: 'b'.repeat(4500) },
    ] }), [{ type: 'response.reasoning_summary_text.delta', delta: 's'.repeat(45) }])))
      .toMatchObject({ ruleVerdict: 'normal', summaryChars: 45, reasoningRatio: 0.6 });
    expect(await probe(stream(reply({ usage: usage(195, 340) }))))
      .toMatchObject({ ruleVerdict: 'suspect', score: 65, evidence: ['reasoningTokens'] });
    expect(await probe(stream(reply({ model: 'gpt-5-mini' }))))
      .toMatchObject({ ruleVerdict: 'degraded', score: 45, evidence: ['model_mismatch'] });
    expect(await probe(stream(reply({ output_text: 'FINAL_ANSWER: 104' }))))
      .toMatchObject({ passed: false, ruleVerdict: 'degraded', evidence: ['wrong_answer'] });
    expect(await probe(stream(reply({ usage: usage(181, 300) }))))
      .toMatchObject({ ruleVerdict: 'degraded', evidence: ['reasoningTokens', 'reasoningRatio'] });
  });

  it('keeps missing fields, invalid usage, wrong effort, errors and refusal distinct from a zero', async () => {
    expect(await probe(Response.json(reply({ usage: usage(undefined, 40) }))))
      .toMatchObject({ ruleVerdict: 'unknown', evidence: ['missing_usage'], tpotBasis: 'non_stream' });
    expect(await probe(Response.json(reply({ usage: usage(0, 40) }))))
      .toMatchObject({ ruleVerdict: 'normal', reasoningTokens: 0, reasoningRatio: 0 });
    expect((await probe(stream(reply({ usage: usage(55, 44) })))).evidence).toContain('invalid_usage');
    expect((await probe(stream(reply({ reasoning: { effort: 'low' } })))).ruleVerdict).toBe('unknown');
    expect((await probe(stream(reply({ model: undefined })))).ruleVerdict).toBe('unknown');
    expect((await probe(stream(reply({ output: [{type:'message',content:[{type:'refusal'}]}] })))).outcome).toBe('refusal');
    expect((await probe(new Response('error', {status:403}))).ruleVerdict).toBe('suspect');
    expect((await probe(new Response('error', {status:429}))).ruleVerdict).toBe('unknown');
    expect((await probe(stream(reply({status:'incomplete', incomplete_details:{reason:'max_output_tokens'}})))).outcome).toBe('truncated');
    const incomplete = frame({type:'response.output_text.delta',delta:'FINAL_ANSWER: 0'}) + 'data: [DONE]\n\n';
    expect((await probe(new Response(incomplete,{headers:{'content-type':'text/event-stream'}}))).ruleVerdict).toBe('unknown');
  });
});

describe('independent Codex quality audit', () => {
  it('records real decode timing on the question, excluding buffered output', async () => {
    const parts = ['There are seven paths ', 'and fifteen paths respectively. ', 'Their product is the answer. ', '\nFINAL_ANSWER: 105'];
    const end = reply({usage:usage(103,143)});
    const response = new Response(new ReadableStream({
      async start(controller) {
        const emit = (v: object) => controller.enqueue(new TextEncoder().encode(frame(v)));
        for (const delta of parts) {
          await new Promise(r => setTimeout(r, 55));
          emit({type:'response.output_text.delta',delta});
        }
        emit({type:'response.completed',response:end});
        controller.close();
      },
    }), {headers:{'content-type':'text/event-stream'}});
    const timed = await probe(response);
    expect(timed.tpotBasis).toBe('reported_with_reasoning_split');
    expect(timed.tpotMs).toBeGreaterThan(0);
    const buffered = await probe(stream(end,[{type:'response.output_text.delta',delta:parts.join('')}]));
    expect(buffered.tpotBasis).toBe('buffered_unreliable');
    expect(buffered.tpotMs).toBeUndefined();
    expect(buffered.ruleVerdict).toBe(timed.ruleVerdict);
  });

  it('gates on GPT names first, then only strong, non-conflicting consensus for opaque aliases', () => {
    const auth = (d?: object, t?: object) => ({ dubias: d, modelTraceOpenSet: t } as AuthenticityReport);
    const gpt = { decision: 'calibrated', familyPrediction: 'gpt', probability: 0.8 };
    const trace = { acceptedModel: 'gpt-6-astra', probability: 0.92 };
    expect(qualityMatch('tenant/edge-GPT6.2-astra')).toBe('name');
    expect(qualityMatch('account/codex-mini')).toBe('name');
    expect(qualityMatch('tenant/Claude-sonnet', auth(gpt, trace))).toBeUndefined();
    expect(qualityMatch('gemini-4', auth(gpt))).toBeUndefined();
    expect(qualityMatch('notgpt')).toBeUndefined();
    expect(qualityMatch('alias', auth(gpt))).toBe('fingerprint');
    expect(qualityMatch('alias', auth(undefined, trace))).toBe('fingerprint');
    expect(qualityMatch('alias', auth({ ...gpt, probability: 0.79 }))).toBeUndefined();
    expect(qualityMatch('alias', auth({ ...gpt, decision: 'partial' }))).toBeUndefined();
    expect(qualityMatch('alias', auth(gpt, { ...trace, acceptedModel: null }))).toBeUndefined();
    expect(qualityMatch('alias', auth(gpt, { ...trace, acceptedModel: 'claude-test' }))).toBeUndefined();
    expect(qualityMatch('alias', auth({ ...gpt, familyPrediction: 'gemini' }, trace))).toBeUndefined();
  });

  it.each(['quick', 'standard', 'deep'] as const)('auto-probes only matching names and strong existing fingerprints in %s', async preset => {
    const { codexQuality: _, ...modules } = config.modules!;
    const calls = fake([stream(), stream()]);
    const fingerprints = vi.spyOn(authenticity, 'runAuthenticityAudit').mockImplementation(async ({ model }) => ({
      report: { modelTraceOpenSet: { acceptedModel: 'gpt-6-astra', probability: model === 'weak' ? 0.3 : 0.96 },
        forensics: { reportedModelsObserved: [] } } as AuthenticityReport,
      usageEntries: [],
    }));
    const report = await runFullAudit({ ...config, preset, preferredProtocol: 'responses', modelConcurrency: 1,
      models: [model, 'opaque', 'weak', 'claude-x'], modules: { ...modules, fingerprint: true } });
    expect(fingerprints).toHaveBeenCalledTimes(4);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(calls.mock.calls.map((args: any) => JSON.parse(args[1].body).model)).toEqual([model, 'opaque']);
    const [named, alias, weak, claude] = report.models.map(m => m.codexQuality);
    expect(named).toMatchObject({ detectedBy: 'name', verdict: 'normal' });
    expect(alias).toMatchObject({ detectedBy: 'fingerprint', verdict: 'normal' });
    expect(alias?.baseline).toBeUndefined();
    expect(alias?.azureReference).toBeUndefined();
    expect(alias?.samples[0].evidence).not.toContain('model_mismatch');
    expect(weak).toBeUndefined();
    expect(claude).toBeUndefined();
  });

  it('respects opt-out, instant, harness, endpoint and model boundaries without fallback', async () => {
    const calls = fake([]);
    for (const options of [
      {modules:{...config.modules, codexQuality:false}}, {preset:'instant' as const},
    ]) {
      expect((await runFullAudit({...config, ...options})).models[0].codexQuality).toBeUndefined();
    }
    for (const [id, change, reason] of [
      ['claude-test',{},'model'], [model,{harness:'codex'},'harness'],
      [model,{preferredProtocol:'openai'},'protocol'], [model,{protocolSurfaces:['openai_chat']},'protocol'],
    ] as const) {
      const out = await runCodexQuality({...config, ...change} as AuditConfig, id, new AbortController().signal, () => {});
      expect(out.report.skipped).toBe(reason);
    }
    expect(calls).not.toHaveBeenCalled();
  });

  it('uses isolated high-effort calls, accounts for every request and preserves existing grades', async () => {
    const calls = fake([stream(), stream(reply({output_text:'0'})), stream()]);
    const report = await runFullAudit({...config, codexQualityRounds:undefined, reasoningEffort:'low'});
    const m = report.models[0];
    expect(calls).toHaveBeenCalledTimes(3);
    const requests = calls.mock.calls.map(([url, init]: any) => {
      expect(url).toBe('https://mock.invalid/gateway/v1/responses');
      expect(init.headers.Authorization).toBe('Bearer ' + config.apiKey);
      return JSON.parse(init.body);
    });
    expect(requests[0]).toMatchObject({model, store:false, stream:true, reasoning:{effort:'high',summary:'auto'},
      include:['reasoning.encrypted_content']});
    expect(requests[0].input[0].content).toContain('checkpoint cell (3, 2)');
    expect(requests[1]).toEqual(requests[0]);
    expect(m.codexQuality?.verdict).toBe('suspect');
    expect(report.totalUsage.byModule.codex_quality).toMatchObject({requests:3, reasoningTokens:309, totalTokens:1260});
    expect(m.authenticity).toBeUndefined();
    expect(m.performance).toBeUndefined();
    expect(m.overallScore).toBeNull();
    expect(m.overallGrade).toBeNull();
    expect(formatMarkdownReport(report)).toContain('未评分');
    const json = JSON.stringify(report);
    for (const secret of [config.apiKey!, '🚲', 'zzzz', 'seven and fifteen']) expect(json).not.toContain(secret);
    expect(formatTerminalReport(report)).toContain('88–128');
    expect(formatMarkdownReport(report)).toContain('313–447');
    expect(renderToStaticMarkup(createElement(CodexQualityPanel,{report:m.codexQuality!}))).toContain('88–128');
    const html = formatHtmlReport(report, {locale:'en',printMode:true});
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Script(script!)).not.toThrow();
    expect(codexQualityView(m.codexQuality!, 'en').summary).toContain('Suspect');
  });

  it('draws independently with replacement by default, checking the answer for the selected grid', async () => {
    const cases = [3, 3, 0, 2, 1];
    const random = vi.spyOn(Math, 'random');
    for (const i of cases) random.mockReturnValueOnce((i + 0.5) / grids.length);
    const calls = fake(cases.map(i => stream(reply({output_text:'FINAL_ANSWER: ' + grids[i].answer}))));
    const { report } = await runCodexQuality({ ...config, questionMode: undefined, codexQualityRounds: cases.length },
      model, new AbortController().signal, () => {});
    expect(report.questionMode).toBe('random');
    expect(report.ruleCounts).toEqual({ normal: 5, suspect: 0, degraded: 0, unknown: 0 });
    expect(report.samples.map(s => s.question)).toEqual(cases.map(i => gridQuestion(i).id));
    expect(calls.mock.calls.map((args: any) => JSON.parse(args[1].body).input[0].content)).toEqual(cases.map(i => gridQuestion(i).prompt));
  });

  it.each([
    ['gpt-6.2-astra', true, ['suspect','suspect','normal'], 'normal', '正常（观察 2 轮）', '508 个字符'],
    ['gpt-6.2-sol', false, ['normal','normal','suspect'], 'normal', '正常（观察 1 轮）', '非思考输出为 12 token'],
    ['gpt-6.3-astra', false, ['normal','normal','normal'], 'normal', '正常', '正常 3'],
  ] as const)('replays the independent Azure measurements for %s without altering thresholds',
    async (id, calibrated, rounds, verdict, label, detail) => {
      const ref = calibrationFor(id).azureReference!;
      expect(ref.source).toContain('Azure');
      expect(ref.question).toBe('P2_grid_dp-1');
      expect(ref.samples).toHaveLength(3);
      fake(ref.samples.map(row => stream(reply({ model:id, usage:usage(row.reasoningTokens, row.outputTokens),
        output:[{ type:'reasoning', summary:[{ text:'x'.repeat(row.summaryChars) }], encrypted_content:'z'.repeat(row.encryptedContentBytes) }] }))));
      const audit = await runFullAudit({ ...config, models:[id], codexQualityRounds:3 });
      const q = audit.models[0].codexQuality!;
      expect(q.limits).toEqual({ reasoningTokens:180, reasoningRatio:0.6, summaryChars:45, encryptedContentBytes:4500 });
      expect(!!q.baseline).toBe(calibrated);
      expect(q.samples.map(s=>s.ruleVerdict)).toEqual(rounds);
      expect(q.verdict).toBe(verdict);
      expect(codexQualityView(q).label).toContain(label);
      expect(codexQualityView(q).coverage).toContain(calibrated ? 'Codex 已覆盖' : 'Codex 未覆盖');
      expect(codexQualityView(q, 'en').coverage).toContain('Azure 3 samples');
      expect(codexQualityView(q, 'en').coverage).toContain('OpenAI 40 direct samples');
      expect(q.observationRounds).toEqual(rounds.flatMap((r,i) => r === 'suspect' ? [i+1] : []));
      expect(formatTerminalReport(audit)).toContain('OpenAI 直连 · 题号');
      expect(formatMarkdownReport(audit)).toContain('OpenAI 直连 P50 / P95');
      expect(formatMarkdownReport(audit)).toContain(detail);
      expect(formatTerminalReport(audit)).toContain('Azure 参考 · 题 #1');
      expect(renderToStaticMarkup(createElement(CodexQualityPanel, {report:q}))).toContain(detail);
    });

  it('reports strong evidence even when neither reference has this SKU and keeps missing data inconclusive', async () => {
    const id = 'gpt-6.3-astra-mini';
    const make = (n?:number) => stream(reply({ model:id, usage:usage(n,400) }));
    const calls = fake([make(310),make(320),make(50),make(),make(),make(50)]);
    const settings = { ...config, models:[id], codexQualityRounds:3 };
    const hit = (await runFullAudit(settings)).models[0].codexQuality!;
    expect(hit.baseline).toBeUndefined();
    expect(hit.azureReference).toBeUndefined();
    expect(hit.openaiReference).toBeUndefined();
    expect(hit.verdict).toBe('degraded');
    expect(hit.ruleCounts?.degraded).toBe(2);
    expect((await runFullAudit(settings)).models[0].codexQuality?.verdict).toBe('unknown');
    expect(calls).toHaveBeenCalledTimes(6);
  });

  it('does not call one normal sample out of two a majority or retry failures', async () => {
    const calls = fake([stream(reply({model:'gpt-6.3-astra'})),new Response('unavailable',{status:503})]);
    const m = (await runFullAudit({...config,models:['gpt-6.3-astra'],codexQualityRounds:2})).models[0];
    expect(m.codexQuality?.verdict).toBe('unknown');
    expect(m.codexQuality?.baseline).toBeUndefined();
    expect(m.usage.byModule.codex_quality.requests).toBe(2);
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('leaves a scored audit unchanged when a majority of quality samples fail', async () => {
    const settings = { ...config, preferredProtocol: 'responses' as const, benchmarkSamples: 1, codexQualityRounds: 3 };
    const modules = { ...config.modules, performance: true };
    const bad = () => stream(reply({ usage: usage(365, 462) }));
    const calls = fake([stream(), bad(), bad(), stream(), stream()]);
    const off = await runFullAudit({ ...settings, modules: { ...modules, codexQuality: false } });
    const on = await runFullAudit({ ...settings, modules });
    expect(calls).toHaveBeenCalledTimes(5);
    expect(on.models[0].codexQuality?.verdict).toBe('degraded');
    expect(on.models[0].overallScore).toBeGreaterThan(0);
    expect(on.models[0].overallScore).toBe(off.models[0].overallScore);
    expect(on.models[0].performance?.sampleCount).toBe(1);
  });

  it('rotates the four variants when requested, and stops before the next round on cancellation', async () => {
    const calls = fake([stream(),stream(),stream(),stream()]);
    const controller = new AbortController();
    const { report } = await runCodexQuality({...config,codexQualityRounds:6,questionMode:'variant'},model,controller.signal,
      s => { if(s.round===4)controller.abort(); });
    expect(calls).toHaveBeenCalledTimes(4);
    expect(new Set(report.samples.map(s=>s.question)).size).toBe(4);
    expect(report.samples.map(s=>s.expectedAnswer)).toEqual(['105','105','88','88']);
  });
});
