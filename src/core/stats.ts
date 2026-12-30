import type {
  BillingAuditSummary,
  CostEstimate,
  DistributionStats,
  NormalizedUsage,
  TokenReconciliationSample,
  UsageAccountingSummary,
} from './types.js';
import { pickText, type ReportLocale } from './locale.js';
import { estimateCost } from './pricing.js';

export function computeDistribution(rawValues: number[]): DistributionStats {
  const values = rawValues.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const n = values.length;
  if (n === 0) {
    return {
      count: 0,
      mean: null,
      min: null,
      max: null,
      p50: null,
      p90: null,
      p95: null,
      p99: null,
      stddev: null,
      values: [],
    };
  }
  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = sum / n;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const percentile = (q: number): number => {
    const idx = Math.max(0, Math.min(n - 1, Math.ceil(n * q) - 1));
    return round2(values[idx]);
  };
  return {
    count: n,
    mean: round2(mean),
    min: round2(values[0]),
    max: round2(values[n - 1]),
    p50: percentile(0.5),
    p90: percentile(0.9),
    p95: percentile(0.95),
    p99: percentile(0.99),
    stddev: round2(Math.sqrt(variance)),
    values: values.map(round2),
  };
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export function emptyUsage(): NormalizedUsage {
  return {
    inputTokens: 0,
    uncachedInputTokens: 0,
    outputTokens: 0,
    visibleOutputTokens: 0,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    reportedUsagePresent: false,
    estimatedInputTokens: 0,
    estimatedOutputTokens: 0,
  };
}

export function addUsage(target: NormalizedUsage, delta?: NormalizedUsage): NormalizedUsage {
  if (!delta) return target;
  target.inputTokens += delta.inputTokens;
  target.uncachedInputTokens += delta.uncachedInputTokens;
  target.outputTokens += delta.outputTokens;
  target.visibleOutputTokens += delta.visibleOutputTokens;
  target.reasoningTokens += delta.reasoningTokens;
  target.cacheReadTokens += delta.cacheReadTokens;
  target.cacheWriteTokens += delta.cacheWriteTokens;
  target.totalTokens += delta.totalTokens;
  target.estimatedInputTokens += delta.estimatedInputTokens;
  target.estimatedOutputTokens += delta.estimatedOutputTokens;
  if (delta.reportedUsagePresent) target.reportedUsagePresent = true;
  return target;
}

export interface UsageLedgerEntry {
  module: string;
  model: string;
  success: boolean;
  /** True when the request is pure text with no vision/PDF/tools/thinking overhead, suitable for strict billing reconciliation. */
  pureText?: boolean;
  /** Optional probe/sample label shown in the token reconciliation audit table. */
  label?: string;
  usage?: NormalizedUsage;
}

export function summarizeUsageLedger(
  entries: UsageLedgerEntry[],
  pricingModelHint?: string,
  locale: ReportLocale = 'zh',
): UsageAccountingSummary {
  let totalRequests = 0;
  let successfulRequests = 0;
  let failedRequests = 0;
  let requestsWithUsage = 0;

  let inputTokens = 0;
  let uncachedInputTokens = 0;
  let outputTokens = 0;
  let visibleOutputTokens = 0;
  let reasoningTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let totalTokens = 0;
  let estimatedInputTokens = 0;
  let estimatedOutputTokens = 0;

  const inputRatios: number[] = [];
  const outputRatios: number[] = [];
  const pureInputRatios: number[] = [];
  const pureOutputRatios: number[] = [];
  let arithmeticMismatchCount = 0;
  const candidateSamples: TokenReconciliationSample[] = [];
  const byModule: UsageAccountingSummary['byModule'] = {};

  let totalCostUsd = 0;
  let inputCostUsd = 0;
  let outputCostUsd = 0;
  let cacheReadCostUsd = 0;
  let cacheWriteCostUsd = 0;
  let anyPriced = false;
  let matchedPricingModel: string | undefined;

  for (const entry of entries) {
    totalRequests += 1;
    if (entry.success) successfulRequests += 1;
    else failedRequests += 1;

    const u = entry.usage;
    const bucket = (byModule[entry.module] ??= {
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    });
    bucket.requests += 1;

    if (!u) continue;
    if (u.reportedUsagePresent) requestsWithUsage += 1;
    inputTokens += u.inputTokens;
    uncachedInputTokens += u.uncachedInputTokens;
    outputTokens += u.outputTokens;
    visibleOutputTokens += u.visibleOutputTokens;
    reasoningTokens += u.reasoningTokens;
    cacheReadTokens += u.cacheReadTokens;
    cacheWriteTokens += u.cacheWriteTokens;
    totalTokens += u.totalTokens;
    estimatedInputTokens += u.estimatedInputTokens;
    estimatedOutputTokens += u.estimatedOutputTokens;
    if (typeof u.inputTokenRatio === 'number' && Number.isFinite(u.inputTokenRatio)) {
      inputRatios.push(u.inputTokenRatio);
    }
    if (typeof u.outputTokenRatio === 'number' && Number.isFinite(u.outputTokenRatio)) {
      outputRatios.push(u.outputTokenRatio);
    }
    if (u.totalArithmeticMatches === false) {
      arithmeticMismatchCount += 1;
    }

    const isPureText = Boolean(entry.pureText) && u.reportedUsagePresent && u.reasoningTokens === 0;
    if (isPureText) {
      if (u.estimatedInputTokens >= 25 && u.inputTokens > 0) {
        pureInputRatios.push(u.inputTokens / u.estimatedInputTokens);
      }
      if (u.estimatedOutputTokens >= 15 && u.visibleOutputTokens > 0) {
        pureOutputRatios.push(u.visibleOutputTokens / u.estimatedOutputTokens);
      }
    }
    if (u.reportedUsagePresent && (u.estimatedInputTokens >= 20 || u.estimatedOutputTokens >= 15)) {
      const inRatio = u.estimatedInputTokens >= 20 && u.inputTokens > 0 ? round2(u.inputTokens / u.estimatedInputTokens) : null;
      const outRatio = u.estimatedOutputTokens >= 15 && u.visibleOutputTokens > 0 ? round2(u.visibleOutputTokens / u.estimatedOutputTokens) : null;
      candidateSamples.push({
        label: entry.label || entry.module,
        module: entry.module,
        pureText: isPureText,
        estimatedInputTokens: u.estimatedInputTokens,
        reportedInputTokens: u.inputTokens,
        inputRatio: inRatio,
        inputDiffPct: inRatio !== null ? round2((inRatio - 1) * 100) : null,
        estimatedOutputTokens: u.estimatedOutputTokens,
        reportedOutputTokens: u.visibleOutputTokens,
        reportedReasoningTokens: u.reasoningTokens,
        outputRatio: outRatio,
        outputDiffPct: outRatio !== null ? round2((outRatio - 1) * 100) : null,
        arithmeticMatches: u.totalArithmeticMatches ?? null,
      });
    }

    bucket.inputTokens += u.inputTokens;
    bucket.outputTokens += u.outputTokens;
    bucket.reasoningTokens += u.reasoningTokens;
    bucket.cacheReadTokens += u.cacheReadTokens;
    bucket.cacheWriteTokens += u.cacheWriteTokens;
    bucket.totalTokens += u.totalTokens;

    const cost = estimateCost(entry.model || pricingModelHint || '', u);
    if (cost.priced) {
      anyPriced = true;
      matchedPricingModel ??= cost.pricingMatchedModel;
      inputCostUsd += cost.inputCostUsd;
      outputCostUsd += cost.outputCostUsd;
      cacheReadCostUsd += cost.cacheReadCostUsd;
      cacheWriteCostUsd += cost.cacheWriteCostUsd;
      totalCostUsd += cost.totalCostUsd;
      bucket.costUsd = round6(bucket.costUsd + cost.totalCostUsd);
    }
  }

  const estimatedCost: CostEstimate = {
    currency: 'USD',
    pricingMatchedModel: matchedPricingModel,
    inputCostUsd: round6(inputCostUsd),
    outputCostUsd: round6(outputCostUsd),
    cacheReadCostUsd: round6(cacheReadCostUsd),
    cacheWriteCostUsd: round6(cacheWriteCostUsd),
    totalCostUsd: round6(totalCostUsd),
    priced: anyPriced,
  };

  const meanOf = (arr: number[]) => (arr.length > 0 ? round2(arr.reduce((a, b) => a + b, 0) / arr.length) : null);
  const avgInputTokenRatio = meanOf(inputRatios);
  const avgOutputTokenRatio = meanOf(outputRatios);
  const pureTextInputRatio = meanOf(pureInputRatios);
  const pureTextOutputRatio = meanOf(pureOutputRatios);
  const pureTextInputDiffPct = pureTextInputRatio !== null ? round2((pureTextInputRatio - 1) * 100) : null;
  const pureTextOutputDiffPct = pureTextOutputRatio !== null ? round2((pureTextOutputRatio - 1) * 100) : null;
  const cacheHitRatioPct = inputTokens > 0 && cacheReadTokens > 0 ? round2((cacheReadTokens / inputTokens) * 100) : null;
  const usageReportingCoveragePct =
    successfulRequests > 0 ? round2((requestsWithUsage / successfulRequests) * 100) : 0;

  // Build billing integrity verdict & inflation warnings
  const billingWarnings: string[] = [];
  const pureSamples = candidateSamples.filter((s) => s.pureText);
  const pureCount = Math.max(pureInputRatios.length, pureOutputRatios.length, pureSamples.length);

  if (pureTextInputRatio !== null && pureTextInputRatio > 1.38) {
    billingWarnings.push(
      pickText(
        locale,
        `⚠️ 纯文本输入 Token 上报偏高：模型上报均值是本地自计的 ${pureTextInputRatio}x（+${pureTextInputDiffPct}%），疑似存在隐藏系统提示词开销或输入虚标。`,
        `⚠️ Pure-text input token reporting appears high: reported average is ${pureTextInputRatio}x (+${pureTextInputDiffPct}%) of local estimate (possible hidden system prompt overhead or input inflation).`,
      ),
    );
  } else if (pureTextInputRatio !== null && pureTextInputRatio < 0.65) {
    billingWarnings.push(
      pickText(
        locale,
        `⚠️ 纯文本输入 Token 上报偏低 (${pureTextInputRatio}x)：疑似服务端截断输入或计费口径异常。`,
        `⚠️ Pure-text input token reporting is unusually low (${pureTextInputRatio}x): possible server-side truncation or anomalous metering.`,
      ),
    );
  }

  if (pureTextOutputRatio !== null && pureTextOutputRatio > 1.4) {
    billingWarnings.push(
      pickText(
        locale,
        `⚠️ 纯文本输出 Token 上报偏高：上报可见输出是本地自计的 ${pureTextOutputRatio}x（+${pureTextOutputDiffPct}%），疑似包含未单列的隐藏推理 Token 或输出虚标。`,
        `⚠️ Pure-text output token reporting appears high: reported visible output is ${pureTextOutputRatio}x (+${pureTextOutputDiffPct}%) of local estimate (possible unseparated reasoning tokens or output inflation).`,
      ),
    );
  } else if (pureTextOutputRatio !== null && pureTextOutputRatio < 0.65) {
    billingWarnings.push(
      pickText(
        locale,
        `⚠️ 纯文本输出 Token 上报偏低 (${pureTextOutputRatio}x)，可能存在统计遗漏。`,
        `⚠️ Pure-text output token reporting is unusually low (${pureTextOutputRatio}x), indicating possible under-counting.`,
      ),
    );
  }

  if (arithmeticMismatchCount > 0) {
    billingWarnings.push(
      pickText(
        locale,
        `发现 ${arithmeticMismatchCount} 次响应的 total_tokens 与 input_tokens + output_tokens 不一致。`,
        `Detected ${arithmeticMismatchCount} response(s) where total_tokens != input_tokens + output_tokens.`,
      ),
    );
  }
  if (successfulRequests >= 3 && usageReportingCoveragePct < 80) {
    billingWarnings.push(
      pickText(
        locale,
        `Usage 字段上报覆盖率偏低 (${usageReportingCoveragePct}%)，部分接口未返回用量。`,
        `Usage reporting coverage is low (${usageReportingCoveragePct}%): some requests omitted usage telemetry.`,
      ),
    );
  }

  let verdict: BillingAuditSummary['verdict'] = 'insufficient_data';
  if (pureCount >= 2 || candidateSamples.length >= 3) {
    const inflated =
      (pureTextInputRatio !== null && pureTextInputRatio > 1.38) ||
      (pureTextOutputRatio !== null && pureTextOutputRatio > 1.4);
    const anomalous =
      (pureTextInputRatio !== null && pureTextInputRatio < 0.65) ||
      (pureTextOutputRatio !== null && pureTextOutputRatio < 0.65) ||
      arithmeticMismatchCount > 0 ||
      (successfulRequests >= 3 && usageReportingCoveragePct < 80);
    verdict = inflated ? 'suspected_inflation' : anomalous ? 'underreported_or_anomalous' : 'consistent';
  }

  // Keep up to 12 most informative samples (prefer pure-text largest samples first)
  const sortedSamples = [...candidateSamples]
    .sort((a, b) => {
      if (a.pureText !== b.pureText) return a.pureText ? -1 : 1;
      return (b.reportedInputTokens + b.reportedOutputTokens) - (a.reportedInputTokens + a.reportedOutputTokens);
    })
    .slice(0, 12);

  const billingAudit: BillingAuditSummary = {
    verdict,
    pureTextSampleCount: pureCount,
    pureTextInputRatio,
    pureTextOutputRatio,
    pureTextInputDiffPct,
    pureTextOutputDiffPct,
    overallInputRatio: avgInputTokenRatio,
    overallOutputRatio: avgOutputTokenRatio,
    arithmeticMismatchCount,
    warnings: billingWarnings,
    samples: sortedSamples,
  };

  return {
    totalRequests,
    successfulRequests,
    failedRequests,
    requestsWithUsage,
    usageReportingCoveragePct,
    inputTokens,
    uncachedInputTokens,
    outputTokens,
    visibleOutputTokens,
    reasoningTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    estimatedInputTokens,
    estimatedOutputTokens,
    avgInputTokenRatio,
    avgOutputTokenRatio,
    cacheHitRatioPct,
    estimatedCost,
    billingAudit,
    byModule,
  };
}

function round6(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}

export function gradeFromScore(score: number): 'A+' | 'A' | 'B' | 'C' | 'D' | 'F' {
  if (score >= 95) return 'A+';
  if (score >= 88) return 'A';
  if (score >= 78) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}
