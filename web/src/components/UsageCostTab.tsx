import { AlertTriangle, CheckCircle2, Coins, Scale } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { UsageAccountingSummary } from '../types';
import { fmtNum } from './StatusBadges';

export function UsageCostTab({ usage }: { usage: UsageAccountingSummary }) {
  const moduleRows = Object.entries(usage.byModule).map(([module, b]) => ({
    module,
    ...b,
  }));
  const ba = usage.billingAudit;

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">总 Token 消耗</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1">{fmtNum(usage.totalTokens)}</div>
          <div className="text-[11px] text-slate-400 font-mono mt-1">
            请求 {usage.totalRequests} 次 (成功 {usage.successfulRequests})
          </div>
        </div>
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">输入 Token 细分</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1">{fmtNum(usage.inputTokens)}</div>
          <div className="text-[11px] text-slate-400 font-mono mt-1">
            缓存读 {fmtNum(usage.cacheReadTokens)} · 缓存写 {fmtNum(usage.cacheWriteTokens)}
          </div>
        </div>
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">输出 / 思考 Token</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1">{fmtNum(usage.outputTokens)}</div>
          <div className="text-[11px] text-slate-400 font-mono mt-1">
            可见 {fmtNum(usage.visibleOutputTokens)} · 思考 {fmtNum(usage.reasoningTokens)}
          </div>
        </div>
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">估算费用 & 计量核对</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-emerald-400">
            {usage.estimatedCost.priced ? `$${usage.estimatedCost.totalCostUsd.toFixed(5)}` : '未定价'}
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-1">
            Usage 上报率 {usage.usageReportingCoveragePct}% · In {usage.avgInputTokenRatio ?? '—'}x / Out {usage.avgOutputTokenRatio ?? '—'}x
          </div>
        </div>
      </div>

      {/* Local Self-Count vs Provider-Reported Token Reconciliation */}
      {ba && (
        <div className="mc-surface rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-blue-400" />
              <h3 className="text-sm font-semibold">本地自计 vs 模型上报 Token 双向对账 (防虚标计费)</h3>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                ba.verdict === 'consistent'
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : ba.verdict === 'suspected_inflation'
                    ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                    : ba.verdict === 'underreported_or_anomalous'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : 'bg-slate-700/40 text-slate-400 border-slate-700'
              }`}
            >
              {ba.verdict === 'consistent'
                ? '计量一致 · 未发现虚标'
                : ba.verdict === 'suspected_inflation'
                  ? '⚠️ 疑似 Token 虚标 / 多计费'
                  : ba.verdict === 'underreported_or_anomalous'
                    ? '计量存在偏差 / 上报缺失'
                    : '纯文本样本不足'}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400 font-sans">纯文本 Input 上报/自计比</div>
              <div className="text-lg font-bold mt-1">{ba.pureTextInputRatio ?? '—'}x</div>
              <div className="text-[11px] text-slate-400">
                偏差 {ba.pureTextInputDiffPct !== null ? `${ba.pureTextInputDiffPct >= 0 ? '+' : ''}${ba.pureTextInputDiffPct}%` : '—'}
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400 font-sans">纯文本 Output 上报/自计比</div>
              <div className="text-lg font-bold mt-1">{ba.pureTextOutputRatio ?? '—'}x</div>
              <div className="text-[11px] text-slate-400">
                偏差 {ba.pureTextOutputDiffPct !== null ? `${ba.pureTextOutputDiffPct >= 0 ? '+' : ''}${ba.pureTextOutputDiffPct}%` : '—'}
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400 font-sans">纯文本对账样本</div>
              <div className="text-lg font-bold mt-1">{ba.pureTextSampleCount} 次</div>
              <div className="text-[11px] text-slate-400">已排除图片/思考块干扰</div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400 font-sans">total == in + out 校验</div>
              <div className="text-lg font-bold mt-1">
                {ba.arithmeticMismatchCount === 0 ? '全部一致' : `${ba.arithmeticMismatchCount} 次异常`}
              </div>
              <div className="text-[11px] text-slate-400">总上报覆盖率 {usage.usageReportingCoveragePct}%</div>
            </div>
          </div>

          {ba.warnings.length > 0 ? (
            <div className="space-y-1">
              {ba.warnings.map((w, i) => (
                <div key={i} className="text-xs text-amber-300 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              纯文本输入与输出 Token 上报值均在本地独立 BPE 估算合理误差区间内，加和算术全部一致。
            </div>
          )}

          {ba.samples.length > 0 && (
            <div className="overflow-x-auto border border-slate-800/80 rounded-lg">
              <table className="w-full text-left text-[11px] font-mono tabular-nums">
                <thead className="mc-subtle text-slate-400">
                  <tr>
                    <th className="py-2 px-3">采样请求</th>
                    <th className="py-2 px-2">口径</th>
                    <th className="py-2 px-2 text-right">本地估 In</th>
                    <th className="py-2 px-2 text-right">上报 In</th>
                    <th className="py-2 px-2 text-right">In 比值</th>
                    <th className="py-2 px-2 text-right">本地估 Out</th>
                    <th className="py-2 px-2 text-right">上报可见 Out</th>
                    <th className="py-2 px-3 text-right">Out 比值</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {ba.samples.map((s, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 px-3 text-slate-200">{s.label}</td>
                      <td className="py-1.5 px-2">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] ${s.pureText ? 'bg-blue-500/15 text-blue-300' : 'bg-slate-800 text-slate-400'}`}>
                          {s.pureText ? '纯文本' : '含多模态/思考'}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-400">{fmtNum(s.estimatedInputTokens)}</td>
                      <td className="py-1.5 px-2 text-right">{fmtNum(s.reportedInputTokens)}</td>
                      <td className={`py-1.5 px-2 text-right ${s.inputRatio && s.inputRatio > 1.38 ? 'text-rose-400 font-semibold' : 'text-slate-300'}`}>
                        {s.inputRatio !== null ? `${s.inputRatio}x` : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-400">{fmtNum(s.estimatedOutputTokens)}</td>
                      <td className="py-1.5 px-2 text-right">{fmtNum(s.reportedOutputTokens)}</td>
                      <td className={`py-1.5 px-3 text-right ${s.outputRatio && s.outputRatio > 1.4 ? 'text-rose-400 font-semibold' : 'text-slate-300'}`}>
                        {s.outputRatio !== null ? `${s.outputRatio}x` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Stacked Bar Chart by Module */}
      {moduleRows.length > 0 && (
        <div className="mc-surface rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Coins className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold">各检测模块 Token 用量分布</h3>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={moduleRows} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="module" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="inputTokens" stackId="tok" fill="#3b82f6" name="Input Tokens" />
                <Bar dataKey="outputTokens" stackId="tok" fill="#10b981" name="Output Tokens" />
                <Bar dataKey="reasoningTokens" stackId="tok" fill="#a855f7" name="Reasoning Tokens" />
                <Bar dataKey="cacheReadTokens" stackId="tok" fill="#f59e0b" name="Cache Read" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Module Breakdown Table */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800/70 text-sm font-semibold">模块级用量与成本明细表</div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="mc-subtle text-[11px] text-slate-400">
              <tr>
                <th className="py-2.5 px-3">模块</th>
                <th className="py-2.5 px-3 text-right">请求数</th>
                <th className="py-2.5 px-3 text-right">Input</th>
                <th className="py-2.5 px-3 text-right">Output</th>
                <th className="py-2.5 px-3 text-right">Reasoning</th>
                <th className="py-2.5 px-3 text-right">Cache Read</th>
                <th className="py-2.5 px-3 text-right">Cache Write</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">Est. USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {moduleRows.map((row) => (
                <tr key={row.module}>
                  <td className="py-2.5 px-3 font-semibold">{row.module}</td>
                  <td className="py-2.5 px-3 text-right">{row.requests}</td>
                  <td className="py-2.5 px-3 text-right">{fmtNum(row.inputTokens)}</td>
                  <td className="py-2.5 px-3 text-right">{fmtNum(row.outputTokens)}</td>
                  <td className="py-2.5 px-3 text-right text-purple-300">{fmtNum(row.reasoningTokens)}</td>
                  <td className="py-2.5 px-3 text-right text-amber-300">{fmtNum(row.cacheReadTokens)}</td>
                  <td className="py-2.5 px-3 text-right text-slate-400">{fmtNum(row.cacheWriteTokens)}</td>
                  <td className="py-2.5 px-3 text-right font-semibold">{fmtNum(row.totalTokens)}</td>
                  <td className="py-2.5 px-3 text-right text-emerald-400">${row.costUsd.toFixed(5)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
