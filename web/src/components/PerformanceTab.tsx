import { AlertTriangle, Gauge } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DistributionStats, PerformanceReport } from '../types';
import { ProbeStatusBadge, fmtMs } from './StatusBadges';

function DistRow({ label, unit, dist }: { label: string; unit?: string; dist: DistributionStats }) {
  const fmt = (v: number | null) =>
    v === null ? '—' : unit ? `${v.toFixed(1)} ${unit}` : fmtMs(v);
  return (
    <tr className="border-b border-slate-800/70">
      <td className="py-2.5 px-3 font-medium text-xs">{label}</td>
      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">{fmt(dist.mean)}</td>
      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums font-semibold text-blue-300">{fmt(dist.p50)}</td>
      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">{fmt(dist.p95)}</td>
      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-400">{fmt(dist.min)}</td>
      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-400">{fmt(dist.max)}</td>
      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-500">{fmt(dist.stddev)}</td>
    </tr>
  );
}

export function PerformanceTab({ perf }: { perf?: PerformanceReport }) {
  if (!perf) {
    return (
      <div className="mc-surface rounded-xl p-8 text-center text-sm text-slate-400">
        本次运行未启用流式延迟与吞吐性能测试。
      </div>
    );
  }

  const latencyChart = perf.samples.map((s) => ({
    name: `#${s.index} (${s.promptProfile.split('_')[0]})`,
    TTFT: s.ttftMs ?? 0,
    Decode: s.decodeWindowMs ?? Math.max(0, s.totalMs - (s.ttftMs ?? 0)),
    TPS: s.tokensPerSecond ?? 0,
    TPOT: s.tpotMs ?? 0,
  }));

  return (
    <div className="space-y-5">
      {perf.bufferedStreamCount > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong>疑似代理缓冲 / 假流式告警：</strong> 在 {perf.sampleCount} 轮流式采样中，有 {perf.bufferedStreamCount} 轮在极短解码窗口或极少 SSE 分片内一次性输出全部文本，导致 TPOT/TPS 可能反映的是代理缓冲转发速率而非真实解码速率。
          </div>
        </div>
      )}

      {/* Statistical Summary Table */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-blue-400" />
            <h3 className="text-sm font-semibold">流式首 Token / 单 Token 耗时分布统计</h3>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono">
            <span className="text-slate-400">协议: {perf.protocolUsed}</span>
            <span className="text-slate-400">
              成功率: {perf.successRatePct}% ({perf.successCount}/{perf.sampleCount})
            </span>
            <ProbeStatusBadge status={perf.status} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="mc-subtle text-[11px] text-slate-400 uppercase">
              <tr>
                <th className="py-2.5 px-3">指标</th>
                <th className="py-2.5 px-3 text-right">Mean</th>
                <th className="py-2.5 px-3 text-right">P50 (中位)</th>
                <th className="py-2.5 px-3 text-right">P95</th>
                <th className="py-2.5 px-3 text-right">Min</th>
                <th className="py-2.5 px-3 text-right">Max</th>
                <th className="py-2.5 px-3 text-right">StdDev</th>
              </tr>
            </thead>
            <tbody>
              <DistRow label="TTFB (首字节 HTTP 响应头)" dist={perf.ttfbMs} />
              <DistRow label="TTFT (首可见输出 Token 耗时)" dist={perf.ttftMs} />
              {perf.firstReasoningMs.count > 0 && (
                <DistRow label="First Reasoning (首思考 Token 耗时)" dist={perf.firstReasoningMs} />
              )}
              <DistRow label="TPOT (平均每个输出 Token 耗时)" unit="ms/tok" dist={perf.tpotMs} />
              <DistRow label="Output Throughput (解码吞吐速率)" unit="tok/s" dist={perf.tokensPerSecond} />
              <DistRow label="ITL P95 (分片间隔长尾抖动)" dist={perf.itlP95Ms} />
              <DistRow label="Total Latency (端到端总耗时)" dist={perf.totalLatencyMs} />
            </tbody>
          </table>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="mc-surface rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">各样本 TTFT vs 解码耗时分解 (ms)</h3>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={latencyChart} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="TTFT" stackId="a" fill="#3b82f6" name="首 Token (TTFT)" />
                <Bar dataKey="Decode" stackId="a" fill="#10b981" name="解码阶段 (Decode)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="mc-surface rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">各样本输出吞吐 (Tokens / sec)</h3>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={latencyChart} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', fontSize: 12 }} />
                <Bar dataKey="TPS" fill="#0ea5e9" name="tok/s" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Per-Sample Telemetry Table */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800/70 text-sm font-semibold">
          逐轮流式遥测明细 ({perf.samples.length} 次)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="mc-subtle text-[11px] text-slate-400">
              <tr>
                <th className="py-2 px-3">#</th>
                <th className="py-2 px-3">负载类型</th>
                <th className="py-2 px-3">HTTP</th>
                <th className="py-2 px-3 text-right">TTFT</th>
                <th className="py-2 px-3 text-right">TPOT</th>
                <th className="py-2 px-3 text-right">TPS</th>
                <th className="py-2 px-3 text-right">ITL p95</th>
                <th className="py-2 px-3 text-right">Total</th>
                <th className="py-2 px-3 text-right">Chunks</th>
                <th className="py-2 px-3">计量口径 / 状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {perf.samples.map((s) => (
                <tr key={s.index}>
                  <td className="py-2 px-3">{s.index}</td>
                  <td className="py-2 px-3">{s.promptProfile}</td>
                  <td className={`py-2 px-3 ${s.success ? 'text-emerald-400' : 'text-rose-400'}`}>{s.httpStatus}</td>
                  <td className="py-2 px-3 text-right">{fmtMs(s.ttftMs)}</td>
                  <td className="py-2 px-3 text-right">{s.tpotMs !== undefined ? `${s.tpotMs} ms` : '—'}</td>
                  <td className="py-2 px-3 text-right text-sky-300">{s.tokensPerSecond !== undefined ? `${s.tokensPerSecond}` : '—'}</td>
                  <td className="py-2 px-3 text-right text-slate-400">{fmtMs(s.itlP95Ms)}</td>
                  <td className="py-2 px-3 text-right">{fmtMs(s.totalMs)}</td>
                  <td className="py-2 px-3 text-right text-slate-400">{s.contentChunkCount}</td>
                  <td className="py-2 px-3 text-[11px]">
                    {s.error ? (
                      <span className="text-rose-400">{s.error}</span>
                    ) : s.proxyBufferingDetected ? (
                      <span className="text-amber-400">buffered</span>
                    ) : (
                      <span className="text-slate-400">{s.tpotBasis ?? 'ok'}</span>
                    )}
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
