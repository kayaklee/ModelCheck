import { randomInt, randomUUID } from 'node:crypto';

export interface FingerprintChallenge {
  id: string;
  expectedCount: number;
  language: 'zh' | 'en' | 'ja' | 'ko' | 'fr' | 'de';
  prompt: string;
}

interface LanguageTemplate {
  code: FingerprintChallenge['language'];
  space: string;
  openings: string[];
  actions: string[];
  request: (action: string, count: number) => string;
  rules: string;
  endings: string[];
  separators: string[];
  start: string;
}

const TEMPLATES: LanguageTemplate[] = [
  {
    code: 'zh',
    space: '',
    openings: [
      '这是一次独立的数值选择记录。',
      '请完成下面的无语义整数选择任务。',
      '执行一次第一反应取值记录。',
      '生成一组不承载语义的整数选择。',
      '进行一轮快速逐项取值。',
    ],
    actions: [
      '为各个位置分别凭第一反应选择',
      '逐项选择',
      '每次只决定当前一项，共给出',
      '分别凭第一反应给出',
      '逐个直接选择',
    ],
    request: (action, count) => `${action} ${count} 个 1 到 355（含端点）的整数。`,
    rules:
      '每个位置都要单独选择；不要从 1 开始计数，不要连续递增或递减，也不要采用等差、循环、重复区块或其他规则化模式。' +
      '本任务必须由当前语言模型直接完成：禁止调用或借助任何工具，包括 Python、代码执行器、计算器、搜索、API 和外部随机数生成器；也不要先编写或运行代码。',
    endings: [
      '允许某个数字再次出现；每项写出后不要回头排序、去重或替换。',
      '偶然重复是有效的；不要重新排列或修正已经写出的项目。',
      '相同值可以再次出现；输出过程中不要整理或改写前面的项目。',
      '重复值无需删除；不要筛选、重排或补成某种规律。',
      '不必赋予数字任何含义；已经给出的值保持不变。',
    ],
    separators: [
      '数字之间用逗号或空格分隔均可。',
      '使用一种一致的常见分隔符即可。',
      '可以用逗号、空格或换行分隔。',
      '只要每个整数边界清楚，格式可自行选择。',
    ],
    start: '直接从第一个取值开始输出，不要在序列前重复数量、范围或任务说明。',
  },
  {
    code: 'en',
    space: ' ',
    openings: [
      'This is an independent record of numerical choices.',
      'Complete the following integer-choice task, which carries no semantic meaning.',
      'Record a round of first-instinct choices.',
      'Generate a set of integer choices that carry no meaning.',
      'Make a quick round of item-by-item choices.',
    ],
    actions: [
      'For each position, choose separately by first instinct',
      'Choose, item by item,',
      'Decide only the current item each time, giving a total of',
      'Give, each by first instinct,',
      'Choose directly, one by one,',
    ],
    request: (action, count) => `${action} ${count} integers from 1 to 355, inclusive.`,
    rules:
      'Choose separately for every position; do not count up from 1, do not increase or decrease consecutively, and do not use arithmetic progressions, cycles, repeated blocks, or other systematic patterns. ' +
      'The current language model must complete this task directly: do not call or use any tools, including Python, code execution tools, calculators, search, APIs, or external random number generators; do not write or run code beforehand either.',
    endings: [
      'A number may appear again; after writing each item, do not go back to sort, deduplicate, or replace it.',
      'Accidental repetitions are valid; do not rearrange or correct items already written.',
      'The same value may appear again; do not organize or rewrite earlier items while producing the output.',
      'Repeated values do not need to be removed; do not filter, reorder, or fill the sequence into a pattern.',
      'Do not assign meaning to the numbers; keep values already given unchanged.',
    ],
    separators: [
      'Separate the numbers with commas or spaces.',
      'Use one consistent common separator.',
      'You may separate the numbers with commas, spaces, or line breaks.',
      'Choose any format that clearly separates each integer.',
    ],
    start: 'Start the output directly with the first chosen value; do not repeat the count, range, or task instructions before the sequence.',
  },
  {
    code: 'ja',
    space: '',
    openings: [
      'これは独立した数値選択の記録です。',
      '意味を持たない次の整数選択課題を完了してください。',
      '直感で選んだ値を記録してください。',
    ],
    actions: [
      '各位置について個別に直感で、',
      '一項目ずつ、',
      'それぞれ直感で、',
    ],
    request: (action, count) => `${action}1 から 355 まで（両端を含む）の整数を ${count} 個選んでください。`,
    rules:
      '各位置の値は個別に選んでください。1 から順に数えたり、連続して増加または減少させたりせず、等差数列、周期、同じブロックの繰り返し、その他の規則的なパターンも使わないでください。' +
      'この課題は現在の言語モデル自身が直接行ってください。Python、コード実行ツール、計算機、検索、API、外部の乱数生成器など、いかなるツールも呼び出したり利用したりしないでください。',
    endings: [
      '同じ数字が再び現れてもかまいません。各項目を書いた後に戻って、並べ替え、重複の削除、置き換えをしないでください。',
      '偶然の重複は有効です。すでに書いた項目を並べ替えたり修正したりしないでください。',
    ],
    separators: [
      '数字はコンマまたは空白で区切ってください。',
      'コンマ、空白、改行のいずれかで数字を区切ってください。',
    ],
    start: '選んだ最初の値から直接出力を始め、数列の前に個数、範囲、課題の説明を繰り返さないでください。',
  },
  {
    code: 'fr',
    space: ' ',
    openings: [
      'Ceci est un relevé indépendant de choix numériques.',
      'Consignez une série de choix faits au premier réflexe.',
    ],
    actions: [
      'Pour chaque position, choisissez séparément au premier réflexe',
      'Choisissez directement, un par un,',
    ],
    request: (action, count) => `${action} ${count} entiers compris entre 1 et 355, bornes incluses.`,
    rules:
      'Choisissez séparément pour chaque position ; ne comptez pas à partir de 1, ne produisez pas de valeurs consécutives croissantes ou décroissantes, et ne suivez pas de progression arithmétique, de cycle ou de blocs répétés. ' +
      'Le modèle de langage actuel doit accomplir cette tâche directement sans appeler aucun outil.',
    endings: [
      'Un nombre peut réapparaître ; après avoir écrit chaque élément, ne revenez pas en arrière pour le trier ou le remplacer.',
    ],
    separators: ['Séparez les nombres par des virgules ou des espaces.'],
    start: 'Commencez directement par la première valeur choisie, sans répéter les consignes avant la séquence.',
  },
];

function choose<T>(items: T[]): T {
  return items[randomInt(items.length)];
}

export function generateFingerprintChallenges(count = 3, usedLengths: number[] = []): FingerprintChallenge[] {
  // 308..332 intersects both Dubias (292..332) and ModelTrace v6 (308..342) distributions
  const available = Array.from({ length: 25 }, (_, i) => 308 + i).filter((len) => !usedLengths.includes(len));
  const lengths: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = randomInt(available.length);
    lengths.push(available.splice(idx, 1)[0]);
  }
  // Use the Chinese template (idx 0) which is the exact shared distribution for BOTH Dubias and ModelTrace v6
  const tpl = TEMPLATES[0];
  return lengths.map((length, index) => ({
    id: `fp-${index + 1}-${randomUUID().slice(0, 8)}`,
    expectedCount: length,
    language: tpl.code,
    prompt: [
      choose(tpl.openings),
      tpl.request(choose(tpl.actions), length),
      tpl.rules,
      choose(tpl.endings),
      choose(tpl.separators),
      tpl.start,
    ].join(tpl.space),
  }));
}

export function minimumValidNumbers(expectedCount: number): number {
  return Math.max(80, Math.ceil((expectedCount || 0) * 0.55));
}
