import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Globe, Image, Info, XCircle } from 'lucide-react';
import type {
  MultimodalCapabilityState,
  MultimodalMatrixSummary,
  ProbeStatus,
  ProtocolProbeResult,
  ProtocolSurface,
  ProtocolSurfaceSummary,
  ProviderFingerprintReport,
} from '../types';
import { ProbeStatusBadge, fmtMs, protocolStatusText } from './StatusBadges';

interface ProtocolMatrixTabProps {
  auxiliaryProbes: ProtocolProbeResult[];
  surfaces: ProtocolSurfaceSummary[];
  providerFingerprint?: ProviderFingerprintReport;
  multimodalMatrix?: MultimodalMatrixSummary;
}

const MM_BADGE: Record<MultimodalCapabilityState, { label: string; cls: string }> = {
  pass: { label: 'PASS · 真实识别', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  silent_drop: { label: '🚨 200 静默丢附件', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40 font-semibold' },
  fail: { label: 'FAIL', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
  unsupported: { label: '显式不支持 (4xx)', cls: 'bg-slate-700/40 text-slate-400 border-slate-700' },
  skipped: { label: '未测', cls: 'bg-slate-800/40 text-slate-500 border-slate-800' },
};

export function ProtocolMatrixTab({
  auxiliaryProbes,
  surfaces,
  providerFingerprint,
  multimodalMatrix,
}: ProtocolMatrixTabProps) {
  const [selectedSurface, setSelectedSurface] = useState<ProtocolSurface | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ProbeStatus | 'all'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAllProviders, setShowAllProviders] = useState(false);

  const auxSummary: ProtocolSurfaceSummary | null =
    auxiliaryProbes.length > 0
      ? {
          surface: 'auxiliary',
          label: '网关公共 / 发现 / 鉴权 / 伴随接口',
          supported: true,
          passed: auxiliaryProbes.filter((p) => p.status === 'pass').length,
          failed: auxiliaryProbes.filter((p) => p.status === 'fail').length,
          warned: auxiliaryProbes.filter((p) => p.status === 'warn').length,
          unsupported: auxiliaryProbes.filter((p) => p.status === 'unsupported').length,
          skipped: auxiliaryProbes.filter((p) => p.status === 'skipped').length,
          evidenceInsufficient: auxiliaryProbes.filter((p) => p.status === 'evidence_insufficient').length,
          total: auxiliaryProbes.length,
          compatibilityScore: Math.round(
            (auxiliaryProbes.filter((p) => p.status === 'pass' || p.status === 'warn').length /
              Math.max(1, auxiliaryProbes.filter((p) => p.status !== 'unsupported' && p.status !== 'skipped').length)) *
              100,
          ),
          probes: auxiliaryProbes,
        }
      : null;

  const allSurfaces = auxSummary ? [auxSummary, ...surfaces] : surfaces;
  const visibleProbes = allSurfaces
    .filter((s) => selectedSurface === 'all' || s.surface === selectedSurface)
    .flatMap((s) => s.probes)
    .filter((p) => statusFilter === 'all' || p.status === statusFilter);

  return (
    <div className="space-y-5">
      {/* Provider Fingerprint & Cross-Protocol Multimodal Matrix */}
      {(providerFingerprint || multimodalMatrix) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {providerFingerprint && (
            <div className="mc-surface rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Globe className="w-4 h-4 text-cyan-400" />
                  <span>上游供应商协议特征画像</span>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  {providerFingerprint.primaryMatch.name} ({providerFingerprint.primaryMatch.confidencePct}%)
                </span>
              </div>
              <div className="text-xs text-slate-300">{providerFingerprint.upstreamBackendGuess}</div>
              <div className="space-y-1.5">
                {(showAllProviders ? providerFingerprint.candidates : providerFingerprint.candidates.slice(0, 4)).map((c) => (
                  <div key={c.id} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                    <span className="col-span-5 truncate text-slate-300" title={c.name}>{c.name}</span>
                    <div className="col-span-5 h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-cyan-500"
                        style={{ width: `${Math.min(100, c.confidencePct)}%` }}
                      />
                    </div>
                    <span className="col-span-2 text-right font-mono text-slate-400">{c.confidencePct}%</span>
                  </div>
                ))}
                {providerFingerprint.candidates.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setShowAllProviders((v) => !v)}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 pt-0.5 cursor-pointer"
                  >
                    {showAllProviders
                      ? '收起其余供应商画像 ▴'
                      : `展开其余 ${providerFingerprint.candidates.length - 4} 个供应商画像（共 ${providerFingerprint.candidates.length} 项） ▾`}
                  </button>
                )}
              </div>
              {providerFingerprint.candidates[0]?.matchedSignals.length > 0 && (
                <div className="text-[11px] text-slate-400 space-y-0.5 pt-1 border-t border-slate-800/70">
                  {providerFingerprint.candidates[0].matchedSignals.slice(0, 4).map((sig, i) => (
                    <div key={i}>• {sig}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {multimodalMatrix && (
            <div className="mc-surface rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Image className="w-4 h-4 text-purple-400" />
                  <span>跨协议多模态与附件兼容矩阵 (防 HTTP 200 静默丢图)</span>
                </div>
                {multimodalMatrix.silentDropDetected ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] bg-rose-500/20 text-rose-300 border border-rose-500/40 font-semibold">
                    检出静默丢附件!
                  </span>
                ) : multimodalMatrix.crossProtocolInconsistency ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    跨协议能力存在差异
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    无静默丢图
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 text-left">协议面</th>
                      <th className="py-1.5 text-center">单图 OCR</th>
                      <th className="py-1.5 text-center">多图顺序</th>
                      <th className="py-1.5 text-center">PDF 附件</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {multimodalMatrix.rows.filter((r) => r.supported).map((r) => (
                      <tr key={r.surface}>
                        <td className="py-2 font-mono text-slate-300">{r.surface}</td>
                        {([r.singleImageOcr, r.multiImage, r.pdfDocument] as MultimodalCapabilityState[]).map((st, idx) => (
                          <td key={idx} className="py-2 text-center">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[10px] ${MM_BADGE[st].cls}`}>
                              {MM_BADGE[st].label}
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {multimodalMatrix.warnings.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-slate-800/70">
                  {multimodalMatrix.warnings.map((w, i) => (
                    <div key={i} className="text-[11px] text-amber-300 flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Surface Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {allSurfaces.map((sf) => {
          const active = selectedSurface === sf.surface;
          return (
            <button
              key={sf.surface}
              type="button"
              onClick={() => setSelectedSurface(active ? 'all' : sf.surface)}
              className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
                active
                  ? 'border-blue-500 bg-blue-500/10'
                  : 'mc-surface hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold truncate">{sf.surface}</span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                    sf.supported ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-700/50 text-slate-400'
                  }`}
                >
                  {sf.supported ? `${sf.compatibilityScore ?? 0}%` : sf.availability?.status === 'unknown' ? '未确认' : '不支持'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1 truncate">{sf.label}</div>
              {sf.availability && <div className="text-[11px] mt-1">
                {protocolStatusText(sf.availability, sf.availability.streamStatus)}
              </div>}
              <div className="flex items-center gap-2.5 mt-2.5 text-[11px] font-mono tabular-nums">
                <span className="text-emerald-400">✓ {sf.passed}</span>
                <span className="text-amber-400">! {sf.warned + sf.evidenceInsufficient}</span>
                <span className="text-rose-400">✕ {sf.failed}</span>
                <span className="text-slate-500">— {sf.unsupported + sf.skipped}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(['all', 'pass', 'warn', 'fail', 'unsupported', 'evidence_insufficient'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-md border text-xs cursor-pointer ${
                statusFilter === st
                  ? 'border-blue-500 bg-blue-500/15 text-blue-300'
                  : 'border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {st === 'all' ? '全部状态' : st.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="text-xs text-slate-400 font-mono">
          显示 {visibleProbes.length} 项协议探针（点击任意行展开请求/响应/断言详情）
        </div>
      </div>

      {/* Probes Table */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="divide-y divide-slate-800/80">
          {visibleProbes.map((probe) => {
            const isOpen = expandedId === probe.id;
            return (
              <div key={probe.id} className="transition">
                <div
                  onClick={() => setExpandedId(isOpen ? null : probe.id)}
                  className="px-4 py-3 flex items-center gap-3 hover:bg-slate-800/35 cursor-pointer"
                >
                  <span className="text-slate-500">
                    {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </span>
                  <div className="w-28 shrink-0">
                    <ProbeStatusBadge status={probe.status} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium">{probe.name}</span>
                      <span className="text-[11px] font-mono text-slate-500">{probe.id}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                        {probe.category}
                      </span>
                    </div>
                    {probe.diagnostic && (
                      <div className="text-xs text-slate-400 mt-0.5 truncate">{probe.diagnostic}</div>
                    )}
                  </div>
                  <div className="hidden md:flex items-center gap-4 text-xs font-mono tabular-nums text-slate-400 shrink-0">
                    {probe.ttftMs !== undefined && <span title="TTFT">TTFT {fmtMs(probe.ttftMs)}</span>}
                    <span className="w-16 text-right">{probe.latencyMs} ms</span>
                  </div>
                </div>

                {isOpen && (
                  <div className="px-5 pb-5 pt-2 bg-slate-950/60 border-t border-slate-800/70 space-y-4">
                    <p className="text-xs text-slate-300">{probe.description}</p>

                    {/* Assertions */}
                    {probe.assertions.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-slate-300">细分断言校验 ({probe.assertions.length})</div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {probe.assertions.map((a, idx) => (
                            <div
                              key={`${a.name}-${idx}`}
                              className="mc-subtle rounded-lg px-3 py-2 flex items-start gap-2 text-xs"
                            >
                              {a.passed ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                              ) : a.severity === 'observation' ? (
                                <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-medium">{a.name}</span>
                                  <span className="text-[10px] text-slate-500">[{a.severity}]</span>
                                </div>
                                {a.expected && (
                                  <div className="text-[11px] text-slate-400 font-mono break-all">
                                    预期: {a.expected} · 实际: {a.actual ?? '—'}
                                  </div>
                                )}
                                {a.message && <div className="text-[11px] text-rose-300">{a.message}</div>}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Request / Response Turns */}
                    {probe.turns.length > 0 && (
                      <div className="space-y-3">
                        <div className="text-xs font-semibold text-slate-300">
                          HTTP 往返明细 ({probe.turns.length} 轮)
                        </div>
                        {probe.turns.map((turn, idx) => (
                          <div key={idx} className="mc-subtle rounded-lg p-3 space-y-2 text-xs font-mono">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-blue-300 break-all">
                                #{idx + 1} {turn.method} {turn.url}
                              </span>
                              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                                <span>HTTP {turn.httpStatus}</span>
                                <span>{turn.latencyMs}ms</span>
                                {turn.finishReason && <span>finish={turn.finishReason}</span>}
                                {turn.provenance?.reportedModel && <span>model={turn.provenance.reportedModel}</span>}
                                {turn.provenance?.upstreamRequestId && <span>reqId={turn.provenance.upstreamRequestId}</span>}
                              </div>
                            </div>
                            {turn.sseEventTypes && turn.sseEventTypes.length > 0 && (
                              <div className="text-[11px] text-slate-400 break-all">
                                SSE Events: {turn.sseEventTypes.join(' → ')}
                              </div>
                            )}
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                              {turn.bodyPreview && (
                                <div>
                                  <div className="text-[10px] text-slate-500 mb-1">Request Payload</div>
                                  <pre className="p-2 rounded bg-slate-950/90 text-[11px] text-slate-300 overflow-x-auto max-h-40 whitespace-pre-wrap break-all">
                                    {turn.bodyPreview}
                                  </pre>
                                </div>
                              )}
                              {turn.responseBodyPreview && (
                                <div>
                                  <div className="text-[10px] text-slate-500 mb-1">Response Excerpt</div>
                                  <pre className="p-2 rounded bg-slate-950/90 text-[11px] text-slate-300 overflow-x-auto max-h-40 whitespace-pre-wrap break-all">
                                    {turn.responseBodyPreview}
                                  </pre>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {visibleProbes.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">当前筛选条件下无协议探针记录。</div>
          )}
        </div>
      </div>
    </div>
  );
}
