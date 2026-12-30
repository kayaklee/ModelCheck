import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectSecretsFromHeaders,
  redactHeaders,
  redactSecret,
  redactSecrets,
  redactUrl,
} from '../src/core/http-client.js';
import {
  formatTimestampSlug,
  getDefaultDbPath,
  getDefaultReportsDir,
  getOutputRootDir,
  resolveReportOutputPath,
} from '../src/core/paths.js';

const ORIGINAL_OUTPUT_DIR = process.env.MODEL_CHECK_OUTPUT_DIR;
const ORIGINAL_DB_PATH = process.env.MODEL_CHECK_DB_PATH;

afterEach(() => {
  if (ORIGINAL_OUTPUT_DIR === undefined) delete process.env.MODEL_CHECK_OUTPUT_DIR;
  else process.env.MODEL_CHECK_OUTPUT_DIR = ORIGINAL_OUTPUT_DIR;

  if (ORIGINAL_DB_PATH === undefined) delete process.env.MODEL_CHECK_DB_PATH;
  else process.env.MODEL_CHECK_DB_PATH = ORIGINAL_DB_PATH;
});

describe('API key & credential redaction', () => {
  const key = 'sk-super-secret-value-1234567890';

  it('masks sensitive headers completely without exposing key prefix/suffix fragments', () => {
    const redacted = redactHeaders(
      {
        Authorization: `Bearer ${key}`,
        'x-api-key': key,
        'x-goog-api-key': key,
        Cookie: 'session=abc123456789',
        'X-Custom-Echo': `echoed=${key}`,
      },
      key,
    );

    expect(redacted.Authorization).toBe('Bearer [REDACTED]');
    expect(redacted['x-api-key']).toBe('[REDACTED]');
    expect(redacted['x-goog-api-key']).toBe('[REDACTED]');
    expect(redacted.Cookie).toBe('[REDACTED]');
    expect(redacted['X-Custom-Echo']).toBe('echoed=[REDACTED]');

    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain(key);
    expect(serialized).not.toContain(key.slice(0, 8));
    expect(serialized).not.toContain(key.slice(-6));
  });

  it('auto-collects secrets from auth headers and redacts them from text and URLs', () => {
    const secrets = collectSecretsFromHeaders({
      Authorization: `Bearer ${key}`,
      'x-api-key': 'anth-secret-9999',
    });
    expect(secrets).toContain(key);
    expect(secrets).toContain('anth-secret-9999');

    expect(redactSecret(`Failed with ${key}`, key)).toBe('Failed with [REDACTED]');
    expect(redactSecrets(`keys: ${key} and anth-secret-9999`, secrets)).toBe(
      'keys: [REDACTED] and [REDACTED]',
    );

    const safeUrl = redactUrl(
      `https://api.example.com/v1beta/models/gemini:streamGenerateContent?alt=sse&key=${key}&token=tok12345`,
      secrets,
    );
    expect(safeUrl).toContain('alt=sse');
    expect(safeUrl).toContain('key=REDACTED');
    expect(safeUrl).toContain('token=REDACTED');
    expect(safeUrl).not.toContain(key);
    expect(safeUrl).not.toContain('tok12345');
  });
});

describe('Output directory & report path resolution', () => {
  const fakeCwd = '/workspace/demo';
  const fixedNow = new Date(2026, 11, 21, 9, 5, 3);

  it('defaults runtime artifacts to <cwd>/output and respects env overrides', () => {
    delete process.env.MODEL_CHECK_OUTPUT_DIR;
    delete process.env.MODEL_CHECK_DB_PATH;

    expect(getOutputRootDir(fakeCwd)).toBe(path.resolve(fakeCwd, 'output'));
    expect(getDefaultDbPath(fakeCwd)).toBe(path.resolve(fakeCwd, 'output/history.sqlite'));
    expect(getDefaultReportsDir(fakeCwd)).toBe(path.resolve(fakeCwd, 'output/reports'));

    process.env.MODEL_CHECK_OUTPUT_DIR = 'custom-artifacts';
    expect(getOutputRootDir(fakeCwd)).toBe(path.resolve(fakeCwd, 'custom-artifacts'));
    expect(getDefaultDbPath(fakeCwd)).toBe(path.resolve(fakeCwd, 'custom-artifacts/history.sqlite'));
    expect(getDefaultReportsDir(fakeCwd)).toBe(path.resolve(fakeCwd, 'custom-artifacts/reports'));

    process.env.MODEL_CHECK_DB_PATH = ':memory:';
    expect(getDefaultDbPath(fakeCwd)).toBe(':memory:');
  });

  it('routes flag-only and bare filenames into output/reports while honoring explicit paths', () => {
    delete process.env.MODEL_CHECK_OUTPUT_DIR;
    expect(formatTimestampSlug(fixedNow)).toBe('20261221-090503');

    expect(resolveReportOutputPath(true, 'html', { cwd: fakeCwd, now: fixedNow })).toBe(
      path.resolve(fakeCwd, 'output/reports/model-check-report-20261221-090503.html'),
    );
    expect(resolveReportOutputPath('audit.html', 'html', { cwd: fakeCwd, now: fixedNow })).toBe(
      path.resolve(fakeCwd, 'output/reports/audit.html'),
    );
    expect(
      resolveReportOutputPath('audit.md', 'md', { cwd: fakeCwd, outDir: 'custom-out', now: fixedNow }),
    ).toBe(path.resolve(fakeCwd, 'custom-out/audit.md'));
    expect(resolveReportOutputPath('./nested/report.json', 'json', { cwd: fakeCwd, now: fixedNow })).toBe(
      path.resolve(fakeCwd, 'nested/report.json'),
    );
    expect(resolveReportOutputPath('/tmp/explicit.html', 'html', { cwd: fakeCwd, now: fixedNow })).toBe(
      '/tmp/explicit.html',
    );
  });
});
