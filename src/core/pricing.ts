import type { CostEstimate, NormalizedUsage } from './types.js';

export interface ModelPricingRule {
  pattern: RegExp;
  label: string;
  /** USD per 1M tokens */
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion: number;
  cacheWritePerMillion: number;
}

/**
 * Reference public list pricing (USD / 1M tokens) for audit cost estimation.
 * Covers Claude 4.5–5.5/Fable, GPT-4o/5/6, Gemini 2.5–4, DeepSeek, Qwen, GLM, Kimi, Grok, MiniMax.
 */
export const MODEL_PRICING_CATALOG: ModelPricingRule[] = [
  // Anthropic Claude
  { pattern: /claude[-._ ]?opus[-._ ]?(5|4\.?[678])/i, label: 'claude-opus', inputPerMillion: 15, outputPerMillion: 75, cacheReadPerMillion: 1.5, cacheWritePerMillion: 18.75 },
  { pattern: /claude[-._ ]?fable/i, label: 'claude-fable', inputPerMillion: 5, outputPerMillion: 25, cacheReadPerMillion: 0.5, cacheWritePerMillion: 6.25 },
  { pattern: /claude[-._ ]?sonnet/i, label: 'claude-sonnet', inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.3, cacheWritePerMillion: 3.75 },
  { pattern: /claude[-._ ]?haiku/i, label: 'claude-haiku', inputPerMillion: 1, outputPerMillion: 5, cacheReadPerMillion: 0.1, cacheWritePerMillion: 1.25 },
  // OpenAI GPT / o-series
  { pattern: /gpt[-._ ]?6(\.\d+)?[-._ ]?(astra|pro)/i, label: 'gpt-6-flagship', inputPerMillion: 5, outputPerMillion: 20, cacheReadPerMillion: 0.5, cacheWritePerMillion: 5 },
  { pattern: /gpt[-._ ]?6(\.\d+)?[-._ ]?(sol|terra|luna)/i, label: 'gpt-6-standard', inputPerMillion: 2.5, outputPerMillion: 10, cacheReadPerMillion: 0.25, cacheWritePerMillion: 2.5 },
  { pattern: /gpt[-._ ]?5(\.\d+)?/i, label: 'gpt-5', inputPerMillion: 2, outputPerMillion: 8, cacheReadPerMillion: 0.2, cacheWritePerMillion: 2 },
  { pattern: /gpt[-._ ]?4o[-._ ]?mini/i, label: 'gpt-4o-mini', inputPerMillion: 0.15, outputPerMillion: 0.6, cacheReadPerMillion: 0.075, cacheWritePerMillion: 0.15 },
  { pattern: /gpt[-._ ]?4o/i, label: 'gpt-4o', inputPerMillion: 2.5, outputPerMillion: 10, cacheReadPerMillion: 1.25, cacheWritePerMillion: 2.5 },
  { pattern: /\bo[134](-mini|-pro)?\b/i, label: 'openai-o-series', inputPerMillion: 2, outputPerMillion: 8, cacheReadPerMillion: 0.5, cacheWritePerMillion: 2 },
  // Google Gemini
  { pattern: /gemini[-._ ]?4[-._ ]?(neon|helium|argon|pro)/i, label: 'gemini-4-pro', inputPerMillion: 2, outputPerMillion: 12, cacheReadPerMillion: 0.2, cacheWritePerMillion: 2 },
  { pattern: /gemini[-._ ]?4[-._ ]?(carbon|hydrogen|flash)/i, label: 'gemini-4-flash', inputPerMillion: 0.3, outputPerMillion: 2.5, cacheReadPerMillion: 0.03, cacheWritePerMillion: 0.3 },
  { pattern: /gemini[-._ ]?(2\.5|3(\.\d+)?)[-._ ]?pro/i, label: 'gemini-pro', inputPerMillion: 1.25, outputPerMillion: 10, cacheReadPerMillion: 0.31, cacheWritePerMillion: 1.25 },
  { pattern: /gemini[-._ ]?(2\.5|3(\.\d+)?)[-._ ]?flash/i, label: 'gemini-flash', inputPerMillion: 0.15, outputPerMillion: 0.6, cacheReadPerMillion: 0.0375, cacheWritePerMillion: 0.15 },
  // DeepSeek / Qwen / GLM / Kimi / Grok / MiniMax
  { pattern: /deepseek/i, label: 'deepseek', inputPerMillion: 0.27, outputPerMillion: 1.1, cacheReadPerMillion: 0.07, cacheWritePerMillion: 0.27 },
  { pattern: /qwen.*max/i, label: 'qwen-max', inputPerMillion: 1.6, outputPerMillion: 6.4, cacheReadPerMillion: 0.4, cacheWritePerMillion: 1.6 },
  { pattern: /qwen/i, label: 'qwen', inputPerMillion: 0.3, outputPerMillion: 1.2, cacheReadPerMillion: 0.075, cacheWritePerMillion: 0.3 },
  { pattern: /glm[-._ ]?5/i, label: 'glm-5', inputPerMillion: 0.5, outputPerMillion: 2, cacheReadPerMillion: 0.1, cacheWritePerMillion: 0.5 },
  { pattern: /kimi/i, label: 'kimi', inputPerMillion: 0.6, outputPerMillion: 2.5, cacheReadPerMillion: 0.15, cacheWritePerMillion: 0.6 },
  { pattern: /grok/i, label: 'grok', inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.75, cacheWritePerMillion: 3 },
  { pattern: /minimax/i, label: 'minimax', inputPerMillion: 0.3, outputPerMillion: 1.2, cacheReadPerMillion: 0.05, cacheWritePerMillion: 0.3 },
];

export function matchPricingRule(model: string): ModelPricingRule | undefined {
  const clean = model.trim().toLowerCase().replace(/^.*\//, '');
  return MODEL_PRICING_CATALOG.find((rule) => rule.pattern.test(clean));
}

export function estimateCost(model: string, usage: NormalizedUsage): CostEstimate {
  const rule = matchPricingRule(model);
  if (!rule) {
    return {
      currency: 'USD',
      inputCostUsd: 0,
      outputCostUsd: 0,
      cacheReadCostUsd: 0,
      cacheWriteCostUsd: 0,
      totalCostUsd: 0,
      priced: false,
    };
  }
  const billableInput = Math.max(0, usage.uncachedInputTokens);
  const inputCostUsd = (billableInput / 1_000_000) * rule.inputPerMillion;
  const outputCostUsd = (usage.outputTokens / 1_000_000) * rule.outputPerMillion;
  const cacheReadCostUsd = (usage.cacheReadTokens / 1_000_000) * rule.cacheReadPerMillion;
  const cacheWriteCostUsd = (usage.cacheWriteTokens / 1_000_000) * rule.cacheWritePerMillion;
  const totalCostUsd = inputCostUsd + outputCostUsd + cacheReadCostUsd + cacheWriteCostUsd;
  return {
    currency: 'USD',
    pricingMatchedModel: rule.label,
    inputCostUsd: round6(inputCostUsd),
    outputCostUsd: round6(outputCostUsd),
    cacheReadCostUsd: round6(cacheReadCostUsd),
    cacheWriteCostUsd: round6(cacheWriteCostUsd),
    totalCostUsd: round6(totalCostUsd),
    priced: true,
  };
}

function round6(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}
