import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { AuditConfig, AuditProgressEvent, AuditReport, HarnessName, ReportLocale } from '../core/types.js';
import { discoverModels } from '../core/model-discovery.js';
import { normalizeBaseUrl } from '../core/url-resolver.js';
import { runFullAudit } from '../core/auditor.js';
import { isValidModelConcurrency, MODEL_CONCURRENCY_ERROR } from '../core/concurrency.js';
import { loadDubiasBankMeta } from '../core/fingerprint/dubias-core.js';
import { loadTokenizerBank } from '../core/fingerprint/tokenizer-probe.js';
import { matchExpectedBankModel } from '../core/fingerprint/expected-model.js';
import {
  detectInstalledHarnesses,
  discoverHarnessModels,
  normalizeHarnessName,
  preflightHarness,
} from '../core/harness/runner.js';
import { detectSystemLocale } from '../core/locale.js';
import { extractReportIssueDigest, normalizeDiagnosticAnalysis } from '../core/diagnosis.js';
import { renderA4PdfBuffer } from '../core/pdf-reporter.js';
import { formatHtmlReport, formatMarkdownReport } from '../core/reporters.js';
import { AuditStorage } from '../core/storage.js';

interface ActiveJob {
  id: string;
  controller: AbortController;
  events: AuditProgressEvent[];
  subscribers: Set<ServerResponse>;
  report?: AuditReport;
  error?: string;
  done: boolean;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 2 * 1024 * 1024) throw new Error('Request body too large');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export interface WebServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
}

export async function startWebServer(opts: WebServerOptions = {}) {
  const port = opts.port ?? Number(process.env.PORT || 4789);
  const host = opts.host ?? '127.0.0.1';
  const storage = new AuditStorage(opts.dbPath);
  const jobs = new Map<string, ActiveJob>();

  const here = path.dirname(fileURLToPath(import.meta.url));
  const staticDirCandidates = [
    path.resolve(here, '../web'), // dist/web when compiled
    path.resolve(here, '../../dist/web'), // from src/server when running via tsx
  ];
  const staticDir = staticDirCandidates.find((d) => existsSync(path.join(d, 'index.html')));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // CORS for Vite dev server
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // Health & Reference Bank Info
      if (method === 'GET' && pathname === '/api/health') {
        const dubiasMeta = loadDubiasBankMeta();
        const tokBank = loadTokenizerBank();
        sendJson(res, 200, {
          status: 'ok',
          version: '1.1.0',
          bank: {
            dubiasModels: dubiasMeta.models.length,
            dubiasBuiltAt: dubiasMeta.built_at,
            tokenizerClasses: tokBank.classes.length,
            tokenizerProbes: tokBank.probes.length,
            modelTraceModels: 22,
          },
        });
        return;
      }

      // Reference bank models list
      if (method === 'GET' && pathname === '/api/bank') {
        const dubiasMeta = loadDubiasBankMeta();
        const tokBank = loadTokenizerBank();
        sendJson(res, 200, {
          dubias: dubiasMeta,
          tokenizerClasses: tokBank.classes.map((c) => ({
            id: c.id,
            lab: c.lab_name,
            series: c.series,
            members: c.members.length,
          })),
        });
        return;
      }

      // Local CLI harnesses installed status
      if (method === 'GET' && pathname === '/api/harnesses') {
        const items = await detectInstalledHarnesses(detectSystemLocale());
        sendJson(res, 200, { items });
        return;
      }

      // Pre-flight check for a local CLI harness
      if (method === 'POST' && pathname === '/api/harnesses/preflight') {
        const body = await readJsonBody<{ harness?: string; locale?: ReportLocale | 'auto' }>(req);
        const h = normalizeHarnessName(body.harness);
        if (!h) {
          sendJson(res, 400, { error: 'harness (claude | agy | codex) is required.' });
          return;
        }
        const preflight = await preflightHarness(h, { locale: detectSystemLocale(body.locale) });
        sendJson(res, preflight.authenticated ? 200 : 401, preflight);
        return;
      }

      // Discover models (HTTP API or Local Harness)
      if (method === 'POST' && pathname === '/api/discover') {
        const body = await readJsonBody<{
          baseUrl?: string; apiKey?: string; probeProtocols?: boolean; modelConcurrency?: number;
          harness?: string; locale?: ReportLocale | 'auto';
        }>(req);
        if (body.modelConcurrency !== undefined && !isValidModelConcurrency(body.modelConcurrency)) {
          sendJson(res, 400, { error: MODEL_CONCURRENCY_ERROR });
          return;
        }
        if (body.probeProtocols !== undefined && typeof body.probeProtocols !== 'boolean') {
          sendJson(res, 400, { error: 'probeProtocols must be a boolean.' });
          return;
        }
        if (body.harness && body.probeProtocols) {
          sendJson(res, 400, { error: 'Protocol discovery requires an HTTP API target.' });
          return;
        }
        const dubiasMeta = loadDubiasBankMeta();
        const matcher = (id: string) =>
          matchExpectedBankModel(
            id,
            dubiasMeta.models.map((m) => ({ id: m.id, displayName: m.display_name })),
          );
        const h = normalizeHarnessName(body.harness);
        if (h) {
          try {
            const { discovery, preflight } = await discoverHarnessModels(h, {
              locale: detectSystemLocale(body.locale),
              matchExpectedBankCategory: matcher,
            });
            sendJson(res, 200, { ...discovery, preflight });
          } catch (err) {
            sendJson(res, 401, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }
        if (typeof body.baseUrl !== 'string' || !body.baseUrl.trim() || typeof body.apiKey !== 'string' || !body.apiKey.trim()) {
          sendJson(res, 400, { error: 'baseUrl and apiKey (or harness) are required.' });
          return;
        }
        try {
          normalizeBaseUrl(body.baseUrl);
        } catch {
          sendJson(res, 400, { error: 'Invalid HTTP API baseUrl.' });
          return;
        }

        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const streamProgress = body.probeProtocols && req.headers.accept === 'application/x-ndjson';
        if (streamProgress) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
        }
        try {
          const discovery = await discoverModels({
            baseUrl: body.baseUrl,
            apiKey: body.apiKey.trim(),
            probeProtocols: body.probeProtocols,
            modelConcurrency: body.modelConcurrency,
            signal: controller.signal,
            onProtocolProgress: streamProgress
              ? (completed, total) => res.write(JSON.stringify({ completed, total }) + '\n')
              : undefined,
            matchExpectedBankCategory: matcher,
          });
          if (controller.signal.aborted) return;
          if (streamProgress) res.end(JSON.stringify({ result: discovery }) + '\n');
          else sendJson(res, 200, discovery);
        } catch (err) {
          if (controller.signal.aborted) return;
          if (!streamProgress) throw err;
          res.end(JSON.stringify({ error: 'Model discovery failed.' }) + '\n');
        }
        return;
      }

      // Start audit job
      if (method === 'POST' && pathname === '/api/audits') {
        const config = await readJsonBody<AuditConfig>(req);
        if (config.codexQualityRounds !== undefined && (!Number.isInteger(config.codexQualityRounds) ||
            config.codexQualityRounds < 1 || config.codexQualityRounds > 10)) {
          sendJson(res, 400, { error: 'codexQualityRounds must be an integer from 1 to 10.' });
          return;
        }
        const { modelConcurrency = config.concurrency } = config;
        if (modelConcurrency !== undefined && !isValidModelConcurrency(modelConcurrency)) {
          sendJson(res, 400, { error: MODEL_CONCURRENCY_ERROR });
          return;
        }
        const h: HarnessName | undefined = normalizeHarnessName(config.harness);
        if (!h && (!config.baseUrl || !config.apiKey)) {
          sendJson(res, 400, { error: 'baseUrl and apiKey (or harness) are required.' });
          return;
        }
        if (h) config.harness = h;
        const runId = `audit-${randomUUID().slice(0, 12)}`;
        const controller = new AbortController();
        const job: ActiveJob = {
          id: runId,
          controller,
          events: [],
          subscribers: new Set(),
          done: false,
        };
        jobs.set(runId, job);

        const broadcast = (eventName: string, data: unknown) => {
          const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
          for (const sub of job.subscribers) {
            try {
              sub.write(frame);
            } catch {
              job.subscribers.delete(sub);
            }
          }
        };

        void runFullAudit(
          config,
          {
            signal: controller.signal,
            onProgress: (ev) => {
              job.events.push(ev);
              if (job.events.length > 500) job.events.shift();
              broadcast('progress', ev);
            },
          },
          runId,
        )
          .then((report) => {
            job.report = report;
            job.done = true;
            try {
              storage.saveReport(report);
            } catch {
              // ignore storage errors
            }
            broadcast('done', { id: report.id, status: report.status });
            for (const sub of job.subscribers) sub.end();
            job.subscribers.clear();
          })
          .catch((err) => {
            job.error = err instanceof Error ? err.message : String(err);
            job.done = true;
            broadcast('error', { error: job.error });
            for (const sub of job.subscribers) sub.end();
            job.subscribers.clear();
          });

        sendJson(res, 202, { id: runId, status: 'running' });
        return;
      }

      // Cancel active audit job
      const cancelMatch = /^\/api\/audits\/([^/]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && cancelMatch) {
        const job = jobs.get(cancelMatch[1]);
        if (!job) {
          sendJson(res, 404, { error: 'Active audit job not found.' });
          return;
        }
        job.controller.abort();
        sendJson(res, 200, { id: job.id, cancelling: true });
        return;
      }

      // SSE event stream for an audit job
      const eventsMatch = /^\/api\/audits\/([^/]+)\/events$/.exec(pathname);
      if (method === 'GET' && eventsMatch) {
        const id = eventsMatch[1];
        const job = jobs.get(id);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        if (!job) {
          const saved = storage.getReport(id);
          if (saved) {
            res.write(`event: done\ndata: ${JSON.stringify({ id: saved.id, status: saved.status })}\n\n`);
          } else {
            res.write(`event: error\ndata: ${JSON.stringify({ error: 'Audit run not found' })}\n\n`);
          }
          res.end();
          return;
        }
        for (const ev of job.events) {
          res.write(`event: progress\ndata: ${JSON.stringify(ev)}\n\n`);
        }
        if (job.done) {
          if (job.report) {
            res.write(`event: done\ndata: ${JSON.stringify({ id: job.report.id, status: job.report.status })}\n\n`);
          } else {
            res.write(`event: error\ndata: ${JSON.stringify({ error: job.error ?? 'Failed' })}\n\n`);
          }
          res.end();
          return;
        }
        job.subscribers.add(res);
        req.on('close', () => {
          job.subscribers.delete(res);
        });
        return;
      }

      // Compact issue digest for an audit report
      const digestMatch = /^\/api\/audits\/([^/]+)\/digest$/.exec(pathname);
      if (method === 'GET' && digestMatch) {
        const id = digestMatch[1];
        const report = jobs.get(id)?.report ?? storage.getReport(id);
        if (!report) {
          sendJson(res, 404, { error: 'Report not found.' });
          return;
        }
        sendJson(res, 200, extractReportIssueDigest(report));
        return;
      }

      // Inject or update Agent/external diagnosis on a saved report
      const diagnosisMatch = /^\/api\/audits\/([^/]+)\/diagnosis$/.exec(pathname);
      if (method === 'POST' && diagnosisMatch) {
        const id = diagnosisMatch[1];
        const report = jobs.get(id)?.report ?? storage.getReport(id);
        if (!report) {
          sendJson(res, 404, { error: 'Report not found.' });
          return;
        }
        const body = await readJsonBody<Record<string, unknown>>(req);
        const normalized = normalizeDiagnosticAnalysis(body, {
          source: 'agent',
          analyzerModel: typeof body.analyzerModel === 'string' ? body.analyzerModel : 'Agent (Skill)',
          locale: report.locale ?? detectSystemLocale(),
        });
        if (!normalized) {
          sendJson(res, 400, { error: 'Invalid diagnosis payload: executiveSummary is required.' });
          return;
        }
        report.diagnosis = normalized;
        try {
          storage.saveReport(report);
        } catch {
          // non-fatal
        }
        sendJson(res, 200, report.diagnosis);
        return;
      }

      // Export report (json | md | html)
      const exportMatch = /^\/api\/audits\/([^/]+)\/export$/.exec(pathname);
      if (method === 'GET' && exportMatch) {
        const id = exportMatch[1];
        const fmt = (url.searchParams.get('format') || 'json').toLowerCase();
        const report = jobs.get(id)?.report ?? storage.getReport(id);
        if (!report) {
          sendJson(res, 404, { error: 'Report not found.' });
          return;
        }
        if (fmt === 'md' || fmt === 'markdown') {
          res.writeHead(200, {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `attachment; filename="${id}.md"`,
          });
          res.end(formatMarkdownReport(report));
          return;
        }
        if (fmt === 'html') {
          const inline = url.searchParams.get('inline') === '1';
          const langParam = url.searchParams.get('lang') ?? undefined;
          const locale = detectSystemLocale(langParam ?? report.locale);
          const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8' };
          if (!inline) headers['Content-Disposition'] = `attachment; filename="${id}.html"`;
          res.writeHead(200, headers);
          res.end(formatHtmlReport(report, { locale }));
          return;
        }
        if (fmt === 'pdf') {
          const langParam = url.searchParams.get('lang') ?? undefined;
          const locale = detectSystemLocale(langParam ?? report.locale);
          const pdf = await renderA4PdfBuffer(report, { locale });
          if (!pdf.ok || !pdf.buffer) {
            sendJson(res, 503, { error: pdf.error ?? 'PDF generation unavailable' });
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="${id}.pdf"`,
          });
          res.end(pdf.buffer);
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${id}.json"`,
        });
        res.end(JSON.stringify(report, null, 2));
        return;
      }

      // Get single audit report
      const auditMatch = /^\/api\/audits\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && auditMatch) {
        const id = auditMatch[1];
        const job = jobs.get(id);
        if (job && !job.done) {
          sendJson(res, 200, { id, status: 'running', events: job.events });
          return;
        }
        const report = job?.report ?? storage.getReport(id);
        if (!report) {
          sendJson(res, 404, { error: 'Report not found.' });
          return;
        }
        sendJson(res, 200, report);
        return;
      }

      if (method === 'DELETE' && auditMatch) {
        const id = auditMatch[1];
        jobs.delete(id);
        const deleted = storage.deleteReport(id);
        sendJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      // History list
      if (method === 'GET' && pathname === '/api/history') {
        const limit = Number(url.searchParams.get('limit') || 30);
        sendJson(res, 200, { items: storage.listHistory(Math.min(100, Math.max(1, limit))) });
        return;
      }

      // Static frontend serving (production build)
      if (method === 'GET' && staticDir && !pathname.startsWith('/api/')) {
        const rel = pathname === '/' ? '/index.html' : pathname;
        const target = path.join(staticDir, path.normalize(rel));
        if (target.startsWith(staticDir) && existsSync(target) && statSync(target).isFile()) {
          const ext = path.extname(target);
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          res.end(readFileSync(target));
          return;
        }
        const indexHtml = path.join(staticDir, 'index.html');
        if (existsSync(indexHtml)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(readFileSync(indexHtml));
          return;
        }
      }

      sendJson(res, 404, { error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(port, host, () => resolve());
  });

  console.log(`\n  Model-Check Studio server running at http://${host}:${port}\n`);
  return { server, storage, url: `http://${host}:${port}` };
}

// Allow running directly (`tsx src/server/index.ts` or `node dist/server/index.js`)
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('/server/index.ts') || process.argv[1].endsWith('/server/index.js'));
if (isDirectRun) {
  startWebServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
