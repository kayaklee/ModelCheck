import { afterEach, describe, expect, it, vi } from 'vitest';
import { runFullAudit } from '../src/core/auditor.js';
import { extractReportIssueDigest } from '../src/core/diagnosis.js';
import { DEFAULT_USER_AGENT } from '../src/core/http-client.js';
import { probeCatalogProtocols, probeProtocolText } from '../src/core/protocol/availability.js';
import type { AuditConfig, DiscoveredModel } from '../src/core/types.js';
import { resolveEndpoints } from '../src/core/url-resolver.js';

const id = 'gemini-4-neon';
const baseUrl = 'https://mock.invalid/api/v1';
const opts = { endpoints: resolveEndpoints(baseUrl), apiKey: 'local-test-only', timeoutMs: 1000 };
const audit: AuditConfig = {
  baseUrl, apiKey: opts.apiKey, models: [id], diagnosisMode: 'none', benchmarkSamples: 1,
  protocolSurfaces: ['openai_chat', 'openai_responses', 'anthropic_messages', 'gemini_native'],
  modules: {
    discovery: false, protocol: true, performance: false, fingerprint: false, tokenizer: false,
    promptInjection: false, antiDegradation: false, stability: false, boundary: false,
  },
};
async function catalog() {
  const model: DiscoveredModel = {
    id, family: 'gemini', inferredProtocols: [], supportedEfforts: [], effortSource: 'none', inFingerprintBank: false,
  };
  await probeCatalogProtocols([model], opts);
  return model;
}
const gemini = (text: string, finishReason = 'STOP') => ({
  candidates: [{ content: { parts: [{ text }] }, finishReason }],
});
const chat = { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] };
const unavailable = (status: number) => Response.json({
  error: { message: 'The requested model is currently unavailable' },
}, { status });
function sse(...events: object[]) {
  return new Response(events.map(data => 'data: ' + JSON.stringify(data) + '\n\n').join(''),
    { headers: { 'Content-Type': 'text/event-stream' } });
}
function budget(init?: RequestInit) {
  const body = JSON.parse(String(init?.body));
  return body.max_tokens ?? body.max_output_tokens ?? body.generationConfig?.maxOutputTokens;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('protocol sampling', () => {
  it('retries truncated text once in all four formats and separately verifies each SSE sequence', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const stream = new Headers(init?.headers).get('accept') === 'text/event-stream';
      const short = budget(init) === 256;
      const text = short ? 'O' : 'OK';
      if (String(url).endsWith('/chat/completions')) {
        if (stream) return sse({ choices: [{ delta: { content: text }, finish_reason: short ? 'length' : 'stop' }] });
        return Response.json(short ? { choices: [{ message: { content: text }, finish_reason: 'length' }] } : chat);
      }
      if (String(url).endsWith('/responses')) {
        if (stream) return sse({ type: 'response.output_text.delta', delta: 'OK' }, { type: 'response.completed' });
        return Response.json({
          status: short ? 'incomplete' : 'completed',
          incomplete_details: short ? { reason: 'max_output_tokens' } : null,
          output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
        });
      }
      if (String(url).endsWith('/messages')) {
        if (stream) return sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'OK' } },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' });
        return Response.json({ content: [{ type: 'text', text }], stop_reason: short ? 'max_tokens' : 'end_turn' });
      }
      if (String(url).includes(':streamGenerateContent?alt=sse')) return sse(gemini('OK'));
      return Response.json(gemini(text, short ? 'MAX_TOKENS' : 'STOP'));
    });
    const model = await catalog();
    expect(model.supportedProtocols).toEqual(['openai', 'responses', 'anthropic', 'gemini']);
    expect(fetch.mock.calls.map(([, init]) => budget(init))).toEqual([
      256, 1024, 256, 1024, 256, 1024, 256, 256, 1024, 256, 256, 1024, 256,
    ]);
    for (const [, init] of fetch.mock.calls) expect(new Headers(init?.headers).get('user-agent')).toBe(DEFAULT_USER_AGENT);
    for (const check of model.protocolChecks!) expect(check).toMatchObject({
      endpointStatus: 'reachable', textStatus: 'ok', initialAttempt: { maxTokens: 256, textStatus: 'truncated' },
      maxTokens: 1024, stream: { status: 'supported', textStatus: 'ok' },
    });
    expect(model.protocolChecks![0].stream?.initialAttempt?.finishReason).toBe('length');
  });

  it('does not promote a partial answer even after a larger budget', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(gemini('O', 'MAX_TOKENS')));
    expect(await probeProtocolText(opts, id, 'gemini')).toMatchObject({
      status: 'unknown', endpointStatus: 'reachable', textStatus: 'truncated', maxTokens: 1024,
      initialAttempt: { finishReason: 'MAX_TOKENS' },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('uses reasoning-only counts for exhaustion, without retrying ordinary empty or blocked output', async () => {
    const usageMetadata = { thoughtsTokenCount: 256 };
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ ...gemini(''), usageMetadata }))
      .mockResolvedValueOnce(Response.json(gemini('OK')))
      .mockResolvedValueOnce(Response.json(gemini('')))
      .mockResolvedValueOnce(Response.json({ ...gemini('', 'SAFETY'), usageMetadata }));
    expect(await probeProtocolText(opts, id, 'gemini')).toMatchObject({
      status: 'supported', initialAttempt: { reasoningTokens: 256, textStatus: 'truncated' },
    });
    for (let i = 0; i < 2; i++) {
      expect(await probeProtocolText(opts, id, 'gemini')).toMatchObject({ status: 'unknown', textStatus: 'empty' });
    }
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('keeps verified text when SSE is missing, incomplete or temporarily unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).endsWith('/chat/completions')) return Response.json(chat); // ignores stream
      if (String(url).endsWith('/messages')) return JSON.parse(String(init?.body)).stream
        ? sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'OK' } },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' } }) // no message_stop
        : Response.json({ content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' });
      if (String(url).includes(':generateContent')) return Response.json(gemini('OK'));
      if (String(url).includes(':streamGenerateContent')) return unavailable(503);
      return unavailable(405);
    });
    const model = await catalog();
    expect(model.supportedProtocols).toEqual(['openai', 'anthropic', 'gemini']);
    expect(model.protocolChecks!.map(c => c.stream?.status)).toEqual(['unknown', undefined, 'unknown', 'unknown']);
    expect(model.protocolChecks![1]).toMatchObject({ status: 'unsupported', stream: null });
  });

  it('honors cancellation before a budget retry', async () => {
    const ctrl = new AbortController();
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      ctrl.abort();
      return Response.json(gemini('O', 'MAX_TOKENS'));
    });
    await expect(probeProtocolText({ ...opts, signal: ctrl.signal }, id, 'gemini')).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('preserves the working Gemini path for the budget retry and stream', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/v1beta/')) return unavailable(404);
      if (String(url).includes(':streamGenerateContent')) return sse(gemini('OK'));
      if (String(url).includes(':generateContent')) {
        return Response.json(budget(init) === 256 ? gemini('', 'MAX_TOKENS') : gemini('OK'));
      }
      return unavailable(405);
    });
    const model = await catalog();
    const root = baseUrl + '/models/' + id;
    expect(fetch.mock.calls.slice(-3).map(([url]) => String(url))).toEqual([
      root + ':generateContent', root + ':generateContent', root + ':streamGenerateContent?alt=sse',
    ]);
    expect(model.protocolChecks![3]).toMatchObject({ status: 'supported', stream: { status: 'supported' } });
  });

  it('reports text success and a transient SSE failure separately in a full audit', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => String(url).includes(':streamGenerateContent')
      ? unavailable(503)
      : Response.json({ ...gemini('OK'), usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1 } }));
    const report = await runFullAudit({ ...audit, protocolSurfaces: ['gemini_native'], preset: 'quick' });
    const surface = report.models[0].protocolSummary.surfaces[0];
    expect(surface.availability).toEqual({
      status: 'supported', endpointStatus: 'reachable', textStatus: 'ok', streamStatus: 'unknown',
    });
    expect(surface.probes.find(p => p.category === 'streaming')?.status).toBe('evidence_insufficient');
    expect(report.models[0].primaryProtocol).toBe('gemini');
  });

  it.each([429, 503, 408])('keeps HTTP %i unconfirmed in catalog, full audit and diagnosis', async status => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => unavailable(status));
    const model = await catalog();
    expect(model.protocolChecks!.every(c => c.status === 'unknown' && c.stream === null)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(4);
    const report = await runFullAudit(audit);
    const summary = report.models[0].protocolSummary;
    expect(summary.overallCompatibilityScore).toBeNull();
    expect(summary.surfaces).toHaveLength(4);
    for (const surface of summary.surfaces) {
      expect(surface.compatibilityScore).toBeNull();
      expect(surface.availability).toMatchObject({ status: 'unknown', streamStatus: 'not_tested' });
      expect(surface.probes[0].status).toBe('evidence_insufficient');
    }
    expect(extractReportIssueDigest(report).models[0]).toMatchObject({
      unsupportedSurfaces: [], unconfirmedSurfaces: audit.protocolSurfaces,
    });
  });

  it('keeps a client deadline unconfirmed and does not spend a second request', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
      new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
    expect(await probeProtocolText({ ...opts, timeoutMs: 15 }, id, 'gemini')).toMatchObject({
      status: 'unknown', httpStatus: 0, maxTokens: 256,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('auto-selects only a verified format (working alternative %s)', async works => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (String(url).includes(':generateContent')) return Response.json(gemini('O', 'MAX_TOKENS'));
      if (String(url).endsWith('/chat/completions') && works) return Response.json(chat);
      return Response.json({});
    });
    const report = await runFullAudit({ ...audit, modules: { ...audit.modules, protocol: false, performance: true } });
    expect(fetch.mock.calls.slice(0, 3).map(([, init]) => budget(init))).toEqual([256, 1024, 256]);
    expect(report.models[0].primaryProtocol).toBe(works ? 'openai' : undefined);
    expect(!!report.models[0].performance).toBe(works);
    if (!works) expect(fetch).toHaveBeenCalledTimes(5);
  });
});
