#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import type {
  ApiFormat,
  AuditConfig,
  AuditPreset,
  AuditReport,
  HarnessName,
  ProtocolSurface,
  ReportLocale,
} from '../core/types.js';
import { runFullAudit } from '../core/auditor.js';
import { discoverModels } from '../core/model-discovery.js';
import { loadDubiasBankMeta } from '../core/fingerprint/dubias-core.js';
import { matchExpectedBankModel } from '../core/fingerprint/expected-model.js';
import {
  detectInstalledHarnesses,
  discoverHarnessModels,
  normalizeHarnessName,
  preflightHarness,
} from '../core/harness/runner.js';
import { detectSystemLocale } from '../core/locale.js';
import { resolveReportOutputPath, siblingPdfPath } from '../core/paths.js';
import { generateA4PdfReport } from '../core/pdf-reporter.js';
import { formatHtmlReport, formatMarkdownReport, formatTerminalReport } from '../core/reporters.js';
import { AuditStorage } from '../core/storage.js';
import { startWebServer } from '../server/index.js';

const program = new Command();

program
  .name('model-check')
  .description('LLM Quality, Authenticity (Anti-Spoofing / Anti-Degradation), Multi-Protocol Compatibility, Local Harness & Latency Auditor')
  .version('1.1.0');

function resolveTargetTarget(opts: { baseUrl?: string; apiKey?: string; harness?: string }): {
  harness?: HarnessName;
  baseUrl?: string;
  apiKey?: string;
} {
  const harness = normalizeHarnessName(opts.harness || process.env.MODEL_CHECK_HARNESS);
  if (harness) {
    return { harness };
  }
  const baseUrl = opts.baseUrl || process.env.MODEL_CHECK_BASE_URL || '';
  const apiKey = opts.apiKey || process.env.MODEL_CHECK_API_KEY || '';
  if (!baseUrl || !apiKey) {
    console.error(
      'Error: Provide either --base-url + --api-key (or MODEL_CHECK_BASE_URL / MODEL_CHECK_API_KEY), OR --harness <claude|agy|codex>.',
    );
    process.exit(2);
  }
  return { baseUrl, apiKey };
}

function writeFileEnsuringDir(filePath: string, content: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

async function persistAndExportReport(
  report: AuditReport,
  opts: {
    save?: boolean;
    outDir?: string;
    outJson?: string | boolean;
    outMd?: string | boolean;
    outHtml?: string | boolean;
    outPdf?: string | boolean;
    pdf?: boolean;
    lang?: string;
  },
  prefix: string,
): Promise<void> {
  if (opts.save !== false) {
    try {
      const storage = new AuditStorage();
      storage.saveReport(report);
      storage.close();
    } catch {
      // non-fatal
    }
  }

  const locale: ReportLocale = report.locale ?? detectSystemLocale(opts.lang);
  const now = new Date();
  let writtenHtmlPath: string | undefined;

  if (opts.outJson) {
    const outPath = resolveReportOutputPath(opts.outJson, 'json', { prefix, outDir: opts.outDir, now });
    writeFileEnsuringDir(outPath, JSON.stringify(report, null, 2));
    console.error(`Saved JSON report -> ${outPath}`);
  }
  if (opts.outMd) {
    const outPath = resolveReportOutputPath(opts.outMd, 'md', { prefix, outDir: opts.outDir, now });
    writeFileEnsuringDir(outPath, formatMarkdownReport(report));
    console.error(`Saved Markdown report -> ${outPath}`);
  }
  if (opts.outHtml) {
    const outPath = resolveReportOutputPath(opts.outHtml, 'html', { prefix, outDir: opts.outDir, now });
    writeFileEnsuringDir(outPath, formatHtmlReport(report, { locale }));
    writtenHtmlPath = outPath;
    console.error(`Saved HTML report (${locale}) -> ${outPath}`);
  }

  // Generate matching A4 PDF automatically alongside --out-html (unless --no-pdf), or explicitly via --out-pdf
  const shouldGeneratePdf = Boolean(opts.outPdf) || (Boolean(writtenHtmlPath) && opts.pdf !== false);
  if (shouldGeneratePdf) {
    const pdfPath = opts.outPdf
      ? resolveReportOutputPath(opts.outPdf, 'pdf', { prefix, outDir: opts.outDir, now })
      : siblingPdfPath(writtenHtmlPath!);
    const pdfRes = await generateA4PdfReport(report, pdfPath, { locale });
    if (pdfRes.ok && pdfRes.pdfPath) {
      const kb = pdfRes.sizeBytes ? ` (${Math.round(pdfRes.sizeBytes / 1024)} KB)` : '';
      console.error(`Saved A4 PDF report (${locale}) -> ${pdfRes.pdfPath}${kb}`);
    } else {
      console.error(`Warning: Could not generate A4 PDF report -> ${pdfRes.error ?? 'unknown error'}`);
    }
  }
}

program
  .command('harnesses')
  .description('Check local CLI harnesses (claude, agy, codex) installation and authentication status')
  .option('--check', 'Run live authentication pre-flight checks (default: true)', true)
  .option('--no-check', 'Only check binary installation without live auth pre-flight')
  .option('--lang <lang>', 'Output language: auto | zh | en', 'auto')
  .option('--json', 'Output raw JSON')
  .action(async (opts) => {
    const locale = detectSystemLocale(opts.lang);
    const installed = await detectInstalledHarnesses(locale);
    const results = await Promise.all(
      installed.map((item) =>
        item.installed && opts.check !== false
          ? preflightHarness(item.harness, { locale })
          : Promise.resolve({
              harness: item.harness,
              displayName: item.displayName,
              binaryPath: item.binaryPath ?? '',
              authenticated: false,
              authDetail: item.installed
                ? locale === 'zh'
                  ? '已安装（未执行在线鉴权预检）'
                  : 'Installed (live auth check skipped)'
                : locale === 'zh'
                  ? '未安装'
                  : 'Not installed',
              checkedAt: new Date().toISOString(),
              latencyMs: 0,
            }),
      ),
    );
    if (opts.json) {
      console.log(JSON.stringify(results, null, 2));
      return;
    }
    console.log('');
    console.log(`${'Harness'.padEnd(10)} ${'Auth'.padEnd(8)} ${'Binary'.padEnd(32)} Detail`);
    console.log('─'.repeat(96));
    for (const r of results) {
      const authLabel = r.authenticated ? 'READY' : r.binaryPath ? 'UNAUTH' : 'MISSING';
      console.log(
        `${r.harness.padEnd(10)} ${authLabel.padEnd(8)} ${(r.binaryPath || '-').slice(0, 31).padEnd(32)} ${r.authDetail}`,
      );
    }
  });

program
  .command('models')
  .description('Discover available models via HTTP API (/v1/models, /v1beta/models) or local CLI harness')
  .option('-b, --base-url <url>', 'Target API Base URL')
  .option('-k, --api-key <key>', 'API Key')
  .option('--harness <name>', 'Use local CLI harness instead of Base URL + API Key: claude | agy | codex')
  .option('--lang <lang>', 'Language: auto | zh | en', 'auto')
  .option('--json', 'Output raw JSON')
  .action(async (opts) => {
    const target = resolveTargetTarget(opts);
    const locale = detectSystemLocale(opts.lang);
    const meta = loadDubiasBankMeta();
    const matcher = (id: string) =>
      matchExpectedBankModel(
        id,
        meta.models.map((m) => ({ id: m.id, displayName: m.display_name })),
      );

    let res;
    if (target.harness) {
      const h = await discoverHarnessModels(target.harness, { locale, matchExpectedBankCategory: matcher });
      res = h.discovery;
    } else {
      res = await discoverModels({
        baseUrl: target.baseUrl!,
        apiKey: target.apiKey!,
        matchExpectedBankCategory: matcher,
      });
    }

    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`\nEndpoint: ${res.endpointUrl} (HTTP ${res.httpStatus}, ${res.latencyMs}ms)`);
    console.log(`Discovered ${res.totalCount} models:\n`);
    console.log(`${'Model ID'.padEnd(32)} ${'Family'.padEnd(10)} ${'In Bank'.padEnd(9)} ${'Expected Class'.padEnd(22)} Display Name`);
    console.log('─'.repeat(100));
    for (const m of res.models) {
      console.log(
        `${m.id.slice(0, 31).padEnd(32)} ${m.family.padEnd(10)} ${(m.inFingerprintBank ? 'YES' : 'no').padEnd(9)} ${(m.expectedBankCategory ?? '-').slice(0, 21).padEnd(22)} ${m.displayName ?? ''}`,
      );
    }
  });

program
  .command('check')
  .description('Run a full model quality audit via Base URL + API Key or local CLI harness (claude | agy | codex)')
  .option('-b, --base-url <url>', 'Target API Base URL')
  .option('-k, --api-key <key>', 'API Key')
  .option('--harness <name>', 'Audit local authenticated CLI harness instead of API URL/Key: claude | agy | codex')
  .option('--lang <lang>', 'Report language: auto | zh | en (defaults to local OS language)', 'auto')
  .option('-m, --model <models>', 'Comma-separated model ID(s) to audit, or "all" for every discovered model')
  .option('--all-models', 'Audit all discovered models from /models')
  .option('-p, --preset <preset>', 'Audit depth: quick | standard | deep', 'standard')
  .option('--api-format <fmt>', 'Preferred protocol for fingerprint/benchmark/stability: auto | openai | responses | anthropic | gemini', 'auto')
  .option('--surfaces <list>', 'Comma-separated protocol surfaces: auxiliary,openai_chat,openai_responses,anthropic_messages,gemini_native')
  .option('--effort <level>', 'Optional reasoning effort for fingerprinting')
  .option('--samples <n>', 'Streaming performance benchmark samples', (v) => Number.parseInt(v, 10))
  .option('--stability-seq <n>', 'Stability sequential baseline probes', (v) => Number.parseInt(v, 10))
  .option('--stability-waves <n>', 'Stability concurrent burst wave count', (v) => Number.parseInt(v, 10))
  .option('--stability-concurrency <n>', 'Stability simultaneous requests per burst wave', (v) => Number.parseInt(v, 10))
  .option('--stability-interval <ms>', 'Stability delay between probes/waves in ms', (v) => Number.parseInt(v, 10))
  .option('--context-tiers <list>', 'Comma-separated long-context tiers, e.g. 16k,48k,96k')
  .option('--timeout <ms>', 'Per-request timeout in ms', (v) => Number.parseInt(v, 10), 90000)
  .option('--no-discovery', 'Skip model catalog discovery')
  .option('--no-protocol', 'Skip protocol / harness capability suite')
  .option('--no-fingerprint', 'Skip number-fingerprint authenticity check')
  .option('--no-tokenizer', 'Skip adaptive Bayesian tokenizer probe')
  .option('--no-degradation', 'Skip anti-degradation intelligence sanity tasks')
  .option('--no-performance', 'Skip streaming TTFT/TPOT benchmark')
  .option('--no-stability', 'Skip API stability & concurrency stress test')
  .option('--no-boundary', 'Skip boundary & long-context truncation suite')
  .option('--no-cache', 'Skip prompt cache seed+hit probes')
  .option('--no-vision', 'Skip base64 PNG vision probes')
  .option('--no-forensics', 'Skip thinking signature tamper & drop-thinking probes')
  .option('--out-dir <dir>', 'Base directory for exported reports (default: ./output/reports)')
  .option('--out-json [path]', 'Write full JSON report to file (bare filenames go under output/reports)')
  .option('--out-md [path]', 'Write Markdown report to file (bare filenames go under output/reports)')
  .option('--out-html [path]', 'Write standalone interactive HTML report (also generates matching A4 PDF unless --no-pdf)')
  .option('--out-pdf [path]', 'Write standalone A4 PDF report to file (bare filenames go under output/reports)')
  .option('--no-pdf', 'Skip automatic A4 PDF generation alongside --out-html')
  .option('--no-save', 'Do not persist run to local SQLite history')
  .option('--quiet', 'Suppress live progress logs')
  .action(async (opts) => {
    const target = resolveTargetTarget(opts);
    const models = opts.allModels
      ? ['all']
      : opts.model
        ? String(opts.model)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    const protocolSurfaces = opts.surfaces
      ? (String(opts.surfaces)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean) as ProtocolSurface[])
      : undefined;

    const stabilityOverrides: AuditConfig['stability'] = {};
    if (Number.isFinite(opts.stabilitySeq)) stabilityOverrides.sequentialCount = opts.stabilitySeq;
    if (Number.isFinite(opts.stabilityWaves)) stabilityOverrides.burstWaves = opts.stabilityWaves;
    if (Number.isFinite(opts.stabilityConcurrency)) stabilityOverrides.concurrency = opts.stabilityConcurrency;
    if (Number.isFinite(opts.stabilityInterval)) stabilityOverrides.intervalMs = opts.stabilityInterval;

    const contextTiers = opts.contextTiers
      ? String(opts.contextTiers)
          .split(',')
          .map((raw) => {
            const s = raw.trim().toLowerCase();
            if (s.endsWith('k')) return Math.round(Number.parseFloat(s.slice(0, -1)) * 1000);
            return Number.parseInt(s, 10);
          })
          .filter((n) => Number.isFinite(n) && n >= 2000)
      : undefined;

    const config: AuditConfig = {
      baseUrl: target.baseUrl,
      apiKey: target.apiKey,
      harness: target.harness,
      locale: opts.lang as ReportLocale | 'auto',
      models,
      preset: opts.preset as AuditPreset,
      preferredProtocol: opts.apiFormat as 'auto' | ApiFormat,
      reasoningEffort: opts.effort,
      protocolSurfaces,
      benchmarkSamples: opts.samples,
      stability: Object.keys(stabilityOverrides).length > 0 ? stabilityOverrides : undefined,
      boundary: contextTiers && contextTiers.length > 0 ? { contextTiers } : undefined,
      timeoutMs: opts.timeout,
      includeCacheProbes: opts.cache,
      includeVisionProbes: opts.vision,
      includeForensicProbes: opts.forensics,
      modules: {
        discovery: opts.discovery,
        protocol: opts.protocol,
        fingerprint: opts.fingerprint,
        tokenizer: opts.tokenizer,
        antiDegradation: opts.degradation,
        performance: opts.performance,
        stability: opts.stability,
        boundary: opts.boundary,
      },
    };

    const report = await runFullAudit(config, {
      onProgress: (ev) => {
        if (!opts.quiet) {
          process.stderr.write(`\r\x1b[K[${String(ev.percent).padStart(3)}%] [${ev.phase}] ${ev.message}`);
          if (ev.phase === 'complete' || ev.phase === 'error') process.stderr.write('\n');
        }
      },
    });

    await persistAndExportReport(report, opts, 'model-check-report');
    console.log(formatTerminalReport(report));
  });

program
  .command('stability')
  .description('Run a focused API / Harness stability & concurrency burst stress test')
  .option('-b, --base-url <url>', 'Target API Base URL')
  .option('-k, --api-key <key>', 'API Key')
  .option('--harness <name>', 'Use local CLI harness instead of API URL/Key: claude | agy | codex')
  .option('--lang <lang>', 'Report language: auto | zh | en', 'auto')
  .option('-m, --model <models>', 'Comma-separated model ID(s), or "all" for every discovered model')
  .option('--api-format <fmt>', 'Preferred protocol: auto | openai | responses | anthropic | gemini', 'auto')
  .option('--seq <n>', 'Sequential baseline probes', (v) => Number.parseInt(v, 10), 5)
  .option('--waves <n>', 'Concurrent burst wave count', (v) => Number.parseInt(v, 10), 3)
  .option('-c, --concurrency <n>', 'Simultaneous requests per burst wave', (v) => Number.parseInt(v, 10), 4)
  .option('--interval <ms>', 'Delay between sequential probes/waves in ms', (v) => Number.parseInt(v, 10), 250)
  .option('--timeout <ms>', 'Per-request timeout in ms', (v) => Number.parseInt(v, 10), 60000)
  .option('--out-dir <dir>', 'Base directory for exported reports (default: ./output/reports)')
  .option('--out-json [path]', 'Write full JSON report to file (bare filenames go under output/reports)')
  .option('--out-md [path]', 'Write Markdown report to file (bare filenames go under output/reports)')
  .option('--out-html [path]', 'Write standalone interactive HTML report (also generates matching A4 PDF unless --no-pdf)')
  .option('--out-pdf [path]', 'Write standalone A4 PDF report to file (bare filenames go under output/reports)')
  .option('--no-pdf', 'Skip automatic A4 PDF generation alongside --out-html')
  .option('--no-save', 'Do not persist run to local SQLite history')
  .option('--quiet', 'Suppress live progress logs')
  .action(async (opts) => {
    const target = resolveTargetTarget(opts);
    const models = opts.model
      ? String(opts.model)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const report = await runFullAudit(
      {
        baseUrl: target.baseUrl,
        apiKey: target.apiKey,
        harness: target.harness,
        locale: opts.lang as ReportLocale | 'auto',
        models,
        preset: 'standard',
        preferredProtocol: opts.apiFormat as 'auto' | ApiFormat,
        timeoutMs: opts.timeout,
        stability: {
          sequentialCount: opts.seq,
          burstWaves: opts.waves,
          concurrency: opts.concurrency,
          intervalMs: opts.interval,
        },
        modules: {
          discovery: true,
          protocol: false,
          fingerprint: false,
          tokenizer: false,
          antiDegradation: false,
          performance: false,
          stability: true,
          boundary: false,
        },
      },
      {
        onProgress: (ev) => {
          if (!opts.quiet) {
            process.stderr.write(`\r\x1b[K[${String(ev.percent).padStart(3)}%] [${ev.phase}] ${ev.message}`);
            if (ev.phase === 'complete' || ev.phase === 'error') process.stderr.write('\n');
          }
        },
      },
    );

    await persistAndExportReport(report, opts, 'model-check-stability');
    console.log(formatTerminalReport(report));
  });

program
  .command('history')
  .description('List previously saved local audit runs')
  .option('-n, --limit <n>', 'Max rows to show', (v) => Number.parseInt(v, 10), 20)
  .action((opts) => {
    const storage = new AuditStorage();
    const rows = storage.listHistory(opts.limit);
    storage.close();
    if (rows.length === 0) {
      console.log('No saved audit runs yet.');
      return;
    }
    console.log(`\n${'Run ID'.padEnd(20)} ${'Created'.padEnd(22)} ${'Grade'.padEnd(7)} ${'Verdict'.padEnd(20)} ${'Tokens'.padStart(9)}  Models`);
    console.log('─'.repeat(105));
    for (const r of rows) {
      console.log(
        `${r.id.padEnd(20)} ${r.createdAt.slice(0, 19).replace('T', ' ').padEnd(22)} ${(r.primaryGrade ?? '-').padEnd(7)} ${(r.primaryVerdict ?? '-').padEnd(20)} ${String(r.totalTokens).padStart(9)}  ${r.models.join(', ')}`,
      );
    }
  });

program
  .command('ui')
  .description('Start the local Model-Check Web Studio dashboard')
  .option('-p, --port <port>', 'Port to listen on', (v) => Number.parseInt(v, 10), 4789)
  .option('--host <host>', 'Host to bind', '127.0.0.1')
  .action(async (opts) => {
    await startWebServer({ port: opts.port, host: opts.host });
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
