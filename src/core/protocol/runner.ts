import type {
  ApiFormat,
  ForensicsSignalSummary,
  MultimodalCapabilityState,
  MultimodalMatrixSummary,
  MultimodalSurfaceRow,
  NormalizedUsage,
  ProtocolProbeResult,
  ProtocolSurface,
  ProtocolSurfaceSummary,
} from '../types.js';
import type { ProtocolRunContext } from './helpers.js';
import { runOpenAIChatSuite } from './openai-chat.js';
import { runOpenAIResponsesSuite } from './openai-responses.js';
import { runAnthropicMessagesSuite } from './anthropic-messages.js';
import { runGeminiNativeSuite } from './gemini-native.js';

const SURFACE_LABELS: Record<ProtocolSurface, string> = {
  auxiliary: '发现 / 鉴权 / 伴随接口',
  openai_chat: 'OpenAI Chat Completions (/v1/chat/completions)',
  openai_responses: 'OpenAI Responses API (/v1/responses)',
  anthropic_messages: 'Anthropic Messages API (/v1/messages)',
  gemini_native: 'Google Gemini Native (/v1beta/models/*:generateContent)',
  harness: 'Local Agent Harness CLI',
};

export function summarizeSurface(surface: ProtocolSurface, supported: boolean, probes: ProtocolProbeResult[]): ProtocolSurfaceSummary {
  let passed = 0;
  let failed = 0;
  let warned = 0;
  let unsupported = 0;
  let skipped = 0;
  let evidenceInsufficient = 0;

  for (const p of probes) {
    if (p.status === 'pass') passed += 1;
    else if (p.status === 'fail') failed += 1;
    else if (p.status === 'warn') warned += 1;
    else if (p.status === 'unsupported') unsupported += 1;
    else if (p.status === 'skipped') skipped += 1;
    else if (p.status === 'evidence_insufficient') evidenceInsufficient += 1;
  }

  const text = probes.find(p => p.category === 'basic')?.sample;
  const stream = probes.find(p => p.category === 'streaming')?.sample;
  // Inconclusive requests must not turn into a zero score.
  let compatibilityScore: number | null = null;
  if (supported) {
    const scoredCount = passed + warned + failed;
    if (scoredCount > 0) {
      compatibilityScore = Math.round(((passed * 100 + warned * 75) / (scoredCount * 100)) * 100);
    }
  } else if (text?.status !== 'unknown') {
    compatibilityScore = 0;
  }

  return {
    surface,
    label: SURFACE_LABELS[surface],
    availability: text && { ...text, streamStatus: stream?.status ?? 'not_tested' },
    supported,
    passed,
    failed,
    warned,
    unsupported,
    skipped,
    evidenceInsufficient,
    total: probes.length,
    compatibilityScore,
    probes,
  };
}

export interface RunModelProtocolSuitesResult {
  surfaces: ProtocolSurfaceSummary[];
  supportedSurfaces: ProtocolSurface[];
  bestFormatForModel?: ApiFormat;
  forensics: Partial<ForensicsSignalSummary>;
  multimodalMatrix: MultimodalMatrixSummary;
  usageEntries: { module: string; success: boolean; pureText: boolean; label: string; usage?: NormalizedUsage }[];
}

function classifyMultimodalProbe(probe?: ProtocolProbeResult): { state: MultimodalCapabilityState; detail?: string } {
  if (!probe) return { state: 'skipped' };
  if (probe.status === 'pass') return { state: 'pass', detail: probe.diagnostic };
  if (probe.status === 'unsupported') return { state: 'unsupported', detail: probe.diagnostic };
  if (probe.status === 'skipped') return { state: 'skipped', detail: probe.diagnostic };
  const silentDrop =
    probe.assertions.some((a) => (a.name === 'no_silent_image_drop' || a.name === 'no_silent_pdf_drop') && !a.passed) ||
    /静默丢|SILENT_DROP/i.test(probe.diagnostic ?? '');
  return { state: silentDrop ? 'silent_drop' : 'fail', detail: probe.diagnostic };
}

export function summarizeMultimodalMatrix(surfaces: ProtocolSurfaceSummary[]): MultimodalMatrixSummary {
  const rows: MultimodalSurfaceRow[] = [];
  let silentDropDetected = false;

  for (const sf of surfaces) {
    if (sf.surface === 'auxiliary') continue;
    const findBySuffix = (suffix: string) => sf.probes.find((p) => p.id.endsWith(suffix));
    const single = classifyMultimodalProbe(findBySuffix('.vision_base64'));
    const multi = classifyMultimodalProbe(findBySuffix('.vision_multi_image'));
    const pdf = classifyMultimodalProbe(findBySuffix('.attachment_pdf'));

    if (single.state === 'silent_drop' || multi.state === 'silent_drop' || pdf.state === 'silent_drop') {
      silentDropDetected = true;
    }

    rows.push({
      surface: sf.surface,
      supported: sf.supported,
      singleImageOcr: sf.supported ? single.state : 'skipped',
      singleImageDetail: single.detail,
      multiImage: sf.supported ? multi.state : 'skipped',
      multiImageDetail: multi.detail,
      pdfDocument: sf.supported ? pdf.state : 'skipped',
      pdfDetail: pdf.detail,
    });
  }

  const warnings: string[] = [];
  let crossProtocolInconsistency = false;
  const activeRows = rows.filter((r) => r.supported);

  const checkDiscrepancy = (label: string, getter: (r: MultimodalSurfaceRow) => MultimodalCapabilityState) => {
    const passedSurfaces = activeRows.filter((r) => getter(r) === 'pass').map((r) => r.surface);
    const silentSurfaces = activeRows.filter((r) => getter(r) === 'silent_drop').map((r) => r.surface);
    const failedSurfaces = activeRows.filter((r) => getter(r) === 'fail').map((r) => r.surface);
    const unsupSurfaces = activeRows.filter((r) => getter(r) === 'unsupported').map((r) => r.surface);

    if (silentSurfaces.length > 0) {
      warnings.push(
        `🚨 检出 HTTP 200 静默丢弃 [${label}]：${silentSurfaces.join(', ')} 返回 200 但模型未收到附件（上游兼容层疑似只转译文本字段）。`,
      );
    }
    if (passedSurfaces.length > 0 && (silentSurfaces.length > 0 || failedSurfaces.length > 0 || unsupSurfaces.length > 0)) {
      crossProtocolInconsistency = true;
      const broken = [...silentSurfaces, ...failedSurfaces, ...unsupSurfaces];
      warnings.push(
        `⚠️ 跨协议多模态能力不一致 [${label}]：同一模型在 ${passedSurfaces.join(', ')} 正常解析，但在 ${broken.join(', ')} 失败或不支持。`,
      );
    }
  };

  checkDiscrepancy('单图 OCR', (r) => r.singleImageOcr);
  checkDiscrepancy('多图顺序比对', (r) => r.multiImage);
  checkDiscrepancy('PDF 文档附件', (r) => r.pdfDocument);

  return {
    rows,
    silentDropDetected,
    crossProtocolInconsistency,
    warnings,
  };
}

export async function runModelProtocolSuites(
  ctx: ProtocolRunContext,
  targetSurfaces: ProtocolSurface[],
  onProbe?: (probe: ProtocolProbeResult) => void,
): Promise<RunModelProtocolSuitesResult> {
  const surfaces: ProtocolSurfaceSummary[] = [];
  const supportedSurfaces: ProtocolSurface[] = [];
  const reportedModels = new Set<string>();
  const provenanceFields = new Set<string>();
  let proxyBufferingIncidents = 0;
  const forensics: Partial<ForensicsSignalSummary> = {};
  const usageEntries: { module: string; success: boolean; pureText: boolean; label: string; usage?: NormalizedUsage }[] = [];

  const recordProbesMeta = (probes: ProtocolProbeResult[]) => {
    for (const p of probes) {
      const isPureTextProbe =
        p.category !== 'vision' &&
        p.category !== 'tool_calling' &&
        p.category !== 'structured_output' &&
        p.category !== 'caching' &&
        p.category !== 'citations' &&
        p.category !== 'forensics' &&
        p.category !== 'boundary';
      for (const turn of p.turns) {
        if (turn.provenance?.reportedModel) reportedModels.add(turn.provenance.reportedModel);
        turn.provenance?.signalPaths.forEach((sp) => provenanceFields.add(sp.path));
        if (turn.usage) {
          usageEntries.push({
            module: `protocol:${p.surface}`,
            success: turn.httpStatus >= 200 && turn.httpStatus < 300,
            pureText: isPureTextProbe && (turn.usage.reasoningTokens ?? 0) === 0,
            label: p.id,
            usage: turn.usage,
          });
        }
      }
      if (p.assertions.some((a) => a.name === 'true_incremental_streaming' && !a.passed)) {
        proxyBufferingIncidents += 1;
      }
    }
  };

  for (const surface of targetSurfaces) {
    if (ctx.signal?.aborted) break;
    if (surface === 'auxiliary') continue;

    if (surface === 'openai_chat') {
      const r = await runOpenAIChatSuite(ctx, onProbe);
      recordProbesMeta(r.probes);
      const summary = summarizeSurface('openai_chat', r.supported, r.probes);
      surfaces.push(summary);
      if (r.supported) supportedSurfaces.push('openai_chat');
    } else if (surface === 'openai_responses') {
      const r = await runOpenAIResponsesSuite(ctx, onProbe);
      recordProbesMeta(r.probes);
      const summary = summarizeSurface('openai_responses', r.supported, r.probes);
      surfaces.push(summary);
      if (r.supported) supportedSurfaces.push('openai_responses');
    } else if (surface === 'anthropic_messages') {
      const r = await runAnthropicMessagesSuite(ctx, onProbe);
      recordProbesMeta(r.probes);
      Object.assign(forensics, r.forensics);
      const summary = summarizeSurface('anthropic_messages', r.supported, r.probes);
      surfaces.push(summary);
      if (r.supported) supportedSurfaces.push('anthropic_messages');
    } else if (surface === 'gemini_native') {
      const r = await runGeminiNativeSuite(ctx, onProbe);
      recordProbesMeta(r.probes);
      const summary = summarizeSurface('gemini_native', r.supported, r.probes);
      surfaces.push(summary);
      if (r.supported) supportedSurfaces.push('gemini_native');
    }
  }

  forensics.reportedModelsObserved = Array.from(reportedModels);
  forensics.provenanceFieldsFound = Array.from(provenanceFields);
  forensics.proxyBufferingIncidents = proxyBufferingIncidents;

  // Choose best verified native format for this model (respecting model family preference when supported!)
  const lower = ctx.model.toLowerCase();
  const preferredOrder: ProtocolSurface[] = lower.startsWith('claude')
    ? ['anthropic_messages', 'openai_chat', 'openai_responses', 'gemini_native']
    : lower.startsWith('gemini')
      ? ['gemini_native', 'openai_chat', 'openai_responses', 'anthropic_messages']
      : /^(gpt-5|gpt-6|codex|o[134])/.test(lower)
        ? ['openai_responses', 'openai_chat', 'anthropic_messages', 'gemini_native']
        : ['openai_chat', 'openai_responses', 'anthropic_messages', 'gemini_native'];

  const mapSurfaceToFormat: Record<ProtocolSurface, ApiFormat | undefined> = {
    auxiliary: undefined,
    openai_chat: 'openai',
    openai_responses: 'responses',
    anthropic_messages: 'anthropic',
    gemini_native: 'gemini',
    harness: 'harness',
  };

  let bestFormatForModel: ApiFormat | undefined;
  for (const s of preferredOrder) {
    if (supportedSurfaces.includes(s)) {
      bestFormatForModel = mapSurfaceToFormat[s];
      break;
    }
  }

  const multimodalMatrix = summarizeMultimodalMatrix(surfaces);
  return { surfaces, supportedSurfaces, bestFormatForModel, forensics, multimodalMatrix, usageEntries };
}
