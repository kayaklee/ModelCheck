import { readingPoints } from '../../src/core/report-rounds';
import { CodexQualityPanel } from './components/CodexQualityPanel';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Clock,
  Coins,
  Download,
  FileText,
  Fingerprint,
  Gauge,
  Layers,
  List,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Zap,
} from 'lucide-react';
import {
  apiCancelAudit,
  apiDeleteHistory,
  apiDiscoverModels,
  apiGetAudit,
  apiListHarnesses,
  apiListHistory,
  apiStartAudit,
  exportUrl,
  fetchHealth,
  subscribeAuditEvents,
} from './api';
import type {
  AuditConfig,
  AuditProgressEvent,
  AuditReport,
  DiscoveredModel,
  HarnessInstallStatus,
  HarnessName,
  HarnessPreflightResult,
  HealthInfo,
  HistorySummaryRow,
  ModelDiscoveryResult,
  ReportLocale,
} from './types';
import { ConfigPanel } from './components/ConfigPanel';
import { ProtocolMatrixTab } from './components/ProtocolMatrixTab';
import { AuthenticityTab } from './components/AuthenticityTab';
import { PerformanceTab } from './components/PerformanceTab';
import { StabilityTab } from './components/StabilityTab';
import { BoundaryTab } from './components/BoundaryTab';
import { UsageCostTab } from './components/UsageCostTab';
import { ModelCatalogTab } from './components/ModelCatalogTab';
import { HistoryDrawer } from './components/HistoryDrawer';
import { VERDICT_META, fmtMs, fmtNum } from './components/StatusBadges';

type TabKey = 'authenticity' | 'protocol' | 'stability' | 'boundary' | 'performance' | 'usage' | 'models';

function AnalysisText({ text }: { text: string }) {
  const points = readingPoints(text);
  return points.length < 2 ? <>{points[0]}</> :
    <ul className="list-disc pl-5 space-y-1">{points.map((p,i) => <li key={i}>{p}</li>)}</ul>;
}

export function App() {
  const [dark, setDark] = useState(true);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [targetMode, setTargetMode] = useState<'api' | 'harness'>('api');
  const [harness, setHarness] = useState<HarnessName>('claude');
  const [installedHarnesses, setInstalledHarnesses] = useState<HarnessInstallStatus[]>([]);
  const [harnessPreflight, setHarnessPreflight] = useState<HarnessPreflightResult | undefined>();
  const [reportLocale, setReportLocale] = useState<'auto' | ReportLocale>('auto');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredModel[]>([]);
  const [liveDiscovery, setLiveDiscovery] = useState<ModelDiscoveryResult | undefined>();
  const [discovering, setDiscovering] = useState<'models' | 'protocols'>();
  const [protocolProgress, setProtocolProgress] = useState<string>();
  const discoveryController = useRef<AbortController | null>(null);
  const [discoverError, setDiscoverError] = useState<string | undefined>();
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [configCollapsed, setConfigCollapsed] = useState(false);

  const [runningId, setRunningId] = useState<string | null>(null);
  const [events, setEvents] = useState<AuditProgressEvent[]>([]);
  const [runError, setRunError] = useState<string | null>(null);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [activeModelIndex, setActiveModelIndex] = useState(0);
  const [activeTab, setActiveTab] = useState<TabKey>('authenticity');

  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistorySummaryRow[]>([]);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const refreshHistory = () => {
    apiListHistory(30).then(setHistory).catch(() => {});
  };

  useEffect(() => {
    fetchHealth().then(setHealth).catch(() => {});
    apiListHarnesses().then(setInstalledHarnesses).catch(() => {});
    refreshHistory();
    return () => {
      unsubscribeRef.current?.();
      discoveryController.current?.abort();
    };
  }, []);

  const resetDiscovery = () => {
    discoveryController.current?.abort();
    setLiveDiscovery(undefined);
    setDiscoveredModels([]);
    setDiscoverError(undefined);
  };

  const handleDiscover = async (probeProtocols = false, modelConcurrency?: number) => {
    const controller = new AbortController();
    discoveryController.current = controller;
    setDiscovering(probeProtocols ? 'protocols' : 'models');
    setProtocolProgress(undefined);
    setDiscoverError(undefined);
    try {
      const res =
        targetMode === 'harness'
          ? await apiDiscoverModels({ harness, locale: reportLocale }, controller.signal)
          : await apiDiscoverModels(
              { baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), probeProtocols, modelConcurrency, locale: reportLocale },
              controller.signal,
              probeProtocols ? (done, total) => setProtocolProgress(`${done} / ${total}`) : undefined,
            );
      if (controller.signal.aborted) return;
      if (res.preflight) setHarnessPreflight(res.preflight);
      setLiveDiscovery(res);
      setDiscoveredModels(res.models);
      if (res.models.length === 0 && res.error) setDiscoverError(res.error);
    } catch (err) {
      if (controller.signal.aborted) return;
      setDiscoverError(err instanceof Error ? err.message : String(err));
      if (targetMode === 'harness') {
        setHarnessPreflight({
          harness,
          displayName: harness,
          binaryPath: '',
          authenticated: false,
          authDetail: err instanceof Error ? err.message : String(err),
          checkedAt: new Date().toISOString(),
          latencyMs: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (discoveryController.current === controller) {
        discoveryController.current = null;
        setDiscovering(undefined);
      }
    }
  };

  const handleStartAudit = async (config: AuditConfig) => {
    unsubscribeRef.current?.();
    setRunError(null);
    setEvents([]);
    setConfigCollapsed(true);
    try {
      const { id } = await apiStartAudit(config);
      setRunningId(id);
      unsubscribeRef.current = subscribeAuditEvents(id, {
        onProgress: (ev) => {
          setEvents((prev) => [...prev.slice(-120), ev]);
        },
        onDone: async ({ id: doneId }) => {
          try {
            const full = await apiGetAudit(doneId);
            setReport(full);
            setActiveTab('authenticity');
            setActiveModelIndex(0);
            setLiveDiscovery(undefined);
            if (full.discovery) setDiscoveredModels(full.discovery.models);
            refreshHistory();
          } catch (e) {
            setRunError(e instanceof Error ? e.message : String(e));
          } finally {
            setRunningId(null);
          }
        },
        onError: (msg) => {
          setRunError(msg);
          setRunningId(null);
        },
      });
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
      setRunningId(null);
    }
  };

  const handleCancelAudit = async () => {
    if (runningId) await apiCancelAudit(runningId);
  };

  const handleSelectHistory = async (id: string) => {
    try {
      const full = await apiGetAudit(id);
      resetDiscovery();
      setDiscoveredModels(full.discovery?.models ?? []);
      setReport(full);
      setActiveTab('authenticity');
      setActiveModelIndex(0);
      if (full.targetMode === 'harness' && full.harness) {
        setTargetMode('harness');
        setHarness(full.harness);
        if (full.harnessPreflight) setHarnessPreflight(full.harnessPreflight);
      } else {
        setTargetMode('api');
        setBaseUrl(full.baseUrl);
      }
      setConfigCollapsed(true);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteHistory = async (id: string) => {
    await apiDeleteHistory(id);
    if (report?.id === id) setReport(null);
    refreshHistory();
  };

  const activeModel = report?.models[activeModelIndex];
  const instant = report?.preset === 'instant';
  const latestEvent = events[events.length - 1];
  const handleAuditSingleModel = (modelId: string) => {
    setSelectedModels([modelId]);
    handleStartAudit({
      ...(targetMode === 'harness' ? { harness } : { baseUrl: baseUrl.trim(), apiKey: apiKey.trim() }),
      locale: reportLocale === 'auto' ? undefined : reportLocale,
      models: [modelId],
      preset: 'standard',
    });
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-14 border-b border-slate-800/80 backdrop-blur-md bg-slate-950/85 dark:bg-slate-950/85">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight">Model-Check Studio</div>
              <div className="text-[11px] text-slate-400 hidden sm:block">
                大模型真实性 · 防降智 · 多协议兼容 · 延迟与用量审计台
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {health && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md mc-subtle text-[11px] font-mono text-slate-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                {health.bank.dubiasModels} 模型指纹库 · {health.bank.tokenizerClasses} 分词器 · v6 开集
              </span>
            )}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="h-8 px-3 rounded-lg mc-surface hover:border-slate-600 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              历史 ({history.length})
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="h-8 w-8 rounded-lg mc-surface hover:border-slate-600 flex items-center justify-center text-slate-400 hover:text-slate-200 cursor-pointer"
              title="切换深色/浅色主题"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        <ConfigPanel
          targetMode={targetMode}
          onTargetModeChange={(m) => {
            if (m !== targetMode) resetDiscovery();
            setTargetMode(m);
          }}
          harness={harness}
          onHarnessChange={(h) => {
            if (h !== harness) resetDiscovery();
            setHarness(h);
          }}
          installedHarnesses={installedHarnesses}
          harnessPreflight={harnessPreflight}
          reportLocale={reportLocale}
          onReportLocaleChange={setReportLocale}
          baseUrl={baseUrl}
          apiKey={apiKey}
          onBaseUrlChange={(value) => { resetDiscovery(); setBaseUrl(value); }}
          onApiKeyChange={(value) => { resetDiscovery(); setApiKey(value); }}
          discoveredModels={discoveredModels}
          discovering={discovering}
          protocolProgress={protocolProgress}
          onCancelDiscovery={() => discoveryController.current?.abort()}
          discoverError={discoverError}
          onDiscover={handleDiscover}
          selectedModels={selectedModels}
          onSelectedModelsChange={setSelectedModels}
          running={Boolean(runningId)}
          onStartAudit={handleStartAudit}
          onCancelAudit={handleCancelAudit}
          collapsed={configCollapsed}
          onToggleCollapse={() => setConfigCollapsed((c) => !c)}
        />

        {runError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300 font-mono">
            检测出错：{runError}
          </div>
        )}

        {/* Live Progress Feed */}
        {runningId && (
          <section className="mc-surface rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Activity className="w-4 h-4 text-blue-400 animate-pulse" />
                <span className="text-sm font-semibold">正在执行实时检测 ({runningId})</span>
                {latestEvent && (
                  <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 font-mono text-[11px]">
                    {latestEvent.phase}
                  </span>
                )}
              </div>
              <span className="font-mono text-sm font-bold tabular-nums text-blue-400">
                {latestEvent?.percent ?? 0}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-300"
                style={{ width: `${Math.max(4, latestEvent?.percent ?? 4)}%` }}
              />
            </div>
            <div className="mc-subtle rounded-lg p-3 max-h-44 overflow-y-auto space-y-1 font-mono text-[11px]">
              {events.slice(-18).map((ev, i) => (
                <div key={i} className="flex items-start gap-2 text-slate-300">
                  <span className="text-slate-500 shrink-0">{ev.timestamp.slice(11, 19)}</span>
                  <span className="text-blue-400 shrink-0">[{ev.phase}]</span>
                  <span className="break-all">{ev.message}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {!runningId && liveDiscovery && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">已发现的模型目录 ({liveDiscovery.totalCount})</h2>
            <ModelCatalogTab
              discovery={liveDiscovery}
              running={Boolean(discovering)}
              onAuditSingleModel={handleAuditSingleModel}
            />
          </section>
        )}

        {/* Audit Report Workspace */}
        {report && activeModel && (
          <div className="space-y-5">
            {/* Report Header + Model Selector + Exports */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {report.models.map((m, idx) => (
                  <button
                    key={m.model}
                    type="button"
                    onClick={() => setActiveModelIndex(idx)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-mono flex items-center gap-2 cursor-pointer ${
                      idx === activeModelIndex
                        ? 'border-blue-500 bg-blue-500/15 text-blue-200 font-semibold'
                        : 'mc-surface text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{m.model}</span>
                    <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px]">
                      {m.overallScore == null ? '未评分' : m.overallGrade + ' · ' + m.overallScore}
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="break-all text-slate-300">
                  {report.targetMode === 'harness' ? 'Harness' : 'Base URL'} · {report.baseUrl}
                </span>
                {report.models.length > 1 && report.modelConcurrency && (
                  <span className="text-slate-400">模型并发上限 {report.modelConcurrency}</span>
                )}
                <a
                  href={exportUrl(report.id, 'json')}
                  className="h-8 px-2.5 rounded-lg mc-surface hover:border-slate-600 inline-flex items-center gap-1.5 text-slate-300"
                >
                  <Download className="w-3.5 h-3.5" /> JSON
                </a>
                <a
                  href={exportUrl(report.id, 'md')}
                  className="h-8 px-2.5 rounded-lg mc-surface hover:border-slate-600 inline-flex items-center gap-1.5 text-slate-300"
                >
                  <Download className="w-3.5 h-3.5" /> Markdown
                </a>
                <a
                  href={exportUrl(report.id, 'html', reportLocale)}
                  className="h-8 px-2.5 rounded-lg mc-surface hover:border-slate-600 inline-flex items-center gap-1.5 text-slate-300"
                >
                  <Download className="w-3.5 h-3.5" /> HTML 报告
                </a>
                <a
                  href={exportUrl(report.id, 'pdf', reportLocale)}
                  className="h-8 px-2.5 rounded-lg border border-blue-500/40 bg-blue-500/15 hover:bg-blue-500/25 inline-flex items-center gap-1.5 text-blue-200 font-medium"
                >
                  <FileText className="w-3.5 h-3.5" /> A4 PDF
                </a>
              </div>
            </div>

            {/* Executive KPI Strip */}
            <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${instant ? 'lg:grid-cols-3' : 'lg:grid-cols-6'}`}>
              <div className="mc-surface rounded-xl p-4">
                <div className="text-[11px] text-slate-400">{instant ? '指纹可信指数' : '综合质量评级'}</div>
                <div className="flex items-baseline gap-2 mt-1">
                  {activeModel.overallScore == null ? '未评分' : <>
                    <span className="text-2xl font-bold font-mono text-blue-400">{activeModel.overallGrade}</span>
                    <span className="text-sm font-mono tabular-nums text-slate-300">{activeModel.overallScore}/100</span>
                  </>}
                </div>
                <div className="text-[11px] text-slate-500 font-mono mt-1">
                  主协议: {activeModel.primaryProtocol ?? '—'} · {(activeModel.durationMs / 1000).toFixed(1)}s
                </div>
              </div>

              <div className="mc-surface rounded-xl p-4">
                <div className="text-[11px] text-slate-400">{instant ? '指纹判定' : '真实性与防降智'}</div>
                <div className="text-sm font-semibold mt-1.5 truncate">
                  {activeModel.authenticity ? VERDICT_META[activeModel.authenticity.overallVerdict].short : '未运行'}
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-1 truncate">
                  {activeModel.authenticity?.dubias?.prediction
                    ? `Top-1: ${activeModel.authenticity.dubias.prediction}`
                    : `可信指数 ${activeModel.authenticity?.confidenceScore ?? '—'}/100`}
                </div>
              </div>

              {!instant && <>
              <div className="mc-surface rounded-xl p-4">
                <div className="text-[11px] text-slate-400">协议兼容性</div>
                <div className="text-xl font-bold font-mono tabular-nums mt-1">
                  {activeModel.protocolSummary.overallCompatibilityScore !== null
                    ? `${activeModel.protocolSummary.overallCompatibilityScore}%`
                    : '—'}
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-1 truncate">
                  支持: {activeModel.protocolSummary.supportedSurfaces.join(', ') || '无'}
                </div>
              </div>

              <div className="mc-surface rounded-xl p-4">
                <div className="text-[11px] text-slate-400">API 稳定性 (SLA)</div>
                <div className="text-xl font-bold font-mono tabular-nums mt-1 text-emerald-400">
                  {activeModel.stability ? `${activeModel.stability.availabilityPct.toFixed(1)}%` : '—'}
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-1 truncate">
                  {activeModel.stability
                    ? `稳定分 ${activeModel.stability.stabilityScore} · 退化 ${activeModel.stability.ttftDegradationRatio ?? '-'}x`
                    : '未运行'}
                </div>
              </div>

              <div className="mc-surface rounded-xl p-4">
                <div className="text-[11px] text-slate-400">首 Token / 单 Token 耗时</div>
                <div className="text-lg font-bold font-mono tabular-nums mt-1">
                  {fmtMs(activeModel.performance?.ttftMs.p50)}
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-1">
                  TPOT {activeModel.performance?.tpotMs.p50 ?? '—'} ms/tok · {activeModel.performance?.tokensPerSecond.p50 ?? '—'} tok/s
                </div>
              </div>

              </>}

              <div className="mc-surface rounded-xl p-4">
                <div className="text-[11px] text-slate-400">本次检测用量 & 费用</div>
                <div className="text-lg font-bold font-mono tabular-nums mt-1">
                  {fmtNum(activeModel.usage.totalTokens)} tok
                </div>
                <div className="text-[11px] text-emerald-400 font-mono mt-1">
                  {activeModel.usage.estimatedCost.priced
                    ? `$${activeModel.usage.estimatedCost.totalCostUsd.toFixed(5)} USD`
                    : '估算未定价'}
                </div>
              </div>
            </div>

            {/* AI Diagnostic Summary Card */}
            {report.diagnosis && (
              <section className="mc-surface rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">🩺 AI 问题诊断概要与根因分析</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        report.diagnosis.overallRisk === 'critical' || report.diagnosis.overallRisk === 'high'
                          ? 'bg-rose-500/15 text-rose-300'
                          : report.diagnosis.overallRisk === 'medium'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      RISK: {report.diagnosis.overallRisk.toUpperCase()}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-blue-500/15 text-blue-300">
                      {report.diagnosis.source === 'agent'
                        ? `Agent (${report.diagnosis.analyzerModel})`
                        : report.diagnosis.source === 'audited_model'
                          ? `被测模型自分析 (${report.diagnosis.analyzerModel})`
                          : '规则聚类兜底'}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-slate-400">
                    {report.diagnosis.issues.length} 项分析条目
                  </span>
                </div>

                <div className="text-xs text-slate-200 leading-relaxed">
                  <AnalysisText text={report.diagnosis.executiveSummary} />
                  <ul className="list-disc pl-5">{report.diagnosis.summaryPoints?.map((point,i) => <li key={i}>{point}</li>)}</ul>
                </div>
                {!!report.diagnosis.keyRecommendations?.length && (
                  <div className="text-xs leading-relaxed">
                    <strong>建议下一步</strong>
                    <ul className="list-disc pl-5">{report.diagnosis.keyRecommendations.map((item,i) => <li key={i}>{item}</li>)}</ul>
                  </div>
                )}
                {report.diagnosis.fallbackReason && (
                  <div className="text-[11px] text-slate-400">ℹ️ {report.diagnosis.fallbackReason}</div>
                )}

                {report.diagnosis.issues.length > 0 ? (
                  <div className="space-y-2.5">
                    {report.diagnosis.issues.map((iss) => (
                      <div
                        key={iss.id}
                        className={`mc-subtle rounded-lg p-3.5 border-l-4 space-y-2 ${
                          iss.severity === 'critical'
                            ? 'border-l-rose-500'
                            : iss.severity === 'high'
                              ? 'border-l-orange-500'
                              : iss.severity === 'medium'
                                ? 'border-l-amber-500'
                                : 'border-l-blue-500'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-slate-800 text-slate-200">
                            {iss.severity.toUpperCase()}
                          </span>
                          <span className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-slate-800/80 text-slate-400">
                            {iss.category}
                          </span>
                          <span className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-blue-500/15 text-blue-300">
                            {iss.model}
                          </span>
                          <span className="font-semibold text-slate-100">{iss.title}</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
                          <div className="rounded bg-slate-900/50 p-2">
                            <div className="text-slate-400 font-semibold mb-0.5">发现了什么</div>
                            <div className="text-slate-200"><AnalysisText text={iss.rootCause} /></div>
                          </div>
                          <div className="rounded bg-slate-900/50 p-2">
                            <div className="text-slate-400 font-semibold mb-0.5">有什么影响</div>
                            <div className="text-slate-200"><AnalysisText text={iss.impact} /></div>
                          </div>
                          <div className="rounded bg-slate-900/50 p-2">
                            <div className="text-slate-400 font-semibold mb-0.5">建议怎么做</div>
                            <div className="text-slate-200"><AnalysisText text={iss.recommendation} /></div>
                          </div>
                        </div>
                        {iss.affectedItems.length > 0 && (
                          <details>
                            <summary className="text-xs cursor-pointer">技术详情（{iss.affectedItems.length}）</summary>
                            <div className="flex flex-wrap gap-1 pt-0.5">
                            {iss.affectedItems.map((a) => (
                              <span key={a} className="px-1.5 py-0.5 rounded bg-slate-800/90 font-mono text-[10px] text-slate-300">
                                {a}
                              </span>
                            ))}
                            </div>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-emerald-400">✓ 未检出需处理的异常、失败或高风险告警。</div>
                )}
              </section>
            )}

            {/* Drill-Down Navigation Tabs */}
            <div className="border-b border-slate-800 flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'authenticity', label: instant ? '指纹与区分题' : '真实性与防降智', icon: Fingerprint },
                  { id: 'protocol', label: `协议兼容矩阵 (${activeModel.protocolSummary.totalProbes + report.auxiliaryProbes.length})`, icon: Layers },
                  { id: 'stability', label: `API 稳定性${activeModel.stability ? ` (${activeModel.stability.availabilityPct.toFixed(0)}%)` : ''}`, icon: Zap },
                  { id: 'boundary', label: `边界与长上下文${activeModel.boundary ? ` (${activeModel.boundary.score})` : ''}`, icon: ShieldAlert },
                  { id: 'performance', label: '首 Token / 单 Token 性能', icon: Gauge },
                  { id: 'usage', label: '用量统计与对账', icon: Coins },
                  { id: 'models', label: `模型列表 (${report.discovery?.totalCount ?? 0})`, icon: List },
                ] as { id: TabKey; label: string; icon: typeof Fingerprint }[]
              ).filter(tab => !instant || ['authenticity', 'usage'].includes(tab.id) ||
                (tab.id === 'models' && report.discovery)).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-4 py-2.5 text-xs font-medium flex items-center gap-2 border-b-2 transition whitespace-nowrap cursor-pointer ${
                      active
                        ? 'border-blue-500 text-blue-400'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Tab Views */}
            {activeTab === 'authenticity' && (
              <div className="space-y-5">
                {activeModel.codexQuality && <CodexQualityPanel report={activeModel.codexQuality} />}
                {(!activeModel.codexQuality || activeModel.authenticity) &&
                  <AuthenticityTab auth={activeModel.authenticity} claimedModel={activeModel.model} />}
              </div>
            )}
            {activeTab === 'protocol' && (
              <ProtocolMatrixTab
                auxiliaryProbes={report.auxiliaryProbes}
                surfaces={activeModel.protocolSummary.surfaces}
                providerFingerprint={activeModel.protocolSummary.providerFingerprint}
                multimodalMatrix={activeModel.protocolSummary.multimodalMatrix}
              />
            )}
            {activeTab === 'stability' && <StabilityTab stability={activeModel.stability} />}
            {activeTab === 'boundary' && <BoundaryTab boundary={activeModel.boundary} />}
            {activeTab === 'performance' && <PerformanceTab perf={activeModel.performance} />}
            {activeTab === 'usage' && <UsageCostTab usage={activeModel.usage} />}
            {activeTab === 'models' && (
              <ModelCatalogTab
                discovery={report.discovery}
                running={Boolean(runningId || discovering)}
                onAuditSingleModel={handleAuditSingleModel}
              />
            )}
          </div>
        )}
      </main>

      <HistoryDrawer
        open={historyOpen}
        items={history}
        activeId={report?.id}
        onClose={() => setHistoryOpen(false)}
        onSelect={handleSelectHistory}
        onDelete={handleDeleteHistory}
      />
    </div>
  );
}
