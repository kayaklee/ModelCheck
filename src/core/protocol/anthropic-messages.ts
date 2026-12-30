import { budgets } from '../evaluation-policy.js';
import type { AssertionResult, ForensicsSignalSummary, ProtocolProbeResult } from '../types.js';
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
  corruptBase64Signature,
  getLongCacheDocument,
  assessSample,
  parseJsonSafe,
  parseStrictJsonOnly,
  skipProbe,
  type ProtocolRunContext,
} from './helpers.js';

export async function runAnthropicMessagesSuite(
  ctx: ProtocolRunContext,
  onProbe?: (probe: ProtocolProbeResult) => void,
): Promise<{
  supported: boolean;
  probes: ProtocolProbeResult[];
  forensics: Partial<ForensicsSignalSummary>;
}> {
  const probes: ProtocolProbeResult[] = [];
  const forensics: Partial<ForensicsSignalSummary> = {};
  const emit = (p: ProtocolProbeResult) => {
    probes.push(p);
    onProbe?.(p);
  };
  const url = ctx.endpoints.anthropicMessages;
  const baseHeaders = {
    'x-api-key': ctx.apiKey,
    'anthropic-version': '2023-06-01',
    ...(ctx.extraHeaders ?? {}),
  };

  // 1. Basic non-stream message (gatekeeper)
  const basicRes = await executeInstrumentedRequest({
    method: 'POST',
    url,
    format: 'anthropic',
    headers: { ...baseHeaders, Accept: 'application/json' },
    body: {
      model: ctx.model,
      max_tokens: budgets.basic.maxTokens,
      stream: false,
      messages: [{ role: 'user', content: 'Reply with exactly the two letters: OK' }],
    },
    apiKeyToRedact: ctx.apiKey,
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });

  const basicAssertions: AssertionResult[] = [
    { name: 'http_200', passed: basicRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(basicRes.httpStatus) },
    { name: 'type_message_role_assistant', passed: basicRes.json?.type === 'message' && basicRes.json?.role === 'assistant', severity: 'assertion', expected: 'type=message, role=assistant', actual: `type=${basicRes.json?.type}, role=${basicRes.json?.role}` },
    { name: 'stop_reason_end_turn', passed: basicRes.finishReason === 'end_turn', severity: 'assertion', expected: 'end_turn', actual: basicRes.finishReason ?? 'missing' },
    { name: 'content_present', passed: basicRes.text.trim().length > 0, severity: 'assertion', expected: 'non-empty text', actual: basicRes.text.trim().slice(0, 60) || 'empty' },
    { name: 'usage_input_output', passed: basicRes.usage.reportedUsagePresent && basicRes.usage.inputTokens > 0 && basicRes.usage.outputTokens > 0, severity: 'assertion', expected: 'input & output > 0', actual: `in=${basicRes.usage.inputTokens}, out=${basicRes.usage.outputTokens}` },
  ];

  const basic = assessSample(basicRes, 'anthropic', false, budgets.basic.maxTokens);
  emit(
    buildProbeResult({
      sample: basic,
      id: 'anthropic.basic',
      name: '基础非流式 Messages API',
      surface: 'anthropic_messages',
      category: 'basic',
      description: '验证 /v1/messages 标准 Anthropic 响应信封 (type=message, role=assistant, stop_reason=end_turn, usage)。',
      model: ctx.model,
      responses: [basicRes],
      assertions: basicAssertions,
      diagnostic: basicRes.ok ? `model=${basicRes.provenance.reportedModel ?? '?'}, stop=${basicRes.finishReason}, in/out=${basicRes.usage.inputTokens}/${basicRes.usage.outputTokens}` : basicRes.error,
    }),
  );

  if (basic.status !== 'supported') {
    emit(skipProbe('anthropic.stream_sse', 'Anthropic SSE 事件流', 'anthropic_messages', 'streaming', '验证 Anthropic SSE 协议。', basic.status === 'unsupported' ? '端点不支持该协议' : '基础文本生成未确认'));
    return { supported: false, probes, forensics };
  }

  // 2. Auth Header Compatibility (Authorization: Bearer vs x-api-key)
  {
    const bearerRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: {
        Authorization: `Bearer ${ctx.apiKey}`,
        'anthropic-version': '2023-06-01',
        Accept: 'application/json',
        ...(ctx.extraHeaders ?? {}),
      },
      body: {
        model: ctx.model,
        max_tokens: 16,
        stream: false,
        messages: [{ role: 'user', content: 'Say OK.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 30_000),
      signal: ctx.signal,
    });
    emit(
      buildProbeResult({
        id: 'anthropic.auth_matrix',
        name: '鉴权头兼容 (x-api-key / Authorization Bearer)',
        surface: 'anthropic_messages',
        category: 'auth',
        description: '验证 /v1/messages 除标准 x-api-key 外，是否同时兼容网关/SDK 常见的 Authorization: Bearer 透传。',
        model: ctx.model,
        responses: [bearerRes],
        assertions: [
          { name: 'x_api_key_works', passed: basicRes.ok, severity: 'assertion', expected: '200', actual: String(basicRes.httpStatus) },
          { name: 'bearer_also_accepted', passed: bearerRes.httpStatus === 200, severity: 'observation', expected: '200 (optional Bearer compat)', actual: `HTTP ${bearerRes.httpStatus}` },
        ],
        diagnostic: `x-api-key=${basicRes.httpStatus}, Bearer=${bearerRes.httpStatus}`,
      }),
    );
  }

  // 3. Streaming SSE full lifecycle
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'text/event-stream' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: true,
        messages: [{ role: 'user', content: 'Write 3 concise sentences explaining how DNS caching works.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const ev = res.sseEventTypes;
    const hasStart = ev.includes('message_start');
    const hasBlockStart = ev.includes('content_block_start');
    const hasDelta = ev.includes('content_block_delta');
    const hasBlockStop = ev.includes('content_block_stop');
    const hasMsgDelta = ev.includes('message_delta');
    const hasStop = ev.includes('message_stop');
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'sse_content_type', passed: res.isStream, severity: 'assertion', expected: 'text/event-stream', actual: res.contentType },
      { name: 'visible_content_streamed', passed: res.text.trim().length > 0 && res.timing.contentChunkCount > 0, severity: 'assertion', expected: 'non-empty streamed text', actual: `${res.text.trim().length} chars, ${res.timing.contentChunkCount} chunks` },
      { name: 'full_sse_lifecycle', passed: hasStart && hasBlockStart && hasDelta && hasBlockStop && hasMsgDelta && hasStop, severity: 'assertion', expected: 'message_start..content_block_*..message_delta..message_stop', actual: `start=${hasStart}, blkStart=${hasBlockStart}, delta=${hasDelta}, blkStop=${hasBlockStop}, msgDelta=${hasMsgDelta}, stop=${hasStop}` },
      { name: 'stop_reason_present', passed: Boolean(res.finishReason), severity: 'assertion', expected: 'end_turn/max_tokens', actual: res.finishReason ?? 'missing' },
      { name: 'stream_usage_present', passed: res.usage.reportedUsagePresent && res.usage.inputTokens > 0 && res.usage.outputTokens > 0, severity: 'assertion', expected: 'input & output > 0 across start+delta', actual: `in=${res.usage.inputTokens}, out=${res.usage.outputTokens}` },
      { name: 'true_incremental_streaming', passed: !res.timing.proxyBufferingDetected, severity: 'observation', expected: 'incremental', actual: res.timing.proxyBufferingDetected ? (res.timing.proxyBufferingReason ?? 'buffered') : `${res.timing.contentChunkCount} chunks over ${res.timing.decodeWindowMs ?? 0}ms` },
    ];
    emit(
      buildProbeResult({
        id: 'anthropic.stream_sse',
        sample: assessSample(res, 'anthropic', true, budgets.basic.maxTokens),
        name: 'Anthropic SSE 全生命周期事件流',
        surface: 'anthropic_messages',
        category: 'streaming',
        description: '验证 message_start -> content_block_start/delta/stop -> message_delta -> message_stop 完整状态机与分块用量合并。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: res.ok ? `TTFT=${res.timing.ttftMs ?? '-'}ms, TPOT=${res.timing.tpotMs ?? '-'}ms/tok, ${res.timing.contentChunkCount} chunks` : res.error,
      }),
    );
  }

  // 4. String & Array-form system prompt + Multi-turn + stop_sequences
  {
    const resSysStr = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        system: 'You MUST start every reply with the exact prefix CLAUDE_SYS_STR:',
        messages: [{ role: 'user', content: 'Say hello.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const resMulti = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        system: [{ type: 'text', text: 'You MUST start every reply with the exact prefix CLAUDE_SYS_ARR:' }],
        messages: [
          { role: 'user', content: 'Remember shipment reference ECHO-519.' },
          { role: 'assistant', content: 'CLAUDE_SYS_ARR: Noted shipment reference ECHO-519.' },
          { role: 'user', content: 'What is the shipment reference?' },
        ],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const resStop = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        stop_sequences: ['STOP_MARKER'],
        messages: [{ role: 'user', content: 'Output literally: ONE TWO STOP_MARKER THREE FOUR' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const stopMatched =
      resStop.ok &&
      resStop.finishReason === 'stop_sequence' &&
      resStop.stopSequence === 'STOP_MARKER' &&
      !resStop.text.includes('THREE');
    const strOk = resSysStr.ok && resSysStr.text.includes('CLAUDE_SYS_STR');
    const arrOk = resMulti.ok && resMulti.text.includes('CLAUDE_SYS_ARR');
    emit(
      buildProbeResult({
        id: 'anthropic.system_multiturn_stop',
        name: 'System (字符串/数组) · 多轮上下文 · stop_sequences',
        surface: 'anthropic_messages',
        category: 'multiturn',
        description: '分别验证 string 与 block-array 两种 system 字段、多轮历史记忆，以及 stop_sequences 返回 stop_reason=stop_sequence。',
        model: ctx.model,
        responses: [resSysStr, resMulti, resStop],
        assertions: [
          { name: 'system_string_followed', passed: strOk, severity: 'assertion', expected: 'contains CLAUDE_SYS_STR', actual: resSysStr.text.slice(0, 80) },
          { name: 'system_array_followed', passed: arrOk, severity: 'assertion', expected: 'contains CLAUDE_SYS_ARR', actual: resMulti.text.slice(0, 80) },
          { name: 'multiturn_retained', passed: resMulti.ok && resMulti.text.includes('ECHO-519'), severity: 'assertion', expected: 'contains ECHO-519', actual: resMulti.text.slice(0, 80) },
          { name: 'stop_sequence_exact', passed: stopMatched, severity: 'observation', expected: 'stop_reason=stop_sequence, stop_sequence=STOP_MARKER', actual: `reason=${resStop.finishReason}, seq=${resStop.stopSequence}, text=${resStop.text.slice(0, 40)}` },
        ],
        diagnostic: `sys_str=${strOk ? 'ok' : 'dropped'}, sys_arr=${arrOk ? 'ok' : 'dropped'}, multiturn=${resMulti.text.includes('ECHO-519') ? 'ok' : 'miss'}, stop=${stopMatched ? 'ok' : 'miss'}`,
      }),
    );
  }

  // 5. Tool Use Auto + Multi-turn tool_result loop
  {
    const tools = [
      {
        name: 'lookup_order',
        description: 'Look up shipping status of an order ID.',
        input_schema: {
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
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        tools,
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: 'Please call lookup_order for order_id TR-2048.' }],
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
      { name: 'turn1_stop_reason_tool_use', passed: turn1.finishReason === 'tool_use', severity: 'assertion', expected: 'tool_use', actual: turn1.finishReason ?? 'missing' },
      { name: 'turn1_tool_use_block', passed: t1Ok, severity: 'assertion', expected: 'lookup_order(TR-2048)', actual: tc ? `${tc.name}(${tc.argumentsJson})` : 'none' },
    ];

    if (t1Ok && tc && Array.isArray(turn1.json?.content)) {
      const turn2 = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'anthropic',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          tools,
          messages: [
            { role: 'user', content: 'Please call lookup_order for order_id TR-2048.' },
            { role: 'assistant', content: turn1.json.content },
            {
              role: 'user',
              content: [
                {
                  type: 'tool_result',
                  tool_use_id: tc.id,
                  content: JSON.stringify({ order_id: 'TR-2048', status: 'shipped', carrier: 'MeridianAir', eta: 'Friday' }),
                },
              ],
            },
          ],
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
      responses.push(turn2);
      const grounded = turn2.ok && /shipped/i.test(turn2.text) && /MeridianAir/i.test(turn2.text) && /Friday/i.test(turn2.text);
      assertions.push(
        { name: 'turn2_http_200', passed: turn2.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(turn2.httpStatus) },
        { name: 'turn2_end_turn', passed: turn2.finishReason === 'end_turn', severity: 'assertion', expected: 'end_turn', actual: turn2.finishReason ?? 'missing' },
        { name: 'turn2_grounded_answer', passed: grounded, severity: 'assertion', expected: 'shipped + MeridianAir + Friday', actual: turn2.text.slice(0, 120) },
      );
    }

    emit(
      buildProbeResult({
        id: 'anthropic.tool_loop',
        name: '工具调用与 tool_result 多轮闭环',
        surface: 'anthropic_messages',
        category: 'tool_calling',
        description: '验证 tool_use 块、stop_reason=tool_use 及原样回放 assistant content + tool_result 完成两轮闭环。',
        model: ctx.model,
        responses,
        assertions,
      }),
    );
  }

  // 6. Streaming Tool Use (input_json_delta)
  if (ctx.preset !== 'quick') {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'text/event-stream' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: true,
        tools: [
          {
            name: 'get_weather',
            description: 'Get weather for a city.',
            input_schema: {
              type: 'object',
              properties: { city: { type: 'string' } },
              required: ['city'],
              additionalProperties: false,
            },
          },
        ],
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: 'Call get_weather for Paris now.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const tc = res.toolCalls[0];
    const args = tc ? parseJsonSafe(tc.argumentsJson) : null;
    emit(
      buildProbeResult({
        id: 'anthropic.tool_use_stream',
        name: '流式工具调用 (input_json_delta 拼装)',
        surface: 'anthropic_messages',
        category: 'tool_calling',
        description: '验证流式 SSE 中 content_block_start(tool_use) + input_json_delta 增量拼接合法参数 JSON。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'sse_stream', passed: res.isStream, severity: 'assertion', expected: 'text/event-stream', actual: res.contentType },
          { name: 'tool_use_stream_assembled', passed: Boolean(tc && tc.name === 'get_weather' && args && /paris/i.test(String(args.city ?? ''))), severity: 'assertion', expected: 'get_weather({"city":"Paris"})', actual: tc ? `${tc.name}(${tc.argumentsJson})` : 'none' },
        ],
      }),
    );
  }

  // 7. Structured Output (output_config.format json_schema)
  if (ctx.preset !== 'quick') {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        output_config: {
          format: {
            type: 'json_schema',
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
        messages: [{ role: 'user', content: 'Order TR-2048 is shipped. Output order_id and status.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const strictParsed = parseStrictJsonOnly(res.text);
    const exact = strictParsed !== null && strictParsed.order_id === 'TR-2048' && strictParsed.status === 'shipped' && Object.keys(strictParsed).length === 2;
    emit(
      buildProbeResult({
        id: 'anthropic.structured_output',
        name: '结构化输出 (output_config.format json_schema)',
        surface: 'anthropic_messages',
        category: 'structured_output',
        description: '验证 Anthropic 原生 output_config.format 严格 JSON Schema 输出（纯 JSON，无多余正文或围栏）。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'strict_raw_json_only', passed: strictParsed !== null, severity: 'assertion', expected: 'pure JSON', actual: strictParsed ? 'pure JSON' : res.text.trim().slice(0, 120) },
          { name: 'schema_exact', passed: exact, severity: 'assertion', expected: '{"order_id":"TR-2048","status":"shipped"}', actual: res.text.trim().slice(0, 120) },
        ],
        statusOverride: res.httpStatus === 200 && exact ? 'pass' : res.httpStatus === 400 && /output_config|format|unknown/i.test(res.error ?? '') ? 'unsupported' : 'fail',
      }),
    );
  }

  // 8. Citations (document block with citations: { enabled: true })
  if (ctx.preset !== 'quick') {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'document',
                source: {
                  type: 'text',
                  media_type: 'text/plain',
                  data: 'Standard parcels depart within one business day of packing completion. Express air parcels depart on the same business day.',
                },
                title: 'Shipping policy',
                citations: { enabled: true },
              },
              {
                type: 'text',
                text: 'According to the shipping policy document, how quickly do standard parcels depart?',
              },
            ],
          },
        ],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const contentBlocks = Array.isArray(res.json?.content) ? (res.json.content as Record<string, unknown>[]) : [];
    const citations = contentBlocks.flatMap((b) => (Array.isArray(b.citations) ? (b.citations as Record<string, unknown>[]) : []));
    const hasCharCitation = citations.some((c) => c.type === 'char_location' && typeof c.cited_text === 'string' && c.cited_text.length > 0);
    emit(
      buildProbeResult({
        id: 'anthropic.citations',
        name: '文档引用能力 (Citations char_location)',
        surface: 'anthropic_messages',
        category: 'citations',
        description: '验证 Anthropic 原生 document + citations.enabled 返回 char_location 与 cited_text 精确引用。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
          { name: 'fact_correct', passed: /(one|1|a)\s+business\s+day/i.test(res.text), severity: 'assertion', expected: 'one business day', actual: res.text.slice(0, 100) },
          { name: 'char_location_citation', passed: hasCharCitation, severity: 'observation', expected: 'citations[].type=char_location', actual: hasCharCitation ? `${citations.length} citation(s)` : 'none' },
        ],
        statusOverride: res.httpStatus === 200 && hasCharCitation ? 'pass' : res.httpStatus === 200 ? 'warn' : res.httpStatus === 400 ? 'unsupported' : 'fail',
      }),
    );
  }

  // 9. Thinking Modes (Adaptive vs Extended) + 10. Cryptographic Signature Integrity Forensics + 11. Thinking Drop Replay
  if (ctx.includeForensicProbes) {
    // Try Adaptive first, then Extended fallback (also records which modes are supported!)
    const adaptiveBody = {
      model: ctx.model,
      max_tokens: budgets.basic.maxTokens,
      stream: false,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      messages: [
        {
          role: 'user',
          content:
            'A warehouse has 3 crates weighing 14kg, 19kg, and 27kg. You must load them onto two carts with max capacity 35kg each. State the assignment in 2 short sentences.',
        },
      ],
    };
    const extendedBody = {
      model: ctx.model,
      max_tokens: budgets.basic.maxTokens,
      stream: false,
      thinking: { type: 'enabled', budget_tokens: 1024 },
      messages: adaptiveBody.messages,
    };

    const adaptiveRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: adaptiveBody,
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.max(ctx.timeoutMs, 120_000),
      signal: ctx.signal,
    });
    const extendedRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: extendedBody,
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.max(ctx.timeoutMs, 120_000),
      signal: ctx.signal,
    });

    const extractThinkingBlock = (res: typeof adaptiveRes) => {
      const blocks = Array.isArray(res.json?.content) ? (res.json.content as Record<string, unknown>[]) : [];
      return blocks.find((b) => (b.type === 'thinking' || b.type === 'redacted_thinking') && typeof b.signature === 'string' && (b.signature as string).length > 10);
    };

    const adaptiveBlock = extractThinkingBlock(adaptiveRes);
    const extendedBlock = extractThinkingBlock(extendedRes);
    const mintRes = adaptiveBlock ? adaptiveRes : extendedBlock ? extendedRes : adaptiveRes.ok ? adaptiveRes : extendedRes;
    const mintMode: 'adaptive' | 'extended' = adaptiveBlock ? 'adaptive' : 'extended';
    const mintThinkingCfg =
      mintMode === 'adaptive'
        ? { thinking: { type: 'adaptive' }, output_config: { effort: 'high' } }
        : { thinking: { type: 'enabled', budget_tokens: 1024 } };

    emit(
      buildProbeResult({
        id: 'anthropic.thinking_modes',
        name: 'Thinking 模式兼容 (Adaptive vs Extended Budget)',
        surface: 'anthropic_messages',
        category: 'reasoning',
        description: '探测新版 adaptive + effort 与旧版 enabled + budget_tokens 两种思考协议支持度及签名块返回情况。',
        model: ctx.model,
        responses: [adaptiveRes, extendedRes],
        assertions: [
          { name: 'at_least_one_thinking_mode_works', passed: adaptiveRes.ok || extendedRes.ok, severity: 'assertion', expected: 'adaptive or extended HTTP 200', actual: `adaptive=${adaptiveRes.httpStatus}, extended=${extendedRes.httpStatus}` },
          { name: 'signed_thinking_block_returned', passed: Boolean(adaptiveBlock || extendedBlock), severity: 'observation', expected: 'thinking block with cryptographic signature', actual: adaptiveBlock ? `adaptive sig(${String(adaptiveBlock.signature).length} chars)` : extendedBlock ? `extended sig(${String(extendedBlock.signature).length} chars)` : 'none' },
        ],
        diagnostic: `adaptive=${adaptiveRes.httpStatus}(sig=${Boolean(adaptiveBlock)}), extended=${extendedRes.httpStatus}(sig=${Boolean(extendedBlock)})`,
      }),
    );

    // 10. Thinking Signature Tamper Integrity Probe (3-turn cryptographic provenance check!)
    const mintContent = Array.isArray(mintRes.json?.content) ? (mintRes.json.content as Record<string, unknown>[]) : [];
    const signedBlock = mintContent.find((b) => (b.type === 'thinking' || b.type === 'redacted_thinking') && typeof b.signature === 'string' && (b.signature as string).length > 10);

    if (mintRes.ok && signedBlock) {
      // Turn 2: Intact control replay (MUST return 200!)
      const intactRes = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'anthropic',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          ...mintThinkingCfg,
          messages: [
            ...adaptiveBody.messages,
            { role: 'assistant', content: mintContent },
            { role: 'user', content: 'Return exactly SIGCHECK_OK.' },
          ],
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });

      // Turn 3: Corrupt 1-2 base64 bytes inside signature and replay (Genuine Anthropic MUST reject with HTTP 400!)
      const tamperedContent = mintContent.map((block) => {
        if ((block.type === 'thinking' || block.type === 'redacted_thinking') && typeof block.signature === 'string') {
          return { ...block, signature: corruptBase64Signature(block.signature) };
        }
        return block;
      });
      const tamperRes = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'anthropic',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          ...mintThinkingCfg,
          messages: [
            ...adaptiveBody.messages,
            { role: 'assistant', content: tamperedContent },
            { role: 'user', content: 'Return exactly SIGCHECK_OK.' },
          ],
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });

      const sigErrPattern = /(invalid\s+[`'"]?signature|signature.*(invalid|malformed|mismatch|verif|valid)|cannot\s+be\s+modified|thinking.*invalid)/i;
      const unrelatedErrPattern = /(api[ _-]?(key|token)|unauthori|rate[ _-]?limit|quota|balance|overloaded)/i;
      const properlyRejected =
        tamperRes.httpStatus === 400 &&
        sigErrPattern.test(tamperRes.error ?? tamperRes.rawText) &&
        !unrelatedErrPattern.test(tamperRes.error ?? tamperRes.rawText);

      const assertions: AssertionResult[] = [
        { name: 'mint_has_signed_thinking', passed: true, severity: 'precondition', expected: 'signature chars > 10', actual: `${String(signedBlock.signature).length} chars` },
        { name: 'intact_replay_200', passed: intactRes.httpStatus === 200, severity: 'precondition', expected: '200', actual: String(intactRes.httpStatus) },
        {
          name: 'tampered_signature_rejected_400',
          passed: properlyRejected,
          severity: 'assertion',
          expected: 'HTTP 400 citing invalid signature',
          actual: `HTTP ${tamperRes.httpStatus}${tamperRes.error ? ` (${tamperRes.error.slice(0, 120)})` : ' (ACCEPTED TAMPERED SIGNATURE!)'}`,
        },
      ];
      const probeResult = buildProbeResult({
        id: 'anthropic.thinking_signature_integrity',
        name: 'Thinking 签名完整性取证 (防剥离/防套壳)',
        surface: 'anthropic_messages',
        category: 'forensics',
        description: '原样回放带签名的 thinking 块对照 (200) 后，篡改 signature 字节再次回放；正版官方通道必须以 400 拒绝，若返回 200 则极可能剥离了 thinking 或非官方直连。',
        model: ctx.model,
        responses: [mintRes, intactRes, tamperRes],
        assertions,
        diagnostic: properlyRejected
          ? '正版签名校验生效：原样回放 200，篡改签名被 400 拒绝。'
          : tamperRes.httpStatus === 200
            ? '高危异常：篡改 thinking signature 后上游仍返回 HTTP 200！疑似上游代理静默剥离思考块或路由至非官方/蒸馏模型。'
            : `篡改返回 HTTP ${tamperRes.httpStatus} (${tamperRes.error?.slice(0, 120) ?? ''})`,
      });
      emit(probeResult);
      forensics.signatureIntegrityStatus = probeResult.status;
      forensics.signatureIntegrityDetail = probeResult.diagnostic;

      // 11. Thinking Drop Replay Accounting Check (does sealed replay count more input tokens than stripped baseline?)
      const answerOnlyContent = mintContent.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking');
      if (intactRes.ok && answerOnlyContent.length > 0 && intactRes.usage.reportedUsagePresent) {
        const baselineRes = await executeInstrumentedRequest({
          method: 'POST',
          url,
          format: 'anthropic',
          headers: { ...baseHeaders, Accept: 'application/json' },
          body: {
            model: ctx.model,
            max_tokens: budgets.basic.maxTokens,
            stream: false,
            ...mintThinkingCfg,
            messages: [
              ...adaptiveBody.messages,
              { role: 'assistant', content: answerOnlyContent },
              { role: 'user', content: 'Return exactly SIGCHECK_OK.' },
            ],
          },
          apiKeyToRedact: ctx.apiKey,
          timeoutMs: ctx.timeoutMs,
          signal: ctx.signal,
        });
        const sealedIn = intactRes.usage.inputTokens;
        const baseIn = baselineRes.usage.inputTokens;
        const delta = sealedIn - baseIn;
        // Note: Anthropic officially strips previous-turn thinking from input billing on plain user turns (except tool-use loops),
        // so delta === 0 can be normal on non-tool turns, whereas delta > 0 confirms active replay inclusion. Report transparently as observation!
        const dropProbe = buildProbeResult({
          id: 'anthropic.thinking_replay_accounting',
          name: 'Thinking 回放输入 Token 计量观测',
          surface: 'anthropic_messages',
          category: 'forensics',
          description: '对比携带完整 thinking 块回放与剥离 thinking 块回放的 input_tokens 差值，记录上游思维链回放计量口径。',
          model: ctx.model,
          responses: [baselineRes, intactRes],
          assertions: [
            { name: 'both_turns_200', passed: baselineRes.ok && intactRes.ok, severity: 'assertion', expected: 'both 200', actual: `${baselineRes.httpStatus}/${intactRes.httpStatus}` },
            { name: 'input_token_delta_observed', passed: baselineRes.usage.reportedUsagePresent && intactRes.usage.reportedUsagePresent, severity: 'observation', expected: 'usage delta recorded', actual: `sealed=${sealedIn}, baseline=${baseIn}, delta=${delta}` },
          ],
          diagnostic: `sealed_input=${sealedIn}, stripped_baseline=${baseIn}, delta=${delta >= 0 ? `+${delta}` : delta} tokens`,
        });
        emit(dropProbe);
        forensics.thinkingDropStatus = dropProbe.status;
        forensics.thinkingDropDetail = dropProbe.diagnostic;
      }
    } else {
      emit(
        buildProbeResult({
          id: 'anthropic.thinking_signature_integrity',
          name: 'Thinking 签名完整性取证 (防剥离/防套壳)',
          surface: 'anthropic_messages',
          category: 'forensics',
          description: '需要前置轮次返回带 signature 的 thinking 块才能执行篡改检验。',
          model: ctx.model,
          responses: [mintRes],
          assertions: [
            { name: 'mint_has_signed_thinking', passed: false, severity: 'precondition', expected: 'thinking block with signature', actual: 'not returned by model' },
          ],
          diagnostic: '模型未返回带 signature 的 thinking 块（可能为非思考模型或未开启签名），证据不足跳过篡改测试。',
        }),
      );
    }
  }

  // 12. Prompt Cache (cache_control: { type: "ephemeral" } Seed -> Hit)
  if (ctx.includeCacheProbes) {
    const doc = getLongCacheDocument();
    const systemBlocks = [
      {
        type: 'text',
        text: doc,
        cache_control: { type: 'ephemeral' },
      },
    ];
    const seedRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        system: systemBlocks,
        messages: [{ role: 'user', content: 'According to the manual, what is the ETA of order TR-2048? Answer in 1 short sentence.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const hitRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        system: systemBlocks,
        messages: [{ role: 'user', content: 'According to the manual, what is the status of order TR-2048? Answer in 1 short sentence.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const cacheWrite = seedRes.usage.cacheWriteTokens;
    const cacheRead = hitRes.usage.cacheReadTokens;
    const hitPct = hitRes.usage.inputTokens > 0 ? Math.round((cacheRead / hitRes.usage.inputTokens) * 1000) / 10 : 0;
    emit(
      buildProbeResult({
        id: 'anthropic.prompt_cache',
        name: 'Anthropic Prompt Cache (cache_control ephemeral)',
        surface: 'anthropic_messages',
        category: 'caching',
        description: '验证 cache_control=ephemeral 在 ~2400 Token 共享前缀下的缓存写入 (cache_creation_input_tokens) 与缓存命中 (cache_read_input_tokens)。',
        model: ctx.model,
        responses: [seedRes, hitRes],
        assertions: [
          { name: 'seed_and_hit_200', passed: seedRes.ok && hitRes.ok, severity: 'assertion', expected: 'both 200', actual: `${seedRes.httpStatus}/${hitRes.httpStatus}` },
          { name: 'seed_cache_activity', passed: cacheWrite > 0 || seedRes.usage.cacheReadTokens > 0, severity: 'observation', expected: 'cache_creation or cache_read > 0', actual: `write=${cacheWrite}, read=${seedRes.usage.cacheReadTokens}` },
          { name: 'hit_cache_read_positive', passed: cacheRead > 0, severity: 'assertion', expected: 'cache_read_input_tokens > 0', actual: `read=${cacheRead} (${hitPct}% of ${hitRes.usage.inputTokens})` },
        ],
        diagnostic: `seed(write=${cacheWrite}, read=${seedRes.usage.cacheReadTokens}) -> hit(read=${cacheRead}, ${hitPct}%)`,
      }),
    );
  }

  // 13. Vision OCR + Multi-Image + PDF Document Attachment (Anthropic Messages)
  if (ctx.includeVisionProbes) {
    const code = randomOcrCode(4);
    const png = buildOcrBadgePngBase64(code);
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } },
              { type: 'text', text: 'Read the exact 4-character uppercase verification code shown in the attached image. Reply with ONLY those 4 characters and nothing else. If no image is attached, reply NO_IMAGE.' },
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
        id: 'anthropic.vision_base64',
        name: '多模态视觉 OCR 防丢图 (Anthropic image base64)',
        surface: 'anthropic_messages',
        category: 'vision',
        description: '发送含随机 4 位验证码的程序化 PNG，验证 Anthropic image 块是否真实到达模型并准确识别（检测 HTTP 200 静默丢图）。',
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
            ? `⚠️ HTTP 200 静默丢图！上游剥离了 Anthropic image 块（期望 ${code}，回复：${res.text.trim().slice(0, 100)}）`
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
        format: 'anthropic',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png1 } },
                { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png2 } },
                { type: 'text', text: 'Two images are attached. Read the 2-digit number in Image 1 and Image 2, then reply with ONLY JSON: {"first": <int>, "second": <int>, "sum": <int>}. If either image is missing, say NO_IMAGE.' },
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
          id: 'anthropic.vision_multi_image',
          name: '多图同传与顺序比对 (2x Anthropic image)',
          surface: 'anthropic_messages',
          category: 'vision',
          description: '验证 Anthropic Messages 单轮双图传输顺序与完整性。',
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

      // PDF attachment via Anthropic native document (application/pdf)
      const pdfToken = `PDF-${randomOcrCode(4)}`;
      const pdfB64 = buildMinimalTestPdfBase64(pdfToken);
      const pdfRes = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'anthropic',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfB64 } },
                { type: 'text', text: 'Read the attached PDF document and reply with ONLY the exact Document Verification Code (format PDF-XXXX). If no PDF is attached, reply NO_FILE.' },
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
          id: 'anthropic.attachment_pdf',
          name: 'PDF 文档附件解析 (Anthropic document/pdf)',
          surface: 'anthropic_messages',
          category: 'vision',
          description: '发送含随机校验码的程序化 PDF (document base64)，验证真实解析、4xx 拒绝或 HTTP 200 静默丢附件。',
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
              ? `⚠️ HTTP 200 静默丢弃 Anthropic PDF 块！（期望 ${pdfToken}，回复：${pdfRes.text.trim().slice(0, 100)}）`
              : pdfUnsup
                ? `协议显式拒绝 PDF 附件 (HTTP ${pdfRes.httpStatus}: ${(pdfRes.error ?? '').slice(0, 90)})`
                : pdfRes.ok
                  ? `HTTP 200 但未读出 PDF 校验码 ${pdfToken}（回复：${pdfRes.text.trim().slice(0, 100)}）`
                  : pdfRes.error,
        }),
      );
    }
  }

  // 14. Boundary: max_tokens = -1
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'anthropic',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: -1,
        messages: [{ role: 'user', content: 'hi' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    const anthropicErrEnvelope = res.json?.type === 'error' && typeof res.json?.error === 'object';
    emit(
      buildProbeResult({
        id: 'anthropic.invalid_param_boundary',
        name: '边界参数校验 (max_tokens=-1 应返回 Anthropic 错误信封)',
        surface: 'anthropic_messages',
        category: 'boundary',
        description: '发送 max_tokens=-1，验证返回 HTTP 400 及规范 Anthropic { type: "error", error: { type, message } } 结构。',
        model: ctx.model,
        responses: [res],
        assertions: [
          { name: 'rejects_400_422', passed: res.httpStatus === 400 || res.httpStatus === 422, severity: 'assertion', expected: '400/422', actual: String(res.httpStatus) },
          { name: 'anthropic_error_shape', passed: anthropicErrEnvelope, severity: 'observation', expected: '{type:"error", error:{...}}', actual: res.json ? JSON.stringify(Object.keys(res.json)) : 'non-json' },
        ],
      }),
    );
  }

  return { supported: true, probes, forensics };
}
