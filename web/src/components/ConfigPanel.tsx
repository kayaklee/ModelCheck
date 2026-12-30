import { defaultRoundsForPreset } from '../../../src/core/evaluation-policy';
import {
  DEFAULT_AUDIT_MODEL_CONCURRENCY,
  DEFAULT_PROTOCOL_MODEL_CONCURRENCY,
  MAX_MODEL_CONCURRENCY,
} from '../../../src/core/concurrency';
import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Globe,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Square,
  SlidersHorizontal,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {
  ApiFormat,
  AuditConfig,
  AuditPreset,
  DiscoveredModel,
  HarnessInstallStatus,
  HarnessName,
  HarnessPreflightResult,
  ProtocolSurface,
  ReportLocale,
} from '../types';

interface ConfigPanelProps {
  targetMode: 'api' | 'harness';
  onTargetModeChange: (mode: 'api' | 'harness') => void;
  harness: HarnessName;
  onHarnessChange: (h: HarnessName) => void;
  installedHarnesses: HarnessInstallStatus[];
  harnessPreflight?: HarnessPreflightResult;
  reportLocale: 'auto' | ReportLocale;
  onReportLocaleChange: (loc: 'auto' | ReportLocale) => void;
  baseUrl: string;
  apiKey: string;
  onBaseUrlChange: (v: string) => void;
  onApiKeyChange: (v: string) => void;
  discoveredModels: DiscoveredModel[];
  discovering?: 'models' | 'protocols';
  protocolProgress?: string;
  discoverError?: string;
  onDiscover: (probeProtocols?: boolean, modelConcurrency?: number) => void;
  onCancelDiscovery: () => void;
  selectedModels: string[];
  onSelectedModelsChange: (models: string[]) => void;
  running: boolean;
  onStartAudit: (config: AuditConfig) => void;
  onCancelAudit: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const HARNESS_OPTIONS: { id: HarnessName; name: string; desc: string }[] = [
  { id: 'claude', name: 'Claude Code', desc: '本地 claude CLI (OAuth / 订阅认证)' },
  { id: 'agy', name: 'Antigravity (AGY)', desc: '本地 agy CLI (Antigravity 账号认证)' },
  { id: 'codex', name: 'OpenAI Codex', desc: '本地 codex CLI (ChatGPT / API 登录)' },
];

const ALL_SURFACES: { id: ProtocolSurface; label: string }[] = [
  { id: 'auxiliary', label: '发现/鉴权/伴随接口' },
  { id: 'openai_chat', label: 'OpenAI Chat' },
  { id: 'openai_responses', label: 'OpenAI Responses' },
  { id: 'anthropic_messages', label: 'Anthropic Messages' },
  { id: 'gemini_native', label: 'Gemini Native' },
];

function ModelConcurrencySelect(props: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-slate-400">
      {props.label}
      <select
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="mc-subtle h-8 px-2 rounded-lg text-xs cursor-pointer disabled:opacity-50"
      >
        {Array.from({ length: MAX_MODEL_CONCURRENCY }, (_, i) => (
          <option key={i} value={i + 1}>{i === 0 ? '1 个（串行）' : `${i + 1} 个模型`}</option>
        ))}
      </select>
    </label>
  );
}

export function ConfigPanel(props: ConfigPanelProps) {
  const [showKey, setShowKey] = useState(false);
  const [customModel, setCustomModel] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [protocolModelConcurrency, setProtocolModelConcurrency] = useState(DEFAULT_PROTOCOL_MODEL_CONCURRENCY);
  const [modelConcurrency, setModelConcurrency] = useState(DEFAULT_AUDIT_MODEL_CONCURRENCY);
  const [preset, setPreset] = useState<AuditPreset>('standard');
  const [preferredProtocol, setPreferredProtocol] = useState<'auto' | ApiFormat>('auto');
  const [surfaces, setSurfaces] = useState<ProtocolSurface[]>(ALL_SURFACES.map((s) => s.id));
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [modProtocol, setModProtocol] = useState(true);
  const [modFingerprint, setModFingerprint] = useState(true);
  const [modTokenizer, setModTokenizer] = useState(true);
  const [modPromptInjection, setModPromptInjection] = useState(true);
  const [modDegradation, setModDegradation] = useState(true);
  const [codexQuality, setCodexQuality] = useState(true);
  const [codexQualityRounds, setCodexQualityRounds] = useState(3);
  const [modPerformance, setModPerformance] = useState(true);
  const [modStability, setModStability] = useState(true);
  const [modBoundary, setModBoundary] = useState(true);
  const [enableSelfDiagnosis, setEnableSelfDiagnosis] = useState(true);
  const [includeCache, setIncludeCache] = useState(true);
  const [includeVision, setIncludeVision] = useState(true);
  const [includeForensics, setIncludeForensics] = useState(true);
  const [benchmarkSamples, setBenchmarkSamples] = useState(4);
  const [antiDegradationRounds, setAntiDegradationRounds] = useState(defaultRoundsForPreset('standard'));
  const [fingerprintRounds, setFingerprintRounds] = useState(defaultRoundsForPreset('standard'));
  const [questionMode, setQuestionMode] = useState<'repeat' | 'variant' | ''>('');
  const [stabilityConcurrency, setStabilityConcurrency] = useState(3);
  const [stabilityWaves, setStabilityWaves] = useState(2);

  const applyPreset = (p: AuditPreset) => {
    setPreset(p);
    setAntiDegradationRounds(defaultRoundsForPreset(p));
    setFingerprintRounds(defaultRoundsForPreset(p));
    if (p === 'instant') {
      setShowAdvanced(false);
      return;
    }
    if (p === 'quick') {
      setModTokenizer(false);
      setIncludeCache(false);
      setIncludeVision(true);
      setBenchmarkSamples(3);
      setStabilityConcurrency(3);
      setStabilityWaves(1);
    } else if (p === 'standard') {
      setModTokenizer(true);
      setIncludeCache(true);
      setIncludeVision(true);
      setIncludeForensics(true);
      setBenchmarkSamples(4);
      setStabilityConcurrency(3);
      setStabilityWaves(2);
    } else {
      setModTokenizer(true);
      setIncludeCache(true);
      setIncludeVision(true);
      setIncludeForensics(true);
      setBenchmarkSamples(6);
      setStabilityConcurrency(4);
      setStabilityWaves(3);
    }
  };

  const toggleModel = (id: string) => {
    if (props.selectedModels.includes(id)) {
      props.onSelectedModelsChange(props.selectedModels.filter((m) => m !== id));
    } else {
      props.onSelectedModelsChange([...props.selectedModels, id]);
    }
  };

  const addCustomModel = () => {
    const trimmed = customModel.trim();
    if (!trimmed) return;
    if (!props.selectedModels.includes(trimmed)) {
      props.onSelectedModelsChange([...props.selectedModels, trimmed]);
    }
    setCustomModel('');
  };

  const toggleSurface = (s: ProtocolSurface) => {
    if (surfaces.includes(s)) setSurfaces(surfaces.filter((x) => x !== s));
    else setSurfaces([...surfaces, s]);
  };

  const instant = preset === 'instant';
  const isHarnessMode = props.targetMode === 'harness';
  const protocolSelector = !isHarnessMode && (
    <div className="flex items-center justify-between pt-1">
      <span className="text-slate-400">{instant ? '指纹协议' : '主探测协议'}</span>
      <select
        value={preferredProtocol}
        onChange={(e) => setPreferredProtocol(e.target.value as 'auto' | ApiFormat)}
        className="mc-surface rounded px-2 py-1 text-xs font-mono"
      >
        <option value="auto">auto (自动优选)</option>
        <option value="anthropic">anthropic</option>
        <option value="openai">openai (chat)</option>
        <option value="responses">responses</option>
        <option value="gemini">gemini</option>
      </select>
    </div>
  );
  const canStart = isHarnessMode
    ? Boolean(props.harness)
    : Boolean(props.baseUrl.trim() && props.apiKey.trim());
  const canDiscover = canStart && !props.discovering && !props.running;
  const models = [...props.selectedModels];
  if (customModel.trim() && !models.includes(customModel.trim())) models.push(customModel.trim());
  const multipleModels = models.length > 1 || models.some((id) => id === '*' || id.toLowerCase() === 'all');

  const handleSubmit = () => {
    if (!canStart) return;
    props.onStartAudit({
      ...(isHarnessMode
        ? { harness: props.harness }
        : {
            baseUrl: props.baseUrl.trim(),
            apiKey: props.apiKey.trim(),
            preferredProtocol,
            protocolSurfaces: surfaces,
          }),
      locale: props.reportLocale === 'auto' ? undefined : props.reportLocale,
      models: models.length > 0 ? models : undefined,
      modelConcurrency,
      preset,
      benchmarkSamples,
      antiDegradationRounds,
      codexQualityRounds,
      fingerprintRounds,
      questionMode: instant ? 'repeat' : questionMode || undefined,
      stability: {
        concurrency: stabilityConcurrency,
        burstWaves: stabilityWaves,
      },
      includeCacheProbes: includeCache,
      includeVisionProbes: includeVision,
      includeForensicProbes: includeForensics,
      diagnosisMode: !instant && enableSelfDiagnosis ? 'auto' : 'none',
      modules: instant ? { fingerprint: true, antiDegradation: true } : {
        discovery: true,
        protocol: modProtocol,
        fingerprint: modFingerprint,
        tokenizer: modTokenizer,
        promptInjection: modPromptInjection,
        antiDegradation: modDegradation,
        codexQuality: !isHarnessMode && codexQuality,
        performance: modPerformance,
        stability: modStability,
        boundary: modBoundary,
      },
    });
  };

  const filteredDiscovered = props.discoveredModels.filter((m) => {
    if (!modelFilter.trim()) return true;
    const q = modelFilter.toLowerCase();
    return m.id.toLowerCase().includes(q) || (m.displayName ?? '').toLowerCase().includes(q) || m.family.includes(q);
  });

  return (
    <section className="mc-surface rounded-xl overflow-hidden">
      <div
        className="flex items-center justify-between px-5 py-3.5 cursor-pointer select-none border-b border-slate-800/70"
        onClick={props.onToggleCollapse}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-semibold">目标接入点与检测配置</span>
          {props.collapsed && (isHarnessMode || props.baseUrl) && (
            <span className="text-xs font-mono text-slate-400 truncate max-w-md">
              {isHarnessMode ? `harness://${props.harness}` : props.baseUrl} · {props.selectedModels.length > 0 ? props.selectedModels.join(', ') : '自动选模'} · {preset}
            </span>
          )}
        </div>
        <button type="button" className="text-slate-400 hover:text-slate-200 p-1">
          {props.collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>

      {!props.collapsed && (
        <div className="p-5 space-y-5">
          {/* Input Mode Switcher + Language */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg p-0.5 mc-subtle">
              <button
                type="button"
                onClick={() => props.onTargetModeChange('api')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                  !isHarnessMode ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                HTTP API (Base URL + Key)
              </button>
              <button
                type="button"
                onClick={() => props.onTargetModeChange('harness')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                  isHarnessMode ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                本地 Harness (Claude / AGY / Codex)
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-400">报告语言:</span>
              <select
                value={props.reportLocale}
                onChange={(e) => props.onReportLocaleChange(e.target.value as 'auto' | ReportLocale)}
                className="mc-subtle rounded-md px-2.5 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="auto">Auto (跟随本机系统语言)</option>
                <option value="zh">中文 (zh)</option>
                <option value="en">English (en)</option>
              </select>
            </div>
          </div>

          {isHarnessMode ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {HARNESS_OPTIONS.map((opt) => {
                  const status = props.installedHarnesses.find((x) => x.harness === opt.id);
                  const active = props.harness === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => props.onHarnessChange(opt.id)}
                      className={`text-left p-3.5 rounded-lg border transition cursor-pointer ${
                        active
                          ? 'border-blue-500 bg-blue-500/12'
                          : 'border-slate-700/80 bg-slate-900/40 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{opt.name}</span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                            status?.installed
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : status
                                ? 'bg-rose-500/15 text-rose-400'
                                : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {status?.installed ? '已安装' : status ? '未检测到' : opt.id}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">{opt.desc}</div>
                      {status?.binaryPath && (
                        <div className="text-[10px] font-mono text-slate-500 mt-1.5 truncate" title={status.binaryPath}>
                          {status.binaryPath}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 mc-subtle rounded-lg px-3.5 py-2.5">
                <div className="text-xs text-slate-300 flex items-center gap-2 min-w-0">
                  {props.harnessPreflight && props.harnessPreflight.harness === props.harness ? (
                    props.harnessPreflight.authenticated ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="truncate text-emerald-300">
                          预检通过：{props.harnessPreflight.authDetail}
                          {props.harnessPreflight.version ? ` (${props.harnessPreflight.version})` : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                        <span className="truncate text-rose-300">{props.harnessPreflight.error || props.harnessPreflight.authDetail}</span>
                      </>
                    )
                  ) : (
                    <span className="text-slate-400">
                      启动任务时会立即执行本地认证环境预检，未登录将第一时间失败中止。
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!canDiscover}
                  onClick={() => props.onDiscover()}
                  className="h-8 px-3 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  {props.discovering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  预检认证并拉取模型
                </button>
              </div>
            </div>
          ) : (
            /* Base URL + API Key */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 space-y-1.5">
                <label htmlFor="base-url" className="text-xs font-medium text-slate-400">API Base URL</label>
                <input
                  id="base-url"
                  type="text"
                  value={props.baseUrl}
                  onChange={(e) => props.onBaseUrlChange(e.target.value)}
                  placeholder="https://api.example.com 或 https://gateway.example.com/api"
                  className="w-full h-9 px-3 rounded-lg mc-subtle text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>

              <div className="lg:col-span-6 space-y-1.5">
                <label htmlFor="api-key" className="text-xs font-medium text-slate-400">API Key（仅在内存用于本次探测，不落盘）</label>
                <div className="relative">
                  <input
                    id="api-key"
                    type={showKey ? 'text' : 'password'}
                    value={props.apiKey}
                    onChange={(e) => props.onApiKeyChange(e.target.value)}
                    placeholder="sk-..."
                    className="w-full h-9 pl-3 pr-9 rounded-lg mc-subtle text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-200"
                    title={showKey ? '隐藏密钥' : '显示密钥'}
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-12 flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={!canDiscover}
                  onClick={() => props.onDiscover()}
                  className="h-9 px-3 rounded-lg mc-subtle hover:border-blue-500 font-medium flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  {props.discovering === 'models' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  获取模型列表
                </button>
                <button
                  type="button"
                  disabled={!canDiscover}
                  onClick={() => props.onDiscover(true, protocolModelConcurrency)}
                  className="h-9 px-3 rounded-lg border border-blue-500/50 bg-blue-500/10 hover:bg-blue-500/20 font-medium flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  {props.discovering === 'protocols' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
                  {props.discovering === 'protocols' ? `探测中 ${props.protocolProgress ?? ''}` : '获取模型 + 协议'}
                </button>
                {props.discovering && (
                  <button type="button" onClick={props.onCancelDiscovery} className="px-2 text-rose-400 cursor-pointer">
                    停止查询
                  </button>
                )}
                <ModelConcurrencySelect
                  label="探测并发"
                  value={protocolModelConcurrency}
                  onChange={setProtocolModelConcurrency}
                  disabled={Boolean(props.discovering || props.running)}
                />
                <span className="text-[var(--muted)]">仅获取列表不调用模型。协议探测依次测 4 种协议，文本成功后再测 SSE，截断时复测一次，可能产生费用。</span>
              </div>
            </div>
          )}

          {props.discoverError && (
            <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              拉取模型列表失败：{props.discoverError}
            </div>
          )}

          {/* Target Models */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-400">
                待测模型 {props.selectedModels.length > 0 ? `(已选 ${props.selectedModels.length} 个)` : '(留空则自动选择首个指纹库收录模型)'}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCustomModel())}
                  placeholder="手动输入模型 ID 并回车..."
                  className="h-7 px-2.5 rounded-md mc-subtle text-xs font-mono w-56 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={addCustomModel}
                  className="h-7 px-2.5 rounded-md border border-slate-700 hover:bg-slate-800 text-xs cursor-pointer"
                >
                  添加
                </button>
              </div>
            </div>

            {props.selectedModels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {props.selectedModels.map((id) => (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/35 text-blue-300 text-xs font-mono"
                  >
                    {id}
                    <button
                      type="button"
                      onClick={() => toggleModel(id)}
                      className="hover:text-white ml-0.5 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            {props.discoveredModels.length > 0 && (
              <div className="mc-subtle rounded-lg p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={modelFilter}
                    onChange={(e) => setModelFilter(e.target.value)}
                    placeholder={`在已发现的 ${props.discoveredModels.length} 个模型中筛选...`}
                    className="flex-1 bg-transparent text-xs focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => props.onSelectedModelsChange(props.discoveredModels.map((m) => m.id))}
                    className="text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
                  >
                    全选 ({props.discoveredModels.length})
                  </button>
                  {props.selectedModels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => props.onSelectedModelsChange([])}
                      className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer whitespace-nowrap"
                    >
                      清空已选
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pt-1">
                  {filteredDiscovered.map((m) => {
                    const active = props.selectedModels.includes(m.id);
                    return (
                      <button
                        type="button"
                        key={m.id}
                        onClick={() => toggleModel(m.id)}
                        title={m.expectedBankCategory ? `指纹库对应类: ${m.expectedBankCategory}` : '未收录于指纹库'}
                        className={`px-2 py-1 rounded text-xs font-mono border transition cursor-pointer flex items-center gap-1.5 ${
                          active
                            ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                            : 'border-slate-700/80 hover:border-slate-600 text-slate-300'
                        }`}
                      >
                        <span>{m.id}</span>
                        {m.inFingerprintBank && (
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" title="指纹库已收录" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Preset & Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800/70">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex flex-wrap rounded-lg p-0.5 mc-subtle">
                {(['instant', 'quick', 'standard', 'deep'] as AuditPreset[]).map((p) => (
                  <button
                    type="button"
                    key={p}
                    onClick={() => applyPreset(p)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                      preset === p ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p === 'instant' ? '极速评测' : p === 'quick' ? '快速冒烟 (Fast-6)' : p === 'standard' ? '标准体检 (Golden-12 · 推荐)' : '深度取证 (Balanced-14 + v4 7维)'} · {defaultRoundsForPreset(p)} 轮
                  </button>
                ))}
              </div>

              {!instant && <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1.5 px-2 py-1 rounded hover:bg-slate-800/60 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                高级模块与协议选项
              </button>}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <ModelConcurrencySelect
                label="检测并发"
                value={modelConcurrency}
                onChange={setModelConcurrency}
                disabled={props.running}
              />
              {props.running ? (
                <button
                  type="button"
                  onClick={props.onCancelAudit}
                  className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  停止检测
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canStart || Boolean(props.discovering)}
                  onClick={handleSubmit}
                  className="h-9 px-5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {instant ? '开始极速评测' : isHarnessMode ? `通过 ${props.harness} 开始检测` : '开始全面质量检测'}
                </button>
              )}
            </div>
          </div>

          {instant && (
            <div className="text-xs text-[var(--muted)]">
              {protocolSelector}
              <p className="mt-2">
              只测一轮指纹（3 份回答）和最多 3 道区分题，每题一次。按模型别名匹配逐题基线，缺少可靠对照时只测指纹。单轮不定档。
              </p>
            </div>
          )}
          {!instant && multipleModels && modelConcurrency > 1 && (modPerformance || modStability) && (
            <p className="text-xs text-[var(--muted)]">
              多个模型会共享网关限额，可能影响延迟和限流结果。单独比较性能时，可把检测并发设为 1。
            </p>
          )}

          {/* Advanced Module Options */}
          {!instant && showAdvanced && (
            <div className="mc-subtle rounded-lg p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="space-y-2">
                <div className="font-semibold text-slate-300">检测模块</div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modProtocol} onChange={(e) => setModProtocol(e.target.checked)} />
                  多协议兼容性细节矩阵
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modFingerprint} onChange={(e) => setModFingerprint(e.target.checked)} />
                  数字行为指纹 (Dubias + ModelTrace v6)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modTokenizer} onChange={(e) => setModTokenizer(e.target.checked)} />
                  自适应贝叶斯分词器探针 (62 类)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modPromptInjection} onChange={(e) => setModPromptInjection(e.target.checked)} />
                  远端额外提示词注入取证 (裸输入/缓存侧信道/幽灵工具)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modDegradation} onChange={(e) => setModDegradation(e.target.checked)} />
                  能力分级与防降智体检 (SimpleQA/SuperGPQA/BBEH/ARC/LCB/v4)
                </label>
                {modDegradation && <p className="ml-5 text-xs text-slate-400">
                  {isHarnessMode ? '当前 CLI 统一使用 medium 作答。' : '统一使用 medium。GPT、Claude 和 Gemini 优先使用对应客户端，未匹配或未安装时用 mini-swe-agent 走 Chat。'}
                </p>}
                {!isHarnessMode && <>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={codexQuality} onChange={e => setCodexQuality(e.target.checked)} />
                    自动检测 GPT 推理降智
                  </label>
                  {codexQuality && <div className="ml-5 space-y-1 text-slate-400">
                    <label className="flex items-center gap-2">
                      每个命中模型的额外请求数
                      <select className="mc-input" value={codexQualityRounds} onChange={e => setCodexQualityRounds(Number(e.target.value))}>
                        {Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                      </select>
                    </label>
                    {(!['auto', 'responses'].includes(preferredProtocol) || (surfaces.length > 0 && !surfaces.includes('openai_responses')))
                      ? <p className="text-amber-400">当前协议设置将跳过此项。请选择 auto 或 Responses，并保留 Responses 接口。</p>
                      : <p>按名称或未知别名的高置信度指纹识别 GPT。默认每轮随机抽题并发送一次 high 档 Responses 请求，可能计费。历史数据仅作对照。</p>}
                  </div>}
                </>}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modPerformance} onChange={(e) => setModPerformance(e.target.checked)} />
                  流式 TTFT / TPOT / TPS 基准测试
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modStability} onChange={(e) => setModStability(e.target.checked)} />
                  API 稳定性与并发压测 (SLA / 429 / 卡顿 / 切流)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={modBoundary} onChange={(e) => setModBoundary(e.target.checked)} />
                  极限边界与超长上下文防截断 (16k/48k/超时/Unicode)
                </label>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-300">待探测协议面</div>
                {ALL_SURFACES.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={surfaces.includes(s.id)}
                      onChange={() => toggleSurface(s.id)}
                    />
                    {s.label}
                  </label>
                ))}
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-300">深度取证与采样参数</div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeForensics} onChange={(e) => setIncludeForensics(e.target.checked)} />
                  Thinking 签名篡改 & 回放计量取证
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeCache} onChange={(e) => setIncludeCache(e.target.checked)} />
                  Prompt Cache 前缀复用测试 (~2.4k tokens)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeVision} onChange={(e) => setIncludeVision(e.target.checked)} />
                  多模态 base64 PNG 视觉测试
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={enableSelfDiagnosis} onChange={(e) => setEnableSelfDiagnosis(e.target.checked)} />
                  AI 问题诊断概要（由被测模型生成根因分析）
                </label>
                {protocolSelector}
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">流式压测样本数:</span>
                  <input
                    type="number"
                    min={1}
                    max={15}
                    value={benchmarkSamples}
                    onChange={(e) => setBenchmarkSamples(Math.max(1, Math.min(15, Number(e.target.value) || 3)))}
                    className="mc-surface rounded px-2 py-1 text-xs font-mono w-16 text-right"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">指纹轮数（每轮 3 份样本）</span>
                  <input type="number" min={1} max={10} value={fingerprintRounds} aria-label="指纹轮数"
                    onChange={e => setFingerprintRounds(Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1))))}
                    className="mc-surface rounded px-2 py-1 text-xs font-mono w-16 text-right" />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">复测方式</span>
                  <select value={questionMode} onChange={e => setQuestionMode(e.target.value as typeof questionMode)}
                    aria-label="复测方式" className="mc-surface rounded px-2 py-1 text-xs">
                    <option value="">{!isHarnessMode && codexQuality ? '默认（能力题重复，GPT 网格题随机）' : '默认（能力题重复）'}</option>
                    <option value="repeat">同题复测</option><option value="variant">轮换变体</option>
                  </select>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">能力评测轮数</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={antiDegradationRounds}
                    onChange={(e) => setAntiDegradationRounds(Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1))))}
                    className="mc-surface rounded px-2 py-1 text-xs font-mono w-16 text-right"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">单模型每波并发 / 波次</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={stabilityConcurrency}
                      onChange={(e) => setStabilityConcurrency(Math.max(1, Math.min(15, Number(e.target.value) || 3)))}
                      className="mc-surface rounded px-2 py-1 text-xs font-mono w-12 text-right"
                      title="每波并发数"
                    />
                    <span className="text-slate-500">×</span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={stabilityWaves}
                      onChange={(e) => setStabilityWaves(Math.max(0, Math.min(10, Number(e.target.value) || 2)))}
                      className="mc-surface rounded px-2 py-1 text-xs font-mono w-12 text-right"
                      title="并发波次数"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
