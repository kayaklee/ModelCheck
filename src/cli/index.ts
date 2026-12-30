#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Command, Option, InvalidArgumentError } from 'commander';
import type {
  ApiFormat,
  AuditConfig,
  AuditPreset,
  AuditReport,
  DiagnosisMode,
  HarnessName,
  ProtocolSurface,
  ReportLocale,
} from '../core/types.js';
import { runFullAudit } from '../core/auditor.js';
import { codexQualityOnly } from '../core/intelligence/codex-quality.js';
import {
  DEFAULT_AUDIT_MODEL_CONCURRENCY,
  DEFAULT_PROTOCOL_MODEL_CONCURRENCY,
  isValidModelConcurrency,
  MAX_MODEL_CONCURRENCY,
} from '../core/concurrency.js';
import {
  extractReportIssueDigest,
  normalizeDiagnosticAnalysis,
  runAuditedModelDiagnosis,
} from '../core/diagnosis.js';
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
  const explicitApi = opts.baseUrl || opts.apiKey;
  if (opts.harness && explicitApi) {
    console.error('Error: --harness cannot be combined with --base-url or --api-key.');
    process.exit(2);
  }
  const harness = normalizeHarnessName(opts.harness || (explicitApi ? undefined : process.env.MODEL_CHECK_HARNESS));
  if (harness) {
    return { harness };
  }
  const baseUrl = (opts.baseUrl || process.env.MODEL_CHECK_BASE_URL || '').trim();
  const apiKey = (opts.apiKey || process.env.MODEL_CHECK_API_KEY || '').trim();
  if (!baseUrl || !apiKey) {
    console.error(
      'Error: Provide either --base-url + --api-key (or MODEL_CHECK_BASE_URL / MODEL_CHECK_API_KEY), OR --harness <claude|agy|codex>.',
    );
    process.exit(2);
  }
  return { baseUrl, apiKey };
}

function normalizeDiagnosisMode(raw?: string): DiagnosisMode {
  const v = (raw ?? 'auto').trim().toLowerCase();
  if (v === 'auto' || v === 'self' || v === 'defer' || v === 'none') return v;
  console.error(`Error: Invalid --diagnosis mode "${raw}". Use auto | self | defer | none.`);
  process.exit(2);
}

function parseRounds(raw: string): number {
  if (!/^(?:[1-9]|10)$/.test(raw)) throw new InvalidArgumentError('Choose 1 to 10 rounds.');
  return Number(raw);
}

function modelConcurrencyOption(defaultLimit: number): Option {
  return new Option('--model-concurrency <n>', `Models to test at once (1-${MAX_MODEL_CONCURRENCY}, 1 for serial)`)
    .argParser((raw: string) => {
      const value = Number(raw);
      if (!/^\d+$/.test(raw) || !isValidModelConcurrency(value)) {
        throw new InvalidArgumentError(`Choose an integer from 1 to ${MAX_MODEL_CONCURRENCY}.`);
      }
      return value;
    })
    .default(defaultLimit);
}

function normalizePresetOption(raw?: string): AuditPreset {
  const v = (raw ?? 'standard').trim().toLowerCase();
  if (v === 'fast' || v === 'quick') return 'quick';
  if (v === 'instant' || v === 'standard' || v === 'deep') return v;
  console.error(`Error: Invalid --preset "${raw}". Use instant | quick (alias: fast) | standard | deep.`);
  process.exit(2);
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
    outDigest?: string | boolean;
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
  if (opts.outDigest) {
    const outPath = resolveReportOutputPath(opts.outDigest, 'json', {
      prefix: `${prefix}-digest`,
      outDir: opts.outDir,
      now,
    });
    const digest = extractReportIssueDigest(report);
    writeFileEnsuringDir(outPath, JSON.stringify(digest, null, 2));
    console.error(`Saved issue digest -> ${outPath}`);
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
  .option('--protocols', 'Test text and SSE for Chat, Responses, Messages and Gemini per model (may incur charges)')
  .addOption(modelConcurrencyOption(DEFAULT_PROTOCOL_MODEL_CONCURRENCY))
  .addOption(new Option('--ids-only', 'Print one complete model ID per line').conflicts(['protocols', 'json']))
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
      if (opts.protocols) program.error('Error: --protocols requires an HTTP API target, without --harness.', { exitCode: 2 });
      const h = await discoverHarnessModels(target.harness, { locale, matchExpectedBankCategory: matcher });
      res = h.discovery;
    } else {
      res = await discoverModels({
        baseUrl: target.baseUrl!,
        apiKey: target.apiKey!,
        probeProtocols: opts.protocols,
        modelConcurrency: opts.modelConcurrency,
        onProtocolProgress: !opts.json && process.stderr.isTTY
          ? (done, total) => process.stderr.write(`\rChecking protocols for ${done}/${total} models${done === total ? '\n' : ''}`)
          : undefined,
        matchExpectedBankCategory: matcher,
      });
    }

    if (res.status === 'fail') process.exitCode = 1;
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (res.error) console.error(res.error);
    for (const check of res.surfaceChecks) {
      if (check.ok && check.detail && !target.harness) console.error(`${check.surface}: ${check.detail}`);
    }
    if (opts.idsOnly) {
      for (const m of res.models) console.log(m.id);
      return;
    }
    console.log(`\nEndpoint: ${res.endpointUrl} (HTTP ${res.httpStatus}, ${res.latencyMs}ms)`);
    console.log(`Discovered ${res.totalCount} models:\n`);
    const idWidth = res.models.reduce((width, m) => Math.max(width, m.id.length), 32);
    if (opts.protocols) {
      console.log(`${'Model ID'.padEnd(idWidth)}  ${'Verified text'.padEnd(38)}  HTTP / Endpoint / Text / SSE`);
      for (const m of res.models) {
        const supported = m.supportedProtocols?.join(', ') || '—';
        const checks = m.protocolChecks?.map(c =>
          `${c.protocol} (${c.httpStatus || 'network'}/${c.endpointStatus}/${c.textStatus}/${c.stream?.status ?? 'not_tested'})`).join(', ');
        console.log(`${m.id.padEnd(idWidth)}  ${supported.padEnd(38)}  ${checks ?? '—'}`);
      }
      return;
    }
    console.log(`${'Model ID'.padEnd(idWidth)} ${'Family'.padEnd(10)} ${'In Bank'.padEnd(9)} ${'Expected Class'.padEnd(22)} Display Name`);
    console.log('─'.repeat(100));
    for (const m of res.models) {
      console.log(
        `${m.id.padEnd(idWidth)} ${m.family.padEnd(10)} ${(m.inFingerprintBank ? 'YES' : 'no').padEnd(9)} ${(m.expectedBankCategory ?? '-').slice(0, 21).padEnd(22)} ${m.displayName ?? ''}`,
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
  .addOption(modelConcurrencyOption(DEFAULT_AUDIT_MODEL_CONCURRENCY))
  .option('-p, --preset <preset>', 'Audit depth: instant (fingerprints + selected items once) | quick (alias: fast, 6 fast groups) | standard (Golden-12) | deep (Balanced-14 + Dynamic v4 7-dim)', 'standard')
  .option('--api-format <fmt>', 'Preferred HTTP protocol for probes outside capability tasks: auto | openai | responses | anthropic | gemini', 'auto')
  .option('--surfaces <list>', 'Comma-separated protocol surfaces: auxiliary,openai_chat,openai_responses,anthropic_messages,gemini_native')
  .option('--effort <level>', 'Optional reasoning effort for fingerprinting')
  .option('--samples <n>', 'Streaming performance benchmark samples', (v) => Number.parseInt(v, 10))
  .option('--degradation-rounds <n>', 'Capability rounds (1-10, instant fixed at 1, defaults to quick 3 / standard 4 / deep 5)', parseRounds)
  .option('--fingerprint-rounds <n>', 'Dubias + ModelTrace rounds of 3 samples each (1-10, instant fixed at 1, defaults to 3 / 4 / 5)', parseRounds)
  .addOption(new Option('--question-mode <mode>', 'Force repeats or rotation (default: repeat capability tasks, randomly draw GPT grids)').choices(['repeat', 'variant']))
  .option('--stability-seq <n>', 'Stability sequential baseline probes', (v) => Number.parseInt(v, 10))
  .option('--stability-waves <n>', 'Stability concurrent burst wave count', (v) => Number.parseInt(v, 10))
  .option('--stability-concurrency <n>', 'Simultaneous requests per model in each stability wave', (v) => Number.parseInt(v, 10))
  .option('--stability-interval <ms>', 'Stability delay between probes/waves in ms', (v) => Number.parseInt(v, 10))
  .option('--context-tiers <list>', 'Comma-separated long-context tiers, e.g. 16k,48k,96k')
  .option('--timeout <ms>', 'Override time to first output in ms (default varies by task)', (v) => Number.parseInt(v, 10))
  .option('--no-discovery', 'Skip model catalog discovery')
  .option('--no-protocol', 'Skip protocol / harness capability suite')
  .option('--no-fingerprint', 'Skip number-fingerprint authenticity check')
  .option('--no-tokenizer', 'Skip adaptive Bayesian tokenizer probe')
  .option('--no-prompt-injection', 'Skip remote extra prompt injection detection')
  .option('--no-degradation', 'Skip capability tasks (Codex / Claude Code / agy / mini-swe-agent at medium effort)')
  .option('--codex-quality', 'Automatically probe GPT models (default outside instant, HTTP Responses, high)')
  .option('--no-codex-quality', 'Disable automatic GPT grid probes')
  .option('--codex-quality-only', 'Run only grid probes on explicitly named API models, without discovery or self-diagnosis')
  .option('--codex-quality-rounds <n>', 'Serial grid samples per eligible GPT model (1-10, default 3)', parseRounds)
  .option('--no-performance', 'Skip streaming TTFT/TPOT benchmark')
  .option('--no-stability', 'Skip API stability & concurrency stress test')
  .option('--no-boundary', 'Skip boundary & long-context truncation suite')
  .option('--no-cache', 'Skip prompt cache seed+hit probes')
  .option('--no-vision', 'Skip base64 PNG vision probes')
  .option('--no-forensics', 'Skip thinking signature tamper & drop-thinking probes')
  .option('--diagnosis <mode>', 'AI diagnostic analysis mode: auto | self | defer | none (default: auto uses audited model)', 'auto')
  .option('--diagnosis-model <model>', 'Optional explicit model ID for self-diagnosis')
  .option('--out-dir <dir>', 'Base directory for exported reports (default: ./output/reports)')
  .option('--out-json [path]', 'Write full JSON report to file (bare filenames go under output/reports)')
  .option('--out-digest [path]', 'Write compact issue digest JSON for Agent-side diagnosis')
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
      modelConcurrency: opts.modelConcurrency,
      preset: normalizePresetOption(opts.preset),
      preferredProtocol: opts.apiFormat as 'auto' | ApiFormat,
      reasoningEffort: opts.effort,
      protocolSurfaces,
      benchmarkSamples: opts.samples,
      antiDegradationRounds: opts.degradationRounds,
      codexQualityRounds: opts.codexQualityRounds,
      fingerprintRounds: opts.fingerprintRounds,
      questionMode: opts.questionMode,
      stability: Object.keys(stabilityOverrides).length > 0 ? stabilityOverrides : undefined,
      boundary: contextTiers && contextTiers.length > 0 ? { contextTiers } : undefined,
      timeoutMs: opts.timeout,
      includeCacheProbes: opts.cache,
      includeVisionProbes: opts.vision,
      includeForensicProbes: opts.forensics,
      diagnosisMode: normalizeDiagnosisMode(opts.diagnosis),
      diagnosisModel: opts.diagnosisModel,
      modules: {
        discovery: opts.discovery,
        protocol: opts.protocol,
        fingerprint: opts.fingerprint,
        tokenizer: opts.tokenizer,
        promptInjection: opts.promptInjection,
        antiDegradation: opts.degradation,
        ...(opts.codexQuality === undefined ? {} : { codexQuality: opts.codexQuality }),
        performance: opts.performance,
        stability: opts.stability,
        boundary: opts.boundary,
      },
    };

    if (opts.codexQualityOnly) {
      if (opts.codexQuality === false) program.error('--codex-quality-only conflicts with --no-codex-quality.');
      if (config.harness || config.preset === 'instant' || !models?.length ||
          models.some((m: string) => m.toLowerCase() === 'all' || m === '*')) {
        program.error('--codex-quality-only requires an HTTP API and explicit --model IDs, outside the instant preset.');
      }
      Object.assign(config, codexQualityOnly);
    }
    const report = await runFullAudit(config, {
      onProgress: (ev) => {
        if (!opts.quiet) {
          process.stderr.write(`\r\x1b[K[${String(ev.percent).padStart(3)}%] [${ev.phase}] ${ev.message}`);
          if (ev.phase === 'init' || ev.phase === 'complete' || ev.phase === 'error') process.stderr.write('\n');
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
  .addOption(modelConcurrencyOption(DEFAULT_AUDIT_MODEL_CONCURRENCY))
  .option('--api-format <fmt>', 'Preferred protocol: auto | openai | responses | anthropic | gemini', 'auto')
  .option('--seq <n>', 'Sequential baseline probes', (v) => Number.parseInt(v, 10), 5)
  .option('--waves <n>', 'Concurrent burst wave count', (v) => Number.parseInt(v, 10), 3)
  .option('-c, --concurrency <n>', 'Simultaneous requests per model in each burst wave', (v) => Number.parseInt(v, 10), 4)
  .option('--interval <ms>', 'Delay between sequential probes/waves in ms', (v) => Number.parseInt(v, 10), 250)
  .option('--timeout <ms>', 'Time to first output in ms', (v) => Number.parseInt(v, 10), 90000)
  .option('--diagnosis <mode>', 'AI diagnostic analysis mode: auto | self | defer | none (default: auto)', 'auto')
  .option('--out-dir <dir>', 'Base directory for exported reports (default: ./output/reports)')
  .option('--out-json [path]', 'Write full JSON report to file (bare filenames go under output/reports)')
  .option('--out-digest [path]', 'Write compact issue digest JSON for Agent-side diagnosis')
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
        modelConcurrency: opts.modelConcurrency,
        preset: 'standard',
        preferredProtocol: opts.apiFormat as 'auto' | ApiFormat,
        timeoutMs: opts.timeout,
        diagnosisMode: normalizeDiagnosisMode(opts.diagnosis),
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
          promptInjection: false,
          antiDegradation: false,
          codexQuality: false,
          performance: false,
          stability: true,
          boundary: false,
        },
      },
      {
        onProgress: (ev) => {
          if (!opts.quiet) {
            process.stderr.write(`\r\x1b[K[${String(ev.percent).padStart(3)}%] [${ev.phase}] ${ev.message}`);
            if (ev.phase === 'init' || ev.phase === 'complete' || ev.phase === 'error') process.stderr.write('\n');
          }
        },
      },
    );

    await persistAndExportReport(report, opts, 'model-check-stability');
    console.log(formatTerminalReport(report));
  });

program
  .command('render')
  .description('Inject an Agent-produced diagnosis JSON (optional) and render HTML / A4 PDF / Markdown / JSON reports from a saved AuditReport JSON')
  .argument('<inputJson>', 'Path to saved AuditReport JSON file')
  .option('--diagnosis-file <path>', 'Path to JSON file containing Agent-authored DiagnosticAnalysis')
  .option('--diagnosis-json <json>', 'Inline JSON string containing DiagnosticAnalysis')
  .option('--analyzer <name>', 'Label of the analyzing agent/model (default: "Agent (Skill)")', 'Agent (Skill)')
  .option('--lang <lang>', 'Report language override: auto | zh | en', 'auto')
  .option('--out-dir <dir>', 'Base directory for exported reports (default: ./output/reports)')
  .option('--out-json [path]', 'Write updated JSON report to file')
  .option('--out-digest [path]', 'Write compact issue digest JSON to file')
  .option('--out-md [path]', 'Write Markdown report to file')
  .option('--out-html [path]', 'Write standalone interactive HTML report (also generates matching A4 PDF unless --no-pdf)')
  .option('--out-pdf [path]', 'Write standalone A4 PDF report to file')
  .option('--no-pdf', 'Skip automatic A4 PDF generation alongside --out-html')
  .option('--no-save', 'Do not update local SQLite history')
  .action(async (inputJson, opts) => {
    const rawReport = readFileSync(path.resolve(inputJson), 'utf8');
    const report = JSON.parse(rawReport) as AuditReport;
    const locale: ReportLocale =
      opts.lang && opts.lang !== 'auto' ? detectSystemLocale(opts.lang) : report.locale ?? detectSystemLocale();
    report.locale = locale;

    if (opts.diagnosisFile || opts.diagnosisJson) {
      const rawDiag = opts.diagnosisFile
        ? readFileSync(path.resolve(opts.diagnosisFile), 'utf8')
        : String(opts.diagnosisJson);
      const normalized = normalizeDiagnosticAnalysis(rawDiag, {
        source: 'agent',
        analyzerModel: String(opts.analyzer || 'Agent (Skill)'),
        locale,
      });
      if (!normalized) {
        console.error('Error: Provided diagnosis JSON is invalid or missing required "executiveSummary" field.');
        process.exit(2);
      }
      report.diagnosis = normalized;
    }

    await persistAndExportReport(report, { ...opts, lang: locale }, 'model-check-report');
    if (!opts.outHtml && !opts.outPdf && !opts.outMd && !opts.outJson && !opts.outDigest) {
      console.log(formatTerminalReport(report));
    }
  });

program
  .command('diagnose')
  .description('Extract compact issue digest (--dump-digest) or run LLM self-diagnosis on an existing saved AuditReport JSON')
  .argument('<inputJson>', 'Path to saved AuditReport JSON file')
  .option('--dump-digest', 'Print compact issue digest JSON to stdout without calling any remote model')
  .option('-b, --base-url <url>', 'Target API Base URL (defaults to report.baseUrl)')
  .option('-k, --api-key <key>', 'API Key')
  .option('--harness <name>', 'Use local CLI harness: claude | agy | codex')
  .option('-m, --model <model>', 'Model ID to perform diagnostic analysis')
  .option('--lang <lang>', 'Language: auto | zh | en', 'auto')
  .option('--timeout <ms>', 'Time to first output in ms', (v) => Number.parseInt(v, 10))
  .option('--out-dir <dir>', 'Base directory for exported reports')
  .option('--out-json [path]', 'Write updated JSON report to file')
  .option('--out-digest [path]', 'Write compact issue digest JSON to file')
  .option('--out-md [path]', 'Write Markdown report to file')
  .option('--out-html [path]', 'Write HTML report (+ A4 PDF unless --no-pdf)')
  .option('--out-pdf [path]', 'Write A4 PDF report')
  .option('--no-pdf', 'Skip automatic A4 PDF alongside --out-html')
  .option('--no-save', 'Do not update local SQLite history')
  .action(async (inputJson, opts) => {
    const report = JSON.parse(readFileSync(path.resolve(inputJson), 'utf8')) as AuditReport;
    const locale: ReportLocale =
      opts.lang && opts.lang !== 'auto' ? detectSystemLocale(opts.lang) : report.locale ?? detectSystemLocale();
    report.locale = locale;

    if (opts.dumpDigest) {
      const digest = extractReportIssueDigest(report);
      if (opts.outDigest) {
        const outPath = resolveReportOutputPath(opts.outDigest, 'json', {
          prefix: 'model-check-digest',
          outDir: opts.outDir,
        });
        writeFileEnsuringDir(outPath, JSON.stringify(digest, null, 2));
        console.error(`Saved issue digest -> ${outPath}`);
      } else {
        console.log(JSON.stringify(digest, null, 2));
      }
      return;
    }

    const harness = normalizeHarnessName(opts.harness || report.harness || process.env.MODEL_CHECK_HARNESS);
    const baseUrl = opts.baseUrl || process.env.MODEL_CHECK_BASE_URL || (report.targetMode !== 'harness' ? report.baseUrl : undefined);
    const apiKey = opts.apiKey || process.env.MODEL_CHECK_API_KEY;
    if (!harness && (!baseUrl || !apiKey)) {
      console.error('Error: Provide --api-key (with --base-url) or --harness, or pass --dump-digest for Agent analysis.');
      process.exit(2);
    }

    report.diagnosis = await runAuditedModelDiagnosis(report, {
      baseUrl,
      apiKey,
      harness,
      diagnosisModel: opts.model,
      locale,
      timeoutMs: opts.timeout,
      onProgress: (msg) => process.stderr.write(`${msg}\n`),
    });

    await persistAndExportReport(report, { ...opts, lang: locale }, 'model-check-report');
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
