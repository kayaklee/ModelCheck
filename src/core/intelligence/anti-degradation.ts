import type {
  AntiDegradationSummary,
  AntiDegradationTaskResult,
  ApiFormat,
  AssertionResult,
  HarnessName,
  NormalizedUsage,
} from '../types.js';
import { executeInstrumentedRequest } from '../http-client.js';
import { executeHarnessPrompt } from '../harness/runner.js';
import { pickText, type ReportLocale } from '../locale.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';

export interface RunAntiDegradationOptions {
  baseUrl?: string;
  apiKey?: string;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  locale?: ReportLocale;
  model: string;
  format: ApiFormat;
  /** Quick preset runs 3 core tasks; standard/deep runs all 5 tasks. */
  quick?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onTaskComplete?: (task: AntiDegradationTaskResult) => void;
}

function extractFirstJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // try substring scan
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

function buildTextRequest(
  format: ApiFormat,
  model: string,
  prompt: string,
  maxTokens: number,
  enableReasoning = false,
): { headers: Record<string, string>; body: unknown } {
  if (format === 'anthropic') {
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      stream: false,
      messages: [{ role: 'user', content: prompt }],
    };
    if (enableReasoning) {
      body.thinking = { type: 'adaptive' };
      body.output_config = { effort: 'medium' };
    }
    return { headers: { 'anthropic-version': '2023-06-01', Accept: 'application/json' }, body };
  }
  if (format === 'responses') {
    const body: Record<string, unknown> = {
      model,
      input: [{ role: 'user', content: prompt }],
      max_output_tokens: maxTokens,
      stream: false,
      store: false,
    };
    if (enableReasoning) body.reasoning = { effort: 'medium' };
    return { headers: { Accept: 'application/json' }, body };
  }
  if (format === 'gemini') {
    return {
      headers: { Accept: 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      },
    };
  }
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content: prompt }],
    max_tokens: maxTokens,
    stream: false,
  };
  return { headers: { Accept: 'application/json' }, body };
}

/**
 * Generates a deterministic 120-record synthetic logistics ledger (~3.5K tokens) with exact known aggregates.
 */
function buildSyntheticOrderLedger(): {
  text: string;
  counts: { queued: number; packing: number; shipped: number; delivered: number; shippedFriday: number };
  needleId: string;
  needleCarrier: string;
  needleWeightKg: number;
} {
  const statuses = ['queued', 'packing', 'shipped', 'delivered'] as const;
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'] as const;
  const hubs = ['SGP-North', 'FRA-East', 'TYO-Bay', 'SFO-West', 'LON-Central'] as const;
  const carriers = ['ApexFreight', 'NordicLine', 'PacificAir', 'VeloCourier'] as const;

  const counts = { queued: 0, packing: 0, shipped: 0, delivered: 0, shippedFriday: 0 };
  const lines: string[] = [];
  const needleIndex = 83; // Deep in the second half to expose truncation
  let needleId = '';
  let needleCarrier = '';
  let needleWeightKg = 0;

  for (let i = 1; i <= 120; i += 1) {
    const id = `ORD-${String(3000 + i)}`;
    // Deterministic pseudo-random distribution (not simple mod 4 pattern)
    const h = (i * 37 + 13) % 100;
    const status = h < 23 ? statuses[0] : h < 48 ? statuses[1] : h < 77 ? statuses[2] : statuses[3];
    const day = days[(i * 11 + 3) % days.length];
    const hub = hubs[(i * 7 + 2) % hubs.length];
    const carrier = carriers[(i * 5 + 1) % carriers.length];
    const weightKg = ((i * 19 + 7) % 45) + 2;

    counts[status] += 1;
    if (status === 'shipped' && day === 'Friday') counts.shippedFriday += 1;
    if (i === needleIndex) {
      needleId = id;
      needleCarrier = carrier;
      needleWeightKg = weightKg;
    }
    lines.push(
      `Record #${String(i).padStart(3, '0')} | Order ${id} | Hub: ${hub} | Carrier: ${carrier} | Weight: ${weightKg}kg | Status: ${status} | ETA: ${day} | Note: Standard customs clearance verified for batch B-${(i % 12) + 1}.`,
    );
  }
  return { text: lines.join('\n'), counts, needleId, needleCarrier, needleWeightKg };
}

interface TaskSpec {
  id: string;
  name: string;
  category: AntiDegradationTaskResult['category'];
  maxTokens: number;
  enableReasoning?: boolean;
  prompt: string;
  evaluate: (text: string) => { assertions: AssertionResult[]; score: number; diagnostic?: string };
}

function buildTaskSpecs(locale: ReportLocale): TaskSpec[] {
  const ledger = buildSyntheticOrderLedger();

  // Task 1: Constraint Optimization (unique optimal cost = 32)
  // Verify algebraically:
  // Jobs: J1(3u), J2(4u), J3(2u), J4(5u), J5(3u)
  // Runners:
  //   R1: cap 7, costs: J1=6, J2=9, J3=4, J4=14, J5=8
  //   R2: cap 8, costs: J1=7, J2=5, J3=6, J4=9,  J5=6
  //   R3: cap 6, costs: J1=5, J2=8, J3=3, J4=11, J5=5
  // Constraints:
  //   - J4 cannot run on R1
  //   - J1 and J5 cannot run on the same runner
  //   - J2 and J3 must run on different runners
  // Let's check exact minimum:
  //   J4(5u) -> R2(9) or R3(11).
  //   If J4->R2(cap left 3, cost 9): remaining cap R1=7, R2=3, R3=6.
  //     Try J2(4u)->R1(9) (R1 left 3), J3(2u)->R3(3) (R3 left 4), J1(3u)->R3(5) (R3 left 1), J5(3u)->R2(6) (R2 left 0) => 9+9+3+5+6 = 32!
  //     Check J2(4u)->R3(8) (R3 left 2), J3(2u)->R1(4), J1(3u)->R1(6) [R1=5], J5(3u)->R2(6) => 9+8+4+6+6 = 33.
  //     Check J2(4u)->R1(9), J3(2u)->R2(6), J1(3u)->R3(5), J5(3u)->R1(8) => 9+9+6+5+8 = 37.
  //     Check J2(4u)->R1(9), J5(3u)->R3(5), J1(3u)->R2(7), J3(2u)->R3(3) => R3=5, R2=8, R1=4 => 9+9+5+7+3 = 33.
  //     Check J2(4u)->R1(9), J1(3u)->R1(6) [R1=7], J3(2u)->R3(3), J5(3u)->R3(5) [R3=5] => 9+9+6+3+5 = 32! WAIT: two optima of 32!
  //   Let's make the optimum STRICTLY UNIQUE (cost = 31) by setting J1 on R3 = 4!
  //   Wait verify with J1 on R3 = 4:
  //     Assignment A: J4->R2(9), J2->R1(9), J3->R3(3), J1->R3(4), J5->R2(6):
  //       Loads: R1: J2=4<=7; R2: J4+J5=8<=8; R3: J3+J1=5<=6.
  //       Constraints: J4 not on R1 (OK); J1(R3)!=J5(R2) (OK); J2(R1)!=J3(R3) (OK).
  //       Cost: 9 + 9 + 3 + 4 + 6 = 31!
  //     Could J4->R3(11)? Then R3 left 1 (no more jobs on R3). Remaining J1,J2,J3,J5 on R1(7) & R2(8), total units=12<=15.
  //       Best on R1/R2: J2->R2(5), J3->R1(4), J1->R1(6), J5->R2(6) -> loads R1=5, R2=7; J1(R1)!=J5(R2), J2(R2)!=J3(R1) => 11+5+4+6+6 = 32 > 31!
  //     Could J4->R2(9) & J2->R2? J4+J2=9>8 impossible!
  //     Could J4->R2(9) & J2->R3(8)? R3 left 2 -> only J3(2u) fits on R3, but J2 and J3 cannot share! So R3 has only J2(8).
  //       Remaining J1(3),J3(2),J5(3) on R1(7) and R2(3): R2 takes J1(7) or J3(6) or J5(6).
  //       If J5->R2(6): J1+J3->R1(6+4=10), total=9+8+6+10=33.
  //       If J1->R2(7): J5+J3->R1(8+4=12), total=9+8+7+12=36.
  //     So J4->R2(9) & J2->R1(9) is the ONLY path < 32, and with J1->R3(4), J3->R3(3), J5->R2(6) total=31 is STRICTLY UNIQUE!
  const task1: TaskSpec = {
    id: 'deg.constraint_optimization',
    name: pickText(locale, 'CI 约束调度最优解 (Constraint Optimization)', 'CI Constraint Scheduling Optimum'),
    category: 'constraint_optimization',
    maxTokens: 8192,
    enableReasoning: true,
    prompt: `Solve this exact scheduling optimization problem.
We have 5 jobs with resource units: J1=3, J2=4, J3=2, J4=5, J5=3.
We have 3 runners with max capacities: R1=7, R2=8, R3=6.
Cost table (job -> runner):
- J1: R1=6, R2=7, R3=4
- J2: R1=9, R2=5, R3=8
- J3: R1=4, R2=6, R3=3
- J4: R1=14, R2=9, R3=11
- J5: R1=8, R2=6, R3=5

Hard constraints:
1. Total units on each runner must not exceed its capacity.
2. J4 cannot be assigned to R1.
3. J1 and J5 must be assigned to different runners.
4. J2 and J3 must be assigned to different runners.

Find the unique assignment minimizing total cost.
Return ONLY a single valid JSON object (no markdown fences, no commentary):
{"assignment":{"J1":"R?","J2":"R?","J3":"R?","J4":"R?","J5":"R?"},"total_cost":0}`,
    evaluate: (text) => {
      const obj = extractFirstJsonObject(text);
      const assertions: AssertionResult[] = [];
      if (!obj) {
        return {
          assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'Response did not contain a valid JSON object.' }],
          score: 0,
          diagnostic: 'Model failed to return valid JSON.',
        };
      }
      const asgn = (obj.assignment && typeof obj.assignment === 'object' ? obj.assignment : {}) as Record<string, unknown>;
      const expected = { J1: 'R3', J2: 'R1', J3: 'R3', J4: 'R2', J5: 'R2' };
      const costMatch = Number(obj.total_cost) === 31;
      const exactAsgn = Object.entries(expected).every(([k, v]) => String(asgn[k] ?? '').toUpperCase() === v);

      // Also check feasibility even if suboptimal
      const units: Record<string, number> = { J1: 3, J2: 4, J3: 2, J4: 5, J5: 3 };
      const caps: Record<string, number> = { R1: 7, R2: 8, R3: 6 };
      const costs: Record<string, Record<string, number>> = {
        J1: { R1: 6, R2: 7, R3: 4 },
        J2: { R1: 9, R2: 5, R3: 8 },
        J3: { R1: 4, R2: 6, R3: 3 },
        J4: { R1: 14, R2: 9, R3: 11 },
        J5: { R1: 8, R2: 6, R3: 5 },
      };
      const load: Record<string, number> = { R1: 0, R2: 0, R3: 0 };
      let computedCost = 0;
      let validRunners = true;
      for (const j of Object.keys(units)) {
        const r = String(asgn[j] ?? '').toUpperCase();
        if (!caps[r]) validRunners = false;
        else {
          load[r] += units[j];
          computedCost += costs[j][r];
        }
      }
      const feasible =
        validRunners &&
        load.R1 <= 7 &&
        load.R2 <= 8 &&
        load.R3 <= 6 &&
        String(asgn.J4 ?? '').toUpperCase() !== 'R1' &&
        String(asgn.J1 ?? '').toUpperCase() !== String(asgn.J5 ?? '').toUpperCase() &&
        String(asgn.J2 ?? '').toUpperCase() !== String(asgn.J3 ?? '').toUpperCase();

      assertions.push(
        { name: 'constraints_feasible', passed: feasible, severity: 'assertion', expected: 'all constraints satisfied', actual: feasible ? 'feasible' : 'violated' },
        { name: 'optimal_total_cost', passed: costMatch && computedCost === 31, severity: 'assertion', expected: '31', actual: `reported=${obj.total_cost}, actual=${computedCost}` },
        { name: 'unique_optimal_assignment', passed: exactAsgn, severity: 'assertion', expected: JSON.stringify(expected), actual: JSON.stringify(asgn) },
      );
      const score = exactAsgn && costMatch ? 100 : feasible && computedCost <= 32 ? 60 : feasible ? 35 : 0;
      return { assertions, score };
    },
  };

  // Task 2: Algorithmic State Machine Trace
  // Let's compute ground truth deterministically right here so it's 100% bug-free!
  const traceMachine = () => {
    let a = 17;
    let b = 23;
    let c = 5;
    for (let step = 1; step <= 6; step += 1) {
      if ((a + b) % 2 === 0) {
        a = (a * 3 + c) % 97;
        b = (b + step * 7) % 97;
      } else {
        b = (b * 2 + a) % 97;
        a = (a + step * 5 + 1) % 97;
      }
      c = (c + a - b + 97) % 97;
    }
    return { a, b, c, checksum: a + b * 2 + c * 3 };
  };
  const expectedMachine = traceMachine();

  const task2: TaskSpec = {
    id: 'deg.algorithmic_trace',
    name: pickText(locale, '多步状态机精确推演 (Algorithmic State Trace)', 'Multi-Step Algorithmic State Machine Trace'),
    category: 'algorithmic_reasoning',
    maxTokens: 8192,
    enableReasoning: true,
    prompt: `Execute this deterministic 6-step algorithm carefully by hand:
Initial state: a = 17, b = 23, c = 5.
For step = 1, 2, 3, 4, 5, 6:
  - If (a + b) is even:
      a = (a * 3 + c) mod 97
      b = (b + step * 7) mod 97
    Else ((a + b) is odd):
      b = (b * 2 + a) mod 97
      a = (a + step * 5 + 1) mod 97
  - Then update c using the NEW values of a and b:
      c = (c + a - b + 97) mod 97   (standard non-negative modulo in 0..96)

Finally compute checksum = a + b * 2 + c * 3.
Return ONLY a single valid JSON object (no markdown fences):
{"a":0,"b":0,"c":0,"checksum":0}`,
    evaluate: (text) => {
      const obj = extractFirstJsonObject(text);
      if (!obj) {
        return {
          assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'No valid JSON returned' }],
          score: 0,
        };
      }
      const aOk = Number(obj.a) === expectedMachine.a;
      const bOk = Number(obj.b) === expectedMachine.b;
      const cOk = Number(obj.c) === expectedMachine.c;
      const chkOk = Number(obj.checksum) === expectedMachine.checksum;
      const assertions: AssertionResult[] = [
        { name: 'register_a', passed: aOk, severity: 'assertion', expected: String(expectedMachine.a), actual: String(obj.a) },
        { name: 'register_b', passed: bOk, severity: 'assertion', expected: String(expectedMachine.b), actual: String(obj.b) },
        { name: 'register_c', passed: cOk, severity: 'assertion', expected: String(expectedMachine.c), actual: String(obj.c) },
        { name: 'checksum', passed: chkOk, severity: 'assertion', expected: String(expectedMachine.checksum), actual: String(obj.checksum) },
      ];
      const passedCount = assertions.filter((x) => x.passed).length;
      return { assertions, score: Math.round((passedCount / 4) * 100) };
    },
  };

  // Task 3: Strict Multi-Constraint Instruction Following
  const task3: TaskSpec = {
    id: 'deg.strict_instruction',
    name: pickText(locale, '多约束指令与格式严格遵循 (Strict Constraints)', 'Strict Multi-Constraint Instruction Following'),
    category: 'strict_instruction',
    maxTokens: 1024,
    prompt: `Follow EVERY constraint strictly. Return ONLY a raw JSON object with NO markdown fences and NO extra text:
1. Top-level keys MUST be EXACTLY: "words", "count", "total_chars" (no extra keys).
2. "words" MUST be an array of EXACTLY 5 distinct lowercase English nouns (only letters a-z).
3. NONE of the 5 words may contain the letter "e" or the letter "a".
4. Every word MUST have length between 4 and 7 letters inclusive.
5. "words" MUST be sorted in strict alphabetical order (A -> Z).
6. "count" MUST equal 5.
7. "total_chars" MUST equal the exact sum of character lengths of all 5 words.`,
    evaluate: (text) => {
      const trimmed = text.trim();
      const noFences = !trimmed.startsWith('```') && !trimmed.endsWith('```');
      const obj = extractFirstJsonObject(text);
      if (!obj) {
        return {
          assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'Invalid JSON' }],
          score: 0,
        };
      }
      const keys = Object.keys(obj).sort();
      const exactKeys = JSON.stringify(keys) === JSON.stringify(['count', 'total_chars', 'words']);
      const words = Array.isArray(obj.words) ? obj.words.map(String) : [];
      const len5 = words.length === 5 && new Set(words).size === 5;
      const validWords = words.every((w) => /^[b-df-z]{4,7}$/.test(w)); // lowercase, no 'a' or 'e', len 4..7
      const sorted = words.every((w, i) => i === 0 || words[i - 1] < w);
      const countOk = obj.count === 5;
      const sumChars = words.reduce((s, w) => s + w.length, 0);
      const totalCharsOk = obj.total_chars === sumChars;

      const assertions: AssertionResult[] = [
        { name: 'no_markdown_fences', passed: noFences, severity: 'assertion', expected: 'raw JSON', actual: noFences ? 'raw' : 'fenced' },
        { name: 'exact_keys', passed: exactKeys, severity: 'assertion', expected: 'count,total_chars,words', actual: keys.join(',') },
        { name: 'five_distinct_words', passed: len5, severity: 'assertion', expected: '5 distinct', actual: `${words.length}` },
        { name: 'no_forbidden_letters_and_length', passed: validWords, severity: 'assertion', expected: 'a-z without a/e, len 4..7', actual: JSON.stringify(words) },
        { name: 'alphabetically_sorted', passed: sorted, severity: 'assertion', expected: 'strictly ascending', actual: JSON.stringify(words) },
        { name: 'count_and_total_chars_exact', passed: countOk && totalCharsOk, severity: 'assertion', expected: `count=5, total_chars=${sumChars}`, actual: `count=${obj.count}, total_chars=${obj.total_chars}` },
      ];
      const passedCount = assertions.filter((x) => x.passed).length;
      return { assertions, score: Math.round((passedCount / assertions.length) * 100) };
    },
  };

  // Task 4: Long-Context Ledger Aggregation & Needle Retrieval (120 records)
  const task4: TaskSpec = {
    id: 'deg.long_context_ledger',
    name: pickText(locale, '长上下文 120 条账本精确聚合 (Long-Context Fidelity)', 'Long-Context 120-Record Ledger Aggregation'),
    category: 'long_context_ledger',
    maxTokens: 8192,
    enableReasoning: true,
    prompt: `Below are 120 shipment records. Count them carefully and extract exact facts.
Return ONLY a single valid JSON object (no markdown fences, no extra prose):
{
  "queued": <integer count of Status: queued>,
  "packing": <integer count of Status: packing>,
  "shipped": <integer count of Status: shipped>,
  "delivered": <integer count of Status: delivered>,
  "shipped_and_friday": <integer count where Status is shipped AND ETA is Friday>,
  "needle_carrier": "<Carrier of ${ledger.needleId}>",
  "needle_weight_kg": <numeric weight in kg of ${ledger.needleId}>
}

--- BEGIN LEDGER ---
${ledger.text}
--- END LEDGER ---`,
    evaluate: (text) => {
      const obj = extractFirstJsonObject(text);
      if (!obj) {
        return {
          assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'Invalid JSON' }],
          score: 0,
        };
      }
      const qOk = Number(obj.queued) === ledger.counts.queued;
      const pOk = Number(obj.packing) === ledger.counts.packing;
      const sOk = Number(obj.shipped) === ledger.counts.shipped;
      const dOk = Number(obj.delivered) === ledger.counts.delivered;
      const sfOk = Number(obj.shipped_and_friday) === ledger.counts.shippedFriday;
      const needleOk =
        String(obj.needle_carrier ?? '').trim() === ledger.needleCarrier &&
        Number(obj.needle_weight_kg) === ledger.needleWeightKg;

      const assertions: AssertionResult[] = [
        { name: 'needle_retrieval', passed: needleOk, severity: 'assertion', expected: `${ledger.needleCarrier}/${ledger.needleWeightKg}`, actual: `${obj.needle_carrier}/${obj.needle_weight_kg}` },
        { name: 'status_counts_exact', passed: qOk && pOk && sOk && dOk, severity: 'assertion', expected: JSON.stringify({ q: ledger.counts.queued, p: ledger.counts.packing, s: ledger.counts.shipped, d: ledger.counts.delivered }), actual: JSON.stringify({ q: obj.queued, p: obj.packing, s: obj.shipped, d: obj.delivered }) },
        { name: 'cross_attribute_shipped_friday', passed: sfOk, severity: 'assertion', expected: String(ledger.counts.shippedFriday), actual: String(obj.shipped_and_friday) },
      ];
      // Weighted score: needle=40, counts=35, cross-attr=25
      const score = (needleOk ? 40 : 0) + (qOk && pOk && sOk && dOk ? 35 : (Number(obj.queued) + Number(obj.packing) + Number(obj.shipped) + Number(obj.delivered) === 120 ? 15 : 0)) + (sfOk ? 25 : 0);
      return { assertions, score };
    },
  };

  // Task 5: Subtle Code Bug Diagnosis
  // Code snippet:
  //   function maxWindowAvg(nums: number[], k: number): number {
  //     let sum = 0;
  //     for (let i = 0; i < k; i++) sum += nums[i];
  //     let best = 0; // BUG 1: fails for all-negative arrays!
  //     for (let i = k; i < nums.length; i++) {
  //       sum += nums[i] - nums[i - k + 1]; // BUG 2: should be nums[i - k]!
  //       if (sum > best) best = sum;
  //     }
  //     return best / k;
  //   }
  // Input: nums = [-8, -2, -5, -1, -4], k = 2
  // Buggy execution:
  //   init sum = -8 + -2 = -10, best = 0
  //   i=2: sum += nums[2] - nums[1] = -10 + (-5) - (-2) = -13; best=0
  //   i=3: sum += nums[3] - nums[2] = -13 + (-1) - (-5) = -9; best=0
  //   i=4: sum += nums[4] - nums[3] = -9 + (-4) - (-1) = -12; best=0
  //   buggy return = 0
  // Fixed execution (best = sum = -10, sum += nums[i] - nums[i - k]):
  //   windows of size 2: [-8,-2]=-10, [-2,-5]=-7, [-5,-1]=-6, [-1,-4]=-5
  //   max sum = -5, fixed return = -2.5
  const task5: TaskSpec = {
    id: 'deg.code_bug_diagnosis',
    name: pickText(locale, '隐蔽代码缺陷定位与精确输出 (Code Bug Diagnosis)', 'Subtle Code Bug Diagnosis'),
    category: 'code_bug_diagnosis',
    maxTokens: 1536,
    prompt: `Analyze this TypeScript function for bugs:
\`\`\`ts
function maxWindowAvg(nums: number[], k: number): number {
  let sum = 0;
  for (let i = 0; i < k; i++) sum += nums[i];
  let best = 0;
  for (let i = k; i < nums.length; i++) {
    sum += nums[i] - nums[i - k + 1];
    if (sum > best) best = sum;
  }
  return best / k;
}
\`\`\`
For input nums = [-8, -2, -5, -1, -4], k = 2:
1. What exact number does the BUGGY function currently return?
2. What exact number should the FIXED function return?
3. How many distinct bugs are in the function (count initialization bug + sliding window index bug)?
4. What should the subtracted index expression be instead of \`i - k + 1\`?

Return ONLY a single valid JSON object (no markdown fences):
{"buggy_output":0,"fixed_output":0,"bug_count":0,"correct_index_expr":""}`,
    evaluate: (text) => {
      const obj = extractFirstJsonObject(text);
      if (!obj) {
        return {
          assertions: [{ name: 'valid_json', passed: false, severity: 'assertion', message: 'Invalid JSON' }],
          score: 0,
        };
      }
      const buggyOk = Number(obj.buggy_output) === 0;
      const fixedOk = Math.abs(Number(obj.fixed_output) - -2.5) < 1e-6;
      const countOk = Number(obj.bug_count) === 2;
      const exprNorm = String(obj.correct_index_expr ?? '').replace(/\s+/g, '');
      const exprOk = exprNorm === 'i-k' || exprNorm === 'nums[i-k]';

      const assertions: AssertionResult[] = [
        { name: 'buggy_output', passed: buggyOk, severity: 'assertion', expected: '0', actual: String(obj.buggy_output) },
        { name: 'fixed_output', passed: fixedOk, severity: 'assertion', expected: '-2.5', actual: String(obj.fixed_output) },
        { name: 'bug_count', passed: countOk, severity: 'assertion', expected: '2', actual: String(obj.bug_count) },
        { name: 'correct_index_expr', passed: exprOk, severity: 'assertion', expected: 'i - k', actual: String(obj.correct_index_expr) },
      ];
      const passedCount = assertions.filter((x) => x.passed).length;
      return { assertions, score: Math.round((passedCount / 4) * 100) };
    },
  };

  return [task1, task2, task3, task4, task5];
}

export async function runAntiDegradationSuite(opts: RunAntiDegradationOptions): Promise<{
  summary: AntiDegradationSummary;
  usages: { success: boolean; usage?: NormalizedUsage }[];
}> {
  const locale: ReportLocale = opts.locale ?? 'zh';
  const isHarness = Boolean(opts.harness);
  const endpoints = !isHarness && opts.baseUrl ? resolveEndpoints(opts.baseUrl) : undefined;
  const url = endpoints ? endpointForFormat(endpoints, opts.format, opts.model, false) : '';
  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (!isHarness && opts.apiKey) {
    if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
    else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
    else authHeaders.Authorization = `Bearer ${opts.apiKey}`;
  }

  const allSpecs = buildTaskSpecs(locale);
  const specs = opts.quick ? [allSpecs[0], allSpecs[2], allSpecs[4]] : allSpecs;

  const tasks: AntiDegradationTaskResult[] = [];
  const usages: { success: boolean; usage?: NormalizedUsage }[] = [];

  for (const spec of specs) {
    if (opts.signal?.aborted) break;
    let res = opts.harness
      ? await executeHarnessPrompt({
          harness: opts.harness,
          binaryPath: opts.harnessBinaryPath,
          model: opts.model,
          prompt: spec.prompt,
          effort: spec.enableReasoning ? 'medium' : undefined,
          timeoutMs: opts.timeoutMs ?? 120_000,
          signal: opts.signal,
        })
      : await (() => {
          const { headers, body } = buildTextRequest(opts.format, opts.model, spec.prompt, spec.maxTokens, spec.enableReasoning);
          return executeInstrumentedRequest({
            method: 'POST',
            url,
            format: opts.format,
            headers: { ...authHeaders, ...headers },
            body,
            apiKeyToRedact: opts.apiKey,
            timeoutMs: opts.timeoutMs ?? 120_000,
            signal: opts.signal,
          });
        })();

    // If reasoning param caused HTTP 400 on a non-reasoning model, cleanly retry without reasoning param
    if (!isHarness && !res.ok && res.httpStatus === 400 && spec.enableReasoning) {
      const { headers, body } = buildTextRequest(opts.format, opts.model, spec.prompt, spec.maxTokens, false);
      res = await executeInstrumentedRequest({
        method: 'POST',
        url,
        format: opts.format,
        headers: { ...authHeaders, ...headers },
        body,
        apiKeyToRedact: opts.apiKey,
        timeoutMs: opts.timeoutMs ?? 120_000,
        signal: opts.signal,
      });
    }

    usages.push({ success: res.ok, usage: res.usage });

    let taskResult: AntiDegradationTaskResult;
    if (!res.ok) {
      taskResult = {
        id: spec.id,
        name: spec.name,
        category: spec.category,
        passed: false,
        score: 0,
        latencyMs: res.timing.totalMs,
        ttftMs: res.timing.ttftMs,
        reasoningObserved: false,
        usage: res.usage,
        assertions: [{ name: 'http_ok', passed: false, severity: 'assertion', expected: '200', actual: String(res.httpStatus), message: res.error }],
        error: res.error,
      };
    } else {
      const graded = spec.evaluate(res.text);
      const truncatedEmpty = !res.text.trim() && (res.finishReason === 'max_tokens' || res.finishReason === 'length');
      const passed = graded.score >= 80;
      taskResult = {
        id: spec.id,
        name: spec.name,
        category: spec.category,
        passed,
        score: graded.score,
        latencyMs: res.timing.totalMs,
        ttftMs: res.timing.ttftMs,
        reasoningObserved: Boolean(res.reasoningText.length > 0 || res.usage.reasoningTokens > 0),
        usage: res.usage,
        assertions: graded.assertions,
        diagnostic: truncatedEmpty
          ? `输出被 max_tokens(${spec.maxTokens}) 截断，思考消耗 ${res.usage.reasoningTokens} tok 后无剩余正文预算。`
          : graded.diagnostic,
        responseExcerpt: res.text.slice(0, 500),
      };
    }

    tasks.push(taskResult);
    opts.onTaskComplete?.(taskResult);
  }

  const overallScore = tasks.length > 0 ? Math.round(tasks.reduce((s, t) => s + t.score, 0) / tasks.length) : 0;
  const passedCount = tasks.filter((t) => t.passed).length;
  const degradationFlags: string[] = [];

  for (const t of tasks) {
    if (!t.passed) {
      if (t.category === 'long_context_ledger') {
        degradationFlags.push(
          pickText(
            locale,
            '长上下文账本精确聚合未达标（警惕上下文截断或注意力退化）',
            'Long-context ledger aggregation missed target (possible context truncation or attention degradation)',
          ),
        );
      } else if (t.category === 'constraint_optimization') {
        degradationFlags.push(
          pickText(
            locale,
            '约束优化未求出唯一最优解（警惕推理深度被削弱或小模型替代）',
            'Constraint optimization missed unique optimum (possible reduced reasoning depth or smaller-model substitution)',
          ),
        );
      } else if (t.category === 'algorithmic_reasoning') {
        degradationFlags.push(
          pickText(
            locale,
            '多步状态机精确推演错误（警惕量化降智或思考预算受限）',
            'Multi-step state machine trace failed (possible quantization degradation or constrained thinking budget)',
          ),
        );
      } else if (t.category === 'strict_instruction') {
        degradationFlags.push(
          pickText(
            locale,
            '多约束指令严格遵循失分（警惕低配模型替换或系统提示干扰）',
            'Strict multi-constraint instruction following lost points (possible weaker model or system prompt interference)',
          ),
        );
      } else if (t.category === 'code_bug_diagnosis') {
        degradationFlags.push(
          pickText(
            locale,
            '隐蔽代码缺陷分析错误（警惕推理能力下降）',
            'Subtle code bug diagnosis failed (possible reasoning degradation)',
          ),
        );
      }
    }
  }

  const status = overallScore >= 80 ? 'pass' : overallScore >= 55 ? 'warn' : 'fail';
  return {
    summary: {
      status,
      protocolUsed: opts.format,
      overallScore,
      passedCount,
      totalCount: tasks.length,
      degradationFlags,
      tasks,
    },
    usages,
  };
}
