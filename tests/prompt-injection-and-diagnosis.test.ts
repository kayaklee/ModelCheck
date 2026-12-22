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
