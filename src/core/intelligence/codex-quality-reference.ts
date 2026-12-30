import { readFileSync } from 'node:fs';
import path from 'node:path';
import { computeDistribution } from '../stats.js';
import type { AzureQualityReference, OpenAIQualityReference, QualityReferenceStats } from '../types.js';
import { resolveDataDir } from './task-types.js';

type Measurement = AzureQualityReference['samples'][number];
type GridMeasurement = Measurement & { question: string; actualAnswer: string };
type AzureSamples = Omit<AzureQualityReference, 'samples'> & { models: Record<string, Measurement[]> };
type DirectSamples = Pick<OpenAIQualityReference, 'source' | 'date' | 'effort'> & {
  models: Record<string, GridMeasurement[]>;
};

function summarize(rows: GridMeasurement[]): QualityReferenceStats {
  function stats(values: (number | undefined)[]) {
    // 部分短回答没有有效解码窗口，TPOT 需要单独计算样本数，不能补零。
    const { count, p50, p95 } = computeDistribution(values.filter((v): v is number => v !== undefined));
    return { count, p50, p95 };
  }
  return {
    reasoningTokens: stats(rows.map(s => s.reasoningTokens)),
    reasoningRatioPct: stats(rows.map(s => 100 * s.reasoningTokens / s.outputTokens)),
    summaryChars: stats(rows.map(s => s.summaryChars)),
    encryptedContentBytes: stats(rows.map(s => s.encryptedContentBytes)),
    latencyMs: stats(rows.map(s => s.latencyMs)),
    ttftMs: stats(rows.map(s => s.ttftMs)),
    tpotMs: stats(rows.map(s => s.tpotMs)),
  };
}

function directReferences() {
  const { source, date, effort, models } = JSON.parse(
    readFileSync(path.join(resolveDataDir(), 'codex_quality_openai_reference.json'), 'utf8'),
  ) as DirectSamples;
  const result = new Map<string, OpenAIQualityReference>();
  for (const [model, rows] of Object.entries(models)) {
    const questions = [...new Set(rows.map(s => s.question))].sort();
    result.set(model, {
      source, date, effort, model, sampleCount: rows.length, overall: summarize(rows),
      byQuestion: Object.fromEntries(questions.map(id => [id, summarize(rows.filter(s => s.question === id))])),
    });
  }
  return result;
}

let azureSamples: AzureSamples | undefined;
let direct: Map<string, OpenAIQualityReference> | undefined;

// 两种渠道的延迟和题目覆盖不同。按完整型号分别显示，任何一组都不能提供判分阈值。
export function qualityReferences(model: string) {
  const { models, ...metadata } = azureSamples ??= JSON.parse(
    readFileSync(path.join(resolveDataDir(), 'codex_quality_azure_reference.json'), 'utf8'),
  ) as AzureSamples;
  const azureReference = Object.hasOwn(models, model) ? { ...metadata, samples: models[model] } : undefined;
  direct ??= directReferences();
  return { azureReference, openaiReference: direct.get(model) };
}
