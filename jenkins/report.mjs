import { readFileSync } from 'node:fs';

export const archiveCss = readFileSync(new URL('./report.css', import.meta.url), 'utf8');

// jobs.mjs embeds this self-contained function into each audit's Node runner.
// Jenkins sandboxes artifact pages. Keep the original interactive document for
// downloads and render the same sanitized results as native HTML inside noscript.
export function formatArchiveReport(report, interactiveHtml, comparison = '', qualityViews = [], overview = '') {
  const instant = report.preset === 'instant';
  const qualityOnly = report.codexQualityOnly === true;
  const esc = value => String(value ?? '—').replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const num = (value, unit = '') => Number.isFinite(value)
    ? value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + unit : '—';
  const pct = v => num(v, '%');
  const time = v => num(v, ' ms');
  const list = items => items?.length ? `<ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const paragraph = text => text ? `<p>${esc(text)}</p>` : '';
  const fold = (label, body) => body ? `<details><summary>${esc(label)}</summary><div class="body">${body}</div></details>` : '';
  // Table cells and labels always contain text, including diagnostics supplied by a gateway.
  function table(labels, rows) {
    if (!rows?.length) return '';
    return `<div class="scroll"><table><thead><tr>${labels.map(x => `<th scope="col">${esc(x)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(row => `<tr>${row.map(x => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const probes = items => table(['检测项', '结果', '耗时', '诊断与未通过的断言'], items?.map(p => [
    p.name, p.status, time(p.latencyMs), [p.diagnostic, ...(p.assertions ?? []).filter(a => !a.passed)
      .map(a => `${a.name} · 预期 ${a.expected} · 实际 ${a.actual}`)].filter(Boolean).join('\n'),
  ]));
  function usage(u) {
    if (!u) return '';
    return table(['模块', '请求数', '输入', '输出', '推理', '缓存读取', '总 Token'],
      Object.entries(u.byModule ?? {}).map(([name, v]) => [name, v.requests, num(v.inputTokens),
        num(v.outputTokens), num(v.reasoningTokens), num(v.cacheReadTokens), num(v.totalTokens)])) +
      list(u.billingAudit?.warnings);
  }
  function capability(c) {
    if (!c) return '';
    const score = c.overallScore == null ? '未取得有效评分' : num(c.overallScore, ' / 100');
    if (c.selection?.reason) return paragraph(c.selection.reason);
    const exec = c.execution;
    const rounds = Array.from({ length: c.plannedRounds ?? c.sessionCount ?? 0 }, (_, i) => '第 ' + (i + 1) + ' 轮');
    const groups = c.taskAggregates ?? [];
    const details = instant ? '' : table(['逐轮得分', ...rounds, '均分', '通过率', '推理检出率'],
      groups.map(g => [g.name, ...(g.roundScores ?? []).map(n => num(n)), num(g.meanScore), pct(g.passRatePct), pct(g.reasoningRatePct)])) +
      fold('逐题得分 · 横线表示未计分', table(['题目', ...rounds], groups.flatMap(g =>
        (g.questions ?? []).map(q => [g.name + ' · ' + q.id, ...(q.roundScores ?? []).map(n => num(n))]))));
    return fold(`能力评测 · ${score}`,
      paragraph(`${c.suiteName} · 可判分 ${c.validCount ?? c.totalCount} / ${c.plannedCount ?? c.totalCount} 组`) +
      paragraph([exec?.harness, c.protocolUsed, exec?.effort, exec?.error].filter(Boolean).join(' · ')) +
      paragraph(c.benchmarkComparison?.positionSummary) +
      (c.sessions?.length > 1 ? paragraph('各轮得分 ' + c.sessions.map(s => num(s.score)).join(' / ') +
        ' · 完整轮次 ' + num(c.completeSessionCount) + ' · 未达标率 ' + pct(c.degradationProbabilityPct)) : '') +
      details +
      table(['能力维度', '得分', '权重'], c.pillarScores?.map(p => [p.label, num(p.score), pct(p.weight)])) +
      table(['轮次', '任务', '得分', '结果', '诊断'], c.tasks?.map(t => [
        t.sessionIndex, t.name, num(t.score), t.score == null ? t.outcome : t.passed ? '通过' : '未通过',
        t.attempts?.findLast(a => a.error)?.error ?? t.diagnostic,
      ])) + list(c.degradationFlags));
  }
  function model(m, i) {
    const q = qualityViews[i];
    const quality = q ? fold(q.title, paragraph(q.summary) + q.tables.map(t => table(t.columns, t.rows)).join('') + list(q.notes)) : '';
    const { authenticity: a, protocolSummary: p, performance: perf, stability: st, boundary: b } = m;
    const highlight = report.diagnosis?.modelHighlights?.find(h => h.model === m.model);
    const score = a?.antiDegradation?.overallScore;
    const votes = a?.fingerprintSummary;
    const identity = (votes ? paragraph('指纹票数 · Dubias ' + votes.dubiasVotes + '/' + votes.plannedRounds +
      ' · ModelTrace ' + votes.modelTraceVotes + '/' + votes.plannedRounds) : '') + paragraph(a?.summary) + list(a?.reasons) + list(a?.warnings) +
      table(['轮次', '有效样本', 'Dubias 预测', 'ModelTrace 接受模型'], a?.fingerprintSummary?.rounds?.map(r =>
        [r.round, r.acceptedCount, r.dubias?.predictionName, r.modelTraceOpenSet?.acceptedModel])) +
      paragraph(a?.promptInjection?.summary) + paragraph(a?.forensics?.signatureIntegrityDetail);
    const protocols = (p?.surfaces ?? []).map(s =>
      fold(`${s.label} · ${s.availability?.status === 'unknown' ? '未确认' : s.passed + ' / ' + s.total + ' 项通过'}`,
        (s.availability ? paragraph(`接口 ${s.availability.endpointStatus} · 文本 ${s.availability.textStatus} · SSE ${s.availability.streamStatus}`) : '') +
        probes(s.probes))).join('') +
      list(p?.multimodalMatrix?.warnings);
    const performance = perf ? table(['指标', '均值', 'P50', 'P95', '最小值', '最大值'], [
      ['首字节 (ms)', perf.ttfbMs], ['首 Token (ms)', perf.ttftMs], ['每 Token (ms)', perf.tpotMs],
      ['输出速度 (tok/s)', perf.tokensPerSecond], ['总延迟 (ms)', perf.totalLatencyMs],
    ].map(([label, v]) => [label, ...[v?.mean, v?.p50, v?.p95, v?.min, v?.max].map(x => num(x))])) : '';
    const stability = st ? paragraph(`可用率 ${pct(st.availabilityPct)} · ${st.successCount} / ${st.totalRequests} 次成功 · 限流 ${st.rateLimitCount} 次 · 超时 ${st.timeoutCount} 次`) +
      table(['请求', '阶段', 'HTTP', '首 Token', '总延迟', '输出 tok/s'], st.probes?.map(x =>
        [x.index, x.phase, x.httpStatus, time(x.ttftMs), time(x.totalMs), num(x.tokensPerSecond)])) + list(st.warnings) : '';
    return `<article id="model-${i}">
      <div class="heading"><h3>${esc(m.model)}</h3><strong>${qualityOnly ? esc(q?.label) : m.overallScore == null ? '未评分' : esc(m.overallGrade) + ' · ' + num(m.overallScore) + ' / 100'}</strong></div>
      ${paragraph(highlight?.summary)}
      ${a?.antiDegradation && score == null && !a.antiDegradation.selection?.reason ? '<p class="notice">能力评测缺少有效样本。展开能力评测查看失败原因。</p>' : ''}
      ${fold('真实性与指纹', identity)}${quality}${capability(a?.antiDegradation)}
      ${fold('协议兼容性 · ' + pct(p?.overallCompatibilityScore), protocols)}
      ${fold('性能与稳定性', performance + stability)}
      ${fold('边界与长上下文', probes(b?.probes) + list(b?.warnings))}
      ${fold('用量与计费 · ' + num(m.usage?.totalTokens, ' tokens'), usage(m.usage))}
      <a class="back" href="#comparison">返回模型对比 ↑</a></article>`;
  }
  const { models, diagnosis: d, discovery, totalUsage } = report;
  const summary = models.map((m, i) => {
    if (qualityOnly) {
      const q = qualityViews[i];
      return `<tr><th scope="row"><a href="#model-${i}">${esc(m.model)}</a></th>
        <td>${esc(q?.label)}</td><td>${esc(q?.ruleSummary)}</td><td>${esc(q?.coverage)}</td>
        <td>${esc(q?.medians?.reasoning)}</td>
        <td>${esc(q?.medians?.ratio)}</td><td>${esc(q?.medians?.tpot)}</td></tr>`;
    }
    const c = m.authenticity?.antiDegradation;
    return `<tr><th scope="row"><a href="#model-${i}">${esc(m.model)}</a></th>
      <td><strong>${qualityOnly ? esc(q?.label) : m.overallScore == null ? '未评分' : esc(m.overallGrade) + ' · ' + num(m.overallScore)}</strong></td>
      <td>${esc(m.authenticity?.overallVerdict)}${qualityViews[i] ? '<br>Codex · ' + esc(qualityViews[i].label) : ''}</td>
      <td>${c?.selection?.reason ? '无匹配题' : c && c.overallScore == null ? '<span class="missing">缺少评分</span>' : num(c?.overallScore)}</td>
      <td>${esc(c?.execution?.harness)}</td>
      ${instant ? '' : `<td>${pct(m.protocolSummary?.overallCompatibilityScore)}</td><td>${time(m.performance?.ttftMs?.p50)}</td>
      <td>${num(m.performance?.tokensPerSecond?.mean)}</td><td>${pct(m.stability?.availabilityPct)}</td>`}</tr>`;
  }).join('');
  const issues = d?.issues?.map(x => fold(`${x.severity} · ${x.model} · ${x.title}`,
    paragraph(x.rootCause) + paragraph(x.impact) + paragraph(x.recommendation))).join('');
  const catalog = table(['模型 ID', '名称', '系列'], discovery?.models?.map(m => [m.id, m.displayName, m.family]));
  const content = `<noscript>
    <link rel="stylesheet" href="audit.css">
    <div class="report">
      <header><div class="brandline">ModelCheck <span>${qualityOnly ? 'gpt-quality' : esc(report.preset)}</span></div>
        <h1>${qualityOnly ? 'GPT 降智检测' : instant ? '极速评测报告' : '模型质量审计报告'}</h1>
        <p class="endpoint">Base URL <code>${esc(report.baseUrl)}</code></p>
        <p>${esc(report.id)} · ${esc(report.createdAt)}</p>
        <div class="metrics"><span>已测 <b>${models.length}</b> 个模型</span>
          <span>耗时 <b>${num(report.durationMs / 1000)}</b> 秒</span>
          <span>用量 <b>${num(totalUsage?.totalTokens)}</b> tokens</span></div>
        ${overview}
      </header>
      <section id="comparison"><h2>模型对比</h2><div class="scroll"><table>
        <thead><tr><th>模型</th>${qualityOnly
          ? '<th>综合结论</th><th>逐轮规则</th><th>基线与样本</th><th>思考 token P50</th><th>思考占比 P50</th><th>TPOT P50 (ms/tok)</th>'
          : `<th>${instant ? '指纹可信指数' : '综合评分'}</th><th>真实性</th><th>${instant ? '区分题得分' : '能力评分'}</th><th>作答工具</th>
        ${instant ? '' : '<th>兼容性</th><th>首 Token P50</th><th>平均 tok/s</th><th>可用率</th>'}`}</tr></thead><tbody>${summary}</tbody></table></div></section>
      ${comparison}
      <section><h2>检测摘要</h2>${paragraph(d?.executiveSummary)}${list(d?.summaryPoints)}
        ${fold('诊断与建议', list(d?.keyRecommendations) + (issues ?? ''))}
        ${fold('网关公共接口', probes(report.auxiliaryProbes))}${fold('模型目录', catalog)}
        ${fold('总用量与计费', usage(totalUsage))}</section>
      <h2>模型详情</h2>${models.map(model).join('')}
      <footer><a href="audit.json">完整 JSON</a><a href="audit.md">Markdown</a><a href="digest.json">诊断摘要</a></footer>
    </div>
  </noscript>`;
  const placeholder = /<noscript>[\s\S]*?<\/noscript>/;
  if (!placeholder.test(interactiveHtml)) throw new Error('HTML 报告模板缺少 noscript 区域。');
  return interactiveHtml.replace(placeholder, () => content);
}
