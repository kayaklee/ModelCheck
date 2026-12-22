import { AlertTriangle, CheckCircle2, Fingerprint, ShieldCheck, ShieldAlert, Cpu, Brain } from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AuthenticityReport } from '../types';
import { ProbeStatusBadge, VERDICT_META, VerdictBadge, fmtMs, fmtPct } from './StatusBadges';

export function AuthenticityTab({ auth, claimedModel }: { auth?: AuthenticityReport; claimedModel: string }) {
  if (!auth || auth.overallVerdict === 'not_run') {
    return (
      <div className="mc-surface rounded-xl p-8 text-center text-sm text-slate-400">
        本次运行未启用模型真实性与防降智检测模块。
      </div>
    );
  }

  const vMeta = VERDICT_META[auth.overallVerdict];
  const dubiasChartData = (auth.dubias?.topCandidates ?? []).slice(0, 7).map((c) => ({
    model: c.model,
    probPct: c.probability !== null ? Math.round(c.probability * 1000) / 10 : Math.max(0, Math.round((c.score + 3) * 15)),
    isExpected: c.model === auth.dubias?.expectedCategory,
    rawProb: c.probability,
    score: c.score,
  }));

  return (
    <div className="space-y-5">
      {/* Composite Verdict Banner */}
      <div className={`rounded-xl border p-5 space-y-3 ${vMeta.borderCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {auth.overallVerdict === 'verified_authentic' || auth.overallVerdict === 'likely_authentic' ? (
              <ShieldCheck className="w-6 h-6 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-6 h-6 text-amber-400" />
            )}
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-base font-semibold">4 维交叉真实性判定</span>
                <VerdictBadge verdict={auth.overallVerdict} />
              </div>
              <p className="text-xs text-slate-300 mt-1">{auth.summary}</p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold font-mono tabular-nums">{auth.confidenceScore}/100</div>
            <div className="text-[11px] text-slate-400">综合可信指数</div>
          </div>
        </div>

        {(auth.reasons.length > 0 || auth.warnings.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800/60 text-xs">
            <div className="space-y-1.5">
              {auth.reasons.map((r, i) => (
                <div key={i} className="flex items-start gap-2 text-emerald-300/90">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                  <span>{r}</span>
                </div>
              ))}
            </div>
            <div className="space-y-1.5">
              {auth.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2 text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Layer 1: Dubias 84-Model + ModelTrace v6 Open-Set */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 mc-surface rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Fingerprint className="w-4 h-4 text-blue-400" />
              <h3 className="text-sm font-semibold">Layer 1 · Dubias 84 模型数字行为指纹</h3>
            </div>
            {auth.dubias && (
              <span className="text-xs font-mono text-slate-400">
                期望类: {auth.dubias.expectedCategory ?? '未收录'} · {auth.dubias.expectedMatch.toUpperCase()}
              </span>
            )}
          </div>

          {auth.dubias ? (
            <>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="mc-subtle rounded-lg p-3">
                  <div className="text-slate-400">Top-1 最接近候选</div>
                  <div className="font-mono font-semibold text-sm mt-1 truncate">{auth.dubias.predictionName || '—'}</div>
                </div>
                <div className="mc-subtle rounded-lg p-3">
                  <div className="text-slate-400">闭集校准概率</div>
                  <div className="font-mono font-semibold text-sm mt-1">{fmtPct(auth.dubias.probability)}</div>
                </div>
                <div className="mc-subtle rounded-lg p-3">
                  <div className="text-slate-400">序列行为门控</div>
                  <div className="font-mono font-semibold text-sm mt-1">
                    {auth.dubias.sequenceShape
                      ? auth.dubias.sequenceShape.modelLike
                        ? '真实 LLM 分布'
                        : '疑似程序伪随机'
                      : '—'}
                  </div>
                </div>
              </div>

              {dubiasChartData.length > 0 && (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dubiasChartData} layout="vertical" margin={{ top: 4, right: 24, left: 10, bottom: 4 }}>
                      <XAxis type="number" domain={[0, 100]} tick={{ fill: '#94a3b8', fontSize: 11 }} unit="%" />
                      <YAxis type="category" dataKey="model" width={155} tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                      <Tooltip
                        contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', fontSize: 12 }}
                        formatter={(val: number) => [`${val}%`, '校准概率']}
                      />
                      <Bar dataKey="probPct" radius={[0, 4, 4, 0]}>
                        {dubiasChartData.map((entry, idx) => (
                          <Cell key={idx} fill={entry.isExpected ? '#22c55e' : idx === 0 ? '#3b82f6' : '#475569'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}

              {/* 3 Fingerprint Challenge Samples */}
              <div className="space-y-1.5">
                <div className="text-xs text-slate-400">长整数采样明细 ({auth.fingerprintSamples.length} 轮)</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono">
                  {auth.fingerprintSamples.map((s) => (
                    <div key={s.index} className="mc-subtle rounded-lg p-2.5 space-y-1">
                      <div className="flex justify-between">
                        <span>样本 #{s.index}</span>
                        <span className={s.accepted ? 'text-emerald-400' : 'text-rose-400'}>
                          {s.parsedCount}/{s.expectedCount} 个数
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        TTFT {fmtMs(s.ttftMs)} · {s.tokensPerSecond ? `${s.tokensPerSecond} tok/s` : `${s.latencyMs}ms`}
                      </div>
                      {s.error && <div className="text-[11px] text-rose-400 truncate">{s.error}</div>}
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500">未运行数字行为指纹。</div>
          )}
        </div>

        {/* Right Column: ModelTrace v6 Open-Set + Tokenizer Probe + Forensics */}
        <div className="lg:col-span-5 space-y-5">
          {/* ModelTrace v6 Open-Set */}
          <div className="mc-surface rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold">Layer 1B · ModelTrace v6 开集拒绝检验</h3>
            {auth.modelTraceOpenSet ? (
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="mc-subtle rounded-lg p-2.5">
                    <div className="text-slate-400">开集归因结果</div>
                    <div className="font-mono font-semibold mt-0.5">
                      {auth.modelTraceOpenSet.acceptedModel ?? '拒绝强归因 (Open-Set)'}
                    </div>
                  </div>
                  <div className="mc-subtle rounded-lg p-2.5">
                    <div className="text-slate-400">未知/库外概率</div>
                    <div className="font-mono font-semibold mt-0.5">
                      {fmtPct(auth.modelTraceOpenSet.unknownProbability)}
                    </div>
                  </div>
                </div>
                <div className="text-slate-400 font-mono text-[11px]">
                  Top-1: {auth.modelTraceOpenSet.prediction} ({fmtPct(auth.modelTraceOpenSet.probability)})
                  {auth.modelTraceOpenSet.rivalDominanceRatio !== null &&
                    ` · 对手优势比 ${auth.modelTraceOpenSet.rivalDominanceRatio}x`}
                </div>
                {auth.modelTraceOpenSet.rejectReasonZh && (
                  <div className="text-[11px] text-amber-300/90">{auth.modelTraceOpenSet.rejectReasonZh}</div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500">未运行或模型不在 ModelTrace 22 模型参考库。</div>
            )}
          </div>

          {/* Layer 2: Adaptive Bayesian Tokenizer Probe */}
          <div className="mc-surface rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold">Layer 2 · 分词器贝叶斯探针 (62 类)</h3>
              </div>
              {auth.tokenizer && <ProbeStatusBadge status={auth.tokenizer.status} />}
            </div>
            {auth.tokenizer ? (
              <div className="space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="mc-subtle rounded-lg p-2.5">
                    <div className="text-slate-400">识别分词器</div>
                    <div className="font-mono font-semibold mt-0.5 truncate">
                      {auth.tokenizer.verdictKind === 'unknown'
                        ? '非开源专有分词器'
                        : auth.tokenizer.topClassSeries ?? '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      置信度 {fmtPct(auth.tokenizer.confidence)} · 探测 {auth.tokenizer.probesSent} 次
                    </div>
                  </div>
                  <div className="mc-subtle rounded-lg p-2.5">
                    <div className="text-slate-400">隐式提示词开销 & 漂移</div>
                    <div className="font-mono font-semibold mt-0.5">
                      ~{auth.tokenizer.estimatedHiddenOverheadTokens ?? 0} tok
                    </div>
                    <div className="text-[11px] text-slate-400">
                      基线: {auth.tokenizer.baselineTokens.join(' / ') || '—'}{' '}
                      {auth.tokenizer.baselineDrift ? '(存在漂移!)' : '(稳定)'}
                    </div>
                  </div>
                </div>
                {auth.tokenizer.claimCheck && (
                  <div className="text-[11px] font-mono text-slate-300">
                    声明校验 ({claimedModel}):{' '}
                    <span
                      className={
                        auth.tokenizer.claimCheck.status === 'consistent'
                          ? 'text-emerald-400'
                          : auth.tokenizer.claimCheck.status === 'inconsistent'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                      }
                    >
                      {auth.tokenizer.claimCheck.status.toUpperCase()} ({fmtPct(auth.tokenizer.claimCheck.probability)})
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500">未运行分词器探针。</div>
            )}
          </div>

          {/* Layer 3: Protocol & Cryptographic Forensics */}
          <div className="mc-surface rounded-xl p-5 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold">Layer 3 · 协议与签名取证</h3>
            <div className="space-y-1.5 font-mono">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">响应回传模型名</span>
                <span className={auth.forensics.modelEchoMatchesRequested ? 'text-emerald-400' : 'text-amber-400'}>
                  {auth.forensics.reportedModelsObserved.join(', ') || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Thinking 签名篡改取证</span>
                <span>
                  {auth.forensics.signatureIntegrityStatus ? (
                    <ProbeStatusBadge status={auth.forensics.signatureIntegrityStatus} />
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Thinking 回放计量</span>
                <span className="text-slate-300 truncate max-w-[220px]">
                  {auth.forensics.thinkingDropDetail ?? '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">代理缓冲/假流式告警</span>
                <span className={auth.forensics.proxyBufferingIncidents > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                  {auth.forensics.proxyBufferingIncidents} 次
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Layer 3B: Remote Extra Prompt Injection Forensics */}
      {auth.promptInjection && (
        <div className="mc-surface rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert
                className={`w-4 h-4 ${
                  auth.promptInjection.verdict === 'confirmed'
                    ? 'text-rose-400'
                    : auth.promptInjection.verdict === 'suspected'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                }`}
              />
              <h3 className="text-sm font-semibold">Layer 3B · 远端额外提示词注入取证 (Prompt Injection Forensics)</h3>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono">
              <ProbeStatusBadge status={auth.promptInjection.status} />
              <span className="text-slate-400">
                {auth.promptInjection.verdict.toUpperCase()} ({auth.promptInjection.confidencePct}%)
              </span>
            </div>
          </div>

          <p className="text-xs text-slate-300">{auth.promptInjection.summary}</p>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">裸请求输入 Token</div>
              <div className="font-semibold text-sm mt-0.5">
                {auth.promptInjection.bareInputTokens.join(' / ') || '—'} tok
              </div>
              <div className="text-[11px] text-slate-400">
                估算注入 ~{auth.promptInjection.estimatedInjectedTokens ?? 0} tok
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">极短请求缓存侧信道</div>
              <div
                className={`font-semibold text-sm mt-0.5 ${
                  auth.promptInjection.unexpectedCacheReadTokens >= 256 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {auth.promptInjection.unexpectedCacheReadTokens} tok
              </div>
              <div className="text-[11px] text-slate-400">
                {auth.promptInjection.dynamicBaselineDrift ? '存在动态漂移!' : '基线稳定'}
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">System Prompt 差值</div>
              <div className="font-semibold text-sm mt-0.5">
                {auth.promptInjection.userSystemPromptBehavior}
              </div>
              <div className="text-[11px] text-slate-400">
                Δ {auth.promptInjection.systemPromptDeltaTokens ?? '—'} tok
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">幽灵工具 / 人设泄露</div>
              <div
                className={`font-semibold text-sm mt-0.5 ${
                  auth.promptInjection.phantomToolsDetected.length > 0 ||
                  auth.promptInjection.personaBleedSignals.length > 0
                    ? 'text-rose-400'
                    : 'text-emerald-400'
                }`}
              >
                {auth.promptInjection.phantomToolsDetected.length} 工具 ·{' '}
                {auth.promptInjection.personaBleedSignals.length} 人设
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {[...auth.promptInjection.phantomToolsDetected, ...auth.promptInjection.personaBleedSignals].join(', ') || '无'}
              </div>
            </div>
          </div>

          {auth.promptInjection.checks.length > 0 && (
            <div className="space-y-1.5 text-xs">
              {auth.promptInjection.checks.map((ck) => (
                <div key={ck.id} className="mc-subtle rounded-lg px-3 py-2 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-200">{ck.name}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{ck.detail}</div>
                  </div>
                  <ProbeStatusBadge status={ck.status} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Layer 4: Multi-Session Anti-Degradation Deterministic Intelligence Battery */}
      {auth.antiDegradation && (
        <div className="mc-surface rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Brain className="w-4 h-4 text-purple-400" />
              <h3 className="text-sm font-semibold">
                Layer 4 · 权威能力分级与防降智评估
                {auth.antiDegradation.suiteName ? (
                  <span className="ml-2 text-xs font-normal text-slate-400">({auth.antiDegradation.suiteName})</span>
                ) : null}
              </h3>
              {auth.antiDegradation.capabilityTier && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    auth.antiDegradation.capabilityTier === 'frontier'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : auth.antiDegradation.capabilityTier === 'strong'
                        ? 'bg-blue-500/20 text-blue-300'
                        : auth.antiDegradation.capabilityTier === 'lightweight'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  {auth.antiDegradation.capabilityTier === 'frontier'
                    ? '旗舰 Frontier'
                    : auth.antiDegradation.capabilityTier === 'strong'
                      ? '强力中杯 Strong'
                      : auth.antiDegradation.capabilityTier === 'lightweight'
                        ? '轻量 Lightweight'
                        : '疑似降智 / 弱模型'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs font-mono">
              <span>
                加权总分: <strong className="text-base">{auth.antiDegradation.overallScore}/100</strong>
              </span>
              <span className="text-slate-400">
                ({auth.antiDegradation.passedCount}/{auth.antiDegradation.totalCount} 通过 · {auth.antiDegradation.sessionCount ?? 1} 轮 Session)
              </span>
              <ProbeStatusBadge status={auth.antiDegradation.status} />
            </div>
          </div>

          {auth.antiDegradation.benchmarkComparison && (() => {
            const cmp = auth.antiDegradation.benchmarkComparison!;
            const degScore = auth.antiDegradation.overallScore;
            const closestNames = new Set(cmp.closestAnchors.map((a) => a.model));
            const clampedPct = Math.max(4, Math.min(96, degScore));
            const ranked = [
              ...cmp.anchors.map((a) => ({ kind: 'ref' as const, model: a.model, score: a.score, isClosest: closestNames.has(a.model) })),
              { kind: 'current' as const, model: '当前模型', score: degScore, isClosest: false },
            ].sort((a, b) => b.score - a.score || (a.kind === 'current' ? -1 : 1));
            return (
              <div className="mc-subtle rounded-lg p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-baseline gap-2.5">
                    <span
                      className={`font-mono text-3xl font-extrabold leading-none ${
                        degScore >= 70
                          ? 'text-emerald-400'
                          : degScore >= 55
                            ? 'text-blue-400'
                            : degScore >= 38
                              ? 'text-amber-400'
                              : 'text-rose-400'
                      }`}
                    >
                      {degScore}
                    </span>
                    <span className="font-mono text-xs text-slate-400">/ 100</span>
                    <span className="text-xs text-slate-200 font-medium">{cmp.positionSummary}</span>
                  </div>
                </div>

                {/* 0..100 Empirical Calibration Scale */}
                <div className="relative pt-6 pb-1">
                  <div
                    className="absolute top-0 -translate-x-1/2 flex flex-col items-center z-10"
                    style={{ left: `${clampedPct}%` }}
                  >
                    <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white font-mono text-[10px] font-bold whitespace-nowrap">
                      当前 {degScore}
                    </span>
                    <span className="w-0.5 h-3 bg-blue-500" />
                  </div>
                  <div className="relative h-2.5 rounded-full overflow-hidden flex bg-slate-800">
                    <div className="w-[38%] bg-rose-500/35" />
                    <div className="w-[17%] bg-amber-500/40" />
                    <div className="w-[15%] bg-blue-500/45" />
                    <div className="w-[30%] bg-emerald-500/45" />
                  </div>
                  {cmp.anchors.map((a) => (
                    <span
                      key={a.model}
                      title={`${a.model}: ${a.score}`}
                      style={{ left: `${Math.max(2, Math.min(98, a.score))}%` }}
                      className={`absolute top-[25px] -translate-x-1/2 rounded-full border-2 ${
                        closestNames.has(a.model)
                          ? 'w-2.5 h-2.5 bg-blue-400 border-blue-200 z-10'
                          : 'w-2 h-2 bg-slate-900 border-slate-400'
                      }`}
                    />
                  ))}
                  <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1.5">
                    <span>0–38 弱模/降智</span>
                    <span>38–55 轻量</span>
                    <span>55–70 强力中杯</span>
                    <span>70–100 旗舰</span>
                  </div>
                </div>

                {/* Ranked Reference Model Chips */}
                <div className="space-y-1">
                  <div className="text-[11px] text-slate-400 font-medium">
                    经验参考模型分数坐标（619 次禁工具实机标定 · {cmp.presetBasis}）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ranked.map((item) => {
                      if (item.kind === 'current') {
                        return (
                          <span
                            key="__current__"
                            className="px-2 py-0.5 rounded-md border border-emerald-500/50 bg-emerald-500/15 text-emerald-300 font-mono text-[11px] font-bold"
                          >
                            ★ {item.model} · {item.score}
                          </span>
                        );
                      }
                      const diff = Math.round((degScore - item.score) * 10) / 10;
                      const diffTxt = `${diff >= 0 ? '+' : ''}${diff}`;
                      return (
                        <span
                          key={item.model}
                          className={`px-2 py-0.5 rounded-md border font-mono text-[11px] ${
                            item.isClosest
                              ? 'border-blue-500/60 bg-blue-500/15 text-blue-200 font-semibold'
                              : 'border-slate-700/80 bg-slate-900/40 text-slate-300'
                          }`}
                        >
                          {item.model} <strong>{item.score}</strong>
                          {item.isClosest && (
                            <span className="ml-1 px-1 py-0 rounded bg-blue-600/40 text-[10px] text-blue-100">
                              最接近 {diffTxt}
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

          {auth.antiDegradation.pillarScores && auth.antiDegradation.pillarScores.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
              {auth.antiDegradation.pillarScores.map((p) => (
                <div key={p.pillar} className="mc-subtle rounded-lg p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200 truncate" title={p.label}>
                      {p.label}
                    </span>
                    <span
                      className={`font-mono font-bold ${
                        p.score >= 70 ? 'text-emerald-400' : p.score >= 45 ? 'text-amber-400' : 'text-rose-400'
                      }`}
                    >
                      {p.score}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full ${
                        p.score >= 70 ? 'bg-emerald-500' : p.score >= 45 ? 'bg-amber-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.min(100, p.score)}%` }}
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 truncate" title={p.source}>
                    权重 {p.weight}% · {p.questionCount}Q · {p.source}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">Session 降智概率</div>
              <div
                className={`text-base font-bold mt-0.5 ${
                  (auth.antiDegradation.degradationProbabilityPct ?? 0) === 0
                    ? 'text-emerald-400'
                    : (auth.antiDegradation.degradationProbabilityPct ?? 0) <= 35
                      ? 'text-amber-400'
                      : 'text-rose-400'
                }`}
              >
                {auth.antiDegradation.degradationProbabilityPct ?? 0}%
              </div>
              <div className="text-[11px] text-slate-400">
                {auth.antiDegradation.degradedSessionCount ?? 0}/{auth.antiDegradation.sessionCount ?? 1} 轮异常 · 95% CI{' '}
                {auth.antiDegradation.sessionDegradationCi95?.[0] ?? 0}–{auth.antiDegradation.sessionDegradationCi95?.[1] ?? 0}%
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">任务级失效率</div>
              <div className="text-base font-bold mt-0.5">{auth.antiDegradation.taskDegradationRatePct ?? 0}%</div>
              <div className="text-[11px] text-slate-400">
                95% CI {auth.antiDegradation.taskDegradationCi95?.[0] ?? 0}–{auth.antiDegradation.taskDegradationCi95?.[1] ?? 0}%
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">跨 Session 波动区间</div>
              <div className="text-base font-bold mt-0.5">
                {auth.antiDegradation.minSessionScore ?? auth.antiDegradation.overallScore}–
                {auth.antiDegradation.maxSessionScore ?? auth.antiDegradation.overallScore}
              </div>
              <div className="text-[11px] text-slate-400">
                {auth.antiDegradation.intermittentDegradationDetected ? (
                  <span className="text-rose-400 font-semibold">🚨 疑似间歇性/混合池降智</span>
                ) : (
                  `σ=${auth.antiDegradation.sessionScoreStddev ?? 0} · 跨轮稳定`
                )}
              </div>
            </div>
            <div className="mc-subtle rounded-lg p-3">
              <div className="text-slate-400">各独立 Session 得分</div>
              <div className="flex flex-wrap gap-1 mt-1">
                {(auth.antiDegradation.sessions ?? []).map((s) => (
                  <span
                    key={s.sessionId}
                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                      s.degraded ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    S{s.sessionIndex}:{s.score}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {auth.antiDegradation.tasks.map((task, tIdx) => (
              <div key={`${task.id}-${task.sessionIndex ?? 1}-${tIdx}`} className="mc-subtle rounded-lg p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold leading-snug">
                    {task.sessionIndex ? (
                      <span className="mr-1.5 px-1.5 py-0.5 rounded bg-slate-800 font-mono text-[10px] text-slate-300">
                        S{task.sessionIndex}
                      </span>
                    ) : null}
                    {task.name}
                  </div>
                  <span
                    className={`font-mono text-xs font-bold shrink-0 ${
                      task.score >= 80 ? 'text-emerald-400' : task.score >= 50 ? 'text-amber-400' : 'text-rose-400'
                    }`}
                  >
                    {task.score}/100
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full ${
                      task.score >= 80 ? 'bg-emerald-500' : task.score >= 50 ? 'bg-amber-500' : 'bg-rose-500'
                    }`}
                    style={{ width: `${task.score}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <span>{task.latencyMs} ms{task.sourceBenchmark ? ` · ${task.sourceBenchmark}` : ''}</span>
                  <span>{task.reasoningObserved ? '观测到思考过程' : '直出回答'}</span>
                </div>
                <div className="space-y-1 pt-1 border-t border-slate-800/70">
                  {task.assertions.map((a, idx) => (
                    <div key={idx} className="text-[11px] font-mono flex items-center justify-between gap-2">
                      <span className={a.passed ? 'text-emerald-400' : 'text-rose-400'}>
                        {a.passed ? '✓' : '✕'} {a.name}
                      </span>
                      <span className="text-slate-500 truncate max-w-[140px]" title={a.actual}>
                        {a.actual}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
