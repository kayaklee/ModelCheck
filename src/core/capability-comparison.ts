import type { AntiDegradationCapabilityTier, AuditReport, ReportLocale } from './types.js';
import { EMPIRICAL_REFERENCE_ANCHORS } from './intelligence/references.js';

function escape(value: unknown): string {
  return String(value ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

/** Summarize only this run. The audit grade and historical anchors never contribute. */
export function formatCapabilityOverview(report: AuditReport, locale: ReportLocale): string {
  const zh = locale === 'zh';
  const instant = report.preset === 'instant';
  const models = report.models;
  const runs = models.flatMap(m => m.authenticity?.antiDegradation ?? []);
  if (!runs.length) return '';
  const metric = (label: string, value: string | number, unit = '') =>
    `<div><span>${escape(label)}</span><b class="mono">${escape(value)}${unit ? ` <small>${escape(unit)}</small>` : ''}</b></div>`;
  const ratio = (n: number, total: number) => `${n} / ${total}`;
  const items: string[] = [];
  if (models.length === 1) {
    const d = runs[0];
    const valid = d.validCount ?? d.totalCount;
    const planned = d.plannedCount ?? d.totalCount;
    const missing = zh ? '未评分' : 'Not scored';
    if (instant) {
      items.push(metric(zh ? '区分题答对数' : 'Screening items correct',
        d.selection?.reason ? (zh ? '未选题' : 'No items') : valid ? ratio(d.passedCount, valid) : missing));
      if (planned) items.push(metric(zh ? '有效题数' : 'Items graded', ratio(valid, planned)));
      if (d.selection?.reason) items.push(metric(zh ? '原因' : 'Reason', d.selection.reason));
    } else {
      items.push(metric(zh ? '做题得分' : 'Capability score', d.overallScore ?? missing, d.overallScore == null ? '' : '/ 100'));
      if (d.sessions?.length > 1) {
        items.push(metric(zh ? '各轮得分' : 'Round scores', d.sessions.map(s => s.score ?? '—').join(' · ')));
      }
      if (valid) items.push(metric(zh ? '通过题组' : 'Groups passed', ratio(d.passedCount, valid)));
      if (planned) items.push(metric(zh ? '有效题组' : 'Groups graded', ratio(valid, planned)));
    }
    if (d.execution?.harness) items.push(metric(zh ? '作答工具' : 'Agent', d.execution.harness));
  } else if (instant) {
    // Different models can receive different items. Do not average their scores.
    const graded = runs.filter(d => (d.validCount ?? d.totalCount) > 0);
    items.push(metric(zh ? '区分题已评分模型' : 'Models with graded items', ratio(graded.length, models.length)));
    if (graded.length) items.push(metric(zh ? '答对题数' : 'Correct items', ratio(
      graded.reduce((n, d) => n + d.passedCount, 0), graded.reduce((n, d) => n + (d.validCount ?? d.totalCount), 0))));
  } else {
    const scores = runs.flatMap(d => d.overallScore == null ? [] : [d.overallScore]);
    const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    items.push(metric(zh ? '平均做题得分' : 'Mean capability score',
      mean === null ? (zh ? '未评分' : 'Not scored') : +mean.toFixed(1), mean === null ? '' : '/ 100'));
    items.push(metric(zh ? '已评分模型' : 'Models scored', ratio(scores.length, models.length)));
    if (scores.length > 1) items.push(metric(zh ? '得分范围' : 'Score range', Math.min(...scores) + ' – ' + Math.max(...scores)));
  }
  const link = instant ? (zh ? '逐题对比' : 'Compare items') : (zh ? '能力对比' : 'Compare scores');
  return `<aside class="capability-overview">${items.join('')}<a class="no-print" href="#capability-comparison">${link} ↓</a></aside>`;
}

/** Shared, script-free markup for offline HTML, print and the Jenkins artifact sandbox. */
export function formatCapabilityComparison(report: AuditReport, locale: ReportLocale): string {
  const zh = locale === 'zh';
  const runs = report.models.flatMap(m => {
    const d = m.authenticity?.antiDegradation;
    return d ? [{ model: m.model, d }] : [];
  });
  if (!runs.length) return '';
  const section = (title: string, note: string, headers: string[], rows: { cells: unknown[]; measured?: boolean }[],
    id = 'capability-comparison') =>
    `<section id="${id}" class="section"><div class="card">
      <h2 class="section-title">${escape(title)}</h2><p class="small muted">${escape(note)}</p>
      <div class="table-wrap scroll"><table class="ability-grid"><thead><tr>${headers.map(h =>
        `<th scope="col">${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r =>
        `<tr${r.measured ? ' class="measured"' : ''}>${r.cells.map(c => `<td>${escape(c)}</td>`).join('')}</tr>`
      ).join('')}</tbody></table></div></div></section>`;

  if (report.preset === 'instant') {
    const rows = runs.flatMap(({ model, d }) => {
      const plan = d.selection;
      if (!plan?.questions.length) return [{ cells: [model, plan?.baselineModel, plan?.reason, null, null, null] }];
      return plan.questions.map(q => {
        const task = d.tasks.find(t => t.id === q.id);
        const score = task?.score == null ? null : task.passed ? (zh ? '答对' : 'Correct') : (zh ? '未答对' : 'Incorrect');
        return { cells: [model, plan.baselineModel, q.id, score, q.target.correct + '/' + q.target.valid,
          q.controls.map(c => c.model + '  ' + c.correct + '/' + c.valid).join('\n')] };
      });
    });
    return section(zh ? '极速评测 · 逐题对比' : 'Instant screening by item',
      zh ? '历史数据为答对次数 / 有效次数。目标正确率 ≥75%，低档对照 ≤50%，至少相差 40 个百分点。每题仅测一次，各型号题目可能不同，不作综合定档。'
        : 'Historical hits / valid answers. Target ≥75%, lower tiers ≤50%, gap ≥40 percentage points. One run per item. Items differ by model and do not establish a tier.',
      zh ? ['被测模型', '匹配基线', '题目', '本次', '目标历史', '低档模型历史'] :
        ['Tested model', 'Baseline', 'Item', 'Result', 'Target history', 'Lower-tier history'], rows);
  }

  const preset = report.preset;
  const tier = (t?: AntiDegradationCapabilityTier) => t && (zh
    ? { frontier: '旗舰', strong: '强力', lightweight: '轻量', degraded_or_weak: '基础' }
    : { frontier: 'Frontier', strong: 'Strong', lightweight: 'Light', degraded_or_weak: 'Basic' })[t];
  const columns = [
    ['parametric_knowledge', 'SimpleQA'], ['graduate_reasoning', 'SuperGPQA'], ['semantic_pragmatic', 'BBEH'],
    ['fluid_spatial', 'ARC + U1'], ['algorithmic_coding', 'LCB + T7'], ['dynamic_anti_degradation', 'Dynamic'],
  ].filter((_, i) => preset === 'standard' ? i < 5 : preset === 'quick' ? i < 3 || i === 5 : true);
  // Keep historical reports on their original scale. Add known dimensions only to identical references.
  const known = EMPIRICAL_REFERENCE_ANCHORS[preset] ?? [];
  const saved = runs.find(r => r.d.benchmarkComparison?.presetBasis === preset)?.d.benchmarkComparison?.anchors;
  const refs = saved?.length ? saved : known;
  const rows = runs.map(({ model, d }) => {
    const nearest = d.benchmarkComparison?.closestAnchors?.[0];
    const delta = nearest && d.overallScore != null ? d.overallScore - nearest.score : undefined;
    const note = delta == null ? d.execution?.error ?? (d.overallScore != null ? null : zh ? '数据不足' : 'Insufficient data')
      : nearest!.model + '  ' + (delta > 0 ? '+' : '') + delta.toFixed(1);
    return { measured: true, score: d.overallScore, cells: [
      zh ? '本次' : 'Test', model, d.overallScore, tier(d.capabilityTier),
      ...columns.map(([key]) => d.pillarScores?.find(p => p.pillar === key)?.score), note,
    ] };
  });
  for (const r of refs) {
    const dims = r.dimensions ?? known.find(k => k.model === r.model && k.score === r.score)?.dimensions;
    rows.push({ measured: false, score: r.score, cells: [
      zh ? '参考' : 'Ref', r.model, r.score, tier(r.tier), ...columns.map((_, i) => dims?.[i]), r.note,
    ] });
  }
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const suite = { standard: 'Golden-12', quick: 'Fast-6', deep: 'Balanced-14 + Dynamic v4' }[preset];
  const comparison = section((zh ? '能力评测对比表 · ' : 'Capability comparison · ') + suite,
    zh ? '高亮行是本次实测。分差为本次得分减去最接近的同套题参考分。横线表示数据缺失。历史标定条件有差异，分差不能单独证明换模。'
      : 'Highlighted rows show this run. Differences are relative to the nearest same-suite reference. Dashes indicate missing data. Calibration conditions vary. Scores alone cannot establish substitution.',
    [zh ? '来源' : 'Source', zh ? '模型' : 'Model', zh ? '总分' : 'Score', zh ? '档位' : 'Tier',
      ...columns.map(([, label]) => label), zh ? '最近参考与分差 / 备注' : 'Closest & gap / notes'], rows);
  const extra = report.supplements;
  if (!extra?.length) return comparison;
  const balances = extra.every(s => s.kind === 'balance');
  const summary = section(zh ? '补测记录' : 'Retests',
    balances ? (zh ? '仅补测余额不足的请求，保留原有作答。' : 'Only balance rejections were retried. Previous answers were preserved.')
      : (zh ? '仅补测未计分的题组，合并参考分不参与排名。' : 'Only ungraded tasks were retried. Combined scores are excluded from ranking.'),
    [zh ? '模型' : 'Model', zh ? '初测有效组' : 'Graded before', zh ? '补测后有效组' : 'Graded after',
      ...(balances ? (zh ? ['原余额拒绝', '仍未计分'] : ['Rejected', 'Still blocked'])
        : (zh ? ['合并参考分', '各轮得分'] : ['Combined score', 'Rounds'])),
      zh ? '新增 Token' : 'Extra tokens', zh ? '新增估算 USD' : 'Extra USD'],
    extra.map(s => ({ cells: [s.model, s.before, s.after,
      ...(balances ? [s.rejected, s.missing] : [s.score, s.rounds?.map(n => n ?? '—').join(' / ')]),
      s.used, s.cost?.toFixed(3)] })), 'additional-results');
  const tasks = extra.flatMap(s => (s.tasks ?? []).map(t => ({
    cells: [s.model, t.name, t.round, t.first, t.end, t.seconds, t.score],
  })));
  return comparison + summary + (tasks.length ? section(zh ? '补测详情' : 'Retest details', '',
    zh ? ['模型', '题组', '轮次', '初测结果', '补测结果', '耗时（秒）', '分数']
      : ['Model', 'Task', 'Round', 'Initial', 'Retest', 'Seconds', 'Score'], tasks, 'retest-details') : '');
}
