import { AlertTriangle, CheckCircle2, Layers, ShieldAlert } from 'lucide-react';
import type { BoundaryReport } from '../types';
import { ProbeStatusBadge, fmtMs, fmtNum } from './StatusBadges';

export function BoundaryTab({ boundary }: { boundary?: BoundaryReport }) {
  if (!boundary) {
    return (
      <div className="mc-surface rounded-xl p-8 text-center text-sm text-slate-400">
        本次检测未运行边界与超长上下文防截断测试模块。
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Banner */}
      <div className="mc-surface rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Layers className="w-4 h-4 text-cyan-400" />
            <span className="text-sm font-semibold">极限边界与超长上下文防截断评估</span>
            <ProbeStatusBadge status={boundary.status} />
            <span className="text-xs font-mono text-slate-400">协议 {boundary.protocolUsed}</span>
          </div>
          {boundary.warnings.length > 0 ? (
            <div className="space-y-1">
              {boundary.warnings.map((w, i) => (
                <div key={i} className="text-xs text-amber-300 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              超长上下文三段针召回、主动超时恢复、输出截断信号与 Unicode 转义边界全部通过。
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-2xl font-bold font-mono tabular-nums text-cyan-400">
            {boundary.score}
            <span className="text-xs text-slate-500">/100</span>
          </div>
          <div className="text-[11px] text-slate-400">边界健壮度得分</div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">实测已验证上下文窗口</div>
          <div className="text-lg font-bold font-mono mt-1">
            {boundary.maxVerifiedContextTokens ? `${fmtNum(boundary.maxVerifiedContextTokens)} tok` : '—'}
          </div>
          <div className="text-[11px] mt-1">
            {boundary.silentContextTruncationDetected ? (
              <span className="text-rose-400 flex items-center gap-1">
                <ShieldAlert className="w-3 h-3" /> 疑似暗中截断上下文!
              </span>
            ) : (
              <span className="text-emerald-400">未发现静默截断</span>
            )}
          </div>
        </div>
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">主动超时断连与即时恢复</div>
          <div className={`text-lg font-bold font-mono mt-1 ${boundary.timeoutRecoveryOk ? 'text-emerald-400' : 'text-rose-400'}`}>
            {boundary.timeoutRecoveryOk ? 'PASS' : 'FAIL'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">120ms 主动 Abort 后无连接污染</div>
        </div>
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">max_tokens 截断信号</div>
          <div className={`text-lg font-bold font-mono mt-1 ${boundary.outputTruncationSignalOk ? 'text-emerald-400' : 'text-amber-400'}`}>
            {boundary.outputTruncationSignalOk ? 'PASS' : 'WARN'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">正确返回 length / max_tokens</div>
        </div>
        <div className="mc-surface rounded-xl p-4">
          <div className="text-slate-400">Unicode / Emoji / 转义边界</div>
          <div className={`text-lg font-bold font-mono mt-1 ${boundary.unicodeIntegrityOk ? 'text-emerald-400' : 'text-rose-400'}`}>
            {boundary.unicodeIntegrityOk ? 'PASS' : 'FAIL'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">反斜杠 / ZWJ / 代码块无损</div>
        </div>
      </div>

      {/* Stepped Long-Context Table */}
      {boundary.contextTiers.length > 0 && (
        <div className="mc-surface rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-800 text-xs font-semibold text-slate-300">
            超长上下文阶梯大海捞针与防截断明细 (头 5% / 中 50% / 尾 95%)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 text-left">
                  <th className="py-2.5 px-4">目标档位</th>
                  <th className="py-2.5 px-3 text-right">估算发送 In</th>
                  <th className="py-2.5 px-3 text-right">模型上报 In</th>
                  <th className="py-2.5 px-3 text-right">上报比值</th>
                  <th className="py-2.5 px-3 text-center">头 (5%)</th>
                  <th className="py-2.5 px-3 text-center">中 (50%)</th>
                  <th className="py-2.5 px-3 text-center">尾 (95%)</th>
                  <th className="py-2.5 px-3 text-right">TTFT</th>
                  <th className="py-2.5 px-4 text-right">总耗时</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {boundary.contextTiers.map((t) => (
                  <tr key={t.targetTokens}>
                    <td className="py-2 px-4 font-semibold">{Math.round(t.targetTokens / 1000)}k tok</td>
                    <td className="py-2 px-3 text-right text-slate-400">{fmtNum(t.estimatedInputTokens)}</td>
                    <td className="py-2 px-3 text-right">{t.reportedInputTokens !== undefined ? fmtNum(t.reportedInputTokens) : '—'}</td>
                    <td className={`py-2 px-3 text-right ${t.silentTruncationSuspected ? 'text-rose-400 font-bold' : 'text-slate-300'}`}>
                      {t.inputRatio !== undefined ? `${t.inputRatio}x` : '—'}
                    </td>
                    <td className="py-2 px-3 text-center">{t.headNeedleFound ? '✅' : '❌'}</td>
                    <td className="py-2 px-3 text-center">{t.middleNeedleFound ? '✅' : '❌'}</td>
                    <td className="py-2 px-3 text-center">{t.tailNeedleFound ? '✅' : '❌'}</td>
                    <td className="py-2 px-3 text-right">{fmtMs(t.ttftMs)}</td>
                    <td className="py-2 px-4 text-right">{fmtMs(t.latencyMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* All Boundary Probes */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800 text-xs font-semibold text-slate-300">
          边界探针详情 ({boundary.probes.length} 项)
        </div>
        <div className="divide-y divide-slate-800/70">
          {boundary.probes.map((p) => (
            <div key={p.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <ProbeStatusBadge status={p.status} />
                  <span className="font-semibold">{p.name}</span>
                  <span className="font-mono text-slate-500 text-[11px]">{p.id}</span>
                </div>
                <div className="text-slate-400 font-mono text-[11px]">{p.diagnostic}</div>
              </div>
              <div className="font-mono text-slate-400">{p.latencyMs} ms</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
