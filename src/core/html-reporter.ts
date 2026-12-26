import { detectSystemLocale, type ReportLocale } from './locale.js';
import type { AuditReport } from './types.js';

export interface HtmlReportOptions {
  locale?: ReportLocale;
  /** When true, renders the report fully expanded and formatted for A4 portrait PDF printing. */
  printMode?: boolean;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCssString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function safeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Generates a self-contained, zero-CDN interactive HTML report with full zh/en localization
 * and a dedicated A4 print-layout mode (`printMode: true`) where all tabs, collapsible blocks,
 * and assertions are expanded cleanly for PDF generation.
 */
export function formatInteractiveHtmlReport(report: AuditReport, options: HtmlReportOptions = {}): string {
  const locale: ReportLocale = options.locale ?? report.locale ?? detectSystemLocale();
  const printMode = Boolean(options.printMode);
  const titleModels =
    report.models.length === 1
      ? report.models[0].model
      : locale === 'zh'
        ? `${report.models.length} 个模型`
        : `${report.models.length} Models`;
  const embeddedData = safeJsonForScript(report);
  const docTitle =
    locale === 'zh'
      ? `ModelCheck 审计报告 · ${titleModels} (${report.id})`
      : `ModelCheck Audit Report · ${titleModels} (${report.id})`;
  const printHeaderLeft = locale === 'zh' ? 'ModelCheck · 大模型全维度质量审计报告' : 'ModelCheck · LLM Quality & Authenticity Audit Report';
  const printFooterLeft = `${report.baseUrl} · Run ${report.id}`;

  return `<!doctype html>
<html lang="${locale === 'zh' ? 'zh-CN' : 'en'}" data-theme="light" data-locale="${locale}" data-print-mode="${printMode ? '1' : '0'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(docTitle)}</title>
<style>
  :root {
    --bg: #080c14;
    --surface: #0f1623;
    --surface-2: #141d2e;
    --surface-hover: #1a253a;
    --border: #1e2a40;
    --border-strong: #2d3e5e;
    --fg: #eaf0fa;
    --fg-2: #b6c3d9;
    --muted: #7d8da8;
    --accent: #3b82f6;
    --accent-soft: rgba(59, 130, 246, 0.14);
    --ok: #22c55e;
    --ok-soft: rgba(34, 197, 94, 0.14);
    --warn: #f59e0b;
    --warn-soft: rgba(245, 158, 11, 0.14);
    --fail: #ef4444;
    --fail-soft: rgba(239, 68, 68, 0.14);
    --purple: #a855f7;
    --purple-soft: rgba(168, 85, 247, 0.15);
    --cyan: #06b6d4;
    --cyan-soft: rgba(6, 182, 212, 0.14);
    --muted-soft: rgba(148, 163, 184, 0.13);
    --shadow: 0 12px 32px rgba(0, 0, 0, 0.32);
    --radius: 12px;
    --mono: ui-monospace, SFMono-Regular, 'JetBrains Mono', Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
  }
  [data-theme="light"] {
    --bg: #f4f7fb;
    --surface: #ffffff;
    --surface-2: #f8fafd;
    --surface-hover: #eef3fa;
    --border: #dde4f0;
    --border-strong: #c2cee0;
    --fg: #0f172a;
    --fg-2: #334155;
    --muted: #64748b;
    --accent: #2563eb;
    --accent-soft: rgba(37, 99, 235, 0.1);
    --ok: #16a34a;
    --ok-soft: rgba(22, 163, 74, 0.11);
    --warn: #d97706;
    --warn-soft: rgba(217, 119, 6, 0.12);
    --fail: #dc2626;
    --fail-soft: rgba(220, 38, 38, 0.11);
    --purple: #7c3aed;
    --purple-soft: rgba(124, 58, 237, 0.11);
    --cyan: #0891b2;
    --cyan-soft: rgba(8, 145, 178, 0.11);
    --muted-soft: rgba(100, 116, 139, 0.11);
    --shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    font-family: var(--sans);
    background: var(--bg);
    color: var(--fg);
    line-height: 1.55;
    font-size: 14px;
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
  .nowrap { white-space: nowrap; word-break: keep-all; }
  .right { text-align: right; }
  .center { text-align: center; }
  .muted { color: var(--muted); }
  .small { font-size: 12px; }
  .xs { font-size: 11px; }

  /* Layout */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 40;
    backdrop-filter: blur(14px);
    background: color-mix(in srgb, var(--bg) 88%, transparent);
    border-bottom: 1px solid var(--border);
  }
  .topbar-inner {
    max-width: 1360px;
    margin: 0 auto;
    padding: 12px 24px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand { display: flex; align-items: center; gap: 11px; }
  .brand-icon {
    width: 34px; height: 34px; border-radius: 9px;
    background: linear-gradient(135deg, #2563eb, #06b6d4);
    display: flex; align-items: center; justify-content: center;
    color: #fff; font-weight: 800; font-size: 15px; flex-shrink: 0;
    box-shadow: 0 4px 12px rgba(37, 99, 235, 0.35);
  }
  .brand-title { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
  .brand-sub { font-size: 11px; color: var(--muted); }
  .nav-pills { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    padding: 6px 12px; border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg-2);
    font-size: 12px; font-weight: 500; line-height: 1.25;
    white-space: nowrap; word-break: keep-all; flex-shrink: 0;
    cursor: pointer;
    transition: background .15s, border-color .15s, color .15s;
  }
  .btn:hover { background: var(--surface-hover); border-color: var(--border-strong); color: var(--fg); text-decoration: none; }
  .btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  .btn-primary:hover { filter: brightness(1.08); color: #fff; }
  .btn-sm { padding: 5px 10px; font-size: 11.5px; border-radius: 7px; }

  .container { max-width: 1360px; margin: 0 auto; padding: 24px 24px 96px; }
  .section { margin-bottom: 28px; }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 20px;
    box-shadow: var(--shadow);
  }
  .subcard {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px 16px;
  }
  .section-head {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 12px; margin-bottom: 14px;
  }
  .section-title { font-size: 16px; font-weight: 700; margin: 0; display: flex; align-items: center; gap: 8px; }

  /* Print-only cover masthead */
  .print-masthead {
    display: none;
  }

  /* KPI Grid */
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
    gap: 12px;
    margin-bottom: 18px;
  }
  .kpi-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 11px;
    padding: 14px 16px;
  }
  .kpi-label { font-size: 11px; color: var(--muted); font-weight: 500; text-transform: uppercase; letter-spacing: 0.03em; }
  .kpi-val { font-size: 22px; font-weight: 700; margin: 4px 0 3px; line-height: 1.2; }
  .kpi-sub { font-size: 11px; color: var(--muted); }

  /* Pills & Badges */
  .pill {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 2px 8px; border-radius: 999px;
    font-size: 11px; font-weight: 600; white-space: nowrap;
  }
  .pill-ok { background: var(--ok-soft); color: var(--ok); }
  .pill-warn { background: var(--warn-soft); color: var(--warn); }
  .pill-fail { background: var(--fail-soft); color: var(--fail); }
  .pill-accent { background: var(--accent-soft); color: var(--accent); }
  .pill-purple { background: var(--purple-soft); color: var(--purple); }
  .pill-cyan { background: var(--cyan-soft); color: var(--cyan); }
  .pill-muted { background: var(--muted-soft); color: var(--muted); }

  .grade-badge {
    display: inline-flex; align-items: center; justify-content: center; gap: 4px;
    padding: 4px 10px; border-radius: 8px;
    font-size: 12.5px; font-weight: 700; line-height: 1.25;
    font-family: var(--mono);
    white-space: nowrap; word-break: keep-all; flex-shrink: 0;
  }
  .grade-A { background: var(--ok-soft); color: var(--ok); border: 1px solid color-mix(in srgb, var(--ok) 30%, transparent); }
  .grade-B { background: var(--accent-soft); color: var(--accent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
  .grade-C { background: var(--warn-soft); color: var(--warn); border: 1px solid color-mix(in srgb, var(--warn) 30%, transparent); }
  .grade-DF { background: var(--fail-soft); color: var(--fail); border: 1px solid color-mix(in srgb, var(--fail) 30%, transparent); }

  /* Alerts Banner */
  .callout-list { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
  .callout {
    display: flex; align-items: flex-start; gap: 10px;
    padding: 10px 14px; border-radius: 9px; font-size: 12.5px;
    border: 1px solid var(--border);
  }
  .callout-warn { background: var(--warn-soft); border-color: color-mix(in srgb, var(--warn) 35%, transparent); color: var(--fg); }
  .callout-fail { background: var(--fail-soft); border-color: color-mix(in srgb, var(--fail) 35%, transparent); color: var(--fg); }
  .callout-ok { background: var(--ok-soft); border-color: color-mix(in srgb, var(--ok) 35%, transparent); color: var(--fg); }

  /* AI Diagnostic Summary */
  .diag-box {
    margin-top: 14px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 11px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .diag-head {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
  }
  .diag-summary-text {
    font-size: 13.5px; line-height: 1.65; color: var(--fg); margin: 0;
  }
  .diag-highlights {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px;
  }
  .diag-highlight-card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 9px; padding: 10px 12px;
  }
  .diag-issue-list { display: flex; flex-direction: column; gap: 10px; }
  .diag-issue {
    background: var(--surface); border: 1px solid var(--border); border-left-width: 4px;
    border-radius: 9px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px;
  }
  .diag-issue.sev-critical { border-left-color: var(--fail); }
  .diag-issue.sev-high { border-left-color: #f97316; }
  .diag-issue.sev-medium { border-left-color: var(--warn); }
  .diag-issue.sev-low { border-left-color: var(--accent); }
  .diag-issue.sev-info { border-left-color: var(--muted); }
  .diag-issue-top {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  }
  .diag-issue-title { font-weight: 700; font-size: 13px; color: var(--fg); }
  .diag-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; margin-top: 2px;
  }
  .diag-field {
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 7px; padding: 7px 10px; font-size: 12px;
  }
  .diag-field-lbl { font-size: 10.5px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; margin-bottom: 2px; }
  .diag-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
  .diag-tag {
    font-family: var(--mono); font-size: 10.5px; padding: 1px 6px; border-radius: 5px;
    background: var(--muted-soft); color: var(--fg-2);
  }
  /* Layer 4 Score & Empirical Reference Benchmark Calibration Card */
  .deg-hero {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
    margin-bottom: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .deg-hero-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .deg-score-big {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-shrink: 0;
  }
  .deg-score-num {
    font-family: var(--mono);
    font-size: 28px;
    font-weight: 800;
    line-height: 1;
  }
  .deg-ruler-wrap {
    position: relative;
    padding: 20px 2px 16px;
  }
  .deg-ruler-track {
    position: relative;
    height: 10px;
    border-radius: 999px;
    overflow: hidden;
    display: flex;
    background: var(--border);
  }
  .deg-zone-weak { width: 38%; background: color-mix(in srgb, var(--fail) 35%, transparent); }
  .deg-zone-light { width: 17%; background: color-mix(in srgb, var(--warn) 38%, transparent); }
  .deg-zone-strong { width: 15%; background: color-mix(in srgb, var(--accent) 40%, transparent); }
  .deg-zone-frontier { width: 30%; background: color-mix(in srgb, var(--ok) 42%, transparent); }
  .deg-ruler-dot {
    position: absolute;
    top: 21px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--surface);
    border: 2px solid var(--muted);
    transform: translateX(-50%);
    z-index: 2;
  }
  .deg-ruler-dot.is-closest {
    border-color: var(--accent);
    background: var(--accent);
    width: 10px;
    height: 10px;
    top: 20px;
  }
  .deg-ruler-pin {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    z-index: 3;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .deg-ruler-pin-lbl {
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 800;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--accent);
    color: #fff;
    white-space: nowrap;
  }
  .deg-ruler-pin-stem {
    width: 2px;
    height: 13px;
    background: var(--accent);
  }
  .deg-ruler-ticks {
    display: flex;
    justify-content: space-between;
    font-family: var(--mono);
    font-size: 10px;
    color: var(--muted);
    margin-top: 4px;
  }
  .deg-ref-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .deg-ref-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--surface);
    font-family: var(--mono);
    font-size: 11px;
    color: var(--fg-2);
  }
  .deg-ref-chip.is-closest {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--fg);
    font-weight: 700;
  }
  .deg-ref-chip.is-current {
    border-color: var(--ok);
    background: var(--ok-soft);
    color: var(--ok);
    font-weight: 800;
  }
  .diag-recs {
    margin: 0; padding-left: 18px; font-size: 12.5px; color: var(--fg-2); line-height: 1.65;
  }

  /* Controls & Filters */
  .toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
  .search-input {
    background: var(--surface-2); border: 1px solid var(--border); color: var(--fg);
    border-radius: 8px; padding: 6px 11px; font-size: 12.5px; min-width: 220px; outline: none;
  }
  .search-input:focus { border-color: var(--accent); }
  .filter-group { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip {
    padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
    border: 1px solid var(--border); background: var(--surface-2); color: var(--fg-2); cursor: pointer;
  }
  .chip:hover { border-color: var(--border-strong); color: var(--fg); }
  .chip.active { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); font-weight: 600; }

  /* Tables */
  .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { padding: 9px 11px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
  tbody tr:last-child td { border-bottom: none; }
  th {
    background: var(--surface-2); color: var(--muted); font-weight: 600; font-size: 11.5px;
    white-space: nowrap; user-select: none;
  }
  th.sortable { cursor: pointer; }
  th.sortable:hover { color: var(--fg); }
  .summary-row { cursor: pointer; transition: background .12s; }
  .summary-row:hover { background: var(--surface-hover); }

  /* Protocol miniature pills inside summary table */
  .proto-dots { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
  .pdot { font-size: 10px; font-family: var(--mono); padding: 1px 5px; border-radius: 4px; font-weight: 600; white-space: nowrap; }
  .jump-col { white-space: nowrap; width: 1%; }

  /* Model Detail Card */
  .model-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    margin-bottom: 28px;
    box-shadow: var(--shadow);
    overflow: hidden;
    scroll-margin-top: 76px;
    transition: box-shadow .3s, border-color .3s;
  }
  .model-card.flash-highlight {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow);
  }
  .model-header {
    padding: 18px 22px;
    background: linear-gradient(180deg, var(--surface-2), var(--surface));
    border-bottom: 1px solid var(--border);
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px;
  }
  .model-title { font-size: 20px; font-weight: 700; margin: 0; font-family: var(--mono); display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .model-meta { font-size: 12px; color: var(--muted); margin-top: 4px; display: flex; flex-wrap: wrap; gap: 10px; }

  /* Tabs inside model card */
  .tabs-bar {
    display: flex; flex-wrap: wrap; gap: 4px;
    padding: 0 18px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-2);
  }
  .tab-btn {
    padding: 11px 14px; border: none; background: transparent; color: var(--muted);
    font-size: 12.5px; font-weight: 600; cursor: pointer;
    border-bottom: 2px solid transparent; transition: color .15s, border-color .15s;
    display: inline-flex; align-items: center; gap: 6px;
  }
  .tab-btn:hover { color: var(--fg); }
  .tab-btn.active { color: var(--accent); border-bottom-color: var(--accent); }
  .tab-panel { padding: 20px 22px; display: none; }
  .tab-panel.active { display: block; }
  .model-card.expand-all .tab-panel { display: block; border-top: 1px solid var(--border); }
  .model-card.expand-all .tab-panel:first-of-type { border-top: none; }
  .panel-banner-title {
    display: none; font-size: 13.5px; font-weight: 700; margin: 0 0 12px;
    color: var(--accent); border-left: 3.5px solid var(--accent); padding-left: 9px;
  }
  .model-card.expand-all .panel-banner-title { display: block; }

  /* Grid helpers inside panels */
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
  .stack { display: flex; flex-direction: column; gap: 14px; }

  /* Horizontal bar rows */
  .bar-row { display: grid; grid-template-columns: 190px 1fr 78px; align-items: center; gap: 10px; margin: 7px 0; font-size: 12px; }
  .bar-track { height: 9px; border-radius: 999px; background: var(--border); overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--accent), var(--cyan)); }
  .bar-fill-ok { background: linear-gradient(90deg, #16a34a, #22c55e); }
  .bar-fill-warn { background: linear-gradient(90deg, #d97706, #f59e0b); }
  .bar-fill-fail { background: linear-gradient(90deg, #dc2626, #ef4444); }

  /* Expandable probe rows */
  .probe-row { cursor: pointer; transition: background .1s; }
  .probe-row:hover { background: var(--surface-hover); }
  .probe-detail-row { display: none; background: var(--surface-2); }
  .probe-detail-row.open { display: table-row; }
  .evidence-box { padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
  .assertion-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; }
  .assertion-item {
    border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; background: var(--surface);
    font-size: 11.5px;
  }
  pre.code-pre {
    margin: 4px 0 0; padding: 10px 12px; border-radius: 8px;
    background: var(--bg); border: 1px solid var(--border);
    font-family: var(--mono); font-size: 11px; overflow-x: auto; max-height: 220px;
    white-space: pre-wrap; word-break: break-word; color: var(--fg-2);
  }

  /* Collapsible details */
  details.mc-details {
    border: 1px solid var(--border); border-radius: 10px; background: var(--surface); overflow: hidden;
  }
  details.mc-details > summary {
    padding: 13px 16px; cursor: pointer; font-weight: 600; font-size: 13.5px;
    background: var(--surface-2); list-style: none; display: flex; align-items: center; justify-content: space-between;
  }
  details.mc-details > summary::-webkit-details-marker { display: none; }
  .details-body { padding: 16px; }

  /* SVG Charts */
  .chart-box {
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px;
    padding: 14px 16px; position: relative;
  }
  .chart-title { font-size: 12.5px; font-weight: 600; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
  .chart-legend { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; color: var(--muted); }
  .legend-dot { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; vertical-align: middle; }
  .svg-wrap { width: 100%; overflow-x: auto; }
  .svg-chart { display: block; width: 100%; height: auto; }

  /* Tooltip */
  #mc-tooltip {
    position: fixed; z-index: 90; pointer-events: none; display: none;
    background: var(--surface); border: 1px solid var(--border-strong);
    color: var(--fg); padding: 8px 11px; border-radius: 8px;
    font-size: 11.5px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    max-width: 300px; line-height: 1.45;
  }

  /* Floating Back to Summary */
  #back-to-top {
    position: fixed; right: 22px; bottom: 22px; z-index: 50;
    padding: 9px 14px; border-radius: 999px;
    background: var(--accent); color: #fff; border: none; cursor: pointer;
    font-size: 12px; font-weight: 600; box-shadow: 0 8px 22px rgba(37, 99, 235, 0.4);
    opacity: 0; transform: translateY(12px); pointer-events: none; transition: opacity .2s, transform .2s;
  }
  #back-to-top.visible { opacity: 1; transform: translateY(0); pointer-events: auto; }

  @media (max-width: 720px) {
    .container { padding: 16px 12px 72px; }
    .topbar-inner { padding: 10px 12px; }
    .bar-row { grid-template-columns: 125px 1fr 62px; }
    .grid-2 { grid-template-columns: 1fr; }
  }

  /* ==================== A4 EDITORIAL PRINT / PDF LAYOUT ==================== */
  @page {
    size: A4 portrait;
    margin: 15mm 11mm 16mm 11mm;
    @top-left {
      content: "${escapeCssString(printHeaderLeft)}";
      font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif;
      font-size: 7.5pt;
      color: #64748b;
    }
    @top-right {
      content: "${escapeCssString(report.id)}";
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 7.5pt;
      color: #64748b;
    }
    @bottom-left {
      content: "${escapeCssString(printFooterLeft)}";
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 7.5pt;
      color: #64748b;
    }
    @bottom-right {
      content: counter(page) " / " counter(pages);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 8pt;
      font-weight: 600;
      color: #334155;
    }
  }
  @page :first {
    margin-top: 12mm;
    @top-left { content: none; }
    @top-right { content: none; }
  }

  html[data-print-mode="1"],
  html[data-print-mode="1"] body {
    background: #ffffff !important;
    color: #0f172a !important;
    font-size: 9pt !important;
    line-height: 1.45 !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html[data-print-mode="1"] .topbar,
  html[data-print-mode="1"] #back-to-top,
  html[data-print-mode="1"] #mc-tooltip,
  html[data-print-mode="1"] .toolbar,
  html[data-print-mode="1"] .tabs-bar,
  html[data-print-mode="1"] .no-print,
  html[data-print-mode="1"] .filter-group,
  html[data-print-mode="1"] .search-input,
  html[data-print-mode="1"] .jump-col {
    display: none !important;
  }
  html[data-print-mode="1"] .print-masthead {
    display: flex !important;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 14px 18px;
    margin-bottom: 14px;
    border-radius: 10px;
    background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 65%, #0369a1 100%) !important;
    color: #ffffff !important;
  }
  html[data-print-mode="1"] .container {
    max-width: 100% !important;
    padding: 0 !important;
  }
  html[data-print-mode="1"] .section {
    margin-bottom: 14px !important;
  }
  html[data-print-mode="1"] .card {
    box-shadow: none !important;
    border: 1px solid #cbd5e1 !important;
    border-radius: 8px !important;
    padding: 12px 14px !important;
    background: #ffffff !important;
  }
  html[data-print-mode="1"] .subcard {
    padding: 9px 11px !important;
    border-radius: 7px !important;
    border: 1px solid #dde4f0 !important;
    background: #f8fafd !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] .deg-hero {
    background: #ffffff !important;
    border: 1px solid #cbd5e1 !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] .deg-ref-chip {
    background: #f8fafc !important;
    border-color: #cbd5e1 !important;
  }
  html[data-print-mode="1"] .deg-ref-chip.is-closest {
    background: #eff6ff !important;
    border-color: #2563eb !important;
  }
  html[data-print-mode="1"] .deg-ref-chip.is-current {
    background: #ecfdf5 !important;
    border-color: #16a34a !important;
  }
  html[data-print-mode="1"] .kpi-grid {
    grid-template-columns: repeat(3, 1fr) !important;
    gap: 8px !important;
    margin-bottom: 12px !important;
  }
  html[data-print-mode="1"] .kpi-card {
    padding: 9px 11px !important;
    border-radius: 7px !important;
    border: 1px solid #dde4f0 !important;
    background: #f8fafd !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] .kpi-label { font-size: 7.5pt !important; }
  html[data-print-mode="1"] .kpi-val { font-size: 14pt !important; margin: 2px 0 !important; }
  html[data-print-mode="1"] .kpi-sub { font-size: 7.5pt !important; }

  html[data-print-mode="1"] .grid-4 {
    grid-template-columns: repeat(4, 1fr) !important;
    gap: 8px !important;
  }
  html[data-print-mode="1"] .grid-3 {
    grid-template-columns: repeat(3, 1fr) !important;
    gap: 8px !important;
  }
  html[data-print-mode="1"] .grid-2 {
    grid-template-columns: repeat(2, 1fr) !important;
    gap: 10px !important;
  }
  html[data-print-mode="1"] .grid-2.print-stack {
    grid-template-columns: 1fr !important;
    gap: 10px !important;
  }
  html[data-print-mode="1"] #model-summary-section > .card {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] .section-head {
    break-after: avoid !important;
    page-break-after: avoid !important;
    margin-bottom: 8px !important;
  }
  html[data-print-mode="1"] .stack { gap: 10px !important; }

  html[data-print-mode="1"] .model-card {
    box-shadow: none !important;
    border: 1px solid #cbd5e1 !important;
    border-radius: 8px !important;
    margin-bottom: 16px !important;
    overflow: visible !important;
    break-before: page;
    page-break-before: always;
  }
  html[data-print-mode="1"] .model-header {
    padding: 12px 14px !important;
    break-inside: avoid;
    break-after: avoid;
    page-break-after: avoid;
  }
  html[data-print-mode="1"] .model-title { font-size: 13.5pt !important; }
  html[data-print-mode="1"] .model-meta { font-size: 8pt !important; }
  html[data-print-mode="1"] .model-card .tab-panel {
    display: block !important;
    padding: 11px 14px !important;
    border-top: 1px solid #cbd5e1 !important;
  }
  html[data-print-mode="1"] .model-card .tab-panel:first-of-type { border-top: none !important; }
  html[data-print-mode="1"] .panel-banner-title {
    display: block !important;
    font-size: 10.5pt !important;
    margin: 0 0 8px !important;
    break-after: avoid;
    page-break-after: avoid;
  }
  html[data-print-mode="1"] .table-wrap {
    overflow: visible !important;
    border-radius: 6px !important;
    border: 1px solid #cbd5e1 !important;
  }
  html[data-print-mode="1"] table {
    width: 100% !important;
    font-size: 7.8pt !important;
    border-collapse: collapse !important;
  }
  html[data-print-mode="1"] thead { display: table-header-group !important; }
  html[data-print-mode="1"] tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] th,
  html[data-print-mode="1"] td {
    padding: 5px 6px !important;
    word-break: normal !important;
    overflow-wrap: break-word !important;
  }
  html[data-print-mode="1"] th {
    font-size: 7.4pt !important;
    white-space: nowrap !important;
    word-break: keep-all !important;
  }
  html[data-print-mode="1"] td.nowrap,
  html[data-print-mode="1"] td.right.mono,
  html[data-print-mode="1"] td.mono.right,
  html[data-print-mode="1"] .nowrap {
    white-space: nowrap !important;
    word-break: keep-all !important;
    overflow-wrap: normal !important;
  }
  html[data-print-mode="1"] .summary-table th {
    white-space: normal !important;
    word-break: keep-all !important;
  }
  html[data-print-mode="1"] .pill {
    font-size: 7pt !important;
    padding: 1.5px 6px !important;
    white-space: nowrap !important;
  }
  html[data-print-mode="1"] .grade-badge {
    font-size: 8.5pt !important;
    padding: 2px 7px !important;
    white-space: nowrap !important;
  }
  html[data-print-mode="1"] .pdot {
    font-size: 6.8pt !important;
    padding: 1px 4px !important;
    white-space: nowrap !important;
  }
  html[data-print-mode="1"] .evidence-box .mono,
  html[data-print-mode="1"] .assertion-item .mono {
    overflow-wrap: anywhere !important;
  }
  html[data-print-mode="1"] .bar-row { grid-template-columns: 130px 1fr 56px !important; gap: 6px !important; font-size: 7.8pt !important; margin: 4px 0 !important; }
  html[data-print-mode="1"] .chart-box {
    padding: 10px 12px !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] .svg-chart { max-height: 175px !important; }
  html[data-print-mode="1"] details.mc-details {
    overflow: visible !important;
    border: 1px solid #cbd5e1 !important;
    border-radius: 7px !important;
  }
  html[data-print-mode="1"] details.mc-details > summary {
    padding: 8px 11px !important;
    font-size: 9pt !important;
    break-after: avoid;
    page-break-after: avoid;
  }
  html[data-print-mode="1"] .details-body { padding: 10px 11px !important; }
  html[data-print-mode="1"] .probe-detail-row.print-open {
    display: table-row !important;
  }
  html[data-print-mode="1"] .evidence-box {
    padding: 8px 10px !important;
    gap: 6px !important;
  }
  html[data-print-mode="1"] .assertion-grid {
    grid-template-columns: repeat(3, 1fr) !important;
    gap: 5px !important;
  }
  html[data-print-mode="1"] .assertion-item {
    padding: 5px 7px !important;
    font-size: 7.3pt !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] pre.code-pre {
    max-height: none !important;
    font-size: 7pt !important;
    padding: 6px 8px !important;
    background: #f1f5f9 !important;
  }
  html[data-print-mode="1"] .callout {
    padding: 7px 10px !important;
    font-size: 8pt !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] .diag-box {
    padding: 10px 12px !important;
    gap: 8px !important;
    margin-top: 10px !important;
    border-radius: 7px !important;
    border: 1px solid #cbd5e1 !important;
    background: #f8fafd !important;
  }
  html[data-print-mode="1"] .diag-summary-text { font-size: 8.6pt !important; line-height: 1.5 !important; }
  html[data-print-mode="1"] .diag-highlights { grid-template-columns: repeat(2, 1fr) !important; gap: 7px !important; }
  html[data-print-mode="1"] .diag-highlight-card,
  html[data-print-mode="1"] .diag-issue {
    padding: 8px 10px !important;
    border-radius: 6px !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html[data-print-mode="1"] .diag-issue-title { font-size: 8.6pt !important; }
  html[data-print-mode="1"] .diag-grid { grid-template-columns: repeat(3, 1fr) !important; gap: 6px !important; }
  html[data-print-mode="1"] .diag-field { padding: 5px 7px !important; font-size: 7.5pt !important; }
  html[data-print-mode="1"] .diag-field-lbl { font-size: 6.8pt !important; }
  html[data-print-mode="1"] .diag-tag { font-size: 6.8pt !important; }
  html[data-print-mode="1"] .diag-recs { font-size: 7.8pt !important; line-height: 1.45 !important; }
  html[data-print-mode="1"] #detailed-reports > .section-head {
    display: none !important;
  }

  @media print {
    body {
      background: #ffffff !important;
      color: #0f172a !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .topbar, #back-to-top, #mc-tooltip, .toolbar, .tabs-bar, .no-print, .filter-group, .search-input, .jump-col {
      display: none !important;
    }
    .model-card .tab-panel { display: block !important; border-top: 1px solid #cbd5e1 !important; }
    .panel-banner-title { display: block !important; }
    .probe-detail-row.print-open { display: table-row !important; }
    .table-wrap { overflow: visible !important; }
    thead { display: table-header-group !important; }
    tr, .kpi-card, .subcard, .chart-box, .callout { break-inside: avoid; page-break-inside: avoid; }
  }
</style>
</head>
<body>
<div id="mc-tooltip"></div>

<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <div class="brand-icon">MC</div>
      <div>
        <div class="brand-title" id="brand-title"></div>
        <div class="brand-sub mono" id="top-meta-line">${escapeHtml(report.baseUrl)} · ${escapeHtml(report.id)} · ${escapeHtml(report.preset)}</div>
      </div>
    </div>
    <nav class="nav-pills" id="top-nav-pills"></nav>
  </div>
</header>

<main class="container" id="app-root">
  <noscript>
    <div class="card">${locale === 'zh' ? '请启用 JavaScript 以浏览交互式 ModelCheck 审计报告。' : 'Please enable JavaScript to view the interactive ModelCheck audit report.'}</div>
  </noscript>
</main>

<button type="button" id="back-to-top"></button>

<script id="mc-report-data" type="application/json">${embeddedData}</script>
<script>
(function () {
  'use strict';

  const report = JSON.parse(document.getElementById('mc-report-data').textContent);
  const root = document.getElementById('app-root');
  const tooltip = document.getElementById('mc-tooltip');
  const PRINT_MODE = document.documentElement.getAttribute('data-print-mode') === '1';
  let LANG = document.documentElement.getAttribute('data-locale') === 'en' ? 'en' : 'zh';

  const I18N = {
    zh: {
      brandTitle: 'ModelCheck · 大模型全维度质量审计报告',
      navOverview: '总览摘要',
      navTable: '模型对比表',
      navGateway: '目录与公共接口',
      navDetails: '各模型详情',
      expandAll: '展开全部视图',
      collapseTabs: '恢复标签视图',
      darkMode: '🌙 深色模式',
      lightMode: '🌓 浅色模式',
      langToggle: '🌐 English',
      backTop: '↑ 返回汇总表',
      execTitle: '全维度模型质量审计总览',
      targetEndpoint: '目标接口',
      targetHarness: '本地 Harness',
      preset: '预设',
      duration: '耗时',
      generatedAt: '生成时间',
      harnessEnvTitle: '本地 Harness 环境与登录认证预检',
      harnessAuthOk: '已登录认证',
      harnessAuthFail: '未认证',
      kpiModels: '审计模型数',
      kpiDiscovered: '已发现',
      kpiModelsSub: '覆盖真伪指纹 · 协议 · 性能 · 稳定性',
      kpiAuth: '模型真实性验证',
      kpiAuthOkSub: '未检出掺水或套壳异常',
      kpiAuthWarnSub: '个模型疑似异常',
      kpiCompat: '平均协议兼容分',
      kpiCompatSub: '跨 OpenAI / Responses / Anthropic / Gemini / Harness',
      kpiSla: 'API 稳定性 SLA',
      kpiStabScore: '平均稳定性得分',
      notRun: '未运行',
      notEnabled: '未启用',
      kpiPerf: '最佳流式性能',
      kpiFastestTtft: '最快 TTFT',
      kpiPeak: '峰值',
      kpiUsage: '本次总用量与估算费用',
      unpriced: '部分模型未定价',
      jumpLocate: '定位 ↓',
      allClear: '所有已测模型未发现高危真实性异常、严重协议故障或明显稳定性问题。',
      diagTitle: 'AI 问题诊断概要与根因分析',
      diagSrcAgent: '当前 Agent 深度分析',
      diagSrcModel: '被测模型自分析',
      diagSrcRule: '规则聚类兜底',
      diagRootCause: '根因分析',
      diagImpact: '业务影响',
      diagRec: '改进建议',
      diagAffected: '涉及项',
      diagKeyRecs: '优先行动建议',
      diagRecProto: '推荐协议',
      diagNoIssues: '本次检测未发现需处理的异常、失败或高风险告警，各维度表现健康。',
      diagRisk: { low: '低风险', medium: '中等风险', high: '较高风险', critical: '高危风险' },
      diagSeverity: { critical: '严重', high: '高危', medium: '中等', low: '轻微', info: '提示' },
      diagReadiness: { production_ready: '生产可用', usable_with_caveats: '谨慎使用', not_recommended: '不建议生产' },
      piTitle: 'Layer 3B · 远端额外提示词注入取证',
      piBareTokens: '裸请求输入 Token',
      piEstInjected: '估算注入开销',
      piCacheLeak: '极短请求缓存侧信道',
      piSysDiff: 'System Prompt 差值',
      piPhantomTools: '幽灵工具声明 (0 tools 发送)',
      piPersonaBleed: '第三方人设 / 壳层泄露',
      piExtraSummary: '模型自报额外指令摘要',
      piBadgeConfirmed: '🚨 确认提示词注入',
      piBadgeSuspected: '⚠️ 疑似提示词注入',
      piSysHonored: '正常生效',
      piSysDropped: '疑似覆盖/丢弃',
      piSysUntested: '未测',
      piVerdicts: {
        clean: '未检出注入 (CLEAN)',
        suspected: '疑似隐式注入 (SUSPECTED)',
        confirmed: '🚨 确认存在提示词注入',
        harness_expected: '本地 Harness 固有提示词',
        inconclusive: '证据不足',
        not_run: '未运行',
      },
      summaryTitle: '模型汇总对比表',
      modelsUnit: '模型',
      summaryHint: '点击任意行或「查看详情 ↓」可平滑跳转至下方对应模型的深度审计面板；点击表头可排序。',
      searchPlaceholder: '筛选模型 ID 或家族...',
      filterAll: '全部',
      filterAuthentic: '真模型可信',
      filterStable: 'API 稳定',
      filterIssues: '存在告警 / 失败',
      colModel: '模型 ID',
      colGrade: '综合评级',
      colAuth: '真实性与防降智',
      colProto: '多协议 / 能力兼容',
      colSla: 'API 稳定性 (SLA)',
      colPerf: '首 Token / 单 Token / 吞吐',
      colUsage: '用量与费用',
      colJump: '跳转',
      noMatch: '没有匹配当前筛选条件的模型。',
      mainProto: '主协议',
      antiDegShort: '防降智',
      suspected: '疑似',
      silentDropBadge: '🚨 静默丢图/附件',
      burstDegrade: '并发退化',
      stall: '卡顿',
      fails: '失败',
      scoreSuffix: '分',
      viewDetails: '查看详情 ↓',
      expected: '期望',
      actual: '实际',
      reqPayload: '请求报文 (已脱敏)',
      resExcerpt: '响应摘录',
      catalogTitle: '发现的模型目录',
      clickExpand: '点击展开 / 折叠 ▾',
      discoveredModelsFmt: '发现 {n} 个模型',
      catalogSearch: '搜索目录中的模型 ID / 名称 / 家族...',
      colDisplayName: '显示名称',
      colFamily: '家族',
      colBank: '指纹库',
      colExpectedClass: '预期归类',
      colRunStatus: '本次状态',
      inBank: '已收录',
      notInBank: '未收录',
      auditedJump: '已测 · 跳转 ↓',
      notSelected: '未选测',
      auxTitle: '网关公共接口与鉴权边界探测',
      clickRaw: '点击展开查看原始请求/响应 ▾',
      colProbe: '探针',
      colStatus: '状态',
      colLatency: '耗时',
      colDiag: '诊断摘要',
      detailedTitle: '各模型深度审计报告',
      familyLabel: '家族',
      auditDuration: '审计耗时',
      totalConsumed: '总消耗',
      cardExpand: '全部展开',
      cardRestore: '恢复标签页',
      tabAuth: '🔍 真实性与防降智',
      tabProto: '🧩 协议与能力矩阵',
      tabStab: '⚡ 稳定性与并发压测',
      tabBoundary: '🧱 边界与长上下文',
      tabPerf: '⏱ 首 Token / 单 Token 性能',
      tabUsage: '⚖️ 用量统计与对账',
      sec1: '一、真实性与防降智分析',
      sec2: '二、协议 / 能力兼容矩阵 · 供应商特征画像 · 跨协议多模态防丢图',
      sec3: '三、API 稳定性与并发压测',
      sec4: '四、极限边界与超长上下文防截断',
      sec5: '五、流式首 Token / 单 Token 性能',
      sec6: '六、用量统计与本地自计双向对账',
      authDisabled: '本次审计未启用真实性与防降智检测模块。',
      auth4Layer: '4 维交叉真实性判定',
      confidenceIndex: '综合可信指数',
      layer1Title: 'Layer 1 · Dubias 84 模型行为指纹',
      expectedClass: '预期类',
      validSamples: '有效样本',
      mtOpenSetTitle: 'ModelTrace v6 开集检验 (22 模型库)',
      unknownProb: '未知/库外概率',
      layer2Title: 'Layer 2 · 自适应贝叶斯分词器探针',
      tokResult: '识别结果',
      proprietaryTok: '专有/非开源分词器',
      tokBaseline: '首尾基线 Token',
      tokDrift: '基线漂移',
      tokStable: '(稳定)',
      tokOverhead: '估算隐式系统提示注入开销',
      tokSkippedHint: '标准/深度 HTTP API 模式下运行以检测真实分词器与隐藏 Prompt 开销（本地 Harness 模式自动跳过）。',
      layer3Title: 'Layer 3 · 协议与密码学签名取证',
      echoedModel: '回传模型 ID',
      consistent: '一致',
      differs: '存在差异',
      sigForensics: 'Thinking 签名篡改取证',
      thinkingReplay: 'Thinking 回放计量',
      bufferingAlerts: '代理伪流式缓冲告警',
      timesUnit: '次',
      layer4Title: 'Layer 4 · 权威基准能力分级与防降智评估 (程序化判分)',
      degTierLabels: {
        frontier: '旗舰档位 Frontier',
        strong: '强力中杯 Strong',
        lightweight: '轻量档位 Lightweight',
        degraded_or_weak: '疑似降智 / 弱模型',
      },
      degPillarTitle: 'MECE 能力维度拆解',
      degWeight: '权重',
      degSourceCol: '权威基准来源',
      degScoreLabel: '综合能力评分',
      degBenchRefTitle: '参考模型（{n} 条实测参考分）',
      degCurrentBadge: '当前模型',
      degClosestTag: '最接近',
      degZoneWeak: '0–38 弱模/降智',
      degZoneLight: '38–55 轻量',
      degZoneStrong: '55–70 强力中杯',
      degZoneFrontier: '70–100 旗舰',
      degSessionProb: 'Session 降智概率',
      degTaskFailRate: '任务级失效率',
      degScoreSpread: '跨 Session 得分稳定性',
      degSessionsOverview: '各独立 Session 结果',
      degIntermittentBadge: '🚨 疑似间歇性/混合池降智',
      degStableAcross: '跨 Session 稳定',
      degPassRate: '多轮通过率',
      degScoreRange: '均分 / 区间',
      degSessionCol: 'Session',
      degProbShort: '降智率',
      colTask: '评测任务',
      colScore: '得分',
      colReasoning: '思考链',
      hasReasoning: '含思考',
      modelOutputExcerpt: '模型输出节选',
      protoDisabled: '本次审计未启用协议/能力兼容检测模块。',
      providerFpTitle: '🌐 上游供应商协议特征画像',
      expandMoreProviders: '展开其余 {n} 个供应商画像（共 {t} 项） ▾',
      mmTitle: '◈ 跨协议多模态与附件矩阵 (防 HTTP 200 静默丢图)',
      mmSilentDrop: '检出静默丢附件!',
      mmInconsistent: '跨协议能力不一致',
      mmClean: '无静默丢图',
      mmPass: 'PASS 真实识别',
      mmSilentPill: '🚨 200 静默丢附件',
      mmUnsup: '显式不支持(4xx)',
      mmSkip: '未测',
      colSurface: '协议面',
      colSingleOcr: '单图 OCR',
      colMultiImg: '多图顺序',
      colPdf: 'PDF 附件',
      unsupported: '不支持',
      allProbes: '全部探针',
      onlyFail: '仅看 FAIL',
      onlyWarn: '仅看 WARN',
      onlyPass: '仅看 PASS',
      onlyUnsup: '不支持 / 跳过',
      colCategory: '类别',
      stabDisabled: '本次审计未启用稳定性与并发压测模块。',
      stabTitle: 'API 稳定性与并发压测评估',
      protoLabel: '协议',
      seqWord: '串行',
      burstWord: '并发',
      stabClean: '✓ 串行与并发波次均保持高可用，未触发 429 限流、5xx 故障、断流或动态切流。',
      slaAvail: '可用率 SLA',
      stabScoreLbl: '稳定性得分',
      seqVsBurstTtft: '串行 vs 并发 TTFT P50',
      seqVsBurstTpot: '串行 vs 并发 TPOT P50',
      degradeRatio: '退化倍数',
      jitterCv: '抖动 CV',
      burstAgg: '并发聚合',
      errRateStats: '错误与限流统计',
      timeoutWord: '超时',
      maxStreak: '最长连败',
      dropEmpty: '断流/空响',
      stallRouting: '流式卡顿与路由一致性',
      maxStall: '最大卡顿',
      routingDrift: '检测到动态切流!',
      modelStable: '回传模型稳定',
      stabChartTitle: '多波次稳定性延迟时序图 (ms)',
      legSeqTtft: '串行 TTFT',
      legSeqDec: '串行解码',
      legBurstTtft: '并发 TTFT',
      legBurstDec: '并发解码',
      legFail: '失败/异常',
      colPhase: '阶段 / 波次',
      colTotalMs: '总耗时',
      colMaxStall: '最大卡顿',
      colEchoModel: '回传模型',
      colNotes: '备注 / 错误',
      seqBaseline: '串行基线',
      buffered: '代理缓冲',
      cleanStream: '完整流式',
      bndDisabled: '本次审计未启用边界与超长上下文防截断模块。',
      bndTitle: '极限边界与超长上下文防截断评估',
      bndClean: '✓ 超长上下文三段针召回、主动超时恢复、输出截断信号及 Unicode 转义边界全部正常。',
      bndRobustness: '边界健壮度',
      bndVerifiedCtx: '实测已验证上下文',
      bndSilentTrunc: '🚨 疑似暗中截断!',
      bndNoTrunc: '未发现静默截断',
      bndTimeoutRec: '主动超时断连恢复',
      bndTimeoutSub: '主动超时后即时恢复',
      bndOutTrunc: '输出截断 finish_reason',
      bndOutTruncSub: '准确上报 length / max_tokens',
      bndUnicode: 'Unicode / 转义边界',
      bndUnicodeSub: '反斜杠 / Emoji / 代码块无损',
      colCtxTier: '超长上下文档位',
      colEstIn: '估算发送 In',
      colRepIn: '上报 In',
      colRatio: '比值',
      colHead: '头(5%)',
      colMid: '中(50%)',
      colTail: '尾(95%)',
      colBndProbe: '边界探针',
      perfDisabled: '本次审计未启用流式性能基准测试。',
      perfTtftCard: 'TTFT P50 (首可见 Token)',
      perfTpotCard: 'TPOT P50 (单 Token 耗时)',
      perfTpsCard: 'Output TPS (生成速度)',
      perfRateCard: '样本成功率 & 流式健康',
      meanLbl: '均值',
      successLbl: '成功',
      bufferWarnLbl: '缓冲告警',
      perfLatChart: '样本延迟拆解 (TTFT + Decode, ms)',
      perfTpsChart: '样本生成吞吐 (Output TPS, tok/s)',
      colPerfMetric: '性能指标',
      colProfile: '负载类型',
      usageEmpty: '无用量数据。',
      usageTotalCard: '总 Token 消耗',
      requestsLbl: '请求',
      usageInCard: '输入 Token 细分',
      cacheReadLbl: '缓存读',
      cacheWriteLbl: '写',
      usageOutCard: '输出 / 思考 Token',
      visibleLbl: '可见',
      reasoningLbl: '思考',
      usageCostCard: '估算费用 & 上报覆盖',
      usageCovLbl: 'Usage 上报率',
      billingTitle: '⚖️ 本地自计 vs 模型上报 Token 双向对账 (防虚标计费)',
      billingInRatio: '纯文本 Input 上报/自计比',
      billingOutRatio: '纯文本 Output 上报/自计比',
      billingDiff: '偏差',
      billingSamples: '纯文本对账样本数',
      billingCleanSub: '已剔除图片与思考块干扰',
      billingArith: 'total == in + out 校核',
      billingArithOk: '全部一致',
      billingArithBad: '次异常',
      billingArithSub: '算术一致性审计',
      billingCleanMsg: '✓ 纯文本输入与输出 Token 上报值均在本地 BPE 自计合理区间内，未发现虚标。',
      colReconReq: '对账采样请求',
      colScope: '口径',
      pureText: '纯文本',
      nonPureText: '含多模态/思考',
      colLocalIn: '本地估 In',
      colLocalOut: '本地估 Out',
      colRepVisOut: '上报可见 Out',
      colInRatio: 'In 比值',
      colOutRatio: 'Out 比值',
      usageModChart: '各模块 Token 消耗分布',
      colModule: '审计模块',
      colReqCount: '请求数',
      colEstCost: '估算费用 (USD)',
      verdicts: {
        verified_authentic: '高度可信 · 真模型无掺水',
        likely_authentic: '大概率真实模型',
        suspected_mismatch: '疑似不一致 / 存在降智风险',
        likely_spoofed: '高度疑似套壳 / 冒充模型',
        uncertain: '证据不足 / 结论待定',
        unregistered: '指纹库未收录 (仅协议与能力检验)',
        not_run: '未执行',
      },
      stability: {
        rock_solid: '极稳定 (Rock Solid)',
        stable: '稳定 (Stable)',
        degraded: '轻度退化 / 抖动',
        unstable: '不稳定 / 易出错',
      },
      billingVerdicts: {
        consistent: '计量一致 · 未发现虚标',
        suspected_inflation: '⚠️ 疑似 Token 虚标 / 多计费',
        underreported_or_anomalous: '计量存在偏差 / 上报缺失',
        insufficient_data: '纯文本样本不足',
      },
      perfLabels: {
        ttfb: 'TTFB (首字节到达)',
        firstReasoning: 'First Reasoning (首思考 Token)',
        ttft: 'TTFT (首可见输出 Token)',
        tpot: 'TPOT (平均单 Token 解码耗时)',
        tps: 'Output TPS (解码吞吐速度)',
        itl: 'ITL P95 (分片间隔抖动)',
        total: 'Total Latency (端到端总耗时)',
      },
    },
    en: {
      brandTitle: 'ModelCheck · LLM Quality & Authenticity Audit Report',
      navOverview: 'Overview',
      navTable: 'Comparison',
      navGateway: 'Catalog & Aux',
      navDetails: 'Model Details',
      expandAll: 'Expand All',
      collapseTabs: 'Tab View',
      darkMode: '🌙 Dark',
      lightMode: '🌓 Light',
      langToggle: '🌐 中文',
      backTop: '↑ Back to Summary',
      execTitle: 'Executive Model Quality Audit Overview',
      targetEndpoint: 'Target Endpoint',
      targetHarness: 'Local Harness',
      preset: 'Preset',
      duration: 'Duration',
      generatedAt: 'Generated',
      harnessEnvTitle: 'Local Harness Environment & Authentication Pre-flight',
      harnessAuthOk: 'Authenticated',
      harnessAuthFail: 'Not Authenticated',
      kpiModels: 'Models Audited',
      kpiDiscovered: 'discovered',
      kpiModelsSub: 'Authenticity · Protocol · Perf · Stability',
      kpiAuth: 'Authenticity Verification',
      kpiAuthOkSub: 'No spoofing or degradation anomalies',
      kpiAuthWarnSub: 'model(s) flagged',
      kpiCompat: 'Avg Compatibility',
      kpiCompatSub: 'OpenAI / Responses / Anthropic / Gemini / Harness',
      kpiSla: 'API Stability SLA',
      kpiStabScore: 'Avg stability score',
      notRun: 'Not run',
      notEnabled: 'Disabled',
      kpiPerf: 'Best Streaming Perf',
      kpiFastestTtft: 'Fastest TTFT',
      kpiPeak: 'Peak',
      kpiUsage: 'Total Usage & Est. Cost',
      unpriced: 'Unpriced model(s)',
      jumpLocate: 'Inspect ↓',
      allClear: 'No critical authenticity anomalies, major protocol failures, or severe stability issues were detected.',
      diagTitle: 'AI Diagnostic Overview & Root-Cause Analysis',
      diagSrcAgent: 'Agent Analysis (Skill)',
      diagSrcModel: 'Audited Model Self-Analysis',
      diagSrcRule: 'Rule-Based Fallback',
      diagRootCause: 'Root Cause',
      diagImpact: 'Impact',
      diagRec: 'Recommendation',
      diagAffected: 'Affected',
      diagKeyRecs: 'Priority Recommendations',
      diagRecProto: 'Recommended Protocol',
      diagNoIssues: 'No actionable failures, warnings, or risk anomalies were detected across audited dimensions.',
      diagRisk: { low: 'LOW RISK', medium: 'MEDIUM RISK', high: 'HIGH RISK', critical: 'CRITICAL RISK' },
      diagSeverity: { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', low: 'LOW', info: 'INFO' },
      diagReadiness: { production_ready: 'Production Ready', usable_with_caveats: 'Usable w/ Caveats', not_recommended: 'Not Recommended' },
      piTitle: 'Layer 3B · Remote Extra Prompt Injection Forensics',
      piBareTokens: 'Bare Input Tokens',
      piEstInjected: 'Est. Injected Overhead',
      piCacheLeak: 'Tiny-Prompt Cache Side-Channel',
      piSysDiff: 'System Prompt Diff',
      piPhantomTools: 'Phantom Tools (0 Sent)',
      piPersonaBleed: 'Persona / Wrapper Bleed',
      piExtraSummary: 'Model-Reported Extra Instructions',
      piBadgeConfirmed: '🚨 Prompt Injected',
      piBadgeSuspected: '⚠️ Suspected Injection',
      piSysHonored: 'Honored',
      piSysDropped: 'Overridden/Dropped',
      piSysUntested: 'Untested',
      piVerdicts: {
        clean: 'Clean (No Injection)',
        suspected: 'Suspected Injection',
        confirmed: '🚨 Confirmed Prompt Injection',
        harness_expected: 'Local Harness (Expected)',
        inconclusive: 'Inconclusive',
        not_run: 'Not Run',
      },
      summaryTitle: 'Multi-Model Comparison Summary',
      modelsUnit: 'Models',
      summaryHint: 'Click any row or "Details ↓" to jump smoothly to that model card; click headers to sort.',
      searchPlaceholder: 'Filter by model ID or family...',
      filterAll: 'All',
      filterAuthentic: 'Authentic',
      filterStable: 'Stable SLA',
      filterIssues: 'Warnings / Failures',
      colModel: 'Model ID',
      colGrade: 'Grade',
      colAuth: 'Authenticity & Capability',
      colProto: 'Protocol / Capability',
      colSla: 'Stability (SLA)',
      colPerf: 'TTFT / TPOT / TPS',
      colUsage: 'Usage & Cost',
      colJump: 'Jump',
      noMatch: 'No models match the active filter.',
      mainProto: 'Protocol',
      antiDegShort: 'Anti-Deg',
      suspected: 'Suspected',
      silentDropBadge: '🚨 Silent Media Drop',
      burstDegrade: 'Burst',
      stall: 'Stall',
      fails: 'Fails',
      scoreSuffix: ' pts',
      viewDetails: 'Details ↓',
      expected: 'Expected',
      actual: 'Actual',
      reqPayload: 'Request Payload (Redacted)',
      resExcerpt: 'Response Excerpt',
      catalogTitle: 'Discovered Model Catalog',
      clickExpand: 'Click to toggle ▾',
      discoveredModelsFmt: '{n} model(s) discovered',
      catalogSearch: 'Search catalog by ID, name, or family...',
      colDisplayName: 'Display Name',
      colFamily: 'Family',
      colBank: 'Ref Bank',
      colExpectedClass: 'Expected Class',
      colRunStatus: 'Audit Status',
      inBank: 'In Bank',
      notInBank: 'Unlisted',
      auditedJump: 'Audited ↓',
      notSelected: 'Skipped',
      auxTitle: 'Gateway Auxiliary & Auth Boundary Probes',
      clickRaw: 'Click to expand raw evidence ▾',
      colProbe: 'Probe',
      colStatus: 'Status',
      colLatency: 'Latency',
      colDiag: 'Diagnostic Summary',
      detailedTitle: 'Per-Model Deep-Dive Audit Reports',
      familyLabel: 'Family',
      auditDuration: 'Duration',
      totalConsumed: 'Total Tokens',
      cardExpand: 'Expand All',
      cardRestore: 'Tab View',
      tabAuth: '🔍 Authenticity',
      tabProto: '🧩 Protocol & Capabilities',
      tabStab: '⚡ Stability & Burst',
      tabBoundary: '🧱 Boundary & Context',
      tabPerf: '⏱ Latency & TPS',
      tabUsage: '⚖️ Usage & Billing',
      sec1: '1. Authenticity & Anti-Degradation Analysis',
      sec2: '2. Protocol / Capability Matrix, Provider Fingerprint & Multimodal Verification',
      sec3: '3. API Stability & Concurrent Burst Stress Test',
      sec4: '4. Boundary & Long-Context Anti-Truncation Suite',
      sec5: '5. Streaming Latency & Throughput (TTFT / TPOT / TPS)',
      sec6: '6. Token Usage & Bidirectional Billing Reconciliation',
      authDisabled: 'Authenticity and anti-degradation modules were not enabled for this audit.',
      auth4Layer: '4-Layer Cross-Verified Authenticity Verdict',
      confidenceIndex: 'Confidence Score',
      layer1Title: 'Layer 1 · Dubias 84-Model Behavioral Fingerprint',
      expectedClass: 'Expected Class',
      validSamples: 'Valid Samples',
      mtOpenSetTitle: 'ModelTrace v6 Open-Set Verification (22-Model Bank)',
      unknownProb: 'Open-Set Unknown Prob',
      layer2Title: 'Layer 2 · Adaptive Bayesian Tokenizer Probe',
      tokResult: 'Identified Tokenizer',
      proprietaryTok: 'Proprietary / Non-OSS Tokenizer',
      tokBaseline: 'Start/End Baseline Tokens',
      tokDrift: 'Baseline Drift',
      tokStable: '(stable)',
      tokOverhead: 'Estimated Hidden System Prompt Overhead',
      tokSkippedHint: 'Runs in Standard/Deep HTTP API mode to detect real tokenizer & hidden prompt overhead (skipped for local CLI harnesses).',
      layer3Title: 'Layer 3 · Protocol & Cryptographic Signature Forensics',
      echoedModel: 'Echoed Model ID',
      consistent: 'Match',
      differs: 'Differs',
      sigForensics: 'Thinking Signature Tamper Forensics',
      thinkingReplay: 'Thinking Replay Accounting',
      bufferingAlerts: 'Proxy Buffered / Fake SSE Alerts',
      timesUnit: '',
      layer4Title: 'Layer 4 · Frontier Capability Tiering & Anti-Degradation Audit',
      degTierLabels: {
        frontier: 'Frontier Tier',
        strong: 'Strong Mid-Tier',
        lightweight: 'Lightweight Tier',
        degraded_or_weak: 'Degraded / Weak',
      },
      degPillarTitle: 'MECE Capability Pillar Breakdown',
      degWeight: 'Weight',
      degSourceCol: 'Benchmark Source',
      degScoreLabel: 'Capability Score',
      degBenchRefTitle: 'Reference models ({n} measured scores)',
      degCurrentBadge: 'Audited',
      degClosestTag: 'Closest',
      degZoneWeak: '0–38 Weak/Deg',
      degZoneLight: '38–55 Light',
      degZoneStrong: '55–70 Strong',
      degZoneFrontier: '70–100 Frontier',
      degSessionProb: 'Session Degradation Prob',
      degTaskFailRate: 'Task-Level Failure Rate',
      degScoreSpread: 'Cross-Session Stability',
      degSessionsOverview: 'Independent Session Outcomes',
      degIntermittentBadge: '🚨 Intermittent / Mixed-Pool Downgrade',
      degStableAcross: 'Consistent Across Sessions',
      degPassRate: 'Pass Rate',
      degScoreRange: 'Mean / Range',
      degSessionCol: 'Session',
      degProbShort: 'Deg Prob',
      colTask: 'Benchmark Task',
      colScore: 'Score',
      colReasoning: 'Reasoning',
      hasReasoning: 'Observed',
      modelOutputExcerpt: 'Model Output Excerpt',
      protoDisabled: 'Protocol / capability compatibility suite was not enabled.',
      providerFpTitle: '🌐 Upstream Provider Protocol Fingerprint',
      expandMoreProviders: 'Show remaining {n} provider candidates ({t} total) ▾',
      mmTitle: '◈ Cross-Protocol Multimodal & Attachment Matrix',
      mmSilentDrop: 'Silent Drop Detected!',
      mmInconsistent: 'Cross-Protocol Mismatch',
      mmClean: 'No Silent Drops',
      mmPass: 'PASS Verified',
      mmSilentPill: '🚨 HTTP 200 Silent Drop',
      mmUnsup: 'Unsupported (4xx)',
      mmSkip: 'Skipped',
      colSurface: 'Protocol Surface',
      colSingleOcr: 'Single Image OCR',
      colMultiImg: 'Multi-Image Order',
      colPdf: 'PDF Attachment',
      unsupported: 'Unsupported',
      allProbes: 'All Probes',
      onlyFail: 'FAIL Only',
      onlyWarn: 'WARN Only',
      onlyPass: 'PASS Only',
      onlyUnsup: 'Unsup / Skip',
      colCategory: 'Category',
      stabDisabled: 'API stability & concurrency stress module was not enabled.',
      stabTitle: 'API Stability & Concurrency Burst Evaluation',
      protoLabel: 'Protocol',
      seqWord: 'Seq',
      burstWord: 'Burst',
      stabClean: '✓ High availability across sequential and burst waves with zero 429s, 5xx errors, mid-stream drops, or routing drift.',
      slaAvail: 'Availability SLA',
      stabScoreLbl: 'Stability Score',
      seqVsBurstTtft: 'Seq vs Burst TTFT P50',
      seqVsBurstTpot: 'Seq vs Burst TPOT P50',
      degradeRatio: 'Degradation',
      jitterCv: 'Jitter CV',
      burstAgg: 'Burst Agg',
      errRateStats: 'Errors & Rate Limits',
      timeoutWord: 'Timeout',
      maxStreak: 'Max Failure Streak',
      dropEmpty: 'Drop/Empty',
      stallRouting: 'Stream Stalls & Routing Drift',
      maxStall: 'Max Stall',
      routingDrift: 'Routing Drift Detected!',
      modelStable: 'Echoed model stable',
      stabChartTitle: 'Multi-Wave Stability Latency Timeline (ms)',
      legSeqTtft: 'Seq TTFT',
      legSeqDec: 'Seq Decode',
      legBurstTtft: 'Burst TTFT',
      legBurstDec: 'Burst Decode',
      legFail: 'Fail / Error',
      colPhase: 'Phase / Wave',
      colTotalMs: 'Total',
      colMaxStall: 'Max Stall',
      colEchoModel: 'Echoed Model',
      colNotes: 'Notes / Error',
      seqBaseline: 'Sequential',
      buffered: 'Buffered',
      cleanStream: 'Clean stream',
      bndDisabled: 'Boundary & long-context anti-truncation module was not enabled.',
      bndTitle: 'Boundary & Long-Context Anti-Truncation Evaluation',
      bndClean: '✓ Head/Middle/Tail long-context recall, timeout recovery, output truncation signals, and Unicode integrity all passed.',
      bndRobustness: 'Boundary Score',
      bndVerifiedCtx: 'Max Verified Context',
      bndSilentTrunc: '🚨 Silent Truncation!',
      bndNoTrunc: 'No silent truncation',
      bndTimeoutRec: 'Timeout Abort Recovery',
      bndTimeoutSub: 'Recovers cleanly after abort',
      bndOutTrunc: 'Truncation finish_reason',
      bndOutTruncSub: 'Reports length / max_tokens',
      bndUnicode: 'Unicode & Escaping',
      bndUnicodeSub: 'Backslashes / Emoji / CJK intact',
      colCtxTier: 'Context Tier',
      colEstIn: 'Est. Sent In',
      colRepIn: 'Reported In',
      colRatio: 'Ratio',
      colHead: 'Head(5%)',
      colMid: 'Mid(50%)',
      colTail: 'Tail(95%)',
      colBndProbe: 'Boundary Probe',
      perfDisabled: 'Streaming latency benchmark was not enabled.',
      perfTtftCard: 'TTFT P50 (First Visible Token)',
      perfTpotCard: 'TPOT P50 (Per Output Token)',
      perfTpsCard: 'Output TPS (Decode Speed)',
      perfRateCard: 'Success Rate & Stream Health',
      meanLbl: 'Mean',
      successLbl: 'ok',
      bufferWarnLbl: 'Buffered',
      perfLatChart: 'Per-Sample Latency Breakdown (TTFT + Decode, ms)',
      perfTpsChart: 'Per-Sample Output Throughput (TPS, tok/s)',
      colPerfMetric: 'Metric',
      colProfile: 'Workload',
      usageEmpty: 'No usage telemetry recorded.',
      usageTotalCard: 'Total Tokens Consumed',
      requestsLbl: 'reqs',
      usageInCard: 'Input Token Breakdown',
      cacheReadLbl: 'Cache Read',
      cacheWriteLbl: 'Write',
      usageOutCard: 'Output / Reasoning Tokens',
      visibleLbl: 'Visible',
      reasoningLbl: 'Reasoning',
      usageCostCard: 'Est. Cost & Usage Coverage',
      usageCovLbl: 'Usage Coverage',
      billingTitle: '⚖️ Local Self-Count vs Reported Usage Reconciliation',
      billingInRatio: 'Pure-Text Input Ratio',
      billingOutRatio: 'Pure-Text Output Ratio',
      billingDiff: 'Diff',
      billingSamples: 'Pure-Text Samples',
      billingCleanSub: 'Excludes vision & thinking turns',
      billingArith: 'total == in + out Check',
      billingArithOk: 'All Exact',
      billingArithBad: 'Mismatch(es)',
      billingArithSub: 'Arithmetic integrity audit',
      billingCleanMsg: '✓ Reported pure-text input and output tokens align closely with local BPE estimation.',
      colReconReq: 'Sample Request',
      colScope: 'Scope',
      pureText: 'Pure Text',
      nonPureText: 'Vision / Thinking',
      colLocalIn: 'Local Est In',
      colLocalOut: 'Local Est Out',
      colRepVisOut: 'Rep Visible Out',
      colInRatio: 'In Ratio',
      colOutRatio: 'Out Ratio',
      usageModChart: 'Token Consumption by Audit Module',
      colModule: 'Audit Module',
      colReqCount: 'Reqs',
      colEstCost: 'Est. Cost (USD)',
      verdicts: {
        verified_authentic: 'Verified Authentic',
        likely_authentic: 'Likely Authentic',
        suspected_mismatch: 'Suspected Mismatch / Degraded',
        likely_spoofed: 'Likely Spoofed / Substituted',
        uncertain: 'Uncertain / Low Confidence',
        unregistered: 'Unregistered in Ref Bank',
        not_run: 'Not Run',
      },
      stability: {
        rock_solid: 'Rock Solid',
        stable: 'Stable',
        degraded: 'Degraded / Jittery',
        unstable: 'Unstable',
      },
      billingVerdicts: {
        consistent: 'Consistent · No Inflation Detected',
        suspected_inflation: '⚠️ Suspected Token Inflation',
        underreported_or_anomalous: 'Underreported / Anomalous Metering',
        insufficient_data: 'Insufficient Pure-Text Samples',
      },
      perfLabels: {
        ttfb: 'TTFB (Time to First Byte)',
        firstReasoning: 'First Reasoning Token',
        ttft: 'TTFT (First Visible Token)',
        tpot: 'TPOT (Time Per Output Token)',
        tps: 'Output TPS (Decode Throughput)',
        itl: 'ITL P95 (Inter-Token Jitter)',
        total: 'Total End-to-End Latency',
      },
    },
  };

  function T() {
    return I18N[LANG] || I18N.en;
  }

  const VERDICT_CLS = {
    verified_authentic: 'pill-ok',
    likely_authentic: 'pill-ok',
    suspected_mismatch: 'pill-warn',
    likely_spoofed: 'pill-fail',
    uncertain: 'pill-muted',
    unregistered: 'pill-accent',
    not_run: 'pill-muted',
  };

  const STABILITY_CLS = {
    rock_solid: 'pill-ok',
    stable: 'pill-ok',
    degraded: 'pill-warn',
    unstable: 'pill-fail',
  };

  const PROBE_PILL = {
    pass: 'pill-ok',
    warn: 'pill-warn',
    fail: 'pill-fail',
    unsupported: 'pill-muted',
    skipped: 'pill-muted',
    evidence_insufficient: 'pill-warn',
  };

  const SURFACE_SHORT = {
    openai_chat: 'Chat',
    openai_responses: 'Resp',
    anthropic_messages: 'Anth',
    gemini_native: 'Gem',
    auxiliary: 'Aux',
    harness: 'CLI',
  };

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function slugify(modelId) {
    return 'model-' + String(modelId).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function fmtMsCompact(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '-';
    return Number(v).toFixed(1) + ' ms';
  }

  function fmtNum(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '-';
    return Number(v).toLocaleString();
  }

  function fmtPct(v, multiply100) {
    if (v === null || v === undefined || Number.isNaN(v)) return '-';
    const n = multiply100 ? v * 100 : v;
    return n.toFixed(1) + '%';
  }

  function gradeCls(grade) {
    if (grade === 'A+' || grade === 'A') return 'grade-A';
    if (grade === 'B') return 'grade-B';
    if (grade === 'C') return 'grade-C';
    return 'grade-DF';
  }

  function avg(arr) {
    const valid = arr.filter((x) => typeof x === 'number' && Number.isFinite(x));
    if (!valid.length) return null;
    return valid.reduce((a, b) => a + b, 0) / valid.length;
  }

  function showTooltip(ev, html) {
    if (PRINT_MODE) return;
    tooltip.innerHTML = html;
    tooltip.style.display = 'block';
    moveTooltip(ev);
  }

  function moveTooltip(ev) {
    const pad = 14;
    let x = ev.clientX + pad;
    let y = ev.clientY + pad;
    const w = tooltip.offsetWidth || 240;
    const h = tooltip.offsetHeight || 80;
    if (x + w > window.innerWidth - 10) x = Math.max(10, ev.clientX - w - pad);
    if (y + h > window.innerHeight - 10) y = Math.max(10, ev.clientY - h - pad);
    tooltip.style.left = x + 'px';
    tooltip.style.top = y + 'px';
  }

  function hideTooltip() {
    tooltip.style.display = 'none';
  }

  function renderTopChrome() {
    const t = T();
    document.getElementById('brand-title').textContent = t.brandTitle;
    const backBtn = document.getElementById('back-to-top');
    backBtn.textContent = t.backTop;
    backBtn.title = t.backTop;
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const nav = document.getElementById('top-nav-pills');
    nav.innerHTML =
      '<a class="btn btn-sm" href="#top-summary">' + esc(t.navOverview) + '</a>' +
      '<a class="btn btn-sm" href="#model-summary-section">' + esc(t.navTable) + '</a>' +
      '<a class="btn btn-sm" href="#gateway-global">' + esc(t.navGateway) + '</a>' +
      '<a class="btn btn-sm" href="#detailed-reports">' + esc(t.navDetails) + '</a>' +
      '<button type="button" class="btn btn-sm" id="btn-expand-all">' + esc(globalExpanded ? t.collapseTabs : t.expandAll) + '</button>' +
      '<button type="button" class="btn btn-sm" id="btn-lang">' + esc(t.langToggle) + '</button>' +
      '<button type="button" class="btn btn-sm" id="btn-theme">' + esc(isLight ? t.darkMode : t.lightMode) + '</button>';

    document.getElementById('btn-theme').addEventListener('click', () => {
      const html = document.documentElement;
      const nowLight = html.getAttribute('data-theme') === 'light';
      html.setAttribute('data-theme', nowLight ? 'dark' : 'light');
      document.getElementById('btn-theme').textContent = nowLight ? T().lightMode : T().darkMode;
    });
    document.getElementById('btn-lang').addEventListener('click', () => {
      LANG = LANG === 'zh' ? 'en' : 'zh';
      document.documentElement.setAttribute('data-locale', LANG);
      document.documentElement.setAttribute('lang', LANG === 'zh' ? 'zh-CN' : 'en');
      renderTopChrome();
      renderAll();
    });
    document.getElementById('btn-expand-all').addEventListener('click', () => {
      globalExpanded = !globalExpanded;
      document.getElementById('btn-expand-all').textContent = globalExpanded ? T().collapseTabs : T().expandAll;
      document.querySelectorAll('.model-card').forEach((card) => {
        card.classList.toggle('expand-all', globalExpanded);
        const b = card.querySelector('[data-card-expand-toggle]');
        if (b) b.textContent = globalExpanded ? T().cardRestore : T().cardExpand;
      });
    });
  }

  // ---------- Print Masthead & Executive Summary ----------
  function renderPrintMasthead() {
    const t = T();
    const isHarness = report.targetMode === 'harness' && report.harnessPreflight;
    const targetText = isHarness
      ? report.harnessPreflight.displayName + ' (' + report.baseUrl + ')'
      : report.baseUrl;
    return (
      '<div class="print-masthead">' +
        '<div>' +
          '<div style="font-size:15pt;font-weight:800;letter-spacing:-0.01em">' + esc(t.brandTitle) + '</div>' +
          '<div class="mono" style="font-size:8pt;opacity:0.86;margin-top:3px">' +
            esc((isHarness ? t.targetHarness : t.targetEndpoint) + ': ' + targetText) +
            ' · ' + esc(t.preset + ': ' + report.preset) +
            ' · ' + esc(t.duration + ': ' + (report.durationMs / 1000).toFixed(1) + 's') +
            ' · ' + esc((report.finishedAt || report.createdAt || '').replace('T', ' ').slice(0, 19)) +
          '</div>' +
        '</div>' +
        '<div style="text-align:right;flex-shrink:0">' +
          '<div class="mono nowrap" style="font-size:8.8pt;font-weight:700;padding:3px 9px;border-radius:6px;background:rgba(255,255,255,0.16);white-space:nowrap">Run ' + esc(report.id) + '</div>' +
          '<div class="nowrap" style="font-size:7.5pt;opacity:0.85;margin-top:3px;white-space:nowrap">' + (report.models || []).length + ' ' + esc(t.modelsUnit) + ' · ' + esc(report.status.toUpperCase()) + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function renderExecutiveSummary() {
    const t = T();
    const models = report.models || [];
    const authenticOk = models.filter((m) =>
      m.authenticity && (m.authenticity.overallVerdict === 'verified_authentic' || m.authenticity.overallVerdict === 'likely_authentic'),
    ).length;
    const suspectCount = models.filter((m) =>
      m.authenticity && (m.authenticity.overallVerdict === 'suspected_mismatch' || m.authenticity.overallVerdict === 'likely_spoofed'),
    ).length;
    const avgCompat = avg(models.map((m) => m.protocolSummary?.overallCompatibilityScore));
    const avgSla = avg(models.map((m) => m.stability?.availabilityPct));
    const avgStabScore = avg(models.map((m) => m.stability?.stabilityScore));

    const ttftCandidates = models
      .map((m) => ({ model: m.model, val: m.performance?.ttftMs?.p50 ?? m.stability?.overallTtftMs?.p50 }))
      .filter((x) => typeof x.val === 'number');
    ttftCandidates.sort((a, b) => a.val - b.val);
    const fastestTtft = ttftCandidates[0];

    const tpsCandidates = models
      .map((m) => ({ model: m.model, val: m.performance?.tokensPerSecond?.p50 }))
      .filter((x) => typeof x.val === 'number');
    tpsCandidates.sort((a, b) => b.val - a.val);
    const fastestTps = tpsCandidates[0];

    const callouts = [];
    for (const m of models) {
      if (m.authenticity && (m.authenticity.overallVerdict === 'likely_spoofed' || m.authenticity.overallVerdict === 'suspected_mismatch')) {
        callouts.push({ level: 'fail', model: m.model, text: '[' + m.model + '] ' + m.authenticity.summary });
      }
      if (m.authenticity?.promptInjection && (m.authenticity.promptInjection.verdict === 'confirmed' || m.authenticity.promptInjection.verdict === 'suspected')) {
        callouts.push({
          level: m.authenticity.promptInjection.verdict === 'confirmed' ? 'fail' : 'warn',
          model: m.model,
          text: '[' + m.model + '] ' + m.authenticity.promptInjection.summary,
        });
      }
      if (m.stability?.warnings?.length) {
        for (const w of m.stability.warnings) {
          callouts.push({ level: m.stability.verdict === 'unstable' ? 'fail' : 'warn', model: m.model, text: '[' + m.model + '] ' + w });
        }
      }
      if (m.protocolSummary?.multimodalMatrix?.warnings?.length) {
        for (const w of m.protocolSummary.multimodalMatrix.warnings) {
          callouts.push({ level: m.protocolSummary.multimodalMatrix.silentDropDetected ? 'fail' : 'warn', model: m.model, text: '[' + m.model + '] ' + w });
        }
      }
      const failedProbes = [];
      for (const sf of m.protocolSummary?.surfaces || []) {
        for (const p of sf.probes || []) {
          if (p.status === 'fail') failedProbes.push(p.id);
        }
      }
      if (failedProbes.length > 0) {
        callouts.push({
          level: 'warn',
          model: m.model,
          text: '[' + m.model + '] ' + (LANG === 'zh' ? '探针失败 (' + failedProbes.length + ' 项)：' : 'Failed probes (' + failedProbes.length + '): ') + failedProbes.slice(0, 6).join(', ') + (failedProbes.length > 6 ? ' ...' : ''),
        });
      }
      if (m.boundary?.silentContextTruncationDetected) {
        callouts.push({
          level: 'fail',
          model: m.model,
          text: '[' + m.model + '] ' + (LANG === 'zh' ? '🚨 超长上下文疑似静默截断！' : '🚨 Suspected silent long-context truncation!'),
        });
      }
      if (m.usage?.billingAudit?.verdict === 'suspected_inflation') {
        callouts.push({
          level: 'warn',
          model: m.model,
          text: '[' + m.model + '] ' + (LANG === 'zh' ? '⚠️ 用量双向对账疑似虚标：' : '⚠️ Suspected token billing inflation: ') + 'In=' + (m.usage.billingAudit.pureTextInputRatio ?? '-') + 'x / Out=' + (m.usage.billingAudit.pureTextOutputRatio ?? '-') + 'x',
        });
      }
    }

    const totalCostStr = report.totalUsage?.estimatedCost?.priced
      ? '$' + report.totalUsage.estimatedCost.totalCostUsd.toFixed(5) + ' USD'
      : t.unpriced;

    const hp = report.harnessPreflight;
    const harnessBanner = hp
      ? '<div class="subcard" style="margin-bottom:12px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">' +
          '<div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong>' + esc(t.harnessEnvTitle) + '</strong>' +
              '<span class="pill pill-purple mono">' + esc(hp.displayName) + '</span>' +
              '<span class="pill ' + (hp.authenticated ? 'pill-ok' : 'pill-fail') + '">' + esc(hp.authenticated ? t.harnessAuthOk : t.harnessAuthFail) + '</span>' +
            '</div>' +
            '<div class="xs muted mono" style="margin-top:4px">' +
              esc(hp.authDetail) +
              (hp.version ? ' · ' + esc(hp.version) : '') +
              ' · ' + hp.latencyMs + 'ms' +
            '</div>' +
          '</div>' +
        '</div>'
      : '';

    const renderDiagnosisHtml = () => {
      const d = report.diagnosis;
      if (!d) {
        return callouts.length > 0
          ? '<div class="callout-list">' +
              callouts.slice(0, PRINT_MODE ? 12 : 8).map((c) =>
                '<div class="callout callout-' + c.level + '">' +
                  '<span>' + (c.level === 'fail' ? '🚨' : '⚠️') + '</span>' +
                  '<div style="flex:1">' + esc(c.text) + '</div>' +
                  '<a class="btn btn-sm no-print" href="#' + slugify(c.model) + '" data-jump="' + slugify(c.model) + '">' + esc(t.jumpLocate) + '</a>' +
                '</div>'
              ).join('') +
            '</div>'
          : '<div class="callout callout-ok"><span>✅</span><div>' + esc(t.allClear) + '</div></div>';
      }

      const srcLabel =
        d.source === 'agent'
          ? '🤖 ' + t.diagSrcAgent + ' (' + d.analyzerModel + ')'
          : d.source === 'audited_model'
            ? '🧠 ' + t.diagSrcModel + ' (' + d.analyzerModel + ')'
            : '⚙️ ' + t.diagSrcRule;
      const srcPillCls = d.source === 'agent' ? 'pill-purple' : d.source === 'audited_model' ? 'pill-cyan' : 'pill-muted';
      const riskPillCls =
        d.overallRisk === 'critical' || d.overallRisk === 'high'
          ? 'pill-fail'
          : d.overallRisk === 'medium'
            ? 'pill-warn'
            : 'pill-ok';
      const sevPillCls = {
        critical: 'pill-fail',
        high: 'pill-fail',
        medium: 'pill-warn',
        low: 'pill-accent',
        info: 'pill-muted',
      };
      const readinessPillCls = {
        production_ready: 'pill-ok',
        usable_with_caveats: 'pill-warn',
        not_recommended: 'pill-fail',
      };

      const highlightsHtml = (d.modelHighlights || []).length > 0
        ? '<div class="diag-highlights">' +
            d.modelHighlights.map((h) =>
              '<div class="diag-highlight-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">' +
                  '<span class="mono small" style="font-weight:700">' + esc(h.model) + '</span>' +
                  '<span class="pill ' + (readinessPillCls[h.readiness] || 'pill-muted') + '">' + esc(t.diagReadiness[h.readiness] || h.readiness) + '</span>' +
                '</div>' +
                (h.recommendedProtocol ? '<div class="xs muted mono" style="margin-top:3px">' + esc(t.diagRecProto) + ': <strong>' + esc(h.recommendedProtocol) + '</strong></div>' : '') +
                '<div class="xs" style="color:var(--fg-2);margin-top:4px;line-height:1.5">' + esc(h.summary) + '</div>' +
              '</div>'
            ).join('') +
          '</div>'
        : '';

      const issuesHtml = (d.issues || []).length > 0
        ? '<div class="diag-issue-list">' +
            d.issues.map((iss) => {
              const canJump = iss.model && iss.model !== 'global' && iss.model !== 'all' && models.some((m) => m.model === iss.model);
              return (
                '<div class="diag-issue sev-' + esc(iss.severity) + '">' +
                  '<div class="diag-issue-top">' +
                    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                      '<span class="pill ' + (sevPillCls[iss.severity] || 'pill-muted') + '">' + esc(t.diagSeverity[iss.severity] || iss.severity.toUpperCase()) + '</span>' +
                      '<span class="pill pill-muted mono">' + esc(iss.category) + '</span>' +
                      '<span class="pill pill-accent mono">' + esc(iss.model) + '</span>' +
                      '<span class="diag-issue-title">' + esc(iss.title) + '</span>' +
                    '</div>' +
                    (canJump
                      ? '<a class="btn btn-sm no-print" href="#' + slugify(iss.model) + '" data-jump="' + slugify(iss.model) + '">' + esc(t.jumpLocate) + '</a>'
                      : '') +
                  '</div>' +
                  '<div class="diag-grid">' +
                    '<div class="diag-field"><div class="diag-field-lbl">' + esc(t.diagRootCause) + '</div><div>' + esc(iss.rootCause) + '</div></div>' +
                    '<div class="diag-field"><div class="diag-field-lbl">' + esc(t.diagImpact) + '</div><div>' + esc(iss.impact) + '</div></div>' +
                    '<div class="diag-field"><div class="diag-field-lbl">' + esc(t.diagRec) + '</div><div>' + esc(iss.recommendation) + '</div></div>' +
                  '</div>' +
                  ((iss.affectedItems || []).length > 0
                    ? '<div class="diag-tags"><span class="xs muted" style="margin-right:4px">' + esc(t.diagAffected) + ':</span>' +
                        iss.affectedItems.slice(0, 16).map((a) => '<span class="diag-tag">' + esc(a) + '</span>').join('') +
                        (iss.affectedItems.length > 16 ? '<span class="diag-tag">+' + (iss.affectedItems.length - 16) + '</span>' : '') +
                      '</div>'
                    : '') +
                '</div>'
              );
            }).join('') +
          '</div>'
        : '<div class="callout callout-ok" style="margin:0"><span>✅</span><div>' + esc(t.diagNoIssues) + '</div></div>';

      const keyRecsHtml = (d.keyRecommendations || []).length > 0
        ? '<div style="border-top:1px solid var(--border);padding-top:10px">' +
            '<div class="xs muted" style="font-weight:700;margin-bottom:5px;text-transform:uppercase">' + esc(t.diagKeyRecs) + '</div>' +
            '<ol class="diag-recs">' + d.keyRecommendations.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ol>' +
          '</div>'
        : '';

      return (
        '<div class="diag-box">' +
          '<div class="diag-head">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong style="font-size:14.5px">🩺 ' + esc(t.diagTitle) + '</strong>' +
              '<span class="pill ' + riskPillCls + '">' + esc(t.diagRisk[d.overallRisk] || d.overallRisk.toUpperCase()) + '</span>' +
              '<span class="pill ' + srcPillCls + ' mono">' + esc(srcLabel) + '</span>' +
            '</div>' +
            '<span class="xs muted mono">' + (d.issues || []).length + ' ' + esc(LANG === 'zh' ? '项分析条目' : 'analyzed item(s)') + '</span>' +
          '</div>' +
          '<p class="diag-summary-text">' + esc(d.executiveSummary) + '</p>' +
          (d.fallbackReason ? '<div class="xs muted">ℹ️ ' + esc(d.fallbackReason) + '</div>' : '') +
          highlightsHtml +
          issuesHtml +
          keyRecsHtml +
        '</div>'
      );
    };

    return (
      '<section class="section" id="top-summary">' +
        renderPrintMasthead() +
        '<div class="card">' +
          '<div class="section-head no-print">' +
            '<div>' +
              '<h1 style="margin:0;font-size:21px;letter-spacing:-0.015em">' + esc(t.execTitle) + '</h1>' +
              '<div class="small muted mono" style="margin-top:4px">' +
                esc((hp ? t.targetHarness : t.targetEndpoint) + ': ' + (hp ? hp.displayName + ' (' + report.baseUrl + ')' : report.baseUrl)) +
                ' · ' + esc(t.preset + ': ' + report.preset) +
                ' · ' + esc(t.duration + ': ' + (report.durationMs / 1000).toFixed(1) + 's') +
                ' · ' + esc(t.generatedAt + ': ' + (report.finishedAt || report.createdAt || '').replace('T', ' ').slice(0, 19)) +
              '</div>' +
            '</div>' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
              '<span class="pill pill-accent mono">Run ' + esc(report.id) + '</span>' +
              '<span class="pill ' + (report.status === 'completed' ? 'pill-ok' : 'pill-warn') + '">' + esc(report.status.toUpperCase()) + '</span>' +
            '</div>' +
          '</div>' +
          harnessBanner +
          '<div class="kpi-grid">' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">' + esc(t.kpiModels) + '</div>' +
              '<div class="kpi-val mono">' + models.length + (report.discovery ? ' <span class="small muted">/ ' + report.discovery.totalCount + ' ' + esc(t.kpiDiscovered) + '</span>' : '') + '</div>' +
              '<div class="kpi-sub">' + esc(t.kpiModelsSub) + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">' + esc(t.kpiAuth) + '</div>' +
              '<div class="kpi-val mono" style="color:' + (suspectCount > 0 ? 'var(--fail)' : 'var(--ok)') + '">' + authenticOk + ' / ' + models.length + '</div>' +
              '<div class="kpi-sub">' + (suspectCount > 0 ? '⚠️ ' + suspectCount + ' ' + esc(t.kpiAuthWarnSub) : esc(t.kpiAuthOkSub)) + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">' + esc(t.kpiCompat) + '</div>' +
              '<div class="kpi-val mono">' + (avgCompat !== null ? Math.round(avgCompat) + '%' : '-') + '</div>' +
              '<div class="kpi-sub">' + esc(t.kpiCompatSub) + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">' + esc(t.kpiSla) + '</div>' +
              '<div class="kpi-val mono" style="color:' + (avgSla === null ? 'var(--muted)' : avgSla >= 98 ? 'var(--ok)' : avgSla >= 90 ? 'var(--warn)' : 'var(--fail)') + '">' +
                (avgSla !== null ? avgSla.toFixed(1) + '%' : '-') +
              '</div>' +
              '<div class="kpi-sub">' + esc(t.kpiStabScore) + ': ' + (avgStabScore !== null ? Math.round(avgStabScore) + '/100' : esc(t.notRun)) + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">' + esc(t.kpiPerf) + '</div>' +
              '<div class="kpi-val mono">' + (fastestTtft ? fmtMsCompact(fastestTtft.val) : '-') + '</div>' +
              '<div class="kpi-sub">' + esc(t.kpiFastestTtft) + (fastestTps ? ' · ' + esc(t.kpiPeak) + ' ' + fastestTps.val + ' tok/s' : '') + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">' + esc(t.kpiUsage) + '</div>' +
              '<div class="kpi-val mono">' + fmtNum(report.totalUsage?.totalTokens ?? 0) + ' <span class="xs muted">tok</span></div>' +
              '<div class="kpi-sub mono" style="color:var(--ok)">' + esc(totalCostStr) + '</div>' +
            '</div>' +
          '</div>' +
          renderDiagnosisHtml() +
        '</div>' +
      '</section>'
    );
  }

  // ---------- Multi-Model Summary Table ----------
  let sortState = { key: 'overallScore', dir: 'desc' };
  let filterMode = 'all';
  let filterQuery = '';
  let globalExpanded = PRINT_MODE;

  function getSortValue(m, key) {
    if (key === 'model') return m.model;
    if (key === 'overallScore') return m.overallScore ?? -1;
    if (key === 'confidence') return m.authenticity?.confidenceScore ?? -1;
    if (key === 'compat') return m.protocolSummary?.overallCompatibilityScore ?? -1;
    if (key === 'sla') return m.stability?.availabilityPct ?? -1;
    if (key === 'ttft') return m.performance?.ttftMs?.p50 ?? m.stability?.overallTtftMs?.p50 ?? 999999;
    if (key === 'tps') return m.performance?.tokensPerSecond?.p50 ?? -1;
    if (key === 'tokens') return m.usage?.totalTokens ?? 0;
    return 0;
  }

  function renderSummaryTableRows() {
    const t = T();
    const models = (report.models || []).filter((m) => {
      if (filterQuery) {
        const q = filterQuery.toLowerCase();
        if (!m.model.toLowerCase().includes(q) && !(m.family || '').toLowerCase().includes(q)) return false;
      }
      if (filterMode === 'authentic') {
        const v = m.authenticity?.overallVerdict;
        return v === 'verified_authentic' || v === 'likely_authentic';
      }
      if (filterMode === 'issues') {
        const badAuth = m.authenticity && (m.authenticity.overallVerdict === 'suspected_mismatch' || m.authenticity.overallVerdict === 'likely_spoofed');
        const badPi = m.authenticity?.promptInjection && (m.authenticity.promptInjection.verdict === 'confirmed' || m.authenticity.promptInjection.verdict === 'suspected');
        const badProto = (m.protocolSummary?.failed ?? 0) > 0;
        const badStab = m.stability && (m.stability.verdict === 'degraded' || m.stability.verdict === 'unstable');
        return Boolean(badAuth || badPi || badProto || badStab);
      }
      if (filterMode === 'stable') {
        return Boolean(m.stability && (m.stability.verdict === 'rock_solid' || m.stability.verdict === 'stable'));
      }
      return true;
    });

    models.sort((a, b) => {
      const va = getSortValue(a, sortState.key);
      const vb = getSortValue(b, sortState.key);
      if (typeof va === 'string' && typeof vb === 'string') {
        return sortState.dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
      }
      return sortState.dir === 'asc' ? Number(va) - Number(vb) : Number(vb) - Number(va);
    });

    if (models.length === 0) {
      return '<tr><td colspan="8" class="center muted" style="padding:24px">' + esc(t.noMatch) + '</td></tr>';
    }

    return models.map((m) => {
      const slug = slugify(m.model);
      const auth = m.authenticity;
      const vKey = auth?.overallVerdict || 'not_run';
      const vLabel = t.verdicts[vKey] || t.verdicts.not_run;
      const vCls = VERDICT_CLS[vKey] || 'pill-muted';
      const stab = m.stability;
      const sCls = stab ? (STABILITY_CLS[stab.verdict] || 'pill-ok') : null;
      const pf = m.performance;

      const protoDots = (m.protocolSummary?.surfaces || [])
        .map((sf) => {
          const short = SURFACE_SHORT[sf.surface] || sf.surface;
          let cls = 'pill-muted';
          if (sf.supported) {
            cls = (sf.compatibilityScore ?? 0) >= 95 ? 'pill-ok' : (sf.compatibilityScore ?? 0) >= 75 ? 'pill-warn' : 'pill-fail';
          }
          const txt = sf.supported ? short + ' ' + (sf.compatibilityScore ?? '-') + '%' : short + ' —';
          return '<span class="pdot ' + cls + '">' + esc(txt) + '</span>';
        })
        .join('');

      const ttftVal = pf?.ttftMs?.p50 ?? stab?.overallTtftMs?.p50;
      const tpotVal = pf?.tpotMs?.p50 ?? stab?.overallTpotMs?.p50;
      const tpsVal = pf?.tokensPerSecond?.p50;

      const closestRefName = auth?.antiDegradation?.benchmarkComparison?.closestAnchors?.[0]?.model;
      const degLine = auth?.antiDegradation
        ? t.antiDegShort + ' ' + auth.antiDegradation.overallScore + '/100' +
          (closestRefName ? ' (≈ ' + closestRefName + ')' : '') +
          ((auth.antiDegradation.sessionCount || 1) > 1
            ? ' · ' + t.degProbShort + ' ' + (auth.antiDegradation.degradationProbabilityPct ?? 0) + '% (' + auth.antiDegradation.sessionCount + 'S)'
            : ' (' + auth.antiDegradation.passedCount + '/' + auth.antiDegradation.totalCount + ')')
        : '';
      const fpLine = auth?.dubias
        ? 'Top-1: ' + auth.dubias.prediction + ' (' + fmtPct(auth.dubias.probability, true) + ')'
        : '';

      const stabSub = stab
        ? t.burstDegrade + ' ' + (stab.ttftDegradationRatio !== null ? stab.ttftDegradationRatio + 'x' : '-') +
          ' · ' + t.stall + ' ' + (stab.maxChunkStallMs !== null ? Math.round(stab.maxChunkStallMs) + 'ms' : '-') +
          (stab.failureCount > 0 ? ' · ' + t.fails + ' ' + stab.failureCount : '')
        : t.notEnabled;

      return (
        '<tr class="summary-row" data-jump="' + slug + '">' +
          '<td>' +
            '<div class="mono nowrap" style="font-weight:700;font-size:12px">' + esc(m.model) + '</div>' +
            '<div class="xs muted">' + esc(m.family) + ' · ' + esc(t.mainProto) + ' ' + esc(m.primaryProtocol || '-') + ' · ' + (m.durationMs / 1000).toFixed(1) + 's</div>' +
          '</td>' +
          '<td class="nowrap">' +
            '<span class="grade-badge ' + gradeCls(m.overallGrade) + '">' + esc(m.overallGrade) + ' · ' + m.overallScore + '</span>' +
          '</td>' +
          '<td>' +
            '<span class="pill ' + vCls + '">' + esc(vLabel) + '</span>' +
            (auth?.promptInjection?.verdict === 'confirmed'
              ? ' <span class="pill pill-fail" style="margin-top:3px">' + esc(t.piBadgeConfirmed) + '</span>'
              : auth?.promptInjection?.verdict === 'suspected'
                ? ' <span class="pill pill-warn" style="margin-top:3px">' + esc(t.piBadgeSuspected) + '</span>'
                : '') +
            '<div class="xs muted mono" style="margin-top:4px">' + esc([fpLine, degLine].filter(Boolean).join(' · ')) + '</div>' +
          '</td>' +
          '<td>' +
            '<div class="mono" style="font-weight:700">' + (m.protocolSummary?.overallCompatibilityScore !== null && m.protocolSummary?.overallCompatibilityScore !== undefined ? m.protocolSummary.overallCompatibilityScore + '%' : '-') + '</div>' +
            '<div class="proto-dots">' + protoDots + '</div>' +
            (m.protocolSummary?.providerFingerprint
              ? '<div class="xs muted" style="margin-top:3px">' + esc(t.suspected) + ': ' + esc(m.protocolSummary.providerFingerprint.primaryMatch.name) + '</div>'
              : '') +
            (m.protocolSummary?.multimodalMatrix?.silentDropDetected
              ? '<span class="pill pill-fail" style="margin-top:3px">' + esc(t.silentDropBadge) + '</span>'
              : '') +
          '</td>' +
          '<td>' +
            (stab
              ? '<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">' +
                  '<span class="mono" style="font-weight:700">' + stab.availabilityPct.toFixed(1) + '%</span>' +
                  '<span class="pill ' + sCls + '">' + stab.stabilityScore + esc(t.scoreSuffix) + '</span>' +
                '</div>' +
                '<div class="xs muted mono" style="margin-top:3px">' + esc(stabSub) + '</div>'
              : '<span class="muted xs">' + esc(t.notRun) + '</span>') +
          '</td>' +
          '<td class="mono nowrap">' +
            '<div style="font-weight:600">TTFT ' + fmtMsCompact(ttftVal) + '</div>' +
            '<div class="xs muted">TPOT ' + fmtMsCompact(tpotVal) + (tpsVal ? ' · ' + tpsVal + ' tok/s' : '') + '</div>' +
          '</td>' +
          '<td class="mono right nowrap">' +
            '<div style="font-weight:600">' + fmtNum(m.usage?.totalTokens ?? 0) + ' tok</div>' +
            '<div class="xs" style="color:var(--ok)">' + (m.usage?.estimatedCost?.priced ? '$' + m.usage.estimatedCost.totalCostUsd.toFixed(5) : '-') + '</div>' +
          '</td>' +
          '<td class="right jump-col nowrap">' +
            '<a class="btn btn-sm btn-primary" href="#' + slug + '" data-jump="' + slug + '">' + esc(t.viewDetails) + '</a>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function renderSummaryTableSection() {
    const t = T();
    const arrow = (k) => (!PRINT_MODE && sortState.key === k ? (sortState.dir === 'asc' ? ' ↑' : ' ↓') : '');
    return (
      '<section class="section" id="model-summary-section">' +
        '<div class="card">' +
          '<div class="section-head">' +
            '<div>' +
              '<h2 class="section-title">' + esc(t.summaryTitle) + ' <span class="pill pill-accent mono">' + (report.models || []).length + ' ' + esc(t.modelsUnit) + '</span></h2>' +
              '<div class="xs muted no-print" style="margin-top:2px">' + esc(t.summaryHint) + '</div>' +
            '</div>' +
          '</div>' +
          (PRINT_MODE
            ? ''
            : '<div class="toolbar">' +
                '<input type="search" class="search-input" id="summary-search" placeholder="' + esc(t.searchPlaceholder) + '" value="' + esc(filterQuery) + '" />' +
                '<div class="filter-group" id="summary-filters">' +
                  '<button type="button" class="chip ' + (filterMode === 'all' ? 'active' : '') + '" data-filter="all">' + esc(t.filterAll) + ' (' + (report.models || []).length + ')</button>' +
                  '<button type="button" class="chip ' + (filterMode === 'authentic' ? 'active' : '') + '" data-filter="authentic">' + esc(t.filterAuthentic) + '</button>' +
                  '<button type="button" class="chip ' + (filterMode === 'stable' ? 'active' : '') + '" data-filter="stable">' + esc(t.filterStable) + '</button>' +
                  '<button type="button" class="chip ' + (filterMode === 'issues' ? 'active' : '') + '" data-filter="issues">' + esc(t.filterIssues) + '</button>' +
                '</div>' +
              '</div>') +
          '<div class="table-wrap">' +
            '<table class="summary-table">' +
              '<thead><tr>' +
                '<th class="sortable" data-sort="model">' + esc(t.colModel) + arrow('model') + '</th>' +
                '<th class="sortable" data-sort="overallScore">' + esc(t.colGrade) + arrow('overallScore') + '</th>' +
                '<th class="sortable" data-sort="confidence">' + esc(t.colAuth) + arrow('confidence') + '</th>' +
                '<th class="sortable" data-sort="compat">' + esc(t.colProto) + arrow('compat') + '</th>' +
                '<th class="sortable" data-sort="sla">' + esc(t.colSla) + arrow('sla') + '</th>' +
                '<th class="sortable" data-sort="ttft">' + esc(t.colPerf) + arrow('ttft') + '</th>' +
                '<th class="sortable right" data-sort="tokens">' + esc(t.colUsage) + arrow('tokens') + '</th>' +
                '<th class="right jump-col">' + esc(t.colJump) + '</th>' +
              '</tr></thead>' +
              '<tbody id="summary-tbody">' + renderSummaryTableRows() + '</tbody>' +
            '</table>' +
          '</div>' +
        '</div>' +
      '</section>'
    );
  }

  // ---------- Gateway Discovery & Auxiliary Global Section ----------
  function renderProbeEvidenceHtml(probe, compactForPrint) {
    const t = T();
    const assertionsHtml = (probe.assertions || []).map((a) => {
      const cls = a.passed ? 'pill-ok' : a.severity === 'observation' ? 'pill-warn' : 'pill-fail';
      return (
        '<div class="assertion-item">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
            '<span class="mono" style="font-weight:600">' + esc(a.name) + '</span>' +
            '<span class="pill ' + cls + '">' + (a.passed ? 'PASS' : a.severity.toUpperCase()) + '</span>' +
          '</div>' +
          '<div class="xs muted" style="margin-top:3px">' + esc(t.expected) + ': <span class="mono">' + esc(a.expected || '-') + '</span></div>' +
          '<div class="xs" style="margin-top:2px;word-break:break-word">' + esc(t.actual) + ': <span class="mono">' + esc(a.actual || '-') + '</span></div>' +
        '</div>'
      );
    }).join('');

    const turnsHtml = compactForPrint
      ? ''
      : (probe.turns || []).map((turn, idx) => (
          '<div class="subcard" style="padding:10px 12px">' +
            '<div class="xs mono" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:6px">' +
              '<span><strong>Turn ' + (idx + 1) + '</strong> · ' + esc(turn.method) + ' ' + esc(turn.url) + '</span>' +
              '<span class="pill ' + (turn.httpStatus >= 200 && turn.httpStatus < 300 ? 'pill-ok' : 'pill-warn') + '">HTTP ' + turn.httpStatus + ' · ' + turn.latencyMs + 'ms</span>' +
            '</div>' +
            (turn.bodyPreview ? '<div class="xs muted">' + esc(t.reqPayload) + '</div><pre class="code-pre">' + esc(turn.bodyPreview) + '</pre>' : '') +
            (turn.responseBodyPreview ? '<div class="xs muted" style="margin-top:6px">' + esc(t.resExcerpt) + '</div><pre class="code-pre">' + esc(turn.responseBodyPreview) + '</pre>' : '') +
          '</div>'
        )).join('');

    return (
      '<div class="evidence-box">' +
        (probe.description ? '<div class="xs muted">' + esc(probe.description) + '</div>' : '') +
        (assertionsHtml ? '<div class="assertion-grid">' + assertionsHtml + '</div>' : '') +
        (turnsHtml ? '<div class="stack">' + turnsHtml + '</div>' : '') +
      '</div>'
    );
  }

  function renderGatewayGlobalSection() {
    const t = T();
    const disc = report.discovery;
    const aux = report.auxiliaryProbes || [];
    if (!disc && aux.length === 0) return '';
    const auditedSet = new Set((report.models || []).map((m) => m.model));

    const surfaceCards = (disc?.surfaceChecks || []).map((s) => (
      '<div class="subcard">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
          '<strong class="small">' + esc(s.surface) + '</strong>' +
          '<span class="pill ' + (s.ok ? 'pill-ok' : 'pill-muted') + '">HTTP ' + s.httpStatus + '</span>' +
        '</div>' +
        '<div class="xs muted mono" style="margin-top:4px;word-break:break-all">' + esc(s.url) + '</div>' +
        '<div class="xs mono" style="margin-top:6px">' + esc(t.discoveredModelsFmt.replace('{n}', String(s.modelCount))) + ' · ' + s.latencyMs + ' ms</div>' +
      '</div>'
    )).join('');

    const catalogRows = (disc?.models || []).map((m) => {
      const audited = auditedSet.has(m.id);
      return (
        '<tr data-catalog-row="' + esc((m.id + ' ' + (m.displayName || '') + ' ' + m.family).toLowerCase()) + '">' +
          '<td class="mono" style="font-weight:600">' + esc(m.id) + '</td>' +
          '<td>' + esc(m.displayName || '-') + '</td>' +
          '<td><span class="pill pill-muted">' + esc(m.family) + '</span></td>' +
          '<td class="center">' + (m.inFingerprintBank ? '<span class="pill pill-ok">' + esc(t.inBank) + '</span>' : '<span class="pill pill-muted">' + esc(t.notInBank) + '</span>') + '</td>' +
          '<td class="mono xs">' + esc(m.expectedBankCategory || '-') + '</td>' +
          '<td class="right nowrap">' +
            (audited
              ? PRINT_MODE
                ? '<span class="pill pill-ok">' + esc(LANG === 'zh' ? '已测' : 'Audited') + '</span>'
                : '<a class="btn btn-sm" href="#' + slugify(m.id) + '" data-jump="' + slugify(m.id) + '">' + esc(t.auditedJump) + '</a>'
              : '<span class="xs muted">' + esc(t.notSelected) + '</span>') +
          '</td>' +
        '</tr>'
      );
    }).join('');

    const auxRows = aux.map((p, idx) => {
      const pid = 'aux-' + idx;
      const expandInPrint = PRINT_MODE && (p.status === 'fail' || p.status === 'warn');
      return (
        '<tr class="probe-row" data-toggle-probe="' + pid + '">' +
          '<td class="mono" style="font-weight:600">' + (PRINT_MODE ? '' : '▸ ') + esc(p.id) + '<div class="xs muted" style="font-weight:400">' + esc(p.name) + '</div></td>' +
          '<td><span class="pill ' + (PROBE_PILL[p.status] || 'pill-muted') + '">' + esc(p.status.toUpperCase()) + '</span></td>' +
          '<td class="right mono">' + p.latencyMs + ' ms</td>' +
          '<td class="small">' + esc(p.diagnostic || '-') + '</td>' +
        '</tr>' +
        '<tr class="probe-detail-row' + (expandInPrint ? ' print-open' : '') + '" id="detail-' + pid + '"><td colspan="4">' + renderProbeEvidenceHtml(p, PRINT_MODE) + '</td></tr>'
      );
    }).join('');

    return (
      '<section class="section" id="gateway-global">' +
        '<div class="stack">' +
          (disc
            ? '<details class="mc-details"' + (PRINT_MODE ? ' open' : '') + '>' +
                '<summary><span>' + esc(t.catalogTitle) + ' <span class="pill pill-accent mono">' + disc.totalCount + ' ' + esc(t.modelsUnit) + '</span></span><span class="xs muted no-print">' + esc(t.clickExpand) + '</span></summary>' +
                '<div class="details-body stack">' +
                  '<div class="grid-3">' + surfaceCards + '</div>' +
                  '<input type="search" class="search-input" id="catalog-search" placeholder="' + esc(t.catalogSearch) + '" />' +
                  '<div class="table-wrap">' +
                    '<table>' +
                      '<thead><tr><th>Model ID</th><th>' + esc(t.colDisplayName) + '</th><th>' + esc(t.colFamily) + '</th><th class="center">' + esc(t.colBank) + '</th><th>' + esc(t.colExpectedClass) + '</th><th class="right">' + esc(t.colRunStatus) + '</th></tr></thead>' +
                      '<tbody id="catalog-tbody">' + catalogRows + '</tbody>' +
                    '</table>' +
                  '</div>' +
                '</div>' +
              '</details>'
            : '') +
          (aux.length > 0
            ? '<details class="mc-details"' + (PRINT_MODE ? ' open' : '') + '>' +
                '<summary><span>' + esc(t.auxTitle) + ' <span class="pill pill-accent mono">' + aux.length + '</span></span><span class="xs muted no-print">' + esc(t.clickRaw) + '</span></summary>' +
                '<div class="details-body">' +
                  '<div class="table-wrap">' +
                    '<table>' +
                      '<thead><tr><th>' + esc(t.colProbe) + '</th><th>' + esc(t.colStatus) + '</th><th class="right">' + esc(t.colLatency) + '</th><th>' + esc(t.colDiag) + '</th></tr></thead>' +
                      '<tbody>' + auxRows + '</tbody>' +
                    '</table>' +
                  '</div>' +
                '</div>' +
              '</details>'
            : '') +
        '</div>' +
      '</section>'
    );
  }

  // ---------- Inline SVG Chart Builders ----------
  function buildStabilityTimelineSvg(stab) {
    const t = T();
    const probes = stab.probes || [];
    if (!probes.length) return '';
    const W = Math.max(660, probes.length * 46 + 80);
    const H = 210;
    const padL = 54, padR = 20, padT = 18, padB = 40;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const maxMs = Math.max(500, ...probes.map((p) => p.totalMs || 0));
    const step = innerW / probes.length;
    const barW = Math.min(28, Math.max(12, step * 0.58));

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
      const val = Math.round(maxMs * r);
      const y = padT + innerH - r * innerH;
      return (
        '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="3 3" />' +
        '<text x="' + (padL - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--mono)">' + val + '</text>'
      );
    }).join('');

    const bars = probes.map((p, idx) => {
      const cx = padL + idx * step + step / 2;
      const x = cx - barW / 2;
      const totalH = Math.max(4, ((p.totalMs || 0) / maxMs) * innerH);
      const yTop = padT + innerH - totalH;

      const phaseLbl = p.phase === 'burst' ? 'W' + p.wave + '.' + p.slot : 'S' + p.index;
      const tip = esc(
        '<strong>#' + p.index + ' (' + (p.phase === 'burst' ? 'W' + p.wave + ' #' + p.slot : t.seqBaseline) + ')</strong><br/>' +
        'Status: ' + (p.ok ? 'OK (' + p.httpStatus + ')' : 'FAIL (' + p.httpStatus + ' ' + (p.errorCategory || '') + ')') + '<br/>' +
        'Total: ' + fmtMsCompact(p.totalMs) + ' · TTFT: ' + fmtMsCompact(p.ttftMs) + '<br/>' +
        'TPOT: ' + fmtMsCompact(p.tpotMs) + ' · Stall: ' + fmtMsCompact(p.maxChunkStallMs)
      );

      let rectSvg = '';
      if (!p.ok) {
        rectSvg = '<rect x="' + x + '" y="' + yTop + '" width="' + barW + '" height="' + totalH + '" rx="3" fill="var(--fail)" opacity="0.88" />';
      } else {
        const ttftMs = Math.min(p.totalMs || 0, p.ttftMs || 0);
        const ttftH = Math.max(2, (ttftMs / maxMs) * innerH);
        const decodeH = Math.max(0, totalH - ttftH);
        const ttftColor = p.phase === 'burst' ? '#8b5cf6' : '#3b82f6';
        const decColor = p.phase === 'burst' ? '#06b6d4' : '#22c55e';
        rectSvg =
          '<rect x="' + x + '" y="' + (padT + innerH - ttftH) + '" width="' + barW + '" height="' + ttftH + '" rx="2" fill="' + ttftColor + '" />' +
          (decodeH > 0 ? '<rect x="' + x + '" y="' + yTop + '" width="' + barW + '" height="' + decodeH + '" rx="2" fill="' + decColor + '" />' : '');
      }

      return (
        '<g class="svg-hover-bar" data-tip="' + tip + '">' +
          rectSvg +
          '<text x="' + cx + '" y="' + (H - 22) + '" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">' + phaseLbl + '</text>' +
          '<text x="' + cx + '" y="' + (H - 9) + '" text-anchor="middle" fill="' + (p.ok ? 'var(--muted)' : 'var(--fail)') + '" font-size="9" font-family="var(--mono)">' + (p.ok ? (p.httpStatus || 200) : (p.httpStatus || 'ERR')) + '</text>' +
        '</g>'
      );
    }).join('');

    return (
      '<div class="chart-box">' +
        '<div class="chart-title">' +
          '<span>' + esc(t.stabChartTitle) + '</span>' +
          '<div class="chart-legend">' +
            '<span><i class="legend-dot" style="background:#3b82f6"></i>' + esc(t.legSeqTtft) + '</span>' +
            '<span><i class="legend-dot" style="background:#22c55e"></i>' + esc(t.legSeqDec) + '</span>' +
            '<span><i class="legend-dot" style="background:#8b5cf6"></i>' + esc(t.legBurstTtft) + '</span>' +
            '<span><i class="legend-dot" style="background:#06b6d4"></i>' + esc(t.legBurstDec) + '</span>' +
            '<span><i class="legend-dot" style="background:var(--fail)"></i>' + esc(t.legFail) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="svg-wrap">' +
          '<svg class="svg-chart" viewBox="0 0 ' + W + ' ' + H + '">' + yTicks + bars + '</svg>' +
        '</div>' +
      '</div>'
    );
  }

  function buildPerfChartsSvg(pf) {
    const t = T();
    const samples = pf.samples || [];
    if (!samples.length) return '';
    const W = 520, H = 190, padL = 52, padR = 16, padT = 18, padB = 30;
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const step = innerW / samples.length;
    const barW = Math.min(34, Math.max(16, step * 0.5));

    const maxLat = Math.max(500, ...samples.map((s) => s.totalMs || 0));
    const latGrid = [0, 0.5, 1].map((r) => {
      const y = padT + innerH - r * innerH;
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="3 3" />' +
             '<text x="' + (padL - 6) + '" y="' + (y + 3) + '" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--mono)">' + Math.round(maxLat * r) + '</text>';
    }).join('');
    const latBars = samples.map((s, i) => {
      const cx = padL + i * step + step / 2, x = cx - barW / 2;
      const ttft = Math.min(s.totalMs || 0, s.ttftMs || 0);
      const dec = Math.max(0, (s.totalMs || 0) - ttft);
      const hT = (ttft / maxLat) * innerH;
      const hD = (dec / maxLat) * innerH;
      const tip = esc('<strong>#' + s.index + ' (' + s.promptProfile + ')</strong><br/>TTFT: ' + fmtMsCompact(s.ttftMs) + '<br/>Decode: ' + fmtMsCompact(dec) + '<br/>Total: ' + fmtMsCompact(s.totalMs));
      return (
        '<g class="svg-hover-bar" data-tip="' + tip + '">' +
          '<rect x="' + x + '" y="' + (padT + innerH - hT) + '" width="' + barW + '" height="' + Math.max(2, hT) + '" rx="2" fill="#3b82f6" />' +
          '<rect x="' + x + '" y="' + (padT + innerH - hT - hD) + '" width="' + barW + '" height="' + Math.max(1, hD) + '" rx="2" fill="#06b6d4" />' +
          '<text x="' + cx + '" y="' + (H - 12) + '" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">#' + s.index + '</text>' +
        '</g>'
      );
    }).join('');

    const maxTps = Math.max(20, ...samples.map((s) => s.tokensPerSecond || 0));
    const tpsGrid = [0, 0.5, 1].map((r) => {
      const y = padT + innerH - r * innerH;
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="3 3" />' +
             '<text x="' + (padL - 6) + '" y="' + (y + 3) + '" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--mono)">' + Math.round(maxTps * r) + '</text>';
    }).join('');
    const tpsBars = samples.map((s, i) => {
      const cx = padL + i * step + step / 2, x = cx - barW / 2;
      const tps = s.tokensPerSecond || 0;
      const h = (tps / maxTps) * innerH;
      const tip = esc('<strong>#' + s.index + '</strong><br/>TPS: ' + (tps || '-') + ' tok/s<br/>TPOT: ' + fmtMsCompact(s.tpotMs) + '/tok<br/>ITL P95: ' + fmtMsCompact(s.itlP95Ms));
      return (
        '<g class="svg-hover-bar" data-tip="' + tip + '">' +
          '<rect x="' + x + '" y="' + (padT + innerH - h) + '" width="' + barW + '" height="' + Math.max(2, h) + '" rx="3" fill="#22c55e" />' +
          '<text x="' + cx + '" y="' + (padT + innerH - h - 5) + '" text-anchor="middle" fill="var(--fg-2)" font-size="9.5" font-family="var(--mono)">' + (tps ? Math.round(tps) : '-') + '</text>' +
          '<text x="' + cx + '" y="' + (H - 12) + '" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">#' + s.index + '</text>' +
        '</g>'
      );
    }).join('');

    return (
      '<div class="grid-2">' +
        '<div class="chart-box">' +
          '<div class="chart-title"><span>' + esc(t.perfLatChart) + '</span><div class="chart-legend"><span><i class="legend-dot" style="background:#3b82f6"></i>TTFT</span><span><i class="legend-dot" style="background:#06b6d4"></i>Decode</span></div></div>' +
          '<div class="svg-wrap"><svg class="svg-chart" viewBox="0 0 ' + W + ' ' + H + '">' + latGrid + latBars + '</svg></div>' +
        '</div>' +
        '<div class="chart-box">' +
          '<div class="chart-title"><span>' + esc(t.perfTpsChart) + '</span><div class="chart-legend"><span><i class="legend-dot" style="background:#22c55e"></i>tok/s</span></div></div>' +
          '<div class="svg-wrap"><svg class="svg-chart" viewBox="0 0 ' + W + ' ' + H + '">' + tpsGrid + tpsBars + '</svg></div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildUsageModuleBarsHtml(usage) {
    const t = T();
    const entries = Object.entries(usage.byModule || {});
    if (!entries.length) return '';
    const maxTok = Math.max(1, ...entries.map(([, b]) => b.totalTokens || 0));
    return (
      '<div class="chart-box">' +
        '<div class="chart-title"><span>' + esc(t.usageModChart) + '</span><div class="chart-legend"><span><i class="legend-dot" style="background:#3b82f6"></i>Input</span><span><i class="legend-dot" style="background:#22c55e"></i>Output</span><span><i class="legend-dot" style="background:#a855f7"></i>Reasoning</span></div></div>' +
        entries.map(([mod, b]) => {
          const wIn = ((b.inputTokens / maxTok) * 100).toFixed(1);
          const visOut = Math.max(0, b.outputTokens - b.reasoningTokens);
          const wOut = ((visOut / maxTok) * 100).toFixed(1);
          const wRea = ((b.reasoningTokens / maxTok) * 100).toFixed(1);
          return (
            '<div class="bar-row">' +
              '<span class="mono xs" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(mod) + '">' + esc(mod) + '</span>' +
              '<div class="bar-track" style="display:flex">' +
                '<div style="width:' + wIn + '%;background:#3b82f6;height:100%"></div>' +
                '<div style="width:' + wOut + '%;background:#22c55e;height:100%"></div>' +
                '<div style="width:' + wRea + '%;background:#a855f7;height:100%"></div>' +
              '</div>' +
              '<span class="mono right xs">' + fmtNum(b.totalTokens) + '</span>' +
            '</div>'
          );
        }).join('') +
      '</div>'
    );
  }

  // ---------- Per-Model Panel Renderers ----------
  function renderAuthenticityPanel(m, modelIdx) {
    const t = T();
    const auth = m.authenticity;
    if (!auth || auth.overallVerdict === 'not_run') {
      return '<div class="muted small">' + esc(t.authDisabled) + '</div>';
    }
    const vCls = VERDICT_CLS[auth.overallVerdict] || 'pill-muted';
    const vLabel = t.verdicts[auth.overallVerdict] || t.verdicts.uncertain;

    const dubiasBars = (auth.dubias?.topCandidates || []).slice(0, 6).map((c, idx) => {
      const pct = c.probability !== null ? Math.round(c.probability * 1000) / 10 : 0;
      const barCls = idx === 0 && auth.dubias.expectedMatch === 'match' ? 'bar-fill-ok' : idx === 0 && auth.dubias.expectedMatch === 'mismatch' ? 'bar-fill-fail' : '';
      return (
        '<div class="bar-row">' +
          '<span class="mono xs">' + (idx + 1) + '. ' + esc(c.model) + '</span>' +
          '<div class="bar-track"><div class="bar-fill ' + barCls + '" style="width:' + Math.min(100, pct) + '%"></div></div>' +
          '<span class="mono right xs">' + (c.probability !== null ? pct.toFixed(1) + '%' : c.score) + '</span>' +
        '</div>'
      );
    }).join('');

    const mt = auth.modelTraceOpenSet;
    const tok = auth.tokenizer;
    const pi = auth.promptInjection;
    const fo = auth.forensics;
    const deg = auth.antiDegradation;

    const piVerdictCls = {
      clean: 'pill-ok',
      suspected: 'pill-warn',
      confirmed: 'pill-fail',
      harness_expected: 'pill-purple',
      inconclusive: 'pill-muted',
      not_run: 'pill-muted',
    };
    const piSectionHtml = pi
      ? '<div class="subcard stack">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<strong>' + esc(t.piTitle) + '</strong>' +
            '<span class="pill ' + (piVerdictCls[pi.verdict] || 'pill-muted') + '">' +
              esc(t.piVerdicts[pi.verdict] || pi.verdict) +
              (pi.confidencePct > 0 && pi.verdict !== 'harness_expected' ? ' · ' + pi.confidencePct + '%' : '') +
            '</span>' +
          '</div>' +
          '<div class="xs" style="color:var(--fg-2)">' + esc(pi.summary) + '</div>' +
          '<div class="grid-4">' +
            '<div class="subcard">' +
              '<div class="xs muted">' + esc(t.piBareTokens) + '</div>' +
              '<div class="mono" style="font-size:15px;font-weight:700;margin-top:2px">' + esc((pi.bareInputTokens || []).join(' / ') || '-') + ' tok</div>' +
              '<div class="xs muted mono">' + esc(t.piEstInjected) + ': ' + (pi.estimatedInjectedTokens !== null && pi.estimatedInjectedTokens !== undefined ? '~' + pi.estimatedInjectedTokens + ' tok' : '-') + '</div>' +
            '</div>' +
            '<div class="subcard">' +
              '<div class="xs muted">' + esc(t.piCacheLeak) + '</div>' +
              '<div class="mono" style="font-size:15px;font-weight:700;margin-top:2px;color:' + ((pi.unexpectedCacheReadTokens || 0) >= 256 ? 'var(--fail)' : 'var(--ok)') + '">' + fmtNum(pi.unexpectedCacheReadTokens || 0) + ' tok</div>' +
              '<div class="xs muted mono">' + (pi.dynamicBaselineDrift ? esc(t.tokDrift) : esc(t.tokStable)) + '</div>' +
            '</div>' +
            '<div class="subcard">' +
              '<div class="xs muted">' + esc(t.piSysDiff) + '</div>' +
              '<div class="mono" style="font-size:14px;font-weight:700;margin-top:2px;color:' + (pi.userSystemPromptBehavior === 'overridden_or_dropped' ? 'var(--fail)' : pi.userSystemPromptBehavior === 'honored' ? 'var(--ok)' : 'var(--muted)') + '">' +
                esc(pi.userSystemPromptBehavior === 'honored' ? t.piSysHonored : pi.userSystemPromptBehavior === 'overridden_or_dropped' ? t.piSysDropped : t.piSysUntested) +
              '</div>' +
              '<div class="xs muted mono">' + (pi.systemPromptDeltaTokens !== null && pi.systemPromptDeltaTokens !== undefined ? 'Δ ' + (pi.systemPromptDeltaTokens >= 0 ? '+' : '') + pi.systemPromptDeltaTokens + ' tok' : '-') + '</div>' +
            '</div>' +
            '<div class="subcard">' +
              '<div class="xs muted">' + esc(t.piPhantomTools) + '</div>' +
              '<div class="mono" style="font-size:15px;font-weight:700;margin-top:2px;color:' + ((pi.phantomToolsDetected || []).length > 0 || (pi.personaBleedSignals || []).length > 0 ? 'var(--fail)' : 'var(--ok)') + '">' +
                (pi.phantomToolsDetected || []).length + ' / ' + (pi.personaBleedSignals || []).length +
              '</div>' +
              '<div class="xs muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
                esc([...(pi.phantomToolsDetected || []), ...(pi.personaBleedSignals || [])].slice(0, 4).join(', ') || '-') +
              '</div>' +
            '</div>' +
          '</div>' +
          (pi.reportedExtraInstructionSummary
            ? '<div class="xs" style="color:var(--warn)"><strong>' + esc(t.piExtraSummary) + ':</strong> ' + esc(pi.reportedExtraInstructionSummary) + '</div>'
            : '') +
          ((pi.checks || []).length > 0
            ? '<div class="table-wrap"><table><thead><tr><th>' + esc(t.colProbe) + '</th><th>' + esc(t.colStatus) + '</th><th>' + esc(t.colDiag) + '</th></tr></thead><tbody>' +
                pi.checks.map((ck) =>
                  '<tr>' +
                    '<td style="font-weight:600">' + esc(ck.name) + '</td>' +
                    '<td><span class="pill ' + (PROBE_PILL[ck.status] || 'pill-muted') + '">' + esc(ck.status.toUpperCase()) + '</span></td>' +
                    '<td class="xs">' + esc(ck.detail) + (ck.evidence ? ' <span class="muted mono">(' + esc(ck.evidence) + ')</span>' : '') + '</td>' +
                  '</tr>'
                ).join('') +
              '</tbody></table></div>'
            : '') +
        '</div>'
      : '';

    const degRows = (deg?.tasks || []).map((task, ti) => {
      const tid = 'deg-' + modelIdx + '-' + ti;
      const sessionBadge = task.sessionIndex
        ? '<span class="pill pill-muted mono" style="margin-right:5px">S' + task.sessionIndex + (task.variantId ? '·' + esc(task.variantId) : '') + '</span>'
        : '';
      const sourceBadge = task.sourceBenchmark
        ? '<span class="pill pill-accent mono" style="margin-left:6px;font-size:10px">' + esc(task.sourceBenchmark) + '</span>'
        : '';
      return (
        '<tr class="probe-row" data-toggle-probe="' + tid + '">' +
          '<td style="font-weight:600">' + (PRINT_MODE ? '' : '▸ ') + sessionBadge + esc(task.name) + sourceBadge + '</td>' +
          '<td class="mono right nowrap">' + task.score + '/100</td>' +
          '<td><span class="pill ' + (task.passed ? 'pill-ok' : 'pill-fail') + '">' + (task.passed ? 'PASS' : 'FAIL') + '</span></td>' +
          '<td class="mono right nowrap">' + Math.round(task.latencyMs) + ' ms</td>' +
          '<td class="center">' + (task.reasoningObserved ? '<span class="pill pill-purple">' + esc(t.hasReasoning) + '</span>' : '<span class="muted xs">-</span>') + '</td>' +
          '<td class="xs muted">' + esc(task.diagnostic || task.error || '-') + '</td>' +
        '</tr>' +
        '<tr class="probe-detail-row' + (PRINT_MODE ? ' print-open' : '') + '" id="detail-' + tid + '"><td colspan="6">' +
          '<div class="evidence-box">' +
            '<div class="assertion-grid">' +
              (task.assertions || []).map((a) =>
                '<div class="assertion-item">' +
                  '<div style="display:flex;justify-content:space-between;gap:6px"><strong class="mono">' + esc(a.name) + '</strong><span class="pill ' + (a.passed ? 'pill-ok' : 'pill-fail') + '">' + (a.passed ? 'PASS' : 'FAIL') + '</span></div>' +
                  '<div class="xs muted">' + esc(t.expected) + ': ' + esc(a.expected || '-') + '</div>' +
                  '<div class="xs">' + esc(t.actual) + ': ' + esc(a.actual || '-') + '</div>' +
                '</div>'
              ).join('') +
            '</div>' +
            (!PRINT_MODE && task.responseExcerpt ? '<div class="xs muted">' + esc(t.modelOutputExcerpt) + '</div><pre class="code-pre">' + esc(task.responseExcerpt) + '</pre>' : '') +
          '</div>' +
        '</td></tr>'
      );
    }).join('');

    const degMultiSessionHtml = deg && (deg.sessionCount || 0) >= 1
      ? (function () {
          const sCount = deg.sessionCount || 1;
          const degProb = deg.degradationProbabilityPct ?? 0;
          const sCi = deg.sessionDegradationCi95 || [0, 0];
          const tFail = deg.taskDegradationRatePct ?? 0;
          const tCi = deg.taskDegradationCi95 || [0, 0];
          const probColor = degProb === 0 ? 'var(--ok)' : degProb <= 35 ? 'var(--warn)' : 'var(--fail)';
          const sessionPills = (deg.sessions || []).map((s) =>
            '<span class="pill ' + (s.degraded ? 'pill-fail' : 'pill-ok') + ' mono" title="' + esc(s.sessionId) + '">' +
              'S' + s.sessionIndex + ': ' + s.score + (s.degraded ? ' ⚠️' : ' ✓') + ' (' + s.passedCount + '/' + s.totalCount + ')' +
            '</span>'
          ).join(' ');
          const aggTable = sCount > 1 && (deg.taskAggregates || []).length > 0
            ? '<div class="table-wrap" style="margin-bottom:10px">' +
                '<table>' +
                  '<thead><tr><th>' + esc(t.colTask) + '</th><th class="right">' + esc(t.degPassRate) + '</th><th class="right">' + esc(t.degTaskFailRate) + '</th><th class="right">' + esc(t.degScoreRange) + '</th><th class="right">' + esc(t.colReasoning) + '</th></tr></thead>' +
                  '<tbody>' +
                    deg.taskAggregates.map((agg) =>
                      '<tr>' +
                        '<td style="font-weight:600">' + esc(agg.name) + '</td>' +
                        '<td class="right mono nowrap"><span class="pill ' + (agg.passRatePct >= 80 ? 'pill-ok' : agg.passRatePct >= 50 ? 'pill-warn' : 'pill-fail') + '">' + agg.passedRuns + '/' + agg.runs + ' (' + agg.passRatePct + '%)</span></td>' +
                        '<td class="right mono nowrap" style="color:' + (agg.degradationRatePct > 0 ? 'var(--fail)' : 'var(--ok)') + '">' + agg.degradationRatePct + '%</td>' +
                        '<td class="right mono nowrap">' + agg.meanScore + ' (' + agg.minScore + '–' + agg.maxScore + ')</td>' +
                        '<td class="right mono nowrap">' + agg.reasoningRatePct + '%</td>' +
                      '</tr>'
                    ).join('') +
                  '</tbody>' +
                '</table>' +
              '</div>'
            : '';
          const fallbackAnchors = [
            { model: 'gpt-6.3-astra (high)', score: 80.5, tier: 'frontier' },
            { model: 'gpt-6.3-astra', score: 76.5, tier: 'frontier' },
            { model: 'claude-opus-5.5', score: 72.4, tier: 'frontier' },
            { model: 'gpt-6.2-sol', score: 68.0, tier: 'strong' },
            { model: 'claude-sonnet-5.5', score: 57.9, tier: 'strong' },
            { model: 'claude-fable-5.2', score: 49.5, tier: 'lightweight' },
            { model: 'claude-haiku-5.5', score: 39.4, tier: 'lightweight' },
            { model: 'gpt-6-luna', score: 31.6, tier: 'degraded_or_weak' },
          ];
          const cmp = deg.benchmarkComparison || (function () {
            const sc = deg.overallScore;
            const sorted = [...fallbackAnchors].sort((a, b) => Math.abs(a.score - sc) - Math.abs(b.score - sc));
            const closest = sorted.filter((a, idx) => idx === 0 || Math.abs(a.score - sc) <= 5.5).slice(0, 2);
            return {
              presetBasis: deg.presetUsed || 'standard',
              closestAnchors: closest,
              positionSummary: (LOCALE === 'zh'
                ? '当前得分 ' + sc + '/100，最接近实测基准 ' + closest[0].model + ' (' + closest[0].score + ')。'
                : 'Score ' + sc + '/100 is closest to calibrated reference ' + closest[0].model + ' (' + closest[0].score + ').'),
              anchors: fallbackAnchors,
            };
          })();
          const closestNames = new Set((cmp.closestAnchors || []).map((a) => a.model));
          const anchorsDesc = [...(cmp.anchors || [])].sort((a, b) => b.score - a.score);
          const localizedPosSummary = (function () {
            if (!anchorsDesc.length) return cmp.positionSummary || '';
            const sc = deg.overallScore;
            const top = anchorsDesc[0];
            const bottom = anchorsDesc[anchorsDesc.length - 1];
            const nearest = (cmp.closestAnchors && cmp.closestAnchors[0]) || anchorsDesc[0];
            let upper = null;
            let lower = null;
            for (const a of anchorsDesc) {
              if (a.score >= sc) upper = a;
              else if (!lower) lower = a;
            }
            if (LOCALE === 'en') {
              if (sc >= top.score) return 'Score ' + sc + '/100 meets or exceeds top calibrated reference ' + top.model + ' (' + top.score + ') in the Frontier tier.';
              if (sc <= bottom.score) return 'Score ' + sc + '/100 is at or below lowest calibrated reference ' + bottom.model + ' (' + bottom.score + '), indicating lightweight or degraded performance.';
              if (upper && lower) {
                return Math.abs(sc - nearest.score) <= 2.5
                  ? 'Score ' + sc + '/100 closely matches calibrated reference ' + nearest.model + ' (' + nearest.score + ') (between ' + lower.model + ' ' + lower.score + ' and ' + upper.model + ' ' + upper.score + ').'
                  : 'Score ' + sc + '/100 falls between calibrated references ' + lower.model + ' (' + lower.score + ') and ' + upper.model + ' (' + upper.score + '), closest to ' + nearest.model + ' (' + nearest.score + ').';
              }
              return 'Score ' + sc + '/100 is closest to calibrated reference ' + nearest.model + ' (' + nearest.score + ').';
            }
            if (sc >= top.score) return '当前得分 ' + sc + '/100，达到或超过标定基准上限 ' + top.model + ' (' + top.score + ')，处于顶级旗舰区间。';
            if (sc <= bottom.score) return '当前得分 ' + sc + '/100，持平或低于最低标定基准 ' + bottom.model + ' (' + bottom.score + ')，处于轻量弱模或明显降智区间。';
            if (upper && lower) {
              return Math.abs(sc - nearest.score) <= 2.5
                ? '当前得分 ' + sc + '/100，与实测基准 ' + nearest.model + ' (' + nearest.score + ') 高度接近（介于 ' + lower.model + ' ' + lower.score + ' 与 ' + upper.model + ' ' + upper.score + ' 之间）。'
                : '当前得分 ' + sc + '/100，落于实测基准 ' + lower.model + ' (' + lower.score + ') 与 ' + upper.model + ' (' + upper.score + ') 之间，最接近 ' + nearest.model + ' (' + nearest.score + ')。';
            }
            return '当前得分 ' + sc + '/100，最接近实测基准 ' + nearest.model + ' (' + nearest.score + ')。';
          })();
          const clampedPinPct = Math.max(4, Math.min(96, deg.overallScore));
          const scoreHeroColor = deg.overallScore >= 70 ? 'var(--ok)' : deg.overallScore >= 55 ? 'var(--accent)' : deg.overallScore >= 38 ? 'var(--warn)' : 'var(--fail)';
          const rankedEntries = [
            ...anchorsDesc.map((a) => ({ kind: 'ref', model: a.model, score: a.score, isClosest: closestNames.has(a.model) })),
            { kind: 'current', model: t.degCurrentBadge, score: deg.overallScore, isClosest: false },
          ].sort((a, b) => b.score - a.score || (a.kind === 'current' ? -1 : 1));
          const benchmarkHeroHtml =
            '<div class="deg-hero">' +
              '<div class="deg-hero-top">' +
                '<div class="deg-score-big">' +
                  '<span class="deg-score-num" style="color:' + scoreHeroColor + '">' + deg.overallScore + '</span>' +
                  '<span class="mono muted small">/ 100</span>' +
                  '<div style="margin-left:4px">' +
                    '<div class="xs muted">' + esc(t.degScoreLabel) + (deg.suiteName ? ' · ' + esc(deg.suiteName) : '') + '</div>' +
                    '<div class="small" style="font-weight:600;color:var(--fg);margin-top:2px">' + esc(localizedPosSummary) + '</div>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<div class="deg-ruler-wrap">' +
                '<div class="deg-ruler-pin" style="left:' + clampedPinPct + '%">' +
                  '<span class="deg-ruler-pin-lbl">' + esc(t.degCurrentBadge) + ' ' + deg.overallScore + '</span>' +
                  '<span class="deg-ruler-pin-stem"></span>' +
                '</div>' +
                '<div class="deg-ruler-track">' +
                  '<div class="deg-zone-weak"></div>' +
                  '<div class="deg-zone-light"></div>' +
                  '<div class="deg-zone-strong"></div>' +
                  '<div class="deg-zone-frontier"></div>' +
                '</div>' +
                (cmp.anchors || []).map((a) =>
                  '<span class="deg-ruler-dot' + (closestNames.has(a.model) ? ' is-closest' : '') + '" style="left:' + Math.max(2, Math.min(98, a.score)) + '%" title="' + esc(a.model + ': ' + a.score) + '"></span>'
                ).join('') +
                '<div class="deg-ruler-ticks">' +
                  '<span>' + esc(t.degZoneWeak) + '</span>' +
                  '<span>' + esc(t.degZoneLight) + '</span>' +
                  '<span>' + esc(t.degZoneStrong) + '</span>' +
                  '<span>' + esc(t.degZoneFrontier) + '</span>' +
                '</div>' +
              '</div>' +
              '<div>' +
                '<div class="xs muted" style="margin-bottom:5px;font-weight:600">' + esc(t.degBenchRefTitle.replace('{n}', String((cmp.anchors || []).length))) + ' (' + esc(cmp.presetBasis) + ')</div>' +
                '<div class="deg-ref-grid">' +
                  rankedEntries.map((item) => {
                    if (item.kind === 'current') {
                      return '<span class="deg-ref-chip is-current">★ ' + esc(item.model) + ' · ' + item.score + '</span>';
                    }
                    const diff = Math.round((deg.overallScore - item.score) * 10) / 10;
                    const diffTxt = (diff >= 0 ? '+' : '') + diff;
                    return (
                      '<span class="deg-ref-chip' + (item.isClosest ? ' is-closest' : '') + '">' +
                        esc(item.model) + ' <strong>' + item.score + '</strong>' +
                        (item.isClosest ? ' <span class="pill pill-accent" style="padding:0 5px;font-size:9.5px">' + esc(t.degClosestTag) + ' ' + diffTxt + '</span>' : '') +
                      '</span>'
                    );
                  }).join('') +
                '</div>' +
              '</div>' +
            '</div>';
          const pillarStripHtml = (deg.pillarScores || []).length > 0
            ? '<div style="margin-bottom:10px">' +
                '<div class="xs muted" style="margin-bottom:6px;font-weight:600">' + esc(t.degPillarTitle) + (deg.suiteName ? ' · ' + esc(deg.suiteName) : '') + '</div>' +
                '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px">' +
                  deg.pillarScores.map((ps) => {
                    const pColor = ps.score >= 70 ? 'var(--ok)' : ps.score >= 45 ? 'var(--warn)' : 'var(--fail)';
                    return (
                      '<div class="subcard" style="padding:8px 10px">' +
                        '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px">' +
                          '<span class="xs" style="font-weight:600;color:var(--fg)">' + esc(ps.label) + '</span>' +
                          '<span class="mono" style="font-size:13px;font-weight:800;color:' + pColor + '">' + ps.score + '</span>' +
                        '</div>' +
                        '<div class="bar-track" style="margin:5px 0 4px;height:5px"><div class="bar-fill ' + (ps.score >= 70 ? 'ok' : ps.score >= 45 ? 'warn' : 'fail') + '" style="width:' + Math.min(100, ps.score) + '%"></div></div>' +
                        '<div class="xs muted mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(ps.source) + '">' +
                          esc(t.degWeight) + ' ' + ps.weight + '% · ' + ps.questionCount + 'Q · ' + esc(ps.source) +
                        '</div>' +
                      '</div>'
                    );
                  }).join('') +
                '</div>' +
              '</div>'
            : '';
          return (
            benchmarkHeroHtml +
            pillarStripHtml +
            '<div class="grid-4" style="margin-bottom:10px">' +
              '<div class="subcard">' +
                '<div class="xs muted">' + esc(t.degSessionProb) + '</div>' +
                '<div class="mono" style="font-size:17px;font-weight:800;margin-top:2px;color:' + probColor + '">' + degProb + '%</div>' +
                '<div class="xs muted mono">' + (deg.degradedSessionCount ?? 0) + '/' + sCount + ' S · 95% CI ' + sCi[0] + '–' + sCi[1] + '%</div>' +
              '</div>' +
              '<div class="subcard">' +
                '<div class="xs muted">' + esc(t.degTaskFailRate) + '</div>' +
                '<div class="mono" style="font-size:17px;font-weight:800;margin-top:2px;color:' + (tFail === 0 ? 'var(--ok)' : tFail <= 25 ? 'var(--warn)' : 'var(--fail)') + '">' + tFail + '%</div>' +
                '<div class="xs muted mono">' + deg.passedCount + '/' + deg.totalCount + ' PASS · CI ' + tCi[0] + '–' + tCi[1] + '%</div>' +
              '</div>' +
              '<div class="subcard">' +
                '<div class="xs muted">' + esc(t.degScoreSpread) + '</div>' +
                '<div class="mono" style="font-size:16px;font-weight:700;margin-top:2px">' + (deg.minSessionScore ?? deg.overallScore) + '–' + (deg.maxSessionScore ?? deg.overallScore) + ' <span class="xs muted">(σ=' + (deg.sessionScoreStddev ?? 0) + ')</span></div>' +
                '<div class="xs" style="margin-top:2px">' + (deg.intermittentDegradationDetected ? '<span class="pill pill-fail">' + esc(t.degIntermittentBadge) + '</span>' : '<span class="muted">' + esc(t.degStableAcross) + '</span>') + '</div>' +
              '</div>' +
              '<div class="subcard">' +
                '<div class="xs muted">' + esc(t.degSessionsOverview) + ' (' + sCount + ')</div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:5px">' + (sessionPills || '<span class="xs muted">-</span>') + '</div>' +
              '</div>' +
            '</div>' +
            aggTable
          );
        })()
      : '';

    return (
      '<div class="stack">' +
        '<div class="subcard" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px">' +
          '<div style="flex:1;min-width:240px">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong>' + esc(t.auth4Layer) + '</strong>' +
              '<span class="pill ' + vCls + '">' + esc(vLabel) + '</span>' +
            '</div>' +
            '<p class="small" style="margin:6px 0 5px;color:var(--fg-2)">' + esc(auth.summary) + '</p>' +
            (auth.reasons?.length ? '<div class="xs" style="color:var(--ok)">' + auth.reasons.map((r) => '✓ ' + esc(r)).join('<br/>') + '</div>' : '') +
            (auth.warnings?.length ? '<div class="xs" style="color:var(--warn);margin-top:5px">' + auth.warnings.map((w) => '⚠ ' + esc(w)).join('<br/>') + '</div>' : '') +
          '</div>' +
          '<div style="text-align:right">' +
            '<div class="mono" style="font-size:28px;font-weight:800;line-height:1">' + auth.confidenceScore + '<span class="small muted">/100</span></div>' +
            '<div class="xs muted" style="margin-top:4px">' + esc(t.confidenceIndex) + '</div>' +
          '</div>' +
        '</div>' +

        '<div class="grid-2">' +
          '<div class="subcard">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
              '<strong>' + esc(t.layer1Title) + '</strong>' +
              (auth.dubias ? '<span class="pill ' + (auth.dubias.expectedMatch === 'match' ? 'pill-ok' : auth.dubias.expectedMatch === 'mismatch' ? 'pill-fail' : 'pill-muted') + '">' + esc(auth.dubias.expectedMatch.toUpperCase()) + '</span>' : '') +
            '</div>' +
            (auth.dubias
              ? '<div class="xs muted mono" style="margin-bottom:6px">' + esc(t.expectedClass) + ': ' + esc(auth.dubias.expectedCategory || t.notInBank) + ' · ' + esc(t.validSamples) + ': ' + auth.dubias.usedOutputs + '</div>' + dubiasBars
              : '<div class="xs muted">' + esc(t.notRun) + '</div>') +
            (mt
              ? '<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center"><strong class="small">' + esc(t.mtOpenSetTitle) + '</strong>' +
                  '<span class="pill ' + (mt.acceptedModel ? 'pill-ok' : 'pill-muted') + '">' + esc(mt.acceptedModel || 'OPEN-SET REJECTED') + '</span></div>' +
                  '<div class="xs muted mono" style="margin-top:4px">Top-1: ' + esc(mt.prediction) + ' (' + fmtPct(mt.probability, true) + ') · ' + esc(t.unknownProb) + ': ' + fmtPct(mt.unknownProbability, true) + '</div>' +
                '</div>'
              : '') +
          '</div>' +

          '<div class="subcard stack">' +
            '<div>' +
              '<div style="display:flex;justify-content:space-between;align-items:center">' +
                '<strong>' + esc(t.layer2Title) + '</strong>' +
                (tok ? '<span class="pill ' + (tok.claimCheck?.status === 'consistent' ? 'pill-ok' : tok.claimCheck?.status === 'inconsistent' ? 'pill-fail' : 'pill-muted') + '">' + esc((tok.claimCheck?.status || tok.status).toUpperCase()) + '</span>' : '<span class="pill pill-muted">' + esc(t.notRun) + '</span>') +
              '</div>' +
              (tok
                ? '<div class="xs mono" style="margin-top:6px;line-height:1.65">' +
                    esc(t.tokResult) + ': <strong>' + (tok.verdictKind === 'unknown' ? esc(t.proprietaryTok) : esc(tok.topClassSeries + ' (' + tok.topLab + ')')) + '</strong><br/>' +
                    esc(t.tokBaseline) + ': ' + esc((tok.baselineTokens || []).join(' / ')) + (tok.baselineDrift ? ' <span class="pill pill-warn">' + esc(t.tokDrift) + '</span>' : ' <span class="muted">' + esc(t.tokStable) + '</span>') + '<br/>' +
                    esc(t.tokOverhead) + ': <strong>' + (tok.estimatedHiddenOverheadTokens ?? 0) + ' tokens</strong>' +
                  '</div>'
                : '<div class="xs muted" style="margin-top:6px">' + esc(t.tokSkippedHint) + '</div>') +
            '</div>' +
            '<div style="padding-top:10px;border-top:1px solid var(--border)">' +
              '<strong>' + esc(t.layer3Title) + '</strong>' +
              '<div class="xs mono" style="margin-top:6px;line-height:1.75">' +
                esc(t.echoedModel) + ': <strong>' + esc((fo?.reportedModelsObserved || []).join(', ') || '-') + '</strong> ' +
                (fo?.modelEchoMatchesRequested ? '<span class="pill pill-ok">' + esc(t.consistent) + '</span>' : '<span class="pill pill-warn">' + esc(t.differs) + '</span>') + '<br/>' +
                esc(t.sigForensics) + ': <span class="pill ' + (PROBE_PILL[fo?.signatureIntegrityStatus] || 'pill-muted') + '">' + esc((fo?.signatureIntegrityStatus || 'N/A').toUpperCase()) + '</span>' +
                (fo?.signatureIntegrityDetail ? ' <span class="muted">' + esc(fo.signatureIntegrityDetail) + '</span>' : '') + '<br/>' +
                esc(t.thinkingReplay) + ': <span class="muted">' + esc(fo?.thinkingDropDetail || '-') + '</span><br/>' +
                esc(t.bufferingAlerts) + ': <strong>' + (fo?.proxyBufferingIncidents ?? 0) + '</strong>' + (t.timesUnit ? ' ' + esc(t.timesUnit) : '') +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        piSectionHtml +

        (deg
          ? '<div class="subcard">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap">' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                  '<strong>' + esc(t.layer4Title) + '</strong>' +
                  (deg.capabilityTier
                    ? '<span class="pill ' + (deg.capabilityTier === 'frontier' ? 'pill-ok' : deg.capabilityTier === 'strong' ? 'pill-accent' : deg.capabilityTier === 'lightweight' ? 'pill-warn' : 'pill-fail') + '">' +
                        esc((t.degTierLabels && t.degTierLabels[deg.capabilityTier]) || deg.capabilityTier) +
                      '</span>'
                    : '') +
                '</div>' +
                '<span class="pill ' + (deg.overallScore >= 55 && !deg.intermittentDegradationDetected ? 'pill-ok' : deg.overallScore >= 40 ? 'pill-warn' : 'pill-fail') + ' mono">' +
                  deg.overallScore + '/100 (' + deg.passedCount + '/' + deg.totalCount + ' PASS · ' + (deg.sessionCount || 1) + ' Sessions)' +
                '</span>' +
              '</div>' +
              degMultiSessionHtml +
              '<div class="table-wrap">' +
                '<table>' +
                  '<thead><tr><th>' + esc(t.colTask) + '</th><th class="right">' + esc(t.colScore) + '</th><th>' + esc(t.colStatus) + '</th><th class="right">' + esc(t.colLatency) + '</th><th class="center">' + esc(t.colReasoning) + '</th><th>' + esc(t.colDiag) + '</th></tr></thead>' +
                  '<tbody>' + degRows + '</tbody>' +
                '</table>' +
              '</div>' +
            '</div>'
          : '') +
      '</div>'
    );
  }

  function renderProtocolPanel(m, modelIdx) {
    const t = T();
    const surfaces = m.protocolSummary?.surfaces || [];
    if (!surfaces.length) return '<div class="muted small">' + esc(t.protoDisabled) + '</div>';

    const pfp = m.protocolSummary?.providerFingerprint;
    const mm = m.protocolSummary?.multimodalMatrix;

    const mmPill = (st) => {
      if (st === 'pass') return '<span class="pill pill-ok">' + esc(t.mmPass) + '</span>';
      if (st === 'silent_drop') return '<span class="pill pill-fail">' + esc(t.mmSilentPill) + '</span>';
      if (st === 'fail') return '<span class="pill pill-fail">FAIL</span>';
      if (st === 'unsupported') return '<span class="pill pill-muted">' + esc(t.mmUnsup) + '</span>';
      return '<span class="pill pill-muted">' + esc(t.mmSkip) + '</span>';
    };

    const providerAndMultimodalHtml = (pfp || mm)
      ? '<div class="grid-2 print-stack">' +
          (pfp
            ? '<div class="subcard">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                  '<strong>' + esc(t.providerFpTitle) + '</strong>' +
                  '<span class="pill pill-cyan mono">' + esc(pfp.primaryMatch.name) + ' (' + pfp.primaryMatch.confidencePct + '%)</span>' +
                '</div>' +
                '<div class="xs" style="color:var(--fg-2);margin-bottom:8px">' + esc(pfp.upstreamBackendGuess) + '</div>' +
                (pfp.candidates || []).slice(0, PRINT_MODE ? 8 : 4).map((c) =>
                  '<div class="bar-row">' +
                    '<span class="xs" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(c.name) + '">' + esc(c.name) + '</span>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + Math.min(100, c.confidencePct) + '%"></div></div>' +
                    '<span class="mono right xs">' + c.confidencePct + '%</span>' +
                  '</div>'
                ).join('') +
                (!PRINT_MODE && (pfp.candidates || []).length > 4
                  ? '<details style="margin-top:6px">' +
                      '<summary class="xs" style="cursor:pointer;color:var(--accent);user-select:none">' +
                        esc(t.expandMoreProviders.replace('{n}', String(pfp.candidates.length - 4)).replace('{t}', String(pfp.candidates.length))) +
                      '</summary>' +
                      '<div style="margin-top:6px">' +
                        pfp.candidates.slice(4).map((c) =>
                          '<div class="bar-row">' +
                            '<span class="xs" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(c.name) + '">' + esc(c.name) + '</span>' +
                            '<div class="bar-track"><div class="bar-fill" style="width:' + Math.min(100, c.confidencePct) + '%"></div></div>' +
                            '<span class="mono right xs">' + c.confidencePct + '%</span>' +
                          '</div>'
                        ).join('') +
                      '</div>' +
                    '</details>'
                  : '') +
                (pfp.candidates?.[0]?.matchedSignals?.length
                  ? '<div class="xs muted" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);line-height:1.6">' +
                      pfp.candidates[0].matchedSignals.slice(0, 5).map((s) => '• ' + esc(s)).join('<br/>') +
                    '</div>'
                  : '') +
              '</div>'
            : '') +
          (mm
            ? '<div class="subcard">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                  '<strong>' + esc(t.mmTitle) + '</strong>' +
                  (mm.silentDropDetected
                    ? '<span class="pill pill-fail">' + esc(t.mmSilentDrop) + '</span>'
                    : mm.crossProtocolInconsistency
                      ? '<span class="pill pill-warn">' + esc(t.mmInconsistent) + '</span>'
                      : '<span class="pill pill-ok">' + esc(t.mmClean) + '</span>') +
                '</div>' +
                '<div class="table-wrap">' +
                  '<table>' +
                    '<thead><tr><th>' + esc(t.colSurface) + '</th><th class="center">' + esc(t.colSingleOcr) + '</th><th class="center">' + esc(t.colMultiImg) + '</th><th class="center">' + esc(t.colPdf) + '</th></tr></thead>' +
                    '<tbody>' +
                      (mm.rows || []).filter((r) => r.supported).map((r) =>
                        '<tr>' +
                          '<td class="mono xs nowrap">' + esc(r.surface) + '</td>' +
                          '<td class="center">' + mmPill(r.singleImageOcr) + '</td>' +
                          '<td class="center">' + mmPill(r.multiImage) + '</td>' +
                          '<td class="center">' + mmPill(r.pdfDocument) + '</td>' +
                        '</tr>'
                      ).join('') +
                    '</tbody>' +
                  '</table>' +
                '</div>' +
                (mm.warnings?.length
                  ? '<div class="xs" style="color:var(--warn);margin-top:8px;line-height:1.6">' + mm.warnings.map((w) => esc(w)).join('<br/>') + '</div>'
                  : '') +
              '</div>'
            : '') +
        '</div>'
      : '';

    const surfaceCards = surfaces.map((sf) => (
      '<div class="subcard">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
          '<strong class="small">' + esc(sf.label.split(' (')[0]) + '</strong>' +
          '<span class="pill ' + (!sf.supported ? 'pill-muted' : (sf.compatibilityScore ?? 0) >= 95 ? 'pill-ok' : (sf.compatibilityScore ?? 0) >= 75 ? 'pill-warn' : 'pill-fail') + ' mono">' +
            (sf.supported ? (sf.compatibilityScore ?? '-') + '%' : esc(t.unsupported)) +
          '</span>' +
        '</div>' +
        '<div class="xs muted mono" style="margin-top:5px">PASS ' + sf.passed + ' · WARN ' + sf.warned + ' · FAIL ' + sf.failed + ' · UNSUP ' + sf.unsupported + '</div>' +
      '</div>'
    )).join('');

    const allProbeRows = surfaces.map((sf, si) => {
      const rows = (sf.probes || []).map((p, pi) => {
        const pid = 'm' + modelIdx + '-s' + si + '-p' + pi;
        const openInPrint = PRINT_MODE && (p.status === 'fail' || p.status === 'warn' || sf.surface === 'harness');
        return (
          '<tr class="probe-row" data-toggle-probe="' + pid + '" data-probe-status="' + esc(p.status) + '">' +
            '<td class="mono" style="font-weight:600">' + (PRINT_MODE ? '' : '▸ ') + esc(p.id) + '<div class="xs muted" style="font-weight:400">' + esc(p.name) + '</div></td>' +
            '<td><span class="pill pill-muted">' + esc(p.category) + '</span></td>' +
            '<td><span class="pill ' + (PROBE_PILL[p.status] || 'pill-muted') + '">' + esc(p.status.toUpperCase()) + '</span></td>' +
            '<td class="right mono">' + p.latencyMs + ' ms</td>' +
            '<td class="xs" style="max-width:420px;word-break:break-word">' + esc(p.diagnostic || '-') + '</td>' +
          '</tr>' +
          '<tr class="probe-detail-row' + (openInPrint ? ' print-open' : '') + '" id="detail-' + pid + '" data-probe-detail-status="' + esc(p.status) + '"><td colspan="5">' + renderProbeEvidenceHtml(p, PRINT_MODE) + '</td></tr>'
        );
      }).join('');

      return (
        '<details class="mc-details" ' + (sf.supported || PRINT_MODE ? 'open' : '') + '>' +
          '<summary>' +
            '<span>' + esc(sf.label) + ' <span class="pill ' + (sf.supported ? 'pill-ok' : 'pill-muted') + ' mono">' + (sf.supported ? 'SUPPORTED ' + (sf.compatibilityScore ?? '-') + '%' : 'UNSUPPORTED') + '</span></span>' +
            '<span class="xs muted mono">PASS ' + sf.passed + ' / WARN ' + sf.warned + ' / FAIL ' + sf.failed + '</span>' +
          '</summary>' +
          '<div class="details-body" style="padding:0">' +
            '<div class="table-wrap" style="border:none;border-radius:0">' +
              '<table>' +
                '<thead><tr><th>' + esc(t.colProbe) + '</th><th>' + esc(t.colCategory) + '</th><th>' + esc(t.colStatus) + '</th><th class="right">' + esc(t.colLatency) + '</th><th>' + esc(t.colDiag) + '</th></tr></thead>' +
                '<tbody>' + rows + '</tbody>' +
              '</table>' +
            '</div>' +
          '</div>' +
        '</details>'
      );
    }).join('');

    return (
      '<div class="stack" data-proto-panel="' + modelIdx + '">' +
        providerAndMultimodalHtml +
        '<div class="grid-4">' + surfaceCards + '</div>' +
        '<div class="filter-group" data-proto-filter-group="' + modelIdx + '">' +
          '<button type="button" class="chip active" data-pfilter="all">' + esc(t.allProbes) + '</button>' +
          '<button type="button" class="chip" data-pfilter="fail">' + esc(t.onlyFail) + '</button>' +
          '<button type="button" class="chip" data-pfilter="warn">' + esc(t.onlyWarn) + '</button>' +
          '<button type="button" class="chip" data-pfilter="pass">' + esc(t.onlyPass) + '</button>' +
          '<button type="button" class="chip" data-pfilter="unsupported">' + esc(t.onlyUnsup) + '</button>' +
        '</div>' +
        allProbeRows +
      '</div>'
    );
  }

  function renderStabilityPanel(m) {
    const t = T();
    const stab = m.stability;
    if (!stab) return '<div class="muted small">' + esc(t.stabDisabled) + '</div>';
    const sCls = STABILITY_CLS[stab.verdict] || 'pill-ok';
    const sLabel = t.stability[stab.verdict] || t.stability.stable;

    const statusPills = Object.entries(stab.httpStatusCounts || {}).map(([code, cnt]) => {
      const cls = code === '200' ? 'pill-ok' : code === '429' ? 'pill-warn' : 'pill-fail';
      return '<span class="pill ' + cls + ' mono">HTTP ' + esc(code) + ': ' + cnt + '</span>';
    }).join(' ');

    const probeRows = (stab.probes || []).map((p) => (
      '<tr>' +
        '<td class="mono nowrap">#' + p.index + '</td>' +
        '<td class="nowrap"><span class="pill ' + (p.phase === 'burst' ? 'pill-purple' : 'pill-accent') + ' mono">' + (p.phase === 'burst' ? 'W' + p.wave + '·#' + p.slot : esc(t.seqBaseline)) + '</span></td>' +
        '<td class="nowrap"><span class="pill ' + (p.ok ? 'pill-ok' : 'pill-fail') + ' mono">' + (p.ok ? 'OK ' + p.httpStatus : 'FAIL ' + (p.httpStatus || 'ERR')) + '</span></td>' +
        '<td class="right mono">' + fmtMsCompact(p.ttftMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(p.tpotMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(p.totalMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(p.maxChunkStallMs) + '</td>' +
        '<td class="mono xs nowrap">' + esc(p.reportedModel || '-') + '</td>' +
        '<td class="xs" style="color:' + (p.error ? 'var(--fail)' : 'var(--muted)') + '">' + esc(p.error || (p.proxyBufferingDetected ? t.buffered : t.cleanStream)) + '</td>' +
      '</tr>'
    )).join('');

    return (
      '<div class="stack">' +
        '<div class="subcard" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px">' +
          '<div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong>' + esc(t.stabTitle) + '</strong>' +
              '<span class="pill ' + sCls + '">' + esc(sLabel) + '</span>' +
              '<span class="pill pill-muted mono">' + esc(t.protoLabel) + ' ' + esc(stab.protocolUsed) + ' · ' + stab.sequentialCount + ' ' + esc(t.seqWord) + ' + ' + stab.burstWaveCount + '×' + stab.concurrency + ' ' + esc(t.burstWord) + '</span>' +
            '</div>' +
            '<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">' + statusPills + '</div>' +
            (stab.warnings?.length
              ? '<div class="xs" style="color:var(--warn);margin-top:6px">' + stab.warnings.map((w) => '⚠ ' + esc(w)).join('<br/>') + '</div>'
              : '<div class="xs" style="color:var(--ok);margin-top:6px">' + esc(t.stabClean) + '</div>') +
          '</div>' +
          '<div style="display:flex;gap:16px;align-items:center">' +
            '<div style="text-align:right"><div class="mono" style="font-size:24px;font-weight:800;line-height:1">' + stab.availabilityPct.toFixed(1) + '%</div><div class="xs muted">' + esc(t.slaAvail) + ' (' + stab.successCount + '/' + stab.totalRequests + ')</div></div>' +
            '<div style="text-align:right"><div class="mono" style="font-size:24px;font-weight:800;line-height:1;color:var(--accent)">' + stab.stabilityScore + '</div><div class="xs muted">' + esc(t.stabScoreLbl) + '</div></div>' +
          '</div>' +
        '</div>' +

        '<div class="grid-4">' +
          '<div class="subcard">' +
            '<div class="xs muted">' + esc(t.seqVsBurstTtft) + '</div>' +
            '<div class="mono" style="font-size:14px;font-weight:700;margin-top:4px">' + fmtMsCompact(stab.baselineTtftMs?.p50) + ' → ' + fmtMsCompact(stab.burstTtftMs?.p50) + '</div>' +
            '<div class="xs muted mono" style="margin-top:3px">' + esc(t.degradeRatio) + ': <strong>' + (stab.ttftDegradationRatio !== null ? stab.ttftDegradationRatio + 'x' : '-') + '</strong> · ' + esc(t.jitterCv) + ' ' + (stab.ttftJitterCvPct !== null ? stab.ttftJitterCvPct + '%' : '-') + '</div>' +
          '</div>' +
          '<div class="subcard">' +
            '<div class="xs muted">' + esc(t.seqVsBurstTpot) + '</div>' +
            '<div class="mono" style="font-size:14px;font-weight:700;margin-top:4px">' + fmtMsCompact(stab.baselineTpotMs?.p50) + ' → ' + fmtMsCompact(stab.burstTpotMs?.p50) + '</div>' +
            '<div class="xs muted mono" style="margin-top:3px">' + esc(t.degradeRatio) + ': <strong>' + (stab.tpotDegradationRatio !== null ? stab.tpotDegradationRatio + 'x' : '-') + '</strong> · ' + esc(t.burstAgg) + ' ' + (stab.aggregateBurstTps ?? '-') + ' tok/s</div>' +
          '</div>' +
          '<div class="subcard">' +
            '<div class="xs muted">' + esc(t.errRateStats) + '</div>' +
            '<div class="mono" style="font-size:13px;font-weight:700;margin-top:4px">429: ' + stab.rateLimitCount + ' · 5xx: ' + stab.serverErrorCount + ' · ' + esc(t.timeoutWord) + ': ' + stab.timeoutCount + '</div>' +
            '<div class="xs muted mono" style="margin-top:3px">' + esc(t.maxStreak) + ': ' + stab.maxConsecutiveFailures + ' · ' + esc(t.dropEmpty) + ': ' + stab.incompleteStreamCount + '/' + stab.emptyResponseCount + '</div>' +
          '</div>' +
          '<div class="subcard">' +
            '<div class="xs muted">' + esc(t.stallRouting) + '</div>' +
            '<div class="mono" style="font-size:14px;font-weight:700;margin-top:4px">' + esc(t.maxStall) + ' ' + fmtMsCompact(stab.maxChunkStallMs) + '</div>' +
            '<div class="xs muted" style="margin-top:3px">' + (stab.routingDriftDetected ? '<span class="pill pill-fail">' + esc(t.routingDrift) + '</span>' : esc(t.modelStable) + ' (' + esc((stab.observedModels || []).join(', ') || '-') + ')') + '</div>' +
          '</div>' +
        '</div>' +

        buildStabilityTimelineSvg(stab) +

        '<div class="table-wrap">' +
          '<table>' +
            '<thead><tr><th>#</th><th>' + esc(t.colPhase) + '</th><th>' + esc(t.colStatus) + '</th><th class="right">TTFT</th><th class="right">TPOT</th><th class="right">' + esc(t.colTotalMs) + '</th><th class="right">' + esc(t.colMaxStall) + '</th><th>' + esc(t.colEchoModel) + '</th><th>' + esc(t.colNotes) + '</th></tr></thead>' +
            '<tbody>' + probeRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderBoundaryPanel(m) {
    const t = T();
    const b = m.boundary;
    if (!b) return '<div class="muted small">' + esc(t.bndDisabled) + '</div>';

    const tierRows = (b.contextTiers || []).map((tier) => (
      '<tr>' +
        '<td class="mono" style="font-weight:700">' + Math.round(tier.targetTokens / 1000) + 'k tok</td>' +
        '<td class="right mono muted">' + fmtNum(tier.estimatedInputTokens) + '</td>' +
        '<td class="right mono">' + (tier.reportedInputTokens !== undefined ? fmtNum(tier.reportedInputTokens) : '-') + '</td>' +
        '<td class="right mono" style="color:' + (tier.silentTruncationSuspected ? 'var(--fail);font-weight:700' : 'var(--fg-2)') + '">' + (tier.inputRatio !== undefined ? tier.inputRatio + 'x' : '-') + '</td>' +
        '<td class="center">' + (tier.headNeedleFound ? '✅' : '❌') + '</td>' +
        '<td class="center">' + (tier.middleNeedleFound ? '✅' : '❌') + '</td>' +
        '<td class="center">' + (tier.tailNeedleFound ? '✅' : '❌') + '</td>' +
        '<td class="right mono">' + fmtMsCompact(tier.ttftMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(tier.latencyMs) + '</td>' +
      '</tr>'
    )).join('');

    const probeRows = (b.probes || []).map((p) => (
      '<tr>' +
        '<td class="mono" style="font-weight:600">' + esc(p.id) + '<div class="xs muted" style="font-weight:400">' + esc(p.name) + '</div></td>' +
        '<td><span class="pill ' + (PROBE_PILL[p.status] || 'pill-muted') + '">' + esc(p.status.toUpperCase()) + '</span></td>' +
        '<td class="right mono">' + p.latencyMs + ' ms</td>' +
        '<td class="xs">' + esc(p.diagnostic) + '</td>' +
      '</tr>'
    )).join('');

    return (
      '<div class="stack">' +
        '<div class="subcard" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px">' +
          '<div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong>' + esc(t.bndTitle) + '</strong>' +
              '<span class="pill ' + (PROBE_PILL[b.status] || 'pill-muted') + '">' + esc(b.status.toUpperCase()) + '</span>' +
              '<span class="pill pill-muted mono">' + esc(t.protoLabel) + ' ' + esc(b.protocolUsed) + '</span>' +
            '</div>' +
            (b.warnings?.length
              ? '<div class="xs" style="color:var(--warn);margin-top:6px">' + b.warnings.map((w) => '⚠ ' + esc(w)).join('<br/>') + '</div>'
              : '<div class="xs" style="color:var(--ok);margin-top:6px">' + esc(t.bndClean) + '</div>') +
          '</div>' +
          '<div style="text-align:right"><div class="mono" style="font-size:24px;font-weight:800;line-height:1;color:var(--cyan)">' + b.score + '<span class="small muted">/100</span></div><div class="xs muted">' + esc(t.bndRobustness) + '</div></div>' +
        '</div>' +
        '<div class="grid-4">' +
          '<div class="subcard"><div class="xs muted">' + esc(t.bndVerifiedCtx) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:3px">' + (b.maxVerifiedContextTokens ? fmtNum(b.maxVerifiedContextTokens) + ' tok' : '-') + '</div><div class="xs" style="margin-top:3px;color:' + (b.silentContextTruncationDetected ? 'var(--fail)' : 'var(--ok)') + '">' + esc(b.silentContextTruncationDetected ? t.bndSilentTrunc : t.bndNoTrunc) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.bndTimeoutRec) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:3px;color:' + (b.timeoutRecoveryOk ? 'var(--ok)' : 'var(--fail)') + '">' + (b.timeoutRecoveryOk ? 'PASS' : 'FAIL') + '</div><div class="xs muted">' + esc(t.bndTimeoutSub) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.bndOutTrunc) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:3px;color:' + (b.outputTruncationSignalOk ? 'var(--ok)' : 'var(--warn)') + '">' + (b.outputTruncationSignalOk ? 'PASS' : 'WARN') + '</div><div class="xs muted">' + esc(t.bndOutTruncSub) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.bndUnicode) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:3px;color:' + (b.unicodeIntegrityOk ? 'var(--ok)' : 'var(--fail)') + '">' + (b.unicodeIntegrityOk ? 'PASS' : 'FAIL') + '</div><div class="xs muted">' + esc(t.bndUnicodeSub) + '</div></div>' +
        '</div>' +
        (tierRows
          ? '<div class="table-wrap"><table><thead><tr><th>' + esc(t.colCtxTier) + '</th><th class="right">' + esc(t.colEstIn) + '</th><th class="right">' + esc(t.colRepIn) + '</th><th class="right">' + esc(t.colRatio) + '</th><th class="center">' + esc(t.colHead) + '</th><th class="center">' + esc(t.colMid) + '</th><th class="center">' + esc(t.colTail) + '</th><th class="right">TTFT</th><th class="right">' + esc(t.colTotalMs) + '</th></tr></thead><tbody>' + tierRows + '</tbody></table></div>'
          : '') +
        '<div class="table-wrap"><table><thead><tr><th>' + esc(t.colBndProbe) + '</th><th>' + esc(t.colStatus) + '</th><th class="right">' + esc(t.colLatency) + '</th><th>' + esc(t.colDiag) + '</th></tr></thead><tbody>' + probeRows + '</tbody></table></div>' +
      '</div>'
    );
  }

  function renderPerformancePanel(m) {
    const t = T();
    const pf = m.performance;
    if (!pf) return '<div class="muted small">' + esc(t.perfDisabled) + '</div>';

    const distRows = [
      { label: t.perfLabels.ttfb, d: pf.ttfbMs, unit: 'ms' },
      { label: t.perfLabels.firstReasoning, d: pf.firstReasoningMs, unit: 'ms' },
      { label: t.perfLabels.ttft, d: pf.ttftMs, unit: 'ms' },
      { label: t.perfLabels.tpot, d: pf.tpotMs, unit: 'ms/tok' },
      { label: t.perfLabels.tps, d: pf.tokensPerSecond, unit: 'tok/s' },
      { label: t.perfLabels.itl, d: pf.itlP95Ms, unit: 'ms' },
      { label: t.perfLabels.total, d: pf.totalLatencyMs, unit: 'ms' },
    ].filter((r) => r.d && r.d.count > 0).map((r) => (
      '<tr>' +
        '<td style="font-weight:600">' + esc(r.label) + '</td>' +
        '<td class="right mono">' + (r.d.mean ?? '-') + ' ' + r.unit + '</td>' +
        '<td class="right mono"><strong>' + (r.d.p50 ?? '-') + '</strong> ' + r.unit + '</td>' +
        '<td class="right mono">' + (r.d.p95 ?? '-') + ' ' + r.unit + '</td>' +
        '<td class="right mono">' + (r.d.min ?? '-') + ' ' + r.unit + '</td>' +
        '<td class="right mono">' + (r.d.max ?? '-') + ' ' + r.unit + '</td>' +
      '</tr>'
    )).join('');

    const sampleRows = (pf.samples || []).map((s) => (
      '<tr>' +
        '<td class="mono">#' + s.index + '</td>' +
        '<td class="mono xs">' + esc(s.promptProfile) + '</td>' +
        '<td><span class="pill ' + (s.success ? 'pill-ok' : 'pill-fail') + '">' + (s.success ? 'OK' : 'FAIL') + '</span>' + (s.proxyBufferingDetected ? ' <span class="pill pill-warn">' + esc(t.buffered) + '</span>' : '') + '</td>' +
        '<td class="right mono">' + fmtMsCompact(s.ttfbMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(s.ttftMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(s.tpotMs) + '</td>' +
        '<td class="right mono">' + (s.tokensPerSecond ?? '-') + ' tok/s</td>' +
        '<td class="right mono">' + fmtMsCompact(s.itlP95Ms) + '</td>' +
        '<td class="right mono">' + s.contentChunkCount + '</td>' +
        '<td class="right mono">' + fmtMsCompact(s.totalMs) + '</td>' +
      '</tr>'
    )).join('');

    return (
      '<div class="stack">' +
        '<div class="grid-4">' +
          '<div class="subcard"><div class="xs muted">' + esc(t.perfTtftCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px">' + fmtMsCompact(pf.ttftMs?.p50) + '</div><div class="xs muted mono">P95 ' + fmtMsCompact(pf.ttftMs?.p95) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.perfTpotCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px">' + fmtMsCompact(pf.tpotMs?.p50) + '</div><div class="xs muted mono">' + esc(t.meanLbl) + ' ' + fmtMsCompact(pf.tpotMs?.mean) + '/tok</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.perfTpsCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px;color:var(--ok)">' + (pf.tokensPerSecond?.p50 ?? '-') + ' tok/s</div><div class="xs muted mono">' + esc(t.meanLbl) + ' ' + (pf.tokensPerSecond?.mean ?? '-') + ' tok/s</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.perfRateCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px">' + pf.successRatePct + '%</div><div class="xs muted mono">' + pf.successCount + '/' + pf.sampleCount + ' ' + esc(t.successLbl) + ' · ' + esc(t.bufferWarnLbl) + ' ' + pf.bufferedStreamCount + '</div></div>' +
        '</div>' +
        buildPerfChartsSvg(pf) +
        '<div class="table-wrap">' +
          '<table><thead><tr><th>' + esc(t.colPerfMetric) + ' (' + esc(pf.protocolUsed) + ')</th><th class="right">Mean</th><th class="right">P50</th><th class="right">P95</th><th class="right">Min</th><th class="right">Max</th></tr></thead><tbody>' + distRows + '</tbody></table>' +
        '</div>' +
        '<div class="table-wrap">' +
          '<table><thead><tr><th>#</th><th>' + esc(t.colProfile) + '</th><th>' + esc(t.colStatus) + '</th><th class="right">TTFB</th><th class="right">TTFT</th><th class="right">TPOT</th><th class="right">TPS</th><th class="right">ITL P95</th><th class="right">Chunks</th><th class="right">' + esc(t.colTotalMs) + '</th></tr></thead><tbody>' + sampleRows + '</tbody></table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderUsagePanel(m) {
    const t = T();
    const u = m.usage;
    if (!u) return '<div class="muted small">' + esc(t.usageEmpty) + '</div>';
    const ba = u.billingAudit;
    const modRows = Object.entries(u.byModule || {}).map(([mod, b]) => (
      '<tr>' +
        '<td class="mono" style="font-weight:600">' + esc(mod) + '</td>' +
        '<td class="right mono">' + b.requests + '</td>' +
        '<td class="right mono">' + fmtNum(b.inputTokens) + '</td>' +
        '<td class="right mono">' + fmtNum(b.outputTokens) + '</td>' +
        '<td class="right mono">' + fmtNum(b.reasoningTokens) + '</td>' +
        '<td class="right mono">' + fmtNum(b.cacheReadTokens) + '</td>' +
        '<td class="right mono"><strong>' + fmtNum(b.totalTokens) + '</strong></td>' +
        '<td class="right mono" style="color:var(--ok)">$' + b.costUsd.toFixed(5) + '</td>' +
      '</tr>'
    )).join('');

    const bvCls = {
      consistent: 'pill-ok',
      suspected_inflation: 'pill-fail',
      underreported_or_anomalous: 'pill-warn',
      insufficient_data: 'pill-muted',
    };

    const reconRows = (ba?.samples || []).map((s) => (
      '<tr>' +
        '<td class="mono xs" style="font-weight:600">' + esc(s.label) + '</td>' +
        '<td><span class="pill ' + (s.pureText ? 'pill-accent' : 'pill-muted') + '">' + esc(s.pureText ? t.pureText : t.nonPureText) + '</span></td>' +
        '<td class="right mono muted">' + fmtNum(s.estimatedInputTokens) + '</td>' +
        '<td class="right mono">' + fmtNum(s.reportedInputTokens) + '</td>' +
        '<td class="right mono" style="color:' + (s.inputRatio && s.inputRatio > 1.38 ? 'var(--fail);font-weight:700' : 'var(--fg-2)') + '">' + (s.inputRatio !== null ? s.inputRatio + 'x' : '-') + '</td>' +
        '<td class="right mono muted">' + fmtNum(s.estimatedOutputTokens) + '</td>' +
        '<td class="right mono">' + fmtNum(s.reportedOutputTokens) + '</td>' +
        '<td class="right mono" style="color:' + (s.outputRatio && s.outputRatio > 1.4 ? 'var(--fail);font-weight:700' : 'var(--fg-2)') + '">' + (s.outputRatio !== null ? s.outputRatio + 'x' : '-') + '</td>' +
      '</tr>'
    )).join('');

    return (
      '<div class="stack">' +
        '<div class="grid-4">' +
          '<div class="subcard"><div class="xs muted">' + esc(t.usageTotalCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px">' + fmtNum(u.totalTokens) + '</div><div class="xs muted mono">' + u.totalRequests + ' ' + esc(t.requestsLbl) + ' (' + u.successfulRequests + ' ' + esc(t.successLbl) + ')</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.usageInCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px">' + fmtNum(u.inputTokens) + '</div><div class="xs muted mono">' + esc(t.cacheReadLbl) + ' ' + fmtNum(u.cacheReadTokens) + ' · ' + esc(t.cacheWriteLbl) + ' ' + fmtNum(u.cacheWriteTokens) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.usageOutCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px">' + fmtNum(u.outputTokens) + '</div><div class="xs muted mono">' + esc(t.visibleLbl) + ' ' + fmtNum(u.visibleOutputTokens) + ' · ' + esc(t.reasoningLbl) + ' ' + fmtNum(u.reasoningTokens) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">' + esc(t.usageCostCard) + '</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px;color:var(--ok)">' + (u.estimatedCost?.priced ? '$' + u.estimatedCost.totalCostUsd.toFixed(5) : esc(t.unpriced)) + '</div><div class="xs muted mono">' + esc(t.usageCovLbl) + ' ' + u.usageReportingCoveragePct + '%</div></div>' +
        '</div>' +
        (ba
          ? '<div class="subcard stack">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
                '<strong>' + esc(t.billingTitle) + '</strong>' +
                '<span class="pill ' + (bvCls[ba.verdict] || 'pill-muted') + '">' + esc(t.billingVerdicts[ba.verdict] || t.billingVerdicts.insufficient_data) + '</span>' +
              '</div>' +
              '<div class="grid-4">' +
                '<div class="subcard"><div class="xs muted">' + esc(t.billingInRatio) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:2px">' + (ba.pureTextInputRatio ?? '-') + 'x</div><div class="xs muted mono">' + esc(t.billingDiff) + ' ' + (ba.pureTextInputDiffPct !== null ? (ba.pureTextInputDiffPct >= 0 ? '+' : '') + ba.pureTextInputDiffPct + '%' : '-') + '</div></div>' +
                '<div class="subcard"><div class="xs muted">' + esc(t.billingOutRatio) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:2px">' + (ba.pureTextOutputRatio ?? '-') + 'x</div><div class="xs muted mono">' + esc(t.billingDiff) + ' ' + (ba.pureTextOutputDiffPct !== null ? (ba.pureTextOutputDiffPct >= 0 ? '+' : '') + ba.pureTextOutputDiffPct + '%' : '-') + '</div></div>' +
                '<div class="subcard"><div class="xs muted">' + esc(t.billingSamples) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:2px">' + ba.pureTextSampleCount + '</div><div class="xs muted">' + esc(t.billingCleanSub) + '</div></div>' +
                '<div class="subcard"><div class="xs muted">' + esc(t.billingArith) + '</div><div class="mono" style="font-size:16px;font-weight:700;margin-top:2px">' + (ba.arithmeticMismatchCount === 0 ? esc(t.billingArithOk) : ba.arithmeticMismatchCount + ' ' + esc(t.billingArithBad)) + '</div><div class="xs muted">' + esc(t.billingArithSub) + '</div></div>' +
              '</div>' +
              (ba.warnings?.length
                ? '<div class="xs" style="color:var(--warn)">' + ba.warnings.map((w) => esc(w)).join('<br/>') + '</div>'
                : '<div class="xs" style="color:var(--ok)">' + esc(t.billingCleanMsg) + '</div>') +
              (reconRows
                ? '<div class="table-wrap"><table><thead><tr><th>' + esc(t.colReconReq) + '</th><th>' + esc(t.colScope) + '</th><th class="right">' + esc(t.colLocalIn) + '</th><th class="right">' + esc(t.colRepIn) + '</th><th class="right">' + esc(t.colInRatio) + '</th><th class="right">' + esc(t.colLocalOut) + '</th><th class="right">' + esc(t.colRepVisOut) + '</th><th class="right">' + esc(t.colOutRatio) + '</th></tr></thead><tbody>' + reconRows + '</tbody></table></div>'
                : '') +
            '</div>'
          : '') +
        buildUsageModuleBarsHtml(u) +
        '<div class="table-wrap">' +
          '<table>' +
            '<thead><tr><th>' + esc(t.colModule) + '</th><th class="right">' + esc(t.colReqCount) + '</th><th class="right">Input</th><th class="right">Output</th><th class="right">Reasoning</th><th class="right">Cache Read</th><th class="right">Total</th><th class="right">' + esc(t.colEstCost) + '</th></tr></thead>' +
            '<tbody>' + modRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderModelCard(m, idx) {
    const t = T();
    const slug = slugify(m.model);
    const auth = m.authenticity;
    const vKey = auth?.overallVerdict || 'not_run';
    const vCls = VERDICT_CLS[vKey] || 'pill-muted';
    const vLabel = t.verdicts[vKey] || t.verdicts.not_run;
    const stab = m.stability;
    const sCls = stab ? (STABILITY_CLS[stab.verdict] || 'pill-ok') : null;
    const totalProbes = m.protocolSummary?.totalProbes ?? 0;

    return (
      '<article class="model-card' + (globalExpanded ? ' expand-all' : '') + '" id="' + slug + '" data-model-card="' + idx + '">' +
        '<div class="model-header">' +
          '<div>' +
            '<h2 class="model-title">' +
              '<span>' + esc(m.model) + '</span>' +
              '<span class="grade-badge ' + gradeCls(m.overallGrade) + '">' + esc(m.overallGrade) + ' · ' + m.overallScore + '/100</span>' +
              '<span class="pill ' + vCls + '">' + esc(vLabel) + '</span>' +
              (stab ? '<span class="pill ' + sCls + '">SLA ' + stab.availabilityPct.toFixed(1) + '%</span>' : '') +
            '</h2>' +
            '<div class="model-meta mono">' +
              '<span>' + esc(t.familyLabel) + ': ' + esc(m.family) + '</span>' +
              '<span>' + esc(t.mainProto) + ': ' + esc(m.primaryProtocol || '-') + '</span>' +
              '<span>' + esc(t.auditDuration) + ': ' + (m.durationMs / 1000).toFixed(1) + 's</span>' +
              '<span>' + esc(t.totalConsumed) + ': ' + fmtNum(m.usage?.totalTokens ?? 0) + ' tok</span>' +
            '</div>' +
          '</div>' +
          '<div class="no-print" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm" data-card-expand-toggle="' + idx + '">' + esc(globalExpanded ? t.cardRestore : t.cardExpand) + '</button>' +
            '<a class="btn btn-sm" href="#model-summary-section">' + esc(t.backTop) + '</a>' +
          '</div>' +
        '</div>' +

        '<div class="tabs-bar" data-tabs-bar="' + idx + '">' +
          '<button type="button" class="tab-btn active" data-tab-target="auth">' + esc(t.tabAuth) + '</button>' +
          '<button type="button" class="tab-btn" data-tab-target="proto">' + esc(t.tabProto) + ' <span class="pill pill-muted mono">' + totalProbes + '</span></button>' +
          '<button type="button" class="tab-btn" data-tab-target="stab">' + esc(t.tabStab) + (stab ? ' <span class="pill ' + sCls + ' mono">' + stab.availabilityPct.toFixed(0) + '%</span>' : '') + '</button>' +
          '<button type="button" class="tab-btn" data-tab-target="boundary">' + esc(t.tabBoundary) + (m.boundary ? ' <span class="pill ' + (PROBE_PILL[m.boundary.status] || 'pill-muted') + ' mono">' + m.boundary.score + '</span>' : '') + '</button>' +
          '<button type="button" class="tab-btn" data-tab-target="perf">' + esc(t.tabPerf) + '</button>' +
          '<button type="button" class="tab-btn" data-tab-target="usage">' + esc(t.tabUsage) + '</button>' +
        '</div>' +

        '<div class="tab-panel active" data-tab-panel="auth">' +
          '<h3 class="panel-banner-title">' + esc(t.sec1) + '</h3>' +
          renderAuthenticityPanel(m, idx) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="proto">' +
          '<h3 class="panel-banner-title">' + esc(t.sec2) + '</h3>' +
          renderProtocolPanel(m, idx) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="stab">' +
          '<h3 class="panel-banner-title">' + esc(t.sec3) + '</h3>' +
          renderStabilityPanel(m) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="boundary">' +
          '<h3 class="panel-banner-title">' + esc(t.sec4) + '</h3>' +
          renderBoundaryPanel(m) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="perf">' +
          '<h3 class="panel-banner-title">' + esc(t.sec5) + '</h3>' +
          renderPerformancePanel(m) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="usage">' +
          '<h3 class="panel-banner-title">' + esc(t.sec6) + '</h3>' +
          renderUsagePanel(m) +
        '</div>' +
      '</article>'
    );
  }

  function renderAll() {
    const t = T();
    const modelsHtml = (report.models || []).map((m, idx) => renderModelCard(m, idx)).join('');
    root.innerHTML =
      renderExecutiveSummary() +
      renderSummaryTableSection() +
      renderGatewayGlobalSection() +
      '<section class="section" id="detailed-reports">' +
        '<div class="section-head">' +
          '<h2 class="section-title">' + esc(t.detailedTitle) + ' <span class="pill pill-accent mono">' + (report.models || []).length + '</span></h2>' +
        '</div>' +
        modelsHtml +
      '</section>';
    if (!PRINT_MODE) bindDynamicInputs();
  }

  function jumpToModel(slug) {
    const el = document.getElementById(slug);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('flash-highlight');
    void el.offsetWidth;
    el.classList.add('flash-highlight');
    setTimeout(() => el.classList.remove('flash-highlight'), 1800);
  }

  function refreshSummaryTbody() {
    const tbody = document.getElementById('summary-tbody');
    if (tbody) tbody.innerHTML = renderSummaryTableRows();
    document.querySelectorAll('#model-summary-section th.sortable').forEach((th) => {
      const k = th.getAttribute('data-sort');
      const base = th.textContent.replace(/ [↑↓]$/, '');
      th.textContent = base + (sortState.key === k ? (sortState.dir === 'asc' ? ' ↑' : ' ↓') : '');
    });
  }

  function bindDynamicInputs() {
    const searchEl = document.getElementById('summary-search');
    if (searchEl) {
      searchEl.addEventListener('input', (e) => {
        filterQuery = e.target.value || '';
        refreshSummaryTbody();
      });
    }
    const filterGroup = document.getElementById('summary-filters');
    if (filterGroup) {
      filterGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-filter]');
        if (!btn) return;
        filterMode = btn.getAttribute('data-filter');
        filterGroup.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === btn));
        refreshSummaryTbody();
      });
    }
    document.querySelectorAll('#model-summary-section th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const k = th.getAttribute('data-sort');
        if (sortState.key === k) sortState.dir = sortState.dir === 'asc' ? 'desc' : 'asc';
        else {
          sortState.key = k;
          sortState.dir = k === 'model' || k === 'ttft' ? 'asc' : 'desc';
        }
        refreshSummaryTbody();
      });
    });

    const catSearch = document.getElementById('catalog-search');
    if (catSearch) {
      catSearch.addEventListener('input', (e) => {
        const q = (e.target.value || '').toLowerCase().trim();
        document.querySelectorAll('#catalog-tbody tr[data-catalog-row]').forEach((tr) => {
          const hay = tr.getAttribute('data-catalog-row') || '';
          tr.style.display = !q || hay.includes(q) ? '' : 'none';
        });
      });
    }
  }

  if (!PRINT_MODE) {
    root.addEventListener('click', (e) => {
      const jumpEl = e.target.closest('[data-jump]');
      if (jumpEl) {
        e.preventDefault();
        jumpToModel(jumpEl.getAttribute('data-jump'));
        return;
      }

      const tabBtn = e.target.closest('.tab-btn');
      if (tabBtn) {
        const bar = tabBtn.closest('[data-tabs-bar]');
        const card = tabBtn.closest('.model-card');
        const target = tabBtn.getAttribute('data-tab-target');
        if (card && bar && target) {
          card.classList.remove('expand-all');
          const toggleBtn = card.querySelector('[data-card-expand-toggle]');
          if (toggleBtn) toggleBtn.textContent = T().cardExpand;
          bar.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === tabBtn));
          card.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.getAttribute('data-tab-panel') === target));
        }
        return;
      }

      const cardExpandBtn = e.target.closest('[data-card-expand-toggle]');
      if (cardExpandBtn) {
        const card = cardExpandBtn.closest('.model-card');
        if (card) {
          const on = card.classList.toggle('expand-all');
          cardExpandBtn.textContent = on ? T().cardRestore : T().cardExpand;
        }
        return;
      }

      const probeRow = e.target.closest('[data-toggle-probe]');
      if (probeRow) {
        const pid = probeRow.getAttribute('data-toggle-probe');
        const detail = document.getElementById('detail-' + pid);
        if (detail) detail.classList.toggle('open');
        return;
      }

      const pfChip = e.target.closest('button[data-pfilter]');
      if (pfChip) {
        const group = pfChip.closest('[data-proto-filter-group]');
        const panel = pfChip.closest('[data-proto-panel]');
        const f = pfChip.getAttribute('data-pfilter');
        if (group && panel) {
          group.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === pfChip));
          panel.querySelectorAll('tr[data-probe-status]').forEach((tr) => {
            const st = tr.getAttribute('data-probe-status');
            const show =
              f === 'all' ||
              (f === 'unsupported' ? (st === 'unsupported' || st === 'skipped') : st === f);
            tr.style.display = show ? '' : 'none';
            const pid = tr.getAttribute('data-toggle-probe');
            const det = pid ? document.getElementById('detail-' + pid) : null;
            if (det && !show) det.classList.remove('open');
          });
        }
      }
    });

    root.addEventListener('mouseover', (e) => {
      const bar = e.target.closest('.svg-hover-bar');
      if (bar) showTooltip(e, bar.getAttribute('data-tip') || '');
    });
    root.addEventListener('mousemove', (e) => {
      if (tooltip.style.display === 'block') moveTooltip(e);
    });
    root.addEventListener('mouseout', (e) => {
      const bar = e.target.closest('.svg-hover-bar');
      if (bar) hideTooltip();
    });

    const backTopBtn = document.getElementById('back-to-top');
    window.addEventListener('scroll', () => {
      backTopBtn.classList.toggle('visible', window.scrollY > 360);
    }, { passive: true });
    backTopBtn.addEventListener('click', () => {
      const target = document.getElementById('model-summary-section') || document.body;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    renderTopChrome();
  }

  renderAll();
})();
</script>
</body>
</html>`;
}
