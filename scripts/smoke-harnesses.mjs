// Run after building. Real vendor CLIs, synthetic credentials, loopback inference only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { benchmarkHarness } from '../dist/core/harness/benchmark.js';
import { executeHarnessPrompt } from '../dist/core/harness/runner.js';

const apiKey = 'sk-model-check-local-fixture';
const text = '{"ok":"OK"}';
const requests = [];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString();
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const auth = req.headers.authorization?.replace(/^Bearer /, '') ?? req.headers['x-api-key'] ?? req.headers['x-goog-api-key'];
  const effort = body.reasoning_effort ?? body.reasoning?.effort ?? body.output_config?.effort ?? body.generationConfig?.thinkingConfig?.thinkingLevel;
  requests.push({ pathname: url.pathname, model: body.model, effort: effort?.toLowerCase(), auth, tenant: req.headers['x-tenant'], prompt: raw.includes('MC_TEST_END') });
  if (url.pathname.endsWith('/chat/completions')) {
    assert.equal(body.tools, undefined);
    assert.equal(body.stream, false);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 24, completion_tokens: 7, total_tokens: 31 } }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (event) => {
    if (event.type) res.write('event: ' + event.type + '\n');
    res.write('data: ' + JSON.stringify(event) + '\n\n');
  };
  const usage = { input_tokens: 24, output_tokens: 7 };
  if (url.pathname.endsWith('/responses')) {
    const response = { id: 'resp_1', model: body.model, object: 'response', status: 'in_progress', output: [] };
    const item = { type: 'message', role: 'assistant', id: 'msg_1', status: 'in_progress', content: [] };
    send({ type: 'response.created', response });
    send({ type: 'response.output_item.added', item, output_index: 0 });
    send({ type: 'response.output_text.delta', delta: text, item_id: item.id, output_index: 0, content_index: 0 });
    item.content.push({ type: 'output_text', text, annotations: [] });
    item.status = 'completed';
    send({ type: 'response.output_item.done', item, output_index: 0 });
    send({ type: 'response.completed', response: { ...response, status: 'completed', output: [item], usage: { ...usage, total_tokens: 31 } } });
  } else if (url.pathname.endsWith('/messages')) {
    send({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model,
      stop_reason: null, content: [], usage: { ...usage, output_tokens: 1 } } });
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
    send({ type: 'content_block_stop', index: 0 });
    send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 7 } });
    send({ type: 'message_stop' });
  } else {
    const modelVersion = url.pathname.split('/models/').at(-1).replace(/:streamGenerateContent$/, '');
    send({ candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP', index: 0 }],
      usageMetadata: { promptTokenCount: 24, candidatesTokenCount: 7, totalTokenCount: 31 }, modelVersion });
  }
  res.end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const baseUrl = 'http://127.0.0.1:' + server.address().port + '/gateway/v1';
Object.assign(process.env, { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', http_proxy: 'http://127.0.0.1:1', https_proxy: 'http://127.0.0.1:1' });
try {
  for (const [model, cli, endpoint] of [
    ['tenant/unknown-v1', 'mini-swe-agent', '/v1/chat/completions'],
    ['external-gpt-6.3-astra', 'codex', '/v1/responses'],
    ['gpt-6.3-astra', 'codex', '/v1/responses'],
    ['claude-opus-5-6', 'claude', '/v1/messages'],
    ['gemini-4-neon', 'agy', '/v1beta/models/gemini-4-neon:streamGenerateContent'],
    ['gemini-4-neon-medium', 'agy', '/v1beta/models/gemini-4-neon:streamGenerateContent'],
    ['external-gemini-4-carbon', 'agy', '/v1beta/models/external-gemini-4-carbon:streamGenerateContent'],
    ['external-gemini-4-neon', 'agy', '/v1beta/models/external-gemini-4-neon:streamGenerateContent'],
    ['tenant/gemini-4-neon', 'agy', '/v1beta/models/tenant/gemini-4-neon:streamGenerateContent'],
  ]) {
    requests.length = 0;
    const harness = benchmarkHarness(model);
    assert.equal(harness, cli);
    const extraHeaders = cli === 'agy' ? undefined : { 'X-Tenant': 'test-tenant' };
    const response = await executeHarnessPrompt({
      harness, model, benchmark: { mode: 'remote', baseUrl, apiKey, extraHeaders }, timeoutMs: 30_000,
      prompt: (model === 'gemini-4-neon' ? 'x'.repeat(175_000) : '') + 'Reply only with ' + text + ' MC_TEST_END',
    });
    assert.equal(response.ok, true, cli + ' ' + (response.error ?? 'no answer'));
    assert.equal(response.text.trim(), text);
    assert.equal(response.usage.reportedUsagePresent, true);
    assert.deepEqual(requests, [{ pathname: '/gateway' + endpoint, model: cli === 'agy' ? undefined : model,
      auth: apiKey, tenant: extraHeaders?.['X-Tenant'], effort: 'medium', prompt: true }]);
    console.log(cli, model, endpoint, 'medium OK');
  }
} finally {
  server.close();
  server.closeAllConnections();
}
