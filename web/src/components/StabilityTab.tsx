import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, CheckCircle2, ShieldAlert, Zap } from 'lucide-react';
import type { StabilityReport, StabilityVerdict } from '../types';
import { fmtMs } from './StatusBadges';

const VERDICT_STYLES: Record<StabilityVerdict, { label: string; cls: string }> = {
  rock_solid: { label: '极稳定 · Rock Solid', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  stable: { label: '稳定 · Stable', cls: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
  degraded: { label: '轻度退化 / 抖动', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  unstable: { label: '不稳定 / 高故障率', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
};

export function StabilityTab({ stability }: { stability?: StabilityReport }) {
  if (!stability) {
    return (
      <div className="mc-surface rounded-xl p-8 text-center text-sm text-slate-400">
        本次检测未运行 API 稳定性与并发压测模块。
      </div>
    );
  }

  const vm = VERDICT_STYLES[stability.verdict];
  const chartData = stability.probes.map((p) => {
    const ttft = p.ok ? Math.round(p.ttftMs ?? 0) : 0;
    const decode = p.ok ? Math.max(0, Math.round(p.totalMs - (p.ttftMs ?? 0))) : 0;
    const failedMs = p.ok ? 0 : Math.round(p.totalMs);
    return {
      name: p.phase === 'burst' ? `W${p.wave}.${p.slot}` : `S${p.index}`,
      ttft,
      decode,
      failedMs,
      phase: p.phase === 'burst' ? `并发 W${p.wave} #${p.slot}` : '串行基线',
      status: p.ok ? `OK (${p.httpStatus})` : `FAIL (${p.httpStatus || 'ERR'})`,
    };
  });

  return (
    <div className="space-y-5">
      {/* Verdict Banner */}
      <div className="mc-surface rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Zap className="w-4 h-4 text-blue-400" />
            <span className="text-sm font-semibold">API 稳定性与并发压测评估</span>
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${vm.cls}`}>
              {vm.label}
            </span>
            <span className="text-xs font-mono text-slate-400">
              {stability.protocolUsed} · {stability.sequentialCount} 串行 + {stability.burstWaveCount}×{stability.concurrency} 并发
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {Object.entries(stability.httpStatusCounts).map(([code, cnt]) => (
              <span
                key={code}
                className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                  code === '200'
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : code === '429'
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                      : 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                }`}
              >
                HTTP {code}: {cnt}
              </span>
            ))}
          </div>

          {stability.warnings.length > 0 ? (
            <div className="space-y-1 pt-1">
              {stability.warnings.map((w, i) => (
                <div key={i} className="text-xs text-amber-300 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-emerald-400 flex items-center gap-1.5 pt-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              串行与并发压测均稳定通过，无 429 限流、5xx 故障、中途断流或动态切流现象。
            </div>
          )}
        </div>

        <div className="flex items-center gap-6">
          <div className="text-right">
            <div className="text-2xl font-bold font-mono tabular-nums text-emerald-400">
              {stability.availabilityPct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-slate-400 font-mono">
              SLA ({stability.successCount}/{stability.totalRequests})
            </div>
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold font-mono tabular-nums text-blue-400">
              {stability.stabilityScore}
              <span className="text-xs text-slate-500">/100</span>
            </div>
            <div className="text-[11px] text-slate-400">稳定性得分</div>
          </div>
        </div>
      </div>

      {/* 4 Key Stability KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="mc-surface rounded-xl p-4">
          <div className="text-[11px] text-slate-400">串行 vs 并发 TTFT P50</div>
          <div className="text-sm font-bold font-mono tabular-nums mt-1">
            {fmtMs(stability.baselineTtftMs.p50)} → {fmtMs(stability.burstTtftMs.p50)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-1">
            退化倍数: {stability.ttftDegradationRatio !== null ? `${stability.ttftDegradationRatio}x` : '—'} · 抖动 CV{' '}
            {stability.ttftJitterCvPct !== null ? `${stability.ttftJitterCvPct}%` : '—'}
          </div>
        </div>

        <div className="mc-surface rounded-xl p-4">
          <div className="text-[11px] text-slate-400">串行 vs 并发 TPOT P50</div>
          <div className="text-sm font-bold font-mono tabular-nums mt-1">
            {fmtMs(stability.baselineTpotMs.p50)} → {fmtMs(stability.burstTpotMs.p50)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-1">
            退化倍数: {stability.tpotDegradationRatio !== null ? `${stability.tpotDegradationRatio}x` : '—'} · 聚合{' '}
            {stability.aggregateBurstTps ?? '—'} tok/s
          </div>
        </div>

        <div className="mc-surface rounded-xl p-4">
          <div className="text-[11px] text-slate-400">异常与限流计数</div>
          <div className="text-sm font-bold font-mono tabular-nums mt-1">
            429: {stability.rateLimitCount} · 5xx: {stability.serverErrorCount} · 超时: {stability.timeoutCount}
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-1">
            最长连败 {stability.maxConsecutiveFailures} · 断流/空响 {stability.incompleteStreamCount}/{stability.emptyResponseCount}
          </div>
        </div>

        <div className="mc-surface rounded-xl p-4">
          <div className="text-[11px] text-slate-400">流式卡顿与路由一致性</div>
          <div className="text-sm font-bold font-mono tabular-nums mt-1">
            最大卡顿 {fmtMs(stability.maxChunkStallMs)}
          </div>
          <div className="text-[11px] mt-1 flex items-center gap-1">
            {stability.routingDriftDetected ? (
              <span className="text-rose-400 flex items-center gap-1">
                <ShieldAlert className="w-3 h-3" /> 疑似动态切流 ({stability.observedModels.join(', ')})
              </span>
            ) : (
              <span className="text-slate-400 font-mono truncate">
                回传一致: {stability.observedModels.join(', ') || '—'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Multi-Wave Latency Chart */}
      <div className="mc-surface rounded-xl p-5">
        <div className="text-xs font-semibold text-slate-300 mb-3">
          多波次稳定性延迟时序分布 (S=串行基线, W=并发波 · 单位 ms)
        </div>
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
              <Tooltip
                contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }}
              />
              <Bar dataKey="ttft" name="TTFT (ms)" stackId="a" fill="#3b82f6" />
              <Bar dataKey="decode" name="Decode (ms)" stackId="a" fill="#06b6d4" />
              <Bar dataKey="failedMs" name="失败耗时 (ms)" stackId="a" fill="#ef4444" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Per-Probe Log Table */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800 text-xs font-semibold text-slate-300">
          稳定性探针逐次明细 ({stability.probes.length} 次请求)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 text-left">
                <th className="py-2.5 px-4">#</th>
                <th className="py-2.5 px-3">阶段 / 波次</th>
                <th className="py-2.5 px-3">状态</th>
                <th className="py-2.5 px-3 text-right">TTFT</th>
                <th className="py-2.5 px-3 text-right">TPOT</th>
                <th className="py-2.5 px-3 text-right">总耗时</th>
                <th className="py-2.5 px-3 text-right">最大卡顿</th>
                <th className="py-2.5 px-3">回传模型</th>
                <th className="py-2.5 px-4">备注 / 错误</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {stability.probes.map((p) => (
                <tr key={p.index} className="hover:bg-slate-800/30">
                  <td className="py-2 px-4 text-slate-400">#{p.index}</td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] ${
                        p.phase === 'burst'
                          ? 'bg-purple-500/15 text-purple-300'
                          : 'bg-blue-500/15 text-blue-300'
                      }`}
                    >
                      {p.phase === 'burst' ? `并发 W${p.wave}·#${p.slot}` : '串行基线'}
                    </span>
                  </td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] ${
                        p.ok
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-rose-500/15 text-rose-400'
                      }`}
                    >
                      {p.ok ? `OK ${p.httpStatus}` : `FAIL ${p.httpStatus || 'ERR'}`}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right">{fmtMs(p.ttftMs)}</td>
                  <td className="py-2 px-3 text-right">{fmtMs(p.tpotMs)}</td>
                  <td className="py-2 px-3 text-right">{fmtMs(p.totalMs)}</td>
                  <td className="py-2 px-3 text-right">{fmtMs(p.maxChunkStallMs)}</td>
                  <td className="py-2 px-3 text-slate-300">{p.reportedModel ?? '—'}</td>
                  <td className={`py-2 px-4 font-sans ${p.error ? 'text-rose-400' : 'text-slate-400'}`}>
                    {p.error ?? (p.proxyBufferingDetected ? '检测到代理缓冲' : '完整流式')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
