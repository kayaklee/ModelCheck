import path from 'node:path';

/**
 * Resolves the root directory for all runtime artifacts (SQLite history, generated reports).
 * Defaults to `<cwd>/output` and can be overridden via `MODEL_CHECK_OUTPUT_DIR`.
 */
export function getOutputRootDir(cwd = process.cwd()): string {
  const envDir = process.env.MODEL_CHECK_OUTPUT_DIR?.trim();
  return envDir ? path.resolve(cwd, envDir) : path.resolve(cwd, 'output');
}

/**
 * Resolves the default SQLite history database path (`<output>/history.sqlite`).
 * Can be overridden via `MODEL_CHECK_DB_PATH`.
 */
export function getDefaultDbPath(cwd = process.cwd()): string {
  const envPath = process.env.MODEL_CHECK_DB_PATH?.trim();
  if (envPath === ':memory:') return ':memory:';
  return envPath ? path.resolve(cwd, envPath) : path.join(getOutputRootDir(cwd), 'history.sqlite');
}

/**
 * Resolves the default report export directory (`<output>/reports`).
 */
export function getDefaultReportsDir(cwd = process.cwd()): string {
  return path.join(getOutputRootDir(cwd), 'reports');
}

/**
 * Formats a filesystem-safe local timestamp slug: `YYYYMMDD-HHmmss`.
 */
export function formatTimestampSlug(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

/**
 * Resolves a CLI report output target path:
 * - If `rawOption === true` (flag supplied without a filename), generates `<reportsDir>/<prefix>-<timestamp>.<ext>`.
 * - If `rawOption` is a bare filename (no path separator), places it inside `<reportsDir>`.
 * - If `rawOption` includes a directory separator or is absolute, resolves it directly relative to `cwd`.
 */
export function resolveReportOutputPath(
  rawOption: string | boolean,
  ext: 'html' | 'md' | 'json' | 'pdf',
  options: { prefix?: string; outDir?: string; cwd?: string; now?: Date } = {},
): string {
  const cwd = options.cwd ?? process.cwd();
  const baseDir = options.outDir ? path.resolve(cwd, options.outDir) : getDefaultReportsDir(cwd);
  const prefix = options.prefix ?? 'model-check-report';

  if (typeof rawOption !== 'string') {
    return path.join(baseDir, `${prefix}-${formatTimestampSlug(options.now)}.${ext}`);
  }

  const trimmed = rawOption.trim();
  if (!trimmed) {
    return path.join(baseDir, `${prefix}-${formatTimestampSlug(options.now)}.${ext}`);
  }

  if (path.isAbsolute(trimmed) || trimmed.includes('/') || trimmed.includes('\\')) {
    return path.resolve(cwd, trimmed);
  }

  return path.join(baseDir, trimmed);
}

/**
 * Derives a sibling `.pdf` path from a given HTML report path (e.g. `foo.html` -> `foo.pdf`).
 */
export function siblingPdfPath(htmlPath: string): string {
  if (/\.html?$/i.test(htmlPath)) {
    return htmlPath.replace(/\.html?$/i, '.pdf');
  }
  return `${htmlPath}.pdf`;
}
