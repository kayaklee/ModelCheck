import { randomUUID } from 'node:crypto';
import { DEFAULT_AUDIT_MODEL_CONCURRENCY, resolveModelConcurrency, runWithConcurrency } from './concurrency.js';
import type {
  ApiFormat,
  AuditConfig,
  AuditPreset,
  AuditProgressEvent,
  AuditReport,
  DiscoveredModel,
  HarnessPreflightResult,
  HttpApiFormat,
  ModelAuditReport,
  ModelDiscoveryResult,
  ProtocolProbeResult,
  ProtocolSurface,
} from './types.js';
import { resolveEndpoints, normalizeBaseUrl } from './url-resolver.js';
import { discoverModels, inferModelFamily } from './model-discovery.js';
import { detectSystemLocale, pickText } from './locale.js';
import {
  assertHarnessReady,
  discoverHarnessModels,
  HARNESS_DISPLAY_NAMES,
  normalizeHarnessName,
} from './harness/runner.js';
import { benchmarkHarness, nativeProtocol } from './harness/benchmark.js';
import { runHarnessCapabilitySuite } from './harness/suite.js';
import { loadDubiasBankMeta } from './fingerprint/dubias-core.js';
import { matchExpectedBankModel } from './fingerprint/expected-model.js';
import { runAuxiliaryProbes } from './protocol/auxiliary.js';
import { runModelProtocolSuites } from './protocol/runner.js';
import { analyzeProviderFingerprint } from './protocol/provider-fingerprint.js';
import { runAuthenticityAudit } from './fingerprint/authenticity.js';
import { evaluationRounds } from './evaluation-policy.js';
import { taskCountForPreset } from './intelligence/anti-degradation.js';
import { runPerformanceBenchmark } from './performance/benchmark.js';
import { runStabilityAudit } from './stability/runner.js';
import { runBoundarySuite } from './boundary/runner.js';
import { requestProtocolSample } from './protocol/availability.js';
import { gradeFromScore, summarizeUsageLedger, type UsageLedgerEntry } from './stats.js';
import { runAuditedModelDiagnosis } from './diagnosis.js';

export interface RunAuditCallbacks {
  onProgress?: (event: AuditProgressEvent) => void;
  signal?: AbortSignal;
}

function defaultModulesForPreset(preset: AuditPreset, overrides?: AuditConfig['modules']) {
  const base = {
    discovery: true,
    protocol: true,
    fingerprint: true,
    tokenizer: preset !== 'quick',
    promptInjection: true,
    antiDegradation: true,
    performance: true,
    stability: true,
    boundary: true,
  };
  return { ...base, ...(overrides ?? {}) };
}

function defaultContextTiersForPreset(preset: AuditPreset, overrides?: AuditConfig['boundary']): number[] {
  if (overrides?.contextTiers && overrides.contextTiers.length > 0) return overrides.contextTiers;
  if (preset === 'quick') return [16_000];
  if (preset === 'deep') return [16_000, 48_000, 96_000];
  return [16_000, 48_000];
}

function defaultStabilityForPreset(preset: AuditPreset, overrides?: AuditConfig['stability']) {
  const base =
    preset === 'quick'
      ? { sequentialCount: 3, burstWaves: 1, concurrency: 3, intervalMs: 200 }
      : preset === 'deep'
        ? { sequentialCount: 6, burstWaves: 3, concurrency: 4, intervalMs: 300 }
        : { sequentialCount: 4, burstWaves: 2, concurrency: 3, intervalMs: 250 };
  return { ...base, ...(overrides ?? {}) };
}

async function detectWorkingFormat(
  baseUrl: string,
  apiKey: string,
  model: string,
  preferred: AuditConfig['preferredProtocol'],
  timeoutMs: number,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal,
): Promise<ApiFormat> {
  if (preferred && preferred !== 'auto') return preferred;
  const endpoints = resolveEndpoints(baseUrl);
  const family = inferModelFamily(model);
  const candidates: HttpApiFormat[] =
    family === 'claude'
      ? ['anthropic', 'openai', 'responses']
      : family === 'gemini'
        ? ['gemini', 'openai', 'responses']
        : family === 'gpt'
          ? ['responses', 'openai', 'anthropic']
          : ['openai', 'responses', 'anthropic'];

  for (const fmt of candidates) {
    if (signal?.aborted) break;
    const res = await requestProtocolSample(
      { endpoints, apiKey, timeoutMs, extraHeaders, signal, prompt: 'OK', maxTokens: fmt === 'responses' ? 16 : 8 },
      model,
      fmt,
    );
    if (res.ok) return fmt;
  }
  return candidates[0];
}

function computeModelOverallScore(report: Omit<ModelAuditReport, 'overallScore' | 'overallGrade'>): number {
  const parts: { score: number; weight: number }[] = [];

  if (report.protocolSummary.overallCompatibilityScore !== null) {
    let protoScore = report.protocolSummary.overallCompatibilityScore;
    if (report.protocolSummary.multimodalMatrix?.silentDropDetected) protoScore = Math.max(0, protoScore - 10);
    parts.push({ score: protoScore, weight: 0.28 });
  }
  if (report.authenticity && report.authenticity.overallVerdict !== 'not_run') {
    parts.push({ score: report.authenticity.confidenceScore, weight: 0.35 });
  }
  if (report.stability && report.stability.totalRequests > 0) {
    parts.push({ score: report.stability.stabilityScore, weight: 0.16 });
  }
  if (report.boundary && report.boundary.probes.length > 0) {
    parts.push({ score: report.boundary.score, weight: 0.1 });
  }
  if (report.performance && report.performance.sampleCount > 0) {
    let perfScore = report.performance.successRatePct;
    if (report.performance.bufferedStreamCount > 0) perfScore -= 15;
    if ((report.performance.ttftMs.p50 ?? 0) > 8000) perfScore -= 10;
    else if ((report.performance.ttftMs.p50 ?? 0) > 4000) perfScore -= 5;
    parts.push({ score: Math.max(0, Math.min(100, perfScore)), weight: 0.11 });
  }

  if (parts.length === 0) return 0;
  const totalWeight = parts.reduce((s, p) => s + p.weight, 0);
  return Math.round(parts.reduce((s, p) => s + p.score * (p.weight / totalWeight), 0));
}

export async function runFullAudit(
  config: AuditConfig,
  callbacks: RunAuditCallbacks = {},
  existingRunId?: string,
): Promise<AuditReport> {
  const runId = existingRunId ?? `audit-${randomUUID().slice(0, 12)}`;
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  const preset: AuditPreset = config.preset ?? 'standard';
  const modelConcurrency = resolveModelConcurrency(config, DEFAULT_AUDIT_MODEL_CONCURRENCY);
  const locale = detectSystemLocale(config.locale);
  const harness = normalizeHarnessName(config.harness);
  const isHarness = Boolean(harness);
  const modules = defaultModulesForPreset(preset, config.modules);
  if (isHarness && (config.baseUrl || config.apiKey)) {
    throw new Error(pickText(locale, '本地登录和远程 API 不能同时指定。', 'Choose either local login or remote API credentials.'));
  }
  if (isHarness) {
    // Local agent harnesses inject their own system prompt, so raw empty-wrapper tokenizer probing is skipped.
    modules.tokenizer = false;
  }
  const timeoutMs = config.timeoutMs ?? 90_000;
  if (!isHarness && (!config.baseUrl || !config.apiKey)) {
    throw new Error(
      pickText(
        locale,
        '请提供 Base URL 与 API Key，或通过 --harness 指定本地 harness（claude / agy / codex）。',
        'Provide either baseUrl + apiKey, or a local --harness (claude | agy | codex).',
      ),
    );
  }
  const endpoints = !isHarness ? resolveEndpoints(config.baseUrl!) : undefined;
  const dubiasMeta = loadDubiasBankMeta();

  let completedSteps = 0;
  let totalSteps = 0; // The model count is known only after discovery.

  const emitProgress = (
    phase: AuditProgressEvent['phase'],
    message: string,
    extra?: { model?: string; probeId?: string; detail?: Record<string, unknown>; advance?: boolean },
  ) => {
    if (extra?.advance) completedSteps += 1;
    const percent = totalSteps ? Math.min(99, Math.round((completedSteps / totalSteps) * 100)) : 0;
    callbacks.onProgress?.({
      runId,
      timestamp: new Date().toISOString(),
      phase,
      model: extra?.model,
      probeId: extra?.probeId,
      message,
      completedSteps,
      totalSteps: Math.max(completedSteps, totalSteps),
      percent: phase === 'complete' && !callbacks.signal?.aborted ? 100 : percent,
      detail: extra?.detail,
    });
  };

  let harnessPreflight: HarnessPreflightResult | undefined;
  let discovery: ModelDiscoveryResult | undefined;

  if (harness) {
    emitProgress(
      'init',
      pickText(
        locale,
        `环境与登录预检 (${HARNESS_DISPLAY_NAMES[harness]})...`,
        `Pre-flight environment & authentication check (${HARNESS_DISPLAY_NAMES[harness]})...`,
      ),
    );
    try {
      harnessPreflight = await assertHarnessReady(harness, { locale, timeoutMs: Math.min(timeoutMs, 20_000) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emitProgress('error', msg);
      throw err;
    }
    emitProgress(
      'init',
      pickText(
        locale,
        `环境预检通过：${harnessPreflight.authDetail}`,
        `Pre-flight passed: ${harnessPreflight.authDetail}`,
      ),
    );
  } else {
    emitProgress(
      'init',
      pickText(
        locale,
        `初始化检测任务 (${preset} 模式) -> ${endpoints!.rootUrl}`,
        `Initializing audit (${preset} preset) -> ${endpoints!.rootUrl}`,
      ),
    );
  }

  const globalLedger: UsageLedgerEntry[] = [];

  // 1. Model Discovery
  if (modules.discovery && !callbacks.signal?.aborted) {
    if (harness) {
      emitProgress(
        'discovery',
        pickText(locale, `正在获取 ${HARNESS_DISPLAY_NAMES[harness]} 可用模型...`, `Listing models from ${HARNESS_DISPLAY_NAMES[harness]}...`),
      );
      const hDisc = await discoverHarnessModels(harness, {
        locale,
        matchExpectedBankCategory: (id) =>
          matchExpectedBankModel(
            id,
            dubiasMeta.models.map((m) => ({ id: m.id, displayName: m.display_name })),
          ),
      });
      discovery = hDisc.discovery;
      emitProgress(
        'discovery',
        pickText(locale, `发现 ${discovery.totalCount} 个可用模型`, `Discovered ${discovery.totalCount} model(s)`),
        { advance: true, detail: { totalModels: discovery.totalCount, families: discovery.families } },
      );
    } else {
      emitProgress(
        'discovery',
        pickText(locale, `正在拉取模型列表 (${endpoints!.modelsListOpenAI})...`, `Fetching models (${endpoints!.modelsListOpenAI})...`),
      );
      discovery = await discoverModels({
        baseUrl: config.baseUrl!,
        apiKey: config.apiKey!,
        timeoutMs,
        signal: callbacks.signal,
        extraHeaders: config.extraHeaders,
        matchExpectedBankCategory: (id) =>
          matchExpectedBankModel(
            id,
            dubiasMeta.models.map((m) => ({ id: m.id, displayName: m.display_name })),
          ),
      });
      emitProgress(
        'discovery',
        pickText(locale, `发现 ${discovery.totalCount} 个可用模型`, `Discovered ${discovery.totalCount} model(s)`),
        { advance: true, detail: { totalModels: discovery.totalCount, families: discovery.families } },
      );
    }
  }

  // Determine target models (supports 'all' / '*' to audit every discovered model!)
  let targetModels = (config.models ?? []).map((m) => m.trim()).filter(Boolean);
  const wantsAllModels = targetModels.some((m) => m.toLowerCase() === 'all' || m === '*');
  if (wantsAllModels && discovery && discovery.models.length > 0) {
    targetModels = discovery.models.map((m) => m.id);
  } else if (targetModels.length === 0) {
    if (harness) {
      const firstDiscovered = discovery?.models[0]?.id;
      targetModels = [firstDiscovered || 'default'];
    } else if (discovery && discovery.models.length > 0) {
      const preferred = discovery.models.find((m) => m.inFingerprintBank) ?? discovery.models[0];
      targetModels = [preferred.id];
    }
  }

  const targetSurfaces: ProtocolSurface[] = isHarness
    ? ['harness']
    : config.protocolSurfaces && config.protocolSurfaces.length > 0
      ? config.protocolSurfaces
      : ['auxiliary', 'openai_chat', 'openai_responses', 'anthropic_messages', 'gemini_native'];

  const stabilityCfg = defaultStabilityForPreset(preset, config.stability);
  const stabilityPlannedCount = modules.stability
    ? stabilityCfg.sequentialCount + stabilityCfg.burstWaves * stabilityCfg.concurrency
    : 0;
  const contextTiers = defaultContextTiersForPreset(preset, config.boundary);
  const boundaryPlannedCount = modules.boundary ? contextTiers.length + (isHarness ? 2 : 3) : 0;
  const antiDegradationRounds = evaluationRounds(preset, config.antiDegradationRounds);
  const fingerprintRounds = evaluationRounds(preset, config.fingerprintRounds);

  const perModelSteps =
    (modules.protocol ? (isHarness ? 6 : 22) : 0) +
    (modules.fingerprint ? 4 * fingerprintRounds : 0) +
    (modules.tokenizer ? 3 : 0) +
    (modules.promptInjection ? (isHarness ? 1 : 4) : 0) +
    (modules.antiDegradation ? antiDegradationRounds * taskCountForPreset(preset) : 0) +
    (modules.performance ? (config.benchmarkSamples ?? (preset === 'quick' ? 3 : preset === 'deep' ? 6 : 4)) : 0) +
    stabilityPlannedCount +
    boundaryPlannedCount;
  const diagnosisMode = config.diagnosisMode ?? 'auto';
  const willRunSelfDiagnosis = diagnosisMode === 'auto' || diagnosisMode === 'self';
  totalSteps = 2 + Math.max(1, targetModels.length) * Math.max(1, perModelSteps) + (willRunSelfDiagnosis ? 1 : 0);

  // 2. Gateway Auxiliary Probes (HTTP API mode only)
  let auxiliaryProbes: ProtocolProbeResult[] = [];
  if (!isHarness && modules.protocol && targetSurfaces.includes('auxiliary') && !callbacks.signal?.aborted) {
    emitProgress(
      'auxiliary',
      pickText(locale, '正在探测网关发现、鉴权、边界与伴随协议接口...', 'Probing gateway discovery, auth, boundary & auxiliary endpoints...'),
    );
    auxiliaryProbes = await runAuxiliaryProbes(
      {
        baseUrl: config.baseUrl!,
        apiKey: config.apiKey!,
        model: targetModels[0] ?? '',
        endpoints: endpoints!,
        preset,
        timeoutMs,
        includeCacheProbes: false,
        includeVisionProbes: false,
        includeForensicProbes: false,
        extraHeaders: config.extraHeaders,
        signal: callbacks.signal,
      },
      (probe) => {
        emitProgress('auxiliary', `[${probe.status.toUpperCase()}] ${probe.name}`, {
          probeId: probe.id,
          advance: true,
        });
      },
    );
    for (const p of auxiliaryProbes) {
      for (const t of p.turns) {
        if (t.usage) {
          globalLedger.push({
            module: 'auxiliary',
            model: targetModels[0] ?? '',
            success: t.httpStatus >= 200 && t.httpStatus < 300,
            usage: t.usage,
          });
        }
      }
    }
  }

  // 3. Per-Model Full Quality Audit
  const discoveredById = new Map<string, DiscoveredModel>((discovery?.models ?? []).map((m) => [m.id, m]));

  const auditModel = async (modelId: string, signal: AbortSignal) => {
    const modelStart = performance.now();
    const modelStartedAt = new Date().toISOString();
    const modelLedger: UsageLedgerEntry[] = [];
    const discoveredMeta = discoveredById.get(modelId);
    const family = discoveredMeta?.family ?? inferModelFamily(modelId);

    const includeCacheProbes = config.includeCacheProbes ?? preset !== 'quick';
    // Always run unfakeable OCR vision check across all supported protocols (catches HTTP 200 silent image drop!)
    const includeVisionProbes = config.includeVisionProbes ?? true;
    const includeForensicProbes = config.includeForensicProbes ?? true;

    let protocolSurfacesResult: Awaited<ReturnType<typeof runModelProtocolSuites>> | undefined;
    let harnessSuiteResult: Awaited<ReturnType<typeof runHarnessCapabilitySuite>> | undefined;
    if (modules.protocol) {
      if (harness && harnessPreflight) {
        emitProgress(
          'protocol',
          pickText(locale, `开始检测 ${modelId} 本地 Harness 能力探针...`, `Running ${HARNESS_DISPLAY_NAMES[harness]} capability probes for ${modelId}...`),
          { model: modelId },
        );
        harnessSuiteResult = await runHarnessCapabilitySuite({
          harness,
          preflight: harnessPreflight,
          model: modelId,
          preset,
          locale,
          timeoutMs,
          signal,
          onProbe: (probe) => {
            emitProgress('protocol', `[${modelId}] harness · ${probe.name} -> ${probe.status.toUpperCase()}`, {
              model: modelId,
              probeId: probe.id,
              advance: true,
            });
          },
        });
        for (const u of harnessSuiteResult.usageEntries) {
          const entry: UsageLedgerEntry = {
            module: u.module,
            model: modelId,
            success: u.success,
            pureText: u.pureText,
            label: u.label,
            usage: u.usage,
          };
          modelLedger.push(entry);
        }
      } else {
        emitProgress(
          'protocol',
          pickText(locale, `开始检测 ${modelId} 多协议兼容性矩阵...`, `Running multi-protocol compatibility matrix for ${modelId}...`),
          { model: modelId },
        );
        protocolSurfacesResult = await runModelProtocolSuites(
          {
            baseUrl: config.baseUrl!,
            apiKey: config.apiKey!,
            model: modelId,
            endpoints: endpoints!,
            preset,
            timeoutMs,
            includeCacheProbes,
            includeVisionProbes,
            includeForensicProbes,
            extraHeaders: config.extraHeaders,
            signal,
          },
          targetSurfaces,
          (probe) => {
            emitProgress('protocol', `[${modelId}] ${probe.surface} · ${probe.name} -> ${probe.status.toUpperCase()}`, {
              model: modelId,
              probeId: probe.id,
              advance: true,
            });
          },
        );
        for (const u of protocolSurfacesResult.usageEntries) {
          const entry: UsageLedgerEntry = {
            module: u.module,
            model: modelId,
            success: u.success,
            pureText: u.pureText,
            label: u.label,
            usage: u.usage,
          };
          modelLedger.push(entry);
        }
      }
    }

    // A capability-only audit needs no raw HTTP format probe.
    const needsHttpFormat = modules.fingerprint || modules.tokenizer || modules.promptInjection ||
      modules.performance || modules.stability || modules.boundary || willRunSelfDiagnosis;
    const client = benchmarkHarness(modelId);
    const taskProtocol = !needsHttpFormat ? (client ? nativeProtocol[client] : 'openai') : undefined;
    const primaryProtocol: ApiFormat = isHarness
      ? 'harness'
      : config.preferredProtocol && config.preferredProtocol !== 'auto'
        ? config.preferredProtocol
        : protocolSurfacesResult?.bestFormatForModel ?? taskProtocol ??
          (await detectWorkingFormat(
            config.baseUrl!,
            config.apiKey!,
            modelId,
            config.preferredProtocol,
            timeoutMs,
            config.extraHeaders,
            signal,
          ));

    // 3b. Multi-Layer Authenticity, Prompt Injection & Anti-Degradation Audit
    let authenticityReport: ModelAuditReport['authenticity'];
    if (
      (modules.fingerprint || modules.tokenizer || modules.promptInjection || modules.antiDegradation) &&
      !signal.aborted
    ) {
      const auth = await runAuthenticityAudit({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        harness,
        harnessBinaryPath: harnessPreflight?.binaryPath,
        locale,
        model: modelId,
        format: primaryProtocol,
        reasoningEffort: config.reasoningEffort,
        runFingerprint: modules.fingerprint,
        runTokenizer: modules.tokenizer,
        runPromptInjection: modules.promptInjection,
        runAntiDegradation: modules.antiDegradation,
        antiDegradationPreset: preset,
        quickAntiDegradation: preset === 'quick',
        antiDegradationRounds,
        fingerprintRounds,
        questionMode: config.questionMode,
        protocolForensics:
          protocolSurfacesResult?.forensics ??
          (harnessSuiteResult ? { reportedModelsObserved: harnessSuiteResult.observedModels } : undefined),
        timeoutMs: config.timeoutMs,
        signal,
        extraHeaders: config.extraHeaders,
        onProgress: (phase, msg) =>
          emitProgress(phase, `[${modelId}] ${msg}`, { model: modelId, advance: true }),
      });
      authenticityReport = auth.report;
      for (const u of auth.usageEntries) {
        const entry: UsageLedgerEntry = {
          module: u.module,
          model: modelId,
          success: u.success,
          pureText: !isHarness && u.module === 'fingerprint' && (u.usage?.reasoningTokens ?? 0) === 0,
          label: u.module,
          usage: u.usage,
        };
        modelLedger.push(entry);
      }
    }

    // 3c. Streaming Latency (TTFT / TPOT / ITL / TPS) Benchmark
    let performanceReport: ModelAuditReport['performance'];
    if (modules.performance && !signal.aborted) {
      const sampleCount = config.benchmarkSamples ?? (preset === 'quick' ? 3 : preset === 'deep' ? 6 : 4);
      emitProgress(
        'performance',
        pickText(
          locale,
          `[${modelId}] 开始流式首 Token / 单 Token 耗时基准测试 (${sampleCount} 轮)...`,
          `[${modelId}] Running streaming TTFT/TPOT benchmark (${sampleCount} samples)...`,
        ),
        { model: modelId },
      );
      const perf = await runPerformanceBenchmark({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        harness,
        harnessBinaryPath: harnessPreflight?.binaryPath,
        model: modelId,
        format: primaryProtocol,
        samples: sampleCount,
        timeoutMs,
        signal,
        extraHeaders: config.extraHeaders,
        onSample: (sample) =>
          emitProgress(
            'performance',
            `[${modelId}] #${sample.index}/${sampleCount} (${sample.promptProfile}): TTFT=${sample.ttftMs ?? '-'}ms, TPOT=${sample.tpotMs ?? '-'}ms/tok, ${sample.tokensPerSecond ?? '-'} tok/s`,
            { model: modelId, advance: true },
          ),
      });
      performanceReport = perf.report;
      for (let pi = 0; pi < perf.usages.length; pi += 1) {
        const u = perf.usages[pi];
        const entry: UsageLedgerEntry = {
          module: 'performance',
          model: modelId,
          success: u.success,
          pureText: !isHarness && (u.usage?.reasoningTokens ?? 0) === 0,
          label: `perf.sample_${pi + 1}`,
          usage: u.usage,
        };
        modelLedger.push(entry);
      }
    }

    // 3d. API Stability & Concurrency Burst Stress Audit
    let stabilityReport: ModelAuditReport['stability'];
    if (modules.stability && !signal.aborted) {
      emitProgress(
        'stability',
        pickText(
          locale,
          `[${modelId}] 开始稳定性与并发压测 (${stabilityCfg.sequentialCount} 串行基线 + ${stabilityCfg.burstWaves}×${stabilityCfg.concurrency} 并发波)...`,
          `[${modelId}] Running stability & burst stress test (${stabilityCfg.sequentialCount} seq + ${stabilityCfg.burstWaves}x${stabilityCfg.concurrency} burst)...`,
        ),
        { model: modelId },
      );
      const stab = await runStabilityAudit({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        harness,
        harnessBinaryPath: harnessPreflight?.binaryPath,
        locale,
        model: modelId,
        format: primaryProtocol,
        sequentialCount: stabilityCfg.sequentialCount,
        burstWaves: stabilityCfg.burstWaves,
        concurrency: stabilityCfg.concurrency,
        intervalMs: stabilityCfg.intervalMs,
        timeoutMs,
        signal,
        extraHeaders: config.extraHeaders,
        onProbe: (probe, total) =>
          emitProgress(
            'stability',
            `[${modelId}] ${probe.index}/${total} (${probe.phase === 'burst' ? `W${probe.wave}#${probe.slot}` : 'SEQ'}): ${probe.ok ? `OK ${probe.totalMs}ms (TTFT ${probe.ttftMs ?? '-'}ms)` : `FAIL ${probe.httpStatus} ${probe.errorCategory ?? ''}`}`,
            { model: modelId, advance: true },
          ),
      });
      stabilityReport = stab.report;
      for (let si = 0; si < stab.usages.length; si += 1) {
        const u = stab.usages[si];
        const entry: UsageLedgerEntry = {
          module: 'stability',
          model: modelId,
          success: u.success,
          pureText: !isHarness && (u.usage?.reasoningTokens ?? 0) === 0,
          label: `stability.probe_${si + 1}`,
          usage: u.usage,
        };
        modelLedger.push(entry);
      }
    }

    // 3e. Boundary & Extreme Edge-Case Suite (Stepped Long Context, Timeout Recovery, Truncation, Unicode)
    let boundaryReport: ModelAuditReport['boundary'];
    if (modules.boundary && !signal.aborted) {
      emitProgress(
        'boundary',
        pickText(
          locale,
          `[${modelId}] 开始边界与极限场景测试 (超长上下文 ${contextTiers.map((n) => `${Math.round(n / 1000)}k`).join('/')}, 超时恢复, Unicode)...`,
          `[${modelId}] Running boundary suite (${contextTiers.map((n) => `${Math.round(n / 1000)}k`).join('/')} context, timeout recovery, Unicode)...`,
        ),
        { model: modelId },
      );
      const bnd = await runBoundarySuite({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        harness,
        harnessBinaryPath: harnessPreflight?.binaryPath,
        locale,
        model: modelId,
        format: primaryProtocol,
        contextTiers,
        timeoutMs: config.timeoutMs,
        signal,
        extraHeaders: config.extraHeaders,
        onProgress: (msg) => emitProgress('boundary', `[${modelId}] ${msg}`, { model: modelId, advance: true }),
      });
      boundaryReport = bnd.report;
      for (const u of bnd.usages) {
        const entry: UsageLedgerEntry = {
          module: 'boundary',
          model: modelId,
          success: u.success,
          pureText: u.pureText,
          label: u.label,
          usage: u.usage,
        };
        modelLedger.push(entry);
      }
    }

    // Aggregate protocol summary
    const surfaces = harnessSuiteResult ? [harnessSuiteResult.surface] : protocolSurfacesResult?.surfaces ?? [];
    const supportedSurfaces: ProtocolSurface[] = harnessSuiteResult
      ? ['harness']
      : protocolSurfacesResult?.supportedSurfaces ?? [];
    const totalProbes = surfaces.reduce((s, sf) => s + sf.total, 0);
    const passed = surfaces.reduce((s, sf) => s + sf.passed, 0);
    const failed = surfaces.reduce((s, sf) => s + sf.failed, 0);
    const warned = surfaces.reduce((s, sf) => s + sf.warned, 0);
    const unsupported = surfaces.reduce((s, sf) => s + sf.unsupported, 0);
    const skipped = surfaces.reduce((s, sf) => s + sf.skipped, 0);

    const supportedScores = surfaces
      .filter((s) => s.supported && s.compatibilityScore !== null)
      .map((s) => s.compatibilityScore as number);
    const overallCompatibilityScore =
      supportedScores.length > 0
        ? Math.round(supportedScores.reduce((a, b) => a + b, 0) / supportedScores.length)
        : surfaces.length > 0
          ? 0
          : null;

    const resolvedModelId =
      modelId === 'default' && authenticityReport?.forensics.reportedModelsObserved[0]
        ? authenticityReport.forensics.reportedModelsObserved[0]
        : modelId;
    const resolvedFamily = resolvedModelId !== modelId ? inferModelFamily(resolvedModelId) : family;

    const modelUsage = summarizeUsageLedger(modelLedger, resolvedModelId, locale);
    const providerFingerprint =
      !isHarness && (surfaces.length > 0 || auxiliaryProbes.length > 0)
        ? analyzeProviderFingerprint({
            baseUrl: config.baseUrl!,
            model: resolvedModelId,
            family: resolvedFamily,
            discovery,
            auxiliaryProbes,
            surfaces,
          })
        : undefined;

    const partialReport: Omit<ModelAuditReport, 'overallScore' | 'overallGrade'> = {
      model: resolvedModelId,
      displayName: discoveredMeta?.displayName,
      family: resolvedFamily,
      primaryProtocol,
      startedAt: modelStartedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Math.round(performance.now() - modelStart),
      protocolSummary: {
        supportedSurfaces,
        totalProbes,
        passed,
        failed,
        warned,
        unsupported,
        skipped,
        overallCompatibilityScore,
        surfaces,
        providerFingerprint,
        multimodalMatrix: protocolSurfacesResult?.multimodalMatrix,
      },
      authenticity: authenticityReport,
      performance: performanceReport,
      stability: stabilityReport,
      boundary: boundaryReport,
      usage: modelUsage,
    };

    const overallScore = computeModelOverallScore(partialReport);
    return {
      report: { ...partialReport, overallScore, overallGrade: gradeFromScore(overallScore) },
      ledger: modelLedger,
    };
  };

  const results = await runWithConcurrency(targetModels, modelConcurrency, callbacks.signal, auditModel);
  // Report and billing order must follow selection order even if a later model finishes first.
  for (const { ledger } of results) globalLedger.push(...ledger);

  const sanitizedBaseUrl = harness
    ? `harness://${harness}`
    : normalizeBaseUrl(config.baseUrl!).href.replace(/\/+$/, '');
  const report: AuditReport = {
    id: runId,
    schemaVersion: 'model-check.report.v1',
    locale,
    targetMode: isHarness ? 'harness' : 'api',
    harness,
    harnessPreflight,
    createdAt: startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - t0),
    baseUrl: sanitizedBaseUrl,
    preset,
    status: callbacks.signal?.aborted ? 'cancelled' : 'completed',
    discovery,
    auxiliaryProbes,
    modelConcurrency: Math.min(modelConcurrency, targetModels.length),
    models: results.map(({ report }) => report),
    totalUsage: summarizeUsageLedger(globalLedger, undefined, locale),
  };

  // 4. Optional LLM-Powered Diagnostic Summary via Audited Model (CLI / Web UI default; deferred when run by Skill Agent)
  if (willRunSelfDiagnosis && report.models.length > 0 && !callbacks.signal?.aborted) {
    report.diagnosis = await runAuditedModelDiagnosis(report, {
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      harness,
      harnessBinaryPath: harnessPreflight?.binaryPath,
      diagnosisModel: config.diagnosisModel,
      locale,
      timeoutMs: config.timeoutMs,
      signal: callbacks.signal,
      extraHeaders: config.extraHeaders,
      onProgress: (msg) => emitProgress('diagnosis', msg, { advance: true }),
    });
    for (const attempt of report.diagnosis.analysisAttempts ?? []) {
      globalLedger.push({
        module: 'diagnosis', model: config.diagnosisModel ?? report.diagnosis.analyzerModel,
        label: 'diagnosis', usage: attempt.usage, success: attempt.outcome === 'completed',
      });
    }
    report.totalUsage = summarizeUsageLedger(globalLedger, undefined, locale);
    if (callbacks.signal?.aborted) report.status = 'cancelled';
    report.finishedAt = new Date().toISOString();
    report.durationMs = Math.round(performance.now() - t0);
  }

  emitProgress(
    'complete',
    report.status === 'cancelled'
      ? pickText(locale, '检测已取消。', 'Audit cancelled.')
      : pickText(
          locale,
          `检测完成！总耗时 ${(report.durationMs / 1000).toFixed(1)}s，总消耗 ${report.totalUsage.totalTokens} tokens`,
          `Audit complete! Duration ${(report.durationMs / 1000).toFixed(1)}s, total usage ${report.totalUsage.totalTokens} tokens`,
        ),
  );
  return report;
}
