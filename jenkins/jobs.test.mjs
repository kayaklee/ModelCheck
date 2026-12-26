import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { projects } from './jobs.mjs';

const secret = 'sk-fixture-only-$-example';
const execute = promisify(execFile);
async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'model-check-jenkins-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function build(t, action, params, dir) {
  dir ??= await workspace(t);
  const { stdout, stderr } = await execute(process.execPath, ['jenkins/run.mjs', action], {
    cwd: join(import.meta.dirname, '..'),
    env: { PATH: process.env.PATH, API_KEY: secret, MODEL_CHECK_OUTPUT_DIR: dir, PDF: 'false', ...params },
  });
  assert(!stdout.includes(secret) && !stderr.includes(secret));
  const files = {};
  for (const file of await readdir(join(dir, 'reports'))) {
    const text = await readFile(join(dir, 'reports', file), 'utf8');
    assert(!text.includes(secret));
    files[file] = file.endsWith('.json') ? JSON.parse(text) : text;
  }
  return files;
}

test('all Jenkins jobs prefill BASE_URL and support a custom or empty default', () => {
  for (const baseUrl of [undefined, 'https://api.invalid/v1', '']) {
    for (const xml of Object.values(projects({ baseUrl }))) {
      const param = xml.match(/<name>BASE_URL<\/name><description>[^<]+<\/description><defaultValue>([^<]*)<\/defaultValue>/);
      assert.equal(param?.[1], baseUrl ?? 'https://dawnfm.gravarc.cn/v1');
    }
  }
  assert.throws(() => projects({ baseUrl: 'https://api.invalid/v1?key=fixture' }));
});

test('the three sandboxed audits wait between agent stages, while the two catalog jobs stay Freestyle', () => {
  const jobs = projects();
  assert.deepEqual(Object.keys(jobs), ['models','protocols','quick','standard','deep'].map(k => 'model-check-' + k));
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
      assert.match(xml, /<flow-definition /);
      assert.match(xml, /<sandbox>true<\/sandbox>/);
      assert(xml.includes("def preset = '''" + action + "'''"));
      const waitStage = xml.split("stage('勾选待测模型')")[1].split("stage('检测已选模型')")[0];
      assert(!waitStage.includes('node('));
      assert(waitStage.includes("input(id: 'SelectModels'"));
      assert(waitStage.includes('booleanParam(name: key, defaultValue: false)'));
      assert(waitStage.includes('selected.isEmpty()'));
      assert(xml.includes("unstash 'catalog'"));
    }
    assert.equal(xml.includes('<name>MODEL_CONCURRENCY</name>'), name !== 'model-check-models');
  }
});

test('normal Jenkins parameters support read-only listing, subset probes, multiple IDs and redaction', async t => {
  const posts = [];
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
    posts.push(JSON.parse(body).model || req.url.split('/models/')[1].split(':')[0]);
    if (req.url.endsWith('/chat/completions')) return send(200, { choices: [{ message: { content: 'OK' } }] });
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
  assert.deepEqual(posts, [...Array(4).fill('gamma'), ...Array(4).fill('beta')]);
  assert.equal(checks['protocols.json'].catalogCount, 3);
  assert.equal(checks['protocols.json'].totalCount, 2);
  assert.deepEqual(checks['protocols.json'].models[0].protocolChecks.map(c => c.status),
    ['supported', 'unknown', 'unsupported', 'unsupported']);
  assert.match(checks['protocols.txt'], /responses\(429\)/);
  await assert.rejects(build(t, 'protocols', { ...params, MODELS: 'missing' }), { code: 1, stdout: /找不到指定模型/ });
  await assert.rejects(build(t, 'models', { ...params, API_KEY: '' }), { code: 1, stdout: /API_KEY/ });
  await assert.rejects(build(t, 'protocols', { ...params, MODELS: 'all,beta' }), { code: 1, stdout: /all/ });
  const dir = await workspace(t);
  await build(t, 'prepare', params, dir);
  assert.equal(await readFile(join(dir, 'model-options.txt'), 'utf8'), 'alpha\nbeta\ngamma');
  assert(!(await readFile(join(dir, 'model-catalog.json'), 'utf8')).includes(secret));
  for (const input of ['', '3', '-1', 'all', '0\nfoo']) {
    await writeFile(join(dir, 'model-selection.txt'), input);
    await assert.rejects(build(t, 'deep', { ...params, MODELS: 'all' }, dir), { code: 1, stdout: /无效的模型选择/ });
  }
  assert.equal(posts.length, 8);
});

for (const [preset, indexes] of [['quick', [0, 2, 2]], ['standard', [1]], ['deep', [0, 1, 2]]]) {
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
    assert.equal(report.totalUsage.totalTokens, selected.length * 4);
    assert.equal(files['digest.json'].preset, preset);
    assert(files['audit.html'].includes(selected[0]));
    assert(files['audit.md'].includes(selected.at(-1)));
  });
}
