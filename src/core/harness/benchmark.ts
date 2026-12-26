import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HarnessName } from '../types.js';
import { resolveEndpoints } from '../url-resolver.js';

export const benchmarkEffort = 'medium' as const;
export const nativeProtocol = { codex: 'responses', claude: 'anthropic', agy: 'gemini' } as const;

export type BenchmarkTarget = { mode: 'local' } | {
  mode: 'remote';
  baseUrl: string;
  apiKey: string;
  extraHeaders?: Record<string, string>;
};

// Route by model, even when the gateway exposes it through several protocols.
// Keep the original ID (including tenant prefixes) for the actual CLI request.
export function benchmarkHarness(model: string): HarnessName | undefined {
  const id = model.trim().split('/').at(-1) ?? '';
  if (/(?:^|[-_.:])claude(?:[-_.:]|$)/i.test(id)) return 'claude';
  if (/(?:^|[-_.:])gemini(?:[-_.:]|$)/i.test(id)) return 'agy';
  if (/(?:^|[-_.:])(?:gpt\d*|chatgpt|codex|o[134])(?:[-_.:]|$)/i.test(id)) return 'codex';
  return undefined;
}

const agyPermissions = {
  toolPermission: 'strict',
  permissions: { deny: ['read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'command(*)', 'unsandboxed(*)', 'mcp(*)'] },
};

function isolatedEnv(home: string): NodeJS.ProcessEnv {
  // Never pass account, CI, cloud, provider or plugin credentials to an API-backed CLI.
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC', 'LANG', 'LC_ALL', 'TZ',
    'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
    'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return {
    ...env, HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home,
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state'),
  };
}

/** A private working directory per question. No project context, shared sessions or global config writes. */
export function prepareBenchmarkProcess(harness: HarnessName, target: BenchmarkTarget, timeoutMs: number) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'model-check-task-'));
  const cleanup = () => rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  try {
    const cwd = path.join(root, 'work');
    mkdirSync(cwd, { mode: 0o700 });
    const extraArgs = harness === 'codex'
      ? ['-c', 'web_search="disabled"', '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent']
      : harness === 'claude' ? ['--disable-slash-commands', '--strict-mcp-config']
        : ['--no-server', '--settings', JSON.stringify(agyPermissions)];
    if (target.mode === 'local') return { cwd, env: process.env, extraArgs, cleanup };

    const env = isolatedEnv(root);
    const { rootUrl, v1Base } = resolveEndpoints(target.baseUrl);
    const headers = Object.entries(target.extraHeaders ?? {});
    if (!target.apiKey?.trim()) throw new Error('Missing remote API key');
    if (headers.some(([name, value]) => !/^[\w-]+$/.test(name) ||
        /^(?:authorization|x-api-key|x-goog-api-key|host|cookie|content-length)$/i.test(name) || /[\r\n]/.test(value))) {
      throw new Error('Unsupported benchmark header');
    }

    if (harness === 'codex') {
      env.CODEX_HOME = path.join(root, '.codex');
      mkdirSync(env.CODEX_HOME, { mode: 0o700 });
      env.MODEL_CHECK_PROVIDER_KEY = target.apiKey;
      // The configuration names environment variables. No secret is written to TOML or argv.
      const config = [
        'model_provider = "modelcheck"',
        '[model_providers.modelcheck]',
        'name = "ModelCheck"',
        'base_url = ' + JSON.stringify(v1Base),
        'wire_api = "responses"',
        'env_key = "MODEL_CHECK_PROVIDER_KEY"',
        'requires_openai_auth = false',
        'supports_websockets = false',
        'stream_idle_timeout_ms = ' + Math.max(600_000, timeoutMs),
      ];
      if (headers.length) config.push('[model_providers.modelcheck.env_http_headers]');
      headers.forEach(([name, value], i) => {
        const key = 'MODEL_CHECK_HEADER_' + i;
        env[key] = value;
        config.push(JSON.stringify(name) + ' = ' + JSON.stringify(key));
      });
      writeFileSync(path.join(env.CODEX_HOME, 'config.toml'), config.join('\n') + '\n', { mode: 0o600 });
    } else if (harness === 'claude') {
      extraArgs.push('--bare');
      env.CLAUDE_CONFIG_DIR = path.join(root, '.claude');
      env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
      env.ANTHROPIC_BASE_URL = rootUrl;
      env.ANTHROPIC_API_KEY = target.apiKey;
      if (headers.length) env.ANTHROPIC_CUSTOM_HEADERS = headers.map(([k, v]) => k + ': ' + v).join('\n');
    } else {
      if (headers.length) throw new Error('agy does not support custom HTTP headers');
      env.GEMINI_API_KEY = target.apiKey;
      env.GOOGLE_GEMINI_BASE_URL = rootUrl;
      // GEMINI_API_KEY by itself does not select the Gemini API backend.
      const dir = path.join(root, '.gemini', 'antigravity-cli');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }), { mode: 0o600 });
    }
    return { cwd, env, extraArgs, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
