import type { CodexQualityReport, CodexQualitySample, QualityEvidence, QualityReferenceStats, ReportLocale } from './types.js';

// Web、导出与 Jenkins 共享口径。仅生成文本，由各渲染器按自己的输出格式转义。
export function codexQualityView(q: CodexQualityReport, locale: ReportLocale = 'zh') {
  const zh = locale === 'zh';
  const title = zh ? 'Codex 推理降智检测' : 'Codex reasoning quality';
  const tables: { columns: string[]; rows: string[][] }[] = [];
  if (q.skipped) {
    const reason = {
      harness: zh ? '需要 HTTP API，当前为本地 CLI' : 'Requires an HTTP API, local CLI selected',
      model: zh ? '仅对 GPT / Codex 模型发起探测' : 'Only GPT / Codex models are eligible',
      protocol: zh ? '所选协议不包含 Responses' : 'Responses protocol excluded',
    }[q.skipped];
    return { title, label: zh ? '已跳过' : 'Skipped', summary: (zh ? '已跳过 · ' : 'Skipped · ') + reason, notes: [], tables };
  }
  const labels = zh
    ? { normal: '正常', suspect: '疑似降智', degraded: '降智规则命中', unknown: '数据不足' }
    : { normal: 'Normal', suspect: 'Suspect', degraded: 'Degradation rule matched', unknown: 'Inconclusive' };
  const reasons: Record<QualityEvidence, string> = {
    reasoningTokens: zh ? '思考量高' : 'High reasoning tokens',
    reasoningRatio: zh ? '思考占比高' : 'High reasoning share',
    summaryChars: zh ? '摘要长' : 'Long summary',
    encryptedContentBytes: zh ? '密文长' : 'Large encrypted item',
    model_mismatch: zh ? '模型不符' : 'Model mismatch',
    wrong_answer: zh ? '答案不符或未解析' : 'Wrong or unparsed answer',
    missing_usage: zh ? '缺少用量明细' : 'Missing usage details',
    missing_model: zh ? '未返回模型' : 'Missing model ID',
    invalid_usage: zh ? '用量不一致' : 'Inconsistent usage',
    effort_mismatch: zh ? '推理档位不符' : 'Effort mismatch',
    http_403: 'HTTP 403',
  };
  const b = q.baseline;
  const azure = q.azureReference;
  const direct = q.openaiReference;
  // 旧报告按生成时的决策展示，不能因为前端更新而改变已归档的判定。
  const observed = q.observationRounds ?? [];
  const usable = q.samples.filter(s => s.outcome === 'completed');
  const passed = usable.filter(s => s.passed).length;
  const count = (v: CodexQualitySample['ruleVerdict']) =>
    q.ruleCounts?.[v] ?? q.samples.filter(s => s.ruleVerdict === v).length;
  const ruleSummary = [
    (zh ? '正常 ' : 'Normal ') + count('normal'),
    (zh ? '疑似 ' : 'Suspect ') + count('suspect'),
    (zh ? '命中 ' : 'Hits ') + count('degraded'),
    ...(count('unknown') ? [(zh ? '未判定 ' : 'Unknown ') + count('unknown')] : []),
  ].join(' · ');
  const coverage = [
    ...(direct ? ['OpenAI ' + direct.sampleCount + (zh ? ' 条直连参考' : ' direct samples')] : []),
    b ? (zh ? 'Codex 已覆盖' : 'Codex available') : (zh ? 'Codex 未覆盖' : 'No Codex baseline'),
    ...(azure ? ['Azure ' + azure.samples.length + (zh ? ' 条参考' : ' samples')] : []),
  ].join(' · ');
  // 不改变 sub-club 的单次疑似判定。只在异常原因唯一时标出具体指标，避免掩盖其他风险。
  const flagged = q.samples.filter(s => s.ruleVerdict === 'suspect' || s.ruleVerdict === 'degraded');
  const only = (key: QualityEvidence) => q.verdict === 'suspect' && flagged.length > 0 &&
    flagged.every(s => s.ruleVerdict === 'suspect' && s.evidence.length === 1 && s.evidence[0] === key);
  const decision = only('summaryChars') ? (zh ? '仅摘要超限，建议复测' : 'Long summary only, retest')
    : only('reasoningRatio') ? (zh ? '仅思考占比超限，建议复测' : 'High reasoning share only, retest')
    : labels[q.verdict];
  const label = decision + (observed.length
    ? (zh ? '（观察 ' + observed.length + ' 轮）' : ' (observation only: ' + observed.length + ')') : '');
  const modes = zh ? { random: '随机抽题', repeat: '同题复测', variant: '顺序轮换' }
    : { random: 'Random grids', repeat: 'Same grid', variant: 'Rotating grids' };
  const summary = [
    (zh ? '综合结论 · ' : 'Overall · ') + label, 'Responses · ' + q.effort,
    ...(q.questionMode ? [modes[q.questionMode]] : []),
    ...(q.detectedBy === 'fingerprint' ? [zh ? '指纹识别为 GPT' : 'GPT by fingerprint'] : []),
    (zh ? '已完成 ' : 'Completed ') + usable.length + '/' + q.plannedRounds,
    (zh ? '答对 ' : 'Correct ') + passed + '/' + usable.length,
  ].join(' · ');
  const fmt = (v?: number, scale = 1, unit = '') => v === undefined ? '—' : String(Number((v * scale).toFixed(2))) + unit;
  const pct = (n?: number) => fmt(n, 100, '%');
  const range = (r?: [number, number], f: (v: number) => string = v => fmt(v)) => r ? r.map(f).join('–') : '—';
  function p50(key: keyof CodexQualitySample, f: (n: number) => string = n => fmt(n), rows = usable) {
    const values = rows.map(s => s[key]).filter((n): n is number => typeof n === 'number').sort((a, b) => a - b);
    return values.length ? f(values[Math.ceil(values.length / 2) - 1]) + ' (' + values.length + ')' : '—';
  }
  function reference(stat: QualityReferenceStats['tpotMs'], scale = 1, unit = '') {
    if (stat.p50 == null || stat.p95 == null) return '—';
    return fmt(stat.p50, scale, unit) + ' / ' + fmt(stat.p95, scale, unit) + ' (' + stat.count + ')';
  }
  function directColumn(key: keyof QualityReferenceStats, scale = 1, unit = '') {
    return direct ? [reference(direct.overall[key], scale, unit)] : [];
  }
  const limit = q.limits;
  const notes = [
    (zh ? 'sub-club 逐轮规则 · ' : 'sub-club per-round rules · ') + ruleSummary,
    (zh ? '基线与样本 · ' : 'References · ') + coverage,
  ];
  if (observed.length) {
    notes.push(zh ? '第 ' + observed.join('、') + ' 轮仅作观察。答案和型号匹配，思考量与密文均有实测值且未超限。保留原始疑似和分数，汇总时按正常票计算。'
      : 'Observation only in rounds ' + observed.join(', ') + '. Answer and model match. Both reasoning tokens and encrypted bytes are within limits. Original warnings and scores remain visible. These rounds count as normal overall.');
  }
  for (const s of flagged) {
    if (s.ruleVerdict !== 'suspect' || s.evidence.length !== 1) continue;
    if (s.evidence[0] === 'summaryChars') {
      notes.push(zh
        ? '第 ' + s.round + ' 轮仅摘要长度超限，记录到 ' + s.summaryChars + ' 个字符，上限 ' + limit.summaryChars + '。摘要长度不能单独证明思考量异常。'
        : 'Round ' + s.round + ' exceeded only the summary limit (' + s.summaryChars + ' vs ' + limit.summaryChars + ' characters). Length alone does not establish excess reasoning.');
    } else if (s.evidence[0] === 'reasoningRatio' && s.outputTokens !== undefined && s.reasoningTokens !== undefined) {
      const split = s.reasoningTokens + '/' + s.outputTokens + ' = ' + pct(s.reasoningRatio);
      const rest = s.outputTokens - s.reasoningTokens;
      notes.push(zh
        ? '第 ' + s.round + ' 轮仅思考占比超限，' + split + '，上限 ' + pct(limit.reasoningRatio) + '。非思考输出为 ' + rest + ' token，输出较短会抬高占比。'
        : 'Round ' + s.round + ' exceeded only the reasoning share limit (' + split + ', limit ' + pct(limit.reasoningRatio) + '). Short non-reasoning output (' + rest + ' tokens) can raise this share.');
    }
  }
  notes.push(
    zh ? '单项超限为疑似。两项及以上超限、模型不符或答案错误即命中。超过计划轮数一半命中才汇总为降智。其余异常建议复测。'
      : 'A single excess is suspect. Two excesses, a wrong answer or a model mismatch trigger the rule. A majority of planned rounds is required for an overall hit.',
    (zh ? '仅依据本次采样判定。参考数据与 TPOT 不参与判定，检测不参与综合评分。规则来源 · '
      : 'Only this run determines the verdict. Reference data and TPOT are for context. No grading weight. Rules · ') + q.source,
  );
  if (b) notes.push((zh ? 'Codex 历史范围约值 · ' : 'Approximate Codex ranges · ') + b.model + ' · ' + b.source);
  const medians = { reasoning: p50('reasoningTokens'), ratio: p50('reasoningRatio', pct), tpot: p50('tpotMs') };
  tables.push({
    columns: [
      ...(zh ? ['指标', '本次 P50 (n)', '规则上限'] : ['Metric', 'P50 (n)', 'Limit']),
      ...(direct ? [zh ? 'OpenAI 直连 P50 / P95 (n)' : 'OpenAI direct P50 / P95 (n)'] : []),
      ...(zh ? ['Codex 历史正常', 'Codex 历史降智'] : ['Codex normal', 'Codex degraded']),
    ],
    rows: [
      [zh ? '思考 token' : 'Reasoning tokens', medians.reasoning, fmt(limit.reasoningTokens),
        ...directColumn('reasoningTokens'), range(b?.normal.reasoningTokens), range(b?.degraded.reasoningTokens)],
      [zh ? '思考占比' : 'Reasoning share', medians.ratio, pct(limit.reasoningRatio),
        ...directColumn('reasoningRatioPct', 1, '%'), range(b?.normal.reasoningRatio, pct), range(b?.degraded.reasoningRatio, pct)],
      [zh ? '摘要字符数' : 'Summary chars', p50('summaryChars'), fmt(limit.summaryChars),
        ...directColumn('summaryChars'), range(b?.normal.summaryChars), range(b?.degraded.summaryChars)],
      [zh ? '加密内容' : 'Encrypted size', p50('encryptedContentBytes', n => fmt(n, 1, ' B')), fmt(limit.encryptedContentBytes, 1, ' B'),
        ...directColumn('encryptedContentBytes', 1, ' B'), range(b?.normal.encryptedKB, n => fmt(n, 1, ' KB')), range(b?.degraded.encryptedKB, n => fmt(n, 1, ' KB'))],
      [zh ? '总耗时 (s)' : 'Total (s)', p50('latencyMs', n => fmt(n, .001)), '—',
        ...directColumn('latencyMs', .001), range(b?.normal.latencySeconds), range(b?.degraded.latencySeconds)],
      ['TTFT (ms)', p50('ttftMs'), '—', ...directColumn('ttftMs'), '—', '—'],
      ['TPOT (ms/tok)', medians.tpot, '—', ...directColumn('tpotMs'), '—', '—'],
    ],
  });
  tables.push({
    columns: zh ? ['轮次 / 题号', '返回模型', '答案 / 预期', '思考 / 输出', '占比', '摘要 / 密文 B', 'TPOT ms/tok', '规则与证据']
      : ['Round / Grid', 'Reported model', 'Answer / Key', 'Reasoning / Out', 'Share', 'Chars / Bytes', 'TPOT ms/tok', 'Rule and evidence'],
    rows: q.samples.map(s => {
      const basis = s.tpotBasis === 'buffered_unreliable' ? (zh ? '缓冲' : 'Buffered')
        : s.tpotBasis === 'non_stream' ? (zh ? '非流式' : 'Non-stream')
        : s.tpotBasis === 'estimated_tokens' ? (zh ? '估算' : 'Est.') : '';
      const status = [observed.includes(s.round) ? (zh ? '仅观察' : 'Observation only') : '',
        labels[s.ruleVerdict], s.score !== undefined ? s.score + '/100' : '',
        s.outcome === 'completed' ? '' : [s.httpStatus || '', s.outcome].join(' ').trim(),
        ...s.evidence.filter(e => e !== 'http_403').map(e => reasons[e])].filter(Boolean).join(' · ');
      return [
        s.round + ' / ' + s.question.replace('P2_grid_dp-', '#'), s.reportedModel ?? '—',
        (s.actualAnswer ?? '—') + ' / ' + s.expectedAnswer, fmt(s.reasoningTokens) + ' / ' + fmt(s.outputTokens),
        pct(s.reasoningRatio), fmt(s.summaryChars) + ' / ' + fmt(s.encryptedContentBytes),
        [fmt(s.tpotMs), basis].filter(Boolean).join(' '), status,
      ];
    }),
  });
  if (direct) {
    tables.push({
      columns: zh ? ['OpenAI 直连 · 题号', '本次思考 P50', '参考思考 P50 / P95', '本次密文 B P50', '参考密文 B P50 / P95', '本次 TPOT P50', '参考 TPOT P50 / P95']
        : ['OpenAI direct · Grid', 'Reasoning P50', 'Ref. tokens P50 / P95', 'Bytes P50', 'Ref. bytes P50 / P95', 'TPOT P50', 'Ref. TPOT P50 / P95'],
      rows: Object.entries(direct.byQuestion).map(([question, stats]) => {
        const current = usable.filter(s => s.question === question);
        return [question.replace('P2_grid_dp-', '#'),
          p50('reasoningTokens', undefined, current), reference(stats.reasoningTokens),
          p50('encryptedContentBytes', undefined, current), reference(stats.encryptedContentBytes),
          p50('tpotMs', undefined, current), reference(stats.tpotMs)];
      }),
    });
    notes.push(direct.source + ' · ' + direct.model + ' · ' + direct.date + ' · ' + direct.effort +
      (zh ? '。按请求型号和题号对照。括号内为有效样本数，缺测不补零。TPOT 单位为 ms/token，受网络和输出长度影响。'
        : '. Matched by requested model and grid. Counts exclude missing values. TPOT (ms/token) depends on network and output length.'));
  }
  if (azure) {
    const grid = azure.question.replace('P2_grid_dp-', '#');
    tables.push({
      columns: zh ? ['Azure 参考 · 题 ' + grid, '思考 / 输出', '占比', '摘要 / 密文 B', '耗时 (s)', 'TTFT (ms)', 'TPOT ms/tok']
        : ['Azure reference · Grid ' + grid, 'Reasoning / Out', 'Share', 'Chars / Bytes', 'Time (s)', 'TTFT (ms)', 'TPOT ms/tok'],
      rows: azure.samples.map((s, i) => [
        String(i + 1), s.reasoningTokens + ' / ' + s.outputTokens, pct(s.reasoningTokens / s.outputTokens),
        s.summaryChars + ' / ' + s.encryptedContentBytes, fmt(s.latencyMs, .001), fmt(s.ttftMs), fmt(s.tpotMs),
      ]),
    });
    notes.push(azure.source + ' · ' + azure.date + ' · ' + azure.effort +
      (zh ? '。来源由使用者确认，仅采集题 ' + grid + '，尚未标定 Azure 阈值。'
        : '. User-confirmed source, grid ' + grid + ' only. No Azure-specific thresholds are calibrated.'));
  }
  return { title, label, summary, notes, tables, medians, ruleSummary, coverage };
}
