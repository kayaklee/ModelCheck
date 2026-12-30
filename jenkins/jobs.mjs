// Catalog tasks are Freestyle. Audits use a sandboxed Pipeline to pause outside node().
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { archiveCss, formatArchiveReport } from './report.mjs';
import { captureReport, renderSnapshot, snapshotCss } from './snapshot.mjs';

import { engineRevision } from './engine.mjs';

const revision = engineRevision();
// The pinned agent release has the audit engine. Ship the archive renderer with
// the sandboxed Pipeline so updating report presentation needs no agent install.
const runner = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8').replace(
  /^import .* from '\.\/report\.mjs';$/m,
  () => `const archiveCss = ${JSON.stringify(archiveCss)};\n${formatArchiveReport.toString()}`,
).replace(
  /^import .* from '\.\/snapshot\.mjs';$/m,
  () => `const snapshotCss = ${JSON.stringify(snapshotCss)};\n${captureReport.toString()}\n${renderSnapshot.toString()}`,
);
// Ship the catalog probe with its job, leaving the shared audit engine pinned.
// Resolve the probe's imports from the agent's app/scripts directory.
const probeSource = readFileSync(new URL('../src/core/protocol/availability.ts', import.meta.url), 'utf8');
const probe = ts.transpileModule(probeSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
}).outputText
  .replaceAll("from '../", "from '../dist/core/")
  .replaceAll("from './", "from '../dist/core/protocol/");
const protocolRunner = runner.replace(/^import .* from '.*\/protocol\/availability\.js';$/m, () => probe);
const pipeline = readFileSync(new URL('./audit.groovy', import.meta.url), 'utf8');
const marker = 'Managed by ModelCheck · jenkins/jobs.mjs';
const actions = {
  models: ['01 模型列表', '只读取模型目录，归档 models.txt 和 models.json，不发起生成请求。'],
  protocols: ['02 协议探测', '实测 Chat、Responses、Messages 和 Gemini 的普通文本及 SSE。截断时会提高上限复测一次。请求可能计费，结果归档为 protocols.txt 和 protocols.json。'],
  instant: ['03 极速评测', '只测一轮数字指纹和最多三道区分题，每题作答一次。缺少逐题基线时仅报告指纹。'],
  quick: ['04 快速检测', '快速检查，默认 3 轮，适合初筛。'],
  standard: ['05 标准检测', '标准评测，默认 4 轮，适合日常对比。'],
  deep: ['06 深度检测', '深度评测，默认 5 轮，含长上下文探测，耗时和费用较高。'],
  'gpt-quality': ['07 GPT 降智检测', '仅对名称匹配的 GPT / Codex 模型发送 high 档 Responses 网格题。默认每个模型 3 次，展示思考 token、TPOT 和历史基线。'],
};
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function parameter(type, name, desc, initial = '') {
  const data = type === 'Choice'
    ? '<choices class="java.util.Arrays$ArrayList"><a class="string-array">' +
      initial.map(v => '<string>' + esc(v) + '</string>').join('') + '</a></choices>'
    : '<defaultValue>' + esc(initial) + '</defaultValue>';
  return `<hudson.model.${type}ParameterDefinition><name>${name}</name><description>${esc(desc)}</description>${data}</hudson.model.${type}ParameterDefinition>`;
}

function parameters(action, url) {
  const params = [
    parameter('String', 'BASE_URL', '目标网关地址，可带 /v1。填写可信地址，不要在 URL 中包含密钥。', url),
    parameter('Password', 'API_KEY', '本次构建的 API Key。每次重新填写，请勿放入其他参数。'),
  ];
  if (action !== 'models') {
    const probe = action === 'protocols';
    const qualityOnly = action === 'gpt-quality';
    const defaultLimit = probe ? 3 : qualityOnly ? 1 : 2;
    if (probe) params.push(parameter('Text', 'MODELS', '可选，留空探测目录中所有模型。多个 ID 用逗号或换行分隔。'));
    params.push(
      parameter('Choice', 'MODEL_CONCURRENCY', '同时运行的模型数。设为 1 可隔离模型间的性能影响。',
        [defaultLimit, ...[1,2,3,4,5,6,7,8].filter(n => n !== defaultLimit)]),
    );
    if (qualityOnly) params.push(
      parameter('Choice', 'CODEX_QUALITY_ROUNDS', '每个模型的串行检测轮数。每轮从 4 道网格题中随机抽 1 道，可重复。每轮一次请求，可能计费。', [3,1,2,4,5,6,7,8,9,10]),
      parameter('Boolean', 'PDF', '同时输出中文 PDF。', true),
    );
    else if (!probe) params.push(
      parameter('Choice', 'API_FORMAT', '性能、指纹等测试的主协议。通常选 auto。', ['auto', 'openai', 'responses', 'anthropic', 'gemini']),
      parameter('Boolean', 'RUN_CAPABILITY', '执行能力题，缺少匹配客户端时使用 mini-swe-agent 和 Chat。', true),
      action === 'instant' ? '' : parameter('Boolean', 'RUN_CODEX_QUALITY', '自动检测 GPT 降智。名称匹配或未知别名由指纹高置信度识别时，额外发送 3 个 high 档 Responses 请求，需选择 auto 或 responses。', true),
      action === 'instant' ? '' : parameter('Boolean', 'SELF_DIAGNOSIS', '让被测模型分析问题摘要，会额外调用一次或多次模型。', true),
      parameter('Boolean', 'PDF', '同时输出中文 PDF。', true),
    );
  }
  params.push(parameter('Boolean', 'SELF_TEST', '仅用本地模拟数据验证任务，忽略地址和密钥。正常使用请保持不勾选。', false));
  return params.join('\n');
}

function command(action) {
  return `#!/bin/sh
set +x
set -eu
umask 077
root=/home/jenkins/agent/model-check/${revision}
export MODEL_CHECK_OUTPUT_DIR="$PWD"
mkdir -p "$PWD/reports"
# A failed build must never archive products left by the previous run.
for file in models.json models.txt protocols.json protocols.txt discovery-error.json audit.json audit.html audit.css audit.pdf audit.md digest.json; do
  rm -f "$PWD/reports/$file"
done
test -f "$root/ready" || { echo "请先在执行节点运行 jenkins/prepare-agent.sh"; exit 1; }
export PATH="$root/runtime/bin:$root/clients/node_modules/.bin:$PATH"
export MODEL_CHECK_CHROME_PATH="$root/runtime/bin/chromium"
cd "$root/app/scripts"
exec timeout -k 30s 6h node --input-type=module - ${action} <<'MODEL_CHECK_RUNNER'
${action === 'protocols' ? protocolRunner : runner}
MODEL_CHECK_RUNNER
`;
}

function pipelineScript(action, agent) {
  const literal = value => "'''" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'''";
  const bindings = { AGENT: agent, PRESET: action, RUNNER: command('"$MC_ACTION"') };
  return pipeline.replace(/__MC_(AGENT|PRESET|RUNNER)__/g, (_, key) => literal(bindings[key]));
}

export function projects({ agent = 'model-check', baseUrl = '' } = {}) {
  if (baseUrl) {
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('Use an HTTP(S) default Base URL without user info, query parameters or fragments.');
    }
  }
  const jobs = {};
  for (const [action, [label, desc]] of Object.entries(actions)) {
    const audit = !['models', 'protocols'].includes(action);
    const info = desc + (audit ?
      ' 启动后自动拉取目录。打开本次构建的 Input，勾选待测模型并确认。等待上限 30 分钟，确认后才开始计费检测。' : '') +
      ' 在“参数化构建”中填写网关和密钥。构建后从“构建产物”下载结果。\n' + marker;
    const common = `
  <actions/>
  <description>${esc(info)}</description>
  <displayName>ModelCheck · ${esc(label)}</displayName>
  <keepDependencies>false</keepDependencies>
  <properties>
    ${audit ? '<org.jenkinsci.plugins.workflow.job.properties.DisableConcurrentBuildsJobProperty/>' : ''}
    <jenkins.model.BuildDiscarderProperty>
      <strategy class="hudson.tasks.LogRotator"><daysToKeep>14</daysToKeep><numToKeep>30</numToKeep><artifactDaysToKeep>14</artifactDaysToKeep><artifactNumToKeep>30</artifactNumToKeep></strategy>
    </jenkins.model.BuildDiscarderProperty>
    <hudson.model.ParametersDefinitionProperty><parameterDefinitions>
      ${parameters(action, baseUrl)}
    </parameterDefinitions></hudson.model.ParametersDefinitionProperty>
  </properties>`;
    jobs['model-check-' + action] = '<?xml version="1.0" encoding="UTF-8"?>\n' + (audit ?
      `<flow-definition plugin="workflow-job">${common}
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition" plugin="workflow-cps">
    <script>${esc(pipelineScript(action, agent))}</script>
    <sandbox>true</sandbox>
  </definition>
  <triggers/><disabled>false</disabled>
</flow-definition>\n` :
      `<project>${common}
  <scm class="hudson.scm.NullSCM"/>
  <assignedNode>${esc(agent)}</assignedNode>
  <canRoam>false</canRoam><disabled>false</disabled>
  <blockBuildWhenDownstreamBuilding>false</blockBuildWhenDownstreamBuilding>
  <blockBuildWhenUpstreamBuilding>false</blockBuildWhenUpstreamBuilding>
  <triggers/><concurrentBuild>false</concurrentBuild>
  <builders><hudson.tasks.Shell>
    <command>${esc(command(action))}</command>
    <unstableReturn>3</unstableReturn>
  </hudson.tasks.Shell></builders>
  <publishers><hudson.tasks.ArtifactArchiver>
    <artifacts>reports/*</artifacts>
    <allowEmptyArchive>true</allowEmptyArchive><onlyIfSuccessful>false</onlyIfSuccessful>
    <fingerprint>false</fingerprint><defaultExcludes>true</defaultExcludes>
    <caseSensitive>true</caseSensitive><followSymlinks>false</followSymlinks>
  </hudson.tasks.ArtifactArchiver></publishers>
  <buildWrappers/>
</project>\n`);
  }
  return jobs;
}

const viewFilter = `<includeRegex>^model-check-(${Object.keys(actions).join('|')})$</includeRegex>`;
const view = `<hudson.model.ListView>
  <name>ModelCheck</name>
  <description>ModelCheck 模型目录、协议与分级检测</description>
  ${viewFilter}
  <jobNames class="sorted-set"><comparator class="hudson.util.CaseInsensitiveComparator"/></jobNames>
  <jobFilters/><columns>
    <hudson.views.StatusColumn/><hudson.views.WeatherColumn/><hudson.views.JobColumn/>
    <hudson.views.LastSuccessColumn/><hudson.views.LastFailureColumn/><hudson.views.LastDurationColumn/>
    <hudson.views.BuildButtonColumn/>
  </columns>
</hudson.model.ListView>`;

export async function apply(jobs, url, user, token, update = false) {
  if (!url || !user || !token) throw new Error('Set JENKINS_URL, JENKINS_USER and JENKINS_API_TOKEN.');
  const base = new URL(url.replace(/\/+$/, '') + '/');
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('Use the Jenkins HTTPS root without credentials or query parameters.');
  }
  const auth = 'Basic ' + Buffer.from(user + ':' + token).toString('base64');
  async function request(path, xml) {
    const res = await fetch(new URL(path, base), {
      method: xml ? 'POST' : 'GET', body: xml, redirect: 'manual', signal: AbortSignal.timeout(30000),
      headers: { Authorization: auth, 'Content-Type': 'application/xml;charset=UTF-8' },
    });
    if (!res.ok) throw new Error(path + ' HTTP ' + res.status);
    if (!xml) return path.endsWith('config.xml') ? res.text() : res.json();
    await res.body?.cancel();
  }
  const current = await request('api/json?tree=jobs[name],views[name]');
  const existing = new Set(current.jobs.map(j => j.name));
  for (const name of Object.keys(jobs)) {
    if (!existing.has(name)) continue;
    const currentJob = current.jobs.find(job => job.name === name);
    const pipeline = jobs[name].includes('<flow-definition ');
    if (pipeline !== (currentJob._class === 'org.jenkinsci.plugins.workflow.job.WorkflowJob')) {
      throw new Error('Different Jenkins job type for ' + name + '. Rename and preserve the old job before migration.');
    }
    const job = await request('job/' + name + '/api/json?tree=description,disabled');
    if (!update || job.disabled || !job.description?.includes(marker)) {
      throw new Error('Refusing to overwrite ' + name + '. Use --update only for enabled jobs generated here.');
    }
  }
  for (const [name, xml] of Object.entries(jobs)) {
    await request(existing.has(name) ? 'job/' + name + '/config.xml' : 'createItem?name=' + name, xml);
    console.log(new URL('job/' + name + '/', base).href);
  }
  if (!current.views.some(v => v.name === 'ModelCheck')) {
    await request('createView?name=ModelCheck', view);
  } else if (update) {
    // Upgrade only the original generated filter. Keep custom views, columns and jobs untouched.
    const path = 'view/ModelCheck/config.xml';
    const previous = await request(path);
    const filter = [
      '<includeRegex>^model-check-(models|protocols|quick|standard|deep)$</includeRegex>',
      '<includeRegex>^model-check-(models|protocols|instant|quick|standard|deep)$</includeRegex>',
    ].find(old => previous.includes(old));
    if (filter && previous.includes('<description>ModelCheck 模型目录、协议与分级检测</description>')) {
      await request(path, previous.replace(filter, viewFilter));
    }
  }
  console.log(new URL('view/ModelCheck/', base).href);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const env = process.env;
  const jobs = projects({ agent: env.MODEL_CHECK_AGENT, baseUrl: env.MODEL_CHECK_DEFAULT_URL });
  if (process.argv.includes('--apply')) {
    await apply(jobs, env.JENKINS_URL, env.JENKINS_USER, env.JENKINS_API_TOKEN, process.argv.includes('--update'));
  } else {
    const out = resolve('output/jenkins-config');
    mkdirSync(out, { recursive: true });
    for (const [name, xml] of Object.entries({ ...jobs, 'view-ModelCheck': view })) {
      writeFileSync(resolve(out, name + '.xml'), xml);
    }
    console.log('Generated XML in ' + out);
  }
}
