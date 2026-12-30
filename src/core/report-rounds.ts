import type { AuthenticityReport } from './types.js';

export const roundReportCss = `
.mc-rounds {padding:12px 8px;container-type:inline-size}
.mc-rounds .mc-panel {
  --mc-bg:light-dark(#f7f9fd,#141c2a);--mc-ink:light-dark(#172136,#eef3ff);
  --mc-sub:light-dark(#576984,#afbdd2);--mc-line:light-dark(#dce3ef,#2b394e);
  --mc-tile:light-dark(#fff,#1d283a);--mc-shadow:light-dark(#2638581f,#060b1559);
  --mc-low:light-dark(#c63d48,#ff8793);--mc-mid:light-dark(#ac610b,#fbbb64);
  --mc-strong:light-dark(#2b65ce,#83b0ff);--mc-high:light-dark(#12815d,#57d8ad);
  --mc-mono:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;
  --mc-lift:2px;--mc-radius:8px;--mc-tint:6%;
  background:var(--mc-bg);color:var(--mc-ink);border:1px solid var(--mc-line);
  border-radius:15px;padding:20px 18px;font:14px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  font-variant-numeric:tabular-nums;
}
.mc-rounds .mc-panel * {box-sizing:border-box}
.mc-rounds .mc-red {--mc-color:var(--mc-low)}
.mc-rounds .mc-amber {--mc-color:var(--mc-mid)}
.mc-rounds .mc-blue {--mc-color:var(--mc-strong)}
.mc-rounds .mc-green {--mc-color:var(--mc-high)}
.mc-rounds .mc-title {display:flex;gap:20px;align-items:center;flex-wrap:wrap}
.mc-rounds .mc-result {display:flex;align-items:baseline;gap:7px;font:14px var(--mc-mono);color:var(--mc-sub)}
.mc-rounds .mc-result b {font:bold 42px/1 var(--mc-mono);letter-spacing:-2px;color:var(--mc-color)}
.mc-rounds .mc-summary strong {font-size:15px;letter-spacing:.1px}
.mc-rounds .mc-summary span {margin-left:10px;color:var(--mc-sub);font-size:12px}
.mc-rounds .mc-summary p {margin:3px 0 0;font-size:13px}
.mc-rounds .mc-axis {position:relative;height:78px;margin:18px 2px 0}
.mc-rounds .mc-track {position:absolute;top:36px;left:0;right:0;height:10px;display:grid;grid-template-columns:38fr 17fr 15fr 30fr;overflow:hidden;border-radius:8px}
.mc-rounds .mc-track i {background:color-mix(in srgb,var(--mc-color) 39%,var(--mc-bg))}
.mc-rounds .mc-ticks {display:grid;position:absolute;top:54px;width:100%;grid-template-columns:0 38fr 0 17fr 0 15fr 0 30fr 0;align-items:center;color:var(--mc-sub);font:11px/1.4 var(--mc-mono);pointer-events:none}
.mc-rounds .mc-ticks span {justify-self:center}
.mc-rounds .mc-ticks span:first-child {justify-self:start}
.mc-rounds .mc-ticks span:last-child {justify-self:end}
.mc-rounds .mc-ticks b {text-align:center;font:12px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
.mc-rounds .mc-marks {position:absolute;inset:0 0 16px}
.mc-rounds .mc-panel button {font:inherit;background:transparent;margin:0;padding:0;border:0;color:inherit;appearance:none;cursor:pointer;touch-action:manipulation}
.mc-rounds .mc-panel button:focus-visible {outline:2px solid var(--mc-color);outline-offset:3px}
.mc-rounds .mc-marks button {position:absolute;height:100%;top:0}
.mc-rounds .mc-marker {position:absolute;top:41px;left:var(--mc-x);width:0;height:0}
.mc-rounds .mc-dot {display:block;width:9px;height:9px;flex-shrink:0;border-radius:50%;background:var(--mc-color)}
.mc-rounds .mc-marker .mc-dot {position:absolute;left:0;top:0;transform:translate(-50%,-50%);box-shadow:0 0 0 2px var(--mc-bg);transition:transform .16s ease,box-shadow .16s ease}
.mc-rounds .mc-mark.mc-now .mc-dot {transform:translate(-50%,-50%) rotate(45deg);width:12px;height:12px}
.mc-rounds .mc-now .mc-dot {border-radius:2px}
.mc-rounds .mc-mark.mc-active {z-index:2}
.mc-rounds .mc-mark.mc-active .mc-dot {transform:translate(-50%,-50%) scale(1.3);box-shadow:0 0 0 1.7px var(--mc-bg),0 0 0 3px var(--mc-color)}
.mc-rounds .mc-mark.mc-active.mc-now .mc-dot {transform:translate(-50%,-50%) rotate(45deg) scale(1.17)}
.mc-rounds .mc-value {position:absolute;white-space:nowrap;left:0;bottom:15px;transform:translateX(-50%);opacity:0;color:var(--mc-color);border-radius:6px;font:700 12px/21px var(--mc-mono);padding:0 7px;background:color-mix(in srgb,var(--mc-color) 11%,var(--mc-bg));pointer-events:none}
.mc-rounds .mc-value:after {content:"";position:absolute;left:50%;width:1.5px;height:8px;bottom:-8px;background:var(--mc-color);transform:translateX(-50%)}
.mc-rounds .mc-mark.mc-active .mc-value,.mc-rounds .mc-mark.mc-now .mc-value {opacity:1}
.mc-rounds .mc-mark.mc-now .mc-value {background:var(--mc-color);color:var(--mc-tile);font-family:inherit;font-weight:650}
.mc-rounds .mc-models {margin-top:13px;border-top:1px solid var(--mc-line);padding-top:14px}
.mc-rounds .mc-row {display:flex;flex-wrap:wrap;gap:7px 12px;align-items:center;justify-content:space-between;margin-bottom:12px}
.mc-rounds .mc-label {font-size:13px;font-weight:650}
.mc-rounds .mc-label small {color:var(--mc-sub);font-weight:400;font-size:12px;margin-left:9px}
.mc-rounds .mc-compare {display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:12px}
.mc-rounds .mc-state {color:var(--mc-sub)}
.mc-rounds .mc-name {font:600 12px var(--mc-mono);color:var(--mc-color)}
.mc-rounds .mc-delta {font-weight:550}
.mc-rounds .mc-list {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}
.mc-rounds .mc-list button {display:flex;align-items:center;gap:8px;min-height:40px;padding:8px 10px;border-radius:var(--mc-radius);text-align:left;background:color-mix(in srgb,var(--mc-color) var(--mc-tint),var(--mc-tile));border:1px solid color-mix(in srgb,var(--mc-color) 24%,var(--mc-tile));transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease,background-color .16s ease}
.mc-rounds .mc-list .mc-text {font:500 12px/1.35 var(--mc-mono);letter-spacing:-.3px;overflow-wrap:anywhere}
.mc-rounds .mc-list .mc-now .mc-text {font-family:inherit;font-size:13px;font-weight:650}
.mc-rounds .mc-list .mc-now .mc-dot {transform:rotate(45deg)}
.mc-rounds .mc-list strong {margin-left:auto;font:700 13px/1.2 var(--mc-mono);color:var(--mc-color)}
.mc-rounds .mc-list button.mc-active {border-color:var(--mc-color);box-shadow:inset 0 0 0 .5px var(--mc-color);background:color-mix(in srgb,var(--mc-color) 12%,var(--mc-tile))}
.mc-rounds .mc-list button.mc-elevated {transform:translateY(calc(-1 * var(--mc-lift))) scale(1.025);box-shadow:0 4px 10px var(--mc-shadow),inset 0 0 0 .5px var(--mc-color)}
.mc-rounds .mc-reader {clip-path:inset(50%);position:absolute;height:1px;width:1px;overflow:hidden}
@container (min-width:669px) and (max-width:736px) {
  .mc-rounds .mc-list button {gap:5px;padding-inline:7px}
  .mc-rounds .mc-list .mc-text {font-size:11.5px}
}
@container (max-width:668px) {
  .mc-rounds .mc-list {grid-template-columns:repeat(2,minmax(0,1fr))}
  .mc-rounds .mc-row {flex-direction:column;align-items:flex-start}
}
@container (max-width:460px) {
  .mc-rounds .mc-panel {padding:15px 12px}
  .mc-rounds .mc-list {grid-template-columns:1fr;gap:6px}
  .mc-rounds .mc-title {gap:9px 12px}
  .mc-rounds .mc-result b {font-size:32px}
  .mc-rounds .mc-summary p {font-size:12px}
  .mc-rounds .mc-ticks b {font-size:11px}
  .mc-rounds .mc-marker .mc-dot {width:6px;height:6px;box-shadow:0 0 0 1px var(--mc-bg)}
  .mc-rounds .mc-mark.mc-active .mc-dot {box-shadow:0 0 0 1px var(--mc-bg),0 0 0 2px var(--mc-color)}
  .mc-rounds .mc-mark.mc-now .mc-dot {width:9px;height:9px}
  .mc-rounds .mc-compare {gap:5px;font-size:11px;min-height:24px}
  .mc-rounds .mc-name {font-size:11px}
}
@container (max-width:355px) {
  .mc-rounds .mc-ticks b {visibility:hidden}
  .mc-rounds .mc-mark.mc-now .mc-value {font-size:10px;padding:0 4px}
  .mc-rounds .mc-value {font-size:11px;padding:0 4px}
}
@media(pointer:coarse) {.mc-rounds .mc-list button {min-height:44px}}
@media(prefers-reduced-motion:reduce) {.mc-rounds .mc-panel * {transition:none!important}}

.mc-rounds {color-scheme:dark}
[data-theme="light"] .mc-rounds {color-scheme:light}
.mc-rounds .mc-panel {break-inside:avoid}
.mc-rounds .mc-panel button {min-width:0}
.mc-rounds .mc-summary {flex:1;min-width:210px}
.mc-rounds .mc-mark.mc-edge-left .mc-value {transform:translateX(-12%)}
.mc-rounds .mc-mark.mc-edge-right .mc-value {transform:translateX(-88%)}
.mc-rounds .mc-edge-left .mc-value:after {left:12%}
.mc-rounds .mc-edge-right .mc-value:after {left:88%}
.mc-rounds .mc-mark.mc-nearby .mc-value {opacity:0}
.mc-rounds .mc-mark.mc-now {z-index:1}
.mc-rounds .mc-mark.mc-now.mc-nearby .mc-dot {top:-13px}
.mc-rounds .mc-mark.mc-now.mc-nearby .mc-value {bottom:24px;opacity:1}
.mc-rounds .mc-mark.mc-now.mc-nearby .mc-value:after {height:6px;bottom:-6px}
.mc-rounds .mc-mark.mc-nearby .mc-dot {pointer-events:none}
.mc-rounds .mc-mark.mc-nearby.mc-now .mc-dot {pointer-events:auto}
.mc-rounds .mc-mark.mc-now .mc-value {color:light-dark(#fff,#111827)}
.mc-rounds .mc-marker .mc-value {cursor:default}
.mc-rounds .mc-marks button {border-radius:0}
.mc-rounds .mc-recap {margin:10px 0 8px;line-height:1.7;font-size:13px;overflow-wrap:anywhere}
.mc-rounds .mc-table {overflow:auto}
.mc-rounds summary {padding:8px 0;font-size:13px;cursor:pointer}
.mc-rounds table {width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.mc-rounds :is(th,td) {font-size:12px;padding:7px;text-align:left;border-bottom:1px solid var(--border,#354358);overflow-wrap:anywhere}
.mc-rounds table.mc-scores :is(th,td):not(:first-child) {text-align:center;min-width:44px}
.mc-rounds .mc-muted {opacity:.72}
.mc-rounds .mc-stats {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:12px 0}
.mc-rounds .mc-stat {border:1px solid var(--border,#354358);border-radius:10px;padding:12px;break-inside:avoid}
.mc-rounds .mc-stat small {display:block;opacity:.8;font-size:12px;line-height:1.5}
.mc-rounds .mc-stat strong {display:block;margin:5px 0;font:700 16px/1.4 ui-monospace,monospace;overflow-wrap:anywhere}
@container (max-width:810px) {.mc-rounds .mc-stats {grid-template-columns:repeat(2,minmax(0,1fr))}}
@container (max-width:380px) {.mc-rounds .mc-stats {grid-template-columns:1fr}}
@media print {
  .mc-rounds {color-scheme:light;padding:4px 0}
  .mc-rounds .mc-panel {padding:12px;print-color-adjust:exact}
  .mc-rounds .mc-list {grid-template-columns:repeat(3,minmax(0,1fr))}
  .mc-rounds .mc-list button {padding:5px;gap:5px;min-height:32px}
  .mc-rounds .mc-table {overflow:visible}
  .mc-rounds .mc-list .mc-text {font-size:10px}
  .mc-rounds :is(td,th) {padding:4px;font-size:10px}
}
`;

/** Also serialized into the standalone report. Keep helpers self-contained. */
export function mountRoundReport(
  host: HTMLElement, auth: AuthenticityReport, part: 'fingerprint' | 'ability', language = 'zh', print = false,
) {
  const zh = language === 'zh';
  host.replaceChildren();
  host.classList.add('mc-rounds');
  const recap = (content: string) => {
    const p = document.createElement('p');
    p.className = 'mc-recap';
    p.textContent = content;
    host.append(p);
  };
  const table = (parent: HTMLElement, headers: string[], rows: (number | string | null)[][]) => {
    const wrap = document.createElement('div');
    wrap.className = 'mc-table';
    const grid = document.createElement('table');
    if (part === 'ability') grid.className = 'mc-scores';
    const head = grid.createTHead().insertRow();
    for (const label of headers) {
      const th = document.createElement('th');
      th.textContent = label;
      head.append(th);
    }
    const body = grid.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) {
        const cell = row.insertCell();
        cell.textContent = String(value ?? '—');
        if (value === null) cell.className = 'mc-muted';
      }
    }
    wrap.append(grid);
    parent.append(wrap);
  };
  const fp = auth.fingerprintSummary;
  const percent = (value: number | null | undefined) => value == null ? '—' : value + '%';
  if (part === 'fingerprint') {
    if (!fp) return;
    const n = fp.plannedRounds;
    const votes = (count: number) => count > n / 2
      ? count + '/' + n + (zh ? ' 轮一致' : ' in agreement')
      : (zh ? '未过半' : 'no majority') + ' (' + count + '/' + n + ')';
    const valid = fp.rounds.filter(r => r.acceptedCount === 3).length;
    recap((zh ? '有效轮次 ' : 'Valid rounds ') + valid + '/' + n +
      '  ·  Dubias ' + votes(fp.dubiasVotes) + '  ·  ModelTrace ' + votes(fp.modelTraceVotes));
    table(host, [zh ? '轮次' : 'Round', zh ? '有效采样' : 'Samples', 'Dubias', 'ModelTrace'],
      fp.rounds.map(r => [
        r.round, r.acceptedCount + '/3',
        r.dubias ? (r.dubias.predictionName || r.dubias.prediction) +
          (r.dubias.decision === 'not_model' ? '' : ' · ' + (zh ? {
            match: '匹配', mismatch: '不匹配', uncertain: '待确认', unregistered: '未收录',
          }[r.dubias.expectedMatch] : r.dubias.expectedMatch)) : null,
        r.modelTraceOpenSet ? r.modelTraceOpenSet.acceptedModel || (zh ? '无法归属' : 'Unattributed') : null,
      ]));
    if (fp.rounds.some(r => r.dubias?.expectedMatch === 'unregistered')) {
      recap(zh ? '指纹库未收录请求的型号。候选仅表示库中最相似的模型，不能据此判断换模。'
        : 'The requested version is outside the bank. The closest candidates do not establish model substitution.');
    }
    if (auth.dubias) {
      recap(zh ? '每轮共用 3 份新回答。下方概率来自过半结论的代表轮次。'
        : 'Both methods use three fresh replies per round. Probabilities below come from one representative majority round.');
    }
    const retries = auth.fingerprintSamples.filter(s => !s.accepted || (s.attempts?.length ?? 0) > 1);
    if (retries.length) {
      const details = document.createElement('details');
      details.open = print;
      const title = document.createElement('summary');
      title.textContent = zh ? '指纹采样失败与重试' : 'Sample failures and retries';
      details.append(title);
      table(details, [zh ? '轮次' : 'Round', zh ? '采样' : 'Sample', zh ? '每次请求' : 'Attempts', zh ? '耗时' : 'Duration'],
        retries.map(s => [s.round ?? null, s.sampleIndex ?? null, s.attempts?.map(a => a.outcome +
          (a.maxTokens ? ' (' + a.maxTokens + ')' : '')).join(' → ') || s.error || '—', s.latencyMs + ' ms']));
      host.append(details);
    }
    return;
  }
  const deg = auth.antiDegradation;
  if (!deg) return;
  const current = deg.overallScore;
  const n = deg.plannedRounds ?? deg.sessionCount ?? 1;
  const completed = deg.completeSessionCount ?? deg.sessionCount;
  const coverage = deg.validCount == null ? (zh ? '历史记录' : 'Legacy data') :
    (zh ? '可评分 ' : 'Scored ') + deg.validCount + '/' + deg.plannedCount +
    (zh ? ' 组' : ' groups') + ' (' + deg.coveragePct + '%)';
  if (deg.selection) {
    const { baselineModel, questions, reason } = deg.selection;
    if (reason) { recap(reason); return; }
    if (deg.execution?.error) recap(deg.execution.error);
    recap([baselineModel, deg.execution?.harness, coverage, zh
      ? '每题作答一次。仅供初筛，不推断能力档位或跨轮稳定性。'
      : 'One attempt per item. No tier or stability inference.'].filter(Boolean).join(' · '));
    table(host, zh ? ['单题', '本次得分', '目标答对 / 有效', '低档对照答对 / 有效']
      : ['Item', 'Score', 'Target hits / valid', 'Lower-tier hits / valid'],
      questions.map(q => [q.id, deg.tasks.find(t => t.id === q.id)?.score ?? null,
        q.target.correct + '/' + q.target.valid, q.controls.map(c => c.model + ' ' + c.correct + '/' + c.valid).join(' · ')]));
    return;
  }
  const mode = deg.questionMode === 'variant' ? (zh ? '变式' : 'Variants')
    : deg.questionMode === 'repeat' ? (zh ? '同题复测' : 'Same questions') : '';
  if (current === null) {
    recap(zh ? '有效数据不足，暂不判断总分和能力档位。每组至少要有一次可评分结果，且总体覆盖率须达到 80%。'
      : 'Insufficient evidence for an overall score or tier. Each group needs a grade and total coverage must reach 80%.');
  } else {
    const panel = document.createElement('section');
    panel.className = 'mc-panel';
    panel.innerHTML = '<div class="mc-title"><div class="mc-result"><b></b><span>/ 100</span></div>' +
      '<div class="mc-summary"><strong></strong><p></p></div></div>';
    host.append(panel);
    const find = (q: string) => panel.querySelector<HTMLElement>(q)!;
    const band = (score: number) => score < 38 ? 'mc-red' : score < 55 ? 'mc-amber' : score < 70 ? 'mc-blue' : 'mc-green';
    find('.mc-result').classList.add(band(current));
    find('.mc-result b').textContent = String(current);
    find('.mc-summary strong').textContent = deg.suiteName || (zh ? '综合能力评分' : 'Capability score');
    find('.mc-summary p').textContent = zh ? '参考分数来自历史标定，仅凭分差无法判断模型是否被替换。'
      : 'References are historical. A score gap alone does not establish model substitution.';
    const refs = deg.benchmarkComparison?.anchors ?? [];
    if (refs.length) {
      panel.insertAdjacentHTML('beforeend',
        '<div class="mc-axis" role="group"><div class="mc-track" aria-hidden="true"><i class="mc-red"></i>' +
        '<i class="mc-amber"></i><i class="mc-blue"></i><i class="mc-green"></i></div><div class="mc-marks"></div>' +
        '<div class="mc-ticks" aria-hidden="true"><span>0</span><b>' + (zh ? '基础' : 'Basic') + '</b><span>38</span><b>' +
        (zh ? '轻量' : 'Light') + '</b><span>55</span><b>' + (zh ? '强力' : 'Strong') + '</b><span>70</span><b>' +
        (zh ? '旗舰' : 'Frontier') + '</b><span>100</span></div></div>' +
        '<div class="mc-models"><div class="mc-row"><div class="mc-label">' +
        (zh ? '参考模型<small>' + refs.length + ' 条实测参考分' : 'References<small>' + refs.length + ' measured scores') + '</small></div>' +
        '<div class="mc-compare"><span class="mc-state"></span><b class="mc-name"></b><span class="mc-delta"></span></div>' +
        '</div><div class="mc-list" role="group"></div><span class="mc-reader" aria-live="polite"></span></div>');
      find('.mc-axis').setAttribute('aria-label', zh ? '能力分数标尺' : 'Capability scale');
      find('.mc-list').setAttribute('aria-label', zh ? '模型按分数升序排列' : 'Models ordered by score');
      const now = { model: zh ? '当前模型' : 'Current model', score: current };
      const entries = [...refs, now].sort((a, b) => a.score - b.score);
      const nearest = deg.benchmarkComparison?.closestAnchors?.[0];
      const closest = entries.indexOf(refs.find(r => r.model === nearest?.model) ??
        [...refs].sort((a, b) => Math.abs(a.score-current) - Math.abs(b.score-current))[0]);
      const pairs: HTMLButtonElement[][] = [];
      let locked = -1, over = -1, focused = -1;
      function compare(i: number) {
        if (entries[i] === now) return coverage;
        const diff = now.score - entries[i].score;
        if (!diff) return zh ? '同分' : 'Equal';
        return (zh ? (diff > 0 ? '当前高 ' : '当前低 ') : (diff > 0 ? 'Current +' : 'Current −')) +
          Math.abs(diff).toFixed(1) + (zh ? ' 分' : ' pts');
      }
      function draw() {
        const active = over >= 0 ? over : focused >= 0 ? focused : locked >= 0 ? locked : closest;
        const row = entries[active];
        for (const [i, pair] of pairs.entries()) {
          for (const el of pair) {
            el.classList.toggle('mc-active', i === active);
            el.classList.toggle('mc-elevated', i === active && (locked >= 0 || over >= 0 || focused >= 0));
            el.classList.toggle('mc-nearby', (entries[i] === now || i === active) && row !== now && Math.abs(row.score-now.score) < 7);
            el.setAttribute('aria-pressed', String(i === locked));
          }
        }
        find('.mc-compare').className = 'mc-compare ' + band(row.score);
        find('.mc-state').textContent = active === locked ? (zh ? '已固定' : 'Pinned') :
          active === closest ? (zh ? '最接近' : 'Closest') : (zh ? '对比' : 'Compare');
        find('.mc-name').textContent = row.model;
        find('.mc-delta').textContent = compare(active);
      }
      function select(i: number) {
        locked = i === locked ? -1 : i;
        over = focused = -1;
        draw();
        find('.mc-reader').textContent = locked >= 0 ? (zh ? '已固定 ' : 'Pinned ') + entries[locked].model + ' ' + compare(locked)
          : (zh ? '已取消固定' : 'Unpinned');
      }
      function bind(el: HTMLButtonElement, i: number) {
        el.type = 'button';
        el.setAttribute('aria-label', entries[i].model + ' ' + entries[i].score + ' · ' + compare(i));
        if (print) return;
        el.addEventListener('pointerenter', ev => { if (ev.pointerType !== 'touch') { over = i; draw(); } });
        el.addEventListener('pointerleave', () => { if (over === i) { over = -1; draw(); } });
        el.addEventListener('focus', () => { if (el.matches(':focus-visible')) { focused = i; draw(); } });
        el.addEventListener('blur', () => { if (focused === i) { focused = -1; draw(); } });
        el.addEventListener('click', () => select(i));
      }
      for (const [i, entry] of entries.entries()) {
        const left = i === 0 ? 0 : (entries[i-1].score+entry.score)/2;
        const right = i === entries.length-1 ? 100 : (entries[i+1].score+entry.score)/2;
        const cls = band(entry.score) + (entry === now ? ' mc-now' : '');
        const mark = document.createElement('button');
        mark.className = 'mc-mark ' + cls + (entry.score < 9 ? ' mc-edge-left' : entry.score > 91 ? ' mc-edge-right' : '');
        mark.style.left = left + '%';
        mark.style.width = (right-left) + '%';
        mark.style.setProperty('--mc-x', (right === left ? 0 : 100*(entry.score-left)/(right-left)) + '%');
        mark.innerHTML = '<span class="mc-marker"><i class="mc-dot"></i><span class="mc-value"></span></span>';
        mark.querySelector('.mc-value')!.textContent = (entry === now ? (zh ? '当前 ' : 'Now ') : '') + entry.score;
        bind(mark, i);
        find('.mc-marks').append(mark);
        const chip = document.createElement('button');
        chip.className = cls;
        chip.innerHTML = '<i class="mc-dot"></i><span class="mc-text"></span><strong></strong>';
        chip.querySelector('.mc-text')!.textContent = entry.model;
        chip.querySelector('strong')!.textContent = String(entry.score);
        bind(chip, i);
        find('.mc-list').append(chip);
        pairs.push([mark, chip]);
      }
      panel.addEventListener('keydown', e => { if (e.key === 'Escape') select(-1); });
      // A click pins the pair even if the pointer then leaves the ruler.
      panel.addEventListener('pointerleave', () => { over = -1; draw(); });
      draw();
    }
  }
  const retries = deg.tasks.reduce((count, t) => count + Math.max(0, (t.attempts?.length ?? 1) - 1), 0);
  const exec = deg.execution;
  if (exec?.error) recap(exec.error);
  const target = exec?.mode === 'local' ? (zh ? '本地登录' : 'Local login') : (zh ? '远程 API' : 'Remote API');
  const client = exec?.harness ? [target, exec.harness, deg.protocolUsed, exec.effort].join(' · ') : '';
  recap([client, mode, coverage, retries ? (zh ? '额外重试 ' : 'Extra retries ') + retries : '', (zh ? '完整轮次 ' : 'Complete rounds ') + completed + '/' + n,
    current === null ? '' : completed >= 2 && deg.degradationProbabilityPct != null
      ? (zh ? '未达标 ' : 'Below threshold ') + deg.degradedSessionCount + '/' + completed + ' (' + deg.degradationProbabilityPct + '%)'
      : (zh ? '不足两轮完整结果，无法判断波动' : 'Fewer than two complete rounds. Variability unknown.')
  ].filter(Boolean).join('  ·  '));
  const groups = deg.taskAggregates ?? [];
  // Keep the original uncertainty and spread indicators alongside the per-round results.
  const stats = document.createElement('div');
  stats.className = 'mc-stats';
  const stat = (label: string, value: string, note: string) => {
    const block = document.createElement('div');
    block.className = 'mc-stat';
    for (const [tag, text] of [['small', label], ['strong', value], ['small', note]]) {
      const node = document.createElement(tag);
      node.textContent = text;
      block.append(node);
    }
    stats.append(block);
  };
  const interval = (ci?: [number, number]) => ci ? ' · 95% CI ' + ci[0] + '–' + ci[1] + '%' : '';
  const rate = completed >= 2 ? deg.degradationProbabilityPct : null;
  const graded = deg.validCount ?? deg.totalCount;
  stat(zh ? '完整轮未达标率' : 'Rounds below threshold', percent(rate),
    rate == null ? (zh ? '有效数据不足' : 'Insufficient data')
      : deg.degradedSessionCount + '/' + completed + interval(deg.sessionDegradationCi95));
  stat(zh ? '任务级失效率' : 'Task failure rate', percent(deg.taskDegradationRatePct),
    graded ? deg.passedCount + '/' + graded + ' PASS' + interval(deg.taskDegradationCi95)
      : (zh ? '无可评分题组' : 'No graded tasks'));
  const hasSpread = completed >= 2 && deg.minSessionScore != null && deg.maxSessionScore != null;
  stat(zh ? '跨轮得分范围' : 'Score range', hasSpread ? deg.minSessionScore + '–' + deg.maxSessionScore : '—',
    hasSpread && deg.sessionScoreStddev != null ? (zh ? '标准差 ' : 'Std. dev. ') + deg.sessionScoreStddev
      : (zh ? '完整轮次不足' : 'Too few complete rounds'));
  stat(zh ? '各轮得分' : 'Round scores', deg.sessions.map(s => s.score ?? '—').join(' / '),
    (zh ? '完整轮次 ' : 'Complete rounds ') + completed + '/' + n);
  host.append(stats);
  if (groups.length) {
    table(host, zh ? ['题组', '通过率', '失效率', '均分（范围）', '推理检出率']
      : ['Task', 'Pass rate', 'Failure rate', 'Mean (range)', 'Reasoning observed'],
      groups.map(g => [g.name, percent(g.passRatePct), percent(g.degradationRatePct),
        g.meanScore == null ? null : g.meanScore + ' (' + g.minScore + '–' + g.maxScore + ')',
        percent(g.reasoningRatePct)]));
  }
  if (!groups.some(g => g.roundScores)) return;
  recap(zh ? '逐轮得分 · 横线表示未计分' : 'Scores by round · A dash indicates an ungraded result');
  const columns = Array.from({length:n}, (_, i) => zh ? '第' + (i+1) + '轮' : 'R' + (i+1));
  const rows = groups.map(g => [g.name, ...g.roundScores, g.meanScore]);
  const roundTotals = Array.from({length:n}, (_, i) => deg.sessions.find(s => s.sessionIndex === i+1)?.score ?? null);
  rows.push([zh ? '加权总分' : 'Weighted total', ...roundTotals, current]);
  table(host, [zh ? '题组' : 'Task', ...columns, zh ? '综合' : 'Overall'], rows);
  const questions = groups.flatMap(g => (g.questions || []).map(q => [g.name + ' · ' + q.id, ...q.roundScores]));
  if (questions.length) {
    const details = document.createElement('details');
    details.open = print;
    const title = document.createElement('summary');
    title.textContent = zh ? '展开批次中的每道题（100 答对，0 未答对，— 无有效结果）' : 'Individual questions (100 correct, 0 incorrect, — no grade)';
    details.append(title);
    table(details, [zh ? '题目' : 'Question', ...columns], questions);
    host.append(details);
  }
}

/** Split prose from older reports too. Keep prose as text, never interpret it as HTML. */
export function readingPoints(value: string): string[] {
  const lines = String(value ?? '').split(/\n+|[•●]\s*/);
  return lines.flatMap(line => line.length > 100 ? line.split(/(?<=[。！？；])|(?<=[.!?;])\s+/) : [line])
    .map(s => s.replace(/^\s*(?:[-*]\s+|\d+(?:[.)](?!\d)|、)\s*)/, '').trim()).filter(Boolean);
}

