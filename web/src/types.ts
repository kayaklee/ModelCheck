export type * from '../../src/core/types';

export interface HarnessInstallStatus {
  harness: 'claude' | 'agy' | 'codex';
  displayName: string;
  installed: boolean;
  binaryPath: string | null;
}

export interface HistorySummaryRow {
  id: string;
  createdAt: string;
  baseUrl: string;
  preset: string;
  status: string;
  durationMs: number;
  modelCount: number;
  models: string[];
  totalTokens: number;
  estimatedCostUsd: number;
  primaryVerdict?: string;
  primaryGrade?: string;
  primaryScore?: number;
}

export interface HealthInfo {
  status: string;
  version: string;
  bank: {
    dubiasModels: number;
    dubiasBuiltAt: string;
    tokenizerClasses: number;
    tokenizerProbes: number;
    modelTraceModels: number;
  };
}
