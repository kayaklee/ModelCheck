import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { discoverModels } from '../src/core/model-discovery.js';
import { startWebServer } from '../src/server/index.js';
import { apiDiscoverModels, downloadModelList } from '../web/src/api.js';

const apiKey = 'sk-local-discovery-fixture';
const longId = 'vendor/a-model-with-a-name-longer-than-32-chars';
const ids = ['claude-alias', 'gemini-alias', 'limited', longId];
const expectedProtocols = [['responses'], ['openai', 'gemini'], [], ['anthropic']];
const requests: string[] = [];

const gateway = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://localhost');
  const path = url.pathname;
  const bearer = req.headers.authorization === `Bearer ${apiKey}`;
  const anthropic = req.headers['x-api-key'] === apiKey && req.headers['anthropic-version'] === '2023-06-01';
  const gemini = req.headers['x-goog-api-key'] === apiKey;
  const send = (code: number, payload: unknown) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'x-debug': apiKey });
    res.end(JSON.stringify(payload));
  };
  requests.push(`${req.method} ${req.url}`);
  if (!bearer && !anthropic && !gemini) return send(401, { error: { message: 'Invalid key' } });
  if (req.method === 'GET') {
    if (path.startsWith('/malformed/')) return send(200, { success: true });
    if (path.startsWith('/partial/') && gemini) {
      if (url.searchParams.has('pageToken')) return send(429, { error: { message: 'Rate limited' } });
      return send(200, { models: [{ name: 'models/first' }], nextPageToken: 'next' });
    }
    if (path === '/api/v1/models' && bearer) {
      if (url.searchParams.get('after_id') === longId) return send(200, { data: ['limited'] });
      return send(200, { data: [{ id: longId, debug: { key: apiKey } }], has_more: true, last_id: longId });
    }
    if (path === '/api/v1/models' && anthropic) return send(200, { data: [{ id: 'claude-alias' }, longId] });
    if (path === '/api/v1beta/models' && gemini) {
      return send(200, { models: [{ name: 'models/gemini-alias' }, { name: 'models/claude-alias' }] });
    }
    return send(404, {});
  }

  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (path === '/api/v1/chat/completions' && bearer && body.messages) {
    if (body.model === 'gemini-alias') {
      if (!body.max_completion_tokens) return send(400, { error: { message: 'Use max_completion_tokens' } });
      return send(200, { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    }
    if (body.model === 'limited') return send(429, { error: { message: `Too many requests for ${apiKey}` } });
    return send(200, { success: true }); // a proxy's generic HTTP 200
  }
  if (path === '/api/v1/responses' && bearer && body.input) {
    if (body.model === 'claude-alias') return send(200, { status: 'completed', output_text: 'OK' });
    if (body.model === 'limited') return send(200, { error: { message: 'Rejected' }, output_text: 'OK' });
    return send(404, {});
  }
  if (path === '/api/v1/messages' && body.messages && req.headers['anthropic-version']) {
    if (body.model === longId) {
      if (!bearer) return send(401, { error: { message: 'Use bearer auth' } });
      return send(200, { type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }] });
    }
    if (body.model === 'limited') return send(503, {});
    return send(405, {});
  }
  if (gemini && body.contents && path === '/api/v1beta/models/gemini-alias:generateContent') return send(404, {});
  if (gemini && body.contents && path === '/api/v1/models/gemini-alias:generateContent') {
    return send(200, { candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] });
  }
  if (path === '/api/v1beta/models/limited:generateContent') {
    return send(200, { choices: [{ message: { content: 'wrong schema' } }] });
  }
  return send(405, {});
});

function origin(server: Server) {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

let studio: Awaited<ReturnType<typeof startWebServer>>;
let baseUrl: string;
beforeAll(async () => {
  await new Promise<void>((resolve, reject) => {
    gateway.once('error', reject);
    gateway.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = origin(gateway) + '/api/v1/';
  studio = await startWebServer({ port: 0, dbPath: ':memory:' });
});
beforeEach(() => { requests.length = 0; });
afterAll(() => {
  gateway.close();
  studio?.server.close();
  studio?.storage.close();
});

function discoverViaApi(params: Record<string, unknown>, accept = 'application/json') {
  return fetch(origin(studio.server) + '/api/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: accept },
    body: JSON.stringify({ baseUrl, apiKey, ...params }),
  });
}

describe('HTTP model catalog', () => {
  it('merges paginated surfaces, keeps full model IDs and never generates by default', async () => {
    const result = await (await discoverViaApi({})).json();
    expect(result.models.map((m: { id: string }) => m.id)).toEqual(ids);
    expect(result.paginationPages).toBe(2);
    expect(result.models[0]).not.toHaveProperty('supportedProtocols');
    expect(result.models[0]).not.toHaveProperty('protocolChecks');
    expect(requests).toHaveLength(4);
    expect(requests.every((r) => r.startsWith('GET '))).toBe(true);
    expect(JSON.stringify(result)).not.toContain(apiKey);
  });

  it('checks each unique model on all four protocols independently of its name', async () => {
    const result = await discoverModels({ baseUrl, apiKey, probeProtocols: true });
    expect(result.models.map((m) => m.supportedProtocols)).toEqual(expectedProtocols);
    expect(result.models[0].inferredProtocols).not.toContain('responses');
    expect(result.models.every((m) => m.protocolChecks?.length === 4)).toBe(true);
    expect(result.models[0].protocolChecks?.[2].status).toBe('unsupported');
    expect(result.models[1].protocolChecks?.[3].endpointUrl).toBe(baseUrl + 'models/gemini-alias:generateContent');
    expect(result.models[2].protocolChecks?.map((c) => c.status)).toEqual(Array(4).fill('unknown'));
    expect(result.models[3].protocolChecks?.[2].authMode).toBe('bearer');
    expect(JSON.stringify(result)).not.toContain(apiKey);
    // Only successful text checks trigger SSE. The fixture replies with JSON or 405.
    expect(result.models[0].protocolChecks?.[1].stream?.status).toBe('unknown');
    expect(result.models[1].protocolChecks?.[3].stream?.endpointUrl).toContain('/v1/models/gemini-alias:streamGenerateContent?alt=sse');
    expect(result.models[3].protocolChecks?.[2].stream?.authMode).toBe('bearer');
    expect(result.models[2].protocolChecks?.every(c => c.stream === null)).toBe(true);
    // Four text calls per ID, three compatibility fallbacks, four SSE checks.
    expect(requests.filter((r) => r.startsWith('POST '))).toHaveLength(4 * ids.length + 3 + 4);
  });

  it('supports plain JSON and progress events, without starting an audit', async () => {
    const plain = await (await discoverViaApi({ probeProtocols: true })).json();
    expect(plain.models[0].supportedProtocols).toEqual(['responses']);
    const response = await discoverViaApi({ probeProtocols: true }, 'application/x-ndjson');
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
    expect(events.slice(0, -1).map((event) => event.completed)).toEqual([0, 1, 2, 3, 4]);
    expect(events.at(-1).result.models[1].supportedProtocols).toEqual(['openai', 'gemini']);
    expect(studio.storage.listHistory()).toHaveLength(0);
  });

  it('reads progress in the web client and exports only the filtered IDs or verified protocols', async () => {
    const realFetch = globalThis.fetch;
    const webFetch = vi.spyOn(globalThis, 'fetch').mockImplementationOnce((path, init) =>
      realFetch(new URL(String(path), origin(studio.server)), init));
    const files: Promise<unknown>[] = [];
    const link = { href: '', download: '', click() { files.push(realFetch(this.href).then((r) => r.json())); } };
    vi.stubGlobal('document', { createElement: () => link });
    try {
      const progress: number[] = [];
      const result = await apiDiscoverModels({ baseUrl, apiKey, probeProtocols: true, modelConcurrency: 1 }, undefined,
        (done) => progress.push(done));
      expect(progress).toEqual([0, 1, 2, 3, 4]);
      expect(requests.filter((r) => r.startsWith('POST ')).slice(0, 5)).toEqual([
        'POST /api/v1/chat/completions', 'POST /api/v1/responses', 'POST /api/v1/responses', 'POST /api/v1/messages',
        'POST /api/v1beta/models/claude-alias:generateContent',
      ]);
      const filtered = result.models.filter((m) => m.supportedProtocols?.includes('gemini'));
      downloadModelList(filtered, true);
      expect(link.download).toBe('model-protocols.json');
      downloadModelList(result.models, false);
      expect(link.download).toBe('models.json');
      expect(await Promise.all(files)).toEqual([[{ id: 'gemini-alias', supportedProtocols: ['openai', 'gemini'] }], ids]);
    } finally {
      webFetch.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('rejects invalid opt-ins and never probes without a catalog', async () => {
    for (const params of [
      { apiKey: ' ' }, { baseUrl: '' }, { baseUrl: 'ftp://example.org' },
      { probeProtocols: 'false' }, { harness: 'codex', probeProtocols: true },
    ]) {
      expect((await discoverViaApi(params)).status).toBe(400);
    }
    expect(requests).toHaveLength(0);
    const result = await discoverModels({ baseUrl, apiKey: 'bad-key', probeProtocols: true });
    expect(result.status).toBe('fail');
    expect(result.models).toEqual([]);
    expect(requests.every((r) => r.startsWith('GET '))).toBe(true);
  });

  it('rejects invalid limits before starting a discovery stream or audit job', async () => {
    for (const modelConcurrency of [0, 9, 1.5, null, '3']) {
      const response = await discoverViaApi({ probeProtocols: true, modelConcurrency }, 'application/x-ndjson');
      expect(response.status).toBe(400);
      const start = await fetch(origin(studio.server) + '/api/audits', {
        method: 'POST', body: JSON.stringify({ baseUrl, apiKey, modelConcurrency }),
      });
      expect(start.status).toBe(400);
    }
    expect(requests).toEqual([]);
  });

  it('distinguishes invalid catalogs from incomplete pagination and keeps partial results', async () => {
    const invalid = await discoverModels({ baseUrl: origin(gateway) + '/malformed', apiKey, probeProtocols: true });
    expect(invalid).toMatchObject({ status: 'fail', models: [], httpStatus: 200 });
    const partial = await discoverModels({ baseUrl: origin(gateway) + '/partial', apiKey });
    expect(partial).toMatchObject({ status: 'warn', models: [{ id: 'first' }], authModeUsed: 'x-goog-api-key' });
    expect(partial.surfaceChecks.find((s) => s.ok)?.detail).toContain('429');
    expect(requests.every((r) => r.startsWith('GET '))).toBe(true);
  });

  it('stops before the next generation when the caller cancels', async () => {
    const controller = new AbortController();
    await expect(discoverModels({
      baseUrl, apiKey, probeProtocols: true, signal: controller.signal,
      onProtocolProgress: () => controller.abort(),
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests.every((r) => r.startsWith('GET '))).toBe(true);
  });

  it('prints complete IDs or machine-readable protocol checks through the CLI', async () => {
    const run = (...args: string[]) => promisify(execFile)(process.execPath,
      ['--import', 'tsx', 'src/cli/index.ts', 'models', '-b', baseUrl, ...args],
      { env: { ...process.env, MODEL_CHECK_API_KEY: apiKey } });
    const list = await run('--ids-only');
    expect(list.stdout.trim().split('\n')).toEqual(ids);
    expect(requests.every((r) => r.startsWith('GET '))).toBe(true);
    const json = await run('--protocols', '--model-concurrency', '1', '--json');
    expect(requests.filter((r) => r.startsWith('POST ')).slice(0, 2)).toEqual([
      'POST /api/v1/chat/completions', 'POST /api/v1/responses',
    ]);
    expect(JSON.parse(json.stdout).models[3]).toMatchObject({ id: longId, supportedProtocols: ['anthropic'] });
    expect(json.stdout + json.stderr).not.toContain(apiKey);
    const table = await run('--protocols');
    expect(table.stdout).toMatch(/claude-alias\s+responses/);
    expect(table.stdout).toContain(longId);
    await expect(run('--protocols', '--model-concurrency', '2.5')).rejects.toMatchObject({
      stderr: expect.stringContaining('--model-concurrency'),
    });
  });
});
