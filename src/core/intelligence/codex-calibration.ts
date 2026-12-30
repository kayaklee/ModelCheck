import { readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  CodexQualityBaseline, CodexQualitySample, QualityLimits, QualityVerdict,
} from '../types.js';
import { qualityReferences } from './codex-quality-reference.js';
import { resolveDataDir } from './task-types.js';

// 题面、预期值及四项上限与 sub-club c25419f 的 codexquality 对齐。题号和顺序保留，便于复测。
export const grids = [
  { blocked: [[1, 2], [2, 4], [4, 3]], checkpoint: [3, 2], answer: '105' },
  { blocked: [[2, 1], [4, 2], [3, 4]], checkpoint: [2, 3], answer: '105' },
  { blocked: [[2, 1], [1, 4], [4, 4]], checkpoint: [3, 3], answer: '88' },
  { blocked: [[1, 1], [2, 5], [5, 4]], checkpoint: [3, 3], answer: '88' },
];

export function gridQuestion(index: number) {
  const { blocked, checkpoint, answer } = grids[index];
  const cell = (p: number[]) => '(' + p.join(', ') + ')';
  const [a, b, c] = blocked.map(cell);
  const prompt = [
    'On an integer grid from (0, 0) to (6, 6), each step moves either (+1, 0) or (0, +1).',
    'The cells ' + a + ', ' + b + ', and ' + c + ' are blocked and cannot be visited.',
    'Every valid path MUST pass through the checkpoint cell ' + cell(checkpoint) + '.',
    'How many distinct valid paths go from (0, 0) to (6, 6)?',
    'End your response with a single line strictly in the format:',
    'FINAL_ANSWER: <integer>',
  ].join('\n');
  return { id: 'P2_grid_dp-' + (index + 1), prompt, answer };
}

interface Calibration {
  source: string;
  limits: QualityLimits;
  baselines: CodexQualityBaseline[];
}
let calibration: Calibration | undefined;

// 路由前缀与快照日期常由网关增删。保留完整版本及尺寸，防止把相邻 SKU 当成已有基线。
function modelKey(model: string) {
  return model.trim().split('/').at(-1)!.toLowerCase()
    .replace(/-(?:20\d\d-\d\d-\d\d|20\d{6}|latest)$/, '');
}

export function calibrationFor(model: string) {
  const { source, limits, baselines } = calibration ??= JSON.parse(
    readFileSync(path.join(resolveDataDir(), 'codex_quality_baselines.json'), 'utf8'),
  ) as Calibration;
  const key = modelKey(model);
  return { source, limits, baseline: baselines.find(b => b.model === key), ...qualityReferences(key) };
}

export function finalAnswer(text: string): string | undefined {
  // 仅保留数值，不把模型正文或网关回显写入报告。最后一个显式答案优先于正文中的整数。
  const marked = [...text.matchAll(/FINAL_ANSWER\s*[:：]\s*\*{0,2}([^\s*]+)/gi)].at(-1);
  const boxed = [...text.matchAll(/\\boxed\{\s*([^}]+?)\s*\}/g)].at(-1);
  const answer = marked?.[1].replace(/[.,;。；]+$/, '') ?? boxed?.[1] ?? text.match(/(-?\d+)\s*$/)?.[1];
  return answer && /^-?\d{1,32}$/.test(answer) ? answer : undefined;
}

export function evaluateCalibration(sample: CodexQualitySample, model: string | undefined, limits: QualityLimits) {
  const evidence = sample.evidence;
  if (sample.httpStatus === 403) {
    evidence.push('http_403');
    sample.ruleVerdict = 'suspect';
    sample.score = 60;
    return;
  }
  if (sample.outcome !== 'completed') return;
  const mismatch = !!model && !!sample.reportedModel && modelKey(model) !== modelKey(sample.reportedModel);
  if (mismatch) evidence.push('model_mismatch');
  if (!sample.reportedModel) evidence.push('missing_model');
  sample.passed = sample.actualAnswer === sample.expectedAnswer;
  if (!sample.passed) evidence.push('wrong_answer');
  const { reasoningTokens, outputTokens } = sample;
  if (reasoningTokens === undefined || outputTokens === undefined) {
    evidence.push('missing_usage');
  } else if (!outputTokens || reasoningTokens > outputTokens) {
    evidence.push('invalid_usage');
  } else {
    sample.reasoningRatio = reasoningTokens / outputTokens;
  }
  let breaches = 0;
  // 接口未上报 token 时不能把归一化用量中的默认 0 当成健康样本。可选字段也只看实测值。
  if (!evidence.includes('effort_mismatch')) {
    for (const key of Object.keys(limits) as (keyof QualityLimits)[]) {
      if (key === 'reasoningTokens' && evidence.includes('invalid_usage')) continue;
      const value = sample[key];
      if (value !== undefined && value > limits[key]) {
        evidence.push(key);
        breaches++;
      }
    }
  }
  if (mismatch || !sample.passed || breaches >= 2) {
    sample.ruleVerdict = 'degraded';
    sample.score = Math.max(5, Math.min(45, 100 - 22 * breaches - 35 * Number(mismatch) - 35 * Number(!sample.passed)));
  } else if (breaches === 1) {
    sample.ruleVerdict = 'suspect';
    sample.score = 65;
  } else if (sample.reasoningRatio !== undefined && sample.reportedModel && !evidence.includes('effort_mismatch')) {
    sample.ruleVerdict = 'normal';
    sample.score = 100;
  }
}

// 官方直连也会因短回答或长摘要触发单项疑似。只有能核实型号、答案和两项核心实测值时
// 才按观察项处理。单项疑似意味着其余指标未越过本轮配置的上限。
function observationOnly(s: CodexQualitySample, model?: string) {
  return s.ruleVerdict === 'suspect' && s.evidence.length === 1 &&
    (s.evidence[0] === 'summaryChars' || s.evidence[0] === 'reasoningRatio') &&
    s.outcome === 'completed' && s.httpStatus === 200 && s.passed &&
    !!model && !!s.reportedModel && modelKey(model) === modelKey(s.reportedModel) &&
    s.reasoningRatio !== undefined && (s.reasoningTokens ?? 0) > 0 && (s.encryptedContentBytes ?? 0) > 0;
}

// 原规则计数用于逐轮追溯。仅在多轮投票中将观察项计入正常票，不扩大部分成功的权重。
export function summarizeQuality(samples: CodexQualitySample[], planned: number, model?: string) {
  const ruleCounts: Record<QualityVerdict, number> = { normal: 0, suspect: 0, degraded: 0, unknown: 0 };
  const observationRounds: number[] = [];
  for (const sample of samples) {
    ruleCounts[sample.ruleVerdict]++;
    if (observationOnly(sample, model)) observationRounds.push(sample.round);
  }
  let verdict: QualityVerdict = 'unknown';
  if (ruleCounts.degraded > planned / 2) verdict = 'degraded';
  else if (ruleCounts.degraded || ruleCounts.suspect > observationRounds.length) verdict = 'suspect';
  else if (ruleCounts.normal + observationRounds.length > planned / 2) verdict = 'normal';
  return { verdict, ruleCounts, observationRounds };
}
