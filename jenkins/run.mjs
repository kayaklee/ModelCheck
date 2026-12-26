// Jenkins invokes this module from the release's scripts/ directory via stdin.
// For a local run, build first, set BASE_URL/API_KEY and run node jenkins/run.mjs models.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runFullAudit } from '../dist/core/auditor.js';
import { resolveModelConcurrency, DEFAULT_PROTOCOL_MODEL_CONCURRENCY, DEFAULT_AUDIT_MODEL_CONCURRENCY } from '../dist/core/concurrency.js';
import { extractReportIssueDigest } from '../dist/core/diagnosis.js';
import { discoverModels } from '../dist/core/model-discovery.js';
import { probeCatalogProtocols } from '../dist/core/protocol/availability.js';
import { resolveEndpoints } from '../dist/core/url-resolver.js';
import { formatHtmlReport, formatMarkdownReport } from '../dist/core/reporters.js';
import { generateA4PdfReport } from '../dist/core/pdf-reporter.js';
import { loadDubiasBankMeta } from '../dist/core/fingerprint/dubias-core.js';
import { matchExpectedBankModel } from '../dist/core/fingerprint/expected-model.js';

const action = process.argv[2];
const workspace = resolve(process.env.MODEL_CHECK_OUTPUT_DIR || 'output/jenkins');
const output = resolve(workspace, 'reports');
const selfTest = process.env.SELF_TEST === 'true';
const apiKey = selfTest ? 'sk-model-check-test-only' : (process.env.API_KEY || '').trim();
// Do not pass Jenkins parameters to child processes (including the PDF browser).
delete process.env.API_KEY;
delete process.env.MODEL_CHECK_API_KEY;
const clean = (s) => apiKey ? String(s).replaceAll(apiKey, '[REDACTED]') : String(s);
const log = (s) => console.log(clean(s).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' '));
const sanitized = (data) => JSON.parse(JSON.stringify(data, (_, v) => typeof v === 'string' ? clean(v) : v));
function save(name, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  if (text.includes(apiKey)) throw new Error('检测到敏感信息，已停止写入产物。');
  writeFileSync(resolve(output, name), text, { mode: 0o600 });
}

async function catalog(target) {
  const result = await discoverModels(target);
  if (!result.models.length) {
    save('discovery-error.json', sanitized(result));
    throw new Error('未获取到模型，HTTP ' + result.httpStatus + '。检查 Base URL、API Key 和目录访问权限。');
  }
  if (result.status === 'warn') log('部分目录可能不完整，请查看 JSON 中的 surfaceChecks。');
  return result;
}

async function discover(target, selected, concurrency) {
  const result = await catalog(target);
  if (action === 'models') {
    const list = result.models.map(m => m.id).join('\n') + '\n';
    save('models.json', sanitized(result));
    save('models.txt', clean(list));
    log('共 ' + result.totalCount + ' 个模型');
    log(list);
    return;
  }

  const all = !selected.length || selected[0] === 'all';
  const byId = new Map(result.models.map(m => [m.id, m]));
  const models = all ? result.models : selected.map(id => {
    const match = byId.get(id);
    if (!match) throw new Error('目录中找不到指定模型 ' + id + '，已停止协议探测。');
    return match;
  });
  await probeCatalogProtocols(models, {
    ...target, endpoints: resolveEndpoints(target.baseUrl), timeoutMs: 25000, modelConcurrency: concurrency,
  }, (done, count) => log('协议探测 ' + done + '/' + count));
  const lines = ['模型 ID\t支持\t不支持\t未确认（HTTP 状态）'];
  for (const model of models) {
    const summary = status => model.protocolChecks.filter(c => c.status === status)
      .map(c => status === 'unknown' ? c.protocol + '(' + (c.httpStatus || '网络错误') + ')' : c.protocol).join(', ') || '—';
    lines.push([model.id, summary('supported'), summary('unsupported'), summary('unknown')].join('\t'));
  }
  save('protocols.json', sanitized({
    endpointUrl: result.endpointUrl, surfaceChecks: result.surfaceChecks, status: result.status,
    catalogCount: result.totalCount, totalCount: models.length, modelConcurrency: concurrency, models,
  }));
  save('protocols.txt', clean(lines.join('\n') + '\n'));
  log(lines.join('\n'));
  if (models.every(m => m.protocolChecks.every(c => c.status === 'unknown'))) process.exitCode = 3;
}

// Store the catalog with this build's stash. Only the display labels go into Jenkins input.
async function prepare(target) {
  const bank = loadDubiasBankMeta().models.map(m => ({ id: m.id, displayName: m.display_name }));
  const result = sanitized(await catalog({
    ...target, matchExpectedBankCategory: id => matchExpectedBankModel(id, bank),
  }));
  result.models = result.models.filter(({ id }) =>
    id.trim() === id && id && !/[\x00-\x1f\x7f]/.test(id) && !/^(all|\*)$/i.test(id) && !id.includes('[REDACTED]'));
  if (!result.models.length) throw new Error('目录中没有可以安全选择的模型。');
  result.totalCount = result.models.length;
  const labels = result.models.map(({ id }) => id).join('\n');
  writeFileSync(resolve(workspace, 'model-catalog.json'), JSON.stringify(result), { mode: 0o600 });
  writeFileSync(resolve(workspace, 'model-options.txt'), labels, { mode: 0o600 });
  log('已拉取 ' + result.totalCount + ' 个模型。等待勾选，尚未发送生成请求。');
}

async function audit(target, concurrency) {
  const snapshot = JSON.parse(readFileSync(resolve(workspace, 'model-catalog.json'), 'utf8'));
  const indexes = readFileSync(resolve(workspace, 'model-selection.txt'), 'utf8').trim().split('\n');
  // Indexes refer only to this build's catalog. Never let an empty response select all models.
  const models = [...new Set(indexes)].map(index => {
    const id = /^\d+$/.test(index) && snapshot.models[Number(index)]?.id;
    if (!id || /^(all|\*)$/i.test(id.trim())) throw new Error('无效的模型选择，已停止检测。');
    return id;
  });
  const preferredProtocol = process.env.API_FORMAT || 'auto';
  if (!['auto', 'openai', 'responses', 'anthropic', 'gemini'].includes(preferredProtocol)) {
    throw new Error('无效的 API_FORMAT。');
  }
  const capability = !selfTest && process.env.RUN_CAPABILITY !== 'false';
  const report = sanitized(await runFullAudit({
    ...target, models, preset: action, locale: 'zh', modelConcurrency: concurrency,
    preferredProtocol: selfTest ? 'openai' : preferredProtocol,
    diagnosisMode: selfTest || process.env.SELF_DIAGNOSIS === 'false' ? 'none' : 'auto',
    modules: selfTest ? {
      discovery: false, protocol: false, fingerprint: false, tokenizer: false, promptInjection: false,
      antiDegradation: false, performance: true, stability: false, boundary: false,
    } : { discovery: false, antiDegradation: capability },
    benchmarkSamples: selfTest ? 1 : undefined,
  }, { onProgress: e => log('[' + e.percent + '%] ' + e.message) }));
  report.discovery = snapshot;
  save('audit.json', report);
  save('digest.json', extractReportIssueDigest(report));
  save('audit.md', formatMarkdownReport(report));
  save('audit.html', formatHtmlReport(report, { locale: 'zh' }));
  for (const m of report.models) log(m.model + '  ' + m.overallGrade + '  ' + m.overallScore + '/100');
  if (process.env.PDF !== 'false') {
    const pdf = await generateA4PdfReport(report, resolve(output, 'audit.pdf'), { locale: 'zh' });
    if (!pdf.ok) throw new Error('PDF 生成失败。' + pdf.error);
  }
  if (!report.models.length || report.status !== 'completed') throw new Error('检测未完成。');
  if (capability && report.models.some(m => m.authenticity?.antiDegradation?.overallScore == null)) {
    log('部分模型没有可用的能力评分，请在报告中检查原生协议及客户端执行结果。');
    process.exitCode = 3; // Jenkins UNSTABLE, preserving diagnostic artifacts.
  }
}

// A self-test only exercises discovery, scheduling and report generation against loopback.
async function startFixture() {
  const server = createServer(async (req, res) => {
    for await (const chunk of req) { /* consume the request */ }
    const list = req.method === 'GET';
    const chat = req.url.endsWith('/chat/completions');
    res.writeHead(list || chat ? 200 : 405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(list ? { data: ['self-test-a', 'self-test-b', 'self-test-c'] } : chat ? {
      choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    } : {}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

let fixture;
try {
  if (!['models', 'protocols', 'prepare', 'quick', 'standard', 'deep'].includes(action)) throw new Error('未知的 Job 类型。');
  if (selfTest) {
    log('【本地自检】仅使用模拟网关。评测只运行单次性能采样与报告导出，分数无实际意义。');
    fixture = await startFixture();
  }
  const baseUrl = fixture ? 'http://127.0.0.1:' + fixture.address().port + '/v1' : (process.env.BASE_URL || '').trim();
  if (!apiKey || /[\r\n]/.test(apiKey)) throw new Error('请填写有效的 API_KEY。');
  if (!/^https?:\/\//i.test(baseUrl) || /[?#\s]/.test(baseUrl)) throw new Error('请填写不含查询参数或片段的 HTTP(S) Base URL。');
  resolveEndpoints(baseUrl);
  const modelConcurrency = process.env.MODEL_CONCURRENCY;
  const limit = resolveModelConcurrency({
    modelConcurrency: modelConcurrency === undefined ? undefined : Number(modelConcurrency),
  }, action === 'protocols' ? DEFAULT_PROTOCOL_MODEL_CONCURRENCY : DEFAULT_AUDIT_MODEL_CONCURRENCY);
  const models = action === 'protocols' && !selfTest ?
    [...new Set((process.env.MODELS || '').split(/[,\n]/).map(m => m.trim()).filter(Boolean))] : [];
  if (models.some(m => m.toLowerCase() === 'all' || m === '*')) {
    if (models.length !== 1) throw new Error('all 或 * 必须单独填写。');
    models[0] = 'all';
  }
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const target = { baseUrl, apiKey };
  if (action === 'models' || action === 'protocols') await discover(target, models, limit);
  else if (action === 'prepare') await prepare(target);
  else await audit(target, limit);
} catch (err) {
  log('ModelCheck 失败。' + err.message);
  process.exitCode = 1;
} finally {
  fixture?.close();
  fixture?.closeAllConnections();
}
