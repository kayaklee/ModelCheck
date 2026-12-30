import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { apply, projects } from './jobs.mjs';
import { engineRevision } from './engine.mjs';
import { formatCapabilityComparison, formatCapabilityOverview } from '../dist/core/capability-comparison.js';
import { formatHtmlReport } from '../dist/core/reporters.js';
import { calibrationFor, gridQuestion, grids } from '../dist/core/intelligence/codex-calibration.js';
import { codexQualityView } from '../dist/core/codex-quality-view.js';
import { archiveCss, formatArchiveReport } from './report.mjs';
import { renderSnapshot, snapshotCss } from './snapshot.mjs';

const browser = process.env.MODEL_CHECK_CHROME_PATH?.trim();
const secret = 'sk-fixture-only-$-example';
const execute = promisify(execFile);
function staticContent(html) {
  const content = html.match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1];
  assert(content);
  assert.match(content, /<link rel="stylesheet" href="audit\.css">/);
  assert.doesNotMatch(content, /<script|<style| style=|<iframe| onclick=/i);
  return content;
}
async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'model-check-jenkins-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Exercise the exact module Jenkins receives, including its embedded protocol probe.
function catalogCommand(action) {
  const xml = projects()['model-check-' + action];
  const source = xml.match(/&lt;&lt;'MODEL_CHECK_RUNNER'\n([\s\S]*?)\nMODEL_CHECK_RUNNER/)[1]
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  if (action === 'protocols') assert(source.includes('function probeCatalogProtocols('));
  return ['--input-type=module', '--eval', source, '--', '-', action];
}

async function build(t, action, params, dir) {
  dir ??= await workspace(t);
  const catalog = action === 'models' || action === 'protocols';
  const args = catalog ? catalogCommand(action) : ['jenkins/run.mjs', action];
  const { stdout, stderr } = await execute(process.execPath, args, {
    cwd: join(import.meta.dirname, '..', catalog ? 'scripts' : '.'),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, API_KEY: secret, MODEL_CHECK_OUTPUT_DIR: dir, PDF: 'false',
      MODEL_CHECK_CHROME_PATH: browser ?? '', ...params },
  });
  assert(!stdout.includes(secret) && !stderr.includes(secret));
  const masked = 'sk-f' + '*'.repeat(secret.length - 8) + 'mple';
  if (catalog) {
    assert(stdout.startsWith('BASE_URL=' + params.BASE_URL + '\nAPI_KEY=' + masked + '\n'));
  } else {
    assert.match(stdout, /^BASE_URL=https?:\/\//m);
    assert.doesNotMatch(stdout, /^API_KEY=/m);
    if (params.SELF_TEST !== 'true') assert(stdout.includes('BASE_URL=' + params.BASE_URL + '\n'));
  }
  const files = {};
  for (const file of await readdir(join(dir, 'reports'))) {
    const text = await readFile(join(dir, 'reports', file), 'utf8');
    assert(!text.includes(secret) && !text.includes(masked));
    files[file] = file.endsWith('.json') ? JSON.parse(text) : text;
  }
  return files;
}

test('all Jenkins jobs leave BASE_URL empty by default and accept an explicit gateway', () => {
  for (const baseUrl of [undefined, 'https://api.invalid/v1', '']) {
    for (const xml of Object.values(projects({ baseUrl }))) {
      const param = xml.match(/<name>BASE_URL<\/name><description>[^<]+<\/description><defaultValue>([^<]*)<\/defaultValue>/);
      assert.equal(param?.[1], baseUrl ?? '');
    }
  }
  assert.throws(() => projects({ baseUrl: 'https://api.invalid/v1?key=fixture' }));
  for (const agent of [undefined, 'linux-audit']) {
    const jobs = projects({ agent });
    const expected = agent ?? 'model-check';
    assert(jobs['model-check-models'].includes('<assignedNode>' + expected + '</assignedNode>'));
    assert(jobs['model-check-quick'].includes("'''" + expected + "'''"));
  }
});

test('the five sandboxed audits wait between agent stages, while the two catalog jobs stay Freestyle', () => {
  const jobs = projects();
  assert.deepEqual(Object.keys(jobs), ['models','protocols','instant','quick','standard','deep','gpt-quality'].map(k => 'model-check-' + k));
  for (const [name, xml] of Object.entries(jobs)) {
    assert.match(xml, /PasswordParameterDefinition><name>API_KEY<\/name><description>[^<]+<\/description><defaultValue><\/defaultValue>/);
    assert.match(xml, /<triggers\/>/);
    assert(!xml.includes('--api-key'));
    const action = name.slice('model-check-'.length);
    assert.equal(xml.includes('<name>MODELS</name>'), action === 'protocols');
    if (['models', 'protocols'].includes(action)) {
      assert.match(xml, /<project>/);
      assert.match(xml, /<artifacts>reports\/\*/);
      assert(xml.includes('node --input-type=module - ' + action + ' '));
    } else {
      const regular = ['quick', 'standard', 'deep'].includes(action);
      assert.equal(xml.includes('<name>SELF_DIAGNOSIS</name>'), regular);
      assert.equal(xml.includes('<name>RUN_CODEX_QUALITY</name>'), regular);
      if (regular) assert.match(xml, /<name>RUN_CODEX_QUALITY<\/name><description>[^<]+<\/description><defaultValue>true</);
      assert.equal(xml.includes('<name>CODEX_QUALITY_ROUNDS</name>'), action === 'gpt-quality');
      if (action === 'gpt-quality') {
        assert(xml.includes('MC_ACTION=prepare-gpt'));
        assert(!xml.includes('<name>API_FORMAT</name>') && !xml.includes('<name>RUN_CAPABILITY</name>'));
        assert.match(xml, /<name>CODEX_QUALITY_ROUNDS<\/name>[^]*?<string>3<\/string>/);
      }
      assert.match(xml, /<flow-definition /);
      assert.match(xml, /<sandbox>true<\/sandbox>/);
      assert(xml.includes("def preset = '''" + action + "'''"));
      const waitStage = xml.split("stage('勾选待测模型')")[1].split("stage('检测已选模型')")[0];
      assert(!waitStage.includes('node('));
      assert(waitStage.includes("input(id: 'SelectModels'"));
      assert(waitStage.includes('booleanParam(name: key, defaultValue: false)'));
      assert(waitStage.includes('selected.isEmpty()'));
      assert(xml.includes("unstash 'catalog'"));
      assert(xml.includes('audit.css'));
      assert(xml.includes('function formatArchiveReport('));
      assert(xml.includes('function captureReport('));
      assert(xml.includes('async function renderSnapshot('));
      assert(xml.includes('status == 4'));
      assert(!xml.includes("from \\'./snapshot.mjs\\'"));
      assert(!xml.includes("from \\'./report.mjs\\'"));
    }
    assert.equal(xml.includes('<name>MODEL_CONCURRENCY</name>'), name !== 'model-check-models');
  }
});

test('agent and job configuration use the same engine and copy only build inputs', async t => {
  const stage = await workspace(t);
  const revision = engineRevision(stage);
  assert.equal(revision, engineRevision());
  assert(projects()['model-check-instant'].includes('/model-check/' + revision));
  assert((await readdir(join(stage, 'data'))).includes('instant_baseline.json'));
  assert((await readdir(join(stage, 'data'))).includes('codex_quality_baselines.json'));
  assert((await readdir(join(stage, 'data'))).includes('codex_quality_azure_reference.json'));
  assert((await readdir(join(stage, 'data'))).includes('codex_quality_openai_reference.json'));
  assert((await readdir(join(stage, 'scripts'))).includes('mini-benchmark.py'));
  assert(!(await readdir(stage)).some(file => ['.env', '.git', 'output', '.model-check'].includes(file)));
});

test('update adds GPT quality to both previous generated views and leaves customized filters alone', async t => {
  const original = '<description>ModelCheck 模型目录、协议与分级检测</description>' +
    '<includeRegex>^model-check-(models|protocols|quick|standard|deep)$</includeRegex><columns/>';
  let config = original;
  const changes = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.pathname.endsWith('/api/json')) return Response.json({ jobs: [], views: [{ name: 'ModelCheck' }] });
    assert.equal(url.pathname, '/view/ModelCheck/config.xml');
    if (opts.method === 'POST') changes.push(opts.body);
    return new Response(config);
  });
  await apply({}, 'https://jenkins.invalid/', 'test', 'fixture', true);
  config = original.replace('quick|', 'instant|quick|');
  await apply({}, 'https://jenkins.invalid/', 'test', 'fixture', true);
  config = original.replace('quick|', '');
  await apply({}, 'https://jenkins.invalid/', 'test', 'fixture', true);
  const expected = original.replace('quick|', 'instant|quick|').replace('deep)', 'deep|gpt-quality)');
  assert.deepEqual(changes, [expected, expected]);
});

test('the compact fallback escapes model data, distinguishes zero and preserves the interactive HTML', () => {
  const bad = '</noscript><script>alert(1)</script><img src=x onerror="x"> $& $1';
  const report = {
    preset: 'standard', baseUrl: 'https://gateway.invalid/v1',
    models: [
      { model: bad, overallScore: 0, authenticity: { antiDegradation: { overallScore: 0, tasks: [] } } },
      { model: 'no-score', authenticity: { antiDegradation: { overallScore: null,
        tasks: [{ outcome: 'service_error', attempts: [{ error: bad }] }] } } },
    ],
    diagnosis: { executiveSummary: bad, issues: [{ title: bad, recommendation: bad }] },
    auxiliaryProbes: [{ name: bad, status: 'fail', diagnostic: bad }],
  };
  const html = '<main><noscript>old</noscript></main><script>const ok = true;</script>';
  const result = formatArchiveReport(report, html, formatCapabilityComparison(report, 'zh'));
  const content = staticContent(result);
  assert(content.includes('Base URL <code>https://gateway.invalid/v1</code>'));
  assert(content.includes('能力评测对比表'));
  assert(content.includes('gemini-4-neon'));
  assert.equal(result.replace(content, 'old'), html);
  assert.equal(result.match(/<\/noscript>/g).length, 1);
  assert(!content.includes('<img'));
  assert.match(content, /&lt;\/noscript&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(content, /\$&amp; \$1/);
  assert.match(content, /能力评测 · 0 \/ 100/);
  assert.match(content, /缺少评分/);
  assert.match(content, /service_error/);
  assert.throws(() => formatArchiveReport(report, '<main></main>'), /noscript/);
});

test('the embedded protocol self-test records truncation, recovery and a verified SSE response', async t => {
  const dir = await workspace(t);
  const { stdout } = await execute(process.execPath, catalogCommand('protocols'), {
    cwd: join(import.meta.dirname, '..', 'scripts'),
    env: { PATH: process.env.PATH, SELF_TEST: 'true', MODEL_CHECK_OUTPUT_DIR: dir },
  });
  const { models } = JSON.parse(await readFile(join(dir, 'reports/protocols.json'), 'utf8'));
  const check = models[0].protocolChecks[0];
  assert.equal(check.initialAttempt.textStatus, 'truncated');
  assert.equal(check.initialAttempt.maxTokens, 256);
  assert.equal(check.maxTokens, 1024);
  assert.equal(check.status, 'supported');
  assert.equal(check.stream.status, 'supported');
  assert.match(stdout, /\[SSE\] 3\/3/);
  assert.match(stdout, /Chat 200\/ok\/OK（256→1024 复测）/);
});

test('normal Jenkins parameters support read-only listing, subset probes, multiple IDs and redaction', async t => {
  const posts = [];
  const limits = [];
  const gateway = createServer(async (req, res) => {
    const send = (code, data) => {
      res.writeHead(code, { 'content-type': 'application/json', 'x-debug': secret });
      res.end(JSON.stringify(data));
    };
    const valid = req.headers.authorization === 'Bearer ' + secret ||
      req.headers['x-api-key'] === secret || req.headers['x-goog-api-key'] === secret;
    if (!valid) return send(401, { error: { message: 'invalid key' } });
    if (req.method === 'GET') return send(200, { data: ['alpha', 'beta', 'gamma'] });
    let body = '';
    for await (const chunk of req) body += chunk;
    const data = JSON.parse(body);
    posts.push(data.model || req.url.split('/models/')[1].split(':')[0]);
    limits.push(data.max_output_tokens ?? data.max_tokens ?? data.generationConfig?.maxOutputTokens);
    if (req.url.endsWith('/chat/completions')) return send(200, { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    if (req.url.endsWith('/responses')) return send(429, { error: { message: 'limited ' + secret } });
    send(405, {});
  });
  gateway.listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  t.after(() => gateway.close());
  const params = { BASE_URL: 'http://127.0.0.1:' + gateway.address().port + '/v1' };
  const list = await build(t, 'models', params);
  assert.equal(list['models.txt'], 'alpha\nbeta\ngamma\n');
  assert.equal(posts.length, 0);
  const checks = await build(t, 'protocols', { ...params, MODELS: 'gamma, beta\ngamma', MODEL_CONCURRENCY: '1' });
  assert.deepEqual(posts, [...Array(5).fill('gamma'), ...Array(5).fill('beta')]);
  assert.deepEqual(limits, Array(10).fill(256));
  assert.equal(checks['protocols.json'].catalogCount, 3);
  assert.equal(checks['protocols.json'].totalCount, 2);
  assert.deepEqual(checks['protocols.json'].models[0].protocolChecks.map(c => c.status),
    ['supported', 'unknown', 'unsupported', 'unsupported']);
  assert.equal(checks['protocols.json'].models[0].protocolChecks[0].stream.status, 'unknown');
  assert.match(checks['protocols.txt'], /openai\(200\/ok\/\?200\)/);
  assert.match(checks['protocols.txt'], /responses\(429\)/);
  await assert.rejects(build(t, 'protocols', { ...params, MODELS: 'missing' }), { code: 1, stdout: /找不到指定模型/ });
  await assert.rejects(build(t, 'models', { ...params, API_KEY: '' }), { code: 1, stdout: /API_KEY/ });
  // Even failed catalog requests should identify the target without exposing a short key.
  for (const [key, masked] of [['abcDEF12', '********'], ['abcDXEF12', 'abcD*EF12']]) {
    await assert.rejects(build(t, 'models', { ...params, API_KEY: key }), err => {
      assert.equal(err.code, 1);
      assert(err.stdout.startsWith('BASE_URL=' + params.BASE_URL + '\nAPI_KEY=' + masked + '\n'));
      assert(!err.stdout.includes(key) && !err.stderr.includes(key));
      return true;
    });
  }
  await assert.rejects(build(t, 'models', { BASE_URL: 'https://user:private@example.invalid/v1' }),
    err => err.code === 1 && !/private|BASE_URL=|API_KEY=/.test(err.stdout));
  await assert.rejects(build(t, 'protocols', { ...params, MODELS: 'all,beta' }), { code: 1, stdout: /all/ });
  const dir = await workspace(t);
  await build(t, 'prepare', params, dir);
  assert.equal(await readFile(join(dir, 'model-options.txt'), 'utf8'), 'alpha\nbeta\ngamma');
  assert(!(await readFile(join(dir, 'model-catalog.json'), 'utf8')).includes(secret));
  for (const input of ['', '3', '-1', 'all', '0\nfoo']) {
    await writeFile(join(dir, 'model-selection.txt'), input);
    await assert.rejects(build(t, 'deep', { ...params, MODELS: 'all' }, dir), { code: 1, stdout: /无效的模型选择/ });
  }
  assert.equal(posts.length, 10);
});

test('GPT-only job filters the catalog, then issues exactly the selected high Responses grids', async t => {
  const dir = await workspace(t);
  const posts = [];
  const id = 'tenant/GPT-6.2-astra';
  let data = ['claude-sonnet', 'opaque', 'notgpt', 'gemini-test', 'gpt-5-mini', id];
  let missingUsage = false;
  const gateway = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data }));
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    posts.push({ path: req.url, input });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    // 让可见输出跨过缓冲检测窗口，验证专项直接从同一轮 SSE 计算 TPOT。
    const grid = grids.map((_, i) => gridQuestion(i)).find(q => q.prompt === input.input[0].content);
    const parts = ['Calculate the number of paths before ', 'and after the specified checkpoint. ',
      'Multiplication gives the result.', '\nFINAL_ANSWER: ' + grid?.answer];
    for (const delta of parts) {
      await new Promise(resolve => setTimeout(resolve, 65));
      res.write('data: ' + JSON.stringify({ type: 'response.output_text.delta', delta }) + '\n\n');
    }
    const response = { status: 'completed', model: input.model, output_text: parts.join(''),
      usage: missingUsage ? undefined : { input_tokens: 100, output_tokens: 91, output_tokens_details: { reasoning_tokens: 51 } } };
    res.end('data: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n');
  });
  gateway.listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  t.after(() => gateway.close());
  const env = { BASE_URL: 'http://127.0.0.1:' + gateway.address().port + '/v1', CODEX_QUALITY_ROUNDS: '2',
    API_FORMAT: 'anthropic', RUN_CAPABILITY: 'true', SELF_DIAGNOSIS: 'true', RUN_CODEX_QUALITY: 'false' };
  await build(t, 'prepare-gpt', env, dir);
  const choices = (await readFile(join(dir, 'model-options.txt'), 'utf8')).split('\n');
  assert.deepEqual(choices, ['gpt-5-mini', id]);
  assert.equal(posts.length, 0);
  await writeFile(join(dir, 'model-selection.txt'), '1\n1');
  await assert.rejects(build(t, 'gpt-quality', { ...env, CODEX_QUALITY_ROUNDS: '11' }, dir), { code: 1 });
  assert.equal(posts.length, 0);
  const files = await build(t, 'gpt-quality', env, dir);
  assert.equal(posts.length, 2);
  for (const { path, input } of posts) {
    assert.equal(path, '/v1/responses');
    assert.equal(input.model, id);
    assert.equal(input.stream, true);
    assert.equal(input.store, false);
    assert.deepEqual(input.reasoning, { effort: 'high', summary: 'auto' });
    assert.deepEqual(input.include, ['reasoning.encrypted_content']);
    assert(grids.some((_, i) => gridQuestion(i).prompt === input.input[0].content));
  }
  const report = files['audit.json'];
  assert.equal(report.models.length, 1);
  assert.equal(report.codexQualityOnly, true);
  assert.deepEqual(report.discovery.families, { gpt: 2 });
  const [m] = report.models;
  assert.equal(m.overallScore, null);
  assert.equal(m.codexQuality.verdict, 'normal');
  assert.equal(m.codexQuality.questionMode, 'random');
  assert.deepEqual(m.codexQuality.ruleCounts, { normal: 2, suspect: 0, degraded: 0, unknown: 0 });
  assert.equal(m.codexQuality.samples.length, 2);
  assert(m.codexQuality.samples.every(s => s.reasoningTokens === 51 && s.tpotMs > 0 &&
    s.tpotBasis === 'reported_with_reasoning_split'));
  assert.equal(m.protocolSummary.totalProbes, 0);
  for (const key of ['authenticity', 'performance', 'stability', 'boundary']) assert.equal(m[key], undefined);
  assert.equal(report.totalUsage.byModule.codex_quality.requests, 2);
  assert.equal(report.totalUsage.totalTokens, 382);
  const rendered = staticContent(files['audit.html']);
  assert.match(rendered, /41–59/);
  assert.match(rendered, /GPT 降智检测/);
  assert.match(rendered, /思考 token P50/);
  assert.match(rendered, /综合结论/);
  assert.match(rendered, /逐轮规则/);
  assert.match(rendered, /基线与样本/);
  assert.match(rendered, /Azure 参考 · 题 #1/);
  assert.match(rendered, /OpenAI 直连 · 题号/);
  assert.doesNotMatch(rendered, /高危真实性异常、严重协议故障/);
  if (browser) assert.match(rendered, /仅检测 GPT 推理降智。命中 0 个型号，待复测 0 个，数据不足 0 个/);
  assert.match(rendered, /78 \/ 96 \(40\)/);
  assert.equal(m.codexQuality.openaiReference.sampleCount, 40);
  assert.doesNotMatch(rendered, /data-tab-panel="(perf|proto|stab|boundary)"|id="gateway-global"/);
  if (browser) assert.equal(rendered.match(/type="radio"/g).length, 2);
  assert.match(files['audit.md'], /TPOT/);
  missingUsage = true;
  await assert.rejects(build(t, 'gpt-quality', { ...env, CODEX_QUALITY_ROUNDS: '1' }, dir),
    { code: 3, stdout: /没有可用的推理用量/ });
  assert.equal(posts.length, 3);
  data = ['opaque'];
  await assert.rejects(build(t, 'prepare-gpt', env, dir), { code: 1, stdout: /没有名称匹配/ });
  await build(t, 'prepare', env, dir);
  await writeFile(join(dir, 'model-selection.txt'), '0');
  await assert.rejects(build(t, 'gpt-quality', env, dir), { code: 1, stdout: /所选模型不在/ });
  assert.equal(posts.length, 3);
});

test('GPT-only self-test ignores supplied credentials and covers both calibrated verdicts', async t => {
  const dir = await workspace(t);
  const env = { SELF_TEST: 'true', BASE_URL: 'https://fixture.invalid', API_KEY: '' };
  await build(t, 'prepare-gpt', env, dir);
  await writeFile(join(dir, 'model-selection.txt'), '0\n1');
  const files = await build(t, 'gpt-quality', env, dir);
  const report = files['audit.json'];
  assert.equal(report.modelConcurrency, 1);
  assert.deepEqual(report.models.map(m => m.codexQuality.verdict), ['normal', 'degraded']);
  const [short, high] = report.models.map(m => m.codexQuality);
  assert.deepEqual(short.observationRounds, [1, 2, 3]);
  assert.equal(short.ruleCounts.suspect, 3);
  assert(short.samples.every(s => s.ruleVerdict === 'suspect' && s.score === 65));
  assert.deepEqual(high.observationRounds, []);
  assert.equal(high.ruleCounts.degraded, 3);
  assert.match(staticContent(files['audit.html']), /正常（观察 3 轮）/);
  if (browser) assert.match(staticContent(files['audit.html']), /命中 1 个型号.*仅观察 3 轮/);
  assert.match(files['audit.md'], /仅观察/);
  assert.equal(report.totalUsage.byModule.codex_quality.requests, 6);
});

test('protocol console keeps concurrent rows ordered, masks IDs and distinguishes HTTP 200 from support', async t => {
  const dir = await workspace(t);
  const second = 'beta-中文\t' + secret + '\nexample';
  const gate = Promise.withResolvers();
  const gateway = createServer(async (req, res) => {
    const send = (status, data = {}) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.method === 'GET') return send(200, { data: ['alpha', second] });
    let body = '';
    for await (const chunk of req) body += chunk;
    const model = JSON.parse(body).model;
    if (req.url.endsWith('/chat/completions')) {
      if (model === 'alpha') {
        await gate.promise;
        return send(200); // Empty envelope, not a valid Chat response.
      }
      return send(200, { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    }
    if (req.url.includes(':generateContent')) gate.resolve();
    send(model === second ? 405 : 503);
  });
  gateway.listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  t.after(() => gateway.close());
  const run = MODELS => execute(process.execPath, ['jenkins/run.mjs', 'protocols'], {
    cwd: join(import.meta.dirname, '..'),
    env: { PATH: process.env.PATH, API_KEY: secret, MODEL_CHECK_OUTPUT_DIR: dir,
      BASE_URL: 'http://127.0.0.1:' + gateway.address().port + '/v1', MODEL_CONCURRENCY: '2', MODELS },
  });
  const { stdout } = await run('');
  assert(!stdout.includes(secret));
  assert.doesNotMatch(stdout, /[\t\r\x1b]/);
  assert.match(stdout, /1\/2 +\?200 +\?503 +\?503 +\?503 +alpha\n +2\/2 +OK +NO +NO +\?503 +beta-中文 \[REDACTED\] example/);
  assert.match(stdout, /1\/2 个模型至少支持一种协议.*支持 1 项.*不支持 2 项.*未确认 5 项/);
  assert.match(stdout, /HTTP 503 × 4.*HTTP 200 × 1/);
  assert.match(stdout, /\[待排查\].*alpha\n/);
  await assert.rejects(run('alpha'), { code: 3, stdout: /0\/1 个模型至少支持一种协议/ });
});

for (const [preset, indexes] of [['instant', [0, 2]], ['quick', [0, 2, 2]], ['standard', [1]], ['deep', [0, 1, 2]]]) {
  test(preset + ' reads only the selected models from its build snapshot', async t => {
    const dir = await workspace(t);
    const env = { SELF_TEST: 'true', BASE_URL: 'https://unused.invalid/v1', API_KEY: '', MODELS: 'all' };
    const initial = await build(t, 'prepare', env, dir);
    assert.deepEqual(initial, {});
    await writeFile(join(dir, 'model-selection.txt'), indexes.join('\n'));
    const files = await build(t, preset, env, dir);
    const report = files['audit.json'];
    assert.match(report.baseUrl, /^http:\/\/127\.0\.0\.1:/);
    assert.equal(report.preset, preset);
    assert.equal(report.status, 'completed');
    const all = ['self-test-a', 'self-test-b', 'self-test-c'];
    const selected = [...new Set(indexes)].map(i => all[i]);
    assert.equal(report.modelConcurrency, Math.min(selected.length, 2));
    assert.deepEqual(report.discovery.models.map(m => m.id), all);
    assert.deepEqual(report.models.map(m => m.model), selected);
    assert.equal(report.totalUsage.totalTokens, selected.length * (preset === 'instant' ? 3 * 723 : 4));
    assert.equal(files['digest.json'].preset, preset);
    const content = staticContent(files['audit.html']);
    assert.match(files['audit.html'], /id="mc-report-data"/);
    assert(content.includes('Base URL') && content.includes(report.baseUrl));
    if (browser) {
      assert(files['audit.css'].endsWith(snapshotCss));
      assert(files['audit.css'].includes('.kpi-grid {'));
      assert(files['audit.css'].includes('#app-root .mc-s0{'));
      assert(content.includes('id="top-summary"') && content.includes('class="kpi-grid"'));
      assert(content.includes('id="model-summary-section"'));
      assert(!content.includes('id="summary-search"'));
      assert.equal(content.match(/data-model-card="/g).length, selected.length);
      assert.equal(content.match(/type="radio"/g).length, selected.length * (preset === 'instant' ? 2 : 6));
      if (preset === 'instant') {
        assert(content.includes('Dubias') && content.includes('ModelTrace'));
        assert(!content.includes('data-tab-panel="perf"'));
      } else assert(content.includes('data-tab-panel="perf"'));
      for (const name of selected) {
        assert(content.includes(`<a href="#model-${name}">${name}</a>`));
        assert(content.includes(`id="model-${name}"`));
      }
    } else {
      assert.equal(files['audit.css'], archiveCss);
      assert.equal(content.match(/<article id="model-/g).length, selected.length);
    }
    assert(files['audit.md'].includes(selected.at(-1)));
  });
}

test('a failed browser does not silently publish the compact layout as a successful build', async t => {
  const dir = await workspace(t);
  const env = { SELF_TEST: 'true', MODEL_CHECK_CHROME_PATH: process.execPath };
  await build(t, 'prepare', env, dir);
  await writeFile(join(dir, 'model-selection.txt'), '0');
  await assert.rejects(build(t, 'quick', env, dir), { code: 4, stdout: /HTML 预渲染失败/ });
  const html = await readFile(join(dir, 'reports/audit.html'), 'utf8');
  assert(staticContent(html).includes('模型对比'));
  assert(html.includes('id="mc-report-data"'));
});

test('static and downloadable reports share a comparison, keep untrusted text inert and preserve the original data',
  { skip: !browser }, async t => {
    const dir = await workspace(t);
    const env = { SELF_TEST: 'true' };
    await build(t, 'prepare', env, dir);
    await writeFile(join(dir, 'model-selection.txt'), '0');
    const report = (await build(t, 'quick', env, dir))['audit.json'];
    const bad = '</noscript><img src=x onerror="bad()"> $& $1';
    report.models[0].model = bad;
    const quality = { ...calibrationFor('gpt-6.2-astra'), protocol: 'responses', effort: 'high',
      plannedRounds: 1, verdict: 'normal', samples: [{ round: 1, question: 'P2_grid_dp-1', expectedAnswer: '105',
        actualAnswer: '105', passed: true, reportedModel: bad, ruleVerdict: 'normal', outcome: 'completed', evidence: [] }] };
    report.models[0].codexQuality = quality;
    report.models[0].authenticity = { confidenceScore: 70, reasons: [], warnings: [], fingerprintSamples: [],
      overallVerdict: 'likely_authentic', summary: bad, antiDegradation: { overallScore: 0,
        plannedRounds: 1, sessions: [], tasks: [], taskAggregates: [], degradationFlags: [],
        execution: { harness: 'mini-swe-agent', effort: 'medium' } } };
    const original = formatHtmlReport(report, { locale: 'zh' });
    const overview = formatCapabilityOverview(report, 'zh');
    const fallback = staticContent(formatArchiveReport(report, original, formatCapabilityComparison(report, 'zh'),
      [codexQualityView(quality)], overview));
    assert(overview.includes('做题得分') && fallback.includes(overview));
    assert(fallback.includes('Codex 推理降智检测') && fallback.includes('41–59') && !fallback.includes('<img'));
    const { html, css } = await renderSnapshot(original, browser);
    const body = staticContent(html);
    assert(body.includes(overview) && body.indexOf(overview) < body.indexOf('id="model-summary-section"'));
    assert(body.includes('Codex 推理降智检测') && body.includes('41–59') && body.includes('312–466'));
    assert(body.includes('能力评测对比表') && body.includes('class="measured"'));
    assert(body.includes('mini-swe-agent') && body.includes('0/100'));
    assert(body.includes('&lt;/noscript&gt;&lt;img') && body.includes('$&amp; $1'));
    assert(!body.includes('<img') && !css.includes('bad()'));
    assert.equal(html.match(/<\/noscript>/g).length, 1);
    assert(html.slice(html.indexOf('<script id="mc-report-data"')) ===
      original.slice(original.indexOf('<script id="mc-report-data"')));
  });
