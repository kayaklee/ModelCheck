import { describe, expect, it } from 'vitest';
import { resolveEndpoints } from '../src/core/url-resolver.js';

describe('resolveEndpoints', () => {
  it('handles /api prefix without trailing /v1 (custom gateway style)', () => {
    const ep = resolveEndpoints('https://gateway.example.com/api');
    expect(ep.rootUrl).toBe('https://gateway.example.com/api');
    expect(ep.modelsListOpenAI).toBe('https://gateway.example.com/api/v1/models');
    expect(ep.chatCompletions).toBe('https://gateway.example.com/api/v1/chat/completions');
    expect(ep.responses).toBe('https://gateway.example.com/api/v1/responses');
    expect(ep.anthropicMessages).toBe('https://gateway.example.com/api/v1/messages');
    expect(ep.anthropicCountTokens).toBe('https://gateway.example.com/api/v1/messages/count_tokens');
    expect(ep.geminiGenerate('gemini-2.5-pro', false)).toBe(
      'https://gateway.example.com/api/v1beta/models/gemini-2.5-pro:generateContent',
    );
    expect(ep.geminiGenerate('gemini-2.5-pro', true)).toBe(
      'https://gateway.example.com/api/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
    );
  });

  it('handles trailing /v1 cleanly without duplicating /v1', () => {
    const ep = resolveEndpoints('https://api.openai.com/v1/');
    expect(ep.chatCompletions).toBe('https://api.openai.com/v1/chat/completions');
    expect(ep.responses).toBe('https://api.openai.com/v1/responses');
    expect(ep.anthropicMessages).toBe('https://api.openai.com/v1/messages');
    expect(ep.geminiGenerate('models/gemini-4-argon', false)).toBe(
      'https://api.openai.com/v1beta/models/gemini-4-argon:generateContent',
    );
  });

  it('strips full completion endpoint suffix when user pastes full URL', () => {
    const ep = resolveEndpoints('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    expect(ep.modelsListOpenAI).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/models');
    expect(ep.chatCompletions).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    expect(ep.anthropicMessages).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/messages');
  });

  it('rejects URLs containing embedded credentials', () => {
    expect(() => resolveEndpoints('https://user:pass@api.example.com/v1')).toThrow(/credentials/i);
  });
});
