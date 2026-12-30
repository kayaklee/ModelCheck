// Jenkins invokes this module from the release's scripts/ directory via stdin.
// For a local run, build first, set BASE_URL/API_KEY and run node jenkins/run.mjs models.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runFullAudit } from '../dist/core/auditor.js';
import * as concurrency from '../dist/core/concurrency.js';
import { extractReportIssueDigest } from '../dist/core/diagnosis.js';
import { discoverModels } from '../dist/core/model-discovery.js';
import { probeCatalogProtocols } from '../dist/core/protocol/availability.js';
import { resolveEndpoints } from '../dist/core/url-resolver.js';
import { formatHtmlReport, formatMarkdownReport } from '../dist/core/reporters.js';
import { formatCapabilityComparison, formatCapabilityOverview } from '../dist/core/capability-comparison.js';
import { codexQualityView } from '../dist/core/codex-quality-view.js';
import { codexQualityOnly, qualityMatch } from '../dist/core/intelligence/codex-quality.js';
import { gridQuestion, grids } from '../dist/core/intelligence/codex-calibration.js';
import { generateA4PdfReport } from '../dist/core/pdf-reporter.js';
import { loadDubiasBankMeta } from '../dist/core/fingerprint/dubias-core.js';
import { matchExpectedBankModel } from '../dist/core/fingerprint/expected-model.js';
import { archiveCss, formatArchiveReport } from './report.mjs';
import { renderSnapshot } from './snapshot.mjs';

const action = process.argv[2];
const qualityOnly = action === 'gpt-quality' || action === 'prepare-gpt';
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

const protocolLabels = { openai: 'Chat', responses: 'Responses', anthropic: 'Messages', gemini: 'Gemini' };
const consoleModelId = model => clean(model.id).replace(/[\t\n\r\u2028\u2029]/g, ' ');
const statusCell = c => !c ? '—' : c.status === 'supported' ? 'OK' :
  c.status === 'unsupported' ? 'NO' : '?' + (c.httpStatus || 'NET');

function protocolProgress(models) {
  const total = models.length;
  const width = Math.max(4, 2 * String(total).length + 1);
  // Only pad ASCII values. Long or non-ASCII model IDs cannot shift the status columns.
  const row = (index, cells, id) => [
    index.padStart(width),
    ...Object.entries(protocolLabels).map(([key, label]) => cells[key].padEnd(label.length)),
    id,
  ].join('  ');
  log('[协议探测] ' + total + ' 个模型 × ' + Object.keys(protocolLabels).length + ' 种协议');
  log('普通文本结果    OK 支持    NO 不支持    ? 未确认（后接 HTTP 状态码，NET 表示网络错误）');
  const header = row('Done', protocolLabels, 'Model ID');
  log(header);
  let next = 0;
  return () => {
    // Concurrent probes populate protocolChecks before notifying us. Flush the
    // contiguous ready rows in selection order, even if several finished early.
    while (models[next]?.protocolChecks) {
      if (next && next % 20 === 0) log(header);
      const model = models[next++];
      const cells = Object.fromEntries(model.protocolChecks.map(c => [c.protocol, statusCell(c)]));
      log(row(next + '/' + total, cells, consoleModelId(model)));
    }
  };
}

function logProtocolSummary(models) {
  const checks = models.flatMap(m => m.protocolChecks);
  const supported = checks.filter(c => c.status === 'supported');
  const unknown = checks.filter(c => c.status === 'unknown');
  const missing = models.filter(m => !m.supportedProtocols.length);
  const counts = Object.entries(protocolLabels).map(([protocol, label]) =>
    label + ' ' + supported.filter(c => c.protocol === protocol).length + '/' + models.length);
  log('\n[汇总] ' + (models.length - missing.length) + '/' + models.length + ' 个模型至少支持一种协议' +
    '  |  支持 ' + supported.length + ' 项  不支持 ' + (checks.length - supported.length - unknown.length) +
    ' 项  未确认 ' + unknown.length + ' 项');
  log('[支持] ' + counts.join('    '));
  const streams = checks.map(c => c.stream).filter(Boolean);
  log('[SSE] ' + streams.filter(s => s.status === 'supported').length + '/' + streams.length +
    ' 项通过，普通文本未确认或不支持时不测 SSE');
  for (const model of models) {
    const detail = model.protocolChecks.map(c =>
      protocolLabels[c.protocol] + ' ' + (c.httpStatus || 'NET') + '/' + c.textStatus + '/' + statusCell(c.stream) +
      (c.initialAttempt || c.stream?.initialAttempt ? '（256→1024 复测）' : ''));
    log('[HTTP/文本/SSE] ' + consoleModelId(model) + '  ' + detail.join('    '));
  }
  if (unknown.length) {
    const groups = Object.groupBy(unknown, c => c.httpStatus ? 'HTTP ' + c.httpStatus : '网络错误');
    const reasons = Object.entries(groups).sort((a, b) => b[1].length - a[1].length)
      .map(([code, items]) => code + ' × ' + items.length + (code === 'HTTP 200' ? '（响应未通过协议校验）' : ''));
    log('[未确认] ' + reasons.join('    '));
    for (const model of models) {
      for (const check of model.protocolChecks) {
        if (check.status !== 'unknown' || check.httpStatus !== 200) continue;
        const reason = [check.finishReason, check.incompleteReason].filter(Boolean).join('/') || '未报告';
        log('[响应详情] ' + consoleModelId(model) + '  ' + protocolLabels[check.protocol] +
          '  结束原因=' + clean(reason).replace(/[\s\x00-\x1f\x7f]/g, ' ').slice(0, 100) +
          '  输出 token=' + (check.outputTokens ?? '未报告') + '/' + check.maxTokens +
          '  推理 token=' + (check.reasoningTokens ?? '未报告'));
      }
    }
  }
  if (missing.length) {
    const names = missing.slice(0, 5).map(consoleModelId);
    log('[待排查] ' + missing.length + ' 个模型未探测到可用协议  ' + names.join(', ') +
      (missing.length > names.length ? ' …' : ''));
  }
  log('[构建产物] protocols.txt（完整列表）  protocols.json（耗时、结束原因、token 用量与错误详情）');
}

function maskApiKey(key) {
  const chars = [...key];
  if (chars.length <= 8) return '*'.repeat(chars.length);
  return chars.slice(0, 4).join('') + '*'.repeat(chars.length - 8) + chars.slice(-4).join('');
}

async function discover(target, selected, concurrency) {
  log('API_KEY=' + maskApiKey(target.apiKey));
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
  }, protocolProgress(models));
  const lines = ['模型 ID\t文本支持\t不支持\t未确认（HTTP 状态）\t协议（HTTP/文本/SSE，— 表示未测）'];
  for (const model of models) {
    const summary = status => model.protocolChecks.filter(c => c.status === status)
      .map(c => status === 'unknown' ? c.protocol + '(' + (c.httpStatus || '网络错误') + ')' : c.protocol).join(', ') || '—';
    const details = model.protocolChecks.map(c =>
      c.protocol + '(' + (c.httpStatus || 'NET') + '/' + c.textStatus + '/' + statusCell(c.stream) + ')');
    lines.push([consoleModelId(model), summary('supported'), summary('unsupported'), summary('unknown'), details.join(', ')].join('\t'));
  }
  save('protocols.json', sanitized({
    endpointUrl: result.endpointUrl, surfaceChecks: result.surfaceChecks, status: result.status,
    catalogCount: result.totalCount, totalCount: models.length, modelConcurrency: concurrency, models,
  }));
  save('protocols.txt', clean(lines.join('\n') + '\n'));
  logProtocolSummary(models);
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
  if (qualityOnly) {
    // 专项只依据目录名称，不发指纹、协议或其他生成探针来判断别名。
    result.models = result.models.filter(({ id }) => qualityMatch(id));
    if (!result.models.length) throw new Error('目录中没有名称匹配的 GPT / Codex 模型。未发送生成请求。');
    result.families = { gpt: result.models.length };
  }
  result.totalCount = result.models.length;
  const labels = result.models.map(({ id }) => id).join('\n');
  writeFileSync(resolve(workspace, 'model-catalog.json'), JSON.stringify(result), { mode: 0o600 });
  writeFileSync(resolve(workspace, 'model-options.txt'), labels, { mode: 0o600 });
  log('已拉取 ' + result.totalCount + ' 个模型。等待勾选，尚未发送生成请求。');
}

function auditOptions() {
  if (qualityOnly) {
    const rounds = Number(process.env.CODEX_QUALITY_ROUNDS ?? 3);
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10) throw new Error('CODEX_QUALITY_ROUNDS 需为 1–10 的整数。');
    return { ...codexQualityOnly, preset: 'standard', preferredProtocol: 'responses', codexQualityRounds: rounds };
  }
  const preferredProtocol = process.env.API_FORMAT || 'auto';
  if (!['auto', 'openai', 'responses', 'anthropic', 'gemini'].includes(preferredProtocol)) {
    throw new Error('无效的 API_FORMAT。');
  }
  return {
    preset: action, preferredProtocol: selfTest ? 'openai' : preferredProtocol,
    diagnosisMode: action === 'instant' || selfTest || process.env.SELF_DIAGNOSIS === 'false' ? 'none' : 'auto',
    modules: selfTest ? {
      discovery: false, protocol: false, fingerprint: action === 'instant', tokenizer: false, promptInjection: false,
      antiDegradation: false, codexQuality: false, performance: action !== 'instant', stability: false, boundary: false,
    } : {
      discovery: false, antiDegradation: process.env.RUN_CAPABILITY !== 'false',
      codexQuality: action !== 'instant' && process.env.RUN_CODEX_QUALITY !== 'false',
    },
    benchmarkSamples: selfTest ? 1 : undefined,
  };
}

async function audit(target, concurrency) {
  const snapshot = JSON.parse(readFileSync(resolve(workspace, 'model-catalog.json'), 'utf8'));
  const indexes = readFileSync(resolve(workspace, 'model-selection.txt'), 'utf8').trim().split('\n');
  // Indexes refer only to this build's catalog. Never let an empty response select all models.
  const models = [...new Set(indexes)].map(index => {
    const id = /^\d+$/.test(index) && snapshot.models[Number(index)]?.id;
    if (!id || /^(all|\*)$/i.test(id.trim())) throw new Error('无效的模型选择，已停止检测。');
    if (qualityOnly && !qualityMatch(id)) throw new Error('所选模型不在 GPT / Codex 目录内，已停止检测。');
    return id;
  });
  const options = auditOptions();
  const report = sanitized(await runFullAudit({
    ...target, ...options, models, locale: 'zh', modelConcurrency: concurrency,
  }, { onProgress: e => log('[' + e.percent + '%] ' + e.message) }));
  report.discovery = snapshot;
  save('audit.json', report);
  save('digest.json', extractReportIssueDigest(report));
  save('audit.md', formatMarkdownReport(report));
  const interactive = formatHtmlReport(report, { locale: 'zh' });
  // The job sets this to the agent's dedicated headless shell. Never discover
  // and launch a developer's desktop browser for a local HTML-only test.
  const browser = process.env.MODEL_CHECK_CHROME_PATH?.trim();
  let archive;
  if (browser) {
    try {
      archive = await renderSnapshot(interactive, browser);
      log('HTML 已预渲染，Jenkins 直开与下载使用同一份报告布局。');
    } catch {
      // Never log a failed browser's raw stderr or serialized report.
      log('HTML 预渲染失败，已保留简版归档和完整下载版。请检查节点上的 Chromium。');
      process.exitCode = 4;
    }
  }
  const qualityViews = report.models.map(m => m.codexQuality && codexQualityView(m.codexQuality));
  archive ??= { css: archiveCss, html: formatArchiveReport(report, interactive,
    formatCapabilityComparison(report, 'zh'), qualityViews, formatCapabilityOverview(report, 'zh')) };
  save('audit.css', archive.css);
  save('audit.html', archive.html);
  for (const m of report.models) {
    if (qualityOnly && m.codexQuality) {
      const view = codexQualityView(m.codexQuality);
      log(m.model + '  |  ' + view.summary);
      for (const note of view.notes) log('  ' + note);
      for (const s of m.codexQuality.samples) {
        log('  #' + s.round + ' ' + s.question + ' ' + s.outcome + '  思考 token ' + (s.reasoningTokens ?? '—') +
          '  TPOT ' + (s.tpotMs?.toFixed(2) ?? '—') + ' ms/tok  原规则 ' + s.ruleVerdict + '  ' + s.evidence.join(', ') +
          (m.codexQuality.observationRounds?.includes(s.round) ? '  仅观察' : ''));
      }
      continue;
    }
    const d = m.authenticity?.antiDegradation;
    log(m.model + '  ' + (m.overallScore == null ? '未评分' : m.overallGrade + '  ' + m.overallScore + '/100') +
      (m.codexQuality ? '  |  Codex ' + codexQualityView(m.codexQuality).label : '') +
      (d ? '  |  能力 ' + (d.overallScore ?? '—') + '  ' + (d.execution?.harness ?? d.selection?.reason ?? '') : ''));
  }
  if (process.env.PDF !== 'false') {
    const pdf = await generateA4PdfReport(report, resolve(output, 'audit.pdf'), { locale: 'zh' });
    if (!pdf.ok) throw new Error('PDF 生成失败。' + pdf.error);
  }
  if (!report.models.length || report.status !== 'completed') throw new Error('检测未完成。');
  if (qualityOnly && report.models.some(m => !m.codexQuality?.samples.some(s =>
      s.outcome === 'completed' && s.reasoningRatio !== undefined))) {
    log('部分模型没有可用的推理用量。请检查 Responses 接口和报告明细。');
    process.exitCode ||= 3;
  }
  if (options.modules.antiDegradation && report.models.some(m => m.authenticity?.antiDegradation?.overallScore == null &&
      m.authenticity?.antiDegradation?.status !== 'skipped')) {
    log('部分模型没有可用的能力评分，请在报告中检查原生协议及客户端执行结果。');
    process.exitCode ||= 3; // Jenkins UNSTABLE, preserving diagnostic artifacts.
  }
}

// A self-test only exercises discovery, scheduling and report generation against loopback.
async function startFixture() {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const list = req.method === 'GET';
    const chat = req.url.endsWith('/chat/completions');
    if (qualityOnly) {
      if (list) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: ['gpt-6-astra', 'gpt-6.2-astra', 'claude-test', 'unknown-alias'] }));
        return;
      }
      const probe = JSON.parse(body);
      const grid = grids.map((_, i) => gridQuestion(i)).find(q => q.prompt === probe.input?.[0]?.content);
      if (!req.url.endsWith('/responses') || !probe.stream || probe.reasoning?.effort !== 'high' || !grid) {
        res.writeHead(400).end();
        return;
      }
      const high = probe.model === 'gpt-6.2-astra';
      // 分别覆盖短回答引起的占比告警和真实的多指标命中，避免自检只走原规则正常分支。
      const response = { status: 'completed', model: probe.model, output_text: 'FINAL_ANSWER: ' + grid.answer,
        output: [{ type: 'reasoning', summary: [], encrypted_content: 'x'.repeat(high ? 5930 : 3364) }],
        usage: { input_tokens: 133, output_tokens: high ? 421 : 106, output_tokens_details: { reasoning_tokens: high ? 326 : 94 } } };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n');
      return;
    }
    if (chat && action === 'instant') {
      const content = Array.from({length: 360}, (_, i) => 1 + (i * i + 37 * i) % 355).join(', ');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 720, total_tokens: 723 } }));
      return;
    }
    if (chat && action === 'protocols') {
      const sample = JSON.parse(body);
      if (sample.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
        return;
      }
      if (sample.model === 'self-test-a' && sample.max_tokens === 256) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'O' }, finish_reason: 'length' }] }));
        return;
      }
    }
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
  if (!qualityOnly && !['models', 'protocols', 'prepare', 'instant', 'quick', 'standard', 'deep'].includes(action)) throw new Error('未知的 Job 类型。');
  if (selfTest) {
    log('【本地自检】仅使用模拟网关验证流程和报告导出，分数无实际意义。');
    fixture = await startFixture();
  }
  const baseUrl = fixture ? 'http://127.0.0.1:' + fixture.address().port + '/v1' : (process.env.BASE_URL || '').trim();
  if (!apiKey || /[\r\n]/.test(apiKey)) throw new Error('请填写有效的 API_KEY。');
  if (!/^https?:\/\//i.test(baseUrl) || /[?#\s]/.test(baseUrl)) throw new Error('请填写不含查询参数或片段的 HTTP(S) Base URL。');
  resolveEndpoints(baseUrl);
  const modelConcurrency = process.env.MODEL_CONCURRENCY;
  const limit = concurrency.resolveModelConcurrency({
    modelConcurrency: modelConcurrency === undefined ? undefined : Number(modelConcurrency),
  }, qualityOnly ? 1 : action === 'protocols' ? concurrency.DEFAULT_PROTOCOL_MODEL_CONCURRENCY : concurrency.DEFAULT_AUDIT_MODEL_CONCURRENCY);
  const models = action === 'protocols' && !selfTest ?
    [...new Set((process.env.MODELS || '').split(/[,\n]/).map(m => m.trim()).filter(Boolean))] : [];
  if (models.some(m => m.toLowerCase() === 'all' || m === '*')) {
    if (models.length !== 1) throw new Error('all 或 * 必须单独填写。');
    models[0] = 'all';
  }
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const target = { baseUrl, apiKey };
  log('BASE_URL=' + baseUrl);
  if (action === 'models' || action === 'protocols') await discover(target, models, limit);
  else if (action === 'prepare' || action === 'prepare-gpt') await prepare(target);
  else await audit(target, limit);
} catch (err) {
  log('ModelCheck 失败。' + err.message);
  process.exitCode = 1;
} finally {
  fixture?.close();
  fixture?.closeAllConnections();
}
