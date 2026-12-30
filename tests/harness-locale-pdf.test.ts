import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectSystemLocale } from '../src/core/locale.js';
import { siblingPdfPath } from '../src/core/paths.js';
import {
  HarnessPreflightError,
  discoverHarnessModels,
  executeHarnessPrompt,
  normalizeHarnessName,
  preflightHarness,
} from '../src/core/harness/runner.js';
import { runFullAudit } from '../src/core/auditor.js';
import { runHarnessCapabilitySuite } from '../src/core/harness/suite.js';
import { formatHtmlReport } from '../src/core/reporters.js';

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mc-harness-test-'));
  tmpDirs.push(dir);
  return dir;
}

function writeExecutable(dir: string, name: string, scriptBody: string): string {
  const filePath = path.join(dir, name);
  writeFileSync(filePath, scriptBody, 'utf8');
  chmodSync(filePath, 0o755);
  return filePath;
}

const savedEnv: Record<string, string | undefined> = {};
function setEnvTemp(key: string, value: string | undefined) {
  if (!(key in savedEnv)) savedEnv[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const k of Object.keys(savedEnv)) delete savedEnv[k];
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Local language auto-detection (zh / en)', () => {
  it('defaults to zh on Chinese locales and en on all non-Chinese locales', () => {
    expect(detectSystemLocale(undefined, { LANG: 'zh_CN.UTF-8' }, null)).toBe('zh');
    expect(detectSystemLocale(undefined, { LC_ALL: 'zh_TW.UTF-8' }, null)).toBe('zh');
    expect(detectSystemLocale(undefined, { LANG: 'en_US.UTF-8' }, null)).toBe('en');
    expect(detectSystemLocale(undefined, { LANG: 'ja_JP.UTF-8' }, null)).toBe('en');
    expect(detectSystemLocale(undefined, { LANG: 'de_DE.UTF-8' }, null)).toBe('en');
  });

  it('skips POSIX C/C.UTF-8 env values and uses macOS AppleLanguages fallback', () => {
    expect(detectSystemLocale(undefined, { LANG: 'C.UTF-8' }, 'zh-Hans-CN')).toBe('zh');
    expect(detectSystemLocale(undefined, { LANG: 'POSIX' }, 'en-US')).toBe('en');
    expect(detectSystemLocale(undefined, { LANG: 'C' }, 'fr-FR')).toBe('en');
  });

  it('honors explicit override and MODEL_CHECK_LANG env var', () => {
    expect(detectSystemLocale('en', { LANG: 'zh_CN.UTF-8' }, 'zh-Hans-CN')).toBe('en');
    expect(detectSystemLocale('zh', { LANG: 'en_US.UTF-8' }, 'en-US')).toBe('zh');
    expect(detectSystemLocale('auto', { MODEL_CHECK_LANG: 'en', LANG: 'zh_CN.UTF-8' }, 'zh-Hans-CN')).toBe('en');
    expect(detectSystemLocale('auto', { MODEL_CHECK_LANG: 'zh-CN', LANG: 'en_US.UTF-8' }, 'en-US')).toBe('zh');
  });
});

describe('Sibling PDF path helper', () => {
  it('derives sibling .pdf path for HTML outputs', () => {
    expect(siblingPdfPath('/tmp/reports/audit.html')).toBe('/tmp/reports/audit.pdf');
    expect(siblingPdfPath('/tmp/reports/audit.HTM')).toBe('/tmp/reports/audit.pdf');
    expect(siblingPdfPath('/tmp/reports/audit')).toBe('/tmp/reports/audit.pdf');
  });
});

describe('Local CLI Harness fail-fast preflight & execution', () => {
  it('normalizes harness aliases cleanly', () => {
    expect(normalizeHarnessName('claude')).toBe('claude');
    expect(normalizeHarnessName('claude-code')).toBe('claude');
    expect(normalizeHarnessName('Claude Code')).toBe('claude');
    expect(normalizeHarnessName('agy')).toBe('agy');
    expect(normalizeHarnessName('antigravity')).toBe('agy');
    expect(normalizeHarnessName('codex')).toBe('codex');
    expect(normalizeHarnessName('openai-codex')).toBe('codex');
    expect(normalizeHarnessName(undefined)).toBeUndefined();
    expect(() => normalizeHarnessName('unknown')).toThrow(/Unsupported local harness/i);
  });

  it('discovers tab-separated agy models and probes the selected effort without double-counting thinking', async () => {
    const agy = writeExecutable(makeTempDir(), 'agy', `#!/usr/bin/env node
const args = process.argv.slice(2);
const emit = x => console.log(JSON.stringify(x));
if (args[0] === '--version') console.log('1.6.4');
else if (args[0] === 'usage') emit({status:'SUCCESS'});
else if (args[0] === 'models') console.log('Fetching available models...\\ngemini-4-neon-medium\\tGemini Neon (Medium)\\ngemini-4-carbon-low  Gemini Carbon (Low)');
else {
  const effort = args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined;
  if (effort && effort !== 'medium') process.exit(1);
  const usage = {input_tokens:100,output_tokens:40,thinking_tokens:30,total_tokens:140};
  emit({event:'result',result:{status:'SUCCESS',response:effort === 'medium' ? '493' : 'OK',usage}});
}
`);
    setEnvTemp('MODEL_CHECK_AGY_BIN', agy);
    const { preflight, discovery } = await discoverHarnessModels('agy');
    expect(discovery.models.map(m => m.id)).toEqual(['gemini-4-neon-medium', 'gemini-4-carbon-low']);
    const suite = await runHarnessCapabilitySuite({
      harness: 'agy', model: discovery.models[0].id, preflight, preset: 'standard', locale: 'zh',
    });
    const probe = suite.surface.probes.find(p => p.id === 'harness.reasoning_effort');
    expect(probe?.status).toBe('pass');
    expect(probe?.turns[0].usage).toMatchObject({
      totalTokens: 140, outputTokens: 40, reasoningTokens: 30, visibleOutputTokens: 10, totalArithmeticMatches: true,
    });
  });

  it('preserves separate agy thinking counters and ignores zeroed error usage', async () => {
    const binaryPath = writeExecutable(makeTempDir(), 'agy', `#!/usr/bin/env node
const fail = process.argv.includes('zero');
const usage = fail ? {input_tokens:0,output_tokens:0,total_tokens:0} :
  {input_tokens:100,output_tokens:40,thinking_tokens:30,total_tokens:170};
console.log(JSON.stringify({event:'result',result:{status:fail?'ERROR':'SUCCESS',response:'test',usage}}));
`);
    const options = { harness: 'agy' as const, binaryPath };
    expect((await executeHarnessPrompt({ ...options, prompt: 'separate' })).usage).toMatchObject({
      totalTokens: 170, outputTokens: 70, reasoningTokens: 30, visibleOutputTokens: 40, totalArithmeticMatches: true,
    });
    expect((await executeHarnessPrompt({ ...options, prompt: 'zero' })).usage.reportedUsagePresent).toBe(false);
  });

  it('fails immediately on unauthenticated claude harness without running any probe', async () => {
    const dir = makeTempDir();
    const probeMarker = path.join(dir, 'probe-called.flag');
    const fakeClaude = writeExecutable(
      dir,
      'claude',
      `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.0.0-mock'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: false, authMethod: 'none' }));
  process.exit(1);
}
fs.writeFileSync(${JSON.stringify(probeMarker)}, 'called');
process.exit(0);
`,
    );
    setEnvTemp('MODEL_CHECK_CLAUDE_BIN', fakeClaude);

    const pre = await preflightHarness('claude', { locale: 'en' });
    expect(pre.authenticated).toBe(false);
    expect(pre.error).toMatch(/not authenticated/i);

    await expect(
      runFullAudit({
        harness: 'claude',
        locale: 'en',
        models: ['claude-sonnet-4-6'],
        preset: 'quick',
      }),
    ).rejects.toBeInstanceOf(HarnessPreflightError);

    // Ensure fail-fast: zero prompt invocations occurred
    const fs = await import('node:fs');
    expect(fs.existsSync(probeMarker)).toBe(false);
  });

  it('fails immediately on unauthenticated codex and agy harnesses', async () => {
    const dir = makeTempDir();
    const fakeCodex = writeExecutable(
      dir,
      'codex',
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli 0.1.0'); process.exit(0); }
if (args[0] === 'login' && args[1] === 'status') { console.log('Not logged in'); process.exit(1); }
process.exit(1);
`,
    );
    const fakeAgy = writeExecutable(
      dir,
      'agy',
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('agy 1.0.0'); process.exit(0); }
if (args[0] === 'usage') { console.log(JSON.stringify({ status: 'ERROR', response: 'Sign in required' })); process.exit(1); }
process.exit(1);
`,
    );
    setEnvTemp('MODEL_CHECK_CODEX_BIN', fakeCodex);
    setEnvTemp('MODEL_CHECK_AGY_BIN', fakeAgy);

    const codexPre = await preflightHarness('codex', { locale: 'zh' });
    expect(codexPre.authenticated).toBe(false);
    expect(codexPre.error).toContain('Codex CLI');

    const agyPre = await preflightHarness('agy', { locale: 'zh' });
    expect(agyPre.authenticated).toBe(false);
    expect(agyPre.error).toContain('AGY CLI');
  });

  it('allows continued CLI progress past the first deadline but expires on repeated snapshots', async () => {
    const binaryPath = writeExecutable(makeTempDir(), 'codex', `#!/usr/bin/env node
const emit = (text) => console.log(JSON.stringify({type:'item.updated', item:{id:'m', type:'agent_message', text}}));
let n = 0;
const timer = setInterval(() => {
  n++;
  emit(process.argv.includes('stuck') ? 'a' : 'a'.repeat(n));
  if (n === 10) {
    clearInterval(timer);
    console.log(JSON.stringify({type:'turn.completed'}));
  }
}, 80);`);
    const settings = {harness:'codex' as const, binaryPath, prompt:'test', timeoutMs:600, idleTimeoutMs:350};
    const healthy = await executeHarnessPrompt({...settings, model:'healthy'});
    expect(healthy.ok).toBe(true);
    expect(healthy.text).toBe('aaaaaaaaaa');
    const stuck = await executeHarnessPrompt({...settings, model:'stuck'});
    expect(stuck.errorCategory).toBe('timeout');
    expect(stuck.error).toMatch(/idle timeout/);
  });

  it('accepts a Codex reconnect only on a completed turn with a clean exit', async () => {
    const binaryPath = writeExecutable(makeTempDir(), 'codex', `#!/usr/bin/env node
const mode = process.argv[process.argv.indexOf('-m') + 1];
const emit = event => console.log(JSON.stringify(event));
emit({type:'error', message:'Reconnecting... 1/5 (stream disconnected before completion)'});
emit({type:'error', error:{message:'Reconnecting... 2/5 (IO error)'}});
emit({type:'item.completed', item:{type:'agent_message', id:'m', text:'answer'}});
if (mode === 'fatal') emit({type:'error', message:'Unauthorized'});
if (mode === 'failed') emit({type:'turn.failed', error:{message:'Rate limit'}});
else if (mode !== 'partial') emit({type:'turn.completed', usage:{output_tokens:3}});
if (mode === 'exit') process.exitCode = 1;
`);
    const run = (model: string) => executeHarnessPrompt({ harness: 'codex', model, binaryPath, prompt: 'test' });
    const recovered = await run('recovered');
    expect(recovered).toMatchObject({ ok: true, text: 'answer', finishReason: 'stop', usage: { outputTokens: 3 } });
    expect(recovered.error).toBeUndefined();
    expect(recovered.sseEventTypes).toContain('error');
    expect(await run('partial')).toMatchObject({ ok: false, errorCategory: 'network' });
    expect(await run('failed')).toMatchObject({ ok: false, errorCategory: 'http_429' });
    expect(await run('fatal')).toMatchObject({ ok: false, error: 'Unauthorized' });
    expect(await run('exit')).toMatchObject({ ok: false, error: expect.stringContaining('exited with code 1') });
  });

  it('keeps a Claude request alive when only cumulative thinking tokens increase', async () => {
    const binaryPath = writeExecutable(makeTempDir(), 'claude', `#!/usr/bin/env node
const emit = event => console.log(JSON.stringify({type:'stream_event', event}));
emit({type:'message_start', message:{usage:{output_tokens:1}}});
let count = 0;
const timer = setInterval(() => {
  count++;
  emit({type:'message_delta', usage:{output_tokens:1, output_tokens_details:{thinking_tokens:count * 100}}});
  if (count === 12) {
    clearInterval(timer);
    console.log(JSON.stringify({type:'result', result:'answer'}));
  }
}, 100);
`);
    const response = await executeHarnessPrompt({
      harness: 'claude', binaryPath, prompt: 'test', timeoutMs: 1000, idleTimeoutMs: 400,
    });
    expect(response).toMatchObject({ ok: true, text: 'answer', usage: { reasoningTokens: 1200 } });
    expect(response.timing.ttftMs).toBeGreaterThan(1000);
    expect(response.timing.contentChunkCount).toBe(1);
  });

  it('runs full local harness audit end-to-end with authenticated mock claude CLI and generates bilingual & print-mode HTML', async () => {
    const dir = makeTempDir();
    const fakeClaude = writeExecutable(
      dir,
      'claude',
      `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.1.100 (Claude Code Mock)'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' }));
  process.exit(0);
}
const prompt = fs.readFileSync(0, 'utf8');
const hasSchema = args.includes('--json-schema');
let model = 'claude-sonnet-4-6';
const mIdx = args.indexOf('--model');
if (mIdx >= 0 && args[mIdx + 1]) model = args[mIdx + 1];

let text = 'HARNESS_OK';
if (hasSchema) {
  text = JSON.stringify({ order_id: 'TR-2048', status: 'shipped' });
} else if (/executiveSummary/.test(prompt) && /overallRisk/.test(prompt)) {
  text = JSON.stringify({
    executiveSummary: '本地 Claude Code Harness 各项核心能力正常，未发现高危异常。',
    overallRisk: 'low',
    issues: [],
    modelHighlights: [{ model, readiness: 'production_ready', recommendedProtocol: 'harness', summary: '状态良好' }],
    keyRecommendations: ['可直接用于日常开发任务']
  });
} else if (/KILO-942/i.test(prompt)) {
  text = '[HARNESS_OK] Confirmed ticket KILO-942.';
} else if (/HARNESS_OK/i.test(prompt)) {
  text = 'HARNESS_OK';
} else if (/17\\s*\\*\\s*29/i.test(prompt)) {
  text = '493';
} else if (/random|number|digits|100/i.test(prompt)) {
  text = '42, 17, 83, 29, 64, 11, 95, 38, 72, 50';
} else {
  text = 'Mock streaming response token-a token-b token-c token-d.';
}

console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-mock-1', model }));
console.log(JSON.stringify({
  type: 'stream_event',
  event: { type: 'message_start', message: { id: 'msg_01mock', model, usage: { input_tokens: 18, output_tokens: 0 } } }
}));
const mid = Math.max(1, Math.floor(text.length / 2));
console.log(JSON.stringify({
  type: 'stream_event',
  event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(0, mid) } }
}));
console.log(JSON.stringify({
  type: 'stream_event',
  event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(mid) } }
}));
console.log(JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: text,
  ttft_stream_ms: 42,
  usage: { input_tokens: 18, output_tokens: 14, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: { [model]: { inputTokens: 18, outputTokens: 14 } }
}));
`,
    );
    setEnvTemp('MODEL_CHECK_CLAUDE_BIN', fakeClaude);

    const disc = await discoverHarnessModels('claude', { locale: 'zh' });
    expect(disc.preflight.authenticated).toBe(true);
    expect(disc.discovery.models.length).toBeGreaterThan(0);

    const direct = await executeHarnessPrompt({
      harness: 'claude',
      model: 'claude-sonnet-4-6',
      prompt: 'Reply HARNESS_OK',
    });
    expect(direct.ok).toBe(true);
    expect(direct.text).toContain('HARNESS_OK');
    expect(direct.usage.inputTokens).toBe(18);
    expect(direct.usage.outputTokens).toBe(14);

    const report = await runFullAudit({
      harness: 'claude',
      locale: 'zh',
      models: ['claude-sonnet-4-6'],
      preset: 'quick',
      benchmarkSamples: 2,
      stability: { sequentialProbes: 1, burstWaves: 1, concurrency: 2, waveIntervalMs: 50 },
      modules: {
        discovery: true,
        protocol: true,
        fingerprint: false,
        tokenizer: false,
        promptInjection: true,
        antiDegradation: false,
        performance: true,
        stability: true,
        boundary: false,
      },
    });

    expect(report.targetMode).toBe('harness');
    expect(report.harness).toBe('claude');
    expect(report.harnessPreflight?.authenticated).toBe(true);
    expect(report.locale).toBe('zh');
    expect(report.models).toHaveLength(1);
    const m = report.models[0];
    expect(m.primaryProtocol).toBe('harness');
    expect(m.authenticity?.promptInjection?.verdict).toBe('harness_expected');
    expect(report.diagnosis?.source).toBe('audited_model');
    expect(report.diagnosis?.overallRisk).toBe('low');
    expect(m.protocolSummary.surfaces[0]?.surface).toBe('harness');
    expect(m.protocolSummary.surfaces[0]?.passed).toBeGreaterThanOrEqual(4);
    expect(m.performance?.sampleCount).toBe(2);
    expect(m.stability?.availabilityPct).toBe(100);

    // Interactive Chinese HTML
    const htmlZh = formatHtmlReport(report, { locale: 'zh' });
    expect(htmlZh).toContain('<html lang="zh-CN" data-theme="light" data-locale="zh" data-print-mode="0">');
    expect(htmlZh).toContain('ModelCheck 审计报告');
    expect(htmlZh).toContain('Claude Code');
    expect(htmlZh).toContain('harness://claude');

    // Interactive English HTML
    const htmlEn = formatHtmlReport(report, { locale: 'en' });
    expect(htmlEn).toContain('<html lang="en" data-theme="light" data-locale="en" data-print-mode="0">');
    expect(htmlEn).toContain('ModelCheck Audit Report');
    expect(htmlEn).toContain('LLM Quality & Authenticity Audit Report');

    // A4 Print-mode HTML (all tabs & details expanded)
    const htmlPrint = formatHtmlReport(report, { locale: 'zh', printMode: true });
    expect(htmlPrint).toContain('data-print-mode="1"');
    expect(htmlPrint).toContain('@page');
    expect(htmlPrint).toContain('size: A4 portrait');
    expect(htmlPrint).toContain('panel-banner-title');
    expect(htmlPrint).toContain('probe-detail-row.print-open');
  });
});
