import type { AssertionResult, ProtocolProbeResult } from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import { buildProbeResult, isUnsupportedHttp, type ProtocolRunContext } from './helpers.js';

/**
 * Auxiliary, Discovery, Auth & Gateway Routing Protocol Probes.
 */
export async function runAuxiliaryProbes(
  ctx: ProtocolRunContext,
  onProbe?: (probe: ProtocolProbeResult) => void,
): Promise<ProtocolProbeResult[]> {
  const results: ProtocolProbeResult[] = [];
  const emit = (p: ProtocolProbeResult) => {
    results.push(p);
    onProbe?.(p);
  };
  const extra = ctx.extraHeaders ?? {};

  // 1. GET /v1/models (OpenAI Bearer)
  {
    const res = await executeInstrumentedRequest({
      method: 'GET',
      url: ctx.endpoints.modelsListOpenAI,
      format: 'raw',
      headers: { Authorization: `Bearer ${ctx.apiKey}`, Accept: 'application/json', ...extra },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    const list = Array.isArray(res.json?.data) ? res.json.data : Array.isArray(res.json?.models) ? res.json.models : [];
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'json_list_envelope', passed: Array.isArray(res.json?.data), severity: 'assertion', expected: 'data[] array', actual: res.json ? Object.keys(res.json).join(',') : 'non-json' },
      { name: 'non_empty_catalog', passed: list.length > 0, severity: 'observation', expected: '> 0 models', actual: String(list.length) },
      { name: 'request_id_header', passed: Boolean(res.provenance.upstreamRequestId), severity: 'observation', expected: 'x-request-id header', actual: res.provenance.upstreamRequestId ?? 'missing' },
    ];
    emit(
      buildProbeResult({
        id: 'aux.models_bearer',
        name: 'GET /v1/models (Bearer 鉴权)',
        surface: 'auxiliary',
        category: 'discovery',
        description: '验证标准 OpenAI 协议模型目录接口、Bearer 鉴权、JSON 列表结构与请求追踪头。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: res.ok ? `返回 ${list.length} 个模型，追踪头 ${res.provenance.upstreamRequestId ?? '无'}` : res.error,
      }),
    );
  }

  // 2. GET /v1/models (Anthropic x-api-key)
  {
    const res = await executeInstrumentedRequest({
      method: 'GET',
      url: ctx.endpoints.modelsListOpenAI,
      format: 'raw',
      headers: { 'x-api-key': ctx.apiKey, 'anthropic-version': '2023-06-01', Accept: 'application/json', ...extra },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    const list = Array.isArray(res.json?.data) ? res.json.data : [];
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'models_present', passed: list.length > 0, severity: 'observation', expected: '> 0', actual: String(list.length) },
    ];
    emit(
      buildProbeResult({
        id: 'aux.models_anthropic_auth',
        name: 'GET /v1/models (x-api-key 鉴权)',
        surface: 'auxiliary',
        category: 'auth',
        description: '检查模型目录接口是否兼容 Anthropic 官方 x-api-key + anthropic-version 鉴权方式。',
        model: ctx.model,
        responses: [res],
        assertions,
        statusOverride: res.httpStatus === 200 ? 'pass' : res.httpStatus === 401 ? 'warn' : isUnsupportedHttp(res) ? 'unsupported' : 'fail',
        diagnostic: res.ok ? `支持 Anthropic x-api-key 拉取目录 (${list.length} 模型)` : `未支持 x-api-key 拉取目录 (${res.error ?? `HTTP ${res.httpStatus}`})`,
      }),
    );
  }

  // 3. GET /v1/models/{model}
  if (ctx.model) {
    const res = await executeInstrumentedRequest({
      method: 'GET',
      url: ctx.endpoints.modelRetrieve(ctx.model),
      format: 'raw',
      headers: { Authorization: `Bearer ${ctx.apiKey}`, Accept: 'application/json', ...extra },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    const idMatches = typeof res.json?.id === 'string' && res.json.id.length > 0;
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'model_id_field', passed: idMatches, severity: 'assertion', expected: ctx.model, actual: String(res.json?.id ?? 'missing') },
    ];
    emit(
      buildProbeResult({
        id: 'aux.model_retrieve',
        name: 'GET /v1/models/{id} 单模型查询',
        surface: 'auxiliary',
        category: 'discovery',
        description: '验证按模型 ID 查询单个模型元数据的标准 REST 端点。',
        model: ctx.model,
        responses: [res],
        assertions,
        statusOverride: res.httpStatus === 200 && idMatches ? 'pass' : isUnsupportedHttp(res) ? 'unsupported' : 'fail',
        diagnostic: res.ok ? `返回 id=${res.json?.id}` : res.error,
      }),
    );
  }

  // 4. Invalid API Key Rejection
  {
    const res = await executeInstrumentedRequest({
      method: 'GET',
      url: ctx.endpoints.modelsListOpenAI,
      format: 'raw',
      headers: { Authorization: 'Bearer sk-invalid-model-check-probe-000000', Accept: 'application/json', ...extra },
      timeoutMs: Math.min(ctx.timeoutMs, 15_000),
      signal: ctx.signal,
    });
    const properReject = res.httpStatus === 401 || res.httpStatus === 403;
    const jsonErr = Boolean(res.json?.error || res.json?.message);
    const assertions: AssertionResult[] = [
      { name: 'rejects_invalid_key_401_403', passed: properReject, severity: 'assertion', expected: '401 or 403', actual: String(res.httpStatus) },
      { name: 'structured_json_error', passed: jsonErr, severity: 'observation', expected: 'JSON error envelope', actual: jsonErr ? 'JSON' : res.contentType || 'plain' },
    ];
    emit(
      buildProbeResult({
        id: 'aux.auth_invalid_key',
        name: '无效 API Key 鉴权拦截',
        surface: 'auxiliary',
        category: 'auth',
        description: '使用伪造密钥请求接口，验证网关返回标准 401/403 结构化 JSON 错误而非 200 放行或 500 崩溃。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: properReject ? `正确拦截 (HTTP ${res.httpStatus})` : `异常状态码 HTTP ${res.httpStatus}`,
      }),
    );
  }

  // 5. Unknown Model Error Envelope
  {
    const fakeModel = 'nonexistent-model-probe-99999';
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: ctx.endpoints.chatCompletions,
      format: 'openai',
      headers: { Authorization: `Bearer ${ctx.apiKey}`, Accept: 'application/json', ...extra },
      body: { model: fakeModel, messages: [{ role: 'user', content: 'hi' }], max_tokens: 8 },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    const cleanReject = res.httpStatus === 400 || res.httpStatus === 404 || res.httpStatus === 422 || res.httpStatus === 503;
    const hasErrorObj = Boolean(res.json && (res.json.error || res.json.message));
    const assertions: AssertionResult[] = [
      { name: 'rejects_unknown_model', passed: cleanReject, severity: 'assertion', expected: '400/404/422', actual: String(res.httpStatus) },
      { name: 'structured_error_envelope', passed: hasErrorObj, severity: 'assertion', expected: 'JSON error object', actual: hasErrorObj ? 'present' : 'missing' },
    ];
    emit(
      buildProbeResult({
        id: 'aux.unknown_model_error',
        name: '不存在模型的标准错误信封',
        surface: 'auxiliary',
        category: 'boundary',
        description: '传入不存在的模型名，验证是否返回规范的 400/404 JSON 错误结构。',
        model: ctx.model,
        responses: [res],
        assertions,
        diagnostic: `HTTP ${res.httpStatus}${res.error ? ` (${res.error.slice(0, 140)})` : ''}`,
      }),
    );
  }

  // 6. POST /v1/messages/count_tokens (Anthropic token counter)
  if (ctx.model) {
    const res = await executeInstrumentedRequest({
      method: 'POST',
      url: ctx.endpoints.anthropicCountTokens,
      format: 'raw',
      headers: {
        'x-api-key': ctx.apiKey,
        'anthropic-version': '2023-06-01',
        Accept: 'application/json',
        ...extra,
      },
      body: {
        model: ctx.model,
        messages: [{ role: 'user', content: 'Count the tokens in this short diagnostic sentence.' }],
      },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 20_000),
      signal: ctx.signal,
    });
    const count = typeof res.json?.input_tokens === 'number' ? res.json.input_tokens : 0;
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'input_tokens_positive', passed: count > 0, severity: 'assertion', expected: '> 0', actual: String(count) },
    ];
    emit(
      buildProbeResult({
        id: 'aux.anthropic_count_tokens',
        name: 'POST /v1/messages/count_tokens 伴随接口',
        surface: 'auxiliary',
        category: 'auxiliary',
        description: '验证 Anthropic 官方 Token 预估计数端点是否可用。',
        model: ctx.model,
        responses: [res],
        assertions,
        statusOverride: res.httpStatus === 200 && count > 0 ? 'pass' : isUnsupportedHttp(res) ? 'unsupported' : 'fail',
        diagnostic: res.ok ? `input_tokens=${count}` : res.error,
      }),
    );
  }

  // 7. POST /v1/responses/compact & GET /v1/responses WS fallback
  if (ctx.model) {
    const resCompact = await executeInstrumentedRequest({
      method: 'POST',
      url: ctx.endpoints.responsesCompact,
      format: 'raw',
      headers: { Authorization: `Bearer ${ctx.apiKey}`, Accept: 'application/json', ...extra },
      body: { model: ctx.model, input: [{ role: 'user', content: 'ping' }] },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 15_000),
      signal: ctx.signal,
    });
    emit(
      buildProbeResult({
        id: 'aux.responses_compact',
        name: 'POST /v1/responses/compact 上下文压缩',
        surface: 'auxiliary',
        category: 'auxiliary',
        description: '探测 OpenAI Responses / Codex 上下文压缩端点支持情况。',
        model: ctx.model,
        responses: [resCompact],
        assertions: [
          { name: 'endpoint_available', passed: resCompact.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(resCompact.httpStatus) },
        ],
        statusOverride: resCompact.httpStatus === 200 ? 'pass' : isUnsupportedHttp(resCompact) || resCompact.httpStatus === 400 ? 'unsupported' : 'fail',
        diagnostic: resCompact.ok ? '支持 Responses compact 压缩接口' : `未开放 (${resCompact.httpStatus})`,
      }),
    );

    const resWs = await executeInstrumentedRequest({
      method: 'GET',
      url: ctx.endpoints.responses,
      format: 'raw',
      headers: { Authorization: `Bearer ${ctx.apiKey}`, Accept: 'application/json', ...extra },
      apiKeyToRedact: ctx.apiKey,
      timeoutMs: Math.min(ctx.timeoutMs, 15_000),
      signal: ctx.signal,
    });
    const cleanMethodReject = [404, 405, 426, 501].includes(resWs.httpStatus);
    emit(
      buildProbeResult({
        id: 'aux.responses_get_contract',
        name: 'GET /v1/responses 方法约束检查',
        surface: 'auxiliary',
        category: 'boundary',
        description: '验证对 POST 专属的 /v1/responses 发起 GET 请求时返回 405/426/501/404，而非 500 内部异常。',
        model: ctx.model,
        responses: [resWs],
        assertions: [
          { name: 'clean_http_rejection', passed: cleanMethodReject, severity: 'assertion', expected: '404/405/426/501', actual: String(resWs.httpStatus) },
        ],
        diagnostic: `HTTP ${resWs.httpStatus}`,
      }),
    );
  }

  return results;
}
