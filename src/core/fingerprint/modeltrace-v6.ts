import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ModelTraceOpenSetSummary } from '../types.js';
import { matchExpectedBankModel } from './expected-model.js';

interface ModelTraceBank {
  models: { id: string; display_name: string; family?: string; family_name?: string; counts: number[] }[];
  v6_portable: unknown;
  calibration?: Record<string, { beta?: number; cv_accuracy?: number }>;
}

interface ModelTraceCoreModule {
  analyzeGlobalOutputs: (
    outputs: { text: string; expected_count: number }[],
    bank: ModelTraceBank,
    options?: { operating_point?: 'relaxed' | 'default' | 'strict' },
  ) => {
    prediction: string;
    prediction_name: string;
    probability: number;
    in_library_probability: number;
    decision: string;
    accepted_model: string | null;
    reject_reason: string | null;
    reject_reason_zh: string | null;
    unknown_probability: number;
    rival_dominance_ratio: number | null;
    unknown_dominance_ratio: number | null;
    decision_checks: { tau_abs: boolean; dom_rival: boolean; dom_u: boolean };
    results: {
      model: string;
      display_name: string;
      family: string;
      probability: number;
      in_library_probability: number;
    }[];
  };
}

let cachedBank: ModelTraceBank | undefined;
let cachedCore: ModelTraceCoreModule | undefined;

function resolveDataDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '../../../data');
}

function loadModelTraceBank(): ModelTraceBank {
  if (!cachedBank) {
    const file = path.join(resolveDataDir(), 'modeltrace_bank.json');
    cachedBank = JSON.parse(readFileSync(file, 'utf8')) as ModelTraceBank;
  }
  return cachedBank;
}

async function loadModelTraceCore(): Promise<ModelTraceCoreModule> {
  if (!cachedCore) {
    const corePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'modeltrace-core.js');
    cachedCore = (await import(pathToFileURL(corePath).href)) as unknown as ModelTraceCoreModule;
  }
  return cachedCore;
}

export async function analyzeWithModelTraceOpenSet(
  outputs: { text: string; expectedCount: number }[],
  claimedModel?: string,
): Promise<ModelTraceOpenSetSummary | undefined> {
  const bank = loadModelTraceBank();
  const core = await loadModelTraceCore();
  const expectedCategory = claimedModel
    ? matchExpectedBankModel(
        claimedModel,
        bank.models.map((m) => ({ id: m.id, displayName: m.display_name })),
      )
    : undefined;

  try {
    const raw = core.analyzeGlobalOutputs(
      outputs.map((o) => ({ text: o.text, expected_count: o.expectedCount })),
      bank,
      { operating_point: 'default' },
    );
    return {
      bankModelCount: bank.models.length,
      applicable: Boolean(expectedCategory),
      expectedCategory,
      decision: raw.decision,
      prediction: raw.prediction,
      predictionName: raw.prediction_name,
      acceptedModel: raw.accepted_model || null,
      probability: Math.round(raw.probability * 10000) / 10000,
      inLibraryProbability: Math.round(raw.in_library_probability * 10000) / 10000,
      unknownProbability: Math.round(raw.unknown_probability * 10000) / 10000,
      rejectReason: raw.reject_reason || null,
      rejectReasonZh: raw.reject_reason_zh || null,
      decisionChecks: {
        minimumProbability: raw.decision_checks.tau_abs,
        rivalDominance: raw.decision_checks.dom_rival,
        unknownDominance: raw.decision_checks.dom_u,
      },
      rivalDominanceRatio:
        typeof raw.rival_dominance_ratio === 'number' && Number.isFinite(raw.rival_dominance_ratio)
          ? Math.round(raw.rival_dominance_ratio * 100) / 100
          : null,
      unknownDominanceRatio:
        typeof raw.unknown_dominance_ratio === 'number' && Number.isFinite(raw.unknown_dominance_ratio)
          ? Math.round(raw.unknown_dominance_ratio * 100) / 100
          : null,
      topCandidates: raw.results.slice(0, 6).map((r) => ({
        model: r.model,
        displayName: r.display_name,
        family: r.family,
        probability: Math.round(r.probability * 10000) / 10000,
        inLibraryProbability: Math.round(r.in_library_probability * 10000) / 10000,
      })),
    };
  } catch {
    return undefined;
  }
}
