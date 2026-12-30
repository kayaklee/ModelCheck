import { benchmarkEffort, prepareBenchmarkProcess, type BenchmarkTarget } from './benchmark.js';
import { progressTimeout } from '../progress-timeout.js';
import { spawn, execFile } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BenchmarkHarness,
  DiscoveredModel,
  HarnessName,
  HarnessPreflightResult,
  ModelDiscoveryResult,
  NormalizedUsage,
  ProvenanceSignals,
  RequestEvidence,
  TimingMetrics,
} from '../types.js';
import { estimateTokens, redactSecrets, type InstrumentedResponse } from '../http-client.js';
import { inferModelFamily } from '../model-discovery.js';
import { pickText, type ReportLocale } from '../locale.js';
import { computeDistribution, emptyUsage, round2 } from '../stats.js';

export const HARNESS_DISPLAY_NAMES: Record<HarnessName, string> = {
  claude: 'Claude Code CLI',
  agy: 'AGY (Antigravity CLI)',
  codex: 'OpenAI Codex CLI',
};

const HARNESS_ENV_BIN: Record<BenchmarkHarness, string> = {
  'mini-swe-agent': 'MODEL_CHECK_MINI_PYTHON',
  claude: 'MODEL_CHECK_CLAUDE_BIN',
  agy: 'MODEL_CHECK_AGY_BIN',
  codex: 'MODEL_CHECK_CODEX_BIN',
};

export class HarnessPreflightError extends Error {
  readonly preflight: HarnessPreflightResult;
  constructor(preflight: HarnessPreflightResult) {
    super(preflight.error || preflight.authDetail);
    this.name = 'HarnessPreflightError';
    this.preflight = preflight;
  }
}

export function normalizeHarnessName(raw?: string | null): HarnessName | undefined {
  if (!raw) return undefined;
  const norm = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (!norm) return undefined;
  if (norm === 'claude' || norm === 'claude-code' || norm === 'claudecode' || norm === 'cc') return 'claude';
  if (norm === 'agy' || norm === 'antigravity' || norm === 'antigravity-cli') return 'agy';
  if (norm === 'codex' || norm === 'openai-codex' || norm === 'codex-cli') return 'codex';
  throw new Error(`Unsupported local harness "${raw}". Supported values: claude, agy, codex.`);
}

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveHarnessBinary(harness: BenchmarkHarness): string | null {
  const envOverride = process.env[HARNESS_ENV_BIN[harness]]?.trim();
  if (envOverride) {
    return isExecutable(envOverride) ? path.resolve(envOverride) : null;
  }

  if (harness === 'mini-swe-agent') {
    const interpreter = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
    const env = fileURLToPath(new URL('../../../.model-check/mini/', import.meta.url));
    const candidates = [env, process.env.VIRTUAL_ENV].filter(Boolean) as string[];
    return candidates.map(dir => path.resolve(dir, interpreter)).find(isExecutable) ?? null;
  }
  const binName = process.platform === 'win32' ? `${harness}.exe` : harness;
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const home = os.homedir();
  const extraDirs =
    process.platform === 'win32'
      ? [path.join(home, '.local', 'bin'), path.join(home, 'AppData', 'Roaming', 'npm')]
      : [
          path.join(home, '.local', 'bin'),
          '/opt/homebrew/bin',
          '/usr/local/bin',
          path.join(home, '.npm-global', 'bin'),
        ];

  const seen = new Set<string>();
  for (const dir of [...pathDirs, ...extraDirs]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const candidate = path.join(dir, binName);
    if (existsSync(candidate) && (process.platform === 'win32' || isExecutable(candidate))) {
      return path.resolve(candidate);
    }
  }
  return null;
}

function execCommand(
  binary: string,
  args: string[],
  timeoutMs = 15_000,
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    let timedOut = false;
    const child = execFile(
      binary,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        env: process.env,
      },
      (err, stdout, stderr) => {
        if (err && (err as NodeJS.ErrnoException & { killed?: boolean }).killed) {
          timedOut = true;
        }
        const rawCode = (err as { code?: number | string } | null)?.code;
        const code = err ? (typeof rawCode === 'number' ? rawCode : 1) : 0;
        resolve({
          code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          timedOut,
        });
      },
    );
    child.stdin?.end();
  });
}

function stripAnsiAndSpinners(raw: string): string {
  return raw
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r[^\n]*\r/g, '\r')
    .replace(/^[^\n]*\r/gm, '');
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const p = JSON.parse(trimmed);
    if (p && typeof p === 'object' && !Array.isArray(p)) return p as Record<string, unknown>;
  } catch {
    // scan for embedded JSON object
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const p = JSON.parse(trimmed.slice(start, end + 1));
      if (p && typeof p === 'object' && !Array.isArray(p)) return p as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Fast pre-flight environment & authentication check for a local CLI harness.
 * Fails immediately when the binary is missing or not authenticated.
 */
export async function preflightHarness(
  harness: HarnessName,
  opts: { locale?: ReportLocale; timeoutMs?: number } = {},
): Promise<HarnessPreflightResult> {
  const locale = opts.locale ?? 'zh';
  const t0 = performance.now();
  const checkedAt = new Date().toISOString();
  const displayName = HARNESS_DISPLAY_NAMES[harness];
  const binaryPath = resolveHarnessBinary(harness);

  if (!binaryPath) {
    const err = pickText(
      locale,
      `未在本机 PATH 中找到 ${displayName} (${harness}) 可执行文件，请先安装并完成登录认证。`,
      `${displayName} (${harness}) CLI binary not found in PATH. Install it and sign in before running ModelCheck.`,
    );
    return {
      harness,
      displayName,
      binaryPath: '',
      authenticated: false,
      authDetail: err,
      checkedAt,
      latencyMs: Math.round(performance.now() - t0),
      error: err,
    };
  }

  let version: string | undefined;
  try {
    const vRes = await execCommand(binaryPath, ['--version'], 5000);
    const vText = stripAnsiAndSpinners(vRes.stdout || vRes.stderr).trim().split(/\r?\n/)[0];
    if (vText && vText.length < 120 && !/^usage/i.test(vText)) {
      version = vText;
    }
  } catch {
    // non-fatal
  }

  const timeoutMs = opts.timeoutMs ?? 15_000;

  if (harness === 'claude') {
    const res = await execCommand(binaryPath, ['auth', 'status'], timeoutMs);
    const parsed = extractJsonObject(res.stdout) ?? extractJsonObject(res.stderr);
    const loggedIn = parsed?.loggedIn === true;
    const authMethod = typeof parsed?.authMethod === 'string' ? parsed.authMethod : undefined;
    const provider = typeof parsed?.apiProvider === 'string' ? parsed.apiProvider : undefined;
    if (res.code === 0 && loggedIn) {
      return {
        harness,
        displayName,
        binaryPath,
        version,
        authenticated: true,
        authMethod,
        provider,
        authDetail: pickText(
          locale,
          `已通过 ${authMethod || 'OAuth/Key'} 登录 (${provider || 'firstParty'})`,
          `Authenticated via ${authMethod || 'OAuth/Key'} (${provider || 'firstParty'})`,
        ),
        checkedAt,
        latencyMs: Math.round(performance.now() - t0),
      };
    }
    const reason = res.timedOut
      ? pickText(locale, '检查 claude auth status 超时', 'claude auth status timed out')
      : stripAnsiAndSpinners(res.stderr || res.stdout).trim().slice(0, 240);
    const err = pickText(
      locale,
      `Claude Code 尚未完成登录认证，环境检测已立即终止。请先执行 \`claude auth login\` 完成登录。${reason ? ` (${reason})` : ''}`,
      `Claude Code is not authenticated. Pre-flight check failed immediately. Run \`claude auth login\` first.${reason ? ` (${reason})` : ''}`,
    );
    return {
      harness,
      displayName,
      binaryPath,
      version,
      authenticated: false,
      authMethod,
      provider,
      authDetail: err,
      checkedAt,
      latencyMs: Math.round(performance.now() - t0),
      error: err,
    };
  }

  if (harness === 'codex') {
    const res = await execCommand(binaryPath, ['login', 'status'], timeoutMs);
    const combined = stripAnsiAndSpinners(`${res.stdout}\n${res.stderr}`).trim();
    const lines = combined
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^WARNING:/i.test(l));
    const statusLine = lines[lines.length - 1] || combined.slice(0, 200);
    const isLoggedIn =
      res.code === 0 && /logged\s+in/i.test(combined) && !/not\s+logged\s+in/i.test(combined);

    if (isLoggedIn) {
      return {
        harness,
        displayName,
        binaryPath,
        version,
        authenticated: true,
        authMethod: /api\s*key/i.test(combined) ? 'api_key' : 'oauth_chatgpt',
        provider: 'openai',
        authDetail: statusLine,
        checkedAt,
        latencyMs: Math.round(performance.now() - t0),
      };
    }
    const err = pickText(
      locale,
      `Codex CLI 尚未完成登录认证，环境检测已立即终止。请先执行 \`codex login\` 完成登录。${statusLine ? ` (${statusLine.slice(0, 200)})` : ''}`,
      `Codex CLI is not authenticated. Pre-flight check failed immediately. Run \`codex login\` first.${statusLine ? ` (${statusLine.slice(0, 200)})` : ''}`,
    );
    return {
      harness,
      displayName,
      binaryPath,
      version,
      authenticated: false,
      authDetail: err,
      checkedAt,
      latencyMs: Math.round(performance.now() - t0),
      error: err,
    };
  }

  // harness === 'agy'
  const res = await execCommand(binaryPath, ['usage', '--json'], Math.max(timeoutMs, 20_000));
  const parsed = extractJsonObject(res.stdout);
  const combinedErr = stripAnsiAndSpinners(`${res.stderr}\n${res.stdout}`).trim();
  const statusOk =
    res.code === 0 &&
    parsed !== null &&
    String(parsed.status ?? '').toUpperCase() === 'SUCCESS' &&
    !/unauthenticated|not\s+logged\s+in|sign\s+in\s+required/i.test(String(parsed.response ?? ''));

  if (statusOk) {
    const cmdData = (parsed.command as Record<string, unknown> | undefined)?.data as Record<string, unknown> | undefined;
    const groups = Array.isArray(cmdData?.groups) ? (cmdData.groups as Record<string, unknown>[]) : [];
    const groupNames = groups.map((g) => String(g.name ?? '')).filter(Boolean);
    return {
      harness,
      displayName,
      binaryPath,
      version,
      authenticated: true,
      authMethod: 'antigravity_account',
      provider: 'antigravity',
      authDetail: pickText(
        locale,
        `AGY 已登录且配额接口正常${groupNames.length ? ` (${groupNames.join(' / ')})` : ''}`,
        `AGY authenticated & quota endpoint healthy${groupNames.length ? ` (${groupNames.join(' / ')})` : ''}`,
      ),
      checkedAt,
      latencyMs: Math.round(performance.now() - t0),
    };
  }

  const snippet = combinedErr.split(/\r?\n/).filter(Boolean).slice(-3).join(' | ').slice(0, 240);
  const err = pickText(
    locale,
    `AGY CLI 尚未完成登录认证或启动失败，环境检测已立即终止。请先完成 Antigravity 登录认证。${snippet ? ` (${snippet})` : ''}`,
    `AGY CLI is not authenticated or failed to initialize. Pre-flight check failed immediately. Sign in to Antigravity first.${snippet ? ` (${snippet})` : ''}`,
  );
  return {
    harness,
    displayName,
    binaryPath,
    version,
    authenticated: false,
    authDetail: err,
    checkedAt,
    latencyMs: Math.round(performance.now() - t0),
    error: err,
  };
}

export async function assertHarnessReady(
  harness: HarnessName,
  opts: { locale?: ReportLocale; timeoutMs?: number } = {},
): Promise<HarnessPreflightResult> {
  const preflight = await preflightHarness(harness, opts);
  if (!preflight.authenticated) {
    throw new HarnessPreflightError(preflight);
  }
  return preflight;
}

export async function detectInstalledHarnesses(locale: ReportLocale = 'zh'): Promise<
  {
    harness: HarnessName;
    displayName: string;
    installed: boolean;
    binaryPath: string | null;
  }[]
> {
  const list: HarnessName[] = ['claude', 'agy', 'codex'];
  return list.map((h) => {
    const bin = resolveHarnessBinary(h);
    return {
      harness: h,
      displayName: locale === 'zh' ? HARNESS_DISPLAY_NAMES[h] : HARNESS_DISPLAY_NAMES[h],
      installed: Boolean(bin),
      binaryPath: bin,
    };
  });
}

function readLocalDefaultModel(harness: HarnessName): string | undefined {
  const home = os.homedir();
  try {
    if (harness === 'codex') {
      const cfgPath = path.join(home, '.codex', 'config.toml');
      if (existsSync(cfgPath)) {
        const text = readFileSync(cfgPath, 'utf8');
        const m = /^\s*model\s*=\s*["']([^"']+)["']/m.exec(text);
        if (m?.[1]) return m[1].trim();
      }
    } else if (harness === 'claude') {
      const cfgPath = path.join(home, '.claude', 'settings.json');
      if (existsSync(cfgPath)) {
        const parsed = JSON.parse(readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
        if (typeof parsed.model === 'string' && parsed.model.trim()) return parsed.model.trim();
      }
    }
  } catch {
    // non-fatal
  }
  return undefined;
}

export async function discoverHarnessModels(
  harness: HarnessName,
  opts: {
    locale?: ReportLocale;
    matchExpectedBankCategory?: (id: string) => string | undefined;
  } = {},
): Promise<{ preflight: HarnessPreflightResult; discovery: ModelDiscoveryResult }> {
  const preflight = await assertHarnessReady(harness, { locale: opts.locale });
  const t0 = performance.now();
  const rawModels: { id: string; displayName?: string }[] = [];

  if (harness === 'agy') {
    const res = await execCommand(preflight.binaryPath, ['models'], 25_000);
    const cleaned = stripAnsiAndSpinners(res.stdout);
    for (const rawLine of cleaned.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || /^fetching/i.test(line) || /^available/i.test(line)) continue;
      const m = /^([a-zA-Z0-9._:/-]+)(?:(?:\t+| {2,})(.+))?$/.exec(line);
      if (m?.[1] && !rawModels.some((x) => x.id === m[1])) {
        rawModels.push({ id: m[1], displayName: m[2]?.trim() });
      }
    }
  } else if (harness === 'claude') {
    const configured = readLocalDefaultModel('claude');
    if (configured) rawModels.push({ id: configured, displayName: `${configured} (configured default)` });
    rawModels.push(
      { id: 'default', displayName: 'Claude Code Default Active Model' },
      { id: 'sonnet', displayName: 'Claude Sonnet (latest alias)' },
      { id: 'opus', displayName: 'Claude Opus (latest alias)' },
      { id: 'haiku', displayName: 'Claude Haiku (latest alias)' },
    );
  } else if (harness === 'codex') {
    const configured = readLocalDefaultModel('codex');
    if (configured) rawModels.push({ id: configured, displayName: `${configured} (configured default)` });
    rawModels.push(
      { id: 'default', displayName: 'Codex Default Active Model' },
      { id: 'gpt-5.4', displayName: 'GPT-5.4' },
      { id: 'o3', displayName: 'o3' },
      { id: 'o4-mini', displayName: 'o4-mini' },
    );
  }

  const seen = new Set<string>();
  const families: Record<string, number> = {};
  const models: DiscoveredModel[] = [];

  for (const item of rawModels) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const family =
      item.id === 'default'
        ? harness === 'claude'
          ? 'claude'
          : harness === 'codex'
            ? 'gpt'
            : 'other'
        : inferModelFamily(item.id);
    families[family] = (families[family] ?? 0) + 1;
    const expectedBankCategory = opts.matchExpectedBankCategory?.(item.id);
    models.push({
      id: item.id,
      displayName: item.displayName,
      ownedBy: harness,
      family,
      inferredProtocols: ['harness'],
      supportedEfforts: harness === 'claude' || harness === 'agy' ? ['low', 'medium', 'high'] : [],
      effortSource: 'fallback',
      inFingerprintBank: Boolean(expectedBankCategory),
      expectedBankCategory,
    });
  }

  const latencyMs = Math.round(performance.now() - t0);
  const discovery: ModelDiscoveryResult = {
    status: models.length > 0 ? 'pass' : 'warn',
    endpointUrl: `harness://${harness}`,
    authModeUsed: 'harness',
    httpStatus: 200,
    latencyMs,
    models,
    totalCount: models.length,
    families,
    paginationPages: 1,
    headers: {},
    surfaceChecks: [
      {
        surface: `${HARNESS_DISPLAY_NAMES[harness]} (local CLI)`,
        url: `harness://${harness}`,
        httpStatus: 200,
        ok: true,
        modelCount: models.length,
        latencyMs,
        detail: preflight.authDetail,
      },
    ],
  };

  return { preflight, discovery };
}

export interface HarnessPromptOptions {
  benchmark?: BenchmarkTarget;
  harness: BenchmarkHarness;
  maxTokens?: number;
  binaryPath?: string;
  model?: string;
  prompt: string;
  effort?: string;
  jsonSchema?: Record<string, unknown>;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  onTextDelta?: (accumulatedText: string, delta: string) => boolean | void;
  usageGraceMs?: number;
}

function asObj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function asInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
}

/**
 * Executes a single prompt non-interactively through a local CLI harness (`claude`, `agy`, or `codex`)
 * and streams its NDJSON output into a full `InstrumentedResponse` with TTFT/TPOT/usage/provenance telemetry.
 */
export async function executeHarnessPrompt(opts: HarnessPromptOptions): Promise<InstrumentedResponse> {
  const binaryPath = opts.binaryPath ? path.resolve(opts.binaryPath) : resolveHarnessBinary(opts.harness);
  const startedEpoch = Date.now();
  const t0 = performance.now();
  const promptEstimate = estimateTokens(opts.prompt);

  if (!binaryPath) {
    return buildErrorResponse(opts.harness, startedEpoch, t0, promptEstimate, `Harness binary "${opts.harness}" not found`, 'network');
  }

  let tmpSchemaDir: string | undefined;
  const args: string[] = [];
  let stdinPayload: string | undefined;
  const explicitModel = opts.model && (opts.model !== 'default' || opts.benchmark?.mode === 'remote') ? opts.model : undefined;

  const effort = opts.benchmark ? benchmarkEffort : opts.effort;
  const remote = opts.benchmark?.mode === 'remote' ? opts.benchmark : undefined;
  const secrets = remote ? [remote.apiKey, ...Object.values(remote.extraHeaders ?? {})].filter(Boolean) : [];
  const scrub = (s: string) => redactSecrets(s, secrets);
  if (remote && (!explicitModel || /^-|[\r\n\0]/.test(explicitModel))) {
    return buildErrorResponse(opts.harness, startedEpoch, t0, promptEstimate, 'Expected an explicit remote model ID', 'http_4xx');
  }

  if (opts.harness === 'mini-swe-agent') {
    if (!remote) return buildErrorResponse(opts.harness, startedEpoch, t0, promptEstimate, 'mini-swe-agent requires an API target', 'http_4xx');
    args.push('-I', '-B', fileURLToPath(new URL('../../../scripts/mini-benchmark.py', import.meta.url)));
    stdinPayload = JSON.stringify({ model: explicitModel, prompt: opts.prompt, effort,
      timeoutMs: opts.timeoutMs ?? 120_000, maxTokens: opts.maxTokens ?? 16384 });
  } else if (opts.harness === 'claude') {
    args.push(
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--no-session-persistence',
      '--tools',
      '',
    );
    if (explicitModel) args.push('--model', explicitModel);
    if (effort && effort !== 'default' && effort !== 'none') {
      args.push('--effort', effort);
    }
    if (opts.jsonSchema) {
      args.push('--json-schema', JSON.stringify(opts.jsonSchema));
    }
    stdinPayload = opts.prompt;
  } else if (opts.harness === 'agy') {
    // A long-context task can exceed Linux's single-argument limit.
    if (opts.benchmark) {
      args.push('--input-format', 'stream-json');
      stdinPayload = JSON.stringify({ event: 'user', message: { content: opts.prompt } }) + '\n';
    } else {
      args.push('-p', opts.prompt);
    }
    args.push('--output-format', 'stream-json', '--disable-slash-commands');
    if (explicitModel) args.push('--model', explicitModel);
    if (effort && effort !== 'default' && effort !== 'none') {
      args.push('--effort', effort);
    }
    if (opts.jsonSchema) {
      args.push('--json-schema', JSON.stringify(opts.jsonSchema));
    }
  } else {
    // codex
    args.push('exec', '--json', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only');
    if (explicitModel) args.push('-m', explicitModel);
    if (opts.jsonSchema) {
      tmpSchemaDir = mkdtempSync(path.join(os.tmpdir(), 'model-check-schema-'));
      const schemaFile = path.join(tmpSchemaDir, 'schema.json');
      writeFileSync(schemaFile, JSON.stringify(opts.jsonSchema), 'utf8');
      args.push('--output-schema', schemaFile);
    }
    if (effort && effort !== 'default') args.push('-c', 'model_reasoning_effort=' + JSON.stringify(effort));
    stdinPayload = opts.prompt;
  }

  let ttfbMs = 0;
  let firstVisibleAt: number | undefined;
  let firstVisibleChunkChars = 0;
  let lastVisibleAt: number | undefined;
  let firstReasoningAt: number | undefined;
  let chunkCount = 0;
  let contentChunkCount = 0;
  const itlDeltas: number[] = [];

  let text = '';
  let reasoningText = '';
  // A native agent can emit progress messages before returning its final answer.
  let finalAnswer: string | undefined;
  let finishReason: string | undefined;
  let streamCompleted = false;
  let claudeReportedTtftMs: number | undefined;
  const sseEventTypes: string[] = [];
  const sseEvents: Record<string, unknown>[] = [];
  const rawUsage: Record<string, unknown> = {};
  const provenance: ProvenanceSignals = {
    serverHeader: `harness:${opts.harness}`,
    rateLimitHeaders: {},
    signalPaths: [],
  };

  let error: string | undefined;
  let upstreamStatus: number | undefined;
  let errorCategory: InstrumentedResponse['errorCategory'];
  let timedOut = false;
  let deadline: ReturnType<typeof progressTimeout>;
  let aborted = false;
  let earlyStopped = false;
  let stderrText = '';

  const recordVisibleDelta = (delta: string) => {
    if (!delta) return;
    deadline.progress();
    const now = performance.now();
    if (ttfbMs === 0) ttfbMs = now - t0;
    if (firstVisibleAt === undefined) {
      firstVisibleAt = now;
      firstVisibleChunkChars = delta.length;
    } else if (lastVisibleAt !== undefined) {
      itlDeltas.push(Math.max(0, now - lastVisibleAt));
    }
    lastVisibleAt = now;
    contentChunkCount += 1;
    text += delta;
  };

  const recordReasoningDelta = (delta: string) => {
    if (!delta) return;
    deadline.progress();
    const now = performance.now();
    if (ttfbMs === 0) ttfbMs = now - t0;
    if (firstReasoningAt === undefined) firstReasoningAt = now;
    reasoningText += delta;
  };

  const mergeUsage = (u: Record<string, unknown>, initial = false) => {
    const details = asObj(u.output_tokens_details);
    deadline.observeTokens(
      asInt(u.output_tokens),
      asInt(details.thinking_tokens) ?? asInt(u.thinking_tokens) ?? asInt(u.reasoning_output_tokens),
      initial,
    );
    for (const [k, v] of Object.entries(u)) {
      if (v !== null && v !== undefined) rawUsage[k] = v;
    }
  };

  const timeoutMs = opts.timeoutMs ?? 120_000;
  let taskProcess: ReturnType<typeof prepareBenchmarkProcess> | undefined;

  try {
    if (opts.benchmark) {
      taskProcess = prepareBenchmarkProcess(opts.harness, opts.benchmark, timeoutMs, explicitModel);
      args.push(...taskProcess.extraArgs);
    }
    if (opts.harness === 'codex') args.push('-');
    await new Promise<void>((resolve) => {
      const group = !!taskProcess && process.platform !== 'win32';
      const child = spawn(binaryPath, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: taskProcess?.cwd,
        env: taskProcess?.env ?? process.env,
        detached: group,
      });

      let graceTimer: ReturnType<typeof setTimeout> | undefined;
      let killTimer: ReturnType<typeof setTimeout> | undefined;

      const terminateChild = () => {
        const kill = (signal: NodeJS.Signals) => group && child.pid ? process.kill(-child.pid, signal) : child.kill(signal);
        try {
          kill('SIGTERM');
          killTimer = setTimeout(() => {
            try {
              kill('SIGKILL');
            } catch {
              // already exited
            }
          }, 1200);
        } catch {
          // ignore
        }
      };

      const onAbort = () => {
        aborted = true;
        terminateChild();
      };
      if (opts.signal) {
        if (opts.signal.aborted) {
          onAbort();
        } else {
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }
      }

      deadline = progressTimeout(timeoutMs, opts.idleTimeoutMs, () => {
        timedOut = true;
        terminateChild();
      });

      const triggerEarlyStop = () => {
        if (earlyStopped) return;
        earlyStopped = true;
        streamCompleted = true;
        graceTimer = setTimeout(() => terminateChild(), opts.usageGraceMs ?? 1500);
      };

      const codexSnapshots = new Map<string, string>();
      let pendingReconnect: string | undefined;
      let lineBuf = '';
      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (ttfbMs === 0) ttfbMs = performance.now() - t0;
        let obj: Record<string, unknown>;
        try {
          const parsed = JSON.parse(trimmed, remote
            ? (_, value) => typeof value === 'string' ? scrub(value) : value
            : undefined);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
          obj = parsed as Record<string, unknown>;
        } catch {
          return;
        }
        chunkCount += 1;
        if (sseEvents.length < 40) sseEvents.push(obj);

        if (opts.harness === 'mini-swe-agent') {
          if (obj.error) {
            error = asStr(obj.error) || 'mini-swe-agent failed';
            upstreamStatus = asInt(obj.status);
            errorCategory = upstreamStatus === 429 ? 'http_429' : upstreamStatus === 408 ? 'timeout'
              : !upstreamStatus ? 'network' : upstreamStatus >= 500 ? 'http_5xx' : 'http_4xx';
            return;
          }
          if (typeof obj.text !== 'string') return;
          streamCompleted = true;
          finishReason = asStr(obj.finishReason) || undefined;
          provenance.reportedModel = asStr(obj.model) || undefined;
          finalAnswer = obj.text;
          recordVisibleDelta(finalAnswer);
          const u = asObj(obj.usage);
          mergeUsage({ input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens,
            cached_input_tokens: asObj(u.prompt_tokens_details).cached_tokens,
            reasoning_output_tokens: asObj(u.completion_tokens_details).reasoning_tokens });
        } else if (opts.harness === 'claude') {
          const t = asStr(obj.type);
          const sub = asStr(obj.subtype);
          if (sseEventTypes.length < 400) sseEventTypes.push(sub ? `${t}.${sub}` : t || 'event');

          if (t === 'system' && sub === 'init') {
            if (asStr(obj.model)) provenance.reportedModel = asStr(obj.model);
            if (asStr(obj.session_id) && !provenance.responseId) provenance.responseId = asStr(obj.session_id);
          } else if (t === 'stream_event') {
            const ev = asObj(obj.event);
            const evType = asStr(ev.type);
            if (evType === 'message_start') {
              const msg = asObj(ev.message);
              if (asStr(msg.model)) provenance.reportedModel = asStr(msg.model);
              if (asStr(msg.id)) provenance.responseId = asStr(msg.id);
              // message_start can report a placeholder output token before generation.
              if (msg.usage) mergeUsage(asObj(msg.usage), true);
            } else if (evType === 'content_block_delta') {
              const delta = asObj(ev.delta);
              if (delta.type === 'text_delta') {
                const part = asStr(delta.text);
                if (part) {
                  recordVisibleDelta(part);
                  if (!earlyStopped && opts.onTextDelta?.(text, part) === true) triggerEarlyStop();
                }
              } else if (delta.type === 'thinking_delta') {
                recordReasoningDelta(asStr(delta.thinking));
              } else if (delta.type === 'input_json_delta' && asStr(delta.partial_json)) {
                deadline.progress();
              }
            } else if (evType === 'message_delta') {
              const delta = asObj(ev.delta);
              if (asStr(delta.stop_reason)) finishReason = asStr(delta.stop_reason);
              if (ev.usage) mergeUsage(asObj(ev.usage));
            }
          } else if (t === 'assistant') {
            const msg = asObj(obj.message);
            if (asStr(msg.model)) provenance.reportedModel = asStr(msg.model);
            if (asStr(msg.id)) provenance.responseId = asStr(msg.id);
            if (msg.usage) mergeUsage(asObj(msg.usage));
          } else if (t === 'result') {
            if (obj.is_error === true) {
              error = asStr(obj.result) || 'Claude Code returned error result';
              errorCategory = /429|rate.?limit/i.test(error) ? 'http_429' : 'http_4xx';
            } else {
              streamCompleted = true;
              if (asStr(obj.result)) {
                finalAnswer = asStr(obj.result);
                if (!text) recordVisibleDelta(finalAnswer);
              }
            }
            if (asStr(obj.stop_reason)) finishReason = asStr(obj.stop_reason);
            if (typeof obj.ttft_stream_ms === 'number' && obj.ttft_stream_ms > 0) {
              claudeReportedTtftMs = obj.ttft_stream_ms;
            } else if (typeof obj.ttft_ms === 'number' && obj.ttft_ms > 0) {
              claudeReportedTtftMs = obj.ttft_ms;
            }
            if (obj.usage) mergeUsage(asObj(obj.usage));
            const mu = asObj(obj.model_usage_since_last_result ?? obj.modelUsage);
            const firstKey = Object.keys(mu)[0];
            if (firstKey) {
              const entry = asObj(mu[firstKey]);
              provenance.reportedModel = asStr(entry.canonicalModel) || firstKey;
              if (asStr(entry.provider)) provenance.systemFingerprint = asStr(entry.provider);
            }
          }
        } else if (opts.harness === 'agy') {
          const evName = asStr(obj.event);
          if (sseEventTypes.length < 400) sseEventTypes.push(evName || 'event');
          if (asStr(obj.conversation_id) && !provenance.responseId) {
            provenance.responseId = asStr(obj.conversation_id);
          }

          if (evName === 'init') {
            const init = asObj(obj.init);
            if (asStr(init.model)) provenance.reportedModel = asStr(init.model);
          } else if (evName === 'step_update') {
            const su = asObj(obj.step_update);
            const stype = asStr(su.step_type);
            if (stype === 'agent_response' && typeof su.text_delta === 'string') {
              recordVisibleDelta(su.text_delta);
              if (!earlyStopped && opts.onTextDelta?.(text, su.text_delta) === true) triggerEarlyStop();
            } else if ((stype === 'thinking' || stype === 'thought') && typeof su.text_delta === 'string') {
              recordReasoningDelta(su.text_delta);
            }
            if (su.usage) mergeUsage(asObj(su.usage));
          } else if (evName === 'result') {
            const r = asObj(obj.result);
            const st = asStr(r.status).toUpperCase();
            if (st && st !== 'SUCCESS') {
              error = asStr(r.error) || asStr(r.response) || `AGY returned status ${st}`;
              errorCategory = /429|quota|rate/i.test(error) ? 'http_429' : 'http_4xx';
            } else {
              streamCompleted = true;
              finishReason = 'stop';
              if (asStr(r.response)) {
                finalAnswer = asStr(r.response);
                if (!text) recordVisibleDelta(finalAnswer);
              }
            }
            if (r.usage) mergeUsage(asObj(r.usage));
          }
        } else {
          // codex exec --json
          const t = asStr(obj.type);
          if (sseEventTypes.length < 400) sseEventTypes.push(t || 'event');
          if (t === 'thread.started' && asStr(obj.thread_id)) {
            provenance.responseId = asStr(obj.thread_id);
          } else if (t === 'item.delta' || t === 'item.updated' || t === 'item.completed') {
            const item = asObj(obj.item);
            const itype = asStr(item.type);
            // Codex can send cumulative item.updated snapshots and repeat the final text.
            const id = asStr(item.id) || itype;
            const previous = codexSnapshots.get(id) ?? '';
            let delta = asStr(obj.delta) || asStr(item.text);
            if (t === 'item.delta' || asStr(obj.delta)) {
              codexSnapshots.set(id, previous + delta);
            } else if (delta) {
              codexSnapshots.set(id, delta);
              if (delta.startsWith(previous)) delta = delta.slice(previous.length);
            }
            if (itype === 'agent_message' && t === 'item.completed') {
              finalAnswer = item.phase === 'commentary' ? '' : codexSnapshots.get(id);
            }
            if (itype === 'agent_message' && delta) {
              recordVisibleDelta(delta);
              if (!earlyStopped && opts.onTextDelta?.(text, delta) === true) triggerEarlyStop();
            } else if (itype === 'reasoning' && delta) {
              recordReasoningDelta(delta);
            }
          } else if (t === 'turn.completed') {
            pendingReconnect = undefined;
            streamCompleted = true;
            finishReason = 'stop';
            if (obj.usage) mergeUsage(asObj(obj.usage));
          } else if (t === 'turn.failed' || t === 'error') {
            const eObj = asObj(obj.error);
            const message = asStr(eObj.message) || asStr(obj.message) || 'Codex execution failed';
            // The CLI emits retry notices as errors. Only a later turn.completed confirms recovery.
            if (t === 'error' && /^Reconnecting(?:\.{3}|…)\s*\d+\/\d+\b/i.test(message)) {
              pendingReconnect = message;
            } else {
              error = message;
              errorCategory = /429|rate.?limit/i.test(error) ? 'http_429' : 'http_4xx';
            }
          }
        }
      };

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        lineBuf += chunk;
        let idx: number;
        while ((idx = lineBuf.indexOf('\n')) >= 0) {
          const line = lineBuf.slice(0, idx);
          lineBuf = lineBuf.slice(idx + 1);
          handleLine(line);
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrText.length < 4000) stderrText += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        error = `Harness process error: ${err.message}`;
        errorCategory = 'network';
      });

      child.on('close', (code) => {
        deadline.stop();
        if (graceTimer) clearTimeout(graceTimer);
        if (killTimer) clearTimeout(killTimer);
        if (opts.signal) opts.signal.removeEventListener('abort', onAbort);

        if (lineBuf.trim()) handleLine(lineBuf);

        if (aborted) {
          error = 'Request aborted';
          errorCategory = 'aborted';
        } else if (timedOut) {
          error = 'Harness ' + deadline.describe();
          errorCategory = 'timeout';
        } else if (pendingReconnect && !error) {
          error = pendingReconnect;
          errorCategory = 'network';
        } else if (!earlyStopped && code !== 0 && !error) {
          const cleanErr = scrub(stripAnsiAndSpinners(stderrText)).trim().slice(0, 320);
          error = `Harness exited with code ${code}${cleanErr ? `: ${cleanErr}` : ''}`;
          errorCategory = /429|rate.?limit|quota/i.test(error)
            ? 'http_429'
            : /unauth|login|auth/i.test(error)
              ? 'http_4xx'
              : 'http_5xx';
        }
        resolve();
      });

      // A CLI can reject flags or auth before reading a large piped prompt.
      child.stdin?.on('error', (err) => {
        error ??= 'Harness input error: ' + err.message;
        errorCategory ??= 'network';
      });
      if (stdinPayload !== undefined) {
        child.stdin?.write(stdinPayload);
      }
      child.stdin?.end();
    });
  } catch (err) {
    if (!opts.benchmark) throw err;
    return buildErrorResponse(opts.harness, startedEpoch, t0, promptEstimate,
      scrub(err instanceof Error ? err.message : 'Benchmark CLI failed to start'), 'network');
  } finally {
    taskProcess?.cleanup();
    if (tmpSchemaDir) {
      try {
        rmSync(tmpSchemaDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }

  if (opts.benchmark && streamCompleted && finalAnswer !== undefined) text = finalAnswer;
  if (remote) {
    text = scrub(text);
    reasoningText = scrub(reasoningText);
    if (error) error = scrub(error);
  }
  const totalMs = round2(performance.now() - t0);
  const outputEstimate = estimateTokens(text);
  const usage = normalizeHarnessUsage(rawUsage, opts.harness, promptEstimate, outputEstimate);

  const ttftMs =
    firstVisibleAt !== undefined
      ? round2(firstVisibleAt - t0)
      : claudeReportedTtftMs !== undefined
        ? round2(claudeReportedTtftMs)
        : undefined;
  const firstReasoningMs = firstReasoningAt !== undefined ? round2(firstReasoningAt - t0) : undefined;
  const firstAnyTokenMs =
    firstVisibleAt !== undefined && firstReasoningAt !== undefined
      ? round2(Math.min(firstVisibleAt, firstReasoningAt) - t0)
      : ttftMs ?? firstReasoningMs;
  const decodeWindowMs =
    firstVisibleAt !== undefined && lastVisibleAt !== undefined && lastVisibleAt >= firstVisibleAt
      ? round2(lastVisibleAt - firstVisibleAt)
      : undefined;

  let tpotMs: number | undefined;
  let tokensPerSecond: number | undefined;
  let totalTokensPerSecond: number | undefined;
  let tpotBasis: TimingMetrics['tpotBasis'];

  if (firstVisibleAt !== undefined && lastVisibleAt !== undefined) {
    const windowMs = lastVisibleAt - firstVisibleAt;
    const totalEstTokens = Math.max(1, outputEstimate);
    const firstChunkEst = estimateTokens(text.slice(0, firstVisibleChunkChars));
    const windowShare = Math.max(0.1, (totalEstTokens - firstChunkEst) / totalEstTokens);
    const decodeTokens =
      usage.reportedUsagePresent && usage.visibleOutputTokens > 0
        ? Math.max(1, usage.visibleOutputTokens * windowShare)
        : totalEstTokens * windowShare;
    if (decodeTokens >= 4 && windowMs >= 50) {
      tpotMs = round2(windowMs / decodeTokens);
      tokensPerSecond = round2((decodeTokens * 1000) / windowMs);
      tpotBasis = usage.reportedUsagePresent ? 'reported_usage' : 'estimated_tokens';
    }
    if (usage.reportedUsagePresent && usage.outputTokens > 0 && firstAnyTokenMs !== undefined) {
      const genWindow = Math.max(50, totalMs - firstAnyTokenMs);
      totalTokensPerSecond = round2((usage.outputTokens * 1000) / genWindow);
    }
  } else if (usage.reportedUsagePresent && usage.outputTokens > 1 && totalMs > 0) {
    tpotBasis = 'non_stream';
    totalTokensPerSecond = round2((usage.outputTokens * 1000) / totalMs);
  }

  const timing: TimingMetrics = {
    startedAt: new Date(startedEpoch).toISOString(),
    totalMs,
    ttfbMs: round2(ttfbMs || totalMs),
    ttftMs,
    firstReasoningMs,
    firstAnyTokenMs,
    decodeWindowMs,
    tpotMs,
    tokensPerSecond,
    totalTokensPerSecond,
    tpotBasis,
    chunkCount,
    contentChunkCount,
    itlDistribution: itlDeltas.length > 0 ? computeDistribution(itlDeltas) : undefined,
    maxChunkStallMs: itlDeltas.length > 0 ? round2(Math.max(...itlDeltas)) : undefined,
    proxyBufferingDetected: false,
  };

  if (opts.benchmark && !streamCompleted && !error) {
    error = 'Benchmark CLI closed before its completion event';
    errorCategory = 'stream_error';
  }
  const ok = !error && (streamCompleted || text.trim().length > 0);
  const httpStatus = upstreamStatus ?? (ok ? 200 : errorCategory === 'http_429' ? 429 : errorCategory === 'timeout' ? 408 : 500);

  const evidence: RequestEvidence = {
    method: 'CLI',
    url: `harness://${opts.harness}${explicitModel ? `/${explicitModel}` : ''}`,
    headers: { harness: opts.harness },
    bodyPreview: opts.prompt.length > 1200 ? `${opts.prompt.slice(0, 1200)}... [truncated]` : opts.prompt,
    httpStatus,
    responseHeaders: { 'x-harness': opts.harness },
    responseBodyPreview: text.length > 1500 ? `${text.slice(0, 1500)}... [truncated]` : text,
    sseEventTypes: sseEventTypes.slice(0, 30),
    finishReason,
    latencyMs: totalMs,
    ttftMs,
    usage,
    provenance,
  };

  return {
    ok,
    httpStatus,
    contentType: 'application/x-ndjson',
    isStream: opts.harness !== 'mini-swe-agent',
    streamCompleted: streamCompleted || ok,
    hasDoneSentinel: streamCompleted,
    rawText: text,
    json: null,
    text,
    reasoningText,
    toolCalls: [],
    finishReason,
    sseEventTypes,
    sseEvents,
    usage,
    timing,
    provenance,
    responseHeaders: { 'x-harness': opts.harness },
    evidence,
    error,
    errorCategory,
  };
}

function normalizeHarnessUsage(
  raw: Record<string, unknown>,
  harness: BenchmarkHarness,
  promptEstimate: number,
  outputEstimate: number,
): NormalizedUsage {
  const base = emptyUsage();
  base.estimatedInputTokens = promptEstimate;
  base.estimatedOutputTokens = outputEstimate;
  if (Object.keys(raw).length === 0) return base;
  base.rawUsage = raw;

  if (harness === 'claude') {
    const uncached = asInt(raw.input_tokens);
    const cacheRead = asInt(raw.cache_read_input_tokens) ?? 0;
    const cacheWrite = asInt(raw.cache_creation_input_tokens) ?? 0;
    const out = asInt(raw.output_tokens);
    const details = asObj(raw.output_tokens_details);
    const thinking = asInt(details.thinking_tokens) ?? 0;
    if (uncached !== undefined || out !== undefined) {
      base.reportedUsagePresent = true;
      base.uncachedInputTokens = uncached ?? 0;
      base.cacheReadTokens = cacheRead;
      base.cacheWriteTokens = cacheWrite;
      base.inputTokens = base.uncachedInputTokens + cacheRead + cacheWrite;
      base.outputTokens = out ?? 0;
      base.reasoningTokens = thinking;
      base.visibleOutputTokens = Math.max(0, base.outputTokens - thinking);
      base.totalTokens = base.inputTokens + base.outputTokens;
      base.totalArithmeticMatches = true;
    }
  } else if (harness === 'agy') {
    const inp = asInt(raw.input_tokens);
    const out = asInt(raw.output_tokens);
    const thinking = asInt(raw.thinking_tokens) ?? 0;
    const cacheRead = asInt(raw.cache_read_tokens) ?? 0;
    const total = asInt(raw.total_tokens);
    if (inp || out || total || thinking) {
      base.reportedUsagePresent = true;
      base.inputTokens = inp ?? 0;
      base.cacheReadTokens = cacheRead;
      base.uncachedInputTokens = Math.max(0, base.inputTokens - cacheRead);
      // agy 1.6.4 includes thinking in output_tokens. Older responses can report
      // it separately. Only subtract it when the returned total confirms inclusion.
      const inclusive = out !== undefined && thinking <= out && total === base.inputTokens + out;
      base.visibleOutputTokens = inclusive ? out - thinking : out ?? 0;
      base.reasoningTokens = thinking;
      base.outputTokens = base.visibleOutputTokens + thinking;
      base.totalTokens = total ?? base.inputTokens + base.outputTokens;
      base.totalArithmeticMatches = total !== undefined ? Math.abs(total - (base.inputTokens + base.outputTokens)) <= 2 : true;
    }
  } else {
    // codex
    const inp = asInt(raw.input_tokens);
    const cacheRead = asInt(raw.cached_input_tokens) ?? 0;
    const cacheWrite = asInt(raw.cache_write_input_tokens) ?? 0;
    const out = asInt(raw.output_tokens);
    const reasoning = asInt(raw.reasoning_output_tokens) ?? 0;
    if (inp !== undefined || out !== undefined) {
      base.reportedUsagePresent = true;
      base.inputTokens = inp ?? 0;
      base.cacheReadTokens = cacheRead;
      base.cacheWriteTokens = cacheWrite;
      base.uncachedInputTokens = Math.max(0, base.inputTokens - cacheRead);
      base.outputTokens = out ?? 0;
      base.reasoningTokens = reasoning;
      base.visibleOutputTokens = Math.max(0, base.outputTokens - reasoning);
      base.totalTokens = base.inputTokens + base.outputTokens;
      base.totalArithmeticMatches = true;
    }
  }

  if (base.reportedUsagePresent && promptEstimate >= 20 && base.inputTokens > 0) {
    base.inputTokenRatio = round2(base.inputTokens / promptEstimate);
  }
  if (base.reportedUsagePresent && outputEstimate >= 10 && base.visibleOutputTokens > 0) {
    base.outputTokenRatio = round2(base.visibleOutputTokens / outputEstimate);
  }
  return base;
}

function buildErrorResponse(
  harness: BenchmarkHarness,
  startedEpoch: number,
  t0: number,
  promptEstimate: number,
  error: string,
  errorCategory: InstrumentedResponse['errorCategory'],
): InstrumentedResponse {
  const totalMs = round2(performance.now() - t0);
  const usage = emptyUsage();
  usage.estimatedInputTokens = promptEstimate;
  return {
    ok: false,
    httpStatus: 0,
    contentType: 'application/x-ndjson',
    isStream: false,
    streamCompleted: false,
    hasDoneSentinel: false,
    rawText: '',
    json: null,
    text: '',
    reasoningText: '',
    toolCalls: [],
    sseEventTypes: [],
    sseEvents: [],
    usage,
    timing: {
      startedAt: new Date(startedEpoch).toISOString(),
      totalMs,
      ttfbMs: totalMs,
      chunkCount: 0,
      contentChunkCount: 0,
      proxyBufferingDetected: false,
    },
    provenance: { serverHeader: `harness:${harness}`, rateLimitHeaders: {}, signalPaths: [] },
    responseHeaders: {},
    evidence: {
      method: 'CLI',
      url: `harness://${harness}`,
      headers: { harness },
      httpStatus: 0,
      responseHeaders: {},
      latencyMs: totalMs,
      usage,
    },
    error,
    errorCategory,
  };
}
