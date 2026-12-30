import { describe, expect, it } from 'vitest';
import {
  buildMinimalTestPdfBase64,
  buildOcrBadgePngBase64,
  looksLikeSilentAttachmentDrop,
  randomOcrCode,
} from '../src/core/attachments.js';
import { analyzeProviderFingerprint } from '../src/core/protocol/provider-fingerprint.js';
import { summarizeMultimodalMatrix } from '../src/core/protocol/runner.js';
import { estimatePromptTextTokens } from '../src/core/http-client.js';
import { summarizeUsageLedger } from '../src/core/stats.js';
import type { ProtocolProbeResult, ProtocolSurfaceSummary } from '../src/core/types.js';

describe('Programmatic OCR PNG & Minimal PDF attachment generators', () => {
  it('generates valid PNG signature for unfakeable randomized OCR code', () => {
    const code = randomOcrCode(4);
    expect(code).toMatch(/^[A-Z0-9]{4}$/);
    const b64 = buildOcrBadgePngBase64(code);
    const buf = Buffer.from(b64, 'base64');
    // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    expect(Array.from(buf.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(buf.length).toBeGreaterThan(200);
  });

  it('generates spec-compliant PDF 1.4 containing the secret token and valid xref table', () => {
    const token = 'PDF-K7M4';
    const b64 = buildMinimalTestPdfBase64(token);
    const pdf = Buffer.from(b64, 'base64').toString('utf8');
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf).toContain(token);
    expect(pdf).toContain('\nxref\n');
    expect(pdf).toContain('\nstartxref\n');
    expect(pdf.trim().endsWith('%%EOF')).toBe(true);
  });

  it('detects English & Chinese silent image/attachment drop responses', () => {
    expect(looksLikeSilentAttachmentDrop("I don't see any image attached to your message.")).toBe(true);
    expect(looksLikeSilentAttachmentDrop('抱歉，我没有收到图片附件，请重新上传。')).toBe(true);
    expect(looksLikeSilentAttachmentDrop('No PDF file was attached to this request.')).toBe(true);
    expect(looksLikeSilentAttachmentDrop('K7M4')).toBe(false);
  });
});

describe('Upstream Provider Fingerprint Classifier', () => {
  const makeProbe = (id: string, status: ProtocolProbeResult['status'], headers: Record<string, string>, respId?: string, bodyPreview?: string, diagnostic?: string): ProtocolProbeResult => ({
    id,
    name: id,
    surface: id.startsWith('anthropic.') ? 'anthropic_messages' : 'openai_chat',
    category: 'basic',
    description: '',
    status,
    latencyMs: 100,
    assertions: [],
    diagnostic,
    turns: [
      {
        method: 'POST',
        url: 'https://example.com',
        headers: {},
        httpStatus: status === 'pass' ? 200 : 404,
        responseHeaders: headers,
        responseBodyPreview: bodyPreview,
        latencyMs: 100,
        provenance: {
          responseId: respId,
          rateLimitHeaders: {},
          signalPaths: [],
        },
      },
    ],
  });

  it('identifies AWS Bedrock from msg_bdrk_* and x-amzn-requestid', () => {
    const sf: ProtocolSurfaceSummary = {
      surface: 'anthropic_messages',
      label: 'Anthropic',
      supported: true,
      passed: 1,
      failed: 0,
      warned: 0,
      unsupported: 0,
      skipped: 0,
      evidenceInsufficient: 0,
      total: 1,
      compatibilityScore: 100,
      probes: [
        makeProbe('anthropic.basic', 'pass', { 'x-amzn-requestid': 'abc-123' }, 'msg_bdrk_01XYZ', '{"amazon-bedrock-invocationMetrics":{}}'),
      ],
    };
    const fp = analyzeProviderFingerprint({
      baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com',
      model: 'claude-sonnet-5',
      family: 'claude',
      auxiliaryProbes: [],
      surfaces: [sf],
    });
    expect(fp.primaryMatch.id).toBe('aws_bedrock');
    expect(fp.candidates.length).toBe(8);
  });

  it('identifies Azure OpenAI from x-ms-region & prompt_filter_results', () => {
    const sf: ProtocolSurfaceSummary = {
      surface: 'openai_chat',
      label: 'Chat',
      supported: true,
      passed: 1,
      failed: 0,
      warned: 0,
      unsupported: 0,
      skipped: 0,
      evidenceInsufficient: 0,
      total: 1,
      compatibilityScore: 100,
      probes: [
        makeProbe('chat.basic', 'pass', { 'x-ms-region': 'eastus2', 'apim-request-id': 'req-az' }, 'chatcmpl-123', '{"prompt_filter_results":[]}'),
      ],
    };
    const fp = analyzeProviderFingerprint({
      baseUrl: 'https://myorg.openai.azure.com/openai/v1',
      model: 'gpt-4o',
      family: 'gpt',
      auxiliaryProbes: [],
      surfaces: [sf],
    });
    expect(fp.primaryMatch.id).toBe('azure_openai');
  });

  it('identifies multi-protocol relay gateway AND infers genuine Anthropic upstream behind it', () => {
    const anthSf: ProtocolSurfaceSummary = {
      surface: 'anthropic_messages',
      label: 'Anthropic',
      supported: true,
      passed: 3,
      failed: 0,
      warned: 0,
      unsupported: 0,
      skipped: 0,
      evidenceInsufficient: 0,
      total: 3,
      compatibilityScore: 100,
      probes: [
        makeProbe('anthropic.basic', 'pass', { 'x-request-id': '12345' }, 'msg_01ABC'),
        makeProbe('anthropic.auth_matrix', 'pass', {}, undefined, undefined, 'x-api-key=200, Bearer=200'),
        makeProbe('anthropic.structured_output', 'pass', {}),
        makeProbe('anthropic.thinking_signature_integrity', 'pass', {}),
      ],
    };
    const chatSf: ProtocolSurfaceSummary = {
      surface: 'openai_chat',
      label: 'Chat',
      supported: true,
      passed: 1,
      failed: 1,
      warned: 0,
      unsupported: 0,
      skipped: 0,
      evidenceInsufficient: 0,
      total: 2,
      compatibilityScore: 50,
      probes: [makeProbe('chat.structured_json_schema', 'fail', {})],
    };
    const aux = [
      makeProbe('aux.anthropic_count_tokens', 'unsupported', {}, undefined, 'No static resource api/v1/messages/count_tokens'),
    ];
    const fp = analyzeProviderFingerprint({
      baseUrl: 'https://relay.example.com/api',
      model: 'claude-sonnet-5',
      family: 'claude',
      auxiliaryProbes: aux,
      surfaces: [chatSf, anthSf],
    });
    expect(fp.primaryMatch.id).toBe('custom_gateway_relay');
    expect(fp.upstreamBackendGuess).toContain('Anthropic');
  });
});

describe('Cross-Protocol Multimodal Silent-Drop Detection', () => {
  it('flags cross-protocol inconsistency and HTTP 200 silent drop when Chat drops image while Anthropic passes', () => {
    const mkSurface = (surface: ProtocolSurfaceSummary['surface'], status: ProtocolProbeResult['status'], silent: boolean): ProtocolSurfaceSummary => ({
      surface,
      label: surface,
      supported: true,
      passed: status === 'pass' ? 1 : 0,
      failed: status === 'fail' ? 1 : 0,
      warned: 0,
      unsupported: 0,
      skipped: 0,
      evidenceInsufficient: 0,
      total: 1,
      compatibilityScore: status === 'pass' ? 100 : 0,
      probes: [
        {
          id: `${surface === 'openai_chat' ? 'chat' : 'anthropic'}.vision_base64`,
          name: 'vision',
          surface,
          category: 'vision',
          description: '',
          status,
          latencyMs: 100,
          assertions: silent
            ? [{ name: 'no_silent_image_drop', passed: false, severity: 'assertion' }]
            : [{ name: 'no_silent_image_drop', passed: true, severity: 'assertion' }],
          diagnostic: silent ? '⚠️ HTTP 200 静默丢图' : 'ok',
          turns: [],
        },
      ],
    });

    const mm = summarizeMultimodalMatrix([
      mkSurface('openai_chat', 'fail', true),
      mkSurface('anthropic_messages', 'pass', false),
    ]);
    expect(mm.silentDropDetected).toBe(true);
    expect(mm.crossProtocolInconsistency).toBe(true);
    expect(mm.rows.find((r) => r.surface === 'openai_chat')?.singleImageOcr).toBe('silent_drop');
    expect(mm.rows.find((r) => r.surface === 'anthropic_messages')?.singleImageOcr).toBe('pass');
  });
});

describe('Dual-Dimension Token Self-Count vs Provider-Reported Billing Audit', () => {
  it('excludes base64 image payloads from estimatePromptTextTokens', () => {
    const hugePng = 'A'.repeat(40_000);
    const tokens = estimatePromptTextTokens({
      model: 'claude-sonnet-5',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Read the 4-character verification code in the image.' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${hugePng}` } },
          ],
        },
      ],
    });
    expect(tokens).toBeLessThan(40);
    expect(tokens).toBeGreaterThan(8);
  });

  it('flags suspected_inflation when pure-text reported tokens exceed 2x local self-count', () => {
    const summary = summarizeUsageLedger([
      {
        module: 'performance',
        model: 'claude-sonnet-5',
        success: true,
        pureText: true,
        label: 'perf.sample_1',
        usage: {
          inputTokens: 220,
          uncachedInputTokens: 220,
          outputTokens: 240,
          visibleOutputTokens: 240,
          reasoningTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 460,
          reportedUsagePresent: true,
          estimatedInputTokens: 100,
          estimatedOutputTokens: 100,
          inputTokenRatio: 2.2,
          outputTokenRatio: 2.4,
          totalArithmeticMatches: true,
        },
      },
      {
        module: 'performance',
        model: 'claude-sonnet-5',
        success: true,
        pureText: true,
        label: 'perf.sample_2',
        usage: {
          inputTokens: 210,
          uncachedInputTokens: 210,
          outputTokens: 230,
          visibleOutputTokens: 230,
          reasoningTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 440,
          reportedUsagePresent: true,
          estimatedInputTokens: 100,
          estimatedOutputTokens: 100,
          inputTokenRatio: 2.1,
          outputTokenRatio: 2.3,
          totalArithmeticMatches: true,
        },
      },
    ]);
    expect(summary.billingAudit?.verdict).toBe('suspected_inflation');
    expect(summary.billingAudit?.pureTextInputRatio).toBeGreaterThan(2);
    expect(summary.billingAudit?.pureTextOutputRatio).toBeGreaterThan(2);
    expect(summary.billingAudit?.warnings.length).toBeGreaterThan(0);
  });
});
