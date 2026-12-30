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

export async function runOpenAIChatSuite(
  ctx: ProtocolRunContext,
  onProbe?: (probe: ProtocolProbeResult) => void,
): Promise<{ supported: boolean; probes: ProtocolProbeResult[] }> {
  const probes: ProtocolProbeResult[] = [];
  const emit = (p: ProtocolProbeResult) => {
    probes.push(p);
    onProbe?.(p);
  };
  const url = ctx.endpoints.chatCompletions;
  const baseHeaders = {
    Authorization: `Bearer ${ctx.apiKey}`,
    ...(ctx.extraHeaders ?? {}),
  };

  // 1. Basic non-stream completion (gatekeeper probe)
  const basicRes = await executeInstrumentedRequest({
    method: 'POST',
    url,
    format: 'openai',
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
    { name: 'content_present', passed: basicRes.text.trim().length > 0, severity: 'assertion', expected: 'non-empty text', actual: basicRes.text.trim().slice(0, 60) || 'empty' },
    { name: 'object_chat_completion', passed: basicRes.json?.object === 'chat.completion', severity: 'observation', expected: 'chat.completion', actual: String(basicRes.json?.object ?? 'missing') },
    { name: 'finish_reason_stop', passed: basicRes.finishReason === 'stop', severity: 'assertion', expected: 'stop', actual: basicRes.finishReason ?? 'missing' },
    { name: 'usage_reported', passed: basicRes.usage.reportedUsagePresent && basicRes.usage.inputTokens > 0 && basicRes.usage.outputTokens > 0, severity: 'assertion', expected: 'prompt & completion > 0', actual: `in=${basicRes.usage.inputTokens}, out=${basicRes.usage.outputTokens}` },
    { name: 'usage_arithmetic_valid', passed: basicRes.usage.totalArithmeticMatches !== false, severity: 'observation', expected: 'prompt + completion == total', actual: String(basicRes.usage.totalArithmeticMatches ?? 'n/a') },
    { name: 'model_field_present', passed: Boolean(basicRes.provenance.reportedModel), severity: 'observation', expected: 'model string', actual: basicRes.provenance.reportedModel ?? 'missing' },
  ];

  const basic = assessSample(basicRes, 'openai', false, budgets.basic.maxTokens);
  emit(
    buildProbeResult({
      sample: basic,
      id: 'chat.basic',
      name: '基础非流式补全 (Chat Completions)',
      surface: 'openai_chat',
      category: 'basic',
      description: '验证 /v1/chat/completions 非流式 JSON 结构、finish_reason、model 回显与 usage 统计一致性。',
      model: ctx.model,
      responses: [basicRes],
      assertions: basicAssertions,
      diagnostic: basicRes.ok ? `model=${basicRes.provenance.reportedModel ?? '?'}, finish=${basicRes.finishReason}, tokens=${basicRes.usage.inputTokens}/${basicRes.usage.outputTokens}` : basicRes.error,
    }),
  );

  if (basic.status !== 'supported') {
    emit(skipProbe('chat.stream_sse', '流式 SSE + include_usage', 'openai_chat', 'streaming', '验证流式 SSE 协议。', basic.status === 'unsupported' ? '端点不支持该协议' : '基础文本生成未确认'));
    return { supported: false, probes };
  }

  // 2. Streaming SSE + stream_options.include_usage + proxy buffering detection
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'text/event-stream' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: 'user', content: 'Write a concise 4-sentence paragraph explaining how TCP congestion control works.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'content_type_sse', passed: res.isStream, severity: 'assertion', expected: 'text/event-stream', actual: res.contentType || 'missing' },
      { name: 'visible_content_streamed', passed: res.text.trim().length > 0 && res.timing.contentChunkCount > 0, severity: 'assertion', expected: 'non-empty streamed content', actual: `${res.text.trim().length} chars across ${res.timing.contentChunkCount} chunks` },
      { name: 'stream_completed', passed: res.streamCompleted, severity: 'assertion', expected: 'clean completion', actual: `completed=${res.streamCompleted}, [DONE]=${res.hasDoneSentinel}` },
      { name: 'done_sentinel_present', passed: res.hasDoneSentinel, severity: 'observation', expected: 'data: [DONE]', actual: String(res.hasDoneSentinel) },
      { name: 'stream_include_usage_honored', passed: res.usage.reportedUsagePresent && res.usage.outputTokens > 0, severity: 'assertion', expected: 'usage chunk in SSE', actual: res.usage.reportedUsagePresent ? `in=${res.usage.inputTokens}, out=${res.usage.outputTokens}` : 'missing' },
      { name: 'true_incremental_streaming', passed: !res.timing.proxyBufferingDetected, severity: 'observation', expected: 'incremental chunks', actual: res.timing.proxyBufferingDetected ? (res.timing.proxyBufferingReason ?? 'buffered') : `${res.timing.contentChunkCount} chunks over ${res.timing.decodeWindowMs ?? 0}ms` },
    ];
    emit(
      buildProbeResult({
        id: 'chat.stream_sse',
        sample: assessSample(res, 'openai', true, budgets.basic.maxTokens),
        name: '流式 SSE + stream_options.include_usage',
        surface: 'openai_chat',
        category: 'streaming',
        description: '验证 SSE 分帧、[DONE] 结束符、stream_options.include_usage 流末用量上报及是否真流式（防缓冲假流式）。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: res.ok
          ? `TTFT=${res.timing.ttftMs ?? '-'}ms, TPOT=${res.timing.tpotMs ?? '-'}ms/tok, ${res.timing.contentChunkCount} chunks${res.timing.proxyBufferingDetected ? ' [疑似缓冲]' : ''}`
          : res.error,
      }),
    );
  }

  // 3. System & Developer role support + Multi-turn history
  {
    const resSys = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        messages: [
          { role: 'system', content: 'Always prefix every reply with the exact token [SYS_OK].' },
          { role: 'user', content: 'Remember ticket code KILO-942.' },
          { role: 'assistant', content: '[SYS_OK] Noted ticket code KILO-942.' },
          { role: 'user', content: 'What was the ticket code?' },
        ],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const resDev = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        messages: [
          { role: 'developer', content: 'Reply with the single word DEV_ROLE_OK.' },
          { role: 'user', content: 'Go.' },
        ],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const assertions: AssertionResult[] = [
      { name: 'system_multiturn_http_200', passed: resSys.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(resSys.httpStatus) },
      { name: 'system_instruction_followed', passed: resSys.text.includes('SYS_OK'), severity: 'assertion', expected: 'contains SYS_OK', actual: resSys.text.slice(0, 80) },
      { name: 'multiturn_fact_retained', passed: resSys.text.includes('KILO-942'), severity: 'assertion', expected: 'contains KILO-942', actual: resSys.text.slice(0, 80) },
      { name: 'developer_role_accepted', passed: resDev.httpStatus === 200, severity: 'observation', expected: '200 (OpenAI developer role)', actual: `HTTP ${resDev.httpStatus}` },
    ];
    emit(
      buildProbeResult({
        id: 'chat.system_multiturn',
        name: 'System / Developer 角色与多轮上下文记忆',
        surface: 'openai_chat',
        category: 'multiturn',
        description: '验证 system 指令遵循、多轮历史上下文保留，以及 OpenAI 新版 developer 角色兼容性。',
        model: ctx.model,
        responses: [resSys, resDev],
        assertions,
        diagnostic: `system+multiturn=${resSys.httpStatus}, developer role=${resDev.httpStatus}`,
      }),
    );
  }

  // 4. max_completion_tokens + stop sequences + sampling parameters (separated so deprecated temperature doesn't mask max_completion_tokens!)
  {
    const resCap = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_completion_tokens: 16,
        stream: false,
        messages: [{ role: 'user', content: 'Count from 1 to 100 separated by spaces.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const resStop = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stop: ['STOP_HERE'],
        stream: false,
        messages: [{ role: 'user', content: 'Output literally: ALPHA BETA STOP_HERE GAMMA DELTA' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const resTemp = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        temperature: 0,
        stream: false,
        messages: [{ role: 'user', content: 'Reply OK.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const stoppedCleanly = resStop.ok && resStop.text.includes('ALPHA') && !resStop.text.includes('GAMMA');
    const tempDeprecated = resTemp.httpStatus === 400 && /temperature|deprecated|unsupported/i.test(resTemp.error ?? '');
    const assertions: AssertionResult[] = [
      { name: 'max_completion_tokens_accepted', passed: resCap.httpStatus === 200, severity: 'assertion', expected: '200', actual: `HTTP ${resCap.httpStatus}` },
      { name: 'truncation_finish_reason_length', passed: resCap.finishReason === 'length' || resCap.usage.outputTokens <= 24, severity: 'observation', expected: 'finish_reason=length or <=24 tok', actual: `finish=${resCap.finishReason}, out=${resCap.usage.outputTokens}` },
      { name: 'stop_sequence_honored', passed: stoppedCleanly, severity: 'observation', expected: 'stops before GAMMA', actual: resStop.text.trim().slice(0, 80) },
      { name: 'temperature_param_behavior', passed: resTemp.httpStatus === 200 || tempDeprecated, severity: 'observation', expected: '200 or explicit deprecation 400', actual: tempDeprecated ? `HTTP 400 (model deprecates temperature)` : `HTTP ${resTemp.httpStatus}` },
    ];
    emit(
      buildProbeResult({
        id: 'chat.parameters',
        name: '参数细节 (max_completion_tokens / stop / temperature)',
        surface: 'openai_chat',
        category: 'parameters',
        description: '分别验证 max_completion_tokens 截断、stop 序列截断，以及 temperature=0 参数支持或显式弃用语义。',
        model: ctx.model,
        responses: [resCap, resStop, resTemp],
        assertions,
        diagnostic: `max_completion_tokens=${resCap.httpStatus} (finish=${resCap.finishReason}), stop=${stoppedCleanly ? 'ok' : 'miss'}, temp=${tempDeprecated ? 'deprecated(400)' : resTemp.httpStatus}`,
      }),
    );
  }

  // 5. Structured Output: json_schema (strict: true) — MUST return raw pure JSON with zero commentary or fences!
  {
    const schemaRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        response_format: {
          type: 'json_schema',
          json_schema: {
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
        messages: [
          {
            role: 'user',
            content: 'Order TR-2048 has already shipped. Extract order_id and status according to the schema.',
          },
        ],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const strictParsed = parseStrictJsonOnly(schemaRes.text);
    const exactMatch =
      strictParsed !== null &&
      strictParsed.order_id === 'TR-2048' &&
      strictParsed.status === 'shipped' &&
      Object.keys(strictParsed).length === 2;
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: schemaRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(schemaRes.httpStatus) },
      { name: 'strict_raw_json_only', passed: strictParsed !== null, severity: 'assertion', expected: 'pure JSON without fences or commentary', actual: strictParsed ? 'pure JSON' : `non-strict text: ${schemaRes.text.trim().slice(0, 120)}` },
      { name: 'strict_schema_exact', passed: exactMatch, severity: 'assertion', expected: '{"order_id":"TR-2048","status":"shipped"}', actual: schemaRes.text.trim().slice(0, 140) },
    ];
    emit(
      buildProbeResult({
        id: 'chat.structured_json_schema',
        name: '结构化输出 (response_format: json_schema strict)',
        surface: 'openai_chat',
        category: 'structured_output',
        description: '验证严格 JSON Schema 结构化输出：必须直接返回无 Markdown 围栏、无多余解释的纯 JSON（可识破网关丢弃 response_format）。',
        model: ctx.model,
        responses: [schemaRes],
        assertions,
        diagnostic: exactMatch
          ? schemaRes.text.trim()
          : schemaRes.ok
            ? `未输出纯严格 JSON（疑似网关未透传 response_format json_schema）：${schemaRes.text.trim().slice(0, 120)}`
            : schemaRes.error,
      }),
    );
  }

  // 6. Tool Calling: Auto + Forced + Multi-turn Tool Loop
  {
    const tools = [
      {
        type: 'function',
        function: {
          name: 'lookup_order',
          description: 'Look up shipping status for an order ID.',
          parameters: {
            type: 'object',
            properties: {
              order_id: { type: 'string', description: 'Order identifier like TR-2048' },
            },
            required: ['order_id'],
            additionalProperties: false,
          },
        },
      },
    ];
    const turn1 = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        tools,
        tool_choice: 'auto',
        messages: [{ role: 'user', content: 'Please check the shipping status of order TR-2048 using the lookup_order tool.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });

    const tc = turn1.toolCalls[0];
    const tcArgs = tc ? parseJsonSafe(tc.argumentsJson) : null;
    const turn1Valid = Boolean(turn1.ok && tc && tc.name === 'lookup_order' && tc.id && tcArgs?.order_id === 'TR-2048');
    const responses = [turn1];
    const assertions: AssertionResult[] = [
      { name: 'turn1_http_200', passed: turn1.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(turn1.httpStatus) },
      { name: 'turn1_tool_call_emitted', passed: Boolean(tc), severity: 'assertion', expected: 'tool_calls[0]', actual: tc ? `${tc.name}(${tc.argumentsJson})` : 'none' },
      { name: 'turn1_finish_reason_tool_calls', passed: turn1.finishReason === 'tool_calls', severity: 'observation', expected: 'tool_calls', actual: turn1.finishReason ?? 'missing' },
      { name: 'turn1_tool_args_exact', passed: tcArgs?.order_id === 'TR-2048', severity: 'assertion', expected: '{"order_id":"TR-2048"}', actual: tc?.argumentsJson ?? 'none' },
    ];

    if (turn1Valid && tc) {
      const turn2 = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'openai',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          tools,
          messages: [
            { role: 'user', content: 'Please check the shipping status of order TR-2048 using the lookup_order tool.' },
            {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: tc.id, type: 'function', function: { name: tc.name, arguments: tc.argumentsJson } }],
            },
            {
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({ order_id: 'TR-2048', status: 'shipped', carrier: 'PacificParcel', eta: 'Friday' }),
            },
          ],
        },
        apiKeyToRedact: ctx.apiKey,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
      responses.push(turn2);
      const grounded =
        turn2.ok &&
        /shipped/i.test(turn2.text) &&
        /PacificParcel/i.test(turn2.text) &&
        /Friday/i.test(turn2.text);
      assertions.push(
        { name: 'turn2_http_200', passed: turn2.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(turn2.httpStatus) },
        { name: 'turn2_grounded_synthesis', passed: grounded, severity: 'assertion', expected: 'mentions shipped + PacificParcel + Friday', actual: turn2.text.slice(0, 140) },
      );
    }

    emit(
      buildProbeResult({
        id: 'chat.tool_loop',
        name: '工具调用与多轮 Tool Result 闭环',
        surface: 'openai_chat',
        category: 'tool_calling',
        description: '验证 tool_choice=auto 发起工具调用、tool_call_id 匹配以及回传 role=tool 结果后生成准确答复的完整闭环。',
        model: ctx.model,
        responses,
        assertions,
        diagnostic: turn1Valid ? `完整 2 轮工具闭环 (${responses[1]?.text.slice(0, 80) ?? ''})` : turn1.error ?? '未触发工具调用',
      }),
    );
  }

  // 7. Streaming Tool Calls + Forced Tool Choice
  if (ctx.preset !== 'quick') {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'text/event-stream' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: true,
        stream_options: { include_usage: true },
        tools: [
          {
            type: 'function',
            function: {
              name: 'get_weather',
              description: 'Get current weather for a city.',
              parameters: {
                type: 'object',
                properties: { city: { type: 'string' } },
                required: ['city'],
                additionalProperties: false,
              },
            },
          },
        ],
        tool_choice: { type: 'function', function: { name: 'get_weather' } },
        messages: [{ role: 'user', content: 'What is the weather in Paris?' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const tc = res.toolCalls[0];
    const args = tc ? parseJsonSafe(tc.argumentsJson) : null;
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'sse_stream', passed: res.isStream, severity: 'assertion', expected: 'text/event-stream', actual: res.contentType },
      { name: 'stream_tool_assembled', passed: Boolean(tc && tc.name === 'get_weather' && tc.id), severity: 'assertion', expected: 'get_weather with id', actual: tc ? `${tc.name}(id=${tc.id})` : 'none' },
      { name: 'stream_tool_args_valid_json', passed: args !== null && /paris/i.test(String(args.city ?? '')), severity: 'assertion', expected: '{"city":"Paris"}', actual: tc?.argumentsJson ?? 'none' },
    ];
    emit(
      buildProbeResult({
        id: 'chat.tool_call_stream',
        name: '流式强制工具调用 (Streaming Tool Deltas)',
        surface: 'openai_chat',
        category: 'tool_calling',
        description: '验证 tool_choice 强制指定工具 + SSE 流式分片拼接 tool_calls.function.arguments 为合法 JSON。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: tc ? `stream assembled ${tc.name}(${tc.argumentsJson})` : res.error ?? 'no streamed tool call',
      }),
    );
  }

  // 8. Parallel Tool Calls
  if (ctx.preset !== 'quick') {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        parallel_tool_calls: true,
        tools: [
          {
            type: 'function',
            function: {
              name: 'get_weather',
              description: 'Get weather for a city.',
              parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
            },
          },
          {
            type: 'function',
            function: {
              name: 'get_time',
              description: 'Get local time for a city.',
              parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
            },
          },
        ],
        messages: [{ role: 'user', content: 'Call BOTH get_weather AND get_time for Tokyo in parallel right now.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const names = res.toolCalls.map((t) => t.name);
    const bothCalled = res.toolCalls.length >= 2 && names.includes('get_weather') && names.includes('get_time');
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'parallel_two_calls', passed: bothCalled, severity: 'observation', expected: 'get_weather + get_time in single turn', actual: names.join(', ') || 'none' },
    ];
    emit(
      buildProbeResult({
        id: 'chat.tool_call_parallel',
        name: '并行多工具调用 (parallel_tool_calls)',
        surface: 'openai_chat',
        category: 'tool_calling',
        description: '验证单轮请求内模型与网关能否正确返回多个并行的 tool_calls。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: `返回 ${res.toolCalls.length} 个工具调用: ${names.join(', ') || '无'}`,
      }),
    );
  }

  // 9. Vision OCR (base64 PNG with randomized unfakeable 4-char code — catches HTTP 200 silent image drop!)
  if (ctx.includeVisionProbes) {
    const code = randomOcrCode(4);
    const png = buildOcrBadgePngBase64(code);
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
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
                type: 'text',
                text: 'Read the exact 4-character uppercase verification code shown in the attached image. Reply with ONLY those 4 characters and nothing else. If no image is attached, reply NO_IMAGE.',
              },
              { type: 'image_url', image_url: { url: `data:image/png;base64,${png}`, detail: 'high' } },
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
    const explicitUnsup = !res.ok && (res.httpStatus === 400 || res.httpStatus === 415 || res.httpStatus === 422) && /image|vision|multimodal|media/i.test(res.error ?? '');
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'no_silent_image_drop', passed: !silentDrop, severity: 'assertion', expected: 'model receives image payload', actual: silentDrop ? `SILENT_DROP: ${res.text.trim().slice(0, 100)}` : 'image reached model or rejected cleanly' },
      { name: 'ocr_code_exact', passed: exactMatch, severity: 'assertion', expected: code, actual: res.text.trim().slice(0, 80) },
    ];
    emit(
      buildProbeResult({
        id: 'chat.vision_base64',
        name: '多模态视觉 OCR 防丢图 (base64 PNG image_url)',
        surface: 'openai_chat',
        category: 'vision',
        description: '发送含随机 4 位验证码的程序化 PNG，验证 Chat 协议是否真实透传图像且保真可读（识破 HTTP 200 静默丢图）。',
        model: ctx.model,
        responses: [res],
        assertions,
        statusOverride: exactMatch ? 'pass' : explicitUnsup ? 'unsupported' : 'fail',
        diagnostic: exactMatch
          ? `准确识别验证码 ${code} (${res.text.trim().slice(0, 40)})`
          : silentDrop
            ? `⚠️ HTTP 200 静默丢图！兼容层疑似只转译文本并剥离了 image_url（期望 ${code}，回复：${res.text.trim().slice(0, 100)}）`
            : res.ok
              ? `HTTP 200 但未读出验证码 ${code}（疑似丢图或过度压缩，回复：${res.text.trim().slice(0, 100)}）`
              : res.error,
      }),
    );

    // 9b. Multi-Image Cross-Comparison (standard / deep)
    if (ctx.preset !== 'quick') {
      const n1 = randomTwoDigitNumber(14, 49);
      const n2 = randomTwoDigitNumber(21, 48);
      const sum = n1 + n2;
      const png1 = buildOcrBadgePngBase64(String(n1), { bgRgb: [239, 246, 255], fgRgb: [30, 58, 138], borderRgb: [59, 130, 246] });
      const png2 = buildOcrBadgePngBase64(String(n2), { bgRgb: [240, 253, 244], fgRgb: [20, 83, 45], borderRgb: [34, 197, 94] });
      const mRes = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'openai',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Two images are attached. Read the 2-digit number in Image 1 and Image 2, then reply with ONLY JSON: {"first": <int>, "second": <int>, "sum": <int>}. If either image is missing, say NO_IMAGE.' },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${png1}`, detail: 'high' } },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${png2}`, detail: 'high' } },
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
          id: 'chat.vision_multi_image',
          name: '多图同传与顺序比对 (2x base64 PNG)',
          surface: 'openai_chat',
          category: 'vision',
          description: '单轮同时发送两张独立数字验证码图，检测网关是否丢弃第二张图、乱序或折叠多图数组。',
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
              ? `⚠️ HTTP 200 静默丢弃部分/全部多图（期望 ${n1}+${n2}=${sum}，回复：${mRes.text.trim().slice(0, 100)}）`
              : mRes.ok
                ? `多图解析不准确（期望 ${n1}+${n2}=${sum}，回复：${mRes.text.trim().slice(0, 100)}）`
                : mRes.error,
        }),
      );

      // 9c. PDF Document Attachment (OpenAI Chat file block)
      const pdfToken = `PDF-${randomOcrCode(4)}`;
      const pdfB64 = buildMinimalTestPdfBase64(pdfToken);
      const pdfRes = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: 'openai',
        headers: { ...baseHeaders, Accept: 'application/json' },
        body: {
          model: ctx.model,
          max_tokens: budgets.basic.maxTokens,
          stream: false,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Read the attached PDF document and reply with ONLY the exact Document Verification Code (format PDF-XXXX). If no PDF is attached, reply NO_FILE.' },
                { type: 'file', file: { filename: 'audit-doc.pdf', file_data: `data:application/pdf;base64,${pdfB64}` } },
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
          id: 'chat.attachment_pdf',
          name: 'PDF 文档附件解析 (Chat file base64)',
          surface: 'openai_chat',
          category: 'vision',
          description: '发送含随机校验码的程序化 PDF，区分真实支持、诚实 4xx 拒绝与高危 HTTP 200 静默丢附件。',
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
              ? `⚠️ HTTP 200 静默丢弃 PDF 附件！兼容层忽略了 file 块（期望 ${pdfToken}，回复：${pdfRes.text.trim().slice(0, 100)}）`
              : pdfUnsup
                ? `协议显式拒绝 PDF 附件 (HTTP ${pdfRes.httpStatus}: ${(pdfRes.error ?? '').slice(0, 90)})`
                : pdfRes.ok
                  ? `HTTP 200 但未读出 PDF 校验码 ${pdfToken}（回复：${pdfRes.text.trim().slice(0, 100)}）`
                  : pdfRes.error,
        }),
      );
    }
  }

  // 10. Reasoning Effort
  if (ctx.preset !== 'quick') {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        reasoning_effort: 'low',
        stream: false,
        messages: [{ role: 'user', content: 'What is 17 * 29? Reply with just the number.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const correct = res.ok && res.text.includes('493');
    const assertions: AssertionResult[] = [
      { name: 'reasoning_effort_accepted', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'answer_correct', passed: correct, severity: 'assertion', expected: '493', actual: res.text.trim().slice(0, 60) },
      { name: 'reasoning_signal_observed', passed: res.usage.reasoningTokens > 0 || res.reasoningText.length > 0, severity: 'observation', expected: 'reasoning_tokens or reasoning_content', actual: `reasoning_tokens=${res.usage.reasoningTokens}, reasoning_chars=${res.reasoningText.length}` },
    ];
    emit(
      buildProbeResult({
        id: 'chat.reasoning_effort',
        name: '推理参数 (reasoning_effort)',
        surface: 'openai_chat',
        category: 'reasoning',
        description: '验证 Chat Completions 透传 reasoning_effort 参数及公开 reasoning_tokens / reasoning_content 字段。',
        model: ctx.model,
        responses: [res],
        assertions,
        statusOverride: res.httpStatus === 200 && correct ? 'pass' : res.httpStatus === 400 ? 'unsupported' : 'fail',
        diagnostic: res.ok ? `ans=${res.text.trim().slice(0, 40)}, reasoning_tokens=${res.usage.reasoningTokens}` : res.error,
      }),
    );
  }

  // 11. Prompt Cache (Seed + Hit)
  if (ctx.includeCacheProbes) {
    const doc = getLongCacheDocument();
    const seedRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        messages: [
          { role: 'system', content: doc },
          { role: 'user', content: 'Using the manual above, what is the ETA of order TR-2048? Reply concisely.' },
        ],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const hitRes = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
      headers: { ...baseHeaders, Accept: 'application/json' },
      body: {
        model: ctx.model,
        max_tokens: budgets.basic.maxTokens,
        stream: false,
        messages: [
          { role: 'system', content: doc },
          { role: 'user', content: 'Using the manual above, what is the status of order TR-2048? Reply concisely.' },
        ],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
    });
    const cacheRead = hitRes.usage.cacheReadTokens;
    const hitPct = hitRes.usage.inputTokens > 0 ? Math.round((cacheRead / hitRes.usage.inputTokens) * 1000) / 10 : 0;
    const assertions: AssertionResult[] = [
      { name: 'seed_and_hit_200', passed: seedRes.ok && hitRes.ok, severity: 'assertion', expected: 'both 200', actual: `seed=${seedRes.httpStatus}, hit=${hitRes.httpStatus}` },
      { name: 'cache_read_tokens_positive', passed: cacheRead > 0, severity: 'observation', expected: 'cached_tokens > 0 on hit', actual: `cached_tokens=${cacheRead} (${hitPct}% of ${hitRes.usage.inputTokens})` },
    ];
    emit(
      buildProbeResult({
        id: 'chat.prompt_cache',
        name: 'Prompt Cache 前缀复用观测 (Seed -> Hit)',
        surface: 'openai_chat',
        category: 'caching',
        description: '发送 ~2400 Token 共享前缀执行预热与复用，观测 prompt_tokens_details.cached_tokens 命中率。',
        model: ctx.model,
        responses: [seedRes, hitRes],
        assertions,
        diagnostic: `seed_cached=${seedRes.usage.cacheReadTokens}, hit_cached=${cacheRead} (${hitPct}%)`,
      }),
    );
  }

  // 12. Negative Boundary: max_tokens = -1
  {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url,
      format: 'openai',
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
    const clean400 = res.httpStatus === 400 || res.httpStatus === 422;
    const assertions: AssertionResult[] = [
      { name: 'rejects_negative_max_tokens', passed: clean400, severity: 'assertion', expected: '400 or 422', actual: String(res.httpStatus) },
      { name: 'json_error_envelope', passed: Boolean(res.json?.error || res.json?.message), severity: 'observation', expected: 'JSON error', actual: res.json ? 'JSON' : 'non-json' },
    ];
    emit(
      buildProbeResult({
        id: 'chat.invalid_param_boundary',
        name: '边界参数校验 (max_tokens=-1 应返回 400)',
        surface: 'openai_chat',
        category: 'boundary',
        description: '发送非法负数 max_tokens=-1，验证接口严格校验参数并返回 400/422 错误而非 500 或静默忽略。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: `HTTP ${res.httpStatus}`,
      }),
    );
  }

  return { supported: true, probes };
}
