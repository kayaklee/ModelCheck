import type {
  AssertionResult,
  AuditPreset,
  HarnessName,
  HarnessPreflightResult,
  NormalizedUsage,
  ProtocolProbeResult,
  ProtocolSurfaceSummary,
} from '../types.js';
import { pickText, type ReportLocale } from '../locale.js';
import { buildProbeResult, parseStrictJsonOnly } from '../protocol/helpers.js';
import { summarizeSurface } from '../protocol/runner.js';
import { executeHarnessPrompt, HARNESS_DISPLAY_NAMES } from './runner.js';

export interface RunHarnessCapabilitySuiteOptions {
  harness: HarnessName;
  preflight: HarnessPreflightResult;
  model: string;
  preset: AuditPreset;
  locale: ReportLocale;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProbe?: (probe: ProtocolProbeResult) => void;
}

export async function runHarnessCapabilitySuite(opts: RunHarnessCapabilitySuiteOptions): Promise<{
  surface: ProtocolSurfaceSummary;
  observedModels: string[];
  usageEntries: { module: string; success: boolean; pureText: boolean; label: string; usage?: NormalizedUsage }[];
}> {
  const { harness, preflight, model, preset, locale, timeoutMs, signal, onProbe } = opts;
  const probes: ProtocolProbeResult[] = [];
  const observedModels = new Set<string>();
  const usageEntries: { module: string; success: boolean; pureText: boolean; label: string; usage?: NormalizedUsage }[] = [];

  const emit = (p: ProtocolProbeResult) => {
    probes.push(p);
    onProbe?.(p);
  };

  const track = (label: string, res: Awaited<ReturnType<typeof executeHarnessPrompt>>, pureText = false) => {
    if (res.provenance.reportedModel) observedModels.add(res.provenance.reportedModel);
    usageEntries.push({
      module: `harness:${harness}`,
      success: res.ok,
      pureText,
      label,
      usage: res.usage,
    });
  };

  // 1. Pre-flight environment & authentication verification record
  emit({
    id: 'harness.preflight_auth',
    name: pickText(locale, '本地 Harness 环境与登录鉴权检查', 'Local Harness Environment & Auth Pre-flight'),
    surface: 'harness',
    category: 'auth',
    description: pickText(
      locale,
      `验证本地 ${HARNESS_DISPLAY_NAMES[harness]} 可执行文件存在且已完成登录认证。`,
      `Verify local ${HARNESS_DISPLAY_NAMES[harness]} binary is installed and authenticated.`,
    ),
    status: preflight.authenticated ? 'pass' : 'fail',
    latencyMs: preflight.latencyMs,
    assertions: [
      {
        name: 'binary_installed',
        passed: Boolean(preflight.binaryPath),
        severity: 'assertion',
        expected: harness,
        actual: preflight.binaryPath || 'not found',
      },
      {
        name: 'authenticated',
        passed: preflight.authenticated,
        severity: 'assertion',
        expected: 'logged in',
        actual: preflight.authDetail,
      },
    ],
    diagnostic: `${preflight.authDetail}${preflight.version ? ` · ${preflight.version}` : ''}`,
    turns: [],
  });

  // 2. Basic non-interactive invocation
  {
    const res = await executeHarnessPrompt({
      harness,
      binaryPath: preflight.binaryPath,
      model,
      prompt: 'Reply with exactly the two letters: OK',
      timeoutMs,
      signal,
    });
    track('harness.basic', res, false);
    const assertions: AssertionResult[] = [
      { name: 'cli_exit_ok', passed: res.ok, severity: 'assertion', expected: 'exit 0', actual: res.ok ? 'exit 0' : res.error ?? 'failed' },
      { name: 'content_present', passed: res.text.trim().length > 0, severity: 'assertion', expected: 'non-empty text', actual: res.text.trim().slice(0, 60) || 'empty' },
      { name: 'usage_reported', passed: res.usage.reportedUsagePresent, severity: 'observation', expected: 'usage telemetry', actual: res.usage.reportedUsagePresent ? `in=${res.usage.inputTokens}, out=${res.usage.outputTokens}` : 'missing' },
    ];
    emit(
      buildProbeResult({
        id: 'harness.basic',
        name: pickText(locale, '非交互单轮基础调用', 'Non-Interactive Basic Invocation'),
        surface: 'harness',
        category: 'basic',
        description: pickText(
          locale,
          `验证 ${HARNESS_DISPLAY_NAMES[harness]} 非交互模式返回有效响应、模型标识与 Token 用量。`,
          `Verify ${HARNESS_DISPLAY_NAMES[harness]} non-interactive invocation returns valid text, model ID, and usage telemetry.`,
        ),
        model,
        responses: [res],
        assertions,
        diagnostic: res.ok
          ? `model=${res.provenance.reportedModel ?? model}, in/out=${res.usage.inputTokens}/${res.usage.outputTokens}, ${res.timing.totalMs}ms`
          : res.error,
      }),
    );
  }

  // 3. Streaming NDJSON & incremental telemetry
  if (!signal?.aborted) {
    const res = await executeHarnessPrompt({
      harness,
      binaryPath: preflight.binaryPath,
      model,
      prompt: 'Write 3 concise plain sentences explaining how DNS caching works.',
      timeoutMs,
      signal,
    });
    track('harness.streaming_ndjson', res, false);
    emit(
      buildProbeResult({
        id: 'harness.streaming_ndjson',
        name: pickText(locale, '流式 JSON 事件与计时保真', 'Streaming NDJSON & Timing Telemetry'),
        surface: 'harness',
        category: 'streaming',
        description: pickText(
          locale,
          '验证本地 Harness 流式 NDJSON 事件输出、TTFT / TPOT 计时与流结束状态。',
          'Verify streaming NDJSON events, TTFT/TPOT timing extraction, and clean completion.',
        ),
        model,
        responses: [res],
        assertions: [
          { name: 'stream_ok', passed: res.ok, severity: 'assertion', expected: 'ok', actual: res.ok ? 'ok' : res.error ?? 'failed' },
          { name: 'text_streamed', passed: res.text.trim().length > 20, severity: 'assertion', expected: '>20 chars', actual: `${res.text.trim().length} chars (${res.timing.contentChunkCount} chunks)` },
          { name: 'stream_completed', passed: res.streamCompleted, severity: 'assertion', expected: 'completed', actual: String(res.streamCompleted) },
        ],
        diagnostic: res.ok
          ? `TTFT=${res.timing.ttftMs ?? '-'}ms, TPOT=${res.timing.tpotMs ?? '-'}ms/tok, chunks=${res.timing.contentChunkCount}`
          : res.error,
      }),
    );
  }

  // 4. Strict Structured Output via native --json-schema / --output-schema
  if (!signal?.aborted) {
    const schema = {
      type: 'object',
      properties: {
        order_id: { type: 'string' },
        status: { type: 'string', enum: ['queued', 'packed', 'shipped', 'delivered'] },
      },
      required: ['order_id', 'status'],
      additionalProperties: false,
    };
    const res = await executeHarnessPrompt({
      harness,
      binaryPath: preflight.binaryPath,
      model,
      prompt: 'Order TR-2048 has already shipped. Output ONLY raw JSON matching the schema with order_id and status.',
      jsonSchema: schema,
      timeoutMs,
      signal,
    });
    track('harness.structured_json_schema', res, false);
    const strictParsed = parseStrictJsonOnly(res.text);
    const exact =
      strictParsed !== null &&
      strictParsed.order_id === 'TR-2048' &&
      strictParsed.status === 'shipped' &&
      Object.keys(strictParsed).length === 2;
    emit(
      buildProbeResult({
        id: 'harness.structured_json_schema',
        name: pickText(locale, '原生结构化输出 (--json-schema / --output-schema)', 'Native Structured Output (JSON Schema)'),
        surface: 'harness',
        category: 'structured_output',
        description: pickText(
          locale,
          '验证本地 Harness 原生 Schema 约束参数，要求返回无 Markdown 围栏的纯严格 JSON。',
          'Verify native JSON Schema enforcement returns pure raw JSON without markdown fences.',
        ),
        model,
        responses: [res],
        assertions: [
          { name: 'cli_exit_ok', passed: res.ok, severity: 'assertion', expected: 'ok', actual: res.ok ? 'ok' : res.error ?? 'failed' },
          { name: 'strict_raw_json_only', passed: strictParsed !== null, severity: 'assertion', expected: 'pure JSON', actual: strictParsed ? 'pure JSON' : res.text.trim().slice(0, 100) },
          { name: 'schema_exact', passed: exact, severity: 'assertion', expected: '{"order_id":"TR-2048","status":"shipped"}', actual: res.text.trim().slice(0, 120) },
        ],
        diagnostic: exact ? res.text.trim() : res.error ?? res.text.trim().slice(0, 120),
      }),
    );
  }

  // 5. Strict Instruction Adherence
  if (!signal?.aborted) {
    const res = await executeHarnessPrompt({
      harness,
      binaryPath: preflight.binaryPath,
      model,
      prompt: 'You MUST start your reply with the exact prefix [HARNESS_OK] and include the exact ticket code KILO-942. Do not use any tools.',
      timeoutMs,
      signal,
    });
    track('harness.instruction_adherence', res, false);
    const hasPrefix = res.text.trim().startsWith('[HARNESS_OK]') || res.text.includes('[HARNESS_OK]');
    const hasCode = res.text.includes('KILO-942');
    emit(
      buildProbeResult({
        id: 'harness.instruction_adherence',
        name: pickText(locale, '指令遵循与精确标记透传', 'Instruction Adherence & Exact Token Fidelity'),
        surface: 'harness',
        category: 'multiturn',
        description: pickText(
          locale,
          '验证本地 Harness 的系统指令包装不会破坏用户的精确前缀与关键字段约束。',
          'Verify harness system wrappers do not override explicit user prefix and token constraints.',
        ),
        model,
        responses: [res],
        assertions: [
          { name: 'cli_exit_ok', passed: res.ok, severity: 'assertion', expected: 'ok', actual: res.ok ? 'ok' : res.error ?? 'failed' },
          { name: 'prefix_present', passed: hasPrefix, severity: 'assertion', expected: '[HARNESS_OK]', actual: res.text.trim().slice(0, 80) },
          { name: 'code_preserved', passed: hasCode, severity: 'assertion', expected: 'KILO-942', actual: res.text.trim().slice(0, 80) },
        ],
      }),
    );
  }

  // 6. Reasoning / Effort Control (standard & deep)
  if (preset !== 'quick' && !signal?.aborted) {
    // agy rejects --effort low on a model ID pinned to a different effort.
    const agyEffort = model.match(/-(none|low|medium|high|xhigh|max)$/i)?.[1]?.toLowerCase() ?? 'low';
    const res = await executeHarnessPrompt({
      harness,
      binaryPath: preflight.binaryPath,
      model,
      effort: harness === 'agy' ? agyEffort : harness === 'claude' ? 'low' : undefined,
      prompt: 'Compute 17 * 29. Reply with ONLY the integer.',
      timeoutMs,
      signal,
    });
    track('harness.reasoning_effort', res, false);
    const correct = res.ok && res.text.includes('493');
    emit(
      buildProbeResult({
        id: 'harness.reasoning_effort',
        name: pickText(locale, '推理挡位控制 (--effort / Reasoning)', 'Reasoning & Effort Control'),
        surface: 'harness',
        category: 'reasoning',
        description: pickText(
          locale,
          '验证推理挡位参数与基础算术准确度及 thinking/reasoning token 观测。',
          'Verify reasoning effort control, arithmetic accuracy, and reasoning token telemetry.',
        ),
        model,
        responses: [res],
        assertions: [
          { name: 'cli_exit_ok', passed: res.ok, severity: 'assertion', expected: 'ok', actual: res.ok ? 'ok' : res.error ?? 'failed' },
          { name: 'answer_correct', passed: correct, severity: 'assertion', expected: '493', actual: res.text.trim().slice(0, 60) },
        ],
        diagnostic: res.ok ? `ans=${res.text.trim().slice(0, 40)}, reasoning_tokens=${res.usage.reasoningTokens}` : res.error,
      }),
    );
  }

  const surface = summarizeSurface('harness', true, probes);
  surface.label = `${HARNESS_DISPLAY_NAMES[harness]} (local CLI)`;
  return {
    surface,
    observedModels: Array.from(observedModels),
    usageEntries,
  };
}
