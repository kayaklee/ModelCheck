import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getDefaultDbPath } from './paths.js';
import type { AuditReport } from './types.js';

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

export class AuditStorage {
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolved = dbPath ?? getDefaultDbPath();
    if (resolved !== ':memory:') {
      mkdirSync(path.dirname(resolved), { recursive: true });
    }
    this.db = new DatabaseSync(resolved);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS audit_runs (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        base_url TEXT NOT NULL,
        preset TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        model_count INTEGER NOT NULL,
        models_json TEXT NOT NULL,
        total_tokens INTEGER NOT NULL,
        estimated_cost_usd REAL NOT NULL,
        primary_verdict TEXT,
        primary_grade TEXT,
        primary_score INTEGER,
        report_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_runs_created ON audit_runs (created_at DESC);
    `);
  }

  saveReport(report: AuditReport): void {
    const firstModel = report.models[0];
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO audit_runs (
        id, created_at, base_url, preset, status, duration_ms,
        model_count, models_json, total_tokens, estimated_cost_usd,
        primary_verdict, primary_grade, primary_score, report_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      report.id,
      report.createdAt,
      report.baseUrl,
      report.preset,
      report.status,
      report.durationMs,
      report.models.length,
      JSON.stringify(report.models.map((m) => m.model)),
      report.totalUsage.totalTokens,
      report.totalUsage.estimatedCost.totalCostUsd,
      firstModel?.authenticity?.overallVerdict ?? null,
      firstModel?.overallGrade ?? null,
      firstModel?.overallScore ?? null,
      JSON.stringify(report),
    );
  }

  listHistory(limit = 30): HistorySummaryRow[] {
    const stmt = this.db.prepare(`
      SELECT id, created_at, base_url, preset, status, duration_ms,
             model_count, models_json, total_tokens, estimated_cost_usd,
             primary_verdict, primary_grade, primary_score
      FROM audit_runs
      ORDER BY created_at DESC
      LIMIT ?
    `);
    const rows = stmt.all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      createdAt: String(r.created_at),
      baseUrl: String(r.base_url),
      preset: String(r.preset),
      status: String(r.status),
      durationMs: Number(r.duration_ms),
      modelCount: Number(r.model_count),
      models: JSON.parse(String(r.models_json)) as string[],
      totalTokens: Number(r.total_tokens),
      estimatedCostUsd: Number(r.estimated_cost_usd),
      primaryVerdict: r.primary_verdict ? String(r.primary_verdict) : undefined,
      primaryGrade: r.primary_grade ? String(r.primary_grade) : undefined,
      primaryScore: r.primary_score !== null && r.primary_score !== undefined ? Number(r.primary_score) : undefined,
    }));
  }

  getReport(id: string): AuditReport | null {
    const stmt = this.db.prepare('SELECT report_json FROM audit_runs WHERE id = ?');
    const row = stmt.get(id) as { report_json?: string } | undefined;
    if (!row?.report_json) return null;
    return JSON.parse(row.report_json) as AuditReport;
  }

  deleteReport(id: string): boolean {
    const stmt = this.db.prepare('DELETE FROM audit_runs WHERE id = ?');
    const res = stmt.run(id);
    return Number(res.changes) > 0;
  }

  close(): void {
    this.db.close();
  }
}
