import type {
  ApiFormat,
  AuditReport,
  DiagnosisCategory,
  DiagnosisSeverity,
  DiagnosisSource,
  DiagnosticAnalysis,
  DiagnosticIssueAnalysis,
  HarnessName,
  ModelAuditReport,
  ModelDiagnosticHighlight,
  NormalizedUsage,
  ProtocolProbeResult,
} from './types.js';
import { executeInstrumentedRequest } from './http-client.js';
import { executeHarnessPrompt } from './harness/runner.js';
import { detectSystemLocale, pickText, type ReportLocale } from './locale.js';
import { parseJsonSafe } from './protocol/helpers.js';
import { endpointForFormat, resolveEndpoints } from './url-resolver.js';

export interface ProbeIssueEntry {
  id: string;
  name: string;
  surface: string;
  category: string;
  status: string;
  httpStatus?: number;
  diagnostic?: string;
  failedAssertions: { name: string; severity: string; expected?: string; actual?: string }[];
  responseExcerpt?: string;
}

export interface ModelIssueDigest {
  model: string;
  family: string;
  overallScore: number;
  overallGrade: string;
  primaryProtocol?: ApiFormat;
  supportedSurfaces: string[];
  unsupportedSurfaces: string[];
  providerGuess?: string;
  authenticity?: {
    verdict: string;
    confidenceScore: number;
    summary: string;
    dubiasTop1?: string;
    dubiasExpected?: string;
    dubiasMatch?: string;
    tokenizerStatus?: string;
    tokenizerOverhead?: number;
    tokenizerDrift?: boolean;
    signatureIntegrity?: string;
    thinkingDrop?: string;
    warnings: string[];
  };
  promptInjection?: {
    verdict: string;
    confidencePct: number;
    bareInputTokens: number[];
    estimatedInjectedTokens: number | null;
    unexpectedCacheReadTokens: number;
    dynamicBaselineDrift: boolean;
    userSystemPromptBehavior: string;
    phantomToolsDetected: string[];
    personaBleedSignals: string[];
    reportedExtraInstructionSummary?: string;
    signals: string[];
    summary: string;
  };
  antiDegradationStats?: {
    overallScore: number;
    presetUsed?: string;
    suiteName?: string;
    capabilityTier?: string;
    benchmarkPosition?: string;
    closestReferenceModels?: { model: string; score: number; tier: string }[];
    pillarScores?: { pillar: string; label: string; score: number; weight: number }[];
    sessionCount: number;
    degradedSessionCount: number;
    degradationProbabilityPct: number;
    sessionDegradationCi95: [number, number];
    taskDegradationRatePct: number;
    minSessionScore: number;
    maxSessionScore: number;
    intermittentDegradationDetected: boolean;
    observedModelsAcrossSessions: string[];
    perSessionScores: { sessionIndex: number; score: number; degraded: boolean; passed: string }[];
    flags: string[];
  };
  antiDegradationIssues: {
    id: string;
    name: string;
    sessionIndex?: number;
    score: number;
    diagnostic?: string;
    failedAssertions: { name: string; expected?: string; actual?: string }[];
  }[];
  multimodalIssues: {
    silentDropDetected: boolean;
    crossProtocolInconsistency: boolean;
    warnings: string[];
    brokenRows: { surface: string; singleImageOcr: string; multiImage: string; pdfDocument: string }[];
  } | null;
  protocolIssues: ProbeIssueEntry[];
  stabilityIssues: {
    verdict: string;
    availabilityPct: number;
    stabilityScore: number;
    rateLimitCount: number;
    serverErrorCount: number;
    timeoutCount: number;
    incompleteStreamCount: number;
    emptyResponseCount: number;
    ttftDegradationRatio: number | null;
    maxChunkStallMs: number | null;
    routingDriftDetected: boolean;
    observedModels: string[];
    warnings: string[];
  } | null;
  boundaryIssues: {
    score: number;
    maxVerifiedContextTokens: number | null;
    silentContextTruncationDetected: boolean;
    timeoutRecoveryOk: boolean;
    outputTruncationSignalOk: boolean;
    unicodeIntegrityOk: boolean;
    warnings: string[];
    failedProbes: { id: string; name: string; status: string; diagnostic: string }[];
  } | null;
  performanceIssues: {
    successRatePct: number;
    ttftP50Ms: number | null;
    tpotP50Ms: number | null;
    tpsP50: number | null;
    bufferedStreamCount: number;
  } | null;
  billingIssues: {
    verdict: string;
    pureTextInputRatio: number | null;
    pureTextOutputRatio: number | null;
    arithmeticMismatchCount: number;
    warnings: string[];
  } | null;
}

export interface ReportIssueDigest {
  schemaVersion: 'model-check.digest.v1';
  reportId: string;
  locale: ReportLocale;
  targetMode: 'api' | 'harness';
  baseUrl: string;
  harness?: HarnessName;
  preset: string;
  totalProblemCount: number;
  discoveryError?: string;
  auxiliaryIssues: ProbeIssueEntry[];
  models: ModelIssueDigest[];
}

function summarizeProbeIssue(p: ProtocolProbeResult): ProbeIssueEntry {
  const failedAssertions = (p.assertions ?? [])
    .filter((a) => !a.passed)
    .slice(0, 6)
    .map((a) => ({
      name: a.name,
      severity: a.severity,
      expected: a.expected?.slice(0, 100),
      actual: a.actual?.slice(0, 140),
    }));
  const firstTurn = p.turns?.[0];
  const lastTurn = p.turns?.[p.turns.length - 1];
  const excerptSource = lastTurn?.responseBodyPreview || firstTurn?.responseBodyPreview;
  return {
    id: p.id,
    name: p.name,
    surface: p.surface,
    category: p.category,
    status: p.status,
    httpStatus: lastTurn?.httpStatus ?? firstTurn?.httpStatus,
    diagnostic: p.diagnostic?.slice(0, 260),
    failedAssertions,
    responseExcerpt: excerptSource ? excerptSource.slice(0, 220) : undefined,
  };
}

/**
 * Extracts a compact, complete, secret-free issue digest from an AuditReport.
 * Designed both for audited-model self-diagnosis in CLI mode and for direct Agent analysis in Skill mode.
 */
export function extractReportIssueDigest(report: AuditReport): ReportIssueDigest {
  const locale: ReportLocale = report.locale ?? detectSystemLocale();
  let totalProblemCount = 0;

  const discoveryError =
    report.discovery && (report.discovery.status === 'fail' || report.discovery.totalCount === 0)
      ? report.discovery.error || `HTTP ${report.discovery.httpStatus}, 0 models discovered`
      : undefined;
  if (discoveryError) totalProblemCount += 1;

  const auxiliaryIssues = (report.auxiliaryProbes ?? [])
    .filter((p) => p.status === 'fail' || p.status === 'warn' || p.status === 'evidence_insufficient')
    .map(summarizeProbeIssue);
  totalProblemCount += auxiliaryIssues.length;

  const models: ModelIssueDigest[] = (report.models ?? []).map((m) => {
    const auth = m.authenticity;
    const pi = auth?.promptInjection;
    const authHasIssue = Boolean(
      auth &&
        auth.overallVerdict !== 'not_run' &&
        (auth.overallVerdict === 'likely_spoofed' ||
          auth.overallVerdict === 'suspected_mismatch' ||
          auth.overallVerdict === 'uncertain' ||
          auth.warnings.length > 0),
    );
    if (authHasIssue) totalProblemCount += Math.max(1, auth!.warnings.length);

    const piHasIssue = Boolean(pi && (pi.verdict === 'confirmed' || pi.verdict === 'suspected'));
    if (piHasIssue && !authHasIssue) totalProblemCount += 1;

    const deg = auth?.antiDegradation;
    const antiDegradationStats = deg
      ? {
          overallScore: deg.overallScore,
          presetUsed: deg.presetUsed,
          suiteName: deg.suiteName,
          capabilityTier: deg.capabilityTier,
          benchmarkPosition: deg.benchmarkComparison?.positionSummary,
          closestReferenceModels: deg.benchmarkComparison?.closestAnchors.map((a) => ({
            model: a.model,
            score: a.score,
            tier: a.tier,
          })),
          pillarScores: deg.pillarScores?.map((p) => ({
            pillar: p.pillar,
            label: p.label,
            score: p.score,
            weight: p.weight,
          })),
          sessionCount: deg.sessionCount ?? 1,
          degradedSessionCount: deg.degradedSessionCount ?? (deg.overallScore < 42 ? 1 : 0),
          degradationProbabilityPct: deg.degradationProbabilityPct ?? (deg.overallScore < 42 ? 100 : 0),
          sessionDegradationCi95: deg.sessionDegradationCi95 ?? [0, 0],
          taskDegradationRatePct: deg.taskDegradationRatePct ?? 0,
          minSessionScore: deg.minSessionScore ?? deg.overallScore,
          maxSessionScore: deg.maxSessionScore ?? deg.overallScore,
          intermittentDegradationDetected: Boolean(deg.intermittentDegradationDetected),
          observedModelsAcrossSessions: deg.observedModelsAcrossSessions ?? [],
          perSessionScores: (deg.sessions ?? []).map((s) => ({
            sessionIndex: s.sessionIndex,
            score: s.score,
            degraded: s.degraded,
            passed: `${s.passedCount}/${s.totalCount}`,
          })),
          flags: deg.degradationFlags ?? [],
        }
      : undefined;

    const antiDegradationIssues = (deg?.tasks ?? [])
      .filter((t) => {
        if (t.error) return true;
        if (t.isGuardTask === false) return t.score < 30;
        return !t.passed || t.score < 70;
      })
      .map((t) => ({
        id: t.id,
        name: t.name,
        sessionIndex: t.sessionIndex,
        score: t.score,
        diagnostic: (t.diagnostic || t.error)?.slice(0, 220),
        failedAssertions: (t.assertions ?? [])
          .filter((a) => !a.passed)
          .slice(0, 5)
          .map((a) => ({
            name: a.name,
            expected: a.expected?.slice(0, 80),
            actual: a.actual?.slice(0, 120),
          })),
      }));
    totalProblemCount += antiDegradationIssues.length;
    if (antiDegradationStats?.intermittentDegradationDetected) totalProblemCount += 1;

    const mm = m.protocolSummary?.multimodalMatrix;
    const brokenRows = (mm?.rows ?? [])
      .filter(
        (r) =>
          r.supported &&
          (r.singleImageOcr === 'silent_drop' ||
            r.singleImageOcr === 'fail' ||
            r.multiImage === 'silent_drop' ||
            r.multiImage === 'fail' ||
            r.pdfDocument === 'silent_drop' ||
            r.pdfDocument === 'fail'),
      )
      .map((r) => ({
        surface: r.surface,
        singleImageOcr: r.singleImageOcr,
        multiImage: r.multiImage,
        pdfDocument: r.pdfDocument,
      }));
    const multimodalIssues =
      mm && (mm.silentDropDetected || mm.crossProtocolInconsistency || mm.warnings.length > 0 || brokenRows.length > 0)
        ? {
            silentDropDetected: mm.silentDropDetected,
            crossProtocolInconsistency: mm.crossProtocolInconsistency,
            warnings: mm.warnings,
            brokenRows,
          }
        : null;
    if (multimodalIssues) totalProblemCount += Math.max(1, multimodalIssues.warnings.length);

    const protocolIssues: ProbeIssueEntry[] = [];
    const unsupportedSurfaces: string[] = [];
    for (const sf of m.protocolSummary?.surfaces ?? []) {
      if (!sf.supported) unsupportedSurfaces.push(sf.surface);
      for (const p of sf.probes ?? []) {
        if (p.status === 'fail' || p.status === 'warn' || p.status === 'evidence_insufficient') {
          protocolIssues.push(summarizeProbeIssue(p));
        }
      }
    }
    totalProblemCount += protocolIssues.length;

    const st = m.stability;
    const hasStabIssue = Boolean(
      st &&
        (st.verdict === 'degraded' ||
          st.verdict === 'unstable' ||
          st.failureCount > 0 ||
          st.routingDriftDetected ||
          st.warnings.length > 0),
    );
    const stabilityIssues = hasStabIssue && st
      ? {
          verdict: st.verdict,
          availabilityPct: st.availabilityPct,
          stabilityScore: st.stabilityScore,
          rateLimitCount: st.rateLimitCount,
          serverErrorCount: st.serverErrorCount,
          timeoutCount: st.timeoutCount,
          incompleteStreamCount: st.incompleteStreamCount,
          emptyResponseCount: st.emptyResponseCount,
          ttftDegradationRatio: st.ttftDegradationRatio,
          maxChunkStallMs: st.maxChunkStallMs,
          routingDriftDetected: st.routingDriftDetected,
          observedModels: st.observedModels,
          warnings: st.warnings,
        }
      : null;
    if (stabilityIssues) totalProblemCount += Math.max(1, stabilityIssues.warnings.length);

    const b = m.boundary;
    const failedBndProbes = (b?.probes ?? [])
      .filter((p) => p.status === 'fail' || p.status === 'warn')
      .map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        diagnostic: p.diagnostic.slice(0, 220),
      }));
    const hasBndIssue = Boolean(
      b &&
        (b.silentContextTruncationDetected ||
          !b.timeoutRecoveryOk ||
          !b.outputTruncationSignalOk ||
          !b.unicodeIntegrityOk ||
          b.warnings.length > 0 ||
          failedBndProbes.length > 0),
    );
    const boundaryIssues = hasBndIssue && b
      ? {
          score: b.score,
          maxVerifiedContextTokens: b.maxVerifiedContextTokens,
          silentContextTruncationDetected: b.silentContextTruncationDetected,
          timeoutRecoveryOk: b.timeoutRecoveryOk,
          outputTruncationSignalOk: b.outputTruncationSignalOk,
          unicodeIntegrityOk: b.unicodeIntegrityOk,
          warnings: b.warnings,
          failedProbes: failedBndProbes,
        }
      : null;
    if (boundaryIssues) totalProblemCount += Math.max(1, failedBndProbes.length + boundaryIssues.warnings.length);

    const pf = m.performance;
    const hasPerfIssue = Boolean(
      pf && (pf.failureCount > 0 || pf.bufferedStreamCount > 0 || (pf.ttftMs.p50 ?? 0) > 6000),
    );
    const performanceIssues = hasPerfIssue && pf
      ? {
          successRatePct: pf.successRatePct,
          ttftP50Ms: pf.ttftMs.p50,
          tpotP50Ms: pf.tpotMs.p50,
          tpsP50: pf.tokensPerSecond.p50,
          bufferedStreamCount: pf.bufferedStreamCount,
        }
      : null;
    if (performanceIssues) totalProblemCount += 1;

    const ba = m.usage?.billingAudit;
    const hasBillingIssue = Boolean(
      ba &&
        (ba.verdict === 'suspected_inflation' ||
          ba.verdict === 'underreported_or_anomalous' ||
          ba.arithmeticMismatchCount > 0 ||
          ba.warnings.length > 0),
    );
    const billingIssues = hasBillingIssue && ba
      ? {
          verdict: ba.verdict,
          pureTextInputRatio: ba.pureTextInputRatio,
          pureTextOutputRatio: ba.pureTextOutputRatio,
          arithmeticMismatchCount: ba.arithmeticMismatchCount,
          warnings: ba.warnings,
        }
      : null;
    if (billingIssues) totalProblemCount += Math.max(1, billingIssues.warnings.length);

    return {
      model: m.model,
      family: m.family,
      overallScore: m.overallScore,
      overallGrade: m.overallGrade,
      primaryProtocol: m.primaryProtocol,
      supportedSurfaces: m.protocolSummary?.supportedSurfaces ?? [],
      unsupportedSurfaces,
      providerGuess: m.protocolSummary?.providerFingerprint
        ? `${m.protocolSummary.providerFingerprint.primaryMatch.name} (${m.protocolSummary.providerFingerprint.primaryMatch.confidencePct}%) — ${m.protocolSummary.providerFingerprint.upstreamBackendGuess}`
        : undefined,
      authenticity:
        auth && auth.overallVerdict !== 'not_run'
          ? {
              verdict: auth.overallVerdict,
              confidenceScore: auth.confidenceScore,
              summary: auth.summary,
              dubiasTop1: auth.dubias?.prediction,
              dubiasExpected: auth.dubias?.expectedCategory,
              dubiasMatch: auth.dubias?.expectedMatch,
              tokenizerStatus: auth.tokenizer?.claimCheck?.status ?? auth.tokenizer?.status,
              tokenizerOverhead: auth.tokenizer?.estimatedHiddenOverheadTokens,
              tokenizerDrift: auth.tokenizer?.baselineDrift,
              signatureIntegrity: auth.forensics.signatureIntegrityStatus,
              thinkingDrop: auth.forensics.thinkingDropStatus,
              warnings: auth.warnings,
            }
          : undefined,
      promptInjection: pi
        ? {
            verdict: pi.verdict,
            confidencePct: pi.confidencePct,
            bareInputTokens: pi.bareInputTokens,
            estimatedInjectedTokens: pi.estimatedInjectedTokens,
            unexpectedCacheReadTokens: pi.unexpectedCacheReadTokens,
            dynamicBaselineDrift: pi.dynamicBaselineDrift,
            userSystemPromptBehavior: pi.userSystemPromptBehavior,
            phantomToolsDetected: pi.phantomToolsDetected,
            personaBleedSignals: pi.personaBleedSignals,
            reportedExtraInstructionSummary: pi.reportedExtraInstructionSummary,
            signals: pi.signals,
            summary: pi.summary,
          }
        : undefined,
      antiDegradationStats,
      antiDegradationIssues,
      multimodalIssues,
      protocolIssues,
      stabilityIssues,
      boundaryIssues,
      performanceIssues,
      billingIssues,
    };
  });

  return {
    schemaVersion: 'model-check.digest.v1',
    reportId: report.id,
    locale,
    targetMode: report.targetMode ?? 'api',
    baseUrl: report.baseUrl,
    harness: report.harness,
    preset: report.preset,
    totalProblemCount,
    discoveryError,
    auxiliaryIssues,
    models,
  };
}

/**
 * Compact representation of the issue digest tailored for LLM prompts (deduplicates repeated identical surface errors
 * while preserving every affected probe ID so prompt size stays modest).
 */
function compactDigestForPrompt(digest: ReportIssueDigest): Record<string, unknown> {
  return {
    reportId: digest.reportId,
    targetMode: digest.targetMode,
    baseUrl: digest.baseUrl,
    harness: digest.harness,
    preset: digest.preset,
    totalProblemCount: digest.totalProblemCount,
    discoveryError: digest.discoveryError,
    auxiliaryIssues: digest.auxiliaryIssues,
    models: digest.models.map((m) => {
      // Group identical HTTP 4xx/5xx error messages on the same surface to keep prompt dense yet complete
      const bySignature = new Map<string, ProbeIssueEntry[]>();
      for (const p of m.protocolIssues) {
        const errSig =
          p.status === 'fail' && p.httpStatus && p.httpStatus >= 400 && p.diagnostic
            ? `${p.surface}|${p.httpStatus}|${p.diagnostic.slice(0, 90)}`
            : `single|${p.id}`;
        const list = bySignature.get(errSig) ?? [];
        list.push(p);
        bySignature.set(errSig, list);
      }
      const compactedProtocolIssues = Array.from(bySignature.values()).map((group) => {
        if (group.length === 1) return group[0];
        return {
          groupedSurface: group[0].surface,
          count: group.length,
          probeIds: group.map((g) => g.id),
          status: group[0].status,
          httpStatus: group[0].httpStatus,
          sharedDiagnostic: group[0].diagnostic,
          sampleExcerpt: group[0].responseExcerpt,
        };
      });
      return {
        ...m,
        protocolIssues: compactedProtocolIssues,
      };
    }),
  };
}

export function buildDiagnosisPrompt(digest: ReportIssueDigest, locale: ReportLocale): string {
  const compactJson = JSON.stringify(compactDigestForPrompt(digest), null, 2);
  if (locale === 'zh') {
    return [
      '你是资深的 LLM API 网关与模型质量诊断工程师。下面是一份 ModelCheck 自动化质量审计报告的完整问题摘要（JSON）。',
      '请基于摘要中的真实证据，对报告中检出的**所有问题与告警**进行简明、准确、可落地的根因分析，输出严格合法的 JSON（不要输出 Markdown 代码块围栏或任何额外解释文字）。',
      '',
      '分析要求：',
      '1. **覆盖全面但智能聚类**：不要遗漏任何失败/告警探针、真实性异常、提示词注入、防降智失分、多模态丢图、稳定性/边界或计费问题；若同一协议面有多个探针因完全相同的根因失败（例如同组 API Key 禁止 `/v1/messages` 返回 403），应合并为 1 条问题并在 `affectedItems` 中列出全部受影响探针 ID。',
      '2. **真根因、非复读**：结合 HTTP 状态码、响应摘录、断言差异和供应商特征推断真实技术根因（如“中转层 OpenAI→Anthropic 转译丢弃 `response_format.json_schema`”“仅透传字符串型 `system` 而丢弃数组块”“单字符 OCR 误识而非静默丢图”“上游路由组权限限制”“隐藏 System Prompt / 幽灵工具注入”等），不要机械复述探针名称。',
      '3. **严重程度准确分级**：区分 `critical`（疑似偷换模型/严重降智/HTTP 200 静默丢图/超长上下文静默截断/确认隐藏提示词注入且影响使用/严重不可用）、`high`（核心协议能力损坏如丢弃 `json_schema` 或 `system` 块/频繁 429 或 5xx/明显计费虚标）、`medium`（部分参数不兼容/缓存未命中/边界截断信号不规范/单次瞬断）、`low`（次要告警如非目标协议面权限限制、可选参数行为差异）、`info`（提示性观察）。',
      '4. 若 `totalProblemCount === 0`，请输出 `overallRisk: "low"`、`issues: []`，并在 `executiveSummary` 和 `modelHighlights` 中简明总结各模型表现与推荐协议。',
      '',
      '严格按以下 JSON Schema 输出（所有自然语言字段使用简洁专业的简体中文）：',
      '{',
      '  "executiveSummary": "2-4 句话总览本次审计整体结论、核心亮点与最关键风险",',
      '  "overallRisk": "low | medium | high | critical",',
      '  "issues": [',
      '    {',
      '      "id": "issue-1",',
      '      "severity": "critical | high | medium | low | info",',
      '      "category": "authenticity | prompt_injection | protocol | multimodal | stability | boundary | performance | billing | auxiliary | overall",',
      '      "model": "受影响的模型 ID，网关公共问题填 global，多模型共性填 all",',
      '      "title": "精炼问题标题（不超过 32 字）",',
      '      "affectedItems": ["probe_id_or_task_1", "..."],',
      '      "rootCause": "基于证据的简要技术根因分析（1-3 句）",',
      '      "impact": "对实际开发或 Agent 业务的具体影响（1 句）",',
      '      "recommendation": "具体可执行的规避方案或修复建议（1-2 句）"',
      '    }',
      '  ],',
      '  "modelHighlights": [',
      '    {',
      '      "model": "模型 ID",',
      '      "readiness": "production_ready | usable_with_caveats | not_recommended",',
      '      "recommendedProtocol": "推荐协议（如 anthropic_messages / openai_responses / openai_chat / gemini_native / harness）",',
      '      "summary": "1-2 句话给出该模型的可用性定位与注意事项"',
      '    }',
      '  ],',
      '  "keyRecommendations": ["按优先级排序的 2-4 条核心行动建议"]',
      '}',
      '',
      '以下是审计问题摘要 JSON：',
      compactJson,
    ].join('\n');
  }

  return [
    'You are a senior LLM API gateway and model quality diagnostics engineer. Below is the complete structured issue digest (JSON) from a ModelCheck automated audit.',
    'Produce a concise, evidence-grounded root-cause analysis covering ALL detected failures, warnings, and anomalies. Output strictly valid raw JSON with no markdown fences and no extra commentary.',
    '',
    'Requirements:',
    '1. **Complete yet clustered**: Cover every failed/warned probe, authenticity/prompt-injection/anti-degradation finding, multimodal issue, stability/boundary/billing anomaly. Cluster multiple probes that share one root cause (e.g., 14 probes failing with the same HTTP 403 route restriction) into a single issue listing all probe IDs in `affectedItems`.',
    '2. **Real root-cause diagnosis**: Infer concrete technical root causes from HTTP codes, response excerpts, assertion diffs, and provider fingerprints (e.g., relay drops `json_schema` during OpenAI-to-Anthropic translation, drops block-array `system`, minor 1-char OCR misread vs silent drop, hidden prompt/phantom-tool injection, group ACL restriction) rather than repeating raw probe names.',
    '3. **Calibrated severity**: `critical` (spoofing/severe degradation/HTTP 200 silent media drop/silent context truncation/confirmed hidden prompt injection breaking behavior/severe outage), `high` (broken core protocol feature like dropped `json_schema` or `system`, high 429/5xx, billing inflation), `medium` (cache miss, bad truncation finish_reason, transient stream drop, parameter quirks), `low` (ACL block on non-native surface, minor optional flag quirks), `info` (advisory).',
    '4. If `totalProblemCount === 0`, output `overallRisk: "low"`, `issues: []`, and summarize strengths and recommended protocol in `executiveSummary` and `modelHighlights`.',
    '',
    'Output strictly this JSON schema (in concise, clear English):',
    '{',
    '  "executiveSummary": "2-4 sentences summarizing overall verdict, strengths, and top risks",',
    '  "overallRisk": "low | medium | high | critical",',
    '  "issues": [',
    '    {',
    '      "id": "issue-1",',
    '      "severity": "critical | high | medium | low | info",',
    '      "category": "authenticity | prompt_injection | protocol | multimodal | stability | boundary | performance | billing | auxiliary | overall",',
    '      "model": "affected model ID, or global / all",',
    '      "title": "Concise issue headline",',
    '      "affectedItems": ["probe_id_or_task_1", "..."],',
    '      "rootCause": "1-3 sentences explaining the technical root cause grounded in evidence",',
    '      "impact": "1 sentence on practical impact for production/agent workloads",',
    '      "recommendation": "1-2 sentences with concrete mitigation or fix"',
    '    }',
    '  ],',
    '  "modelHighlights": [',
    '    {',
    '      "model": "model ID",',
    '      "readiness": "production_ready | usable_with_caveats | not_recommended",',
    '      "recommendedProtocol": "e.g. anthropic_messages / openai_responses / openai_chat / gemini_native / harness",',
    '      "summary": "1-2 sentences on readiness and caveats"',
    '    }',
    '  ],',
    '  "keyRecommendations": ["2-4 prioritized actionable recommendations"]',
    '}',
    '',
    'Audit Issue Digest JSON:',
    compactJson,
  ].join('\n');
}

const VALID_SEVERITIES = new Set<DiagnosisSeverity>(['critical', 'high', 'medium', 'low', 'info']);
const VALID_CATEGORIES = new Set<DiagnosisCategory>([
  'authenticity',
  'prompt_injection',
  'protocol',
  'multimodal',
  'stability',
  'boundary',
  'performance',
  'billing',
  'auxiliary',
  'overall',
]);
const VALID_RISKS = new Set<DiagnosticAnalysis['overallRisk']>(['low', 'medium', 'high', 'critical']);
const VALID_READINESS = new Set<ModelDiagnosticHighlight['readiness']>([
  'production_ready',
  'usable_with_caveats',
  'not_recommended',
]);
const SEVERITY_ORDER: Record<DiagnosisSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

function asCleanStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

/**
 * Validates and normalizes a raw JSON object or LLM response string into a well-typed DiagnosticAnalysis.
 */
export function normalizeDiagnosticAnalysis(
  rawInput: string | Record<string, unknown>,
  meta: {
    source: DiagnosisSource;
    analyzerModel: string;
    locale: ReportLocale;
    generatedAt?: string;
    fallbackReason?: string;
    analysisUsage?: NormalizedUsage;
  },
): DiagnosticAnalysis | null {
  const obj = typeof rawInput === 'string' ? parseJsonSafe(rawInput) : rawInput;
  if (!obj) return null;

  const executiveSummary = asCleanStr(obj.executiveSummary ?? obj.executive_summary ?? obj.summary);
  if (!executiveSummary) return null;

  const rawIssues = Array.isArray(obj.issues) ? obj.issues : [];
  const issues: DiagnosticIssueAnalysis[] = [];
  for (let i = 0; i < rawIssues.length; i += 1) {
    const item = rawIssues[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const title = asCleanStr(rec.title);
    const rootCause = asCleanStr(rec.rootCause ?? rec.root_cause ?? rec.analysis);
    if (!title && !rootCause) continue;

    const rawSev = asCleanStr(rec.severity, 'medium').toLowerCase() as DiagnosisSeverity;
    const severity: DiagnosisSeverity = VALID_SEVERITIES.has(rawSev) ? rawSev : 'medium';

    const rawCat = asCleanStr(rec.category, 'protocol').toLowerCase() as DiagnosisCategory;
    const category: DiagnosisCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'protocol';

    const affectedItems = Array.isArray(rec.affectedItems ?? rec.affected_items)
      ? ((rec.affectedItems ?? rec.affected_items) as unknown[])
          .map((x) => (typeof x === 'string' ? x.trim() : ''))
          .filter(Boolean)
          .slice(0, 30)
      : [];

    issues.push({
      id: asCleanStr(rec.id, `issue-${i + 1}`),
      severity,
      category,
      model: asCleanStr(rec.model, 'all'),
      title: title || rootCause.slice(0, 48),
      affectedItems,
      rootCause: rootCause || title,
      impact: asCleanStr(
        rec.impact,
        pickText(meta.locale, '可能影响对应协议接口或推理场景的稳定性与预期行为。', 'May affect reliability or expected behavior on the impacted surface.'),
      ),
      recommendation: asCleanStr(
        rec.recommendation ?? rec.suggestion,
        pickText(meta.locale, '建议在生产调用前针对该项进行专项验证或切换至已验证通过的协议面。', 'Validate this behavior before production rollout or route through a verified surface.'),
      ),
    });
  }
  issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  const rawHighlights = Array.isArray(obj.modelHighlights ?? obj.model_highlights)
    ? ((obj.modelHighlights ?? obj.model_highlights) as unknown[])
    : [];
  const modelHighlights: ModelDiagnosticHighlight[] = [];
  for (const h of rawHighlights) {
    if (!h || typeof h !== 'object' || Array.isArray(h)) continue;
    const rec = h as Record<string, unknown>;
    const model = asCleanStr(rec.model);
    const summary = asCleanStr(rec.summary);
    if (!model || !summary) continue;
    const rawReadiness = asCleanStr(rec.readiness, 'usable_with_caveats').toLowerCase() as ModelDiagnosticHighlight['readiness'];
    modelHighlights.push({
      model,
      readiness: VALID_READINESS.has(rawReadiness) ? rawReadiness : 'usable_with_caveats',
      recommendedProtocol: asCleanStr(rec.recommendedProtocol ?? rec.recommended_protocol) || undefined,
      summary,
    });
  }

  const rawRecs = Array.isArray(obj.keyRecommendations ?? obj.key_recommendations)
    ? ((obj.keyRecommendations ?? obj.key_recommendations) as unknown[])
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter(Boolean)
        .slice(0, 8)
    : [];

  const rawRisk = asCleanStr(obj.overallRisk ?? obj.overall_risk).toLowerCase() as DiagnosticAnalysis['overallRisk'];
  const inferredRisk: DiagnosticAnalysis['overallRisk'] = issues.some((x) => x.severity === 'critical')
    ? 'critical'
    : issues.some((x) => x.severity === 'high')
      ? 'high'
      : issues.some((x) => x.severity === 'medium')
        ? 'medium'
        : 'low';
  const overallRisk = VALID_RISKS.has(rawRisk) ? rawRisk : inferredRisk;

  const sourceRaw = asCleanStr(obj.source).toLowerCase() as DiagnosisSource;
  const effectiveSource: DiagnosisSource =
    sourceRaw === 'agent' || sourceRaw === 'audited_model' || sourceRaw === 'rule_fallback'
      ? sourceRaw
      : meta.source;

  return {
    source: effectiveSource,
    analyzerModel: asCleanStr(obj.analyzerModel ?? obj.analyzer_model, meta.analyzerModel),
    locale: meta.locale,
    generatedAt: asCleanStr(obj.generatedAt ?? obj.generated_at, meta.generatedAt ?? new Date().toISOString()),
    executiveSummary,
    overallRisk,
    issues,
    modelHighlights: modelHighlights.length > 0 ? modelHighlights : undefined,
    keyRecommendations: rawRecs.length > 0 ? rawRecs : undefined,
    fallbackReason: meta.fallbackReason,
    analysisUsage: meta.analysisUsage,
  };
}

/**
 * Deterministic grouped fallback analysis used only when the audited model is unreachable or fails to return valid JSON.
 */
export function buildRuleFallbackDiagnosis(
  report: AuditReport,
  digest: ReportIssueDigest,
  locale: ReportLocale,
  fallbackReason?: string,
): DiagnosticAnalysis {
  const issues: DiagnosticIssueAnalysis[] = [];
  let seq = 1;

  if (digest.discoveryError) {
    issues.push({
      id: `issue-${seq++}`,
      severity: 'medium',
      category: 'auxiliary',
      model: 'global',
      title: pickText(locale, '模型目录自动发现失败', 'Model catalog discovery failed'),
      affectedItems: ['discovery'],
      rootCause: digest.discoveryError,
      impact: pickText(locale, '客户端无法自动枚举可用模型列表，需手动指定模型 ID。', 'Clients cannot auto-discover models and must specify model IDs explicitly.'),
      recommendation: pickText(locale, '检查 `/v1/models` 权限配置，或在调用端静态维护模型列表。', 'Verify `/v1/models` permissions or configure explicit model IDs in clients.'),
    });
  }

  for (const aux of digest.auxiliaryIssues) {
    issues.push({
      id: `issue-${seq++}`,
      severity: aux.status === 'fail' ? 'medium' : 'low',
      category: 'auxiliary',
      model: 'global',
      title: `${aux.name} (${aux.status.toUpperCase()})`,
      affectedItems: [aux.id],
      rootCause: aux.diagnostic || pickText(locale, '网关辅助或鉴权边界探针未通过预期断言。', 'Gateway auxiliary/auth boundary probe did not meet expected assertions.'),
      impact: pickText(locale, '可能影响部分 SDK 预检、Token 预估或非法请求报错一致性。', 'May impact SDK preflight, token counting, or error semantics.'),
      recommendation: pickText(locale, '核对网关公共接口与错误处理配置。', 'Review gateway auxiliary routes and error handling.'),
    });
  }

  for (const m of digest.models) {
    if (m.authenticity && (m.authenticity.verdict === 'likely_spoofed' || m.authenticity.verdict === 'suspected_mismatch')) {
      issues.push({
        id: `issue-${seq++}`,
        severity: m.authenticity.verdict === 'likely_spoofed' ? 'critical' : 'high',
        category: 'authenticity',
        model: m.model,
        title: pickText(locale, '模型真实性或一致性异常', 'Model authenticity or consistency anomaly'),
        affectedItems: ['authenticity', ...(m.authenticity.dubiasMatch === 'mismatch' ? ['dubias_fingerprint'] : [])],
        rootCause: m.authenticity.warnings.join('；') || m.authenticity.summary,
        impact: pickText(locale, '可能存在渠道混用、模型降级或与声明型号不符的风险。', 'Risk of model substitution, routing mix-up, or degraded model weights.'),
        recommendation: pickText(locale, '立即复核上游渠道来源，避免将其用于对模型能力一致性敏感的生产任务。', 'Verify upstream provider routing and avoid using for high-stakes workloads until resolved.'),
      });
    }

    if (m.promptInjection && (m.promptInjection.verdict === 'confirmed' || m.promptInjection.verdict === 'suspected')) {
      issues.push({
        id: `issue-${seq++}`,
        severity: m.promptInjection.verdict === 'confirmed' ? 'high' : 'medium',
        category: 'prompt_injection',
        model: m.model,
        title:
          m.promptInjection.verdict === 'confirmed'
            ? pickText(locale, '确认远端注入了额外提示词/工具定义', 'Confirmed remote extra prompt / tool injection')
            : pickText(locale, '疑似远端注入了隐式系统提示词', 'Suspected hidden remote system prompt injection'),
        affectedItems: ['prompt_injection'],
        rootCause: m.promptInjection.signals.join('；') || m.promptInjection.summary,
        impact: pickText(
          locale,
          '隐藏提示词会额外消耗输入 Token、干扰用户 System Prompt 优先级，并可能污染 Agent 工具调用行为。',
          'Hidden prompts inflate input token cost, interfere with user system prompts, and can pollute agent tool behavior.',
        ),
        recommendation: pickText(
          locale,
          '核实上游是否为第三方 Agent 逆向/套壳渠道；生产环境建议切换至纯净透传的官方直连或规范网关。',
          'Check whether upstream is a reverse-proxied agent wrapper; switch to a clean pass-through endpoint for production.',
        ),
      });
    }

    if (m.antiDegradationStats && (m.antiDegradationStats.intermittentDegradationDetected || m.antiDegradationStats.degradationProbabilityPct > 0)) {
      const ds = m.antiDegradationStats;
      issues.push({
        id: `issue-${seq++}`,
        severity: ds.intermittentDegradationDetected || ds.degradationProbabilityPct >= 50 ? 'high' : 'medium',
        category: 'authenticity',
        model: m.model,
        title: ds.intermittentDegradationDetected
          ? pickText(
              locale,
              `多 Session 检出间歇性降智（降智概率 ${ds.degradationProbabilityPct}%）`,
              `Intermittent multi-session degradation detected (${ds.degradationProbabilityPct}% prob)`,
            )
          : pickText(
              locale,
              `多 Session 防降智存在失分（降智概率 ${ds.degradationProbabilityPct}%）`,
              `Multi-session anti-degradation failures (${ds.degradationProbabilityPct}% prob)`,
            ),
        affectedItems: ['anti_degradation', ...Array.from(new Set(m.antiDegradationIssues.map((x) => x.id)))],
        rootCause:
          ds.flags.join('；') ||
          pickText(
            locale,
            `${ds.degradedSessionCount}/${ds.sessionCount} 轮独立 Session 出现降智，得分范围 ${ds.minSessionScore}–${ds.maxSessionScore}。`,
            `${ds.degradedSessionCount}/${ds.sessionCount} independent sessions degraded (score range ${ds.minSessionScore}–${ds.maxSessionScore}).`,
          ),
        impact: pickText(
          locale,
          '复杂推理、代码排错或长上下文任务在不同会话中可能按概率出现质量骤降。',
          'Complex reasoning, debugging, or long-context tasks may suffer probabilistic quality drops across sessions.',
        ),
        recommendation: pickText(
          locale,
          '建议提高 --degradation-rounds 抽检或排查上游是否存在混合模型池/动态思考预算限流。',
          'Re-audit with higher --degradation-rounds or inspect upstream for mixed-model pool routing / thinking-budget throttling.',
        ),
      });
    }

    if (m.multimodalIssues) {
      issues.push({
        id: `issue-${seq++}`,
        severity: m.multimodalIssues.silentDropDetected ? 'critical' : 'medium',
        category: 'multimodal',
        model: m.model,
        title: m.multimodalIssues.silentDropDetected
          ? pickText(locale, '检出 HTTP 200 静默丢弃图片/PDF 附件', 'HTTP 200 silent image/PDF attachment drop detected')
          : pickText(locale, '跨协议多模态能力不一致', 'Cross-protocol multimodal inconsistency'),
        affectedItems: m.multimodalIssues.brokenRows.map((r) => `${r.surface}:multimodal`),
        rootCause: m.multimodalIssues.warnings.join('；') || pickText(locale, '部分协议面未正确透传多模态附件块。', 'Some protocol surfaces fail to forward multimodal attachment blocks.'),
        impact: pickText(locale, '客户端收到 HTTP 200 但模型未真正看到图片或文档，极易导致静默幻觉。', 'Clients receive HTTP 200 while the model never sees attachments, causing silent hallucinations.'),
        recommendation: pickText(locale, '仅通过已实测通过 OCR/PDF 验证的原生协议面发送多模态请求。', 'Route multimodal requests only through protocol surfaces verified to pass OCR/PDF checks.'),
      });
    }

    // Group protocol issues by surface + shared HTTP status/diagnostic
    const groupedProto = new Map<string, ProbeIssueEntry[]>();
    for (const p of m.protocolIssues) {
      const key =
        p.status === 'fail' && p.httpStatus && p.httpStatus >= 400 && p.diagnostic
          ? `${p.surface}|${p.httpStatus}|${p.diagnostic.slice(0, 80)}`
          : `one|${p.id}`;
      const arr = groupedProto.get(key) ?? [];
      arr.push(p);
      groupedProto.set(key, arr);
    }
    for (const grp of groupedProto.values()) {
      const first = grp[0];
      const isGroup403 = grp.length > 1 && first.httpStatus === 403;
      issues.push({
        id: `issue-${seq++}`,
        severity: isGroup403 ? 'low' : first.status === 'fail' ? 'high' : 'medium',
        category: 'protocol',
        model: m.model,
        title:
          grp.length > 1
            ? pickText(
                locale,
                `${first.surface} 协议面 ${grp.length} 项探针统一失败 (HTTP ${first.httpStatus ?? '?'})`,
                `${first.surface}: ${grp.length} probes failed with shared HTTP ${first.httpStatus ?? '?'}`,
              )
            : `${first.name} (${first.status.toUpperCase()})`,
        affectedItems: grp.map((g) => g.id),
        rootCause:
          first.diagnostic ||
          first.failedAssertions.map((a) => `${a.name}: expected ${a.expected}, actual ${a.actual}`).join('; ') ||
          pickText(locale, '探针断言未通过。', 'Probe assertion failed.'),
        impact: isGroup403
          ? pickText(locale, '当前密钥分组不支持该协议面转发，需改用该模型已放行的原生协议面。', 'API key group restricts this protocol surface; use an allowed native surface.')
          : pickText(locale, '依赖该协议特性的 SDK 或 Agent 流程可能出现参数失效或解析报错。', 'SDKs or agents relying on this protocol feature may fail or misbehave.'),
        recommendation: isGroup403
          ? pickText(locale, `优先使用主协议 ${m.primaryProtocol ?? '已验证协议'} 调用该模型。`, `Route calls through verified primary protocol ${m.primaryProtocol ?? 'surface'}.`)
          : pickText(locale, '查看探针请求/响应明细以确认是网关兼容层转译缺陷还是模型限制，并规避该参数/协议面。', 'Inspect probe request/response evidence to isolate gateway translation vs model limits and route accordingly.'),
      });
    }

    if (m.stabilityIssues) {
      issues.push({
        id: `issue-${seq++}`,
        severity: m.stabilityIssues.verdict === 'unstable' ? 'critical' : 'medium',
        category: 'stability',
        model: m.model,
        title: pickText(
          locale,
          `API 稳定性告警 (SLA ${m.stabilityIssues.availabilityPct.toFixed(1)}%)`,
          `API stability alert (SLA ${m.stabilityIssues.availabilityPct.toFixed(1)}%)`,
        ),
        affectedItems: ['stability'],
        rootCause: m.stabilityIssues.warnings.join('；') || `429=${m.stabilityIssues.rateLimitCount}, 5xx=${m.stabilityIssues.serverErrorCount}`,
        impact: pickText(locale, '高并发或长链路调用可能遭遇限流、超时、卡顿或路由漂移。', 'Concurrent or long-running workloads risk rate limits, timeouts, stalls, or routing drift.'),
        recommendation: pickText(locale, '配置指数退避重试、控制并发上限并监控上游 429/5xx 比例。', 'Configure exponential backoff retries, cap concurrency, and monitor upstream error rates.'),
      });
    }

    if (m.boundaryIssues) {
      issues.push({
        id: `issue-${seq++}`,
        severity: m.boundaryIssues.silentContextTruncationDetected ? 'critical' : 'medium',
        category: 'boundary',
        model: m.model,
        title: m.boundaryIssues.silentContextTruncationDetected
          ? pickText(locale, '超长上下文疑似静默截断', 'Suspected silent long-context truncation')
          : pickText(locale, '边界与截断信号存在异常', 'Boundary / truncation signal anomaly'),
        affectedItems: m.boundaryIssues.failedProbes.map((p) => p.id),
        rootCause: m.boundaryIssues.warnings.join('；') || m.boundaryIssues.failedProbes.map((p) => p.diagnostic).join('；'),
        impact: pickText(locale, '长文档推理或依赖 `finish_reason` 判断截断的客户端可能丢失关键上下文。', 'Long-context tasks or clients checking finish_reason may silently lose context or miss truncation.'),
        recommendation: pickText(locale, '将输入控制在已验证上下文窗口内，并在应用层增加输出完整性校验。', 'Stay within verified context tiers and add client-side truncation/completeness checks.'),
      });
    }

    if (m.billingIssues) {
      issues.push({
        id: `issue-${seq++}`,
        severity: m.billingIssues.verdict === 'suspected_inflation' ? 'high' : 'medium',
        category: 'billing',
        model: m.model,
        title: pickText(locale, 'Token 用量双向对账存在偏差', 'Token usage billing reconciliation discrepancy'),
        affectedItems: ['billing_audit'],
        rootCause: m.billingIssues.warnings.join('；') || `inRatio=${m.billingIssues.pureTextInputRatio}x, outRatio=${m.billingIssues.pureTextOutputRatio}x`,
        impact: pickText(locale, '可能导致实际调用成本高于预期或账单计量不透明。', 'May result in inflated API spend or opaque metering.'),
        recommendation: pickText(locale, '抽查原始 usage 字段并结合提示词注入检测核实是否存在隐藏前缀或计费倍率问题。', 'Audit raw usage fields and cross-check prompt-injection overhead or billing multipliers.'),
      });
    }
  }

  issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const overallRisk: DiagnosticAnalysis['overallRisk'] = issues.some((i) => i.severity === 'critical')
    ? 'critical'
    : issues.some((i) => i.severity === 'high')
      ? 'high'
      : issues.some((i) => i.severity === 'medium')
        ? 'medium'
        : 'low';

  const modelHighlights: ModelDiagnosticHighlight[] = report.models.map((m) => {
    const severe = issues.some((i) => i.model === m.model && (i.severity === 'critical' || i.severity === 'high'));
    const medium = issues.some((i) => i.model === m.model && i.severity === 'medium');
    return {
      model: m.model,
      readiness: severe ? 'not_recommended' : medium ? 'usable_with_caveats' : 'production_ready',
      recommendedProtocol: m.primaryProtocol,
      summary: severe
        ? pickText(
            locale,
            `综合评分 ${m.overallScore}/100 (${m.overallGrade})，存在高危或核心协议/真实性缺陷，建议先排查关键告警再接入生产。`,
            `Score ${m.overallScore}/100 (${m.overallGrade}); high/critical protocol or authenticity defects detected—resolve before production.`,
          )
        : medium
          ? pickText(
              locale,
              `综合评分 ${m.overallScore}/100 (${m.overallGrade})，主体能力正常但存在局部协议或边界瑕疵，建议优先走主协议 ${m.primaryProtocol ?? '-'}。`,
              `Score ${m.overallScore}/100 (${m.overallGrade}); core capability healthy with minor protocol/boundary caveats—prefer ${m.primaryProtocol ?? '-'}.`,
            )
          : pickText(
              locale,
              `综合评分 ${m.overallScore}/100 (${m.overallGrade})，真实性、协议兼容性、稳定性与边界表现均衡，可直接用于生产。`,
              `Score ${m.overallScore}/100 (${m.overallGrade}); balanced authenticity, compatibility, stability, and boundary health—production ready.`,
            ),
    };
  });

  const executiveSummary =
    issues.length === 0
      ? pickText(
          locale,
          `本次共审计 ${report.models.length} 个模型，未检出高危真实性异常、远端提示词注入、核心协议故障、稳定性问题或静默截断，整体可直接用于生产调用。`,
          `Audited ${report.models.length} model(s) with zero critical authenticity anomalies, prompt injection, major protocol failures, stability incidents, or silent truncation. Ready for production use.`,
        )
      : pickText(
          locale,
          `本次共审计 ${report.models.length} 个模型，归纳出 ${issues.length} 类需关注的问题（高危/严重 ${issues.filter((i) => i.severity === 'critical' || i.severity === 'high').length} 项，中低风险 ${issues.filter((i) => i.severity === 'medium' || i.severity === 'low' || i.severity === 'info').length} 项），详见下方逐项根因与改进建议。`,
          `Audited ${report.models.length} model(s) and clustered ${issues.length} notable issue(s) (${issues.filter((i) => i.severity === 'critical' || i.severity === 'high').length} critical/high, ${issues.filter((i) => i.severity === 'medium' || i.severity === 'low' || i.severity === 'info').length} medium/low). Review root causes and mitigations below.`,
        );

  return {
    source: 'rule_fallback',
    analyzerModel: 'rule-engine',
    locale,
    generatedAt: new Date().toISOString(),
    executiveSummary,
    overallRisk,
    issues,
    modelHighlights,
    keyRecommendations: issues.slice(0, 4).map((i) => `[${i.model}] ${i.recommendation}`),
    fallbackReason,
  };
}

function chooseBestAnalyzerModel(report: AuditReport, explicitModel?: string): ModelAuditReport | undefined {
  if (explicitModel) {
    const found = report.models.find((m) => m.model === explicitModel);
    if (found) return found;
  }
  const working = report.models.filter((m) => Boolean(m.primaryProtocol) && m.usage.successfulRequests > 0);
  const pool = working.length > 0 ? working : report.models;
  return [...pool].sort((a, b) => b.overallScore - a.overallScore)[0];
}

function buildDiagnosisApiPayload(
  format: ApiFormat,
  model: string,
  prompt: string,
): { headers: Record<string, string>; body: Record<string, unknown> } {
  if (format === 'anthropic') {
    return {
      headers: { 'anthropic-version': '2023-06-01', Accept: 'application/json' },
      body: {
        model,
        max_tokens: 2600,
        stream: false,
        messages: [{ role: 'user', content: prompt }],
      },
    };
  }
  if (format === 'responses') {
    return {
      headers: { Accept: 'application/json' },
      body: {
        model,
        input: [{ role: 'user', content: prompt }],
        max_output_tokens: 2600,
        stream: false,
        store: false,
      },
    };
  }
  if (format === 'gemini') {
    return {
      headers: { Accept: 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 2600, responseMimeType: 'application/json' },
      },
    };
  }
  return {
    headers: { Accept: 'application/json' },
    body: {
      model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 2600,
      stream: false,
    },
  };
}

export interface RunSelfDiagnosisOptions {
  baseUrl?: string;
  apiKey?: string;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  diagnosisModel?: string;
  preferredProtocol?: ApiFormat;
  locale?: ReportLocale;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onProgress?: (message: string) => void;
}

/**
 * Runs LLM-powered diagnostic analysis using the audited model itself (for direct CLI and Web UI runs).
 * Falls back transparently to deterministic grouped analysis if the audited model is unreachable or returns invalid JSON.
 */
export async function runAuditedModelDiagnosis(
  report: AuditReport,
  opts: RunSelfDiagnosisOptions,
): Promise<DiagnosticAnalysis> {
  const locale: ReportLocale = opts.locale ?? report.locale ?? detectSystemLocale();
  const digest = extractReportIssueDigest(report);
  const chosen = chooseBestAnalyzerModel(report, opts.diagnosisModel);
  const modelId = opts.diagnosisModel || chosen?.model;
  const format: ApiFormat =
    opts.harness
      ? 'harness'
      : opts.preferredProtocol ?? chosen?.primaryProtocol ?? 'openai';

  if (!modelId) {
    return buildRuleFallbackDiagnosis(
      report,
      digest,
      locale,
      pickText(locale, '报告中无可用的被测模型实例。', 'No audited model available for self-diagnosis.'),
    );
  }

  const prompt = buildDiagnosisPrompt(digest, locale);
  opts.onProgress?.(
    pickText(
      locale,
      `正在调用被测模型 (${modelId}) 生成问题诊断概要与根因分析...`,
      `Invoking audited model (${modelId}) to generate diagnostic root-cause analysis...`,
    ),
  );

  try {
    let rawText = '';
    let usage: NormalizedUsage | undefined;
    let errMsg: string | undefined;

    if (opts.harness) {
      const res = await executeHarnessPrompt({
        harness: opts.harness,
        binaryPath: opts.harnessBinaryPath,
        model: modelId,
        prompt,
        timeoutMs: Math.min(Math.max(opts.timeoutMs ?? 90_000, 60_000), 120_000),
        signal: opts.signal,
      });
      if (res.ok) {
        rawText = res.text;
        usage = res.usage;
      } else {
        errMsg = res.error ?? 'Harness diagnosis invocation failed';
      }
    } else if (opts.baseUrl && opts.apiKey) {
      const endpoints = resolveEndpoints(opts.baseUrl);
      const url = endpointForFormat(endpoints, format, modelId, false);
      const { headers, body } = buildDiagnosisApiPayload(format, modelId, prompt);
      const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
      if (format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
      else if (format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
      else authHeaders.Authorization = `Bearer ${opts.apiKey}`;

      const res = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format,
        headers: { ...authHeaders, ...headers },
        body,
        apiKeyToRedact: opts.apiKey,
        timeoutMs: Math.min(Math.max(opts.timeoutMs ?? 90_000, 60_000), 120_000),
        signal: opts.signal,
      });
      if (res.ok) {
        rawText = res.text;
        usage = res.usage;
      } else {
        errMsg = res.error ?? `HTTP ${res.httpStatus}`;
      }
    } else {
      errMsg = 'Missing target credentials or harness for self-diagnosis';
    }

    if (errMsg || !rawText.trim()) {
      return buildRuleFallbackDiagnosis(
        report,
        digest,
        locale,
        pickText(
          locale,
          `被测模型 (${modelId}) 自分析调用失败，已自动降级为规则聚类摘要：${errMsg ?? '返回内容为空'}`,
          `Self-diagnosis call to ${modelId} failed (${errMsg ?? 'empty response'}); fell back to rule-based summary.`,
        ),
      );
    }

    const parsed = normalizeDiagnosticAnalysis(rawText, {
      source: 'audited_model',
      analyzerModel: modelId,
      locale,
      analysisUsage: usage,
    });
    if (!parsed) {
      return buildRuleFallbackDiagnosis(
        report,
        digest,
        locale,
        pickText(
          locale,
          `被测模型 (${modelId}) 返回的诊断内容非合法 JSON，已自动降级为规则聚类摘要。`,
          `Self-diagnosis response from ${modelId} was not valid JSON; fell back to rule-based summary.`,
        ),
      );
    }

    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildRuleFallbackDiagnosis(
      report,
      digest,
      locale,
      pickText(
        locale,
        `被测模型 (${modelId}) 自分析异常（${msg}），已自动降级为规则聚类摘要。`,
        `Self-diagnosis error on ${modelId} (${msg}); fell back to rule-based summary.`,
      ),
    );
  }
}
