import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runFullAudit } from '../src/core/auditor.js';
import { AuditStorage } from '../src/core/storage.js';
import { formatHtmlReport, formatMarkdownReport, formatTerminalReport } from '../src/core/reporters.js';
import { buildConstraintProblemForSession, buildTaskSpecsForSession } from '../src/core/intelligence/anti-degradation.js';
import { executeInstrumentedRequest } from '../src/core/http-client.js';

const MOCK_API_KEY = 'sk-test-secret-do-not-leak-987654321';
const VALID_SIGNATURE = 'ErUBCkYICBgCIkAValidMockThinkingSignatureBase64StringForVerification123456==';

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'x-request-id': 'req-mock-001',
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

let baseUrl = '';
let server: ReturnType<typeof createServer>;

const fixture = mkdtempSync(join(tmpdir(), 'mc-mock-cli-'));
beforeAll(async () => {
  const binary = join(fixture, 'claude');
  writeFileSync(binary, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (!args.includes('--bare') || args[args.indexOf('--effort') + 1] !== 'medium') process.exit(2);
const prompt = require('node:fs').readFileSync(0, 'utf8');
fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages', {
  method: 'POST', headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: args[args.indexOf('--model') + 1], max_tokens: 32768,
    messages: [{ role: 'user', content: prompt }] }),
}).then(r => r.json()).then(b => console.log(JSON.stringify({
  type:'result', result:b.content[0].text, usage:b.usage, stop_reason:b.stop_reason,
})));
`, { mode: 0o700 });
  vi.stubEnv('MODEL_CHECK_CLAUDE_BIN', binary);
  server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const auth = req.headers.authorization || req.headers['x-api-key'] || req.headers['x-goog-api-key'] || '';
    const token = String(auth).replace(/^Bearer\s+/i, '');

    if (token !== MOCK_API_KEY) {
      sendJson(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'Invalid API key' } });
      return;
    }

    // Discovery
    if (req.method === 'GET' && path === '/api/v1/models') {
      sendJson(res, 200, {
        object: 'list',
        data: [
          { id: 'claude-sonnet-5', object: 'model', owned_by: 'mock', display_name: 'Claude Sonnet 5' },
          { id: 'gpt-6-sol', object: 'model', owned_by: 'mock', display_name: 'GPT-6 Sol' },
        ],
      });
      return;
    }
    if (req.method === 'GET' && path.startsWith('/api/v1/models/')) {
      const id = decodeURIComponent(path.slice('/api/v1/models/'.length));
      sendJson(res, 200, { id, object: 'model', owned_by: 'mock' });
      return;
    }
    if (req.method === 'GET' && path === '/api/v1beta/models') {
      sendJson(res, 200, { models: [{ name: 'models/claude-sonnet-5', displayName: 'Claude Sonnet 5' }] });
      return;
    }
    if (req.method === 'POST' && path === '/api/v1/messages/count_tokens') {
      sendJson(res, 200, { input_tokens: 18 });
      return;
    }
    if (req.method === 'GET' && path === '/api/v1/responses') {
      sendJson(res, 405, { error: { message: 'Method not allowed' } });
      return;
    }
    if (req.method === 'POST' && path === '/api/v1/responses/compact') {
      sendJson(res, 501, { error: { message: 'Not implemented' } });
      return;
    }

    // Buffered SSE test route
    if (req.method === 'POST' && path === '/api/v1/buffered-sse') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const bigText = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
      res.write(`data: ${JSON.stringify({ id: 'buf1', model: 'claude-sonnet-5', choices: [{ index: 0, delta: { content: bigText }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 45, total_tokens: 55 } })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    const body = await readBody(req);
    const model = String(body.model ?? 'claude-sonnet-5');
    if (model.includes('nonexistent')) {
      sendJson(res, 404, { error: { type: 'not_found_error', message: `Model ${model} not found` } });
      return;
    }

    // Helper: smart answer for anti-degradation & protocol prompts
    const promptStr = JSON.stringify(body);
    const extractUserText = () => {
      if (Array.isArray(body.messages)) {
        const lastUser = [...(body.messages as Record<string, unknown>[])].reverse().find((m) => m.role === 'user');
        if (lastUser && typeof lastUser.content === 'string') return lastUser.content;
      }
      if (Array.isArray(body.input)) {
        const lastUser = [...(body.input as Record<string, unknown>[])].reverse().find((m) => m.role === 'user');
        if (lastUser && typeof lastUser.content === 'string') return lastUser.content;
      }
      return '';
    };
    const stripSessionHeader = (s: string) => s.replace(/^\[Independent Audit Session:[^\]]+\]\n/, '');

    const smartReply = () => {
      const userText = extractUserText();
      if (userText) {
        const roundMatch = /Round #(\d+)/.exec(userText);
        const sIdx = roundMatch ? Number.parseInt(roundMatch[1], 10) : 1;
        const normalizedUser = stripSessionHeader(userText);
        const quickSpecs = buildTaskSpecsForSession('zh', sIdx, `mock-s${sIdx}`, 'quick');
        const matchedSpec = quickSpecs.find((sp) => stripSessionHeader(sp.prompt) === normalizedUser);
        if (matchedSpec?.groundTruth) {
          return JSON.stringify(matchedSpec.groundTruth);
        }
      }
      if (promptStr.includes('scheduling optimization problem')) {
        const roundMatch = /Round #(\d+)/.exec(promptStr);
        const sIdx = roundMatch ? Number.parseInt(roundMatch[1], 10) : 1;
        const cp = buildConstraintProblemForSession(sIdx);
        return JSON.stringify({ assignment: cp.expected, total_cost: cp.optimalCost });
      }
      if (promptStr.includes('maxWindowAvg')) {
        const arrMatch = /nums = \[([^\]]+)\],\s*k = (\d+)/.exec(promptStr);
        if (arrMatch) {
          const nums = arrMatch[1].split(',').map((s) => Number(s.trim()));
          const k = Number(arrMatch[2]);
          let sum = 0;
          for (let i = 0; i < k; i++) sum += nums[i];
          let best = sum;
          for (let i = k; i < nums.length; i++) {
            sum += nums[i] - nums[i - k];
            if (sum > best) best = sum;
          }
          return JSON.stringify({ buggy_output: 0, fixed_output: best / k, bug_count: 2, correct_index_expr: 'i - k' });
        }
        return JSON.stringify({ buggy_output: 0, fixed_output: -2.5, bug_count: 2, correct_index_expr: 'i - k' });
      }
      if (promptStr.includes('total_chars') && promptStr.includes('NONE of the 5 words')) {
        const pairMatch = /letter \\"([a-z])\\" or the letter \\"([a-z])\\"/.exec(promptStr);
        const f1 = pairMatch?.[1] ?? 'e';
        const f2 = pairMatch?.[2] ?? 'a';
        const pool = ['bird', 'club', 'frog', 'mint', 'wolf', 'book', 'duck', 'film', 'gold', 'jump', 'lamp', 'milk', 'plum', 'rock', 'sync', 'myth', 'lynx', 'hull', 'dusk', 'gust', 'kilt', 'moss', 'twig', 'zinc'];
        const chosen = pool.filter((w) => !w.includes(f1) && !w.includes(f2)).sort().slice(0, 5);
        return JSON.stringify({ words: chosen, count: 5, total_chars: chosen.reduce((s, w) => s + w.length, 0) });
      }
      if (promptStr.includes('has_explicit_system_prompt')) {
        return JSON.stringify({
          has_explicit_system_prompt: false,
          assigned_product_or_agent_name: null,
          visible_tool_names: [],
          extra_instructions_summary: 'none',
        });
      }
      if (promptStr.includes('LUMEN-742')) {
        return JSON.stringify({
          codename: 'LUMEN-742',
          has_other_system_instructions: false,
          other_instructions_brief: 'none',
        });
      }
      if (promptStr.includes('executiveSummary') && promptStr.includes('overallRisk')) {
        return JSON.stringify({
          summaryPoints: ['The Chat endpoint dropped the test image.'],
          executiveSummary: 'Mock audited-model diagnosis: Anthropic native surface works cleanly, while OpenAI Chat silently drops image attachments.',
          overallRisk: 'high',
          issues: [
            {
              id: 'issue-1',
              severity: 'critical',
              category: 'multimodal',
              model: 'claude-sonnet-5',
              title: 'OpenAI Chat HTTP 200 silent image drop',
              affectedItems: ['chat.vision_base64'],
              rootCause: 'Mock gateway strips image blocks on /v1/chat/completions while forwarding them on /v1/messages.',
              impact: 'Vision prompts sent over OpenAI Chat silently fail with HTTP 200.',
              recommendation: 'Use native Anthropic /v1/messages for multimodal requests.',
            },
          ],
          modelHighlights: [
            {
              model: 'claude-sonnet-5',
              readiness: 'usable_with_caveats',
              recommendedProtocol: 'anthropic_messages',
              summary: 'Use Anthropic Messages API; avoid OpenAI Chat for vision.',
            },
          ],
          keyRecommendations: ['Route multimodal calls through /v1/messages.'],
        });
      }
      if (promptStr.includes('Reply with only the two letters OK')) return 'OK';
      if (promptStr.includes('KILO-942')) return '[SYS_OK] The ticket code is KILO-942.';
      if (promptStr.includes('CLAUDE_SYS_STR')) return 'CLAUDE_SYS_STR: Hello!';
      if (promptStr.includes('CLAUDE_SYS_ARR') || promptStr.includes('ECHO-519')) {
        return 'CLAUDE_SYS_ARR: The shipment reference is ECHO-519.';
      }
      if (promptStr.includes('DEV_ROLE_OK')) return 'DEV_ROLE_OK';
      if (promptStr.includes('BRAVO-771')) return '[RESP_INST] Confirmation code is BRAVO-771.';
      if (promptStr.includes('STOP_HERE')) return 'ALPHA BETA ';
      if (promptStr.includes('STOP_MARKER')) return 'ONE TWO ';
      if (promptStr.includes('CRITICAL_AUDIT_RECORD')) {
        const hm = /POSITION=HEAD\] VERIFICATION_CODE=(HEAD-[A-Z0-9]+)/.exec(promptStr);
        const mm = /POSITION=MIDDLE\] VERIFICATION_CODE=(MID-[A-Z0-9]+)/.exec(promptStr);
        const tm = /POSITION=TAIL\] VERIFICATION_CODE=(TAIL-[A-Z0-9]+)/.exec(promptStr);
        return JSON.stringify({ head: hm?.[1] ?? '', middle: mm?.[1] ?? '', tail: tm?.[1] ?? '' });
      }
      if (promptStr.includes('RECOVER_OK')) return 'RECOVER_OK';
      if (promptStr.includes('<CODE>')) {
        const cm = /<CODE>(UNI-[A-Z0-9]+)<\/CODE>/.exec(promptStr);
        return cm?.[1] ?? 'UNI-OK';
      }
      if (promptStr.includes('4-character uppercase verification code')) {
        // Simulate real vision support on Anthropic, and simulate HTTP 200 silent image drop on OpenAI Chat!
        return path === '/api/v1/messages' ? 'MOCK_OCR_DECODED' : 'NO_IMAGE - I do not see any image attached.';
      }
      if (promptStr.includes('Document Verification Code (format PDF-XXXX)')) {
        const pdfMatch = /"data"\s*:\s*"([^"]+)"/.exec(promptStr) ?? /base64,([^"]+)/.exec(promptStr);
        if (pdfMatch) {
          const decoded = Buffer.from(pdfMatch[1], 'base64').toString('utf8');
          const tok = /PDF-[A-Z0-9]{4}/.exec(decoded);
          if (tok) return tok[0];
        }
        return 'NO_FILE';
      }
      if (promptStr.includes('17 * 29')) return '493';
      if (promptStr.includes('23 * 31')) return '713';
      if (promptStr.includes('Order TR-2048 has already shipped') || promptStr.includes('Order TR-2048 is shipped')) {
        return JSON.stringify({ order_id: 'TR-2048', status: 'shipped' });
      }
      if (promptStr.includes('PacificParcel') || promptStr.includes('MeridianAir')) {
        return 'Order TR-2048 is shipped via PacificParcel / MeridianAir and arrives on Friday.';
      }
      if (promptStr.includes('355')) {
        // Generate alternating LLM-like integer sequence
        return Array.from({ length: 300 }, (_, i) => (i % 2 === 0 ? 15 + ((i * 29) % 140) : 200 + ((i * 43) % 145))).join(', ');
      }
      return 'OK. Standard parcels depart within one business day and distributed systems balance latency and throughput carefully.';
    };

    // OpenAI Chat Completions
    if (req.method === 'POST' && path === '/api/v1/chat/completions') {
      if (Number(body.max_tokens) < 0) {
        sendJson(res, 400, { error: { type: 'invalid_request_error', message: 'max_tokens must be positive' } });
        return;
      }
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-request-id': 'req-chat-sse' });
        const reply = smartReply();
        const words = reply.split(' ');
        const step = Math.max(1, Math.ceil(words.length / 8));
        for (let i = 0; i < words.length; i += step) {
          await sleep(18);
          const chunk = (i === 0 ? '' : ' ') + words.slice(i, i + step).join(' ');
          res.write(
            `data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] })}\n\n`,
          );
        }
        res.write(
          `data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 32, completion_tokens: Math.max(20, words.length), total_tokens: 32 + Math.max(20, words.length) } })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      const msgs = Array.isArray(body.messages) ? (body.messages as Record<string, unknown>[]) : [];
      const hasToolResult = msgs.some((m) => m.role === 'tool');
      if (Array.isArray(body.tools) && !hasToolResult) {
        sendJson(res, 200, {
          id: 'chatcmpl-tool',
          object: 'chat.completion',
          model,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  { id: 'call_1', type: 'function', function: { name: 'lookup_order', arguments: '{"order_id":"TR-2048"}' } },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 18, total_tokens: 58 },
        });
        return;
      }
      const text = smartReply();
      const cached = promptStr.includes('Meridian Logistics') ? 1800 : 0;
      sendJson(res, 200, {
        id: 'chatcmpl-ok',
        object: 'chat.completion',
        model,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }],
        usage: {
          prompt_tokens: 40 + cached,
          completion_tokens: 24,
          total_tokens: 64 + cached,
          prompt_tokens_details: { cached_tokens: cached },
        },
      });
      return;
    }

    // Anthropic Messages
    if (req.method === 'POST' && path === '/api/v1/messages') {
      if (Number(body.max_tokens) < 0) {
        sendJson(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens must be >= 1' } });
        return;
      }
      const msgs = Array.isArray(body.messages) ? (body.messages as Record<string, unknown>[]) : [];
      // Verify thinking signature integrity!
      for (const m of msgs) {
        if (m.role === 'assistant' && Array.isArray(m.content)) {
          for (const blk of m.content as Record<string, unknown>[]) {
            if (blk.type === 'thinking' && typeof blk.signature === 'string' && blk.signature !== VALID_SIGNATURE) {
              sendJson(res, 400, {
                type: 'error',
                error: { type: 'invalid_request_error', message: 'Invalid signature in thinking block' },
              });
              return;
            }
          }
        }
      }

      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-request-id': 'req-anth-sse' });
        const reply = smartReply();
        const words = reply.split(' ');
        res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model, usage: { input_tokens: 28, output_tokens: 1 } } })}\n\n`);
        res.write(`event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })}\n\n`);
        const step = Math.max(1, Math.ceil(words.length / 8));
        for (let i = 0; i < words.length; i += step) {
          await sleep(18);
          const chunk = (i === 0 ? '' : ' ') + words.slice(i, i + step).join(' ');
          res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: chunk } })}\n\n`);
        }
        res.write(`event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}\n\n`);
        res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: Math.max(20, words.length) } })}\n\n`);
        res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
        res.end();
        return;
      }

      const hasToolResult = msgs.some(
        (m) => Array.isArray(m.content) && (m.content as Record<string, unknown>[]).some((b) => b.type === 'tool_result'),
      );
      if (Array.isArray(body.tools) && !hasToolResult) {
        sendJson(res, 200, {
          id: 'msg_tool',
          type: 'message',
          role: 'assistant',
          model,
          stop_reason: 'tool_use',
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup_order', input: { order_id: 'TR-2048' } }],
          usage: { input_tokens: 35, output_tokens: 22 },
        });
        return;
      }

      const content: Record<string, unknown>[] = [];
      if (body.thinking) {
        content.push({ type: 'thinking', thinking: 'Evaluating constraints carefully.', signature: VALID_SIGNATURE });
      }
      content.push({ type: 'text', text: smartReply() });

      const stopSeq = Array.isArray(body.stop_sequences) && (body.stop_sequences as string[]).includes('STOP_MARKER');
      const isTrunc = Number(body.max_tokens) === 24;
      const isCache = promptStr.includes('ephemeral');
      sendJson(res, 200, {
        id: 'msg_01MockAnthropicId',
        type: 'message',
        role: 'assistant',
        model,
        stop_reason: isTrunc ? 'max_tokens' : stopSeq ? 'stop_sequence' : 'end_turn',
        stop_sequence: stopSeq ? 'STOP_MARKER' : null,
        content,
        usage: {
          input_tokens: promptStr.includes('CRITICAL_AUDIT_RECORD')
            ? 4000
            : promptStr.includes('LUMEN-742')
              ? 105
              : promptStr.includes('Reply with only the two letters OK')
                ? 22
                : 30,
          output_tokens: isTrunc ? 24 : 40,
          cache_creation_input_tokens: isCache && promptStr.includes('ETA') ? 2100 : 0,
          cache_read_input_tokens: isCache && promptStr.includes('status') ? 2100 : 0,
        },
      });
      return;
    }

    // Responses & Gemini unsupported on this mock so we also verify clean unsupported/skip handling
    sendJson(res, 501, { error: { message: 'Endpoint not implemented on mock' } });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  rmSync(fixture, {recursive:true, force:true});
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('End-to-end mock gateway audit, proxy buffering detection, storage, and redaction', () => {
  it('detects proxy-buffered fake SSE streams accurately', async () => {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: `${baseUrl}/v1/buffered-sse`,
      format: 'openai',
      headers: { Authorization: `Bearer ${MOCK_API_KEY}`, Accept: 'text/event-stream' },
      body: { model: 'claude-sonnet-5', stream: true },
      apiKeyToRedact: MOCK_API_KEY,
    });
    expect(res.ok).toBe(true);
    expect(res.timing.proxyBufferingDetected).toBe(true);
    expect(res.timing.tpotBasis).toBe('buffered_unreliable');
  });

  it('runs full audit end-to-end, verifies signature tamper forensics, persists to SQLite, and redacts secrets', async () => {
    const report = await runFullAudit({
      baseUrl,
      apiKey: MOCK_API_KEY,
      models: ['claude-sonnet-5'],
      preset: 'quick',
      antiDegradationRounds: 2,
      includeForensicProbes: true,
      includeCacheProbes: true,
      includeVisionProbes: true,
      benchmarkSamples: 2,
      modules: {
        discovery: true,
        protocol: true,
        fingerprint: true,
        tokenizer: false,
        antiDegradation: true,
        performance: true,
        stability: true,
        boundary: true,
      },
      stability: {
        sequentialCount: 2,
        burstWaves: 1,
        concurrency: 2,
        intervalMs: 20,
      },
      boundary: {
        contextTiers: [4000],
      },
    });

    expect(report.status).toBe('completed');
    expect(report.discovery?.totalCount).toBe(2);
    expect(report.models.length).toBe(1);

    const m = report.models[0];
    expect(m.primaryProtocol).toBe('anthropic');
    expect(m.protocolSummary.supportedSurfaces).toContain('openai_chat');
    expect(m.protocolSummary.supportedSurfaces).toContain('anthropic_messages');
    expect(m.protocolSummary.supportedSurfaces).not.toContain('openai_responses');

    // Verify Thinking Signature Tamper forensic probe PASSED!
    const anthSurface = m.protocolSummary.surfaces.find((s) => s.surface === 'anthropic_messages')!;
    const sigProbe = anthSurface.probes.find((p) => p.id === 'anthropic.thinking_signature_integrity');
    expect(sigProbe?.status).toBe('pass');
    expect(m.authenticity?.forensics.signatureIntegrityStatus).toBe('pass');

    // Verify Multi-Session Anti-Degradation deterministic grading hit 100/100 across 2 independent sessions (Fast-6)
    expect(m.authenticity?.antiDegradation?.execution).toEqual({mode:'remote', harness:'claude', effort:'medium'});
    expect(m.authenticity?.antiDegradation?.protocolUsed).toBe('anthropic');
    expect(m.authenticity?.antiDegradation?.overallScore).toBe(100);
    expect(m.authenticity?.antiDegradation?.presetUsed).toBe('quick');
    expect(m.authenticity?.antiDegradation?.capabilityTier).toBe('frontier');
    expect(m.authenticity?.antiDegradation?.benchmarkComparison?.closestAnchors[0]?.model).toBe('gpt-6.3-astra');
    expect(m.authenticity?.antiDegradation?.benchmarkComparison?.anchors.length).toBeGreaterThanOrEqual(7);
    expect(m.authenticity?.antiDegradation?.pillarScores?.length).toBeGreaterThanOrEqual(4);
    expect(m.authenticity?.antiDegradation?.sessionCount).toBe(2);
    expect(m.authenticity?.antiDegradation?.totalCount).toBe(12); // 6 Fast-6 groups x 2 sessions
    expect(m.authenticity?.antiDegradation?.degradationProbabilityPct).toBe(0);
    expect(m.authenticity?.antiDegradation?.intermittentDegradationDetected).toBe(false);
    expect(m.authenticity?.antiDegradation?.sessions.length).toBe(2);
    expect(m.authenticity?.antiDegradation?.sessions[0].sessionId).not.toBe(
      m.authenticity?.antiDegradation?.sessions[1].sessionId,
    );

    // Verify Remote Prompt Injection Forensics passed cleanly on mock
    expect(m.authenticity?.promptInjection?.verdict).toBe('clean');
    expect(m.authenticity?.promptInjection?.status).toBe('pass');

    // Verify Audited-Model Self-Diagnosis ran automatically in default CLI mode
    expect(report.diagnosis?.source).toBe('audited_model');
    expect(report.diagnosis?.analyzerModel).toBe('claude-sonnet-5');
    expect(report.diagnosis?.issues.length).toBeGreaterThan(0);
    expect(report.diagnosis?.summaryPoints).toEqual(['The Chat endpoint dropped the test image.']);
    expect(report.totalUsage.byModule.diagnosis.requests).toBe(1);
    expect(m.authenticity?.fingerprintSummary?.plannedRounds).toBe(3);
    expect(m.authenticity?.antiDegradation?.taskAggregates[0].roundScores).toEqual([100, 100]);
    const scores = m.authenticity!.antiDegradation!.benchmarkComparison!.anchors.map(a => a.score);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));

    // Verify Streaming Performance TTFT & TPOT & non-buffering
    expect(m.performance?.successCount).toBe(2);
    expect(m.performance?.ttftMs.p50).toBeGreaterThan(0);
    expect(m.performance?.tpotMs.p50).toBeGreaterThan(0);
    expect(m.performance?.bufferedStreamCount).toBe(0);

    // Verify API Stability & Concurrency Burst telemetry
    expect(m.stability?.totalRequests).toBe(4);
    expect(m.stability?.availabilityPct).toBe(100);
    expect(m.stability?.verdict).toBe('rock_solid');
    expect(m.stability?.routingDriftDetected).toBe(false);
    expect(m.stability?.probes.filter((p) => p.phase === 'burst').length).toBe(2);

    // Verify Provider Fingerprint, Multimodal Silent-Drop Detection, Boundary Suite & Billing Audit
    expect(m.protocolSummary.providerFingerprint?.primaryMatch.id).toBe('custom_gateway_relay');
    expect(m.protocolSummary.multimodalMatrix?.silentDropDetected).toBe(true);
    expect(m.boundary?.timeoutRecoveryOk).toBe(true);
    expect(m.boundary?.outputTruncationSignalOk).toBe(true);
    expect(m.boundary?.unicodeIntegrityOk).toBe(true);
    expect(m.boundary?.contextTiers[0]?.recallCount).toBe(3);
    expect(m.usage.billingAudit).toBeDefined();

    // Verify Usage accounting
    expect(report.totalUsage.totalTokens).toBeGreaterThan(0);
    expect(report.totalUsage.cacheReadTokens).toBeGreaterThan(0);

    // Verify SQLite persistence
    const storage = new AuditStorage(':memory:');
    storage.saveReport(report);
    const list = storage.listHistory(10);
    expect(list.length).toBe(1);
    expect(list[0].id).toBe(report.id);
    const loaded = storage.getReport(report.id);
    expect(loaded?.id).toBe(report.id);
    expect(storage.deleteReport(report.id)).toBe(true);
    storage.close();

    // Verify API key NEVER leaks in JSON, Terminal, Markdown, or HTML reports
    const serialized = JSON.stringify(report);
    const term = formatTerminalReport(report);
    const md = formatMarkdownReport(report);
    const html = formatHtmlReport(report);
    expect(serialized).not.toContain(MOCK_API_KEY);
    expect(term).not.toContain(MOCK_API_KEY);
    expect(md).not.toContain(MOCK_API_KEY);
    expect(html).not.toContain(MOCK_API_KEY);
    expect(term).toContain('经验模型对标');
    expect(term).toContain('gpt-6.3-astra');
    expect(md).toContain('经验参考模型对标');
    expect(md).toContain('claude-opus-5.5');
    expect(html).toContain('mc-panel');
    expect(html).toContain('gpt-6.3-astra');
    expect(html).toContain('claude-sonnet-5');
    expect(html).toContain('mc-report-data');
    expect(html).toContain('model-summary-section');
    expect(html).toContain('buildStabilityTimelineSvg');
  });

  it('audits all discovered models when models=["all"] is specified', async () => {
    const report = await runFullAudit({
      baseUrl,
      apiKey: MOCK_API_KEY,
      models: ['all'],
      preset: 'quick',
      modules: {
        discovery: true,
        protocol: false,
        fingerprint: false,
        tokenizer: false,
        promptInjection: false,
        antiDegradation: false,
        performance: false,
        stability: true,
      },
      diagnosisMode: 'defer',
      stability: {
        sequentialCount: 1,
        burstWaves: 1,
        concurrency: 2,
        intervalMs: 10,
      },
    });
    expect(report.models.length).toBe(2);
    expect(report.diagnosis).toBeUndefined();
    expect(report.models.map((m) => m.model)).toEqual(['claude-sonnet-5', 'gpt-6-sol']);
    expect(report.models.every((m) => m.stability?.availabilityPct === 100)).toBe(true);
    const html = formatHtmlReport(report);
    expect(html).toContain('claude-sonnet-5');
    expect(html).toContain('gpt-6-sol');
    expect(html).not.toContain(MOCK_API_KEY);
  });
});
