import type { ApiFormat } from './types.js';

export interface ResolvedEndpoints {
  /** Normalized root without trailing slash or version suffix, e.g. https://gateway.example.com/api */
  rootUrl: string;
  /** Normalized v1 prefix, e.g. https://gateway.example.com/api/v1 */
  v1Base: string;
  /** Normalized v1beta prefix, e.g. https://gateway.example.com/api/v1beta */
  v1BetaBase: string;
  modelsListOpenAI: string;
  modelsListGemini: string;
  modelRetrieve: (model: string) => string;
  chatCompletions: string;
  responses: string;
  responsesCompact: string;
  anthropicMessages: string;
  anthropicCountTokens: string;
  geminiGenerate: (model: string, stream: boolean) => string;
  geminiGenerateV1Fallback: (model: string, stream: boolean) => string;
  embeddings: string;
  imagesGenerations: string;
}

const KNOWN_ENDPOINT_SUFFIXES = [
  '/chat/completions',
  '/responses/compact',
  '/responses',
  '/messages/count_tokens',
  '/messages',
  '/embeddings',
  '/images/generations',
  '/models',
] as const;

export function normalizeBaseUrl(rawBaseUrl: string): URL {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) {
    throw new Error('Base URL is required.');
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`Invalid Base URL: ${rawBaseUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Base URL must use http:// or https://');
  }
  if (url.username || url.password) {
    throw new Error('Base URL must not embed credentials.');
  }
  url.hash = '';
  url.search = '';
  return url;
}

/**
 * Resolves all protocol endpoint URLs from any Base URL shape:
 * - https://gateway.example.com/api          -> /api/v1/chat/completions, /api/v1/messages, /api/v1/responses, /api/v1beta/models/{m}:generateContent
 * - https://api.openai.com/v1                -> /v1/chat/completions, /v1/responses, /v1/messages, /v1beta/models/{m}:generateContent
 * - https://dashscope.aliyuncs.com/compatible-mode/v1 -> /compatible-mode/v1/chat/completions
 * - https://api.anthropic.com                -> /v1/messages, /v1/models
 * - https://api.example.com/v1/chat/completions -> strips suffix to /v1
 */
export function resolveEndpoints(rawBaseUrl: string): ResolvedEndpoints {
  const url = normalizeBaseUrl(rawBaseUrl);
  let pathname = url.pathname.replace(/\/+$/, '');

  // Strip Gemini native method suffix if user passed a full Gemini generation URL
  pathname = pathname.replace(/\/models\/[^/]+:(?:generateContent|streamGenerateContent)$/i, '');

  // Strip any concrete completion/models endpoint suffix
  for (const suffix of KNOWN_ENDPOINT_SUFFIXES) {
    if (pathname.toLowerCase().endsWith(suffix)) {
      pathname = pathname.slice(0, -suffix.length);
      break;
    }
  }
  pathname = pathname.replace(/\/+$/, '');

  let rootPath = pathname;
  let v1Path: string;
  let v1BetaPath: string;

  if (/\/v1beta$/i.test(pathname)) {
    rootPath = pathname.slice(0, -'/v1beta'.length);
    v1Path = `${rootPath}/v1`;
    v1BetaPath = pathname;
  } else if (/\/v\d+(?:alpha|beta)?$/i.test(pathname)) {
    rootPath = pathname.replace(/\/v\d+(?:alpha|beta)?$/i, '');
    v1Path = pathname;
    v1BetaPath = `${rootPath}/v1beta`;
  } else {
    v1Path = `${pathname}/v1`;
    v1BetaPath = `${pathname}/v1beta`;
  }

  const origin = url.origin;
  const rootUrl = `${origin}${rootPath}`;
  const v1Base = `${origin}${v1Path}`;
  const v1BetaBase = `${origin}${v1BetaPath}`;

  const cleanGeminiModel = (model: string) => model.trim().replace(/^models\//, '');

  return {
    rootUrl,
    v1Base,
    v1BetaBase,
    modelsListOpenAI: `${v1Base}/models`,
    modelsListGemini: `${v1BetaBase}/models`,
    modelRetrieve: (model: string) => `${v1Base}/models/${encodeURIComponent(model)}`,
    chatCompletions: `${v1Base}/chat/completions`,
    responses: `${v1Base}/responses`,
    responsesCompact: `${v1Base}/responses/compact`,
    anthropicMessages: `${v1Base}/messages`,
    anthropicCountTokens: `${v1Base}/messages/count_tokens`,
    geminiGenerate: (model: string, stream: boolean) => {
      const id = cleanGeminiModel(model);
      const encoded = id.split('/').map(encodeURIComponent).join('/');
      return `${v1BetaBase}/models/${encoded}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
    },
    geminiGenerateV1Fallback: (model: string, stream: boolean) => {
      const id = cleanGeminiModel(model);
      const encoded = id.split('/').map(encodeURIComponent).join('/');
      return `${v1Base}/models/${encoded}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
    },
    embeddings: `${v1Base}/embeddings`,
    imagesGenerations: `${v1Base}/images/generations`,
  };
}

export function endpointForFormat(
  endpoints: ResolvedEndpoints,
  format: ApiFormat,
  model: string,
  stream: boolean,
): string {
  switch (format) {
    case 'openai':
      return endpoints.chatCompletions;
    case 'responses':
      return endpoints.responses;
    case 'anthropic':
      return endpoints.anthropicMessages;
    case 'gemini':
      return endpoints.geminiGenerate(model, stream);
    case 'harness':
      return endpoints.rootUrl;
  }
}
