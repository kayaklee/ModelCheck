import { execFileSync } from 'node:child_process';

export type ReportLocale = 'zh' | 'en';

const POSIX_GENERIC_LOCALES = new Set(['c', 'posix', 'c.utf-8', 'c.utf8']);

let cachedDarwinLocale: string | null | undefined;

function readDarwinSystemLocale(): string | null {
  if (cachedDarwinLocale !== undefined) return cachedDarwinLocale;
  if (process.platform !== 'darwin') {
    cachedDarwinLocale = null;
    return null;
  }
  try {
    const langsOut = execFileSync('defaults', ['read', '-g', 'AppleLanguages'], {
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = /"([^"]+)"/.exec(langsOut) ?? /\(\s*([A-Za-z0-9_-]+)/.exec(langsOut);
    if (m?.[1]) {
      cachedDarwinLocale = m[1].trim();
      return cachedDarwinLocale;
    }
  } catch {
    // Fallback to AppleLocale
  }
  try {
    const localeOut = execFileSync('defaults', ['read', '-g', 'AppleLocale'], {
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (localeOut) {
      cachedDarwinLocale = localeOut;
      return cachedDarwinLocale;
    }
  } catch {
    // Ignore when blocked by restricted environment
  }
  cachedDarwinLocale = null;
  return null;
}

export function isChineseLocaleTag(tag: string): boolean {
  return /^zh(?:[-_]|$)/i.test(tag.trim());
}

/**
 * Resolves report language (`'zh'` or `'en'`) according to the local OS/environment language.
 * Rule: Chinese locales -> `'zh'`, all non-Chinese locales -> `'en'`.
 */
export function detectSystemLocale(
  override?: string | null,
  env: Record<string, string | undefined> = process.env,
  darwinLocaleOverride?: string | null,
): ReportLocale {
  const cleanOverride = override?.trim();
  if (cleanOverride && cleanOverride.toLowerCase() !== 'auto') {
    return isChineseLocaleTag(cleanOverride) ? 'zh' : 'en';
  }

  const envLangPref = env.MODEL_CHECK_LANG?.trim();
  if (envLangPref && envLangPref.toLowerCase() !== 'auto') {
    return isChineseLocaleTag(envLangPref) ? 'zh' : 'en';
  }

  const envCandidates = [env.LC_ALL, env.LC_MESSAGES, env.LANG, env.LANGUAGE];
  for (const raw of envCandidates) {
    if (!raw) continue;
    const first = raw.split(':')[0]?.trim() ?? '';
    const cleaned = first.split('.')[0]?.split('@')[0]?.trim() ?? '';
    if (!cleaned || POSIX_GENERIC_LOCALES.has(first.toLowerCase()) || POSIX_GENERIC_LOCALES.has(cleaned.toLowerCase())) {
      continue;
    }
    return isChineseLocaleTag(cleaned) ? 'zh' : 'en';
  }

  const darwinLocale = darwinLocaleOverride !== undefined ? darwinLocaleOverride : readDarwinSystemLocale();
  if (darwinLocale) {
    return isChineseLocaleTag(darwinLocale) ? 'zh' : 'en';
  }

  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (intlLocale) {
      return isChineseLocaleTag(intlLocale) ? 'zh' : 'en';
    }
  } catch {
    // Fallback below
  }

  return 'en';
}

export function pickText(locale: ReportLocale, zh: string, en: string): string {
  return locale === 'zh' ? zh : en;
}
