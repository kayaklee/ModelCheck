import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Script } from 'node:vm';
import * as runner from '../src/core/harness/runner.js';
import { generateText } from '../src/core/generation.js';
import { executeInstrumentedRequest } from '../src/core/http-client.js';
import { buildTaskSpecsForSession, runAntiDegradationSuite } from '../src/core/intelligence/anti-degradation.js';
import { fingerprintConsensus, runAuthenticityAudit } from '../src/core/fingerprint/authenticity.js';
import { readingPoints } from '../src/core/report-rounds.js';
import { formatInteractiveHtmlReport } from '../src/core/html-reporter.js';
import type { AuditReport } from '../src/core/types.js';

const target = { baseUrl: 'https://mock.invalid/v1', model: 'gpt-test', harnessBinaryPath: process.execPath, format: 'openai' as const, apiKey: 'mock' };
const testGeneration = { ...target, timeoutMs: 600000, idleTimeoutMs: 300000, maxTokens: 32768, prompt: 'test' };
function chat(content = '{}', finish_reason = 'stop') {
  return Response.json({ choices: [{ message: { content }, finish_reason }], usage: { completion_tokens: 30, prompt_tokens: 100 } });
}
function fakeGateway(respond: (body: any, index: number) => Response) {
  const bodies: any[] = [];
  vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    bodies.push(body);
    return respond(body, bodies.length - 1);
  });
  return bodies;
}
function fakeEventStream() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  vi.stubGlobal('fetch', async (_: string, {signal}: {signal: AbortSignal}) =>
    new Response(new ReadableStream({start(c) {
      stream = c;
      signal.addEventListener('abort', () => c.error(signal.reason));
    }}), {headers: {'content-type':'text/event-stream'}}));
  return (frame: object) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(frame) + '\n\n'));
}
// Exercise scoring and timeouts with a deterministic virtual CLI. Real subprocesses
// are covered separately in benchmark-harness and mock-gateway-e2e.
beforeEach(() => {
  vi.spyOn(runner, 'executeHarnessPrompt').mockImplementation(async opts => {
    expect(opts).toMatchObject({harness:'codex', benchmark:{mode:'remote'}, effort:'medium'});
    return executeInstrumentedRequest({
      url: target.baseUrl, format: 'openai', headers: {}, method: 'POST',
      timeoutMs: opts.timeoutMs, idleTimeoutMs: opts.idleTimeoutMs, signal: opts.signal,
      body: { messages: [{role:'user', content:opts.prompt}] },
    });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('repeated questions and calibrated fingerprint votes', () => {
  it.each([['quick', 3, 6], ['standard', 4, 12], ['deep', 5, 21]] as const)(
    '%s repeats every question across %i rounds', async (preset, count, tasks) => {
      const calls = fakeGateway(() => chat());
      const { summary } = await runAntiDegradationSuite({ ...target, preset, sessionIntervalMs: 0 });
      expect(summary.sessionCount).toBe(count);
      expect(summary.tasks).toHaveLength(count * tasks);
      expect(summary.taskAggregates).toHaveLength(tasks);
      expect(summary.taskAggregates[0].questions).toHaveLength(10);
      expect(new Set(summary.sessions.map(s => s.sessionId)).size).toBe(count);
      const prompts = calls.map(b => b.messages[0].content.replace(/^\[Independent Audit Session: [^\]]+\]\n/, ''));
      expect(new Set(prompts).size).toBe(tasks);
      for (let i = 1; i < count; i++) expect(prompts.slice(i * tasks, (i+1)*tasks)).toEqual(prompts.slice(0, tasks));
      expect(summary.taskAggregates.every(g => g.roundScores.length === count && g.validRuns === count)).toBe(true);
      expect(summary.coveragePct).toBe(100);
      expect(runner.executeHarnessPrompt).toHaveBeenCalledTimes(count * tasks);
      expect(summary.execution).toEqual({mode:'remote', harness:'codex', effort:'medium'});

      const numbers = Array.from({length: 332}, (_, i) => 1 + ((i * i + i * 37) % 355)).join(', ');
      const samples = fakeGateway(() => chat(numbers));
      const { report, usageEntries } = await runAuthenticityAudit({
        ...target, antiDegradationPreset: preset, runFingerprint: true, runTokenizer: false, runAntiDegradation: false,
      });
      const fp = report.fingerprintSummary!;
      expect(fp.plannedRounds).toBe(count);
      expect(fp.rounds).toHaveLength(count);
      expect(samples).toHaveLength(count * 3);
      expect(usageEntries).toHaveLength(count * 3);
      expect(new Set(samples.map(s => s.messages[0].content)).size).toBe(3);
      for (const round of fp.rounds) {
        expect(round.acceptedCount).toBe(3);
        expect(round.dubias?.usedOutputs).toBe(3);
        expect(round.modelTraceOpenSet?.decision).toBeTruthy();
      }
    });

  it('allows different round counts and keeps variants out of same-question statistics', async () => {
    fakeGateway(() => chat());
    const {summary} = await runAntiDegradationSuite({...target, preset:'quick', rounds:2, questionMode:'variant', sessionIntervalMs:0});
    expect(summary.sessionCount).toBe(2);
    expect(summary.taskAggregates.every(t => !t.questions?.length)).toBe(true);
    expect(summary.sessions[1].tasks[0].variantId).not.toBe(summary.sessions[0].tasks[0].variantId);
  });
  it('does not let invalid samples vote or break a tie', async () => {
    const a = { id: 'a', probability: .8 };
    const b = { id: 'b', probability: .7 };
    const vote = (v: (typeof a | undefined)[]) => fingerprintConsensus(v, r => r.id, 4);
    expect(vote([a, a, b, b]).result).toBeUndefined();
    expect(vote([a, a, b, undefined]).result).toBeUndefined();
    expect(vote([a, a, a, undefined]).result).toBe(a);
    fakeGateway(() => Response.json({ error: { message: 'model not found' } }, {status:404}));
    const {report} = await runAuthenticityAudit({
      ...target, fingerprintRounds: 2, runFingerprint: true, runTokenizer: false, runAntiDegradation: false,
    });
    expect(report.fingerprintSamples).toHaveLength(6);
    expect(report.dubias).toBeUndefined();
    expect(report.modelTraceOpenSet).toBeUndefined();
    expect(report.fingerprintSummary?.modelTraceVotes).toBe(0);
  });

  it('excludes outages and exhausted budgets but keeps true zeros and malformed answers', async () => {
    const calls = fakeGateway((_body, i) => i === 0 ? chat('', 'length') : i === 1 ?
      Response.json({error:{message:'gateway timeout'}}, {status:524}) : chat('bad format'));
    const {summary} = await runAntiDegradationSuite({...target, preset:'quick', rounds:1, concurrency:1});
    expect(calls).toHaveLength(6);
    expect(summary.tasks[0]).toMatchObject({score:null, outcome:'truncated'});
    expect(summary.tasks[1]).toMatchObject({score:null, outcome:'timeout'});
    expect(summary.tasks[2]).toMatchObject({score:0, outcome:'format_error'});
    expect(summary.validCount).toBe(4);
    expect(summary.taskAggregates[0].questions).toHaveLength(10);
    expect(summary.taskAggregates[0].questions?.[0].roundScores).toEqual([null]);
    expect(summary.taskAggregates[2].questions?.[0].roundScores).toEqual([0]);
    expect(summary.overallScore).toBeNull();
    expect(summary.benchmarkComparison).toBeUndefined();
    expect(summary.capabilityTier).toBeUndefined();
    expect(summary.degradationProbabilityPct).toBeNull();
    fakeGateway(() => chat('{}'));
    const single = await runAntiDegradationSuite({...target, preset:'quick', rounds:1});
    expect(single.summary.overallScore).not.toBeNull();
    expect(single.summary.degradationProbabilityPct).toBeNull();
  });

  it('keeps weights and aligns the missing task with its round', async () => {
    fakeGateway((_body, i) => i === 1 ? Response.json({}, { status:404 }) : chat('{}'));
    const {summary} = await runAntiDegradationSuite({...target, preset:'quick', concurrency:1, sessionIntervalMs:0});
    expect(summary.coveragePct).toBe(94.4);
    expect(summary.overallScore).not.toBeNull();
    expect(summary.taskAggregates[1].roundScores).toEqual([null, 0, 0]);
    expect(summary.completeSessionCount).toBe(2);
    expect(summary.sessions[0].score).toBeNull();
  });
});

describe('output ceilings, compatibility and timeouts', () => {
  it('allows extra time for batched facts, semantics and spatial reasoning without changing token limits', () => {
    const specs = buildTaskSpecsForSession('en', 1, '', 'deep');
    const check = (prefix: string, recommendedTimeoutMs: number, idleTimeoutMs: number, maxTokens: number) => {
      const tasks = specs.filter(s => s.id.startsWith(prefix));
      expect(tasks.length, prefix).toBeGreaterThan(0);
      for (const task of tasks) {
        expect(task, task.id).toMatchObject({ recommendedTimeoutMs, idleTimeoutMs, maxTokens });
      }
    };
    check('ind.sqa_', 480_000, 240_000, 16384);
    check('ind.bbeh_', 480_000, 240_000, 32768);
    check('ind.arc2_', 900_000, 300_000, 32768);
    check('dyn.arc_4optics', 900_000, 300_000, 32768);
    check('ind.supergpqa_', 300_000, 180_000, 32768);
    check('ind.lcb_', 600_000, 300_000, 32768);
  });

  it('accepts a late batch by default and leaves explicit first-output timeouts ungraded', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_: string, {signal}: {signal: AbortSignal}) => new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(chat('{}')), 229_000);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, {once: true});
    }));
    const run = async (timeoutMs?: number) => {
      const pending = runAntiDegradationSuite({...target, preset:'quick', rounds:1, timeoutMs});
      await vi.runAllTimersAsync();
      return (await pending).summary;
    };
    const normal = await run();
    expect(normal.validCount).toBe(6);
    const strict = await run(180_000);
    expect(strict.validCount).toBe(0);
    expect(strict.tasks.every(t => t.outcome === 'timeout' && t.score === null)).toBe(true);
  });

  it.each(['openai','responses','gemini','anthropic'] as const)('expands a confirmed %s limit once', async format => {
    const calls = fakeGateway((_, i) => {
      if (format === 'gemini') return Response.json({ candidates: [{ content: { parts: [{text:'{}'}] }, finishReason:i?'STOP':'MAX_TOKENS' }] });
      if (format === 'anthropic') return Response.json({ content:[{type:'text',text:'{}'}], stop_reason:i?'end_turn':'max_tokens' });
      if (format === 'responses') return Response.json({status:i?'completed':'incomplete', incomplete_details:i?null:{reason:'max_output_tokens'}, output:[{type:'message',content:[{type:'output_text',text:'{}'}]}]});
      return chat(i ? '{}' : '', i ? 'stop' : 'length');
    });
    const result = await generateText({...testGeneration, format});
    expect(result.outcome).toBe('completed');
    expect(result.attempts.map(a => a.outcome)).toEqual(['truncated', 'completed']);
    expect(calls.map(b => b.max_completion_tokens ?? b.max_output_tokens ?? b.max_tokens ?? b.generationConfig.maxOutputTokens)).toEqual([32768,65536]);
  });
  it('falls back on explicit incompatibility without retrying a normal wrong answer', async () => {
    const calls = fakeGateway((_, i) => i === 0
      ? Response.json({error:{message:'unsupported max_completion_tokens'}},{status:400})
      : i === 1 ? Response.json({error:{message:'streaming unsupported'}},{status:400}) : chat('wrong'));
    const result = await generateText(testGeneration);
    expect(calls[2]).toMatchObject({max_tokens:32768, stream:false});
    expect(result.attempts).toHaveLength(3);
    expect(result.res.text).toBe('wrong');
  });
  it('keeps streaming if only usage options are unsupported', async () => {
    const calls = fakeGateway((_, i) => i === 0
      ? Response.json({error:{message:'unsupported stream_options'}},{status:400})
      : chat());
    await generateText(testGeneration);
    expect(calls[1].stream_options).toBeUndefined();
    expect(calls[1].stream).toBe(true);
  });
  it('respects an explicit provider maximum without expanding beyond it', async () => {
    const calls = fakeGateway((_, i) => i === 0
      ? Response.json({error:{message:'max_tokens: 32768 > 8192, which is the maximum'}}, {status:400})
      : chat('', 'length'));
    const result = await generateText(testGeneration);
    expect(calls.map(b => b.max_completion_tokens)).toEqual([32768, 8192]);
    expect(result.outcome).toBe('truncated');
  });
  it('renews on thinking and answer deltas, ignores empty frames and stops on idle', async () => {
    vi.useFakeTimers();
    const emit = fakeEventStream();
    const send = (delta: object) => emit({choices:[{delta}]});
    const run = () => executeInstrumentedRequest({url:target.baseUrl, headers:{}, format:'openai', timeoutMs:100, idleTimeoutMs:60});
    const first = run();
    await vi.advanceTimersByTimeAsync(85);
    send({});
    await vi.advanceTimersByTimeAsync(16);
    expect((await first).error).toMatch(/first-output/);
    const next = run();
    await vi.advanceTimersByTimeAsync(90);
    for (let i = 0; i < 6; i++) {
      send(i < 3 ? {reasoning_content:'thinking'} : {content:'a'});
      await vi.advanceTimersByTimeAsync(50);
    }
    send({});
    await vi.advanceTimersByTimeAsync(12);
    const res = await next;
    expect(res.error).toMatch(/idle timeout/);
    expect(res.text).toBe('aaa');
  });

  it('ignores initial, repeated and decreasing usage and preserves the waiting phase on counter growth', async () => {
    vi.useFakeTimers();
    const emit = fakeEventStream();
    const run = () => executeInstrumentedRequest({url:target.baseUrl, headers:{}, format:'anthropic', timeoutMs:100, idleTimeoutMs:40});
    const usage = (n: number) => emit({type:'message_delta', usage:{output_tokens:1, output_tokens_details:{thinking_tokens:n}}});
    const stalled = run();
    await vi.advanceTimersByTimeAsync(70);
    emit({type:'message_start', message:{usage:{output_tokens:1}}});
    usage(0);
    await vi.advanceTimersByTimeAsync(31);
    expect((await stalled).error).toMatch(/first-output/);

    const working = run();
    await vi.advanceTimersByTimeAsync(80);
    usage(100);
    await vi.advanceTimersByTimeAsync(80);
    usage(200);
    await vi.advanceTimersByTimeAsync(80);
    emit({type:'content_block_delta', delta:{type:'text_delta', text:'answer'}});
    await vi.advanceTimersByTimeAsync(30);
    usage(300);
    await vi.advanceTimersByTimeAsync(30);
    usage(200);
    usage(300);
    await vi.advanceTimersByTimeAsync(11);
    const res = await working;
    expect(res.error).toMatch(/idle timeout/);
    expect(res.text).toBe('answer');
  });
});

it('keeps offline scripts executable and splits long summaries without splitting decimals', () => {
  expect(readingPoints('3.5 分')).toEqual(['3.5 分']);
  expect(readingPoints('• 低 3.5 分\n- 还需复查')).toEqual(['低 3.5 分', '还需复查']);
  for (const printMode of [true, false]) {
    const html = formatInteractiveHtmlReport({models:[],id:'offline',baseUrl:target.baseUrl,preset:'quick'} as unknown as AuditReport,{printMode});
    const script = html.split('<script>').at(-1)!.split('</script>')[0];
    expect(script).toContain('mountRoundReport');
    expect(() => new Script(script)).not.toThrow();
  }
});

