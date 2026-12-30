import type { AntiDegradationSummary, AuditReport, AuthenticityVerdict, ModelAuditReport, ProbeStatus, StabilityVerdict } from './types.js';
import { formatInteractiveHtmlReport, type HtmlReportOptions } from './html-reporter.js';
import { codexQualityView } from './codex-quality-view.js';

function qualityLines(m: ModelAuditReport, markdown = false) {
  if (!m.codexQuality) return [];
  const view = codexQualityView(m.codexQuality);
  const lines = ['', (markdown ? '### ' : '') + view.title, '', view.summary, ''];
  const row = (cells: string[]) => markdown
    ? '| ' + cells.map(v => v.replaceAll('|', '\\|').replaceAll('<', '&lt;')).join(' | ') + ' |'
    : '  ' + cells.join('  |  ');
  for (const table of view.tables) {
    lines.push(row(table.columns));
    if (markdown) lines.push(row(table.columns.map(() => '---')));
    lines.push(...table.rows.map(row), '');
  }
  return [...lines, ...view.notes.map(note => '- ' + note), ''];
}

function executionLabel(d: AntiDegradationSummary) {
  const e = d.execution;
  if (!e) return '';
  if (e.error) return e.error;
  return [e.mode === 'local' ? '本地登录' : '远程 API', e.harness, d.protocolUsed, e.effort].join(' · ');
}

function selectionLines(d: AntiDegradationSummary): string[] {
  const plan = d.selection;
  if (!plan) return [];
  if (plan.reason) return [plan.reason];
  return [`基线 ${plan.baselineModel} · 单轮初筛，不定档。历史答对次数 / 有效次数`,
    ...plan.questions.map(q => `${q.id} · ${q.target.correct}/${q.target.valid} · ` +
      q.controls.map(c => `${c.model} ${c.correct}/${c.valid}`).join(' · '))];
}

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};

const VERDICT_LABEL: Record<AuthenticityVerdict, string> = {
  verified_authentic: '高度可信 · 真模型无掺水',
  likely_authentic: '基本符合预期模型',
  suspected_mismatch: '存在异常 · 疑似混用或降智',
  likely_spoofed: '高危警报 · 疑似偷换模型/严重掺水',
  uncertain: '证据不足 · 待复检',
  unregistered: '未收录于指纹库',
  not_run: '未运行',
};

const STABILITY_LABEL: Record<StabilityVerdict, string> = {
  rock_solid: '极稳定 (Rock Solid)',
  stable: '稳定 (Stable)',
  degraded: '轻度退化 / 抖动',
  unstable: '不稳定 / 易出错',
};

function statusBadgeAnsi(status: ProbeStatus): string {
  switch (status) {
    case 'pass':
      return `${ANSI.green}PASS${ANSI.reset}`;
    case 'warn':
      return `${ANSI.yellow}WARN${ANSI.reset}`;
    case 'fail':
      return `${ANSI.red}FAIL${ANSI.reset}`;
    case 'unsupported':
      return `${ANSI.gray}UNSUP${ANSI.reset}`;
    case 'skipped':
      return `${ANSI.gray}SKIP${ANSI.reset}`;
    case 'evidence_insufficient':
      return `${ANSI.yellow}NO_EV${ANSI.reset}`;
  }
}

function fmtMs(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return `${v.toFixed(1)} ms`;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return `${(v * 100).toFixed(1)}%`;
}

export function formatTerminalReport(report: AuditReport): string {
  const instant = report.preset === 'instant';
  const lines: string[] = [];
  const hr = `${ANSI.gray}${'─'.repeat(84)}${ANSI.reset}`;

  lines.push('');
  lines.push(`${ANSI.bold}${ANSI.cyan}╔══════════════════════════════════════════════════════════════════════════════════╗${ANSI.reset}`);
  const heading = report.codexQualityOnly ? 'GPT 降智检测' : instant ? '极速评测 · 指纹真实性与单轮区分题' : '大模型质量与协议兼容深度审计报告';
  lines.push(`${ANSI.bold}${ANSI.cyan}║                     MODEL-CHECK · ${heading}                     ║${ANSI.reset}`);
  lines.push(`${ANSI.bold}${ANSI.cyan}╚══════════════════════════════════════════════════════════════════════════════════╝${ANSI.reset}`);
  lines.push(`  Run ID    : ${report.id}`);
  lines.push(`  ${report.targetMode === 'harness' ? 'Harness ' : 'Base URL'}  : ${report.baseUrl}`);
  lines.push(`  Preset    : ${report.codexQualityOnly ? 'gpt-quality' : report.preset}  |  Duration: ${(report.durationMs / 1000).toFixed(2)}s  |  Status: ${report.status}`);
  if (report.models.length > 1 && report.modelConcurrency) {
    lines.push(`  Model concurrency limit  ${report.modelConcurrency}`);
  }
  lines.push(
    `  Usage     : ${report.totalUsage.totalTokens.toLocaleString()} tokens (in=${report.totalUsage.inputTokens.toLocaleString()}, out=${report.totalUsage.outputTokens.toLocaleString()}, reasoning=${report.totalUsage.reasoningTokens.toLocaleString()}, cacheRead=${report.totalUsage.cacheReadTokens.toLocaleString()})`,
  );
  if (report.totalUsage.estimatedCost.priced) {
    lines.push(`  Est. Cost : $${report.totalUsage.estimatedCost.totalCostUsd.toFixed(5)} USD`);
  }

  // 0. AI Diagnostic Summary
  if (report.diagnosis) {
    const d = report.diagnosis;
    const srcTxt =
      d.source === 'agent'
        ? `Agent (${d.analyzerModel})`
        : d.source === 'audited_model'
          ? `Audited Model (${d.analyzerModel})`
          : 'Rule Fallback';
    lines.push('');
    lines.push(hr);
    lines.push(`${ANSI.bold}${ANSI.cyan}0. AI 问题诊断概要 (Diagnostic Analysis · ${srcTxt} · Risk=${d.overallRisk.toUpperCase()})${ANSI.reset}`);
    lines.push(`   ${d.executiveSummary}`);
    for (const point of d.summaryPoints ?? []) lines.push(`   • ${point}`);
    if (d.issues.length > 0) {
      lines.push('');
      for (const iss of d.issues) {
        const sc =
          iss.severity === 'critical' || iss.severity === 'high'
            ? ANSI.red
            : iss.severity === 'medium'
              ? ANSI.yellow
              : ANSI.cyan;
        lines.push(`   ${sc}[${iss.severity.toUpperCase()}]${ANSI.reset} [${iss.model}/${iss.category}] ${ANSI.bold}${iss.title}${ANSI.reset}`);
        lines.push(`      根因: ${iss.rootCause}`);
        lines.push(`      影响: ${iss.impact}`);
        lines.push(`      建议: ${iss.recommendation}`);
        if (iss.affectedItems.length > 0) {
          lines.push(`      ${ANSI.dim}涉及: ${iss.affectedItems.slice(0, 12).join(', ')}${iss.affectedItems.length > 12 ? ' ...' : ''}${ANSI.reset}`);
        }
      }
    }
    if (d.keyRecommendations?.length) {
      lines.push('');
      lines.push(`   ${ANSI.bold}优先行动建议:${ANSI.reset}`);
      d.keyRecommendations.forEach((r, idx) => lines.push(`      ${idx + 1}. ${r}`));
    }
  }

  // 1. Model Discovery
  if (report.discovery) {
    lines.push('');
    lines.push(hr);
    lines.push(`${ANSI.bold}1. 模型列表发现 (Model Discovery)${ANSI.reset}`);
    lines.push(
      `   Endpoint: ${report.discovery.endpointUrl} (HTTP ${report.discovery.httpStatus}, ${report.discovery.latencyMs}ms, 共 ${report.discovery.totalCount} 个模型)`,
    );
    const famStr = Object.entries(report.discovery.families)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ');
    if (famStr) lines.push(`   Families: ${famStr}`);
    for (const sc of report.discovery.surfaceChecks) {
      lines.push(
        `   - ${sc.surface}: HTTP ${sc.httpStatus} (${sc.ok ? `${sc.modelCount} models` : sc.detail ?? 'failed'}, ${sc.latencyMs}ms)`,
      );
    }
    if (report.discovery.models.length > 0) {
      lines.push('');
      lines.push(`   ${'Model ID'.padEnd(32)} ${'Family'.padEnd(10)} ${'In Bank'.padEnd(10)} ${'Expected Class'.padEnd(22)}`);
      for (const m of report.discovery.models.slice(0, 30)) {
        lines.push(
          `   ${m.id.slice(0, 31).padEnd(32)} ${m.family.padEnd(10)} ${(m.inFingerprintBank ? 'YES' : 'no').padEnd(10)} ${(m.expectedBankCategory ?? '-').slice(0, 22)}`,
        );
      }
      if (report.discovery.models.length > 30) {
        lines.push(`   ... 以及其余 ${report.discovery.models.length - 30} 个模型`);
      }
    }
  }

  // 2. Gateway Auxiliary Probes
  if (report.auxiliaryProbes.length > 0) {
    lines.push('');
    lines.push(hr);
    lines.push(`${ANSI.bold}2. 网关公共接口与鉴权边界 (Auxiliary & Auth)${ANSI.reset}`);
    for (const p of report.auxiliaryProbes) {
      lines.push(`   [${statusBadgeAnsi(p.status)}] ${p.name.padEnd(42)} ${String(p.latencyMs).padStart(5)}ms  ${ANSI.dim}${p.diagnostic ?? ''}${ANSI.reset}`);
    }
  }

  // 3. Per-Model Sections
  for (const m of report.models) {
    lines.push('');
    lines.push(hr);
    lines.push(
      `${ANSI.bold}${ANSI.blue}▶ 模型审计: ${m.model}${ANSI.reset}  (${instant ? '指纹可信指数' : '综合评分'} ${ANSI.bold}${m.overallScore == null ? '未评分' : m.overallScore + '/100 [' + m.overallGrade + ']'}${ANSI.reset}, 主协议=${m.primaryProtocol ?? '-'}, 耗时 ${(m.durationMs / 1000).toFixed(1)}s)`,
    );

    // 3a. Authenticity & Anti-Degradation
    if (m.authenticity && m.authenticity.overallVerdict !== 'not_run') {
      const a = m.authenticity;
      const vColor =
        a.overallVerdict === 'verified_authentic' || a.overallVerdict === 'likely_authentic'
          ? ANSI.green
          : a.overallVerdict === 'likely_spoofed' || a.overallVerdict === 'suspected_mismatch'
            ? ANSI.red
            : ANSI.yellow;
      lines.push('');
      lines.push(`  ${ANSI.bold}[A] 模型真实性与防降智 (Authenticity & Anti-Degradation)${ANSI.reset}`);
      lines.push(`      综合判定 : ${vColor}${ANSI.bold}${VERDICT_LABEL[a.overallVerdict]}${ANSI.reset} (可信指数 ${a.confidenceScore}/100)`);
      lines.push(`      总结     : ${a.summary}`);

      if (a.fingerprintSummary) {
        const f = a.fingerprintSummary;
        lines.push(`      指纹各轮一致票数  : Dubias ${f.dubiasVotes}/${f.plannedRounds} · ModelTrace ${f.modelTraceVotes}/${f.plannedRounds}`);
      }
      if (a.dubias) {
        lines.push(
          `      Dubias ${a.dubias.bankModelCount}模型指纹 : Top-1=${a.dubias.predictionName || '-'} (${fmtPct(a.dubias.probability)}), 期望=${a.dubias.expectedCategory ?? '未收录'}, 判定=${a.dubias.expectedMatch}`,
        );
        const top3 = a.dubias.topCandidates
          .slice(0, 4)
          .map((c, idx) => `#${idx + 1} ${c.model}(${c.probability !== null ? `${(c.probability * 100).toFixed(1)}%` : c.score})`)
          .join(' | ');
        if (top3) lines.push(`      候选分布          : ${top3}`);
      }

      if (a.modelTraceOpenSet) {
        const mt = a.modelTraceOpenSet;
        lines.push(
          `      ModelTrace v6 开集: accepted=${mt.acceptedModel ?? '拒绝归因'}, top=${mt.prediction}(${fmtPct(mt.probability)}), unknown=${fmtPct(mt.unknownProbability)}`,
        );
      }

      if (a.tokenizer) {
        const t = a.tokenizer;
        lines.push(
          `      分词器贝叶斯探针  : ${t.verdictKind === 'unknown' ? '专有/非开源分词器' : `${t.topClassSeries ?? '-'} (${t.topLab ?? '-'})`} | 一致性=${t.claimCheck?.status ?? 'n/a'} | 基线=${t.baselineTokens.join('/')} tok${t.baselineDrift ? ' [基线漂移!]' : ''} | 估算隐藏开销=${t.estimatedHiddenOverheadTokens ?? 0} tok`,
        );
      }

      if (a.forensics) {
        lines.push(
          `      协议与签名取证    : 回传模型=[${a.forensics.reportedModelsObserved.join(', ') || '-'}] (一致=${a.forensics.modelEchoMatchesRequested}) | 签名篡改=${a.forensics.signatureIntegrityStatus ?? 'n/a'} | 缓冲告警=${a.forensics.proxyBufferingIncidents}`,
        );
      }

      if (a.promptInjection) {
        const pi = a.promptInjection;
        const piColor =
          pi.verdict === 'confirmed' ? ANSI.red : pi.verdict === 'suspected' ? ANSI.yellow : ANSI.green;
        lines.push(
          `      远端提示词注入检测: ${piColor}${pi.verdict.toUpperCase()}${ANSI.reset} (${pi.confidencePct}%) | 裸输入=${pi.bareInputTokens.join('/') || '-'} tok (估算注入 ~${pi.estimatedInjectedTokens ?? 0} tok) | 缓存侧信道=${pi.unexpectedCacheReadTokens} | 幽灵工具=${pi.phantomToolsDetected.length}`,
        );
      }

      if (a.antiDegradation) {
        const d = a.antiDegradation;
        const sCount = d.sessionCount ?? 1;
        const suiteInfo = d.suiteName ? ` [${d.suiteName}]` : '';
        const tierInfo = d.capabilityTier ? ` | 档位=${d.capabilityTier.toUpperCase()}` : '';
        const probStr =
          sCount > 1 && d.degradationProbabilityPct !== null
            ? ` | 独立 Session=${sCount} 轮, 未达标轮次占比=${d.degradationProbabilityPct}% (95% CI ${d.sessionDegradationCi95[0]}%–${d.sessionDegradationCi95[1]}%, 任务失效率 ${d.taskDegradationRatePct}%)${d.intermittentDegradationDetected ? ` ${ANSI.red}[间歇性降智!]${ANSI.reset}` : ''}`
            : '';
        lines.push(`      ${instant ? '单轮区分题' : '权威能力与防降智'}  : ${d.overallScore === null ? '样本不足' : d.overallScore + '/100'} (可判分 ${d.validCount ?? d.totalCount}/${d.plannedCount ?? d.totalCount}，通过 ${d.passedCount})${tierInfo}${suiteInfo}${probStr}`);
        for (const line of selectionLines(d)) lines.push(`      ${line}`);
        if (d.execution) lines.push(`      作答方式          ${executionLabel(d)}`);
        if (d.benchmarkComparison) {
          lines.push(`      经验模型对标      : ${ANSI.cyan}${d.benchmarkComparison.positionSummary}${ANSI.reset}`);
          const refLadder = d.benchmarkComparison.anchors
            .map((ref) => {
              const isNear = d.benchmarkComparison!.closestAnchors.some((c) => c.model === ref.model);
              return isNear ? `${ANSI.bold}[${ref.model} ${ref.score}]${ANSI.reset}` : `${ref.model} ${ref.score}`;
            })
            .join(' | ');
          lines.push(`      实测标定坐标      : ${refLadder}`);
        }
        if (d.pillarScores && d.pillarScores.length > 0) {
          const pSummary = d.pillarScores.map((p) => `${p.label}:${p.score}(${p.weight}%)`).join(' | ');
          lines.push(`      MECE 维度拆解     : ${pSummary}`);
        }
        if (d.sessions?.length > 1) {
          const sSummary = d.sessions
            .map((s) => `S${s.sessionIndex}:${s.score ?? '—'}${s.degraded ? '(!)' : ''}(${s.passedCount}/${s.totalCount})`)
            .join(' | ');
          lines.push(`      独立 Session 得分 : ${sSummary}`);
        }
        for (const task of d.tasks) {
          const sTag = task.sessionIndex ? `[S${task.sessionIndex}] ` : '';
          const srcTag = task.sourceBenchmark ? ` [${task.sourceBenchmark}]` : '';
          lines.push(
            `        - [${task.score === null ? task.outcome : task.passed ? `${ANSI.green}PASS${ANSI.reset}` : `${ANSI.red}FAIL${ANSI.reset}`}] ${sTag}${task.name}${srcTag}: ${task.score === null ? '—' : task.score + '/100'} (${task.latencyMs}ms${task.reasoningObserved ? ', 含思考' : ''})`,
          );
        }
      }

      if (a.warnings.length > 0) {
        lines.push(`      ${ANSI.yellow}风险提示:${ANSI.reset}`);
        for (const w of a.warnings) lines.push(`        ! ${w}`);
      }
    }

    // 3b. Protocol Compatibility Matrix + Provider Fingerprint + Multimodal Matrix
    if (m.protocolSummary.surfaces.length > 0) {
      lines.push('');
      lines.push(
        `  ${ANSI.bold}[B] 多协议兼容性矩阵 (Protocol Compatibility)${ANSI.reset}  支持协议: ${m.protocolSummary.supportedSurfaces.join(', ') || '无'}  | 综合兼容分: ${m.protocolSummary.overallCompatibilityScore ?? '-'}%`,
      );
      if (m.protocolSummary.providerFingerprint) {
        const pf = m.protocolSummary.providerFingerprint;
        lines.push(`      上游供应商特征    : ${ANSI.cyan}${pf.primaryMatch.name}${ANSI.reset} (${pf.primaryMatch.confidencePct}%) | ${pf.upstreamBackendGuess}`);
      }
      if (m.protocolSummary.multimodalMatrix) {
        const mm = m.protocolSummary.multimodalMatrix;
        const mmLine = mm.rows
          .filter((r) => r.supported)
          .map((r) => `${r.surface}[图:${r.singleImageOcr},多图:${r.multiImage},PDF:${r.pdfDocument}]`)
          .join(' | ');
        if (mmLine) lines.push(`      跨协议多模态矩阵  : ${mmLine}`);
        for (const w of mm.warnings) lines.push(`      ${ANSI.red}${w}${ANSI.reset}`);
      }
      for (const sf of m.protocolSummary.surfaces) {
        lines.push(
          `      • ${sf.label}: ${sf.supported ? `${ANSI.green}SUPPORTED${ANSI.reset}` : `${ANSI.gray}${sf.availability?.status === 'unknown' ? 'UNCONFIRMED' : 'UNSUPPORTED'}${ANSI.reset}`} (pass=${sf.passed}, warn=${sf.warned}, fail=${sf.failed}, unsup=${sf.unsupported}, score=${sf.compatibilityScore ?? '-'}%)`,
        );
        if (sf.availability) lines.push(`        HTTP ${sf.availability.endpointStatus} · text ${sf.availability.textStatus} · SSE ${sf.availability.streamStatus}`);
        for (const p of sf.probes) {
          lines.push(
            `        [${statusBadgeAnsi(p.status)}] ${p.id.padEnd(36)} ${String(p.latencyMs).padStart(5)}ms  ${ANSI.dim}${p.diagnostic ?? p.name}${ANSI.reset}`,
          );
        }
      }
    }

    lines.push(...qualityLines(m));

    // 3c. Performance: TTFT / TPOT / TPS
    if (m.performance) {
      const pf = m.performance;
      lines.push('');
      lines.push(
        `  ${ANSI.bold}[C] 流式延迟与吞吐性能 (TTFT / TPOT / TPS)${ANSI.reset}  协议=${pf.protocolUsed}, 成功率=${pf.successRatePct}% (${pf.successCount}/${pf.sampleCount})${pf.bufferedStreamCount > 0 ? ` ${ANSI.yellow}[${pf.bufferedStreamCount} 次疑似缓冲假流式]${ANSI.reset}` : ''}`,
      );
      lines.push(
        `      TTFB (首字节)     : p50=${fmtMs(pf.ttfbMs.p50)} | p95=${fmtMs(pf.ttfbMs.p95)} | mean=${fmtMs(pf.ttfbMs.mean)}`,
      );
      lines.push(
        `      TTFT (首可见Token): p50=${fmtMs(pf.ttftMs.p50)} | p95=${fmtMs(pf.ttftMs.p95)} | mean=${fmtMs(pf.ttftMs.mean)} | min=${fmtMs(pf.ttftMs.min)} | max=${fmtMs(pf.ttftMs.max)}`,
      );
      if (pf.firstReasoningMs.count > 0) {
        lines.push(`      首思考Token耗时   : p50=${fmtMs(pf.firstReasoningMs.p50)} | mean=${fmtMs(pf.firstReasoningMs.mean)}`);
      }
      lines.push(
        `      TPOT (单Token耗时): p50=${fmtMs(pf.tpotMs.p50)}/tok | mean=${fmtMs(pf.tpotMs.mean)}/tok | p95=${fmtMs(pf.tpotMs.p95)}/tok`,
      );
      lines.push(
        `      生成吞吐 (TPS)    : p50=${pf.tokensPerSecond.p50 ?? '-'} tok/s | mean=${pf.tokensPerSecond.mean ?? '-'} tok/s | ITL p95=${fmtMs(pf.itlP95Ms.p95)}`,
      );
      lines.push(
        `      端到端总耗时      : p50=${fmtMs(pf.totalLatencyMs.p50)} | p95=${fmtMs(pf.totalLatencyMs.p95)} | mean=${fmtMs(pf.totalLatencyMs.mean)}`,
      );
    }

    // 3c-2. API Stability & Concurrency Stress
    if (m.stability) {
      const st = m.stability;
      lines.push('');
      lines.push(
        `  ${ANSI.bold}[D] API 稳定性与并发压测 (Stability & Concurrency)${ANSI.reset}  结论=${STABILITY_LABEL[st.verdict]} (${st.stabilityScore}/100)`,
      );
      lines.push(
        `      可用率 (SLA)      : ${st.availabilityPct}% (${st.successCount}/${st.totalRequests}) | 串行 ${st.sequentialCount} + 并发 ${st.burstWaveCount}×${st.concurrency} | 协议=${st.protocolUsed}`,
      );
      lines.push(
        `      并发退化          : TTFT ${fmtMs(st.baselineTtftMs.p50)} → ${fmtMs(st.burstTtftMs.p50)} (${st.ttftDegradationRatio !== null ? `${st.ttftDegradationRatio}x` : '-'}) | TPOT ${fmtMs(st.baselineTpotMs.p50)} → ${fmtMs(st.burstTpotMs.p50)} (${st.tpotDegradationRatio !== null ? `${st.tpotDegradationRatio}x` : '-'}) | 抖动 CV=${st.ttftJitterCvPct !== null ? `${st.ttftJitterCvPct}%` : '-'}`,
      );
      lines.push(
        `      错误与流式健康    : 429=${st.rateLimitCount}, 5xx=${st.serverErrorCount}, 超时=${st.timeoutCount}, 断流=${st.incompleteStreamCount}, 空响=${st.emptyResponseCount}, 最长连败=${st.maxConsecutiveFailures}, 最大单次卡顿=${fmtMs(st.maxChunkStallMs)}`,
      );
      if (st.routingDriftDetected) {
        lines.push(`      ${ANSI.red}路由漂移告警: 回传了多个不同模型 (${st.observedModels.join(', ')})${ANSI.reset}`);
      }
      for (const w of st.warnings) {
        lines.push(`      ${ANSI.yellow}! ${w}${ANSI.reset}`);
      }
    }

    // 3c-3. Boundary & Long-Context Truncation Suite
    if (m.boundary) {
      const b = m.boundary;
      lines.push('');
      lines.push(
        `  ${ANSI.bold}[E] 边界与超长上下文测试 (Boundary & Long-Context)${ANSI.reset}  得分=${b.score}/100 | 已验证上下文=${b.maxVerifiedContextTokens ? `${b.maxVerifiedContextTokens.toLocaleString()} tok` : '-'} | 静默截断=${b.silentContextTruncationDetected ? `${ANSI.red}YES${ANSI.reset}` : 'No'}`,
      );
      for (const p of b.probes) {
        lines.push(`      [${statusBadgeAnsi(p.status)}] ${p.id.padEnd(36)} ${String(p.latencyMs).padStart(5)}ms  ${ANSI.dim}${p.diagnostic}${ANSI.reset}`);
      }
    }

    // 3d. Usage & Cost Accounting + Self-Count vs Reported Billing Audit
    lines.push('');
    lines.push(`  ${ANSI.bold}[F] 用量统计与双向对账 (Usage & Billing Audit)${ANSI.reset}`);
    lines.push(
      `      总请求=${m.usage.totalRequests} (成功=${m.usage.successfulRequests}, Usage 上报率=${m.usage.usageReportingCoveragePct}%)`,
    );
    lines.push(
      `      Tokens: Input=${m.usage.inputTokens.toLocaleString()} (Uncached=${m.usage.uncachedInputTokens.toLocaleString()}, CacheRead=${m.usage.cacheReadTokens.toLocaleString()}, CacheWrite=${m.usage.cacheWriteTokens.toLocaleString()}) | Output=${m.usage.outputTokens.toLocaleString()} (Visible=${m.usage.visibleOutputTokens.toLocaleString()}, Reasoning=${m.usage.reasoningTokens.toLocaleString()}) | Total=${m.usage.totalTokens.toLocaleString()}`,
    );
    const ba = m.usage.billingAudit;
    lines.push(
      `      双向对账(纯文本)  : 结论=${ba?.verdict ?? '-'} | Input上报/自计=${ba?.pureTextInputRatio ?? '-'}x | Output上报/自计=${ba?.pureTextOutputRatio ?? '-'}x | 加和异常=${ba?.arithmeticMismatchCount ?? 0} | 缓存命中=${m.usage.cacheHitRatioPct !== null ? `${m.usage.cacheHitRatioPct}%` : '-'} | 费用=${m.usage.estimatedCost.priced ? `$${m.usage.estimatedCost.totalCostUsd.toFixed(5)} USD (${m.usage.estimatedCost.pricingMatchedModel})` : '未定价'}`,
    );
    for (const w of ba?.warnings ?? []) {
      lines.push(`      ${ANSI.yellow}! ${w}${ANSI.reset}`);
    }
  }

  lines.push('');
  lines.push(hr);
  return lines.join('\n');
}

export function formatMarkdownReport(report: AuditReport): string {
  const md: string[] = [];
  md.push(report.codexQualityOnly ? '# ModelCheck · GPT 降智检测' : '# Model-Check 大模型质量审计报告');
  md.push('');
  md.push(`- **Run ID**: \`${report.id}\``);
  md.push(`- **Base URL**: \`${report.baseUrl}\``);
  md.push(`- **Preset**: \`${report.codexQualityOnly ? 'gpt-quality' : report.preset}\` · **Status**: \`${report.status}\` · **Duration**: ${(report.durationMs / 1000).toFixed(2)}s`);
  if (report.models.length > 1 && report.modelConcurrency) {
    md.push(`- **Model concurrency limit** ${report.modelConcurrency}`);
  }
  md.push(
    `- **Total Usage**: ${report.totalUsage.totalTokens.toLocaleString()} tokens (Input ${report.totalUsage.inputTokens.toLocaleString()} / Output ${report.totalUsage.outputTokens.toLocaleString()} / Reasoning ${report.totalUsage.reasoningTokens.toLocaleString()} / Cache Read ${report.totalUsage.cacheReadTokens.toLocaleString()})`,
  );
  if (report.totalUsage.estimatedCost.priced) {
    md.push(`- **Estimated Cost**: $${report.totalUsage.estimatedCost.totalCostUsd.toFixed(5)} USD`);
  }
  md.push('');

  if (report.diagnosis) {
    const d = report.diagnosis;
    md.push(`## 0. AI 问题诊断概要 (\`${d.source}\` · \`${d.analyzerModel}\` · Risk: \`${d.overallRisk.toUpperCase()}\`)`);
    md.push('');
    md.push(`> ${d.executiveSummary}`);
    for (const point of d.summaryPoints ?? []) md.push(`- ${point}`);
    md.push('');
    if (d.modelHighlights?.length) {
      md.push(`| Model | Readiness | Recommended Protocol | Summary |`);
      md.push(`| --- | :---: | --- | --- |`);
      for (const h of d.modelHighlights) {
        md.push(`| \`${h.model}\` | \`${h.readiness}\` | \`${h.recommendedProtocol ?? '-'}\` | ${h.summary.replace(/\|/g, '\\|')} |`);
      }
      md.push('');
    }
    if (d.issues.length > 0) {
      for (const iss of d.issues) {
        md.push(`### [${iss.severity.toUpperCase()}] \`${iss.model}\` · ${iss.title}`);
        md.push(`- **根因分析**: ${iss.rootCause}`);
        md.push(`- **业务影响**: ${iss.impact}`);
        md.push(`- **改进建议**: ${iss.recommendation}`);
        if (iss.affectedItems.length > 0) {
          md.push(`- **涉及项**: ${iss.affectedItems.map((x) => `\`${x}\``).join(', ')}`);
        }
        md.push('');
      }
    }
    if (d.keyRecommendations?.length) {
      md.push(`**优先行动建议**:`);
      d.keyRecommendations.forEach((r, idx) => md.push(`${idx + 1}. ${r}`));
      md.push('');
    }
  }

  if (report.discovery) {
    md.push(`## 1. 模型列表发现 (${report.discovery.totalCount} Models)`);
    md.push('');
    md.push(`| Discovery Surface | HTTP | Models | Latency |`);
    md.push(`| --- | ---: | ---: | ---: |`);
    for (const s of report.discovery.surfaceChecks) {
      md.push(`| ${s.surface} | ${s.httpStatus} | ${s.modelCount} | ${s.latencyMs} ms |`);
    }
    md.push('');
    if (report.discovery.models.length > 0) {
      md.push(`| Model ID | Display Name | Family | In Fingerprint Bank | Expected Class |`);
      md.push(`| --- | --- | --- | :---: | --- |`);
      for (const m of report.discovery.models) {
        md.push(
          `| \`${m.id}\` | ${m.displayName ?? '-'} | ${m.family} | ${m.inFingerprintBank ? 'Yes' : 'No'} | ${m.expectedBankCategory ?? '-'} |`,
        );
      }
      md.push('');
    }
  }

  if (report.auxiliaryProbes.length > 0) {
    md.push(`## 2. 网关公共接口与鉴权边界`);
    md.push('');
    md.push(`| Probe | Status | Latency | Diagnostic |`);
    md.push(`| --- | :---: | ---: | --- |`);
    for (const p of report.auxiliaryProbes) {
      md.push(`| ${p.name} (\`${p.id}\`) | **${p.status.toUpperCase()}** | ${p.latencyMs} ms | ${(p.diagnostic ?? '').replace(/\|/g, '\\|')} |`);
    }
    md.push('');
  }

  for (const m of report.models) {
    md.push(...formatModelMarkdown(m));
  }
  return md.join('\n');
}

function formatModelMarkdown(m: ModelAuditReport): string[] {
  const md: string[] = [];
  md.push(`---`);
  md.push(`## 模型审计: \`${m.model}\` — ${m.overallScore == null ? '未评分' : m.overallScore + '/100 (' + m.overallGrade + ')'}`);
  md.push('');

  if (m.authenticity && m.authenticity.overallVerdict !== 'not_run') {
    const a = m.authenticity;
    md.push(`### A. 模型真实性与防降智 (${VERDICT_LABEL[a.overallVerdict]} · ${a.confidenceScore}/100)`);
    md.push('');
    md.push(`> ${a.summary}`);
    md.push('');
    if (a.fingerprintSummary) {
      const f = a.fingerprintSummary;
      md.push(`- **指纹一致票数** Dubias ${f.dubiasVotes}/${f.plannedRounds} · ModelTrace ${f.modelTraceVotes}/${f.plannedRounds}`);
      for (const r of f.rounds) md.push(`  - R${r.round} · ${r.acceptedCount}/3 · Dubias ${r.dubias?.predictionName ?? '—'} · ModelTrace ${r.modelTraceOpenSet?.acceptedModel ?? '—'}`);
    }
    if (a.dubias) {
      md.push(`- **Dubias ${a.dubias.bankModelCount} 模型指纹**: Top-1 \`${a.dubias.prediction}\` (${fmtPct(a.dubias.probability)}), Expected \`${a.dubias.expectedCategory ?? 'unregistered'}\` -> \`${a.dubias.expectedMatch}\``);
      if (a.dubias.topCandidates.length > 0) {
        md.push('');
        md.push(`| Rank | Candidate Model | Family | Calibrated Prob | Score |`);
        md.push(`| ---: | --- | --- | ---: | ---: |`);
        a.dubias.topCandidates.slice(0, 5).forEach((c, idx) => {
          md.push(`| ${idx + 1} | \`${c.model}\` | ${c.familyName} | ${fmtPct(c.probability)} | ${c.score} |`);
        });
        md.push('');
      }
    }
    if (a.modelTraceOpenSet) {
      const mt = a.modelTraceOpenSet;
      md.push(`- **ModelTrace v6 开集检验**: Accepted \`${mt.acceptedModel ?? 'REJECTED'}\` | Top \`${mt.prediction}\` (${fmtPct(mt.probability)}) | Unknown ${fmtPct(mt.unknownProbability)}`);
    }
    if (a.tokenizer) {
      const t = a.tokenizer;
      const tokLabel =
        t.verdictKind === 'unknown'
          ? '专有/非开源分词器 (未命中开源库)'
          : `\`${t.topClassId ?? '-'}\` (${t.topLab ?? '-'})`;
      md.push(`- **分词器探针**: ${tokLabel} | Claim: \`${t.claimCheck?.status ?? 'n/a'}\` | Baselines: \`${t.baselineTokens.join(', ')}\` | Est. Hidden Overhead: ${t.estimatedHiddenOverheadTokens ?? 0} tok`);
    }
    if (a.promptInjection) {
      const pi = a.promptInjection;
      md.push(`- **远端提示词注入检测**: \`${pi.verdict.toUpperCase()}\` (${pi.confidencePct}%) | 裸输入 \`${pi.bareInputTokens.join('/') || '-'}\` tok (估算注入 ~${pi.estimatedInjectedTokens ?? 0} tok) | 缓存侧信道 ${pi.unexpectedCacheReadTokens} tok | 幽灵工具 ${pi.phantomToolsDetected.length} | System 行为 \`${pi.userSystemPromptBehavior}\``);
    }
    if (a.antiDegradation) {
      const d = a.antiDegradation;
      const sCount = d.sessionCount ?? 1;
      const tierStr = d.capabilityTier ? ` | **档位**: \`${d.capabilityTier}\`` : '';
      const suiteStr = d.suiteName ? ` | **套件**: ${d.suiteName}` : '';
      const score = d.overallScore;
      md.push(`- **能力评测** ${score === null ? '样本不足' : score + '/100'} · ${sCount} 轮 · 可判分 ${d.validCount ?? d.totalCount}/${d.plannedCount ?? d.totalCount} 组${tierStr}${suiteStr}`);
      for (const line of selectionLines(d)) md.push(`  - ${line}`);
      if (d.execution) md.push(`  - **作答方式** ${executionLabel(d)}`);
      if (sCount > 1 && d.degradationProbabilityPct !== null) {
        md.push(`  - 未达标轮次 ${d.degradedSessionCount}/${d.completeSessionCount ?? sCount}（${d.degradationProbabilityPct}%）`);
      }
      if (d.benchmarkComparison && score !== null) {
        const cmp = d.benchmarkComparison;
        md.push(`  - **经验参考模型对标** (${cmp.presetBasis} 实测标定): ${cmp.positionSummary}`);
        const closestSet = new Set(cmp.closestAnchors.map((c) => c.model));
        const ranked = [
          ...cmp.anchors.map((ref) => ({
            label: ref.model,
            score: ref.score,
            tier: ref.tier,
            note: closestSet.has(ref.model)
              ? `最接近参考（Δ ${(score - ref.score >= 0 ? '+' : '') + (Math.round((score - ref.score) * 10) / 10)}）`
              : ref.note ?? '实机标定参考',
            isCurrent: false,
          })),
          {
            label: `★ ${m.model}（当前被测模型）`,
            score,
            tier: d.capabilityTier ?? '-',
            note: '本次实测加权总分',
            isCurrent: true,
          },
        ].sort((x, y) => x.score - y.score || (x.isCurrent ? -1 : 1));
        md.push('');
        md.push(`| 参考/被测模型 | 评分 (/100) | 档位 | 说明 |`);
        md.push(`| --- | ---: | :---: | --- |`);
        for (const row of ranked) {
          const nameCell = row.isCurrent ? `**${row.label}**` : row.label;
          const scoreCell = row.isCurrent ? `**${row.score}**` : String(row.score);
          md.push(`| ${nameCell} | ${scoreCell} | \`${row.tier}\` | ${row.note} |`);
        }
        md.push('');
      }
      if (d.pillarScores && d.pillarScores.length > 0) {
        md.push(
          `  - MECE 能力维度: ${d.pillarScores.map((p) => `**${p.label}** ${p.score}/100 (权重 ${p.weight}%, ${p.source})`).join(' · ')}`,
        );
      }
      if (d.sessions?.length > 1) {
        md.push(
          `  - 各轮得分: ${d.sessions.map((s) => `\`S${s.sessionIndex}\`: ${s.score ?? '—'}/100 (${s.passedCount}/${s.totalCount}${s.degraded ? ', 降智' : ''})`).join(' · ')}`,
        );
      }
      md.push('');
      md.push(`| Session | Task | Source | Score | Status | Latency | Reasoning |`);
      md.push(`| :---: | --- | --- | ---: | :---: | ---: | :---: |`);
      for (const task of d.tasks) {
        md.push(
          `| ${task.sessionIndex ? `S${task.sessionIndex}` : 'S1'} | ${task.name} | ${task.sourceBenchmark ?? '-'} | ${task.score === null ? '—' : task.score + '/100'} | ${task.score === null ? task.outcome : task.passed ? 'PASS' : 'FAIL'} | ${task.latencyMs} ms | ${task.reasoningObserved ? 'Yes' : 'No'} |`,
        );
      }
    }
    if (a.warnings.length > 0) {
      md.push('');
      md.push(`**风险提示**:`);
      for (const w of a.warnings) md.push(`- ⚠️ ${w}`);
    }
    md.push('');
  }

  if (m.protocolSummary.surfaces.length > 0) {
    md.push(`### B. 多协议兼容性矩阵 (Score: ${m.protocolSummary.overallCompatibilityScore ?? '-'}%)`);
    md.push('');
    if (m.protocolSummary.providerFingerprint) {
      const pf = m.protocolSummary.providerFingerprint;
      md.push(`- **上游供应商协议特征画像**: **${pf.primaryMatch.name}** (${pf.primaryMatch.confidencePct}%) — ${pf.upstreamBackendGuess}`);
      if (pf.candidates.length > 0) {
        md.push(`  - 候选相似度: ${pf.candidates.slice(0, 4).map((c) => `${c.name} ${c.confidencePct}%`).join(' | ')}`);
      }
    }
    if (m.protocolSummary.multimodalMatrix) {
      const mm = m.protocolSummary.multimodalMatrix;
      md.push('');
      md.push(`#### 跨协议多模态与附件兼容矩阵 (防 HTTP 200 静默丢图/丢附件)`);
      md.push('');
      md.push(`| Protocol Surface | Single Image OCR | Multi-Image Order | PDF Document |`);
      md.push(`| --- | :---: | :---: | :---: |`);
      for (const r of mm.rows) {
        if (!r.supported) continue;
        md.push(`| \`${r.surface}\` | **${r.singleImageOcr.toUpperCase()}** | **${r.multiImage.toUpperCase()}** | **${r.pdfDocument.toUpperCase()}** |`);
      }
      for (const w of mm.warnings) md.push(`- ${w}`);
      md.push('');
    }
    for (const sf of m.protocolSummary.surfaces) {
      md.push(`#### ${sf.label} — ${sf.supported ? `Supported (${sf.compatibilityScore ?? '-'}%)` : sf.availability?.status === 'unknown' ? 'Unconfirmed' : 'Unsupported'}`);
      md.push('');
      if (sf.availability) md.push(`HTTP ${sf.availability.endpointStatus} · text ${sf.availability.textStatus} · SSE ${sf.availability.streamStatus}`, '');
      md.push(`| Probe ID | Name | Status | Latency | Diagnostic |`);
      md.push(`| --- | --- | :---: | ---: | --- |`);
      for (const p of sf.probes) {
        md.push(`| \`${p.id}\` | ${p.name} | **${p.status.toUpperCase()}** | ${p.latencyMs} ms | ${(p.diagnostic ?? '').replace(/\|/g, '\\|')} |`);
      }
      md.push('');
    }
  }

  md.push(...qualityLines(m, true));
  if (m.performance) {
    const pf = m.performance;
    md.push(`### C. 流式性能指标 (TTFT / TPOT / TPS · \`${pf.protocolUsed}\`)`);
    md.push('');
    md.push(`| Metric | Mean | P50 | P95 | Min | Max |`);
    md.push(`| --- | ---: | ---: | ---: | ---: | ---: |`);
    md.push(`| TTFB (首字节) | ${fmtMs(pf.ttfbMs.mean)} | ${fmtMs(pf.ttfbMs.p50)} | ${fmtMs(pf.ttfbMs.p95)} | ${fmtMs(pf.ttfbMs.min)} | ${fmtMs(pf.ttfbMs.max)} |`);
    md.push(`| TTFT (首可见 Token) | ${fmtMs(pf.ttftMs.mean)} | ${fmtMs(pf.ttftMs.p50)} | ${fmtMs(pf.ttftMs.p95)} | ${fmtMs(pf.ttftMs.min)} | ${fmtMs(pf.ttftMs.max)} |`);
    md.push(`| TPOT (平均单 Token 耗时) | ${fmtMs(pf.tpotMs.mean)} | ${fmtMs(pf.tpotMs.p50)} | ${fmtMs(pf.tpotMs.p95)} | ${fmtMs(pf.tpotMs.min)} | ${fmtMs(pf.tpotMs.max)} |`);
    md.push(`| Output TPS (tokens/s) | ${pf.tokensPerSecond.mean ?? '-'} | ${pf.tokensPerSecond.p50 ?? '-'} | ${pf.tokensPerSecond.p95 ?? '-'} | ${pf.tokensPerSecond.min ?? '-'} | ${pf.tokensPerSecond.max ?? '-'} |`);
    md.push(`| Total Latency | ${fmtMs(pf.totalLatencyMs.mean)} | ${fmtMs(pf.totalLatencyMs.p50)} | ${fmtMs(pf.totalLatencyMs.p95)} | ${fmtMs(pf.totalLatencyMs.min)} | ${fmtMs(pf.totalLatencyMs.max)} |`);
    md.push('');
  }

  if (m.stability) {
    const st = m.stability;
    md.push(`### D. API 稳定性与并发压测 (${STABILITY_LABEL[st.verdict]} · ${st.stabilityScore}/100)`);
    md.push('');
    md.push(`- **可用率 (SLA)**: **${st.availabilityPct}%** (${st.successCount}/${st.totalRequests}，${st.sequentialCount} 串行基线 + ${st.burstWaveCount}×${st.concurrency} 并发波)`);
    md.push(`- **并发退化**: TTFT ${fmtMs(st.baselineTtftMs.p50)} → ${fmtMs(st.burstTtftMs.p50)} (${st.ttftDegradationRatio !== null ? `${st.ttftDegradationRatio}x` : '-'}) | TPOT ${fmtMs(st.baselineTpotMs.p50)} → ${fmtMs(st.burstTpotMs.p50)} (${st.tpotDegradationRatio !== null ? `${st.tpotDegradationRatio}x` : '-'}) | 并发聚合吞吐 ${st.aggregateBurstTps ?? '-'} tok/s`);
    md.push(`- **错误与流式健康**: 429=${st.rateLimitCount}, 5xx=${st.serverErrorCount}, 超时=${st.timeoutCount}, 断流=${st.incompleteStreamCount}, 空响=${st.emptyResponseCount}, 最长连败=${st.maxConsecutiveFailures}, 最大单次卡顿=${fmtMs(st.maxChunkStallMs)}, 路由漂移=${st.routingDriftDetected ? 'YES' : 'No'}`);
    if (st.warnings.length > 0) {
      for (const w of st.warnings) md.push(`- ⚠️ ${w}`);
    }
    md.push('');
  }

  if (m.boundary) {
    const b = m.boundary;
    md.push(`### E. 边界与超长上下文测试 (得分 ${b.score}/100)`);
    md.push('');
    md.push(`- **最高验证上下文**: ${b.maxVerifiedContextTokens ? `${b.maxVerifiedContextTokens.toLocaleString()} tokens` : '-'} | **静默截断**: ${b.silentContextTruncationDetected ? 'YES ⚠️' : 'No'} | **超时恢复**: ${b.timeoutRecoveryOk ? 'PASS' : 'FAIL'} | **输出截断信号**: ${b.outputTruncationSignalOk ? 'PASS' : 'WARN'} | **Unicode/转义**: ${b.unicodeIntegrityOk ? 'PASS' : 'FAIL'}`);
    md.push('');
    md.push(`| Probe | Status | Latency | Diagnostic |`);
    md.push(`| --- | :---: | ---: | --- |`);
    for (const p of b.probes) {
      md.push(`| ${p.name} (\`${p.id}\`) | **${p.status.toUpperCase()}** | ${p.latencyMs} ms | ${p.diagnostic.replace(/\|/g, '\\|')} |`);
    }
    md.push('');
  }

  md.push(`### F. 用量与本地自计双向对账`);
  md.push('');
  if (m.usage.billingAudit) {
    const ba = m.usage.billingAudit;
    md.push(`- **对账结论**: \`${ba.verdict}\` · 纯文本样本数 ${ba.pureTextSampleCount} · **Input 上报/自计**: \`${ba.pureTextInputRatio ?? '-'}x\` (${ba.pureTextInputDiffPct !== null ? `${ba.pureTextInputDiffPct >= 0 ? '+' : ''}${ba.pureTextInputDiffPct}%` : '-'}) · **Output 上报/自计**: \`${ba.pureTextOutputRatio ?? '-'}x\` (${ba.pureTextOutputDiffPct !== null ? `${ba.pureTextOutputDiffPct >= 0 ? '+' : ''}${ba.pureTextOutputDiffPct}%` : '-'}) · 算术异常 ${ba.arithmeticMismatchCount}`);
    for (const w of ba.warnings) md.push(`- ${w}`);
    md.push('');
  }
  md.push(`| Module | Requests | Input | Output | Reasoning | Cache Read | Total | Est. Cost (USD) |`);
  md.push(`| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`);
  for (const [mod, b] of Object.entries(m.usage.byModule)) {
    md.push(`| \`${mod}\` | ${b.requests} | ${b.inputTokens} | ${b.outputTokens} | ${b.reasoningTokens} | ${b.cacheReadTokens} | ${b.totalTokens} | $${b.costUsd.toFixed(5)} |`);
  }
  md.push('');
  return md;
}

export function formatHtmlReport(report: AuditReport, options?: HtmlReportOptions): string {
  return formatInteractiveHtmlReport(report, options);
}
