import { execFile } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { detectSystemLocale, type ReportLocale } from './locale.js';
import { formatInteractiveHtmlReport } from './html-reporter.js';
import type { AuditReport } from './types.js';

export interface GeneratePdfOptions {
  locale?: ReportLocale;
  timeoutMs?: number;
  browserPath?: string;
}

export interface GeneratePdfResult {
  ok: boolean;
  pdfPath?: string;
  browserUsed?: string;
  sizeBytes?: number;
  error?: string;
}

function isExecutable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolvePdfBrowserBinary(override?: string): string | null {
  const envPath = override?.trim() || process.env.MODEL_CHECK_CHROME_PATH?.trim() || process.env.CHROME_PATH?.trim();
  if (envPath && existsSync(envPath)) return envPath;

  const candidates: string[] = [];
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    );
  } else if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localApp = process.env.LOCALAPPDATA || '';
    candidates.push(
      path.join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(localApp, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'),
    );
  } else {
    const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      for (const dir of pathDirs) {
        candidates.push(path.join(dir, name));
      }
    }
  }

  for (const c of candidates) {
    if (c && existsSync(c) && (process.platform === 'win32' || isExecutable(c))) {
      return c;
    }
  }
  return null;
}

function runChromePrint(
  browserPath: string,
  headlessFlag: string,
  htmlUrl: string,
  pdfPath: string,
  userDataDir: string,
  timeoutMs: number,
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const args = [
      headlessFlag,
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--no-first-run',
      '--no-default-browser-check',
      '--no-pdf-header-footer',
      '--virtual-time-budget=6000',
      `--user-data-dir=${userDataDir}`,
      `--print-to-pdf=${pdfPath}`,
      htmlUrl,
    ];
    execFile(
      browserPath,
      args,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        const rawCode = (err as { code?: number | string } | null)?.code;
        const code = err ? (typeof rawCode === 'number' ? rawCode : 1) : 0;
        resolve({ code, stderr: String(stderr ?? '') });
      },
    );
  });
}

function isValidPdfFile(filePath: string): { valid: boolean; sizeBytes: number } {
  if (!existsSync(filePath)) return { valid: false, sizeBytes: 0 };
  const sizeBytes = statSync(filePath).size;
  if (sizeBytes < 200) return { valid: false, sizeBytes };
  const head = readFileSync(filePath).subarray(0, 5).toString('ascii');
  return { valid: head === '%PDF-', sizeBytes };
}

/**
 * Generates an A4 portrait PDF report with all interactive tabs, accordions,
 * and assertions cleanly expanded for print readability.
 */
export async function generateA4PdfReport(
  report: AuditReport,
  outputPdfPath: string,
  options: GeneratePdfOptions = {},
): Promise<GeneratePdfResult> {
  const locale = options.locale ?? report.locale ?? detectSystemLocale();
  const browserPath = resolvePdfBrowserBinary(options.browserPath);
  if (!browserPath) {
    return {
      ok: false,
      error:
        'No Chromium/Chrome/Edge browser found for A4 PDF rendering. Install Chrome/Chromium or set MODEL_CHECK_CHROME_PATH.',
    };
  }

  const absPdfPath = path.resolve(outputPdfPath);
  mkdirSync(path.dirname(absPdfPath), { recursive: true });

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'model-check-pdf-'));
  const htmlFile = path.join(tmpDir, 'report-a4-print.html');
  const userDataDir = path.join(tmpDir, 'chrome-profile');
  const timeoutMs = options.timeoutMs ?? 45_000;

  try {
    const printHtml = formatInteractiveHtmlReport(report, { locale, printMode: true });
    writeFileSync(htmlFile, printHtml, 'utf8');
    const htmlUrl = pathToFileURL(htmlFile).href;

    let run = await runChromePrint(browserPath, '--headless=new', htmlUrl, absPdfPath, userDataDir, timeoutMs);
    let check = isValidPdfFile(absPdfPath);

    // Fallback to legacy --headless flag for older Chromium builds
    if (!check.valid) {
      run = await runChromePrint(browserPath, '--headless', htmlUrl, absPdfPath, userDataDir, timeoutMs);
      check = isValidPdfFile(absPdfPath);
    }

    if (!check.valid) {
      return {
        ok: false,
        browserUsed: browserPath,
        error: `Headless browser PDF generation failed (exit ${run.code}): ${run.stderr.trim().slice(0, 260) || 'no PDF produced'}`,
      };
    }

    return {
      ok: true,
      pdfPath: absPdfPath,
      browserUsed: browserPath,
      sizeBytes: check.sizeBytes,
    };
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

export async function renderA4PdfBuffer(
  report: AuditReport,
  options: GeneratePdfOptions = {},
): Promise<{ ok: boolean; buffer?: Buffer; error?: string }> {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'model-check-pdfbuf-'));
  const pdfFile = path.join(tmpDir, `${report.id || 'report'}.pdf`);
  try {
    const res = await generateA4PdfReport(report, pdfFile, options);
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, buffer: readFileSync(pdfFile) };
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
