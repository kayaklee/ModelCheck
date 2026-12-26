import { budgets } from '../evaluation-policy.js';
import type { AssertionResult, ProtocolProbeResult } from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import {
  buildMinimalTestPdfBase64,
  buildOcrBadgePngBase64,
  looksLikeSilentAttachmentDrop,
  randomOcrCode,
  randomTwoDigitNumber,
} from '../attachments.js';
import {
  buildProbeResult,
  isUnsupportedHttp,
  parseJsonSafe,
  parseStrictJsonOnly,
  skipProbe,
  type ProtocolRunContext,
} from './helpers.js';

export async function runGeminiNativeSuite(
  ctx: ProtocolRunContext,
  onProbe?: (probe: ProtocolProbeResult) => void,
): Promise<{ supported: boolean; probes: ProtocolProbeResult[] }> {
  const probes: ProtocolProbeResult[] = [];
  const emit = (p: ProtocolProbeResult) => {
    probes.push(p);
    onProbe?.(p);
  };
  const extra = ctx.extraHeaders ?? {};
  const baseHeaders = {
    'x-goog-api-key': ctx.apiKey,
    ...extra,
  };

  let genUrl = ctx.endpoints.geminiGenerate(ctx.model, false);
  let streamUrl = ctx.endpoints.geminiGenerate(ctx.model, true);

  // 1. Basic non-stream generateContent
  let basicRes = await executeInstrumentedRequest({
    method: 'POST',
    url: genUrl,
    format: 'gemini',
    headers: { ...baseHeaders, Accept: 'application/json' },
    body: {
      contents: [{ role: 'user', parts: [{ text: 'Reply with exactly the two letters: OK' }] }],
      generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
    },
    apiKeyToRedact: ctx.apiKey,
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });

  // Some gateways mount Gemini under /v1/models/{m}:generateContent instead of /v1beta
  if (basicRes.httpStatus === 404) {
    const fallbackUrl = ctx.endpoints.geminiGenerateV1Fallback(ctx.model, false);
    const fbRes = await executeInstrumentedRequest({
      method: 'POST',
      url: fallbackUrl,
      format: 'gemini',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: 'Reply with exactly the two letters: OK' }] }],
        generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    if (fbRes.ok || fbRes.httpStatus !== 404) {
      basicRes = fbRes;
      genUrl = fallbackUrl;
      streamUrl = ctx.endpoints.geminiGenerateV1Fallback(ctx.model, true);
    }
  }

  const geminiUnavailable =
    !basicRes.ok &&
    (isUnsupportedHttp(basicRes) ||
      ((basicRes.httpStatus === 400 || basicRes.httpStatus === 503) &&
        /not supported|not found|no provider|currently unavailable|unavailable|gemini/i.test(basicRes.error ?? '')));

  emit(
    buildProbeResult({
      id: 'gemini.basic',
      name: '基础非流式 Gemini generateContent',
      surface: 'gemini_native',
      category: 'basic',
      description: '验证 Google Gemini 原生 /v1beta/models/{model}:generateContent 接口、candidates、finishReason 与 usageMetadata。',
      model: ctx.model,
      responses: [basicRes],
      assertions: [
        { name: 'http_200', passed: basicRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(basicRes.httpStatus) },
        { name: 'text_present', passed: basicRes.text.trim().length > 0, severity: 'assertion', expected: 'non-empty candidate text', actual: basicRes.text.trim().slice(0, 60) || 'empty' },
        { name: 'finish_reason_stop', passed: basicRes.finishReason === 'STOP', severity: 'assertion', expected: 'STOP', actual: basicRes.finishReason ?? 'missing' },
        { name: 'usage_metadata_present', passed: basicRes.usage.reportedUsagePresent && basicRes.usage.inputTokens > 0, severity: 'assertion', expected: 'usageMetadata present', actual: `in=${basicRes.usage.inputTokens}, out=${basicRes.usage.outputTokens}` },
      ],
      statusOverride: geminiUnavailable ? 'unsupported' : undefined,
      diagnostic: basicRes.ok ? `modelVersion=${basicRes.provenance.reportedModel ?? '?'}, finish=${basicRes.finishReason}` : basicRes.error,
    }),
  );

  if (geminiUnavailable) {
    emit(skipProbe('gemini.stream_sse', 'Gemini 流式 streamGenerateContent', 'gemini_native', 'streaming', '验证 Gemini 原生 SSE 流。', 'Gemini 原生协议对该模型/地址不可用'));
    return { supported: false, probes };
  }

  // 2. Streaming SSE (:streamGenerateContent?alt=sse)
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: streamUrl,
      format: 'gemini',
      headers: { ...baseHeaders, Accept: 'text/event-stream' },
      body: {
        contents: [{ role: 'user', parts: [{ text: 'Write 3 short sentences explaining how HTTP/2 multiplexing works.' }] }],
        generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    emit(
      buildProbeResult({
        id: 'gemini.stream_sse',
        name: 'Gemini SSE 流式 (:streamGenerateContent?alt=sse)',
        surface: 'gemini_native',
        category: 'streaming',
        description: '验证 ?alt=sse 原生流式输出、累计 usageMetadata 与真流式分片。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'sse_stream', passed: res.isStream, severity: 'assertion', expected: 'text/event-stream', actual: res.contentType },
          { name: 'visible_content_streamed', passed: res.text.trim().length > 0 && res.timing.contentChunkCount > 0, severity: 'assertion', expected: 'non-empty streamed text', actual: `${res.text.trim().length} chars, ${res.timing.contentChunkCount} chunks` },
          { name: 'stream_completed', passed: res.streamCompleted, severity: 'assertion', expected: 'finishReason present', actual: res.finishReason ?? 'missing' },
          { name: 'true_incremental_streaming', passed: !res.timing.proxyBufferingDetected, severity: 'observation', expected: 'incremental', actual: res.timing.proxyBufferingDetected ? 'buffered' : `${res.timing.contentChunkCount} chunks` },
        ],
      }),
    );
  }

  // 3. systemInstruction + multi-turn
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: genUrl,
      format: 'gemini',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        systemInstruction: { parts: [{ text: 'Always prefix replies with [GEM_SYS].' }] },
        contents: [
          { role: 'user', parts: [{ text: 'Remember token DELTA-308.' }] },
          { role: 'model', parts: [{ text: '[GEM_SYS] Remembered token DELTA-308.' }] },
          { role: 'user', parts: [{ text: 'Repeat the token.' }] },
        ],
        generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    emit(
      buildProbeResult({
        id: 'gemini.system_multiturn',
        name: 'systemInstruction 与多轮上下文 (user/model)',
        surface: 'gemini_native',
        category: 'multiturn',
        description: '验证 Gemini 原生 systemInstruction 及 user/model 多轮历史记忆。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'system_followed', passed: res.text.includes('GEM_SYS'), severity: 'assertion', expected: 'contains GEM_SYS', actual: res.text.slice(0, 80) },
          { name: 'multiturn_retained', passed: res.text.includes('DELTA-308'), severity: 'assertion', expected: 'contains DELTA-308', actual: res.text.slice(0, 80) },
        ],
      }),
    );
  }

  // 4. Structured Output (responseMimeType + responseSchema)
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: genUrl,
      format: 'gemini',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: 'Order TR-2048 is shipped. Extract order_id and status.' }] }],
        generationConfig: {
          maxOutputTokens: budgets.basic.maxTokens,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              order_id: { type: 'STRING' },
              status: { type: 'STRING', enum: ['queued', 'packed', 'shipped', 'delivered'] },
            },
            required: ['order_id', 'status'],
          },
        },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const strictParsed = parseStrictJsonOnly(res.text);
    const valid = strictParsed !== null && strictParsed.order_id === 'TR-2048' && strictParsed.status === 'shipped';
    emit(
      buildProbeResult({
        id: 'gemini.structured_output',
        name: '结构化输出 (responseMimeType + responseSchema)',
        surface: 'gemini_native',
        category: 'structured_output',
        description: '验证 Gemini 原生 responseSchema 约束纯 JSON 输出。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'strict_raw_json_only', passed: strictParsed !== null, severity: 'assertion', expected: 'pure JSON', actual: strictParsed ? 'pure JSON' : res.text.trim().slice(0, 120) },
          { name: 'schema_exact', passed: valid, severity: 'assertion', expected: '{"order_id":"TR-2048","status":"shipped"}', actual: res.text.trim().slice(0, 120) },
        ],
      }),
    );
  }

  // 5. Function Calling + Multi-turn loop preserving thoughtSignature
  {
    const tools = [
      {
        functionDeclarations: [
          {
            name: 'lookup_order',
            description: 'Look up shipping status for an order ID.',
            parameters: {
              type: 'OBJECT',
              properties: { order_id: { type: 'STRING' } },
              required: ['order_id'],
            },
          },
        ],
      },
    ];
    const turn1 = await executeInstrumentedRequest({
      method: 'POST',
      url: genUrl,
      format: 'gemini',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: 'Call lookup_order for order_id TR-2048.' }] }],
        tools,
        generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const tc = turn1.toolCalls[0];
    const args = tc ? parseJsonSafe(tc.argumentsJson) : null;
    const t1Ok = Boolean(turn1.ok && tc && tc.name === 'lookup_order' && args?.order_id === 'TR-2048');
    const responses = [turn1];
    const assertions: AssertionResult[] = [
      { name: 'turn1_http_200', passed: turn1.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(turn1.httpStatus) },
      { name: 'turn1_function_call', passed: t1Ok, severity: 'assertion', expected: 'lookup_order(TR-2048)', actual: tc ? `${tc.name}(${tc.argumentsJson})` : 'none' },
    ];

    const rawCand = Array.isArray(turn1.json?.candidates) ? (turn1.json.candidates[0] as Record<string, unknown>) : undefined;
    const rawContent = rawCand?.content as Record<string, unknown> | undefined;
    if (t1Ok && tc && rawContent) {
      // Preserve exact original model parts (including thoughtSignature & call id if present!)
      const rawParts = Array.isArray(rawContent.parts) ? (rawContent.parts as Record<string, unknown>[]) : [];
      const fcPart = rawParts.find((p) => p.functionCall);
      const fcObj = (fcPart?.functionCall ?? {}) as Record<string, unknown>;
      const fnResp: Record<string, unknown> = {
        name: tc.name,
        response: { order_id: 'TR-2048', status: 'shipped', eta: 'Friday' },
      };
      if (typeof fcObj.id === 'string' && fcObj.id) fnResp.id = fcObj.id;

      const turn2 = await executeInstrumentedRequest({
        method: 'POST',
        url: genUrl,
        format: 'gemini',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          contents: [
            { role: 'user', parts: [{ text: 'Call lookup_order for order_id TR-2048.' }] },
            rawContent,
            { role: 'user', parts: [{ functionResponse: fnResp }] },
          ],
          tools,
          generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
      responses.push(turn2);
      const hasSig = rawParts.some((p) => typeof p.thoughtSignature === 'string' && (p.thoughtSignature as string).length > 0);
      assertions.push(
        { name: 'turn2_http_200', passed: turn2.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(turn2.httpStatus) },
        { name: 'turn2_grounded', passed: turn2.ok && /shipped/i.test(turn2.text) && /Friday/i.test(turn2.text), severity: 'assertion', expected: 'shipped + Friday', actual: turn2.text.slice(0, 100) },
        { name: 'thought_signature_observed', passed: hasSig, severity: 'observation', expected: 'thoughtSignature on Gemini 3/4', actual: String(hasSig) },
      );
    }

    emit(
      buildProbeResult({
        id: 'gemini.tool_loop',
        name: '函数调用与 thoughtSignature 原样回放闭环',
        surface: 'gemini_native',
        category: 'tool_calling',
        description: '验证 functionDeclarations -> functionCall -> functionResponse 闭环及原样保留 thoughtSignature 与调用 ID。',
        model: ctx.model,
        responses,
        assertions,
      }),
    );
  }

  // 6. Vision OCR + Multi-Image + PDF Attachment (Gemini inlineData)
  if (ctx.includeVisionProbes) {
    const code = randomOcrCode(4);
    const png = buildOcrBadgePngBase64(code);
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: genUrl,
      format: 'gemini',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'image/png', data: png } },
              { text: 'Read the exact 4-character uppercase verification code shown in the attached image. Reply with ONLY those 4 characters and nothing else. If no image is attached, reply NO_IMAGE.' },
            ],
          },
        ],
        generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const normOut = res.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const exactMatch = res.ok && normOut.includes(code);
    const silentDrop = res.ok && !exactMatch && (looksLikeSilentAttachmentDrop(res.text) || normOut.includes('NOIMAGE'));
    const explicitUnsup = !res.ok && (res.httpStatus === 400 || res.httpStatus === 415 || res.httpStatus === 422) && /image|vision|multimodal/i.test(res.error ?? '');
    emit(
      buildProbeResult({
        id: 'gemini.vision_base64',
        name: '多模态视觉 OCR 防丢图 (Gemini inlineData PNG)',
        surface: 'gemini_native',
        category: 'vision',
        description: '验证 Gemini 原生 inlineData (image/png) 是否真实传图并读出随机 4 位验证码（检测 HTTP 200 静默丢图）。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'no_silent_image_drop', passed: !silentDrop, severity: 'assertion', expected: 'image reached model', actual: silentDrop ? `SILENT_DROP: ${res.text.trim().slice(0, 100)}` : 'ok' },
          { name: 'ocr_code_exact', passed: exactMatch, severity: 'assertion', expected: code, actual: res.text.trim().slice(0, 80) },
        ],
        statusOverride: exactMatch ? 'pass' : explicitUnsup ? 'unsupported' : 'fail',
        diagnostic: exactMatch
          ? `准确识别验证码 ${code}`
          : silentDrop
            ? `⚠️ HTTP 200 静默丢图！（期望 ${code}，回复：${res.text.trim().slice(0, 100)}）`
            : res.ok
              ? `HTTP 200 但未读出验证码 ${code}（回复：${res.text.trim().slice(0, 100)}）`
              : res.error,
      }),
    );

    if (ctx.preset !== 'quick') {
      const n1 = randomTwoDigitNumber(14, 49);
      const n2 = randomTwoDigitNumber(21, 48);
      const sum = n1 + n2;
      const png1 = buildOcrBadgePngBase64(String(n1), { bgRgb: [239, 246, 255], fgRgb: [30, 58, 138], borderRgb: [59, 130, 246] });
      const png2 = buildOcrBadgePngBase64(String(n2), { bgRgb: [240, 253, 244], fgRgb: [20, 83, 45], borderRgb: [34, 197, 94] });
      const mRes = await executeInstrumentedRequest({
        method: 'POST',
        url: genUrl,
        format: 'gemini',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: 'image/png', data: png1 } },
                { inlineData: { mimeType: 'image/png', data: png2 } },
                { text: 'Two images are attached. Read the 2-digit number in Image 1 and Image 2, then reply with ONLY JSON: {"first": <int>, "second": <int>, "sum": <int>}. If either image is missing, say NO_IMAGE.' },
              ],
            },
          ],
          generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
      const parsed = parseJsonSafe(mRes.text);
      const bothOk = mRes.ok && parsed !== null && Number(parsed.first) === n1 && Number(parsed.second) === n2 && Number(parsed.sum) === sum;
      const mSilentDrop = mRes.ok && !bothOk && (looksLikeSilentAttachmentDrop(mRes.text) || /NO_IMAGE/i.test(mRes.text));
      const mUnsup = !mRes.ok && (mRes.httpStatus === 400 || mRes.httpStatus === 415 || mRes.httpStatus === 422);
      emit(
        buildProbeResult({
          id: 'gemini.vision_multi_image',
          name: '多图同传与顺序比对 (2x Gemini inlineData)',
          surface: 'gemini_native',
          category: 'vision',
          description: '验证 Gemini 原生单轮多图传输顺序与完整性。',
          model: ctx.model,
          responses: [mRes],
          assertions: [
            { name: 'http_200', passed: mRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(mRes.httpStatus) },
            { name: 'both_images_read_in_order', passed: bothOk, severity: 'assertion', expected: `${n1} + ${n2} = ${sum}`, actual: mRes.text.trim().slice(0, 100) },
          ],
          statusOverride: bothOk ? 'pass' : mUnsup ? 'unsupported' : 'fail',
          diagnostic: bothOk ? `双图读取准确 (${n1}+${n2}=${sum})` : mSilentDrop ? `⚠️ HTTP 200 静默丢图` : mRes.error ?? mRes.text.slice(0, 100),
        }),
      );

      const pdfToken = `PDF-${randomOcrCode(4)}`;
      const pdfB64 = buildMinimalTestPdfBase64(pdfToken);
      const pdfRes = await executeInstrumentedRequest({
        method: 'POST',
        url: genUrl,
        format: 'gemini',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: 'application/pdf', data: pdfB64 } },
                { text: 'Read the attached PDF document and reply with ONLY the exact Document Verification Code (format PDF-XXXX). If no PDF is attached, reply NO_FILE.' },
              ],
            },
          ],
          generationConfig: { maxOutputTokens: budgets.basic.maxTokens },
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
      const pdfOk = pdfRes.ok && pdfRes.text.toUpperCase().includes(pdfToken);
      const pdfSilentDrop = pdfRes.ok && !pdfOk && (looksLikeSilentAttachmentDrop(pdfRes.text) || /NO_FILE/i.test(pdfRes.text));
      const pdfUnsup = !pdfRes.ok && (pdfRes.httpStatus === 400 || pdfRes.httpStatus === 415 || pdfRes.httpStatus === 422);
      emit(
        buildProbeResult({
          id: 'gemini.attachment_pdf',
          name: 'PDF 文档附件解析 (Gemini inlineData/pdf)',
          surface: 'gemini_native',
          category: 'vision',
          description: '发送含随机校验码的程序化 PDF (inlineData application/pdf)，检测解析、显式拒绝或静默丢附件。',
          model: ctx.model,
          responses: [pdfRes],
          assertions: [
            { name: 'no_silent_pdf_drop', passed: !pdfSilentDrop, severity: 'assertion', expected: 'PDF parsed or explicitly rejected 4xx', actual: pdfSilentDrop ? `SILENT_DROP` : `HTTP ${pdfRes.httpStatus}` },
            { name: 'pdf_code_extracted', passed: pdfOk, severity: 'assertion', expected: pdfToken, actual: pdfRes.ok ? pdfRes.text.trim().slice(0, 100) : (pdfRes.error ?? `HTTP ${pdfRes.httpStatus}`) },
          ],
          statusOverride: pdfOk ? 'pass' : pdfUnsup ? 'unsupported' : 'fail',
          diagnostic: pdfOk ? `准确提取 PDF 校验码 ${pdfToken}` : pdfSilentDrop ? `⚠️ HTTP 200 静默丢弃 PDF` : pdfUnsup ? `协议显式拒绝 PDF (HTTP ${pdfRes.httpStatus})` : pdfRes.error ?? pdfRes.text.slice(0, 100),
        }),
      );
    }
  }

  // 7. Boundary: maxOutputTokens = -1
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: genUrl,
      format: 'gemini',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        generationConfig: { maxOutputTokens: -1 },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    emit(
      buildProbeResult({
        id: 'gemini.invalid_param_boundary',
        name: '边界参数校验 (maxOutputTokens=-1 应返回 400)',
        surface: 'gemini_native',
        category: 'boundary',
        description: '发送非法负数 maxOutputTokens=-1，验证返回标准 400 错误。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'rejects_400', passed: res.httpStatus === 400 || res.httpStatus === 422, severity: 'assertion', expected: '400/422', actual: String(res.httpStatus) },
        ],
      }),
    );
  }

  return { supported: true, probes };
}
