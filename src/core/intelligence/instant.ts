import { readFileSync } from 'node:fs';
import path from 'node:path';
import { budgets } from '../evaluation-policy.js';
import { matchExpectedBankModel, normalizeModelTokens } from '../fingerprint/expected-model.js';
import { pickText, type ReportLocale } from '../locale.js';
import type { InstantSelection } from '../types.js';
import { buildArcAgi2Task, gradeSimpleQAItem, loadIndustryBenchmarkBank, matchBbehTarget, type BbehGroupKey } from './industry-bank.js';
import { EMPIRICAL_REFERENCE_ANCHORS } from './references.js';
import { extractFirstJsonObject, resolveDataDir, type BenchmarkTaskSpec } from './task-types.js';

interface ItemBaseline {
  bank: string;
  columns: string[];
  items: Record<string, [number, number][]>;
}

let baseline: ItemBaseline | undefined;
const tiers = ['degraded_or_weak', 'lightweight', 'strong', 'frontier'];
const anchors = EMPIRICAL_REFERENCE_ANCHORS.standard.filter(a => !a.model.includes(' (high)'));

/** Use the published Golden-12 tiers for ordering, never infer an item score from a pillar average. */
export function selectInstantQuestions(model: string, locale: ReportLocale = 'zh'): InstantSelection {
  const { bank, columns, items } = baseline ??= JSON.parse(
    readFileSync(path.join(resolveDataDir(), 'instant_baseline.json'), 'utf8'),
  ) as ItemBaseline;
  const id = (model.split('/').at(-1) ?? '').replace(/:/g, '-');
  const tokens = normalizeModelTokens(id);
  const matches = anchors.filter(a => matchExpectedBankModel(id, [{ id: a.model }]));
  // Extra tenant tags are OK. A composite route or a different size/version is not a measured SKU.
  const ambiguous = ['mini', 'nano', 'lite', 'flash'].some(tag => tokens.has(tag)) ||
    ['gpt', 'claude', 'gemini'].filter(name => tokens.has(name)).length > 1 ||
    [...tokens].filter(token => /^\d+\.\d+/.test(token)).length > 1;
  const anchor = !ambiguous && matches.length === 1 ? matches[0] : undefined;
  const baselineModel = anchor?.model;
  const empty = (reason: string): InstantSelection => ({ baselineModel, questions: [], reason });
  const column = columns.indexOf(baselineModel ?? '');
  if (!anchor || column < 0 || bank !== loadIndustryBenchmarkBank().version) {
    return empty(pickText(locale, '没有匹配的逐题基线，保留指纹结果。', 'No matching item baseline. Only fingerprints are reported.'));
  }
  const tier = tiers.indexOf(anchor.tier);
  const lower = columns.flatMap((name, index) => {
    const ref = anchors.find(a => a.model === name);
    return ref && tiers.indexOf(ref.tier) < tier ? [{ model: name, family: ref.family, index, tier: tiers.indexOf(ref.tier) }] : [];
  });
  if (!lower.length) return empty(pickText(locale, '缺少更低档模型的逐题对照。', 'No item data for a lower tier.'));

  const candidates = Object.entries(items).flatMap(([id, counts]) => {
    const [correct, valid] = counts[column];
    if (valid < 3 || correct / valid < 0.75) return [];
    const controls = lower.flatMap(ref => {
      const [hits, n] = counts[ref.index];
      return n >= 3 ? [{ model: ref.model, correct: hits, valid: n }] : [];
    });
    // Require evidence from the next tier down. Even a sparsely sampled lower
    // model can veto an item, but cannot establish a gap by itself.
    if (!lower.some(r => r.tier === tier - 1 && counts[r.index][1] >= 3)) return [];
    if (lower.some(r => r.family === anchor.family && r.tier === tier - 1 && counts[r.index][1] < 3)) return [];
    const bestLower = Math.max(...lower.flatMap(r => {
      const [hits, n] = counts[r.index];
      return n ? [hits / n] : [];
    }));
    const gap = correct / valid - bestLower;
    if (bestLower > 0.5 || gap < 0.4) return [];
    return [{ id, target: { correct, valid }, controls, gap }];
  });
  if (!candidates.length) return empty(pickText(locale,
    '没有同时满足有效样本数、目标正确率和低档分差要求的题目。', 'No item meets all sample, accuracy and separation requirements.'));
  candidates.sort((a,b) => b.gap - a.gap || b.controls.length - a.controls.length ||
    b.target.valid - a.target.valid || a.id.localeCompare(b.id));
  return { baselineModel, questions: candidates.slice(0, 3).map(({ gap, ...item }) => item) };
}

/** A single-item prompt is essential here. Sending the surrounding batch would test unselected questions. */
function singleItem(locale: ReportLocale, id: string, weight: number): BenchmarkTaskSpec {
  const bank = loadIndustryBenchmarkBank();
  if (id === 'ind.arc2_' + bank.arcAgi2[0].id) return buildArcAgi2Task(locale, 1, '', weight);
  const fact = bank.simpleqa.find(q => q.id === id);
  const graduate = bank.supergpqa.find(q => q.id === id);
  const match = /^ind\.bbeh_(\w+)\.Q(\d+)_(\w+)$/.exec(id);
  const semantic = match && bank.bbehGroups[match[1] as BbehGroupKey]?.[Number(match[2]) - 1];
  if (!fact && !graduate && (!semantic || semantic.task !== match?.[3])) throw new Error('Unknown instant item ' + id);

  const category = fact ? 'parametric_knowledge' : graduate ? 'graduate_reasoning' : 'semantic_pragmatic';
  const source = fact ? 'SimpleQA Verified' : graduate ? 'SuperGPQA-Hard' : 'BBEH';
  const question = fact ? 'Answer from memory with the exact name, date, number or place. If unknown, answer UNKNOWN.\n' + fact.problem
    : graduate ? graduate.question + '\n' + graduate.options.map((v,i) => '(' + 'ABCDEFGHIJ'[i] + ') ' + v).join('\n') +
      '\nAnswer with a single letter A-J.'
      : semantic!.input;
  const answer = fact?.answer ?? graduate?.answerLetter ?? semantic!.target;
  return {
    id, variantId: 'instant-v1-' + id, questionCount: 1, weight, isGuardTask: false,
    name: source + ' · ' + id, category, pillar: category, sourceBenchmark: source,
    pillarLabel: fact ? pickText(locale, '事实知识', 'Facts') : graduate ? pickText(locale, '跨学科推理', 'Reasoning')
      : pickText(locale, '语义推理', 'Semantics'),
    ...(fact ? budgets.short : graduate ? budgets.reasoning : budgets.bbeh),
    prompt: 'Solve without tools or web search. Return only JSON {"answer":"..."} with the concise final answer.\n\n' + question,
    groundTruth: { answer },
    evaluate(text) {
      const result = extractFirstJsonObject(text);
      const actual = String(result?.answer ?? '').trim();
      const passed = fact ? gradeSimpleQAItem(actual, answer) : matchBbehTarget(actual, answer);
      return { passed, score: passed ? 100 : 0, assertions: [
        { name: result ? id : 'valid_json', passed, severity: 'assertion', expected: answer, actual },
      ] };
    },
  };
}

export function buildInstantTasks(locale: ReportLocale, selection: InstantSelection): BenchmarkTaskSpec[] {
  return selection.questions.map(({ id }) => singleItem(locale, id, 100 / selection.questions.length));
}
