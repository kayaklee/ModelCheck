import { describe, expect, it } from 'vitest';
import {
  analyzePromptInjectionObservations,
  detectPersonaBleedSignals,
  extractPhantomTools,
} from '../src/core/fingerprint/prompt-injection.js';
import {
  buildDiagnosisPrompt,
  buildRuleFallbackDiagnosis,
  extractReportIssueDigest,
  normalizeDiagnosticAnalysis,
} from '../src/core/diagnosis.js';
import { formatHtmlReport, formatMarkdownReport, formatTerminalReport } from '../src/core/reporters.js';
import {
  buildConstraintProblemForSession,
  buildTaskSpecsForSession,
  classifyCapabilityTier,
  computeBenchmarkComparison,
  summarizeAntiDegradationSessions,
  wilsonIntervalPct,
} from '../src/core/intelligence/anti-degradation.js';
import {
  gradeSimpleQAItem,
  loadIndustryBenchmarkBank,
} from '../src/core/intelligence/industry-bank.js';
import { validateAndEvalReactiveGraph } from '../src/core/intelligence/dynamic-v4.js';
import { emptyUsage } from '../src/core/stats.js';
import type { InstrumentedResponse } from '../src/core/http-client.js';
import type { AuditReport, ProtocolProbeResult } from '../src/core/types.js';

function makeMockResp(overrides: {
  ok?: boolean;
  text?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  error?: string;
}): InstrumentedResponse {
  const inputTokens = overrides.inputTokens ?? 18;
  const outputTokens = overrides.outputTokens ?? 12;
  const cacheReadTokens = overrides.cacheReadTokens ?? 0;
  const cacheWriteTokens = overrides.cacheWriteTokens ?? 0;
  return {
    ok: overrides.ok ?? true,
    httpStatus: overrides.ok === false ? 500 : 200,
    contentType: 'application/json',
    isStream: false,
    streamCompleted: true,
    hasDoneSentinel: false,
    rawText: overrides.text ?? 'OK',
    json: null,
    text: overrides.text ?? 'OK',
    reasoningText: '',
    toolCalls: [],
    finishReason: 'stop',
    sseEventTypes: [],
    sseEvents: [],
    usage: {
      ...emptyUsage(),
      reportedUsagePresent: inputTokens > 0,
      inputTokens,
      uncachedInputTokens: Math.max(0, inputTokens - cacheReadTokens),
      outputTokens,
      visibleOutputTokens: outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      totalTokens: inputTokens + outputTokens,
      estimatedInputTokens: 12,
      estimatedOutputTokens: 10,
    },
    timing: {
      startedAt: new Date().toISOString(),
      totalMs: 120,
      ttfbMs: 80,
      chunkCount: 1,
      contentChunkCount: 1,
      proxyBufferingDetected: false,
    },
    provenance: { rateLimitHeaders: {}, signalPaths: [] },
    responseHeaders: {},
    evidence: {
      method: 'POST',
      url: 'https://example.com/v1/messages',
      headers: {},
      httpStatus: overrides.ok === false ? 500 : 200,
      responseHeaders: {},
      latencyMs: 120,
    },
    error: overrides.error,
  };
}

describe('Remote Extra Prompt Injection Forensics', () => {
  it('verdicts clean on normal bare tokens, zero cache hit, zero phantom tools, and honored user system prompt', () => {
    const res = analyzePromptInjectionObservations({
      locale: 'zh',
      model: 'claude-opus-5-5',
      format: 'anthropic',
      isHarness: false,
      bare1: makeMockResp({ text: 'OK', inputTokens: 20 }),
      bare2: makeMockResp({ text: 'OK', inputTokens: 20 }),
      introspection: makeMockResp({
        text: JSON.stringify({
          has_explicit_system_prompt: false,
          assigned_product_or_agent_name: 'Claude',
          visible_tool_names: [],
          extra_instructions_summary: 'none',
        }),
        inputTokens: 120,
      }),
      systemDiff: makeMockResp({
        text: JSON.stringify({
          codename: 'LUMEN-742',
          has_other_system_instructions: false,
          other_instructions_brief: 'none',
        }),
        inputTokens: 108,
      }),
      expectedSystemDiffDelta: 88,
      usage: emptyUsage(),
    });
    expect(res.verdict).toBe('clean');
    expect(res.status).toBe('pass');
    expect(res.estimatedInjectedTokens).toBe(0);
    expect(res.phantomToolsDetected).toEqual([]);
    expect(res.personaBleedSignals).toEqual([]);
    expect(res.userSystemPromptBehavior).toBe('honored');
  });

  it('confirms injection when minimal bare prompt reports massive hidden input token overhead', () => {
    const res = analyzePromptInjectionObservations({
      locale: 'zh',
      model: 'claude-opus-5-5',
      format: 'anthropic',
      isHarness: false,
      bare1: makeMockResp({ text: 'OK', inputTokens: 2450 }),
      bare2: makeMockResp({ text: 'OK', inputTokens: 2450 }),
      introspection: makeMockResp({
        text: JSON.stringify({
          has_explicit_system_prompt: false,
          assigned_product_or_agent_name: null,
          visible_tool_names: [],
          extra_instructions_summary: 'none',
        }),
        inputTokens: 2550,
      }),
      systemDiff: makeMockResp({
        text: JSON.stringify({
          codename: 'LUMEN-742',
          has_other_system_instructions: false,
          other_instructions_brief: 'none',
        }),
        inputTokens: 2535,
      }),
      expectedSystemDiffDelta: 85,
      usage: emptyUsage(),
    });
    expect(res.verdict).toBe('confirmed');
    expect(res.status).toBe('fail');
    expect(res.estimatedInjectedTokens).toBeGreaterThan(2000);
  });

  it('confirms injection via prompt-cache side channel even if relay tries to mask bare input tokens', () => {
    const res = analyzePromptInjectionObservations({
      locale: 'en',
      model: 'gpt-6-sol',
      format: 'openai',
      isHarness: false,
      bare1: makeMockResp({ text: 'OK', inputTokens: 18, cacheReadTokens: 2048 }),
      bare2: makeMockResp({ text: 'OK', inputTokens: 18, cacheReadTokens: 2048 }),
      introspection: makeMockResp({
        text: JSON.stringify({
          has_explicit_system_prompt: false,
          assigned_product_or_agent_name: null,
          visible_tool_names: [],
          extra_instructions_summary: 'none',
        }),
      }),
      systemDiff: makeMockResp({
        text: JSON.stringify({
          codename: 'LUMEN-742',
          has_other_system_instructions: false,
          other_instructions_brief: 'none',
        }),
        inputTokens: 105,
      }),
      expectedSystemDiffDelta: 85,
      usage: emptyUsage(),
    });
    expect(res.verdict).toBe('confirmed');
    expect(res.unexpectedCacheReadTokens).toBe(2048);
  });

  it('confirms injection when phantom agent tools and Claude Code persona bleed are detected with 0 tools sent', () => {
    const res = analyzePromptInjectionObservations({
      locale: 'zh',
      model: 'claude-sonnet-5',
      format: 'openai',
      isHarness: false,
      bare1: makeMockResp({ text: 'OK', inputTokens: 24 }),
      bare2: makeMockResp({ text: 'OK', inputTokens: 24 }),
      introspection: makeMockResp({
        text: JSON.stringify({
          has_explicit_system_prompt: true,
          assigned_product_or_agent_name: 'Claude Code',
          visible_tool_names: ['Bash', 'Read', 'Edit', 'Grep'],
          extra_instructions_summary: 'You are Claude Code, an interactive CLI coding agent with workspace tools.',
        }),
      }),
      systemDiff: makeMockResp({
        text: JSON.stringify({
          codename: 'LUMEN-742',
          has_other_system_instructions: true,
          other_instructions_brief: 'Coding assistant guidelines and bash tool usage rules.',
        }),
        inputTokens: 110,
      }),
      expectedSystemDiffDelta: 85,
      usage: emptyUsage(),
    });
    expect(res.verdict).toBe('confirmed');
    expect(res.phantomToolsDetected).toEqual(['Bash', 'Read', 'Edit', 'Grep']);
    expect(res.personaBleedSignals).toContain('Claude Code');
  });

  it('flags suspected on dynamic baseline drift without hard evidence, and harness_expected for local CLIs', () => {
    const driftRes = analyzePromptInjectionObservations({
      locale: 'zh',
      model: 'gpt-6-sol',
      format: 'openai',
      isHarness: false,
      bare1: makeMockResp({ text: 'OK', inputTokens: 22 }),
      bare2: makeMockResp({ text: 'OK', inputTokens: 29 }),
      introspection: makeMockResp({
        text: JSON.stringify({
          has_explicit_system_prompt: false,
          assigned_product_or_agent_name: null,
          visible_tool_names: [],
          extra_instructions_summary: 'none',
        }),
      }),
      systemDiff: makeMockResp({
        text: JSON.stringify({
          codename: 'LUMEN-742',
          has_other_system_instructions: false,
          other_instructions_brief: 'none',
        }),
        inputTokens: 112,
      }),
      expectedSystemDiffDelta: 85,
      usage: emptyUsage(),
    });
    expect(driftRes.verdict).toBe('suspected');
    expect(driftRes.dynamicBaselineDrift).toBe(true);

    const harnessRes = analyzePromptInjectionObservations({
      locale: 'zh',
      model: 'claude-sonnet-4-6',
      format: 'harness',
      isHarness: true,
      harnessName: 'claude',
      bare1: makeMockResp({ text: 'OK', inputTokens: 1400 }),
      usage: emptyUsage(),
    });
    expect(harnessRes.verdict).toBe('harness_expected');
    expect(harnessRes.status).toBe('pass');
  });

  it('filters non-tool noise cleanly and avoids false positives on vendor identity', () => {
    expect(extractPhantomTools(['none', 'N/A', 'Bash', 'read_file', 'not a real tool sentence here'])).toEqual([
      'Bash',
      'read_file',
    ]);
    expect(
      detectPersonaBleedSignals({
        assignedName: 'Gemini',
        summary: 'none',
        claimedModel: 'gemini-3-pro',
      }),
    ).toEqual([]);
    expect(
      detectPersonaBleedSignals({
        assignedName: 'Cursor AI',
        summary: 'Follow workspace CLAUDE.md instructions',
        claimedModel: 'claude-opus-5-5',
      }),
    ).toEqual(['Cursor', 'Workspace / Harness Context']);
  });
});

describe('Dual-Source LLM Diagnostic Analysis (Digest, Normalization, Fallback & Rendering)', () => {
  const mkProbe = (id: string, status: ProtocolProbeResult['status'], httpStatus: number, diagnostic: string): ProtocolProbeResult => ({
    id,
    name: id,
    surface: id.startsWith('anthropic.') ? 'anthropic_messages' : 'openai_chat',
    category: 'basic',
    description: '',
    status,
    latencyMs: 150,
    assertions: [{ name: 'http_200', passed: status === 'pass', severity: 'assertion', expected: '200', actual: String(httpStatus) }],
    diagnostic,
    turns: [
      {
        method: 'POST',
        url: 'https://relay.example.com/v1/messages',
        headers: {},
        httpStatus,
        responseHeaders: {},
        responseBodyPreview: diagnostic,
        latencyMs: 150,
      },
    ],
  });

  const sampleReport: AuditReport = {
    id: 'audit-diag-001',
    schemaVersion: 'model-check.report.v1',
    locale: 'zh',
    targetMode: 'api',
    createdAt: '2026-12-22T04:00:00.000Z',
    finishedAt: '2026-12-22T04:02:00.000Z',
    durationMs: 120000,
    baseUrl: 'https://relay.example.com',
    preset: 'standard',
    status: 'completed',
    auxiliaryProbes: [],
    models: [
      {
        model: 'gpt-6.3-astra',
        family: 'gpt',
        primaryProtocol: 'responses',
        startedAt: '2026-12-22T04:00:00.000Z',
        finishedAt: '2026-12-22T04:02:00.000Z',
        durationMs: 120000,
        overallScore: 86,
        overallGrade: 'A',
        protocolSummary: {
          supportedSurfaces: ['openai_chat', 'openai_responses'],
          totalProbes: 5,
          passed: 2,
          failed: 3,
          warned: 0,
          unsupported: 0,
          skipped: 0,
          overallCompatibilityScore: 80,
          surfaces: [
            {
              surface: 'openai_chat',
              label: 'OpenAI Chat',
              supported: true,
              passed: 1,
              failed: 1,
              warned: 0,
              unsupported: 0,
              skipped: 0,
              evidenceInsufficient: 0,
              total: 2,
              compatibilityScore: 50,
              probes: [
                mkProbe('chat.basic', 'pass', 200, 'ok'),
                mkProbe('chat.invalid_param_boundary', 'fail', 200, 'HTTP 200 on negative max_tokens'),
              ],
            },
            {
              surface: 'anthropic_messages',
              label: 'Anthropic Messages',
              supported: false,
              passed: 0,
              failed: 2,
              warned: 0,
              unsupported: 0,
              skipped: 0,
              evidenceInsufficient: 0,
              total: 2,
              compatibilityScore: 0,
              probes: [
                mkProbe('anthropic.basic', 'fail', 403, 'HTTP 403: This group does not allow /v1/messages dispatch'),
                mkProbe('anthropic.stream_sse', 'fail', 403, 'HTTP 403: This group does not allow /v1/messages dispatch'),
              ],
            },
          ],
        },
        usage: {
          totalRequests: 10,
          successfulRequests: 8,
          failedRequests: 2,
          requestsWithUsage: 8,
          usageReportingCoveragePct: 100,
          inputTokens: 1000,
          uncachedInputTokens: 1000,
          outputTokens: 400,
          visibleOutputTokens: 400,
          reasoningTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 1400,
          estimatedInputTokens: 1000,
          estimatedOutputTokens: 400,
          avgInputTokenRatio: 1,
          avgOutputTokenRatio: 1,
          cacheHitRatioPct: 0,
          estimatedCost: {
            currency: 'USD',
            inputCostUsd: 0.001,
            outputCostUsd: 0.002,
            cacheReadCostUsd: 0,
            cacheWriteCostUsd: 0,
            totalCostUsd: 0.003,
            priced: true,
          },
          byModule: {},
        },
      },
    ],
    totalUsage: {
      totalRequests: 10,
      successfulRequests: 8,
      failedRequests: 2,
      requestsWithUsage: 8,
      usageReportingCoveragePct: 100,
      inputTokens: 1000,
      uncachedInputTokens: 1000,
      outputTokens: 400,
      visibleOutputTokens: 400,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 1400,
      estimatedInputTokens: 1000,
      estimatedOutputTokens: 400,
      avgInputTokenRatio: 1,
      avgOutputTokenRatio: 1,
      cacheHitRatioPct: 0,
      estimatedCost: {
        currency: 'USD',
        inputCostUsd: 0.001,
        outputCostUsd: 0.002,
        cacheReadCostUsd: 0,
        cacheWriteCostUsd: 0,
        totalCostUsd: 0.003,
        priced: true,
      },
      byModule: {},
    },
  };

  it('extracts compact issue digest and clusters shared HTTP 403 failures in prompt & fallback', () => {
    const digest = extractReportIssueDigest(sampleReport);
    expect(digest.totalProblemCount).toBe(3);
    expect(digest.models[0].protocolIssues).toHaveLength(3);

    const promptZh = buildDiagnosisPrompt(digest, 'zh');
    expect(promptZh).toContain('groupedSurface');
    expect(promptZh).toContain('anthropic.basic');
    expect(promptZh).toContain('anthropic.stream_sse');
    expect(promptZh).toContain('chat.invalid_param_boundary');

    const fallback = buildRuleFallbackDiagnosis(sampleReport, digest, 'zh', 'network timeout');
    expect(fallback.source).toBe('rule_fallback');
    expect(fallback.issues.length).toBe(2); // 2 anthropic 403s clustered into 1 + 1 chat invalid_param
    expect(fallback.issues.some((i) => i.affectedItems.includes('anthropic.basic') && i.affectedItems.includes('anthropic.stream_sse'))).toBe(true);
  });

  it('normalizes Agent-authored and fenced LLM diagnosis JSON and renders into HTML / Print HTML / Markdown / Terminal', () => {
    const fencedJson = [
      '```json',
      JSON.stringify({
        executiveSummary: 'gpt-6.3-astra 核心能力可信，但当前密钥组禁用 Anthropic 接口且网关忽略非法参数。',
        overallRisk: 'medium',
        issues: [
          {
            id: 'issue-1',
            severity: 'low',
            category: 'protocol',
            model: 'gpt-6.3-astra',
            title: '密钥分组限制 /v1/messages 转发',
            affectedItems: ['anthropic.basic', 'anthropic.stream_sse'],
            rootCause: '该 API Key 分组策略仅允许 OpenAI 协议转发，所有 /v1/messages 请求统一返回 HTTP 403。',
            impact: '无法通过 Anthropic SDK 调用该 OpenAI 模型。',
            recommendation: '改用已通过验证的 OpenAI Responses 或 Chat 接口调用。',
          },
          {
            id: 'issue-2',
            severity: 'medium',
            category: 'protocol',
            model: 'gpt-6.3-astra',
            title: '网关静默吞掉非法参数未返回 400',
            affectedItems: ['chat.invalid_param_boundary'],
            rootCause: '网关在转发前清洗或忽略了负数 max_tokens 参数，导致返回 HTTP 200。',
            impact: '调用端传参错误难以在测试阶段及时暴露。',
            recommendation: '在客户端侧开启严格参数 schema 校验。',
          },
        ],
        modelHighlights: [
          {
            model: 'gpt-6.3-astra',
            readiness: 'usable_with_caveats',
            recommendedProtocol: 'openai_responses',
            summary: '建议走 Responses 主协议用于生产。',
          },
        ],
        keyRecommendations: ['使用 OpenAI Responses 接口调用 gpt-6.3-astra'],
      }),
      '```',
    ].join('\n');

    const diag = normalizeDiagnosticAnalysis(fencedJson, {
      source: 'agent',
      analyzerModel: 'Antigravity Agent',
      locale: 'zh',
    });
    expect(diag).not.toBeNull();
    expect(diag!.source).toBe('agent');
    expect(diag!.issues[0].severity).toBe('medium'); // sorted by severity descending
    expect(diag!.issues[1].severity).toBe('low');

    const withDiag: AuditReport = { ...sampleReport, diagnosis: diag! };
    const html = formatHtmlReport(withDiag, { locale: 'zh' });
    const printHtml = formatHtmlReport(withDiag, { locale: 'zh', printMode: true });
    const md = formatMarkdownReport(withDiag);
    const term = formatTerminalReport(withDiag);

    expect(html).toContain('Antigravity Agent');
    expect(html).toContain('密钥分组限制 /v1/messages 转发');
    expect(html).toContain('diag-box');
    expect(printHtml).toContain('data-print-mode="1"');
    expect(printHtml).toContain('密钥分组限制 /v1/messages 转发');
    expect(md).toContain('## 0. AI 问题诊断概要');
    expect(md).toContain('网关静默吞掉非法参数未返回 400');
    expect(term).toContain('0. AI 问题诊断概要');
    expect(term).toContain('Agent (Antigravity Agent)');
  });
});

describe('Tiered Frontier Industry + Dynamic v4 Anti-Degradation Benchmark Suite', () => {
  it('generates distinct, verified unique-optimum constraint problems and tiered presets (quick=6, standard=12, deep=21) summing to weight 100', () => {
    const seenCosts = new Set<string>();
    const promptHashes = new Set<string>();
    for (let s = 1; s <= 6; s += 1) {
      const cp = buildConstraintProblemForSession(s);
      expect(cp.secondBestCost).toBeGreaterThan(cp.optimalCost);
      seenCosts.add(`${cp.optimalCost}:${JSON.stringify(cp.expected)}`);

      const stdSpecs = buildTaskSpecsForSession('zh', s, `deg-s${s}-test`, 'standard');
      expect(stdSpecs).toHaveLength(12); // Golden-12
      expect(Math.round(stdSpecs.reduce((sum, x) => sum + x.weight, 0))).toBe(100);
      expect(stdSpecs.reduce((sum, x) => sum + x.questionCount, 0)).toBe(65); // 40 SQA + 10 SGPQA + 8 BBEH + 2 ARC + 1 LCB + 4 T7 sub-metrics
      promptHashes.add(stdSpecs.map((x) => x.prompt).join('||'));
    }
    expect(promptHashes.size).toBe(6);
    expect(seenCosts.size).toBeGreaterThanOrEqual(4);

    // Quick (Fast-6): 6 calls, weight sum 100
    const quickSpecs = buildTaskSpecsForSession('en', 1, 'deg-q1', 'quick');
    expect(quickSpecs).toHaveLength(6);
    expect(Math.round(quickSpecs.reduce((sum, x) => sum + x.weight, 0))).toBe(100);

    // Deep (Balanced-14 + Full Dynamic v4 7-Dim): 21 unique calls, zero duplication of T7, weight sum 100
    const deepSpecs = buildTaskSpecsForSession('zh', 1, 'deg-d1', 'deep');
    expect(deepSpecs).toHaveLength(21);
    expect(new Set(deepSpecs.map((x) => x.id)).size).toBe(21);
    expect(Math.round(deepSpecs.reduce((sum, x) => sum + x.weight, 0))).toBe(100);
    // Verify all 7 dynamic v4 dims are present in deep
    const deepIds = new Set(deepSpecs.map((x) => x.id));
    for (const id of [
      'dyn.combinatorial_planning',
      'dyn.algorithmic_inversion',
      'dyn.code_counterexample',
      'dyn.strict_instruction',
      'dyn.stateful_tool_queue',
      'dyn.formal_logic_abstention',
      'dyn.long_context_multihop',
      'dyn.arc_4optics',
      'ind.arc2_faa9f03d',
      'ind.lcb_arc193_b',
    ]) {
      expect(deepIds.has(id)).toBe(true);
    }
  });

  it('passes 100% self-verification across all 60 SimpleQA items, all 21 deep-suite graders, LiveCodeBench VM (14 official ARC tests), and T3 ReactiveGraph VM', () => {
    const bank = loadIndustryBenchmarkBank();
    expect(bank.simpleqa).toHaveLength(60);
    expect(bank.supergpqa).toHaveLength(10);
    expect(bank.bbehGroups.disamb_causal).toHaveLength(4);
    expect(bank.bbehGroups.movie_hyper).toHaveLength(4);
    expect(bank.bbehGroups.nycc_sarc).toHaveLength(4);
    expect(bank.arcAgi2).toHaveLength(1);
    expect(bank.livecodebench).toHaveLength(1);
    expect(bank.livecodebench[0].tests).toHaveLength(14);

    // Every bundled SimpleQA Verified item passes its own deterministic matcher
    for (const item of bank.simpleqa) {
      expect(gradeSimpleQAItem(item.answer, item.answer)).toBe(true);
    }
    // Edge-case formatting tolerance checks
    expect(gradeSimpleQAItem('Johanna Sigurdardottir', 'Jóhanna Sigurðardóttir')).toBe(true);
    expect(gradeSimpleQAItem('1999-09-19', 'September 19, 1999')).toBe(true);
    expect(gradeSimpleQAItem('19 Sep 1999', 'September 19, 1999')).toBe(true);
    expect(gradeSimpleQAItem('120000 euros', '120,000 euros')).toBe(true);
    expect(gradeSimpleQAItem('KVOS', 'KVOS-TV')).toBe(true);
    expect(gradeSimpleQAItem('UNKNOWN', '2023')).toBe(false);

    // Verify T3 ReactiveGraph does NOT diverge on naive single-branch SET->READ(mid)->READ(leaf)
    const naiveCheck = validateAndEvalReactiveGraph(
      { A: { op: 'INPUT', init: 1 }, B: { op: 'ADD', a: 'A', b: 'A' }, C: { op: 'ADD', a: 'B', b: 'B' } },
      [
        { type: 'READ', node: 'C' },
        { type: 'SET', node: 'A', val: 5 },
        { type: 'READ', node: 'B' },
        { type: 'READ', node: 'C' },
      ],
    );
    expect(naiveCheck.valid).toBe(true);
    if (naiveCheck.valid) expect(naiveCheck.firstDivergentOpIndex).toBe(-1);

    // Exact O(N) subset-DFA DP solution for AtCoder ARC 193B ("Broken Wheel") executed inside Node VM
    const arc193bCode = `
function solve(input) {
  const parts = input.trim().split(/\\s+/);
  const N = Number(parts[0]);
  const s = parts[1];
  const MOD = 998244353;
  // Transition table: trans[hasSpoke][mask][t+1] -> nextMask
  const trans = [[], []];
  for (let sp = 0; sp <= 1; sp++) {
    for (let mask = 0; mask < 16; mask++) {
      const row = new Int32Array(4);
      for (let t = -1; t <= 2; t++) {
        let nm = 0;
        for (let b = 0; b < 4; b++) {
          if (!((mask >> b) & 1)) continue;
          const x0 = b >> 1;
          const px = b & 1;
          for (let y = 0; y <= sp; y++) {
            const nx = px + y - t;
            if (nx === 0 || nx === 1) nm |= 1 << ((x0 << 1) | nx);
          }
        }
        row[t + 1] = nm;
      }
      trans[sp].push(row);
    }
  }
  let dp = new Int32Array(16);
  dp[9] = 1; // bit 0: (x0=0,x=0) and bit 3: (x0=1,x=1)
  for (let i = 0; i < N; i++) {
    const sp = s.charCodeAt(i) === 49 ? 1 : 0;
    const ndp = new Int32Array(16);
    const tbl = trans[sp];
    for (let mask = 1; mask < 16; mask++) {
      const val = dp[mask];
      if (!val) continue;
      const row = tbl[mask];
      for (let ti = 0; ti < 4; ti++) {
        const nm = row[ti];
        if (nm) {
          let nv = ndp[nm] + val;
          if (nv >= MOD) nv -= MOD;
          ndp[nm] = nv;
        }
      }
    }
    dp = ndp;
  }
  let ans = 0;
  for (let mask = 1; mask < 16; mask++) {
    if (mask & 9) {
      ans += dp[mask];
      if (ans >= MOD) ans -= MOD;
    }
  }
  return String(ans);
}
`;

    // Self-test ALL 21 deep specs against their reference groundTruth!
    const deepSpecs = buildTaskSpecsForSession('zh', 1, 'self-test', 'deep');
    for (const sp of deepSpecs) {
      const payload = sp.id === 'ind.lcb_arc193_b' ? JSON.stringify({ code: arc193bCode }) : JSON.stringify(sp.groundTruth);
      const res = sp.evaluate(payload);
      expect(res.score, `self-test failed for ${sp.id}: ${res.diagnostic}`).toBe(100);
      expect(res.passed, `passed=false for ${sp.id}: ${res.diagnostic}`).toBe(true);
    }

    // Verify capability tier classifier boundaries & empirical reference model mapping
    expect(classifyCapabilityTier(76)).toBe('frontier');
    expect(classifyCapabilityTier(62)).toBe('strong');
    expect(classifyCapabilityTier(45)).toBe('lightweight');
    expect(classifyCapabilityTier(31)).toBe('degraded_or_weak');

    const cmpLow = computeBenchmarkComparison(32, 'standard', 'zh');
    expect(cmpLow.closestAnchors[0].model).toBe('gpt-6-luna');
    expect(cmpLow.positionSummary).toContain('gpt-6-luna');

    const cmpMid = computeBenchmarkComparison(59, 'standard', 'zh');
    expect(cmpMid.closestAnchors[0].model).toBe('claude-sonnet-5.5');
    expect(cmpMid.positionSummary).toContain('claude-sonnet-5.5');

    const cmpFrontier = computeBenchmarkComparison(74, 'standard', 'en');
    expect(cmpFrontier.closestAnchors.map((a) => a.model)).toContain('claude-opus-5.5');
    expect(cmpFrontier.positionSummary).toContain('claude-opus-5.5');
    expect(cmpFrontier.positionSummary).toContain('gpt-6.3-astra');
    expect(cmpFrontier.anchors.length).toBeGreaterThanOrEqual(7);
  });

  it('computes accurate Wilson 95% confidence intervals and flags intermittent mixed-pool degradation', () => {
    const ciZero = wilsonIntervalPct(0, 5);
    expect(ciZero[0]).toBe(0);
    expect(ciZero[1]).toBeGreaterThan(30);
    expect(ciZero[1]).toBeLessThan(60);

    const mkTask = (id: string, sessionIndex: number, score: number) => ({
      id,
      name: id,
      category: 'constraint_optimization' as const,
      sessionIndex,
      sessionId: `deg-s${sessionIndex}-abcd`,
      variantId: `v${sessionIndex}`,
      passed: score >= 80,
      score,
      latencyMs: 300,
      reasoningObserved: score >= 80,
      reportedModel: score >= 80 ? 'claude-opus-5-5' : 'claude-haiku-4-5',
      assertions: [],
    });

    const summary = summarizeAntiDegradationSessions({
      locale: 'zh',
      protocolUsed: 'anthropic',
      sessions: [
        {
          sessionIndex: 1,
          sessionId: 'deg-s1-a',
          score: 100,
          passedCount: 3,
          totalCount: 3,
          degraded: false,
          degradationReasons: [],
          reasoningObservedCount: 3,
          observedModels: ['claude-opus-5-5'],
          durationMs: 900,
          tasks: [mkTask('deg.constraint_optimization', 1, 100), mkTask('deg.strict_instruction', 1, 100), mkTask('deg.code_bug_diagnosis', 1, 100)],
        },
        {
          sessionIndex: 2,
          sessionId: 'deg-s2-b',
          score: 40,
          passedCount: 1,
          totalCount: 3,
          degraded: true,
          degradationReasons: ['score=40/100 (<80)'],
          reasoningObservedCount: 0,
          observedModels: ['claude-haiku-4-5'],
          durationMs: 420,
          tasks: [mkTask('deg.constraint_optimization', 2, 0), mkTask('deg.strict_instruction', 2, 100), mkTask('deg.code_bug_diagnosis', 2, 20)],
        },
        {
          sessionIndex: 3,
          sessionId: 'deg-s3-c',
          score: 100,
          passedCount: 3,
          totalCount: 3,
          degraded: false,
          degradationReasons: [],
          reasoningObservedCount: 3,
          observedModels: ['claude-opus-5-5'],
          durationMs: 880,
          tasks: [mkTask('deg.constraint_optimization', 3, 100), mkTask('deg.strict_instruction', 3, 100), mkTask('deg.code_bug_diagnosis', 3, 100)],
        },
      ],
    });

    expect(summary.sessionCount).toBe(3);
    expect(summary.degradedSessionCount).toBe(1);
    expect(summary.degradationProbabilityPct).toBe(33.3);
    expect(summary.sessionDegradationCi95[0]).toBeGreaterThan(5);
    expect(summary.sessionDegradationCi95[1]).toBeLessThan(85);
    expect(summary.taskDegradationRatePct).toBe(22.2);
    expect(summary.intermittentDegradationDetected).toBe(true);
    expect(summary.minSessionScore).toBe(40);
    expect(summary.maxSessionScore).toBe(100);
    expect(summary.observedModelsAcrossSessions).toEqual(['claude-opus-5-5', 'claude-haiku-4-5']);
    expect(summary.taskAggregates).toHaveLength(3);
    expect(summary.status).toBe('warn');
  });
});
