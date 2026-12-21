import type {
  ModelDiscoveryResult,
  ProtocolProbeResult,
  ProtocolSurfaceSummary,
  ProviderFingerprintCandidate,
  ProviderFingerprintReport,
} from '../types.js';

interface ProviderScoreAcc {
  id: ProviderFingerprintCandidate['id'];
  name: string;
  category: ProviderFingerprintCandidate['category'];
  score: number;
  matchedSignals: Set<string>;
  contradictingSignals: Set<string>;
}

/**
 * Analyzes HTTP headers, response IDs, error envelopes, protocol surface behaviors,
 * translation discrepancies, and cryptographic provenance signals to infer:
 *  1) What front-door provider/gateway pattern this endpoint resembles most
 *  2) What underlying upstream channel likely powers the model behind any gateway
 */
export function analyzeProviderFingerprint(input: {
  baseUrl: string;
  model: string;
  family: string;
  discovery?: ModelDiscoveryResult;
  auxiliaryProbes: ProtocolProbeResult[];
  surfaces: ProtocolSurfaceSummary[];
}): ProviderFingerprintReport {
  const accMap: Record<ProviderFingerprintCandidate['id'], ProviderScoreAcc> = {
    anthropic_direct: {
      id: 'anthropic_direct',
      name: 'Anthropic 官方直连',
      category: 'first_party',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
    openai_direct: {
      id: 'openai_direct',
      name: 'OpenAI 官方直连',
      category: 'first_party',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
    gemini_direct: {
      id: 'gemini_direct',
      name: 'Google Gemini API (AI Studio) 官方直连',
      category: 'first_party',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
    aws_bedrock: {
      id: 'aws_bedrock',
      name: 'AWS Bedrock',
      category: 'cloud_managed',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
    google_vertex: {
      id: 'google_vertex',
      name: 'Google Cloud Vertex AI',
      category: 'cloud_managed',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
    azure_openai: {
      id: 'azure_openai',
      name: 'Azure OpenAI / AI Foundry',
      category: 'cloud_managed',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
    openrouter: {
      id: 'openrouter',
      name: 'OpenRouter 聚合路由',
      category: 'aggregator_relay',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
    custom_gateway_relay: {
      id: 'custom_gateway_relay',
      name: '自建 / 第三方多协议聚合网关 (Relay/OneAPI/自研)',
      category: 'aggregator_relay',
      score: 0,
      matchedSignals: new Set(),
      contradictingSignals: new Set(),
    },
  };

  const addMatch = (id: ProviderFingerprintCandidate['id'], pts: number, reason: string) => {
    accMap[id].score += pts;
    accMap[id].matchedSignals.add(reason);
  };
  const addContra = (id: ProviderFingerprintCandidate['id'], penalty: number, reason: string) => {
    accMap[id].score -= penalty;
    accMap[id].contradictingSignals.add(reason);
  };

  // Collect all headers, response IDs, body previews, signal paths across all turns
  const allHeaders = new Map<string, Set<string>>();
  const responseIds = new Set<string>();
  const signalPaths = new Set<string>();
  const bodySnippets: string[] = [];
  const allProbes: ProtocolProbeResult[] = [
    ...input.auxiliaryProbes,
    ...input.surfaces.flatMap((s) => s.probes),
  ];

  const recordHeaders = (h?: Record<string, string>) => {
    if (!h) return;
    for (const [k, v] of Object.entries(h)) {
      const lk = k.toLowerCase();
      if (!allHeaders.has(lk)) allHeaders.set(lk, new Set());
      if (v) allHeaders.get(lk)!.add(v);
    }
  };

  recordHeaders(input.discovery?.headers);
  for (const p of allProbes) {
    for (const t of p.turns) {
      recordHeaders(t.responseHeaders);
      if (t.provenance?.responseId) responseIds.add(t.provenance.responseId);
      if (t.provenance?.upstreamRequestId) {
        if (!allHeaders.has('x-request-id')) allHeaders.set('x-request-id', new Set());
        allHeaders.get('x-request-id')!.add(t.provenance.upstreamRequestId);
      }
      for (const sp of t.provenance?.signalPaths ?? []) {
        signalPaths.add(sp.path);
      }
      if (t.responseBodyPreview) bodySnippets.push(t.responseBodyPreview);
    }
  }

  const hasHeader = (key: string) => allHeaders.has(key.toLowerCase());
  const hasHeaderPrefix = (prefix: string) =>
    Array.from(allHeaders.keys()).some((k) => k.startsWith(prefix.toLowerCase()));
  const headerValues = (key: string) => Array.from(allHeaders.get(key.toLowerCase()) ?? []);
  const anyIdStartsWith = (prefix: string) => Array.from(responseIds).some((id) => id.startsWith(prefix));
  const combinedBodies = bodySnippets.join('\n');

  // 1. URL host hints (weak prior, never overrides strong protocol evidence!)
  let host = '';
  try {
    host = new URL(input.baseUrl).hostname.toLowerCase();
  } catch {
    // ignore
  }
  if (host === 'api.anthropic.com') addMatch('anthropic_direct', 40, `直连官方域名 ${host}`);
  else if (host === 'api.openai.com') addMatch('openai_direct', 40, `直连官方域名 ${host}`);
  else if (host === 'generativelanguage.googleapis.com') addMatch('gemini_direct', 40, `直连官方域名 ${host}`);
  else if (host.includes('openrouter.ai')) addMatch('openrouter', 40, `OpenRouter 官方域名 ${host}`);
  else if (host.includes('openai.azure.com') || host.includes('services.ai.azure.com')) {
    addMatch('azure_openai', 40, `Azure 官方域名 ${host}`);
  } else if (host.includes('amazonaws.com') || host.includes('bedrock')) {
    addMatch('aws_bedrock', 40, `AWS Bedrock 域名 ${host}`);
  } else if (host.includes('aiplatform.googleapis.com') || host.includes('vertex')) {
    addMatch('google_vertex', 40, `Vertex AI 域名 ${host}`);
  } else if (host) {
    addMatch('custom_gateway_relay', 14, `非官方一级域名 (${host})`);
  }

  // 2. Strong HTTP Response Header Fingerprints
  if (hasHeader('anthropic-organization-id') || hasHeaderPrefix('anthropic-ratelimit-')) {
    addMatch('anthropic_direct', 34, '返回 Anthropic 官方特有头 (anthropic-organization-id / anthropic-ratelimit-*)');
  }
  if (hasHeader('openai-organization') || hasHeader('openai-processing-ms') || hasHeader('openai-version')) {
    addMatch('openai_direct', 34, '返回 OpenAI 官方特有头 (openai-organization / openai-processing-ms / openai-version)');
  }
  if (hasHeader('x-amzn-requestid') || hasHeader('x-amzn-errortype') || hasHeaderPrefix('x-amz-bedrock-')) {
    addMatch('aws_bedrock', 42, '返回 AWS Bedrock 特有响应头 (x-amzn-requestid / x-amz-bedrock-*)');
  }
  if (hasHeader('x-ms-region') || hasHeader('apim-request-id') || hasHeader('x-ms-rai-invoked') || hasHeaderPrefix('azureml-')) {
    addMatch('azure_openai', 42, '返回 Azure OpenAI 特有响应头 (x-ms-region / apim-request-id / x-ms-rai-invoked)');
  }
  if (hasHeaderPrefix('x-openrouter-')) {
    addMatch('openrouter', 42, '返回 OpenRouter 特有响应头 (x-openrouter-*)');
  }
  if (headerValues('server').some((s) => /scaffolding on httpserver2|esf/i.test(s))) {
    addMatch('gemini_direct', 28, 'Server 头符合 Google API 基础设施 (scaffolding on HTTPServer2 / ESF)');
    addMatch('google_vertex', 22, 'Server 头符合 Google Cloud API 基础设施');
  }
  if (hasHeaderPrefix('x-oneapi-') || hasHeaderPrefix('x-newapi-') || hasHeaderPrefix('x-litellm-') || hasHeader('eo-log-uuid')) {
    addMatch('custom_gateway_relay', 30, '返回网关/中转代理特有追踪头 (oneapi/newapi/litellm/edgeone)');
  }

  // 3. Response ID & Body Schema Fingerprints
  if (anyIdStartsWith('msg_bdrk_')) {
    addMatch('aws_bedrock', 48, 'Anthropic 响应 ID 为 msg_bdrk_*（AWS Bedrock 标志性前缀）');
  }
  if (anyIdStartsWith('msg_vrtx_')) {
    addMatch('google_vertex', 48, 'Anthropic 响应 ID 为 msg_vrtx_*（Google Vertex AI 标志性前缀）');
  }
  if (anyIdStartsWith('msg_01')) {
    addMatch('anthropic_direct', 18, 'Anthropic 响应 ID 为 msg_01*（Anthropic 直连标准格式）');
  }
  if (anyIdStartsWith('gen-')) {
    addMatch('openrouter', 36, '响应 ID 为 gen-*（OpenRouter 标志性前缀）');
  }
  if (anyIdStartsWith('chatcmpl-') && /"system_fingerprint"\s*:\s*"fp_/.test(combinedBodies)) {
    addMatch('openai_direct', 16, '包含标准 chatcmpl-* 与 fp_* system_fingerprint');
    addMatch('azure_openai', 12, '包含标准 chatcmpl-* 与 fp_* system_fingerprint');
  }
  if (/amazon-bedrock-invocationMetrics/i.test(combinedBodies) || Array.from(signalPaths).some((p) => p.toLowerCase().includes('bedrock'))) {
    addMatch('aws_bedrock', 45, '响应体含 amazon-bedrock-invocationMetrics 字段');
  }
  if (/prompt_filter_results|content_filter_results/.test(combinedBodies)) {
    addMatch('azure_openai', 38, '响应体含 Azure 特有内容安全审查字段 (prompt_filter_results)');
  }
  if (/No static resource/i.test(combinedBodies)) {
    addMatch('custom_gateway_relay', 32, '404 错误暴露 Spring Boot 网关特征 ("No static resource ...")');
  }
  if (/https:\/\/\*\*\*/.test(combinedBodies)) {
    addMatch('custom_gateway_relay', 24, '上游错误信息中的官方文档 URL 被代理脱敏为 https://***');
  }

  // 4. Multi-Protocol Surface & Dialect Behavior Analysis
  const supported = new Set(input.surfaces.filter((s) => s.supported).map((s) => s.surface));
  const findProbe = (id: string) => allProbes.find((p) => p.id === id);

  if (supported.has('anthropic_messages') && (supported.has('openai_chat') || supported.has('openai_responses'))) {
    addMatch(
      'custom_gateway_relay',
      34,
      `同一接入点同时暴露多套协议面 (${Array.from(supported).join(', ')})，典型多协议聚合网关特征`,
    );
    addContra('anthropic_direct', 22, 'Anthropic 官方直连不原生提供 OpenAI Responses / 完整 Chat 双面混合代理');
    addContra('openai_direct', 24, 'OpenAI 官方直连不提供 Anthropic /v1/messages 接口');
    addContra('aws_bedrock', 18, 'AWS Bedrock 原生路径为 /model/{id}/invoke，非混合多协议网关');
  }

  // Anthropic Bearer acceptance (official Anthropic /v1/messages strictly requires x-api-key and rejects Bearer!)
  const anthAuth = findProbe('anthropic.auth_matrix');
  if (anthAuth && anthAuth.diagnostic?.includes('Bearer=200')) {
    addMatch('custom_gateway_relay', 20, '/v1/messages 同时接受 Authorization: Bearer（Anthropic 官方直连仅接受 x-api-key）');
    addContra('anthropic_direct', 15, 'Anthropic 官方 /v1/messages 不接受 Bearer 鉴权');
  } else if (anthAuth && anthAuth.diagnostic?.includes('x-api-key=200') && !anthAuth.diagnostic?.includes('Bearer=200')) {
    addMatch('anthropic_direct', 12, '/v1/messages 严格仅接受 x-api-key 鉴权');
  }

  // Protocol translation discrepancy: structured json_schema dropped on OpenAI Chat/Responses while native Anthropic passes!
  const chatSchema = findProbe('chat.structured_json_schema');
  const respSchema = findProbe('responses.structured_stream');
  const anthSchema = findProbe('anthropic.structured_output');
  if (
    anthSchema?.status === 'pass' &&
    (chatSchema?.status === 'fail' || respSchema?.status === 'fail')
  ) {
    addMatch(
      'custom_gateway_relay',
      24,
      '存在明显协议转译落差：原生 Anthropic output_config.format 通过，但 OpenAI Chat/Responses 的 json_schema 被网关丢弃',
    );
  }

  // Prompt cache discrepancy across protocols
  const anthCache = findProbe('anthropic.prompt_cache');
  const chatCache = findProbe('chat.prompt_cache');
  if (anthCache?.status === 'pass' && chatCache?.status === 'warn') {
    addMatch(
      'custom_gateway_relay',
      14,
      'Anthropic 原生 cache_control 命中高缓存，而 OpenAI 兼容层未自动映射缓存断点',
    );
  }

  // Missing Anthropic companion endpoint count_tokens
  const countTokens = findProbe('aux.anthropic_count_tokens');
  if (supported.has('anthropic_messages') && countTokens?.status === 'unsupported') {
    addMatch('custom_gateway_relay', 12, '未实现 Anthropic 官方伴随接口 POST /v1/messages/count_tokens');
    addMatch('aws_bedrock', 10, 'Bedrock 兼容代理常缺失 /v1/messages/count_tokens');
    addContra('anthropic_direct', 14, 'Anthropic 官方原生支持 /v1/messages/count_tokens');
  } else if (countTokens?.status === 'pass') {
    addMatch('anthropic_direct', 16, '完整支持 POST /v1/messages/count_tokens 伴随接口');
  }

  // Thinking Signature Integrity: confirms genuine Anthropic-signed backend (Direct / Bedrock / Vertex)
  const sigProbe = findProbe('anthropic.thinking_signature_integrity');
  const genuineAnthropicSig = sigProbe?.status === 'pass';

  // Model family alignment
  if (input.family === 'claude') {
    addContra('openai_direct', 30, `OpenAI 官方不提供 ${input.model}`);
    addContra('azure_openai', 20, `Azure OpenAI 标准通道不含 Claude 模型`);
    addContra('gemini_direct', 30, `Google AI Studio 不提供 Claude 模型`);
  } else if (input.family === 'gpt') {
    addContra('anthropic_direct', 30, `Anthropic 官方不提供 ${input.model}`);
    addContra('aws_bedrock', 25, `AWS Bedrock 不提供 OpenAI GPT 旗舰模型`);
    addContra('gemini_direct', 30, `Google AI Studio 不提供 GPT 模型`);
  } else if (input.family === 'gemini') {
    addContra('anthropic_direct', 30, `Anthropic 官方不提供 Gemini 模型`);
    addContra('openai_direct', 30, `OpenAI 官方不提供 Gemini 模型`);
    addContra('aws_bedrock', 30, `AWS Bedrock 不提供 Gemini 模型`);
  }

  // Discovery model catalog diversity
  const families = Object.keys(input.discovery?.families ?? {});
  if (families.length >= 2) {
    addMatch('custom_gateway_relay', 18, `目录聚合了多厂商模型家族 (${families.join(', ')})`);
    addMatch('openrouter', 14, `目录包含多厂商模型家族 (${families.join(', ')})`);
  }

  // Normalize positive scores into ranked candidates & calibrated confidence percentages
  const allAcc = Object.values(accMap);
  const scored = allAcc
    .map((a) => ({
      id: a.id,
      name: a.name,
      category: a.category,
      score: Math.max(0, Math.round(a.score)),
      matchedSignals: Array.from(a.matchedSignals),
      contradictingSignals: Array.from(a.contradictingSignals),
    }))
    .sort((a, b) => b.score - a.score);

  const positiveSum = scored.reduce((s, c) => s + c.score, 0);
  const candidates: ProviderFingerprintCandidate[] = scored.map((c) => ({
    ...c,
    confidencePct: positiveSum > 0 ? Math.round((c.score / positiveSum) * 1000) / 10 : 0,
  }));

  const primary = candidates[0];

  // Separate inference for underlying upstream channel behind a relay/aggregator
  let upstreamBackendGuess = '无法确定底层直连通道';
  if (primary?.category === 'first_party' || primary?.category === 'cloud_managed') {
    upstreamBackendGuess = `疑似直接对接 ${primary.name}`;
  } else if (input.family === 'claude') {
    if (anyIdStartsWith('msg_bdrk_') || /amazon-bedrock-invocationMetrics/i.test(combinedBodies)) {
      upstreamBackendGuess = '底层上游高度疑似 AWS Bedrock (msg_bdrk_* / Bedrock 指标)';
    } else if (anyIdStartsWith('msg_vrtx_')) {
      upstreamBackendGuess = '底层上游高度疑似 Google Cloud Vertex AI (msg_vrtx_*)';
    } else if (genuineAnthropicSig && anyIdStartsWith('msg_01')) {
      upstreamBackendGuess = '底层上游高度疑似正版 Anthropic 官方通道（msg_01* 且通过 Thinking 密码学签名篡改验证）';
    } else if (genuineAnthropicSig) {
      upstreamBackendGuess = '底层上游通过 Anthropic Thinking 签名篡改验证（正版 Claude 官方/云托管通道）';
    } else if (sigProbe?.status === 'fail') {
      upstreamBackendGuess = '⚠️ 底层上游未通过 Thinking 签名校验，疑似剥离思考块或非官方渠道';
    } else {
      upstreamBackendGuess = '疑似通过中转层路由至 Claude 上游通道（未观测到 Bedrock/Vertex 专有 ID 前缀）';
    }
  } else if (input.family === 'gpt') {
    if (/prompt_filter_results/.test(combinedBodies) || hasHeader('x-ms-region')) {
      upstreamBackendGuess = '底层上游疑似 Azure OpenAI（检测到内容安全审查字段/区域头）';
    } else if (supported.has('openai_responses')) {
      upstreamBackendGuess = '底层上游疑似 OpenAI 官方或 Azure AI Foundry（支持原生 Responses API）';
    } else {
      upstreamBackendGuess = '底层上游疑似 OpenAI 兼容通道';
    }
  } else if (input.family === 'gemini') {
    if (supported.has('gemini_native')) {
      upstreamBackendGuess = '底层上游疑似 Google Gemini Native / Vertex AI 原生通道';
    } else {
      upstreamBackendGuess = '底层上游通过 OpenAI 兼容适配层转发 Gemini';
    }
  }

  const keyEvidence: string[] = [];
  if (responseIds.size > 0) keyEvidence.push(`响应 ID 样本: ${Array.from(responseIds).slice(0, 3).join(', ')}`);
  const serverVals = headerValues('server');
  if (serverVals.length > 0) keyEvidence.push(`Server 头: ${serverVals.join(', ')}`);
  if (signalPaths.size > 0) keyEvidence.push(`取证路径: ${Array.from(signalPaths).slice(0, 4).join(', ')}`);
  if (supported.size > 0) keyEvidence.push(`开放协议面: ${Array.from(supported).join(', ')}`);

  return {
    primaryMatch: primary
      ? {
          id: primary.id,
          name: primary.name,
          category: primary.category,
          confidencePct: primary.confidencePct,
          summary: `${primary.name}（匹配度 ${primary.confidencePct}%）；${upstreamBackendGuess}`,
        }
      : {
          id: 'custom_gateway_relay',
          name: '未知通道',
          category: 'aggregator_relay',
          confidencePct: 0,
          summary: '特征样本不足，无法归类供应商通道',
        },
    upstreamBackendGuess,
    keyEvidence,
    candidates,
  };
}
