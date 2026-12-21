import type { AuditReport } from './types.js';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
 * Generates a completely self-contained, zero-CDN, offline-ready interactive HTML report.
 * Structure:
 *  - Executive summary header & KPI cards + aggregated risk callouts
 *  - Sortable, filterable multi-model summary comparison table (click any row to smooth-scroll to details)
 *  - Collapsible Gateway Discovery catalog & Auxiliary probe evidence
 *  - Per-model deep-dive cards with 5 interactive tabs (Authenticity, Protocol Matrix w/ expandable evidence,
 *    API Stability & Concurrency Burst SVG timeline, TTFT/TPOT/TPS SVG charts, Usage & Cost SVG breakdown)
 */
export function formatInteractiveHtmlReport(report: AuditReport): string {
  const titleModels =
    report.models.length === 1
      ? report.models[0].model
      : `${report.models.length} Models`;
  const embeddedData = safeJsonForScript(report);

  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Model-Check 交互式审计报告 · ${escapeHtml(titleModels)} (${escapeHtml(report.id)})</title>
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
    --sans: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', sans-serif;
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
    display: inline-flex; align-items: center; gap: 6px;
    padding: 6px 12px; border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg-2);
    font-size: 12px; font-weight: 500; cursor: pointer;
    transition: background .15s, border-color .15s, color .15s;
  }
  .btn:hover { background: var(--surface-hover); border-color: var(--border-strong); color: var(--fg); text-decoration: none; }
  .btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .btn-primary:hover { filter: brightness(1.08); color: #fff; }
  .btn-sm { padding: 4px 9px; font-size: 11px; border-radius: 6px; }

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
    display: inline-flex; align-items: center; gap: 6px;
    padding: 4px 10px; border-radius: 8px; font-weight: 700; font-family: var(--mono);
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
  th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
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
  .pdot { font-size: 10px; font-family: var(--mono); padding: 1px 5px; border-radius: 4px; font-weight: 600; }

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
  .panel-banner-title { display: none; font-size: 14px; font-weight: 700; margin: 0 0 14px; color: var(--accent); }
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
  .assertion-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 8px; }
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
  @media print {
    .topbar, #back-to-top, .toolbar, .tabs-bar { display: none !important; }
    .model-card .tab-panel { display: block !important; border-top: 1px solid #ccc; }
    body { background: #fff; color: #000; }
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
        <div class="brand-title">Model-Check · 大模型全维度质量审计报告</div>
        <div class="brand-sub mono" id="top-meta-line">${escapeHtml(report.baseUrl)} · ${escapeHtml(report.id)} · ${escapeHtml(report.preset)}</div>
      </div>
    </div>
    <nav class="nav-pills">
      <a class="btn btn-sm" href="#top-summary">总览摘要</a>
      <a class="btn btn-sm" href="#model-summary-section">模型对比表</a>
      <a class="btn btn-sm" href="#gateway-global">网关目录与公共接口</a>
      <a class="btn btn-sm" href="#detailed-reports">各模型详情</a>
      <button type="button" class="btn btn-sm" id="btn-expand-all">展开全部视图</button>
      <button type="button" class="btn btn-sm" id="btn-theme">🌙 深色模式</button>
    </nav>
  </div>
</header>

<main class="container" id="app-root">
  <noscript>
    <div class="card">请启用 JavaScript 以浏览交互式 Model-Check 审计报告。</div>
  </noscript>
</main>

<button type="button" id="back-to-top" title="返回顶部汇总表">↑ 返回汇总表</button>

<script id="mc-report-data" type="application/json">${embeddedData}</script>
<script>
(function () {
  'use strict';

  const report = JSON.parse(document.getElementById('mc-report-data').textContent);
  const root = document.getElementById('app-root');
  const tooltip = document.getElementById('mc-tooltip');

  const VERDICT_META = {
    verified_authentic: { label: '高度可信 · 真模型无掺水', cls: 'pill-ok' },
    likely_authentic: { label: '大概率真实模型', cls: 'pill-ok' },
    suspected_mismatch: { label: '疑似不一致 / 存在降智风险', cls: 'pill-warn' },
    likely_spoofed: { label: '高度疑似套壳 / 冒充模型', cls: 'pill-fail' },
    uncertain: { label: '证据不足 / 结论待定', cls: 'pill-muted' },
    unregistered: { label: '指纹库未收录 (仅协议与能力检验)', cls: 'pill-accent' },
    not_run: { label: '未执行', cls: 'pill-muted' },
  };

  const STABILITY_META = {
    rock_solid: { label: '极稳定 (Rock Solid)', cls: 'pill-ok' },
    stable: { label: '稳定 (Stable)', cls: 'pill-ok' },
    degraded: { label: '轻度退化 / 抖动', cls: 'pill-warn' },
    unstable: { label: '不稳定 / 易出错', cls: 'pill-fail' },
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

  function fmtMs(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '-';
    return v >= 1000 ? (v / 1000).toFixed(2) + ' s' : Number(v).toFixed(1) + ' ms';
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

  // ---------- Executive Summary Section ----------
  function renderExecutiveSummary() {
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

    // Collect key callouts across all models
    const callouts = [];
    for (const m of models) {
      if (m.authenticity && (m.authenticity.overallVerdict === 'likely_spoofed' || m.authenticity.overallVerdict === 'suspected_mismatch')) {
        callouts.push({
          level: 'fail',
          model: m.model,
          text: '[' + m.model + '] 真实性告警：' + m.authenticity.summary,
        });
      }
      if (m.stability && m.stability.warnings && m.stability.warnings.length) {
        for (const w of m.stability.warnings) {
          callouts.push({
            level: m.stability.verdict === 'unstable' ? 'fail' : 'warn',
            model: m.model,
            text: '[' + m.model + '] 稳定性：' + w,
          });
        }
      }
      if (m.protocolSummary) {
        if (m.protocolSummary.multimodalMatrix?.warnings?.length) {
          for (const w of m.protocolSummary.multimodalMatrix.warnings) {
            callouts.push({
              level: m.protocolSummary.multimodalMatrix.silentDropDetected ? 'fail' : 'warn',
              model: m.model,
              text: '[' + m.model + '] ' + w,
            });
          }
        }
        const failedProbes = [];
        for (const sf of m.protocolSummary.surfaces || []) {
          for (const p of sf.probes || []) {
            if (p.status === 'fail') failedProbes.push(p.id);
          }
        }
        if (failedProbes.length > 0) {
          callouts.push({
            level: 'warn',
            model: m.model,
            text: '[' + m.model + '] 协议兼容失败 (' + failedProbes.length + ' 项)：' + failedProbes.slice(0, 6).join(', ') + (failedProbes.length > 6 ? ' ...' : ''),
          });
        }
      }
      if (m.boundary?.silentContextTruncationDetected) {
        callouts.push({
          level: 'fail',
          model: m.model,
          text: '[' + m.model + '] 🚨 超长上下文疑似静默截断！详见该模型「边界与长上下文」标签页。',
        });
      }
      if (m.usage?.billingAudit?.verdict === 'suspected_inflation') {
        callouts.push({
          level: 'warn',
          model: m.model,
          text: '[' + m.model + '] ⚠️ 用量双向对账疑似虚标：纯文本 Input=' + (m.usage.billingAudit.pureTextInputRatio ?? '-') + 'x / Output=' + (m.usage.billingAudit.pureTextOutputRatio ?? '-') + 'x。',
        });
      }
    }

    const totalCostStr = report.totalUsage?.estimatedCost?.priced
      ? '$' + report.totalUsage.estimatedCost.totalCostUsd.toFixed(5) + ' USD'
      : '部分模型未定价';

    return (
      '<section class="section" id="top-summary">' +
        '<div class="card">' +
          '<div class="section-head">' +
            '<div>' +
              '<h1 style="margin:0;font-size:21px;letter-spacing:-0.015em">全维度模型质量审计总览</h1>' +
              '<div class="small muted mono" style="margin-top:4px">' +
                '目标接口: ' + esc(report.baseUrl) +
                ' · 预设: ' + esc(report.preset) +
                ' · 耗时: ' + (report.durationMs / 1000).toFixed(1) + 's' +
                ' · 生成时间: ' + esc((report.finishedAt || report.createdAt || '').replace('T', ' ').slice(0, 19)) +
              '</div>' +
            '</div>' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
              '<span class="pill pill-accent mono">Run ' + esc(report.id) + '</span>' +
              '<span class="pill ' + (report.status === 'completed' ? 'pill-ok' : 'pill-warn') + '">' + esc(report.status.toUpperCase()) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="kpi-grid">' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">审计模型数</div>' +
              '<div class="kpi-val mono">' + models.length + (report.discovery ? ' <span class="small muted">/ ' + report.discovery.totalCount + ' 已发现</span>' : '') + '</div>' +
              '<div class="kpi-sub">覆盖真伪指纹 · 协议 · 性能 · 稳定性</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">模型真实性验证</div>' +
              '<div class="kpi-val mono" style="color:' + (suspectCount > 0 ? 'var(--fail)' : 'var(--ok)') + '">' +
                authenticOk + ' / ' + models.length +
              '</div>' +
              '<div class="kpi-sub">' + (suspectCount > 0 ? '⚠️ ' + suspectCount + ' 个模型疑似异常' : '未检出掺水或套壳异常') + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">平均协议兼容分</div>' +
              '<div class="kpi-val mono">' + (avgCompat !== null ? Math.round(avgCompat) + '%' : '-') + '</div>' +
              '<div class="kpi-sub">跨 OpenAI / Responses / Anthropic / Gemini</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">API 稳定性 SLA</div>' +
              '<div class="kpi-val mono" style="color:' + (avgSla === null ? 'var(--muted)' : avgSla >= 98 ? 'var(--ok)' : avgSla >= 90 ? 'var(--warn)' : 'var(--fail)') + '">' +
                (avgSla !== null ? avgSla.toFixed(1) + '%' : '-') +
              '</div>' +
              '<div class="kpi-sub">平均稳定性得分: ' + (avgStabScore !== null ? Math.round(avgStabScore) + '/100' : '未运行') + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">最佳流式性能</div>' +
              '<div class="kpi-val mono">' + (fastestTtft ? fmtMsCompact(fastestTtft.val) : '-') + '</div>' +
              '<div class="kpi-sub">最快 TTFT' + (fastestTps ? ' · 峰值 ' + fastestTps.val + ' tok/s' : '') + '</div>' +
            '</div>' +
            '<div class="kpi-card">' +
              '<div class="kpi-label">本次总用量与估算费用</div>' +
              '<div class="kpi-val mono">' + fmtNum(report.totalUsage?.totalTokens ?? 0) + ' <span class="xs muted">tok</span></div>' +
              '<div class="kpi-sub mono" style="color:var(--ok)">' + esc(totalCostStr) + '</div>' +
            '</div>' +
          '</div>' +
          (callouts.length > 0
            ? '<div class="callout-list">' +
                callouts.slice(0, 8).map((c) =>
                  '<div class="callout callout-' + c.level + '">' +
                    '<span>' + (c.level === 'fail' ? '🚨' : '⚠️') + '</span>' +
                    '<div style="flex:1">' + esc(c.text) + '</div>' +
                    '<a class="btn btn-sm" href="#' + slugify(c.model) + '" data-jump="' + slugify(c.model) + '">定位 ↓</a>' +
                  '</div>'
                ).join('') +
              '</div>'
            : '<div class="callout callout-ok"><span>✅</span><div>所有已测模型未发现高危真实性异常、严重协议故障或明显稳定性问题。</div></div>') +
        '</div>' +
      '</section>'
    );
  }

  // ---------- Multi-Model Summary Table (Interactive Sort + Filter + Jump) ----------
  let sortState = { key: 'overallScore', dir: 'desc' };
  let filterMode = 'all';
  let filterQuery = '';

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
        const badProto = (m.protocolSummary?.failed ?? 0) > 0;
        const badStab = m.stability && (m.stability.verdict === 'degraded' || m.stability.verdict === 'unstable');
        return Boolean(badAuth || badProto || badStab);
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
      return '<tr><td colspan="8" class="center muted" style="padding:24px">没有匹配当前筛选条件的模型。</td></tr>';
    }

    return models.map((m) => {
      const slug = slugify(m.model);
      const auth = m.authenticity;
      const vm = VERDICT_META[auth?.overallVerdict || 'not_run'] || VERDICT_META.not_run;
      const stab = m.stability;
      const sm = stab ? (STABILITY_META[stab.verdict] || STABILITY_META.stable) : null;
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

      const degLine = auth?.antiDegradation
        ? '防降智 ' + auth.antiDegradation.overallScore + '/100 (' + auth.antiDegradation.passedCount + '/' + auth.antiDegradation.totalCount + ')'
        : '';
      const fpLine = auth?.dubias
        ? 'Top-1: ' + auth.dubias.prediction + ' (' + fmtPct(auth.dubias.probability, true) + ')'
        : '';

      const stabSub = stab
        ? '并发退化 ' + (stab.ttftDegradationRatio !== null ? stab.ttftDegradationRatio + 'x' : '-') +
          ' · 卡顿 ' + (stab.maxChunkStallMs !== null ? Math.round(stab.maxChunkStallMs) + 'ms' : '-') +
          (stab.failureCount > 0 ? ' · 失败 ' + stab.failureCount : '')
        : '未启用';

      return (
        '<tr class="summary-row" data-jump="' + slug + '">' +
          '<td>' +
            '<div class="mono" style="font-weight:700;font-size:13px">' + esc(m.model) + '</div>' +
            '<div class="xs muted">' + esc(m.family) + ' · 主协议 ' + esc(m.primaryProtocol || '-') + ' · ' + (m.durationMs / 1000).toFixed(1) + 's</div>' +
          '</td>' +
          '<td>' +
            '<span class="grade-badge ' + gradeCls(m.overallGrade) + '">' + esc(m.overallGrade) + ' · ' + m.overallScore + '</span>' +
          '</td>' +
          '<td>' +
            '<span class="pill ' + vm.cls + '">' + esc(vm.label) + '</span>' +
            '<div class="xs muted mono" style="margin-top:4px">' + esc([fpLine, degLine].filter(Boolean).join(' · ')) + '</div>' +
          '</td>' +
          '<td>' +
            '<div class="mono" style="font-weight:700">' + (m.protocolSummary?.overallCompatibilityScore !== null && m.protocolSummary?.overallCompatibilityScore !== undefined ? m.protocolSummary.overallCompatibilityScore + '%' : '-') + '</div>' +
            '<div class="proto-dots">' + protoDots + '</div>' +
            (m.protocolSummary?.providerFingerprint
              ? '<div class="xs muted" style="margin-top:3px">疑似: ' + esc(m.protocolSummary.providerFingerprint.primaryMatch.name) + '</div>'
              : '') +
            (m.protocolSummary?.multimodalMatrix?.silentDropDetected
              ? '<span class="pill pill-fail" style="margin-top:3px">🚨 静默丢图/附件</span>'
              : '') +
          '</td>' +
          '<td>' +
            (stab
              ? '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                  '<span class="mono" style="font-weight:700">' + stab.availabilityPct.toFixed(1) + '%</span>' +
                  '<span class="pill ' + sm.cls + '">' + stab.stabilityScore + '分</span>' +
                '</div>' +
                '<div class="xs muted mono" style="margin-top:3px">' + esc(stabSub) + '</div>'
              : '<span class="muted xs">未运行</span>') +
          '</td>' +
          '<td class="mono">' +
            '<div style="font-weight:600">TTFT ' + fmtMsCompact(ttftVal) + '</div>' +
            '<div class="xs muted">TPOT ' + fmtMsCompact(tpotVal) + (tpsVal ? ' · ' + tpsVal + ' tok/s' : '') + '</div>' +
          '</td>' +
          '<td class="mono right">' +
            '<div style="font-weight:600">' + fmtNum(m.usage?.totalTokens ?? 0) + ' tok</div>' +
            '<div class="xs" style="color:var(--ok)">' + (m.usage?.estimatedCost?.priced ? '$' + m.usage.estimatedCost.totalCostUsd.toFixed(5) : '-') + '</div>' +
          '</td>' +
          '<td class="right">' +
            '<a class="btn btn-sm btn-primary" href="#' + slug + '" data-jump="' + slug + '">查看详情 ↓</a>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function renderSummaryTableSection() {
    const arrow = (k) => sortState.key === k ? (sortState.dir === 'asc' ? ' ↑' : ' ↓') : '';
    return (
      '<section class="section" id="model-summary-section">' +
        '<div class="card">' +
          '<div class="section-head">' +
            '<div>' +
              '<h2 class="section-title">模型汇总对比表 <span class="pill pill-accent mono">' + (report.models || []).length + ' 模型</span></h2>' +
              '<div class="xs muted" style="margin-top:2px">点击任意行或「查看详情 ↓」可平滑跳转至下方对应模型的深度审计面板；点击表头可排序。</div>' +
            '</div>' +
          '</div>' +
          '<div class="toolbar">' +
            '<input type="search" class="search-input" id="summary-search" placeholder="筛选模型 ID 或家族..." value="' + esc(filterQuery) + '" />' +
            '<div class="filter-group" id="summary-filters">' +
              '<button type="button" class="chip ' + (filterMode === 'all' ? 'active' : '') + '" data-filter="all">全部 (' + (report.models || []).length + ')</button>' +
              '<button type="button" class="chip ' + (filterMode === 'authentic' ? 'active' : '') + '" data-filter="authentic">真模型可信</button>' +
              '<button type="button" class="chip ' + (filterMode === 'stable' ? 'active' : '') + '" data-filter="stable">API 稳定</button>' +
              '<button type="button" class="chip ' + (filterMode === 'issues' ? 'active' : '') + '" data-filter="issues">存在告警 / 失败</button>' +
            '</div>' +
          '</div>' +
          '<div class="table-wrap">' +
            '<table>' +
              '<thead><tr>' +
                '<th class="sortable" data-sort="model">模型 ID' + arrow('model') + '</th>' +
                '<th class="sortable" data-sort="overallScore">综合评级' + arrow('overallScore') + '</th>' +
                '<th class="sortable" data-sort="confidence">真实性与防降智' + arrow('confidence') + '</th>' +
                '<th class="sortable" data-sort="compat">多协议兼容' + arrow('compat') + '</th>' +
                '<th class="sortable" data-sort="sla">API 稳定性 (SLA)' + arrow('sla') + '</th>' +
                '<th class="sortable" data-sort="ttft">首 Token / 单 Token / 吞吐' + arrow('ttft') + '</th>' +
                '<th class="sortable right" data-sort="tokens">用量与费用' + arrow('tokens') + '</th>' +
                '<th class="right">跳转</th>' +
              '</tr></thead>' +
              '<tbody id="summary-tbody">' + renderSummaryTableRows() + '</tbody>' +
            '</table>' +
          '</div>' +
        '</div>' +
      '</section>'
    );
  }

  // ---------- Gateway Discovery & Auxiliary Global Section ----------
  function renderProbeEvidenceHtml(probe) {
    const assertionsHtml = (probe.assertions || []).map((a) => {
      const cls = a.passed ? 'pill-ok' : a.severity === 'observation' ? 'pill-warn' : 'pill-fail';
      return (
        '<div class="assertion-item">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
            '<span class="mono" style="font-weight:600">' + esc(a.name) + '</span>' +
            '<span class="pill ' + cls + '">' + (a.passed ? 'PASS' : a.severity.toUpperCase()) + '</span>' +
          '</div>' +
          '<div class="xs muted" style="margin-top:4px">期望: <span class="mono">' + esc(a.expected || '-') + '</span></div>' +
          '<div class="xs" style="margin-top:2px;word-break:break-word">实际: <span class="mono">' + esc(a.actual || '-') + '</span></div>' +
        '</div>'
      );
    }).join('');

    const turnsHtml = (probe.turns || []).map((t, idx) => (
      '<div class="subcard" style="padding:10px 12px">' +
        '<div class="xs mono" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:6px">' +
          '<span><strong>Turn ' + (idx + 1) + '</strong> · ' + esc(t.method) + ' ' + esc(t.url) + '</span>' +
          '<span class="pill ' + (t.httpStatus >= 200 && t.httpStatus < 300 ? 'pill-ok' : 'pill-warn') + '">HTTP ' + t.httpStatus + ' · ' + t.latencyMs + 'ms</span>' +
        '</div>' +
        (t.bodyPreview ? '<div class="xs muted">Request Payload (已脱敏)</div><pre class="code-pre">' + esc(t.bodyPreview) + '</pre>' : '') +
        (t.responseBodyPreview ? '<div class="xs muted" style="margin-top:6px">Response Excerpt</div><pre class="code-pre">' + esc(t.responseBodyPreview) + '</pre>' : '') +
      '</div>'
    )).join('');

    return (
      '<div class="evidence-box">' +
        '<div class="xs muted">' + esc(probe.description || '') + '</div>' +
        (assertionsHtml ? '<div class="assertion-grid">' + assertionsHtml + '</div>' : '') +
        (turnsHtml ? '<div class="stack">' + turnsHtml + '</div>' : '') +
      '</div>'
    );
  }

  function renderGatewayGlobalSection() {
    const disc = report.discovery;
    const aux = report.auxiliaryProbes || [];
    const auditedSet = new Set((report.models || []).map((m) => m.model));

    const surfaceCards = (disc?.surfaceChecks || []).map((s) => (
      '<div class="subcard">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
          '<strong class="small">' + esc(s.surface) + '</strong>' +
          '<span class="pill ' + (s.ok ? 'pill-ok' : 'pill-muted') + '">HTTP ' + s.httpStatus + '</span>' +
        '</div>' +
        '<div class="xs muted mono" style="margin-top:4px;word-break:break-all">' + esc(s.url) + '</div>' +
        '<div class="xs mono" style="margin-top:6px">发现 <strong>' + s.modelCount + '</strong> 个模型 · ' + s.latencyMs + ' ms</div>' +
      '</div>'
    )).join('');

    const catalogRows = (disc?.models || []).map((m) => {
      const audited = auditedSet.has(m.id);
      return (
        '<tr data-catalog-row="' + esc((m.id + ' ' + (m.displayName || '') + ' ' + m.family).toLowerCase()) + '">' +
          '<td class="mono" style="font-weight:600">' + esc(m.id) + '</td>' +
          '<td>' + esc(m.displayName || '-') + '</td>' +
          '<td><span class="pill pill-muted">' + esc(m.family) + '</span></td>' +
          '<td class="center">' + (m.inFingerprintBank ? '<span class="pill pill-ok">已收录</span>' : '<span class="pill pill-muted">未收录</span>') + '</td>' +
          '<td class="mono xs">' + esc(m.expectedBankCategory || '-') + '</td>' +
          '<td class="right">' +
            (audited
              ? '<a class="btn btn-sm" href="#' + slugify(m.id) + '" data-jump="' + slugify(m.id) + '">已测 · 跳转 ↓</a>'
              : '<span class="xs muted">未选测</span>') +
          '</td>' +
        '</tr>'
      );
    }).join('');

    const auxRows = aux.map((p, idx) => {
      const pid = 'aux-' + idx;
      return (
        '<tr class="probe-row" data-toggle-probe="' + pid + '">' +
          '<td class="mono" style="font-weight:600">▸ ' + esc(p.id) + '<div class="xs muted" style="font-weight:400">' + esc(p.name) + '</div></td>' +
          '<td><span class="pill ' + (PROBE_PILL[p.status] || 'pill-muted') + '">' + esc(p.status.toUpperCase()) + '</span></td>' +
          '<td class="right mono">' + p.latencyMs + ' ms</td>' +
          '<td class="small">' + esc(p.diagnostic || '-') + '</td>' +
        '</tr>' +
        '<tr class="probe-detail-row" id="detail-' + pid + '"><td colspan="4">' + renderProbeEvidenceHtml(p) + '</td></tr>'
      );
    }).join('');

    return (
      '<section class="section" id="gateway-global">' +
        '<div class="stack">' +
          (disc
            ? '<details class="mc-details">' +
                '<summary><span>网关发现的模型目录 <span class="pill pill-accent mono">' + disc.totalCount + ' 模型</span></span><span class="xs muted">点击展开 / 折叠 ▾</span></summary>' +
                '<div class="details-body stack">' +
                  '<div class="grid-3">' + surfaceCards + '</div>' +
                  '<input type="search" class="search-input" id="catalog-search" placeholder="搜索目录中的模型 ID / 名称 / 家族..." />' +
                  '<div class="table-wrap">' +
                    '<table>' +
                      '<thead><tr><th>Model ID</th><th>显示名称</th><th>家族</th><th class="center">指纹库</th><th>预期归类</th><th class="right">本次状态</th></tr></thead>' +
                      '<tbody id="catalog-tbody">' + catalogRows + '</tbody>' +
                    '</table>' +
                  '</div>' +
                '</div>' +
              '</details>'
            : '') +
          (aux.length > 0
            ? '<details class="mc-details">' +
                '<summary><span>网关公共接口与鉴权边界探测 <span class="pill pill-accent mono">' + aux.length + ' 项</span></span><span class="xs muted">点击展开查看原始请求/响应 ▾</span></summary>' +
                '<div class="details-body">' +
                  '<div class="table-wrap">' +
                    '<table>' +
                      '<thead><tr><th>探针</th><th>状态</th><th class="right">耗时</th><th>诊断摘要</th></tr></thead>' +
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
    const probes = stab.probes || [];
    if (!probes.length) return '';
    const W = Math.max(660, probes.length * 46 + 80);
    const H = 220;
    const padL = 54, padR = 20, padT = 20, padB = 42;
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
        '<strong>#' + p.index + ' (' + (p.phase === 'burst' ? '并发波 W' + p.wave + ' #' + p.slot : '串行基线') + ')</strong><br/>' +
        '状态: ' + (p.ok ? 'OK (HTTP ' + p.httpStatus + ')' : 'FAIL (HTTP ' + p.httpStatus + ' ' + (p.errorCategory || '') + ')') + '<br/>' +
        '总耗时: ' + fmtMsCompact(p.totalMs) + ' · TTFT: ' + fmtMsCompact(p.ttftMs) + '<br/>' +
        'TPOT: ' + fmtMsCompact(p.tpotMs) + ' · 最大卡顿: ' + fmtMsCompact(p.maxChunkStallMs) +
        (p.error ? '<br/><span style="color:var(--fail)">' + p.error.slice(0, 120) + '</span>' : '')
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
          '<span>多波次稳定性延迟时序图 (ms)</span>' +
          '<div class="chart-legend">' +
            '<span><i class="legend-dot" style="background:#3b82f6"></i>串行 TTFT</span>' +
            '<span><i class="legend-dot" style="background:#22c55e"></i>串行解码</span>' +
            '<span><i class="legend-dot" style="background:#8b5cf6"></i>并发 TTFT</span>' +
            '<span><i class="legend-dot" style="background:#06b6d4"></i>并发解码</span>' +
            '<span><i class="legend-dot" style="background:var(--fail)"></i>失败/异常</span>' +
          '</div>' +
        '</div>' +
        '<div class="svg-wrap">' +
          '<svg class="svg-chart" viewBox="0 0 ' + W + ' ' + H + '">' + yTicks + bars + '</svg>' +
        '</div>' +
      '</div>'
    );
  }

  function buildPerfChartsSvg(pf) {
    const samples = pf.samples || [];
    if (!samples.length) return '';
    const W = 520, H = 200, padL = 52, padR = 16, padT = 18, padB = 34;
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const step = innerW / samples.length;
    const barW = Math.min(34, Math.max(16, step * 0.5));

    // Chart 1: Stacked TTFT + Decode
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
      const tip = esc('<strong>样本 #' + s.index + ' (' + s.promptProfile + ')</strong><br/>TTFT: ' + fmtMsCompact(s.ttftMs) + '<br/>解码段: ' + fmtMsCompact(dec) + '<br/>总耗时: ' + fmtMsCompact(s.totalMs));
      return (
        '<g class="svg-hover-bar" data-tip="' + tip + '">' +
          '<rect x="' + x + '" y="' + (padT + innerH - hT) + '" width="' + barW + '" height="' + Math.max(2, hT) + '" rx="2" fill="#3b82f6" />' +
          '<rect x="' + x + '" y="' + (padT + innerH - hT - hD) + '" width="' + barW + '" height="' + Math.max(1, hD) + '" rx="2" fill="#06b6d4" />' +
          '<text x="' + cx + '" y="' + (H - 14) + '" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">#' + s.index + '</text>' +
        '</g>'
      );
    }).join('');

    // Chart 2: TPS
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
      const tip = esc('<strong>样本 #' + s.index + '</strong><br/>Output TPS: ' + (tps || '-') + ' tok/s<br/>TPOT: ' + fmtMsCompact(s.tpotMs) + '/tok<br/>ITL P95: ' + fmtMsCompact(s.itlP95Ms));
      return (
        '<g class="svg-hover-bar" data-tip="' + tip + '">' +
          '<rect x="' + x + '" y="' + (padT + innerH - h) + '" width="' + barW + '" height="' + Math.max(2, h) + '" rx="3" fill="#22c55e" />' +
          '<text x="' + cx + '" y="' + (padT + innerH - h - 5) + '" text-anchor="middle" fill="var(--fg-2)" font-size="9.5" font-family="var(--mono)">' + (tps ? Math.round(tps) : '-') + '</text>' +
          '<text x="' + cx + '" y="' + (H - 14) + '" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">#' + s.index + '</text>' +
        '</g>'
      );
    }).join('');

    return (
      '<div class="grid-2">' +
        '<div class="chart-box">' +
          '<div class="chart-title"><span>样本延迟拆解 (TTFT + Decode, ms)</span><div class="chart-legend"><span><i class="legend-dot" style="background:#3b82f6"></i>TTFT</span><span><i class="legend-dot" style="background:#06b6d4"></i>Decode</span></div></div>' +
          '<div class="svg-wrap"><svg class="svg-chart" viewBox="0 0 ' + W + ' ' + H + '">' + latGrid + latBars + '</svg></div>' +
        '</div>' +
        '<div class="chart-box">' +
          '<div class="chart-title"><span>样本生成吞吐 (Output TPS, tok/s)</span><div class="chart-legend"><span><i class="legend-dot" style="background:#22c55e"></i>tok/s</span></div></div>' +
          '<div class="svg-wrap"><svg class="svg-chart" viewBox="0 0 ' + W + ' ' + H + '">' + tpsGrid + tpsBars + '</svg></div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildUsageModuleBarsHtml(usage) {
    const entries = Object.entries(usage.byModule || {});
    if (!entries.length) return '';
    const maxTok = Math.max(1, ...entries.map(([, b]) => b.totalTokens || 0));
    return (
      '<div class="chart-box">' +
        '<div class="chart-title"><span>各模块 Token 消耗分布</span><div class="chart-legend"><span><i class="legend-dot" style="background:#3b82f6"></i>Input</span><span><i class="legend-dot" style="background:#22c55e"></i>Output</span><span><i class="legend-dot" style="background:#a855f7"></i>Reasoning</span></div></div>' +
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
    const auth = m.authenticity;
    if (!auth || auth.overallVerdict === 'not_run') {
      return '<div class="muted small">本次审计未启用真实性与防降智检测模块。</div>';
    }
    const vm = VERDICT_META[auth.overallVerdict] || VERDICT_META.uncertain;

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
    const fo = auth.forensics;
    const deg = auth.antiDegradation;

    const degRows = (deg?.tasks || []).map((t, ti) => {
      const tid = 'deg-' + modelIdx + '-' + ti;
      return (
        '<tr class="probe-row" data-toggle-probe="' + tid + '">' +
          '<td style="font-weight:600">▸ ' + esc(t.name) + '</td>' +
          '<td class="mono right">' + t.score + '/100</td>' +
          '<td><span class="pill ' + (t.passed ? 'pill-ok' : 'pill-fail') + '">' + (t.passed ? 'PASS' : 'FAIL') + '</span></td>' +
          '<td class="mono right">' + Math.round(t.latencyMs) + ' ms</td>' +
          '<td class="center">' + (t.reasoningObserved ? '<span class="pill pill-purple">含思考</span>' : '<span class="muted xs">-</span>') + '</td>' +
          '<td class="xs muted">' + esc(t.diagnostic || t.error || '-') + '</td>' +
        '</tr>' +
        '<tr class="probe-detail-row" id="detail-' + tid + '"><td colspan="6">' +
          '<div class="evidence-box">' +
            '<div class="assertion-grid">' +
              (t.assertions || []).map((a) =>
                '<div class="assertion-item">' +
                  '<div style="display:flex;justify-content:space-between;gap:6px"><strong class="mono">' + esc(a.name) + '</strong><span class="pill ' + (a.passed ? 'pill-ok' : 'pill-fail') + '">' + (a.passed ? 'PASS' : 'FAIL') + '</span></div>' +
                  '<div class="xs muted">期望: ' + esc(a.expected || '-') + '</div>' +
                  '<div class="xs">实际: ' + esc(a.actual || '-') + '</div>' +
                '</div>'
              ).join('') +
            '</div>' +
            (t.responseExcerpt ? '<div class="xs muted">模型输出节选</div><pre class="code-pre">' + esc(t.responseExcerpt) + '</pre>' : '') +
          '</div>' +
        '</td></tr>'
      );
    }).join('');

    return (
      '<div class="stack">' +
        '<div class="subcard" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:16px">' +
          '<div style="flex:1;min-width:260px">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong>4 维交叉真实性判定</strong>' +
              '<span class="pill ' + vm.cls + '">' + esc(vm.label) + '</span>' +
            '</div>' +
            '<p class="small" style="margin:8px 0 6px;color:var(--fg-2)">' + esc(auth.summary) + '</p>' +
            (auth.reasons?.length ? '<div class="xs" style="color:var(--ok)">' + auth.reasons.map((r) => '✓ ' + esc(r)).join('<br/>') + '</div>' : '') +
            (auth.warnings?.length ? '<div class="xs" style="color:var(--warn);margin-top:6px">' + auth.warnings.map((w) => '⚠ ' + esc(w)).join('<br/>') + '</div>' : '') +
          '</div>' +
          '<div style="text-align:right">' +
            '<div class="mono" style="font-size:32px;font-weight:800;line-height:1">' + auth.confidenceScore + '<span class="small muted">/100</span></div>' +
            '<div class="xs muted" style="margin-top:4px">综合可信指数</div>' +
          '</div>' +
        '</div>' +

        '<div class="grid-2">' +
          '<div class="subcard">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
              '<strong>Layer 1 · Dubias 84 模型行为指纹</strong>' +
              (auth.dubias ? '<span class="pill ' + (auth.dubias.expectedMatch === 'match' ? 'pill-ok' : auth.dubias.expectedMatch === 'mismatch' ? 'pill-fail' : 'pill-muted') + '">' + esc(auth.dubias.expectedMatch.toUpperCase()) + '</span>' : '') +
            '</div>' +
            (auth.dubias
              ? '<div class="xs muted mono" style="margin-bottom:8px">预期类: ' + esc(auth.dubias.expectedCategory || '未收录') + ' · 有效样本: ' + auth.dubias.usedOutputs + '</div>' + dubiasBars
              : '<div class="xs muted">未运行</div>') +
            (mt
              ? '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center"><strong class="small">ModelTrace v6 开集检验 (22 模型库)</strong>' +
                  '<span class="pill ' + (mt.acceptedModel ? 'pill-ok' : 'pill-muted') + '">' + esc(mt.acceptedModel || 'OPEN-SET REJECTED') + '</span></div>' +
                  '<div class="xs muted mono" style="margin-top:5px">Top-1: ' + esc(mt.prediction) + ' (' + fmtPct(mt.probability, true) + ') · 未知/库外概率: ' + fmtPct(mt.unknownProbability, true) + '</div>' +
                '</div>'
              : '') +
          '</div>' +

          '<div class="subcard stack">' +
            '<div>' +
              '<div style="display:flex;justify-content:space-between;align-items:center">' +
                '<strong>Layer 2 · 自适应贝叶斯分词器探针</strong>' +
                (tok ? '<span class="pill ' + (tok.claimCheck?.status === 'consistent' ? 'pill-ok' : tok.claimCheck?.status === 'inconsistent' ? 'pill-fail' : 'pill-muted') + '">' + esc((tok.claimCheck?.status || tok.status).toUpperCase()) + '</span>' : '<span class="pill pill-muted">未运行</span>') +
              '</div>' +
              (tok
                ? '<div class="xs mono" style="margin-top:6px;line-height:1.7">' +
                    '识别结果: <strong>' + (tok.verdictKind === 'unknown' ? '专有/非开源分词器' : esc(tok.topClassSeries + ' (' + tok.topLab + ')')) + '</strong><br/>' +
                    '首尾基线 Token: ' + esc((tok.baselineTokens || []).join(' / ')) + (tok.baselineDrift ? ' <span class="pill pill-warn">基线漂移</span>' : ' <span class="muted">(稳定)</span>') + '<br/>' +
                    '估算隐式系统提示注入开销: <strong>' + (tok.estimatedHiddenOverheadTokens ?? 0) + ' tokens</strong>' +
                  '</div>'
                : '<div class="xs muted" style="margin-top:6px">在标准/深度模式下运行以检测真实分词器与隐藏 Prompt 开销。</div>') +
            '</div>' +
            '<div style="padding-top:12px;border-top:1px solid var(--border)">' +
              '<strong>Layer 3 · 协议与密码学签名取证</strong>' +
              '<div class="xs mono" style="margin-top:6px;line-height:1.8">' +
                '回传模型 ID: <strong>' + esc((fo?.reportedModelsObserved || []).join(', ') || '-') + '</strong> ' +
                (fo?.modelEchoMatchesRequested ? '<span class="pill pill-ok">一致</span>' : '<span class="pill pill-warn">存在差异</span>') + '<br/>' +
                'Thinking 签名篡改取证: <span class="pill ' + (PROBE_PILL[fo?.signatureIntegrityStatus] || 'pill-muted') + '">' + esc((fo?.signatureIntegrityStatus || 'N/A').toUpperCase()) + '</span>' +
                (fo?.signatureIntegrityDetail ? ' <span class="muted">' + esc(fo.signatureIntegrityDetail) + '</span>' : '') + '<br/>' +
                'Thinking 回放计量: <span class="muted">' + esc(fo?.thinkingDropDetail || '-') + '</span><br/>' +
                '代理伪流式缓冲告警: <strong>' + (fo?.proxyBufferingIncidents ?? 0) + '</strong> 次' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        (deg
          ? '<div class="subcard">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
                '<strong>Layer 4 · 确定性防降智能力体检 (程序化判分)</strong>' +
                '<span class="pill ' + (deg.overallScore >= 80 ? 'pill-ok' : deg.overallScore >= 60 ? 'pill-warn' : 'pill-fail') + ' mono">' + deg.overallScore + '/100 (' + deg.passedCount + '/' + deg.totalCount + ' PASS)</span>' +
              '</div>' +
              '<div class="table-wrap">' +
                '<table>' +
                  '<thead><tr><th>评测任务 (点击展开判分细节)</th><th class="right">得分</th><th>状态</th><th class="right">耗时</th><th class="center">思考链</th><th>诊断</th></tr></thead>' +
                  '<tbody>' + degRows + '</tbody>' +
                '</table>' +
              '</div>' +
            '</div>'
          : '') +
      '</div>'
    );
  }

  function renderProtocolPanel(m, modelIdx) {
    const surfaces = m.protocolSummary?.surfaces || [];
    if (!surfaces.length) return '<div class="muted small">本次审计未启用多协议兼容性矩阵。</div>';

    const pfp = m.protocolSummary?.providerFingerprint;
    const mm = m.protocolSummary?.multimodalMatrix;

    const mmPill = (st) => {
      if (st === 'pass') return '<span class="pill pill-ok">PASS 真实识别</span>';
      if (st === 'silent_drop') return '<span class="pill pill-fail">🚨 200 静默丢附件</span>';
      if (st === 'fail') return '<span class="pill pill-fail">FAIL</span>';
      if (st === 'unsupported') return '<span class="pill pill-muted">显式不支持(4xx)</span>';
      return '<span class="pill pill-muted">未测</span>';
    };

    const providerAndMultimodalHtml = (pfp || mm)
      ? '<div class="grid-2">' +
          (pfp
            ? '<div class="subcard">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                  '<strong>🌐 上游供应商协议特征画像</strong>' +
                  '<span class="pill pill-cyan mono">' + esc(pfp.primaryMatch.name) + ' (' + pfp.primaryMatch.confidencePct + '%)</span>' +
                '</div>' +
                '<div class="xs" style="color:var(--fg-2);margin-bottom:10px">' + esc(pfp.upstreamBackendGuess) + '</div>' +
                (pfp.candidates || []).slice(0, 4).map((c) =>
                  '<div class="bar-row">' +
                    '<span class="xs" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(c.name) + '">' + esc(c.name) + '</span>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + Math.min(100, c.confidencePct) + '%"></div></div>' +
                    '<span class="mono right xs">' + c.confidencePct + '%</span>' +
                  '</div>'
                ).join('') +
                ((pfp.candidates || []).length > 4
                  ? '<details style="margin-top:6px">' +
                      '<summary class="xs" style="cursor:pointer;color:var(--accent);user-select:none">展开其余 ' + ((pfp.candidates || []).length - 4) + ' 个供应商画像（共 ' + (pfp.candidates || []).length + ' 项） ▾</summary>' +
                      '<div style="margin-top:6px">' +
                        (pfp.candidates || []).slice(4).map((c) =>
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
                  ? '<div class="xs muted" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border);line-height:1.65">' +
                      pfp.candidates[0].matchedSignals.slice(0, 5).map((s) => '• ' + esc(s)).join('<br/>') +
                    '</div>'
                  : '') +
              '</div>'
            : '') +
          (mm
            ? '<div class="subcard">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                  '<strong>🖼️ 跨协议多模态与附件矩阵 (防 HTTP 200 静默丢图)</strong>' +
                  (mm.silentDropDetected
                    ? '<span class="pill pill-fail">检出静默丢附件!</span>'
                    : mm.crossProtocolInconsistency
                      ? '<span class="pill pill-warn">跨协议能力不一致</span>'
                      : '<span class="pill pill-ok">无静默丢图</span>') +
                '</div>' +
                '<div class="table-wrap">' +
                  '<table>' +
                    '<thead><tr><th>协议面</th><th class="center">单图 OCR</th><th class="center">多图顺序</th><th class="center">PDF 附件</th></tr></thead>' +
                    '<tbody>' +
                      (mm.rows || []).filter((r) => r.supported).map((r) =>
                        '<tr>' +
                          '<td class="mono xs">' + esc(r.surface) + '</td>' +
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
            (sf.supported ? (sf.compatibilityScore ?? '-') + '%' : '不支持') +
          '</span>' +
        '</div>' +
        '<div class="xs muted mono" style="margin-top:6px">PASS ' + sf.passed + ' · WARN ' + sf.warned + ' · FAIL ' + sf.failed + ' · UNSUP ' + sf.unsupported + '</div>' +
      '</div>'
    )).join('');

    const allProbeRows = surfaces.map((sf, si) => {
      const rows = (sf.probes || []).map((p, pi) => {
        const pid = 'm' + modelIdx + '-s' + si + '-p' + pi;
        return (
          '<tr class="probe-row" data-toggle-probe="' + pid + '" data-probe-status="' + esc(p.status) + '">' +
            '<td class="mono" style="font-weight:600">▸ ' + esc(p.id) + '<div class="xs muted" style="font-weight:400">' + esc(p.name) + '</div></td>' +
            '<td><span class="pill pill-muted">' + esc(p.category) + '</span></td>' +
            '<td><span class="pill ' + (PROBE_PILL[p.status] || 'pill-muted') + '">' + esc(p.status.toUpperCase()) + '</span></td>' +
            '<td class="right mono">' + p.latencyMs + ' ms</td>' +
            '<td class="xs" style="max-width:420px;word-break:break-word">' + esc(p.diagnostic || '-') + '</td>' +
          '</tr>' +
          '<tr class="probe-detail-row" id="detail-' + pid + '" data-probe-detail-status="' + esc(p.status) + '"><td colspan="5">' + renderProbeEvidenceHtml(p) + '</td></tr>'
        );
      }).join('');

      return (
        '<details class="mc-details" ' + (sf.supported ? 'open' : '') + '>' +
          '<summary>' +
            '<span>' + esc(sf.label) + ' <span class="pill ' + (sf.supported ? 'pill-ok' : 'pill-muted') + ' mono">' + (sf.supported ? 'SUPPORTED ' + (sf.compatibilityScore ?? '-') + '%' : 'UNSUPPORTED') + '</span></span>' +
            '<span class="xs muted mono">PASS ' + sf.passed + ' / WARN ' + sf.warned + ' / FAIL ' + sf.failed + '</span>' +
          '</summary>' +
          '<div class="details-body" style="padding:0">' +
            '<div class="table-wrap" style="border:none;border-radius:0">' +
              '<table>' +
                '<thead><tr><th>探针 (点击展开原始报文)</th><th>类别</th><th>状态</th><th class="right">耗时</th><th>诊断摘要</th></tr></thead>' +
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
          '<button type="button" class="chip active" data-pfilter="all">全部探针</button>' +
          '<button type="button" class="chip" data-pfilter="fail">仅看 FAIL</button>' +
          '<button type="button" class="chip" data-pfilter="warn">仅看 WARN</button>' +
          '<button type="button" class="chip" data-pfilter="pass">仅看 PASS</button>' +
          '<button type="button" class="chip" data-pfilter="unsupported">不支持 / 跳过</button>' +
        '</div>' +
        allProbeRows +
      '</div>'
    );
  }

  function renderStabilityPanel(m) {
    const stab = m.stability;
    if (!stab) return '<div class="muted small">本次审计未启用 API 稳定性与并发压测模块。</div>';
    const sm = STABILITY_META[stab.verdict] || STABILITY_META.stable;

    const statusPills = Object.entries(stab.httpStatusCounts || {}).map(([code, cnt]) => {
      const cls = code === '200' ? 'pill-ok' : code === '429' ? 'pill-warn' : 'pill-fail';
      return '<span class="pill ' + cls + ' mono">HTTP ' + esc(code) + ': ' + cnt + '</span>';
    }).join(' ');

    const probeRows = (stab.probes || []).map((p) => (
      '<tr>' +
        '<td class="mono">#' + p.index + '</td>' +
        '<td><span class="pill ' + (p.phase === 'burst' ? 'pill-purple' : 'pill-accent') + ' mono">' + (p.phase === 'burst' ? '并发 W' + p.wave + '·#' + p.slot : '串行基线') + '</span></td>' +
        '<td><span class="pill ' + (p.ok ? 'pill-ok' : 'pill-fail') + ' mono">' + (p.ok ? 'OK ' + p.httpStatus : 'FAIL ' + (p.httpStatus || 'ERR')) + '</span></td>' +
        '<td class="right mono">' + fmtMsCompact(p.ttftMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(p.tpotMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(p.totalMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(p.maxChunkStallMs) + '</td>' +
        '<td class="mono xs">' + esc(p.reportedModel || '-') + '</td>' +
        '<td class="xs" style="color:' + (p.error ? 'var(--fail)' : 'var(--muted)') + '">' + esc(p.error || (p.proxyBufferingDetected ? '代理缓冲' : '完整流式')) + '</td>' +
      '</tr>'
    )).join('');

    return (
      '<div class="stack">' +
        '<div class="subcard" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px">' +
          '<div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong>API 稳定性与并发压测评估</strong>' +
              '<span class="pill ' + sm.cls + '">' + esc(sm.label) + '</span>' +
              '<span class="pill pill-muted mono">协议 ' + esc(stab.protocolUsed) + ' · ' + stab.sequentialCount + ' 串行 + ' + stab.burstWaveCount + '×' + stab.concurrency + ' 并发</span>' +
            '</div>' +
            '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">' + statusPills + '</div>' +
            (stab.warnings?.length
              ? '<div class="xs" style="color:var(--warn);margin-top:8px">' + stab.warnings.map((w) => '⚠ ' + esc(w)).join('<br/>') + '</div>'
              : '<div class="xs" style="color:var(--ok);margin-top:8px">✓ 串行与并发波次均保持高可用，未触发 429 限流、5xx 故障、断流或动态切流。</div>') +
          '</div>' +
          '<div style="display:flex;gap:18px;align-items:center">' +
            '<div style="text-align:right"><div class="mono" style="font-size:28px;font-weight:800;line-height:1">' + stab.availabilityPct.toFixed(1) + '%</div><div class="xs muted">可用率 SLA (' + stab.successCount + '/' + stab.totalRequests + ')</div></div>' +
            '<div style="text-align:right"><div class="mono" style="font-size:28px;font-weight:800;line-height:1;color:var(--accent)">' + stab.stabilityScore + '</div><div class="xs muted">稳定性得分</div></div>' +
          '</div>' +
        '</div>' +

        '<div class="grid-4">' +
          '<div class="subcard">' +
            '<div class="xs muted">串行 vs 并发 TTFT P50</div>' +
            '<div class="mono" style="font-size:15px;font-weight:700;margin-top:4px">' + fmtMsCompact(stab.baselineTtftMs?.p50) + ' → ' + fmtMsCompact(stab.burstTtftMs?.p50) + '</div>' +
            '<div class="xs muted mono" style="margin-top:3px">退化倍数: <strong>' + (stab.ttftDegradationRatio !== null ? stab.ttftDegradationRatio + 'x' : '-') + '</strong> · 抖动 CV ' + (stab.ttftJitterCvPct !== null ? stab.ttftJitterCvPct + '%' : '-') + '</div>' +
          '</div>' +
          '<div class="subcard">' +
            '<div class="xs muted">串行 vs 并发 TPOT P50</div>' +
            '<div class="mono" style="font-size:15px;font-weight:700;margin-top:4px">' + fmtMsCompact(stab.baselineTpotMs?.p50) + ' → ' + fmtMsCompact(stab.burstTpotMs?.p50) + '</div>' +
            '<div class="xs muted mono" style="margin-top:3px">退化倍数: <strong>' + (stab.tpotDegradationRatio !== null ? stab.tpotDegradationRatio + 'x' : '-') + '</strong> · 并发聚合 ' + (stab.aggregateBurstTps ?? '-') + ' tok/s</div>' +
          '</div>' +
          '<div class="subcard">' +
            '<div class="xs muted">错误与限流统计</div>' +
            '<div class="mono" style="font-size:14px;font-weight:700;margin-top:4px">429: ' + stab.rateLimitCount + ' · 5xx: ' + stab.serverErrorCount + ' · 超时: ' + stab.timeoutCount + '</div>' +
            '<div class="xs muted mono" style="margin-top:3px">最长连败: ' + stab.maxConsecutiveFailures + ' · 断流/空响: ' + stab.incompleteStreamCount + '/' + stab.emptyResponseCount + '</div>' +
          '</div>' +
          '<div class="subcard">' +
            '<div class="xs muted">流式卡顿与路由一致性</div>' +
            '<div class="mono" style="font-size:15px;font-weight:700;margin-top:4px">最大卡顿 ' + fmtMsCompact(stab.maxChunkStallMs) + '</div>' +
            '<div class="xs muted" style="margin-top:3px">' + (stab.routingDriftDetected ? '<span class="pill pill-fail">检测到动态切流!</span>' : '回传模型稳定 (' + esc((stab.observedModels || []).join(', ') || '-') + ')') + '</div>' +
          '</div>' +
        '</div>' +

        buildStabilityTimelineSvg(stab) +

        '<div class="table-wrap">' +
          '<table>' +
            '<thead><tr><th>#</th><th>阶段 / 波次</th><th>状态</th><th class="right">TTFT</th><th class="right">TPOT</th><th class="right">总耗时</th><th class="right">最大卡顿</th><th>回传模型</th><th>备注 / 错误</th></tr></thead>' +
            '<tbody>' + probeRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderBoundaryPanel(m) {
    const b = m.boundary;
    if (!b) return '<div class="muted small">本次审计未启用边界与超长上下文防截断模块。</div>';

    const tierRows = (b.contextTiers || []).map((t) => (
      '<tr>' +
        '<td class="mono" style="font-weight:700">' + Math.round(t.targetTokens / 1000) + 'k tok</td>' +
        '<td class="right mono muted">' + fmtNum(t.estimatedInputTokens) + '</td>' +
        '<td class="right mono">' + (t.reportedInputTokens !== undefined ? fmtNum(t.reportedInputTokens) : '-') + '</td>' +
        '<td class="right mono" style="color:' + (t.silentTruncationSuspected ? 'var(--fail);font-weight:700' : 'var(--fg-2)') + '">' + (t.inputRatio !== undefined ? t.inputRatio + 'x' : '-') + '</td>' +
        '<td class="center">' + (t.headNeedleFound ? '✅' : '❌') + '</td>' +
        '<td class="center">' + (t.middleNeedleFound ? '✅' : '❌') + '</td>' +
        '<td class="center">' + (t.tailNeedleFound ? '✅' : '❌') + '</td>' +
        '<td class="right mono">' + fmtMsCompact(t.ttftMs) + '</td>' +
        '<td class="right mono">' + fmtMsCompact(t.latencyMs) + '</td>' +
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
        '<div class="subcard" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px">' +
          '<div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<strong>极限边界与超长上下文防截断评估</strong>' +
              '<span class="pill ' + (PROBE_PILL[b.status] || 'pill-muted') + '">' + esc(b.status.toUpperCase()) + '</span>' +
              '<span class="pill pill-muted mono">协议 ' + esc(b.protocolUsed) + '</span>' +
            '</div>' +
            (b.warnings?.length
              ? '<div class="xs" style="color:var(--warn);margin-top:8px">' + b.warnings.map((w) => '⚠ ' + esc(w)).join('<br/>') + '</div>'
              : '<div class="xs" style="color:var(--ok);margin-top:8px">✓ 超长上下文三段针召回、主动超时恢复、输出截断信号及 Unicode 转义边界全部正常。</div>') +
          '</div>' +
          '<div style="text-align:right"><div class="mono" style="font-size:28px;font-weight:800;line-height:1;color:var(--cyan)">' + b.score + '<span class="small muted">/100</span></div><div class="xs muted">边界健壮度</div></div>' +
        '</div>' +
        '<div class="grid-4">' +
          '<div class="subcard"><div class="xs muted">实测已验证上下文</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px">' + (b.maxVerifiedContextTokens ? fmtNum(b.maxVerifiedContextTokens) + ' tok' : '-') + '</div><div class="xs" style="margin-top:3px;color:' + (b.silentContextTruncationDetected ? 'var(--fail)' : 'var(--ok)') + '">' + (b.silentContextTruncationDetected ? '🚨 疑似暗中截断!' : '未发现静默截断') + '</div></div>' +
          '<div class="subcard"><div class="xs muted">主动超时断连恢复</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px;color:' + (b.timeoutRecoveryOk ? 'var(--ok)' : 'var(--fail)') + '">' + (b.timeoutRecoveryOk ? 'PASS' : 'FAIL') + '</div><div class="xs muted">120ms 主动超时后即时恢复</div></div>' +
          '<div class="subcard"><div class="xs muted">输出截断 finish_reason</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px;color:' + (b.outputTruncationSignalOk ? 'var(--ok)' : 'var(--warn)') + '">' + (b.outputTruncationSignalOk ? 'PASS' : 'WARN') + '</div><div class="xs muted">准确上报 length / max_tokens</div></div>' +
          '<div class="subcard"><div class="xs muted">Unicode / 转义边界</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:3px;color:' + (b.unicodeIntegrityOk ? 'var(--ok)' : 'var(--fail)') + '">' + (b.unicodeIntegrityOk ? 'PASS' : 'FAIL') + '</div><div class="xs muted">反斜杠 / Emoji / 代码块无损</div></div>' +
        '</div>' +
        (tierRows
          ? '<div class="table-wrap"><table><thead><tr><th>超长上下文档位</th><th class="right">估算发送 In</th><th class="right">上报 In</th><th class="right">比值</th><th class="center">头(5%)</th><th class="center">中(50%)</th><th class="center">尾(95%)</th><th class="right">TTFT</th><th class="right">总耗时</th></tr></thead><tbody>' + tierRows + '</tbody></table></div>'
          : '') +
        '<div class="table-wrap"><table><thead><tr><th>边界探针</th><th>状态</th><th class="right">耗时</th><th>诊断结果</th></tr></thead><tbody>' + probeRows + '</tbody></table></div>' +
      '</div>'
    );
  }

  function renderPerformancePanel(m) {
    const pf = m.performance;
    if (!pf) return '<div class="muted small">本次审计未启用流式性能基准测试。</div>';

    const distRows = [
      { label: 'TTFB (首字节到达)', d: pf.ttfbMs, unit: 'ms' },
      { label: 'First Reasoning (首思考 Token)', d: pf.firstReasoningMs, unit: 'ms' },
      { label: 'TTFT (首可见输出 Token)', d: pf.ttftMs, unit: 'ms' },
      { label: 'TPOT (平均单 Token 解码耗时)', d: pf.tpotMs, unit: 'ms/tok' },
      { label: 'Output TPS (解码吞吐速度)', d: pf.tokensPerSecond, unit: 'tok/s' },
      { label: 'ITL P95 (分片间隔抖动)', d: pf.itlP95Ms, unit: 'ms' },
      { label: 'Total Latency (端到端总耗时)', d: pf.totalLatencyMs, unit: 'ms' },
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
        '<td><span class="pill ' + (s.success ? 'pill-ok' : 'pill-fail') + '">' + (s.success ? 'OK' : 'FAIL') + '</span>' + (s.proxyBufferingDetected ? ' <span class="pill pill-warn">缓冲</span>' : '') + '</td>' +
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
          '<div class="subcard"><div class="xs muted">TTFT P50 (首可见 Token)</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px">' + fmtMsCompact(pf.ttftMs?.p50) + '</div><div class="xs muted mono">P95 ' + fmtMsCompact(pf.ttftMs?.p95) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">TPOT P50 (单 Token 耗时)</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px">' + fmtMsCompact(pf.tpotMs?.p50) + '</div><div class="xs muted mono">均值 ' + fmtMsCompact(pf.tpotMs?.mean) + '/tok</div></div>' +
          '<div class="subcard"><div class="xs muted">Output TPS (生成速度)</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px;color:var(--ok)">' + (pf.tokensPerSecond?.p50 ?? '-') + ' tok/s</div><div class="xs muted mono">均值 ' + (pf.tokensPerSecond?.mean ?? '-') + ' tok/s</div></div>' +
          '<div class="subcard"><div class="xs muted">样本成功率 & 流式健康</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px">' + pf.successRatePct + '%</div><div class="xs muted mono">' + pf.successCount + '/' + pf.sampleCount + ' 成功 · 缓冲告警 ' + pf.bufferedStreamCount + '</div></div>' +
        '</div>' +
        buildPerfChartsSvg(pf) +
        '<div class="table-wrap">' +
          '<table><thead><tr><th>性能指标 (协议: ' + esc(pf.protocolUsed) + ')</th><th class="right">Mean</th><th class="right">P50 (中位)</th><th class="right">P95</th><th class="right">Min</th><th class="right">Max</th></tr></thead><tbody>' + distRows + '</tbody></table>' +
        '</div>' +
        '<div class="table-wrap">' +
          '<table><thead><tr><th>#</th><th>负载类型</th><th>状态</th><th class="right">TTFB</th><th class="right">TTFT</th><th class="right">TPOT</th><th class="right">TPS</th><th class="right">ITL P95</th><th class="right">Chunks</th><th class="right">总耗时</th></tr></thead><tbody>' + sampleRows + '</tbody></table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderUsagePanel(m) {
    const u = m.usage;
    if (!u) return '<div class="muted small">无用量数据。</div>';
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

    const billingVerdictMeta = {
      consistent: { label: '计量一致 · 未发现虚标', cls: 'pill-ok' },
      suspected_inflation: { label: '⚠️ 疑似 Token 虚标 / 多计费', cls: 'pill-fail' },
      underreported_or_anomalous: { label: '计量存在偏差 / 上报缺失', cls: 'pill-warn' },
      insufficient_data: { label: '纯文本样本不足', cls: 'pill-muted' },
    };
    const bvm = ba ? (billingVerdictMeta[ba.verdict] || billingVerdictMeta.insufficient_data) : null;

    const reconRows = (ba?.samples || []).map((s) => (
      '<tr>' +
        '<td class="mono xs" style="font-weight:600">' + esc(s.label) + '</td>' +
        '<td><span class="pill ' + (s.pureText ? 'pill-accent' : 'pill-muted') + '">' + (s.pureText ? '纯文本' : '含多模态/思考') + '</span></td>' +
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
          '<div class="subcard"><div class="xs muted">总 Token 消耗</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px">' + fmtNum(u.totalTokens) + '</div><div class="xs muted mono">' + u.totalRequests + ' 请求 (' + u.successfulRequests + ' 成功)</div></div>' +
          '<div class="subcard"><div class="xs muted">输入 Token 细分</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px">' + fmtNum(u.inputTokens) + '</div><div class="xs muted mono">缓存读 ' + fmtNum(u.cacheReadTokens) + ' · 写 ' + fmtNum(u.cacheWriteTokens) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">输出 / 思考 Token</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px">' + fmtNum(u.outputTokens) + '</div><div class="xs muted mono">可见 ' + fmtNum(u.visibleOutputTokens) + ' · 思考 ' + fmtNum(u.reasoningTokens) + '</div></div>' +
          '<div class="subcard"><div class="xs muted">估算费用 & 上报覆盖</div><div class="mono" style="font-size:20px;font-weight:700;margin-top:3px;color:var(--ok)">' + (u.estimatedCost?.priced ? '$' + u.estimatedCost.totalCostUsd.toFixed(5) : '未定价') + '</div><div class="xs muted mono">Usage 上报率 ' + u.usageReportingCoveragePct + '% · In ' + (u.avgInputTokenRatio ?? '-') + 'x / Out ' + (u.avgOutputTokenRatio ?? '-') + 'x</div></div>' +
        '</div>' +
        (ba
          ? '<div class="subcard stack">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
                '<strong>⚖️ 本地自计 vs 模型上报 Token 双向对账 (防虚标计费)</strong>' +
                '<span class="pill ' + bvm.cls + '">' + esc(bvm.label) + '</span>' +
              '</div>' +
              '<div class="grid-4">' +
                '<div class="subcard"><div class="xs muted">纯文本 Input 上报/自计比</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:2px">' + (ba.pureTextInputRatio ?? '-') + 'x</div><div class="xs muted mono">偏差 ' + (ba.pureTextInputDiffPct !== null ? (ba.pureTextInputDiffPct >= 0 ? '+' : '') + ba.pureTextInputDiffPct + '%' : '-') + '</div></div>' +
                '<div class="subcard"><div class="xs muted">纯文本 Output 上报/自计比</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:2px">' + (ba.pureTextOutputRatio ?? '-') + 'x</div><div class="xs muted mono">偏差 ' + (ba.pureTextOutputDiffPct !== null ? (ba.pureTextOutputDiffPct >= 0 ? '+' : '') + ba.pureTextOutputDiffPct + '%' : '-') + '</div></div>' +
                '<div class="subcard"><div class="xs muted">纯文本对账样本数</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:2px">' + ba.pureTextSampleCount + ' 次</div><div class="xs muted">已剔除图片与思考块干扰</div></div>' +
                '<div class="subcard"><div class="xs muted">total == in + out 校核</div><div class="mono" style="font-size:18px;font-weight:700;margin-top:2px">' + (ba.arithmeticMismatchCount === 0 ? '全部一致' : ba.arithmeticMismatchCount + ' 次异常') + '</div><div class="xs muted">算术一致性审计</div></div>' +
              '</div>' +
              (ba.warnings?.length
                ? '<div class="xs" style="color:var(--warn)">' + ba.warnings.map((w) => esc(w)).join('<br/>') + '</div>'
                : '<div class="xs" style="color:var(--ok)">✓ 纯文本输入与输出 Token 上报值均在本地 BPE 自计合理区间内，未发现虚标。</div>') +
              (reconRows
                ? '<div class="table-wrap"><table><thead><tr><th>对账采样请求</th><th>口径</th><th class="right">本地估 In</th><th class="right">上报 In</th><th class="right">In 比值</th><th class="right">本地估 Out</th><th class="right">上报可见 Out</th><th class="right">Out 比值</th></tr></thead><tbody>' + reconRows + '</tbody></table></div>'
                : '') +
            '</div>'
          : '') +
        buildUsageModuleBarsHtml(u) +
        '<div class="table-wrap">' +
          '<table>' +
            '<thead><tr><th>审计模块</th><th class="right">请求数</th><th class="right">Input</th><th class="right">Output</th><th class="right">Reasoning</th><th class="right">Cache Read</th><th class="right">Total</th><th class="right">估算费用 (USD)</th></tr></thead>' +
            '<tbody>' + modRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderModelCard(m, idx) {
    const slug = slugify(m.model);
    const auth = m.authenticity;
    const vm = VERDICT_META[auth?.overallVerdict || 'not_run'] || VERDICT_META.not_run;
    const stab = m.stability;
    const sm = stab ? (STABILITY_META[stab.verdict] || STABILITY_META.stable) : null;
    const totalProbes = m.protocolSummary?.totalProbes ?? 0;

    return (
      '<article class="model-card" id="' + slug + '" data-model-card="' + idx + '">' +
        '<div class="model-header">' +
          '<div>' +
            '<h2 class="model-title">' +
              '<span>' + esc(m.model) + '</span>' +
              '<span class="grade-badge ' + gradeCls(m.overallGrade) + '">' + esc(m.overallGrade) + ' · ' + m.overallScore + '/100</span>' +
              '<span class="pill ' + vm.cls + '">' + esc(vm.label) + '</span>' +
              (stab ? '<span class="pill ' + sm.cls + '">SLA ' + stab.availabilityPct.toFixed(1) + '%</span>' : '') +
            '</h2>' +
            '<div class="model-meta mono">' +
              '<span>家族: ' + esc(m.family) + '</span>' +
              '<span>主协议: ' + esc(m.primaryProtocol || '-') + '</span>' +
              '<span>审计耗时: ' + (m.durationMs / 1000).toFixed(1) + 's</span>' +
              '<span>总消耗: ' + fmtNum(m.usage?.totalTokens ?? 0) + ' tok</span>' +
            '</div>' +
          '</div>' +
          '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm" data-card-expand-toggle="' + idx + '">全部展开</button>' +
            '<a class="btn btn-sm" href="#model-summary-section">↑ 返回汇总表</a>' +
          '</div>' +
        '</div>' +

        '<div class="tabs-bar" data-tabs-bar="' + idx + '">' +
          '<button type="button" class="tab-btn active" data-tab-target="auth">🔍 真实性与防降智</button>' +
          '<button type="button" class="tab-btn" data-tab-target="proto">🧩 协议与供应商画像 <span class="pill pill-muted mono">' + totalProbes + '</span></button>' +
          '<button type="button" class="tab-btn" data-tab-target="stab">⚡ API 稳定性与压测' + (stab ? ' <span class="pill ' + sm.cls + ' mono">' + stab.availabilityPct.toFixed(0) + '%</span>' : '') + '</button>' +
          '<button type="button" class="tab-btn" data-tab-target="boundary">🧱 边界与长上下文' + (m.boundary ? ' <span class="pill ' + (PROBE_PILL[m.boundary.status] || 'pill-muted') + ' mono">' + m.boundary.score + '</span>' : '') + '</button>' +
          '<button type="button" class="tab-btn" data-tab-target="perf">⏱ 首 Token / 单 Token 性能</button>' +
          '<button type="button" class="tab-btn" data-tab-target="usage">⚖️ 用量统计与对账</button>' +
        '</div>' +

        '<div class="tab-panel active" data-tab-panel="auth">' +
          '<h3 class="panel-banner-title">一、真实性与防降智分析</h3>' +
          renderAuthenticityPanel(m, idx) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="proto">' +
          '<h3 class="panel-banner-title">二、多协议兼容矩阵 · 供应商特征画像 · 跨协议多模态防丢图</h3>' +
          renderProtocolPanel(m, idx) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="stab">' +
          '<h3 class="panel-banner-title">三、API 稳定性与并发压测</h3>' +
          renderStabilityPanel(m) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="boundary">' +
          '<h3 class="panel-banner-title">四、极限边界与超长上下文防截断</h3>' +
          renderBoundaryPanel(m) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="perf">' +
          '<h3 class="panel-banner-title">五、流式首 Token / 单 Token 性能</h3>' +
          renderPerformancePanel(m) +
        '</div>' +
        '<div class="tab-panel" data-tab-panel="usage">' +
          '<h3 class="panel-banner-title">六、用量统计与本地自计双向对账</h3>' +
          renderUsagePanel(m) +
        '</div>' +
      '</article>'
    );
  }

  function renderAll() {
    const modelsHtml = (report.models || []).map((m, idx) => renderModelCard(m, idx)).join('');
    root.innerHTML =
      renderExecutiveSummary() +
      renderSummaryTableSection() +
      renderGatewayGlobalSection() +
      '<section class="section" id="detailed-reports">' +
        '<div class="section-head">' +
          '<h2 class="section-title">各模型深度审计报告 <span class="pill pill-accent mono">' + (report.models || []).length + '</span></h2>' +
        '</div>' +
        modelsHtml +
      '</section>';
    bindEvents();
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
    // Update sort arrows
    document.querySelectorAll('#model-summary-section th.sortable').forEach((th) => {
      const k = th.getAttribute('data-sort');
      const base = th.textContent.replace(/ [↑↓]$/, '');
      th.textContent = base + (sortState.key === k ? (sortState.dir === 'asc' ? ' ↑' : ' ↓') : '');
    });
  }

  function bindEvents() {
    // Summary table search & filter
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

    // Catalog search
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

    // Delegated click handler on root for row jump, tab switch, probe expand, protocol filter, expand-all
    root.addEventListener('click', (e) => {
      // Jump link / summary row click
      const jumpEl = e.target.closest('[data-jump]');
      if (jumpEl) {
        e.preventDefault();
        jumpToModel(jumpEl.getAttribute('data-jump'));
        return;
      }

      // Tabs inside model card
      const tabBtn = e.target.closest('.tab-btn');
      if (tabBtn) {
        const bar = tabBtn.closest('[data-tabs-bar]');
        const card = tabBtn.closest('.model-card');
        const target = tabBtn.getAttribute('data-tab-target');
        if (card && bar && target) {
          card.classList.remove('expand-all');
          const toggleBtn = card.querySelector('[data-card-expand-toggle]');
          if (toggleBtn) toggleBtn.textContent = '全部展开';
          bar.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === tabBtn));
          card.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.getAttribute('data-tab-panel') === target));
        }
        return;
      }

      // Per-card expand-all toggle
      const cardExpandBtn = e.target.closest('[data-card-expand-toggle]');
      if (cardExpandBtn) {
        const card = cardExpandBtn.closest('.model-card');
        if (card) {
          const on = card.classList.toggle('expand-all');
          cardExpandBtn.textContent = on ? '恢复标签页' : '全部展开';
        }
        return;
      }

      // Probe row accordion toggle
      const probeRow = e.target.closest('[data-toggle-probe]');
      if (probeRow) {
        const pid = probeRow.getAttribute('data-toggle-probe');
        const detail = document.getElementById('detail-' + pid);
        if (detail) detail.classList.toggle('open');
        return;
      }

      // Protocol status filter chips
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

    // Hover tooltips for SVG bars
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
  }

  // Global topbar actions
  const themeBtn = document.getElementById('btn-theme');
  themeBtn.addEventListener('click', () => {
    const html = document.documentElement;
    const isLight = html.getAttribute('data-theme') === 'light';
    html.setAttribute('data-theme', isLight ? 'dark' : 'light');
    themeBtn.textContent = isLight ? '🌓 浅色模式' : '🌙 深色模式';
  });

  let globalExpanded = false;
  const expandAllBtn = document.getElementById('btn-expand-all');
  expandAllBtn.addEventListener('click', () => {
    globalExpanded = !globalExpanded;
    expandAllBtn.textContent = globalExpanded ? '恢复标签视图' : '展开全部视图';
    document.querySelectorAll('.model-card').forEach((card) => {
      card.classList.toggle('expand-all', globalExpanded);
      const b = card.querySelector('[data-card-expand-toggle]');
      if (b) b.textContent = globalExpanded ? '恢复标签页' : '全部展开';
    });
  });

  const backTopBtn = document.getElementById('back-to-top');
  window.addEventListener('scroll', () => {
    backTopBtn.classList.toggle('visible', window.scrollY > 360);
  }, { passive: true });
  backTopBtn.addEventListener('click', () => {
    const target = document.getElementById('model-summary-section') || document.body;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  renderAll();
})();
</script>
</body>
</html>`;
}
