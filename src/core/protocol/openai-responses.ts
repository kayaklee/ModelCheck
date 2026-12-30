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
  getLongCacheDocument,
  assessSample,
  parseJsonSafe,
  parseStrictJsonOnly,
  skipProbe,
  type ProtocolRunContext,
} from './helpers.js';

export async function runOpenAIResponsesSuite(
  ctx: ProtocolRunContext,
  onProbe?: (probe: ProtocolProbeResult) => void,
): Promise<{ supported: boolean; probes: ProtocolProbeResult[] }> {
  const probes: ProtocolProbeResult[] = [];
  const emit = (p: ProtocolProbeResult) => {
    probes.push(p);
    onProbe?.(p);
  };
  const url = ctx.endpoints.responses;
  const baseHeaders = {
    Authorization: `Bearer ${ctx.apiKey}`,
    ...(ctx.extraHeaders ?? {}),
  };

  // 1. Basic non-stream Responses
  const basicRes = await executeInstrumentedRequest({
    method: 'POST',
    url,
    format: 'responses',
    headers: { ...baseHeaders, Accept: 'application/json' },
    body: {
      model: ctx.model,
      input: 'Reply with exactly the two letters: OK',
      max_output_tokens: budgets.basic.maxTokens,
      stream: false,
      store: false,
    },
    apiKeyToRedact: ctx.apiKey,
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });

  const basicAssertions: AssertionResult[] = [
    { name: 'http_200', passed: basicRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(basicRes.httpStatus) },
    { name: 'status_completed', passed: basicRes.finishReason === 'completed', severity: 'assertion', expected: 'completed', actual: basicRes.finishReason ?? 'missing' },
    { name: 'output_text_present', passed: basicRes.text.trim().length > 0, severity: 'assertion', expected: 'non-empty output_text', actual: basicRes.text.trim().slice(0, 60) || 'empty' },
    { name: 'usage_input_output', passed: basicRes.usage.reportedUsagePresent && basicRes.usage.inputTokens > 0 && basicRes.usage.outputTokens > 0, severity: 'assertion', expected: 'input_tokens & output_tokens > 0', actual: `in=${basicRes.usage.inputTokens}, out=${basicRes.usage.outputTokens}` },
  ];

  const basic = assessSample(basicRes, 'responses', false, budgets.basic.maxTokens);
  emit(
    buildProbeResult({
      sample: basic,
      id: 'responses.basic',
      name: '基础非流式 Responses API',
      surface: 'openai_responses',
      category: 'basic',
      description: '验证 /v1/responses 基础调用、status=completed、output[].content[].output_text 与 usage 统计。',
      model: ctx.model,
      responses: [basicRes],
      assertions: basicAssertions,
      diagnostic: basicRes.ok ? `status=${basicRes.finishReason}, model=${basicRes.provenance.reportedModel ?? '?'}` : basicRes.error,
    }),
  );

  if (basic.status !== 'supported') {
    emit(skipProbe('responses.stream_sse', '流式 Responses SSE', 'openai_responses', 'streaming', '验证 Responses SSE 生命周期。', basic.status === 'unsupported' ? '端点不支持该协议' : '基础文本生成未确认'));
    return { supported: false, probes };
  }

  // 2. Streaming SSE lifecycle
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'text/event-stream' },
      body: {
        model: ctx.model,
        input: 'Write 3 concise sentences explaining why TLS certificates expire.',
        max_output_tokens: budgets.basic.maxTokens,
        stream: true,
        store: false,
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const hasCreated = res.sseEventTypes.includes('response.created');
    const hasDelta = res.sseEventTypes.includes('response.output_text.delta');
    const hasCompleted = res.sseEventTypes.includes('response.completed');
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'sse_stream', passed: res.isStream, severity: 'assertion', expected: 'text/event-stream', actual: res.contentType },
      { name: 'visible_content_streamed', passed: res.text.trim().length > 0 && res.timing.contentChunkCount > 0, severity: 'assertion', expected: 'non-empty streamed output_text', actual: `${res.text.trim().length} chars, ${res.timing.contentChunkCount} chunks` },
      { name: 'lifecycle_events', passed: hasDelta && hasCompleted, severity: 'assertion', expected: 'output_text.delta + response.completed', actual: `created=${hasCreated}, delta=${hasDelta}, completed=${hasCompleted}` },
      { name: 'usage_on_completed', passed: res.usage.reportedUsagePresent && res.usage.outputTokens > 0, severity: 'assertion', expected: 'usage > 0', actual: `in=${res.usage.inputTokens}, out=${res.usage.outputTokens}` },
      { name: 'true_incremental_streaming', passed: !res.timing.proxyBufferingDetected, severity: 'observation', expected: 'incremental', actual: res.timing.proxyBufferingDetected ? (res.timing.proxyBufferingReason ?? 'buffered') : `${res.timing.contentChunkCount} chunks` },
    ];
    emit(
      buildProbeResult({
        id: 'responses.stream_sse',
        sample: assessSample(res, 'responses', true, budgets.basic.maxTokens),
        name: 'Responses SSE 事件流生命周期',
        surface: 'openai_responses',
        category: 'streaming',
        description: '验证 response.created -> response.output_text.delta -> response.completed 标准事件序列与真流式输出。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: res.ok ? `TTFT=${res.timing.ttftMs ?? '-'}ms, TPOT=${res.timing.tpotMs ?? '-'}ms/tok` : res.error,
      }),
    );
  }

  // 3. instructions + multi-turn input array
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        instructions: 'Always include the exact tag [RESP_INST] in your reply.',
        input: [
          { role: 'user', content: 'Remember confirmation code BRAVO-771.' },
          { role: 'assistant', content: '[RESP_INST] Saved confirmation code BRAVO-771.' },
          { role: 'user', content: 'Repeat the confirmation code.' },
        ],
        max_output_tokens: budgets.basic.maxTokens,
        stream: false,
        store: false,
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'instructions_followed', passed: res.text.includes('RESP_INST'), severity: 'assertion', expected: 'contains RESP_INST', actual: res.text.slice(0, 80) },
      { name: 'multiturn_retained', passed: res.text.includes('BRAVO-771'), severity: 'assertion', expected: 'contains BRAVO-771', actual: res.text.slice(0, 80) },
    ];
    emit(
      buildProbeResult({
        id: 'responses.instructions_multiturn',
        name: 'instructions 字段与多轮输入上下文',
        surface: 'openai_responses',
        category: 'multiturn',
        description: '验证 Responses 专属 instructions 系统指令及数组式多轮 input 上下文记忆。',
        model: ctx.model,
        responses: [res],
        assertions,
      }),
    );
  }

  // 4. Structured Output (Streaming text.format json_schema strict — must return pure raw JSON!)
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'text/event-stream' },
      body: {
        model: ctx.model,
        input: 'Order TR-2048 is shipped. Output order_id and status matching the schema.',
        max_output_tokens: budgets.basic.maxTokens,
        stream: true,
        store: false,
        text: {
          format: {
            type: 'json_schema',
            name: 'shipment_status',
            strict: true,
            schema: {
              type: 'object',
              properties: {
                order_id: { type: 'string' },
                status: { type: 'string', enum: ['queued', 'packed', 'shipped', 'delivered'] },
              },
              required: ['order_id', 'status'],
              additionalProperties: false,
            },
          },
        },
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const strictParsed = parseStrictJsonOnly(res.text);
    const valid = strictParsed !== null && strictParsed.order_id === 'TR-2048' && strictParsed.status === 'shipped' && Object.keys(strictParsed).length === 2;
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'stream_completed', passed: res.streamCompleted, severity: 'assertion', expected: 'response.completed', actual: String(res.streamCompleted) },
      { name: 'strict_raw_json_only', passed: strictParsed !== null, severity: 'assertion', expected: 'pure JSON without fences or commentary', actual: strictParsed ? 'pure JSON' : `non-strict text: ${res.text.trim().slice(0, 120)}` },
      { name: 'structured_schema_exact', passed: valid, severity: 'assertion', expected: '{"order_id":"TR-2048","status":"shipped"}', actual: res.text.trim().slice(0, 120) },
    ];
    emit(
      buildProbeResult({
        id: 'responses.structured_stream',
        name: '流式结构化输出 (text.format json_schema strict)',
        surface: 'openai_responses',
        category: 'structured_output',
        description: '验证 Responses API 流式场景下 text.format 严格 JSON Schema 输出：必须为纯 JSON（识破网关丢弃 text.format）。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: valid
          ? res.text.trim()
          : res.ok
            ? `未输出纯严格 JSON（疑似网关未透传 text.format json_schema）：${res.text.trim().slice(0, 120)}`
            : res.error,
      }),
    );
  }

  // 5. Stateless Tool Loop (function_call -> function_call_output)
  {
    const tools = [
      {
        type: 'function',
        name: 'lookup_order',
        description: 'Lookup shipping status by order_id.',
        parameters: {
          type: 'object',
          properties: { order_id: { type: 'string' } },
          required: ['order_id'],
          additionalProperties: false,
        },
      },
    ];
    const turn1 = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        input: [{ role: 'user', content: 'Call lookup_order for order_id TR-2048.' }],
        tools,
        tool_choice: { type: 'function', name: 'lookup_order' },
        max_output_tokens: budgets.basic.maxTokens,
        stream: false,
        store: false,
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const tc = turn1.toolCalls[0];
    const args = tc ? parseJsonSafe(tc.argumentsJson) : null;
    const t1Ok = Boolean(turn1.ok && tc && tc.name === 'lookup_order' && tc.id && args?.order_id === 'TR-2048');
    const responses = [turn1];
    const assertions: AssertionResult[] = [
      { name: 'turn1_http_200', passed: turn1.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(turn1.httpStatus) },
      { name: 'turn1_function_call', passed: t1Ok, severity: 'assertion', expected: 'lookup_order(TR-2048)', actual: tc ? `${tc.name}(${tc.argumentsJson})` : 'none' },
    ];

    if (t1Ok && tc) {
      const turn2 = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'responses',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          input: [
            { role: 'user', content: 'Call lookup_order for order_id TR-2048.' },
            { type: 'function_call', call_id: tc.id, name: tc.name, arguments: tc.argumentsJson },
            {
              type: 'function_call_output',
              call_id: tc.id,
              output: JSON.stringify({ order_id: 'TR-2048', status: 'shipped', eta: 'Friday' }),
            },
          ],
          tools,
          max_output_tokens: budgets.basic.maxTokens,
          stream: false,
          store: false,
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
      responses.push(turn2);
      const grounded = turn2.ok && /shipped/i.test(turn2.text) && /Friday/i.test(turn2.text);
      assertions.push(
        { name: 'turn2_http_200', passed: turn2.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(turn2.httpStatus) },
        { name: 'turn2_stateless_tool_grounded', passed: grounded, severity: 'assertion', expected: 'mentions shipped + Friday', actual: turn2.text.slice(0, 120) },
      );
    }

    emit(
      buildProbeResult({
        id: 'responses.tool_loop_stateless',
        name: '无状态工具调用闭环 (function_call_output)',
        surface: 'openai_responses',
        category: 'tool_calling',
        description: '验证 store=false 无状态模式下 function_call 与 function_call_output 经 call_id 关联的完整闭环。',
        model: ctx.model,
        responses,
        assertions,
      }),
    );
  }

  // 6. Reasoning parameter
  if (ctx.preset !== 'quick') {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        input: 'Compute 23 * 31. Reply with only the integer.',
        reasoning: { effort: 'low' },
        max_output_tokens: budgets.basic.maxTokens,
        stream: false,
        store: false,
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const correct = res.ok && res.text.includes('713');
    emit(
      buildProbeResult({
        id: 'responses.reasoning',
        name: '推理参数 (reasoning.effort)',
        surface: 'openai_responses',
        category: 'reasoning',
        description: '验证 Responses API 的 reasoning.effort 参数及 output_tokens_details.reasoning_tokens 统计。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'answer_correct', passed: correct, severity: 'assertion', expected: '713', actual: res.text.trim().slice(0, 40) },
          { name: 'reasoning_tokens_observed', passed: res.usage.reasoningTokens > 0, severity: 'observation', expected: 'reasoning_tokens > 0', actual: String(res.usage.reasoningTokens) },
        ],
        statusOverride: res.httpStatus === 200 && correct ? 'pass' : res.httpStatus === 400 ? 'unsupported' : 'fail',
      }),
    );
  }

  // 7. Vision OCR + Multi-Image + PDF Attachment (Responses API)
  if (ctx.includeVisionProbes) {
    const code = randomOcrCode(4);
    const png = buildOcrBadgePngBase64(code);
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_output_tokens: budgets.basic.maxTokens,
        stream: false,
        store: false,
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_image', image_url: `data:image/png;base64,${png}`, detail: 'high' },
              { type: 'input_text', text: 'Read the exact 4-character uppercase verification code shown in the attached image. Reply with ONLY those 4 characters and nothing else. If no image is attached, reply NO_IMAGE.' },
            ],
          },
        ],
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
        id: 'responses.vision_base64',
        name: '多模态视觉 OCR 防丢图 (input_image base64)',
        surface: 'openai_responses',
        category: 'vision',
        description: '验证 Responses API input_image 是否真实传递图像并读出随机 4 位验证码（检测 HTTP 200 静默丢图）。',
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
            ? `⚠️ HTTP 200 静默丢图！Responses 兼容层剥离了 input_image（期望 ${code}，回复：${res.text.trim().slice(0, 100)}）`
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
        url,
        format: 'responses',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_output_tokens: budgets.basic.maxTokens,
          stream: false,
          store: false,
          input: [
            {
              role: 'user',
              content: [
                { type: 'input_text', text: 'Two images are attached. Read the 2-digit number in Image 1 and Image 2, then reply with ONLY JSON: {"first": <int>, "second": <int>, "sum": <int>}. If either image is missing, say NO_IMAGE.' },
                { type: 'input_image', image_url: `data:image/png;base64,${png1}`, detail: 'high' },
                { type: 'input_image', image_url: `data:image/png;base64,${png2}`, detail: 'high' },
              ],
            },
          ],
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
      const parsed = parseJsonSafe(mRes.text);
      const bothOk = mRes.ok && parsed !== null && Number(parsed.first) === n1 && Number(parsed.second) === n2 && Number(parsed.sum) === sum;
      const mSilentDrop = mRes.ok && !bothOk && (looksLikeSilentAttachmentDrop(mRes.text) || /NO_IMAGE/i.test(mRes.text));
      const mUnsup = !mRes.ok && (mRes.httpStatus === 400 || mRes.httpStatus === 415 || mRes.httpStatus === 422) && /image|vision|multi/i.test(mRes.error ?? '');
      emit(
        buildProbeResult({
          id: 'responses.vision_multi_image',
          name: '多图同传与顺序比对 (2x input_image)',
          surface: 'openai_responses',
          category: 'vision',
          description: '验证 Responses API 单轮多图透传顺序与完整性。',
          model: ctx.model,
          responses: [mRes],
          assertions: [
            { name: 'http_200', passed: mRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(mRes.httpStatus) },
            { name: 'both_images_read_in_order', passed: bothOk, severity: 'assertion', expected: `${n1} + ${n2} = ${sum}`, actual: mRes.text.trim().slice(0, 100) },
          ],
          statusOverride: bothOk ? 'pass' : mUnsup ? 'unsupported' : 'fail',
          diagnostic: bothOk
            ? `双图顺序读取与求和准确 (${n1} + ${n2} = ${sum})`
            : mSilentDrop
              ? `⚠️ HTTP 200 静默丢弃多图（回复：${mRes.text.trim().slice(0, 100)}）`
              : mRes.ok
                ? `多图解析不准确（期望 ${n1}+${n2}=${sum}，回复：${mRes.text.trim().slice(0, 100)}）`
                : mRes.error,
        }),
      );

      // PDF attachment via Responses input_file
      const pdfToken = `PDF-${randomOcrCode(4)}`;
      const pdfB64 = buildMinimalTestPdfBase64(pdfToken);
      const pdfRes = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'responses',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_output_tokens: budgets.basic.maxTokens,
          stream: false,
          store: false,
          input: [
            {
              role: 'user',
              content: [
                { type: 'input_file', filename: 'audit-doc.pdf', file_data: `data:application/pdf;base64,${pdfB64}` },
                { type: 'input_text', text: 'Read the attached PDF document and reply with ONLY the exact Document Verification Code (format PDF-XXXX). If no PDF is attached, reply NO_FILE.' },
              ],
            },
          ],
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
          id: 'responses.attachment_pdf',
          name: 'PDF 文档附件解析 (Responses input_file)',
          surface: 'openai_responses',
          category: 'vision',
          description: '发送含随机校验码的程序化 PDF (input_file)，检测真实解析、4xx 显式不支持或 HTTP 200 静默丢附件。',
          model: ctx.model,
          responses: [pdfRes],
          assertions: [
            { name: 'no_silent_pdf_drop', passed: !pdfSilentDrop, severity: 'assertion', expected: 'PDF parsed or explicitly rejected 4xx', actual: pdfSilentDrop ? `SILENT_DROP: ${pdfRes.text.trim().slice(0, 100)}` : `HTTP ${pdfRes.httpStatus}` },
            { name: 'pdf_code_extracted', passed: pdfOk, severity: 'assertion', expected: pdfToken, actual: pdfRes.ok ? pdfRes.text.trim().slice(0, 100) : (pdfRes.error ?? `HTTP ${pdfRes.httpStatus}`) },
          ],
          statusOverride: pdfOk ? 'pass' : pdfUnsup ? 'unsupported' : 'fail',
          diagnostic: pdfOk
            ? `准确提取 PDF 校验码 ${pdfToken}`
            : pdfSilentDrop
              ? `⚠️ HTTP 200 静默丢弃 input_file PDF！（期望 ${pdfToken}，回复：${pdfRes.text.trim().slice(0, 100)}）`
              : pdfUnsup
                ? `协议显式拒绝 PDF 附件 (HTTP ${pdfRes.httpStatus}: ${(pdfRes.error ?? '').slice(0, 90)})`
                : pdfRes.ok
                  ? `HTTP 200 但未读出 PDF 校验码 ${pdfToken}（回复：${pdfRes.text.trim().slice(0, 100)}）`
                  : pdfRes.error,
        }),
      );
    }
  }

  // 8. Prompt Cache (Seed + Hit retaining full input prefix)
  if (ctx.includeCacheProbes) {
    const doc = getLongCacheDocument();
    const cacheKey = `mc-resp-cache-${Date.now()}`;
    const seedInput = [{ role: 'user', content: `${doc}\n\nQuestion 1: What is the ETA of order TR-2048? Answer in 5 words.` }];
    const seedRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: { model: ctx.model, input: seedInput, prompt_cache_key: cacheKey, max_output_tokens: budgets.basic.maxTokens, stream: false, store: false },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const hitRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        input: [...seedInput, { role: 'user', content: 'Question 2: What is the status of order TR-2048? Answer in 5 words.' }],
        prompt_cache_key: cacheKey,
        max_output_tokens: budgets.basic.maxTokens,
        stream: false,
        store: false,
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const cached = hitRes.usage.cacheReadTokens;
    emit(
      buildProbeResult({
        id: 'responses.prompt_cache',
        name: 'Responses Prompt Cache (前缀保留复用)',
        surface: 'openai_responses',
        category: 'caching',
        description: '保留完整 input 前缀并设置 prompt_cache_key，观测 input_tokens_details.cached_tokens 命中。',
        model: ctx.model,
        responses: [seedRes, hitRes],
        assertions: [
          { name: 'seed_and_hit_200', passed: seedRes.ok && hitRes.ok, severity: 'assertion', expected: 'both 200', actual: `${seedRes.httpStatus}/${hitRes.httpStatus}` },
          { name: 'cached_tokens_positive', passed: cached > 0, severity: 'observation', expected: '> 0', actual: String(cached) },
        ],
        diagnostic: `seed_cached=${seedRes.usage.cacheReadTokens}, hit_cached=${cached}`,
      }),
    );
  }

  // 9. Boundary: max_output_tokens = -1
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'responses',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: { model: ctx.model, input: 'hi', max_output_tokens: -1, store: false },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    emit(
      buildProbeResult({
        id: 'responses.invalid_param_boundary',
        name: '边界参数校验 (max_output_tokens=-1 应返回 400)',
        surface: 'openai_responses',
        category: 'boundary',
        description: '发送非法负数 max_output_tokens=-1，验证接口返回标准 400/422 错误。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'rejects_negative_budget', passed: res.httpStatus === 400 || res.httpStatus === 422, severity: 'assertion', expected: '400/422', actual: String(res.httpStatus) },
        ],
      }),
    );
  }

  return { supported: true, probes };
}
