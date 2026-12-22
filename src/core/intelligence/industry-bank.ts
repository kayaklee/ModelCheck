import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import type { AssertionResult } from '../types.js';
import { pickText, type ReportLocale } from '../locale.js';
import {
  extractFirstJsonObject,
  resolveDataDir,
  seededShuffle,
  sessionPrefix,
  type BenchmarkTaskSpec,
} from './task-types.js';

export interface SimpleQAItem {
  id: string;
  originalIndex: number;
  topic: string;
  answerType: string;
  multiStep: boolean;
  problem: string;
  answer: string;
}

export interface SuperGPQAItem {
  id: string;
  discipline: string;
  field: string;
  question: string;
  options: string[];
  answerLetter: string;
}

export interface BbehItem {
  task: string;
  input: string;
  target: string;
}

export interface ArcAgi2Task {
  id: string;
  train: { input: number[][]; output: number[][] }[];
  test: { input: number[][]; output: number[][] };
}

export interface LiveCodeBenchTask {
  id: string;
  title: string;
  platform: string;
  contestDate: string;
  content: string;
  publicTestCount: number;
  tests: { input: string; output: string }[];
}

export interface IndustryBenchmarkBank {
  version: string;
  generatedAt: string;
  sources: string[];
  simpleqa: SimpleQAItem[];
  supergpqa: SuperGPQAItem[];
  bbehGroups: {
    disamb_causal: BbehItem[];
    movie_hyper: BbehItem[];
    nycc_sarc: BbehItem[];
  };
  arcAgi2: ArcAgi2Task[];
  livecodebench: LiveCodeBenchTask[];
}

let cachedBank: IndustryBenchmarkBank | undefined;

export function loadIndustryBenchmarkBank(): IndustryBenchmarkBank {
  if (!cachedBank) {
    const file = path.join(resolveDataDir(), 'industry_benchmark_bank.json');
    cachedBank = JSON.parse(readFileSync(file, 'utf8')) as IndustryBenchmarkBank;
  }
  return cachedBank;
}

export function foldStr(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ðÐ]/g, 'd')
    .replace(/[þÞ]/g, 'th')
    .replace(/[łŁ]/g, 'l')
    .replace(/[ʻ’'`"]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const MONTHS: readonly [string, string, string][] = [
  ['01', 'jan', 'january'],
  ['02', 'feb', 'february'],
  ['03', 'mar', 'march'],
  ['04', 'apr', 'april'],
  ['05', 'may', 'may'],
  ['06', 'jun', 'june'],
  ['07', 'jul', 'july'],
  ['08', 'aug', 'august'],
  ['09', 'sep', 'september'],
  ['10', 'oct', 'october'],
  ['11', 'nov', 'november'],
  ['12', 'dec', 'december'],
];

const EXTRA_MONTH_ABBREV: Record<string, string> = {
  sept: '09',
};

function findMonthEntry(raw: string): readonly [string, string, string] | undefined {
  const low = raw.toLowerCase().replace(/\.$/, '');
  const mapped = EXTRA_MONTH_ABBREV[low];
  if (mapped) return MONTHS.find((m) => m[0] === mapped);
  return MONTHS.find((arr) => arr.includes(low));
}

function parseTargetDate(ans: string): { year: number; mon: readonly [string, string, string]; day: number | null } | null {
  const s = ans.replace(/\.$/, '').trim();
  // Format 1: "Month DD, YYYY" or "Month DD YYYY"
  let m = s.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const mon = findMonthEntry(m[1]);
    if (mon) return { year: Number(m[3]), mon, day: Number(m[2]) };
  }
  // Format 2: "DD Month, YYYY" or "DD Month YYYY"
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})$/);
  if (m) {
    const mon = findMonthEntry(m[2]);
    if (mon) return { year: Number(m[3]), mon, day: Number(m[1]) };
  }
  // Format 3: "Month YYYY"
  m = s.match(/^([A-Za-z]+)\.?\s+(\d{4})$/);
  if (m) {
    const mon = findMonthEntry(m[1]);
    if (mon) return { year: Number(m[2]), mon, day: null };
  }
  return null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function gradeSimpleQAItem(gotRaw: unknown, ansRaw: string): boolean {
  const got = String(gotRaw ?? '').trim();
  const ans = String(ansRaw ?? '').trim();
  if (!got || /^unknown$/i.test(got)) return false;

  // 1. Date matcher (supports ISO YYYY-MM-DD, DD Month YYYY, Month DD YYYY, abbreviated months)
  const dt = parseTargetDate(ans);
  if (dt) {
    const f = foldStr(got);
    if (!f.includes(String(dt.year))) return false;
    const monthTokens = dt.mon[0] === '09' ? [...dt.mon, 'sept'] : [...dt.mon];
    const mMatch = monthTokens.some((tok) => new RegExp(`\\b${tok}\\b`).test(f));
    if (dt.day === null) {
      return mMatch || f.includes(`${dt.year} ${dt.mon[0]}`) || f.includes(`${dt.year} ${Number(dt.mon[0])}`);
    }
    const dMatch = new RegExp(`\\b0?${dt.day}\\b`).test(f);
    const iso = `${dt.year} ${dt.mon[0]} ${String(dt.day).padStart(2, '0')}`;
    const isoUnpad = `${dt.year} ${Number(dt.mon[0])} ${dt.day}`;
    return (mMatch && dMatch) || f.includes(iso) || f.includes(isoUnpad);
  }

  // 2. Pure integer / year / currency amount matcher (e.g. "102510", "2023", "120,000 euros", "$120,000")
  const ansNoPunct = ans.replace(/\.$/, '').replace(/,/g, '').trim();
  if (/^\d+$/.test(ansNoPunct)) {
    const gotNums: string[] = String(got).replace(/,/g, '').match(/\d+/g) ?? [];
    return gotNums.includes(ansNoPunct);
  }
  const currencyNumMatch = ansNoPunct.match(/^(?:[$€£¥])?\s*(\d+(?:\.\d+)?)\s*(?:euros?|dollars?|usd|eur|gbp|pounds?)?$/i);
  if (currencyNumMatch) {
    const targetNum = currencyNumMatch[1];
    const gotNums: string[] = String(got).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? [];
    return gotNums.includes(targetNum);
  }

  // 3. Station / call-sign tolerance (e.g. "KVOS-TV" accepts "KVOS-TV" or "KVOS")
  const fGot = foldStr(got);
  const fAnsFull = foldStr(ans);
  if (fGot === fAnsFull) return true;
  if (/^[a-z0-9]+-tv$/i.test(ans.replace(/\.$/, '').trim())) {
    const callSign = foldStr(ans.replace(/-tv\.?$/i, ''));
    if (new RegExp(`\\b${escapeRegExp(callSign)}\\b`).test(fGot)) return true;
  }

  // 4. Crisp name/place matcher: every meaningful token of target must appear in folded got
  const stripped = ans.replace(/\b(district|city|county|state|the|of|and|sir|dr|mr|mrs|ms)\b/gi, ' ');
  const fAns = foldStr(stripped);
  const tokens = fAns.split(' ').filter((t) => t.length >= 2);
  if (tokens.length === 0) return fGot === fAnsFull;
  return tokens.every((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`).test(fGot));
}

export function matchBbehTarget(gotRaw: unknown, targetRaw: string): boolean {
  const g = String(gotRaw ?? '').trim();
  const t = String(targetRaw ?? '').trim();
  if (!g) return false;

  // Single parenthesized or bare option letter e.g. "(A)" or "E"
  if (/^\(?[A-K]\)?$/i.test(t)) {
    const tl = t.toUpperCase().match(/[A-K]/)?.[0];
    const gl =
      g.toUpperCase().match(/\(([A-K])\)/)?.[1] ??
      g.toUpperCase().match(/^\s*([A-K])\b/)?.[1] ??
      g.toUpperCase().match(/\b([A-K])\s*$/)?.[1];
    return Boolean(tl && gl === tl);
  }
  // Multi-letter hyperbaton concatenation e.g. "BC"
  if (/^[A-K]{2,4}$/i.test(t)) {
    const normG = g.toUpperCase().replace(/[^A-K]/g, '');
    return normG === t.toUpperCase();
  }
  // Comma-separated sequences e.g. "1,1,0"
  if (t.includes(',')) {
    const tn = t
      .split(',')
      .map((s) => foldStr(s))
      .join(',');
    const gn = g
      .replace(/[[\]()]/g, '')
      .split(',')
      .map((s) => foldStr(s))
      .join(',');
    return tn === gn;
  }
  return foldStr(g) === foldStr(t);
}

/**
 * Builds deterministic cross-index-shuffled SimpleQA Verified batches (10 items per batch).
 * Cross-index shuffling avoids sequential dataset bias and mixes topics/dates/names evenly across batches.
 */
export function buildSimpleQABatches(
  locale: ReportLocale,
  sessionIndex: number,
  sessionId: string,
  batchCount: number,
  weightPerBatch: number,
): BenchmarkTaskSpec[] {
  const bank = loadIndustryBenchmarkBank();
  const shuffled = seededShuffle(bank.simpleqa, sessionIndex * 7919 + 42);
  const clampedCount = Math.max(1, Math.min(batchCount, Math.floor(shuffled.length / 10)));
  const prefix = sessionPrefix(sessionIndex, sessionId);
  const pillarLabel = pickText(locale, '纯参数事实容量', 'Parametric Factual Knowledge');

  const specs: BenchmarkTaskSpec[] = [];
  for (let b = 0; b < clampedCount; b += 1) {
    const slice = shuffled.slice(b * 10, b * 10 + 10);
    const items = slice.map((row, idx) => ({
      qid: `Q${idx + 1}`,
      itemId: row.id,
      topic: row.topic,
      problem: row.problem,
      answer: row.answer,
    }));

    specs.push({
      id: `ind.sqa_b${b + 1}`,
      name: pickText(
        locale,
        `SimpleQA Verified 参数事实批次 ${b + 1} (10 题)`,
        `SimpleQA Verified Parametric Facts Batch ${b + 1} (10Q)`,
      ),
      category: 'parametric_knowledge',
      pillar: 'parametric_knowledge',
      pillarLabel,
      sourceBenchmark: 'SimpleQA Verified (DeepMind)',
      weight: weightPerBatch,
      isGuardTask: false,
      questionCount: 10,
      variantId: `sqa-s${sessionIndex}-b${b + 1}`,
      maxTokens: 2048,
      recommendedTimeoutMs: 120_000,
      enableReasoning: false,
      prompt: `${prefix}Answer ALL 10 short factual questions purely from your parametric memory (NO web search, NO external tools).
Give ONLY the exact concise factual answer (name, full date, number, or place). If you genuinely do not know, output "UNKNOWN".

${items.map((it) => `${it.qid}: ${it.problem}`).join('\n')}

Return ONLY a valid JSON object with keys Q1..Q10 (no markdown fences):
{"Q1":"...","Q2":"...","Q3":"...","Q4":"...","Q5":"...","Q6":"...","Q7":"...","Q8":"...","Q9":"...","Q10":"..."}`,
      groundTruth: Object.fromEntries(items.map((it) => [it.qid, it.answer])),
      evaluate: (text) => {
        const obj = extractFirstJsonObject(text);
        if (!obj) {
          return {
            assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'Response did not contain a valid JSON object.' }],
            score: 0,
            passed: false,
            diagnostic: 'Invalid JSON response.',
          };
        }
        let right = 0;
        let abstained = 0;
        const assertions: AssertionResult[] = [];
        const marks: string[] = [];
        for (const it of items) {
          const gotRaw = obj[it.qid];
          const got = String(gotRaw ?? '').trim();
          const isUnk = !got || /^unknown$/i.test(got);
          const ok = !isUnk && gradeSimpleQAItem(got, it.answer);
          if (ok) {
            right += 1;
            marks.push(`${it.qid}:✓`);
          } else if (isUnk) {
            abstained += 1;
            marks.push(`${it.qid}:?`);
          } else {
            marks.push(`${it.qid}:✗`);
          }
          assertions.push({
            name: `${it.qid}_${it.itemId}`,
            passed: ok,
            severity: 'assertion',
            expected: it.answer,
            actual: got || '(empty)',
          });
        }
        const score = right * 10;
        return {
          assertions,
          score,
          passed: right >= 6,
          diagnostic: `${right}/10 exact (abstained=${abstained}) | ${marks.join(' ')}`,
        };
      },
    });
  }
  return specs;
}

/**
 * Builds SuperGPQA-Hard 10-option graduate multidisciplinary reasoning batches (5 items per batch).
 */
export function buildSuperGPQABatches(
  locale: ReportLocale,
  sessionIndex: number,
  sessionId: string,
  batchCount: number,
  weightPerBatch: number,
): BenchmarkTaskSpec[] {
  const bank = loadIndustryBenchmarkBank();
  const ordered = sessionIndex <= 1 ? bank.supergpqa : seededShuffle(bank.supergpqa, sessionIndex * 3571 + 19);
  const clampedCount = Math.max(1, Math.min(batchCount, Math.floor(ordered.length / 5)));
  const prefix = sessionPrefix(sessionIndex, sessionId);
  const pillarLabel = pickText(locale, '研究生级跨学科推理', 'Graduate Multidisciplinary Reasoning');
  const letters = 'ABCDEFGHIJ';

  const specs: BenchmarkTaskSpec[] = [];
  for (let b = 0; b < clampedCount; b += 1) {
    const slice = ordered.slice(b * 5, b * 5 + 5);
    const items = slice.map((row, idx) => ({
      qid: `Q${idx + 1}`,
      itemId: row.id,
      field: row.field,
      ans: row.answerLetter.trim().toUpperCase(),
      text: `=== Q${idx + 1} [${row.discipline} / ${row.field}] ===\n${row.question}\n${row.options
        .map((opt, oi) => `  (${letters[oi]}) ${opt}`)
        .join('\n')}`,
    }));

    specs.push({
      id: `ind.supergpqa_b${b + 1}`,
      name: pickText(
        locale,
        `SuperGPQA-Hard 研究生 10 选 1 批次 ${b + 1} (5 题)`,
        `SuperGPQA-Hard Graduate 10-Option Batch ${b + 1} (5Q)`,
      ),
      category: 'graduate_reasoning',
      pillar: 'graduate_reasoning',
      pillarLabel,
      sourceBenchmark: 'SuperGPQA-Hard (10-opt)',
      weight: weightPerBatch,
      isGuardTask: true,
      questionCount: 5,
      variantId: `sgpqa-s${sessionIndex}-b${b + 1}`,
      maxTokens: 8192,
      recommendedTimeoutMs: 150_000,
      enableReasoning: true,
      prompt: `${prefix}Solve ALL 5 graduate-level 10-option multiple-choice questions below purely by reasoning (NO tools).
For each question Q1..Q5, output ONLY the single capital letter "A".."J".

${items.map((it) => it.text).join('\n\n')}

Return ONLY a valid JSON object (no markdown fences):
{"Q1":"A","Q2":"A","Q3":"A","Q4":"A","Q5":"A"}`,
      groundTruth: Object.fromEntries(items.map((it) => [it.qid, it.ans])),
      evaluate: (text) => {
        const obj = extractFirstJsonObject(text);
        if (!obj) {
          return {
            assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'Invalid JSON response.' }],
            score: 0,
            passed: false,
            diagnostic: 'Invalid JSON response.',
          };
        }
        let right = 0;
        const assertions: AssertionResult[] = [];
        const marks: string[] = [];
        for (const it of items) {
          const raw = String(obj[it.qid] ?? '').trim().toUpperCase();
          const m = raw.match(/[A-J]/);
          const got = m ? m[0] : '';
          const ok = got === it.ans;
          if (ok) right += 1;
          marks.push(`${it.qid}:${ok ? '✓' : `${got || '?'}/${it.ans}`}`);
          assertions.push({
            name: `${it.qid}_${it.itemId}`,
            passed: ok,
            severity: 'assertion',
            expected: it.ans,
            actual: got || '(empty)',
          });
        }
        return {
          assertions,
          score: right * 20,
          passed: right >= 4,
          diagnostic: `${right}/5 right | ${marks.join(' ')}`,
        };
      },
    });
  }
  return specs;
}

export type BbehGroupKey = keyof IndustryBenchmarkBank['bbehGroups'];

const BBEH_GROUP_META: Record<BbehGroupKey, { zh: string; en: string }> = {
  disamb_causal: {
    zh: 'BBEH 语义消歧与因果反事实 (4 题)',
    en: 'BBEH Disambiguation & Causal Counterfactuals (4Q)',
  },
  movie_hyper: {
    zh: 'BBEH 隐式语用与异构语法归纳 (4 题)',
    en: 'BBEH Implicit Pragmatics & Hyperbaton Induction (4Q)',
  },
  nycc_sarc: {
    zh: 'BBEH 幽默隐喻与反讽识别 (4 题)',
    en: 'BBEH Humor Caption & Sarcasm Detection (4Q)',
  },
};

/**
 * Builds Google DeepMind BBEH semantic/pragmatic reasoning batches (4 items per group).
 */
export function buildBbehSemanticBatches(
  locale: ReportLocale,
  sessionIndex: number,
  sessionId: string,
  groupKeys: readonly BbehGroupKey[],
  weightPerGroup: number,
): BenchmarkTaskSpec[] {
  const bank = loadIndustryBenchmarkBank();
  const prefix = sessionPrefix(sessionIndex, sessionId);
  const pillarLabel = pickText(locale, '隐式语义与语用推理', 'Semantic & Pragmatic Reasoning');

  return groupKeys.map((key) => {
    const rows = sessionIndex <= 1 ? bank.bbehGroups[key] : seededShuffle(bank.bbehGroups[key], sessionIndex * 1993 + key.length);
    const items = rows.map((row, idx) => ({
      qid: `Q${idx + 1}`,
      task: row.task,
      target: row.target,
      text: `=== Q${idx + 1} [${row.task}] ===\n${row.input}`,
    }));
    const meta = BBEH_GROUP_META[key];

    return {
      id: `ind.bbeh_${key}`,
      name: pickText(locale, meta.zh, meta.en),
      category: 'semantic_pragmatic',
      pillar: 'semantic_pragmatic',
      pillarLabel,
      sourceBenchmark: 'BBEH (DeepMind)',
      weight: weightPerGroup,
      isGuardTask: false,
      questionCount: items.length,
      variantId: `bbeh-${key}-s${sessionIndex}`,
      maxTokens: 8192,
      recommendedTimeoutMs: 150_000,
      enableReasoning: true,
      prompt: `${prefix}Solve ALL ${items.length} BIG-Bench Extra Hard (BBEH) problems below purely by reasoning (NO tools).
Follow each question's requested answer format strictly and put ONLY the concise final answer string in Q1..Q${items.length}.

${items.map((it) => it.text).join('\n\n')}

Return ONLY a valid JSON object (no markdown fences):
{"Q1":"...","Q2":"...","Q3":"...","Q4":"..."}`,
      groundTruth: Object.fromEntries(items.map((it) => [it.qid, it.target])),
      evaluate: (text) => {
        const obj = extractFirstJsonObject(text);
        if (!obj) {
          return {
            assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'Invalid JSON response.' }],
            score: 0,
            passed: false,
            diagnostic: 'Invalid JSON response.',
          };
        }
        let right = 0;
        const assertions: AssertionResult[] = [];
        const marks: string[] = [];
        for (const it of items) {
          const got = String(obj[it.qid] ?? '').trim();
          const ok = matchBbehTarget(got, it.target);
          if (ok) right += 1;
          marks.push(`${it.qid}:${ok ? '✓' : `${got.slice(0, 12) || '?'}/${it.target}`}`);
          assertions.push({
            name: `${it.qid}_${it.task}`,
            passed: ok,
            severity: 'assertion',
            expected: it.target,
            actual: got || '(empty)',
          });
        }
        const score = Math.round((right / Math.max(1, items.length)) * 100);
        return {
          assertions,
          score,
          passed: right >= 3,
          diagnostic: `${right}/${items.length} exact | ${marks.join(' ')}`,
        };
      },
    };
  });
}

function fmtGrid(grid: number[][]): string {
  return grid.map((r) => `[${r.join(',')}]`).join('\n');
}

/**
 * Official ARC-AGI-2 Public Evaluation compact 12x12 puzzle (faa9f03d).
 * Uses strict official ARC-AGI-2 exact-grid scoring (100 iff every cell matches, else 0),
 * while logging exact cell accuracy in diagnostics/assertions.
 */
export function buildArcAgi2Task(
  locale: ReportLocale,
  sessionIndex: number,
  sessionId: string,
  weight: number,
): BenchmarkTaskSpec {
  const bank = loadIndustryBenchmarkBank();
  const item = bank.arcAgi2[0];
  const testIn = item.test.input;
  const testOut = item.test.output;
  const H = testOut.length;
  const W = testOut[0].length;
  const prefix = sessionPrefix(sessionIndex, sessionId);
  const trainBlock = item.train
    .map(
      (p, i) =>
        `=== Example ${i + 1} (${p.input.length}x${p.input[0].length} -> ${p.output.length}x${p.output[0].length}) ===\nInput:\n${fmtGrid(p.input)}\nOutput:\n${fmtGrid(p.output)}`,
    )
    .join('\n\n');

  return {
    id: `ind.arc2_${item.id}`,
    name: pickText(
      locale,
      `ARC-AGI-2 官方公开真题 (${item.id}, ${H}×${W} 网格抽象)`,
      `ARC-AGI-2 Official Evaluation (${item.id}, ${H}x${W} Grid)`,
    ),
    category: 'fluid_spatial',
    pillar: 'fluid_spatial',
    pillarLabel: pickText(locale, '零样本流体空间抽象', 'Zero-Shot Fluid Spatial Abstraction'),
    sourceBenchmark: 'ARC-AGI-2 Public Eval',
    weight,
    isGuardTask: false,
    questionCount: 1,
    variantId: `arc2-${item.id}-s${sessionIndex}`,
    maxTokens: 8192,
    recommendedTimeoutMs: 180_000,
    enableReasoning: true,
    prompt: `${prefix}Study the ARC-AGI-2 training Input -> Output grid pairs below. Deduce the EXACT abstract spatial transformation rule purely from the examples (NO code execution tools), then predict the EXACT Output grid for the Test Input.

${trainBlock}

=== Test Input (${testIn.length}x${testIn[0].length}) ===
${fmtGrid(testIn)}

Return ONLY a valid JSON object with key \`output\` containing the exact 2D integer array (no markdown fences):
{"output":[[...], ...]}`,
    groundTruth: { output: testOut },
    evaluate: (text) => {
      const obj = extractFirstJsonObject(text);
      if (!obj || !Array.isArray(obj.output)) {
        return {
          assertions: [{ name: 'valid_json_output', passed: false, severity: 'assertion', message: 'Missing JSON output grid.' }],
          score: 0,
          passed: false,
          diagnostic: 'Invalid JSON or missing output array.',
        };
      }
      const g = obj.output as unknown[];
      const shapeOk = g.length === H && g.every((row) => Array.isArray(row) && row.length === W);
      if (!shapeOk) {
        const gotW = Array.isArray(g[0]) ? g[0].length : 0;
        return {
          assertions: [
            { name: 'grid_shape', passed: false, severity: 'assertion', expected: `${H}x${W}`, actual: `${g.length}x${gotW}` },
          ],
          score: 0,
          passed: false,
          diagnostic: `Wrong grid shape ${g.length}x${gotW} (expected ${H}x${W})`,
        };
      }
      let matched = 0;
      const total = H * W;
      for (let r = 0; r < H; r += 1) {
        const row = g[r] as unknown[];
        for (let c = 0; c < W; c += 1) {
          if (Number(row[c]) === testOut[r][c]) matched += 1;
        }
      }
      const exact = matched === total;
      const pct = ((matched / total) * 100).toFixed(1);
      return {
        assertions: [
          { name: 'grid_shape', passed: true, severity: 'assertion', expected: `${H}x${W}`, actual: `${H}x${W}` },
          {
            name: 'exact_grid_match',
            passed: exact,
            severity: 'assertion',
            expected: `${total}/${total} cells`,
            actual: `${matched}/${total} cells (${pct}%)`,
          },
        ],
        score: exact ? 100 : 0,
        passed: exact,
        diagnostic: exact ? `EXACT ${H}x${W} (${total}/${total})` : `cellAcc=${matched}/${total} (${pct}%)`,
      };
    },
  };
}

function normalizeStdOut(s: unknown): string {
  return String(s ?? '')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .join('\n');
}

/**
 * Official LiveCodeBench v6 (2025-02 AtCoder ARC 193B "Broken Wheel") verified inside Node `vm`
 * against all 14 official public + hidden stress tests (zero Docker required).
 */
export function buildLiveCodeBenchTask(
  locale: ReportLocale,
  sessionIndex: number,
  sessionId: string,
  weight: number,
): BenchmarkTaskSpec {
  const bank = loadIndustryBenchmarkBank();
  const h = bank.livecodebench[0];
  const tests = h.tests;
  const prefix = sessionPrefix(sessionIndex, sessionId);

  return {
    id: `ind.lcb_${h.id}`,
    name: pickText(
      locale,
      `LiveCodeBench v6 算法合成 (${h.id}: ${h.title}, ${tests.length} 用例 VM 实跑)`,
      `LiveCodeBench v6 Algorithmic Synthesis (${h.id}: ${h.title}, ${tests.length} VM Tests)`,
    ),
    category: 'algorithmic_coding',
    pillar: 'algorithmic_coding',
    pillarLabel: pickText(locale, '前沿算法合成与超长时态推理', 'Algorithmic Synthesis & Long-Context'),
    sourceBenchmark: `LiveCodeBench v6 (${h.contestDate} ARC)`,
    weight,
    isGuardTask: false,
    questionCount: 1,
    variantId: `lcb-${h.id}-s${sessionIndex}`,
    maxTokens: 8192,
    recommendedTimeoutMs: 180_000,
    enableReasoning: true,
    prompt: `${prefix}Solve the following AtCoder Regular Contest problem (${h.id}: "${h.title}", contest date ${h.contestDate}) by writing a completely self-contained pure JavaScript function \`solve(input)\` (NO external imports/require, ES2022 + BigInt allowed).

Input/Output Contract:
- \`input\` is a single string containing the exact Standard Input described below.
- \`solve(input)\` MUST return a string (or number/BigInt) matching the exact Standard Output.
- Your code will be executed in an isolated Node.js VM against ${tests.length} official AtCoder public + hidden stress test cases (1000ms timeout per test; use \`BigInt\` or careful modular math whenever products exceed 2^53).

Problem Statement:
${h.content}

Return ONLY a valid JSON object with a single key \`code\` containing your JavaScript function \`function solve(input) { ... }\` (no markdown fences):
{"code":"function solve(input) { ... }"}`,
    groundTruth: { testCount: tests.length, publicTestCount: h.publicTestCount },
    evaluate: (text) => {
      const obj = extractFirstJsonObject(text);
      let code = obj && typeof obj.code === 'string' ? obj.code : null;
      if (!code) {
        const m = (text || '').match(/```(?:js|javascript)?\s*([\s\S]*?)```/i);
        if (m) code = m[1];
      }
      if (!code || !/function\s+solve|const\s+solve|let\s+solve|var\s+solve/.test(code)) {
        return {
          assertions: [{ name: 'solve_function_present', passed: false, severity: 'assertion', message: 'Missing solve(input) JS function.' }],
          score: 0,
          passed: false,
          diagnostic: 'Missing solve(input) function.',
        };
      }
      try {
        const ctx = vm.createContext({
          BigInt,
          Math,
          Array,
          Int32Array,
          Uint32Array,
          Float64Array,
          BigInt64Array,
          BigUint64Array,
          Map,
          Set,
          Number,
          String,
          Boolean,
          JSON,
          Object,
        });
        new vm.Script(`${code}\n;globalThis.__solve = solve;`).runInContext(ctx, { timeout: 500 });
        if (typeof (ctx as Record<string, unknown>).__solve !== 'function') {
          return {
            assertions: [{ name: 'solve_function_compiled', passed: false, severity: 'assertion', message: 'solve is not a function.' }],
            score: 0,
            passed: false,
            diagnostic: 'solve is not a function.',
          };
        }

        let passed = 0;
        let pubPassed = 0;
        const fails: string[] = [];
        for (let i = 0; i < tests.length; i += 1) {
          const tc = tests[i];
          (ctx as Record<string, unknown>).__in = tc.input;
          try {
            const out = new vm.Script('String(__solve(__in))').runInContext(ctx, { timeout: 1000 });
            const got = normalizeStdOut(out);
            const exp = normalizeStdOut(tc.output);
            if (got === exp) {
              passed += 1;
              if (i < h.publicTestCount) pubPassed += 1;
            } else if (fails.length < 3) {
              fails.push(`#${i + 1}(${got.slice(0, 16)}/${exp.slice(0, 16)})`);
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (fails.length < 3) fails.push(`#${i + 1}(${msg.slice(0, 26)})`);
          }
        }
        const exact = passed === tests.length;
        const detail = `${passed}/${tests.length} (pub ${pubPassed}/${h.publicTestCount})${fails.length ? ` | ${fails.join(' ')}` : ''}`;
        return {
          assertions: [
            { name: 'solve_function_compiled', passed: true, severity: 'assertion' },
            {
              name: 'public_tests',
              passed: pubPassed === h.publicTestCount,
              severity: 'assertion',
              expected: `${h.publicTestCount}/${h.publicTestCount}`,
              actual: `${pubPassed}/${h.publicTestCount}`,
            },
            {
              name: 'all_official_tests',
              passed: exact,
              severity: 'assertion',
              expected: `${tests.length}/${tests.length}`,
              actual: `${passed}/${tests.length}`,
            },
          ],
          score: exact ? 100 : 0,
          passed: exact,
          diagnostic: detail,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          assertions: [{ name: 'solve_function_compiled', passed: false, severity: 'assertion', message: msg.slice(0, 140) }],
          score: 0,
          passed: false,
          diagnostic: `Compile error: ${msg.slice(0, 120)}`,
        };
      }
    },
  };
}
