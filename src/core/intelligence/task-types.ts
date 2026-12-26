import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AntiDegradationCategory, AssertionResult } from '../types.js';

export interface BenchmarkTaskEvaluation {
  assertions: AssertionResult[];
  score: number; // 0..100
  passed?: boolean;
  diagnostic?: string;
}

export interface BenchmarkTaskSpec {
  id: string;
  name: string;
  category: AntiDegradationCategory;
  pillar: string;
  pillarLabel: string;
  sourceBenchmark: string;
  weight: number;
  isGuardTask: boolean;
  questionCount: number;
  /** Stable per-question assertion names in a batch, including rounds with no model answer. */
  questionIds?: string[];
  variantId: string;
  maxTokens: number;
  recommendedTimeoutMs?: number;
  idleTimeoutMs?: number;
  prompt: string;
  /** Reference ground truth payload (for deterministic unit self-testing and mock fixtures). */
  groundTruth?: unknown;
  evaluate: (text: string) => BenchmarkTaskEvaluation;
}

export function resolveDataDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Works both from src/core/intelligence (tsx) and dist/core/intelligence (compiled)
  return path.resolve(here, '../../../data');
}

export function extractFirstJsonObject(text: string): Record<string, unknown> | null {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(s);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  };

  let parsed = tryParse(trimmed);
  if (parsed) return parsed;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    parsed = tryParse(fenced[1].trim());
    if (parsed) return parsed;
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    parsed = tryParse(trimmed.slice(start, end + 1));
    if (parsed) return parsed;
  }
  return null;
}

export function sessionPrefix(sessionIndex: number, sessionId: string): string {
  return sessionIndex > 1 ? `[Independent Audit Session: ${sessionId} | Round #${sessionIndex}]\n` : '';
}

export function seededShuffle<T>(items: readonly T[], seedInput: number): T[] {
  const arr = [...items];
  let seed = (seedInput * 2654435761 + 1013904223) >>> 0;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
