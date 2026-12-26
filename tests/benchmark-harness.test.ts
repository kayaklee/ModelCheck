import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runFullAudit } from '../src/core/auditor.js';
import { benchmarkHarness, prepareBenchmarkProcess } from '../src/core/harness/benchmark.js';
import { executeHarnessPrompt } from '../src/core/harness/runner.js';
import { runAntiDegradationSuite } from '../src/core/intelligence/anti-degradation.js';
import { formatMarkdownReport, formatTerminalReport } from '../src/core/reporters.js';

const remote = { mode:'remote', baseUrl:'https://gateway.invalid/prefix/v1', apiKey:'sk-remote-credential' } as const;
const roots: string[] = [];
function fixture(script: string) {
  const root = mkdtempSync(join(tmpdir(), 'mc-benchmark-test-'));
  roots.push(root);
  const file = join(root, 'runner');
  writeFileSync(file, '#!/usr/bin/env node\n' + script, {mode:0o700});
  return file;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, {recursive:true, force:true});
});

describe('official CLI capability execution', () => {
  it.each([
    ['openai/gpt-6.3-astra', 'codex'], ['tmp-gpt-5.4', 'codex'], ['o4-mini', 'codex'],
    ['anthropic/claude-opus-5-6', 'claude'], ['google/gemini-4-neon', 'agy'],
    ['gemma-3', undefined], ['deepseek-v4', undefined], ['default', undefined],
  ])('routes %s by model ID', (id, expected) => {
    expect(benchmarkHarness(id!)).toBe(expected);
  });

  it.each(['codex', 'claude', 'agy'] as const)('pins local %s to medium and keeps its login', async harness => {
    vi.stubEnv('MC_LOCAL_TEST', 'logged-in');
    const binaryPath = fixture(`
      const args = process.argv.slice(2);
      const prompt = require('node:fs').readFileSync(0,'utf8');
      const result = JSON.stringify({ args, prompt, cwd:process.cwd(), login:process.env.MC_LOCAL_TEST });
      const emit = o => console.log(JSON.stringify(o));
      if (args.includes('exec')) {
        emit({type:'item.completed',item:{type:'agent_message',id:'a',text:'Working…'}});
        emit({type:'item.completed',item:{type:'agent_message',id:'b',text:result}});
        emit({type:'turn.completed'});
      } else if (args.includes('--input-format')) {
        emit({event:'step_update',step_update:{step_type:'agent_response',text_delta:'Working…'}});
        emit({event:'result',result:{status:'SUCCESS',response:result}});
      } else {
        emit({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'Working…'}}});
        emit({type:'result',result});
      }
    `);
    const res = await executeHarnessPrompt({harness, binaryPath, benchmark:{mode:'local'},
      effort:'max', prompt:'question', model:'default'});
    expect(res.ok).toBe(true);
    const {args, prompt, cwd, login} = JSON.parse(res.text);
    expect(login).toBe('logged-in');
    expect(existsSync(cwd)).toBe(false);
    expect(args.join(' ')).not.toContain('max');
    if (harness === 'codex') expect(args).toContain('model_reasoning_effort="medium"');
    else expect(args[args.indexOf('--effort') + 1]).toBe('medium');
    expect(harness === 'agy' ? JSON.parse(prompt).message.content : prompt).toBe('question');
  });

  it('isolates simultaneous remote logins, temporary files and headers', () => {
    vi.stubEnv('OPENAI_API_KEY','local-subscription');
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN','local-account');
    vi.stubEnv('JENKINS_SECRET','private');
    const extraHeaders = { 'X-Tenant':'secret-header' };
    const codex = prepareBenchmarkProcess('codex', {...remote, extraHeaders}, 900000);
    const claude = prepareBenchmarkProcess('claude', {...remote, extraHeaders}, 600000);
    const agy = prepareBenchmarkProcess('agy', remote, 600000);
    const processes = [codex, claude, agy];
    try {
      expect(new Set(processes.map(p => p.env.HOME)).size).toBe(3);
      for (const {env, extraArgs} of processes) {
        expect(env.OPENAI_API_KEY).toBeUndefined();
        expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
        expect(env.JENKINS_SECRET).toBeUndefined();
        expect(env.HOME).not.toBe(process.env.HOME);
        expect(extraArgs.join(' ')).not.toContain(remote.apiKey);
      }
      const config = readFileSync(join(codex.env.CODEX_HOME!, 'config.toml'),'utf8');
      expect(config).toContain(remote.baseUrl);
      expect(config).toContain('wire_api = "responses"');
      expect(config).not.toContain(remote.apiKey);
      expect(config).not.toContain('secret-header');
      expect(codex.env.MODEL_CHECK_HEADER_0).toBe('secret-header');
      expect(codex.env.MODEL_CHECK_PROVIDER_KEY).toBe(remote.apiKey);
      expect(claude.env.ANTHROPIC_CUSTOM_HEADERS).toBe('X-Tenant: secret-header');
      expect(claude.env.ANTHROPIC_BASE_URL).toBe('https://gateway.invalid/prefix');
      expect(claude.env.ANTHROPIC_API_KEY).toBe(remote.apiKey);
      expect(claude.extraArgs).toContain('--bare');
      expect(agy.env.GOOGLE_GEMINI_BASE_URL).toBe(claude.env.ANTHROPIC_BASE_URL);
      expect(agy.env.GEMINI_API_KEY).toBe(remote.apiKey);
      expect(JSON.parse(readFileSync(join(agy.env.HOME!,'.gemini/antigravity-cli/settings.json'),'utf8'))).toMatchObject({modelProvider:'gemini'});
      expect(() => prepareBenchmarkProcess('agy', {...remote, extraHeaders}, 1000)).toThrow(/headers/);
    } finally {
      for (const p of processes) p.cleanup();
    }
    expect(processes.every(p => !existsSync(p.env.HOME!))).toBe(true);
  });

  it.each(['unsupported-model', 'gpt-test'])('keeps %s ungraded when a CLI cannot run', async model => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('MODEL_CHECK_CODEX_BIN', join(tmpdir(),'missing-model-check-binary'));
    const report = await runFullAudit({...remote, models:[model], preset:'quick', diagnosisMode:'none', locale:'en',
      modules:{discovery:false, protocol:false, performance:false, tokenizer:false, fingerprint:false,
        stability:false, boundary:false, promptInjection:false, antiDegradation:true}});
    const suite = report.models[0].authenticity!.antiDegradation!;
    expect(suite).toMatchObject({status:'evidence_insufficient', overallScore:null, validCount:0, plannedCount:18});
    expect(suite.execution?.error).toMatch(/Missing codex|No matching official CLI/);
    expect(formatMarkdownReport(report)).toContain(suite.execution!.error!);
    expect(formatTerminalReport(report)).toContain(suite.execution!.error!);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses partial results and redacts credentials from CLI errors without an HTTP retry', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const harnessBinaryPath = fixture(`
      require('node:fs').readFileSync(0,'utf8');
      console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'{}'}}));
      console.log(JSON.stringify({type:'turn.failed', error:{message:'invalid ' + process.env.MODEL_CHECK_PROVIDER_KEY}}));
    `);
    const {summary} = await runAntiDegradationSuite({...remote, harnessBinaryPath, model:'gpt-test', preset:'quick',
      format:'openai', rounds:1});
    expect(summary.overallScore).toBeNull();
    expect(summary.protocolUsed).toBe('responses');
    expect(summary.tasks).toHaveLength(6);
    expect(summary.tasks.every(t => t.score === null && t.attempts?.length === 1)).toBe(true);
    expect(JSON.stringify(summary)).toContain('[REDACTED]');
    expect(JSON.stringify(summary)).not.toContain(remote.apiKey);
    expect(fetch).not.toHaveBeenCalled();
    const partial = await executeHarnessPrompt({harness:'codex', benchmark:remote, model:'gpt-test', prompt:'question',
      binaryPath:fixture(`console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'{}'}}));`)});
    expect(partial.ok).toBe(false);
    expect(partial.error).toMatch(/completion event/);
  });
});
