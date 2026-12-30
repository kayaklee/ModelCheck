# Jenkins 里的 ModelCheck

打开 **ModelCheck** 视图，选择任务，点击 **参数化构建（Build with Parameters）**。`BASE_URL` 默认留空，请填写要检测的网关地址。确认网关地址后，在密码框中填写 `API_KEY`，正常使用时保持 `SELF_TEST` 未勾选。结果可在本次构建的“控制台输出”和“构建产物”中查看。

| Job | 选择模型 | 结果 |
| --- | --- | --- |
| `model-check-models` | 读取全部目录 | 生成 `models.txt` 和 `models.json` |
| `model-check-protocols` | `MODELS` 留空探测全部，或粘贴选中的 ID | `protocols.txt` 按模型列出支持、不支持和未确认的协议，`protocols.json` 包含 HTTP 状态、耗时和错误 |
| `model-check-instant` | 启动后勾选 | 极速评测，3 份指纹回答，最多 3 道区分题，每题一次 |
| `model-check-quick` | 启动后勾选 | 快速初筛，默认 3 轮指纹和能力测试 |
| `model-check-standard` | 启动后勾选 | 标准评测，默认 4 轮 |
| `model-check-deep` | 启动后勾选 | 深度评测，默认 5 轮，包含更长的上下文和更多压测请求 |
| `model-check-gpt-quality` | 仅列出名称匹配的 GPT / Codex 模型 | GPT 降智专项，只运行 high 档网格题 |

## 只测 GPT 降智

选择 **07 GPT 降智检测**，填写网关和密钥，在 **Input** 勾选模型。任务先只读拉取目录，按名称匹配 GPT / Codex，保留原始 ID。目录没有匹配项时停止。为避免额外计费，专项任务不发指纹请求来识别不透明别名。

- 每个选中模型串行答题，每轮从 4 道网格题中独立随机抽 1 道，允许重复，`CODEX_QUALITY_ROUNDS` 默认 3，可选 1–10。`MODEL_CONCURRENCY` 默认 1。每轮仅发送一次 high 档 Responses 请求，失败不重试。任务不运行协议探测、指纹、能力题、性能、稳定性、边界或自诊断。
- 控制台和报告保留 sub-club 原规则、逐轮证据和思考 token、TPOT。仅摘要长度或思考占比单项超限且答对、型号匹配、思考 token 与密文均有正值且未超限时，标注「仅观察」，汇总计作正常。原始疑似与分数不变。
- 单独对照 [Codex 历史范围](../data/codex_quality_baselines.json)、[OpenAI 官方直连 120 条样本](../data/codex_quality_openai_reference.json)和 [Azure OpenAI 参考样本](../data/codex_quality_azure_reference.json)。按型号和题号列出直连 P50、P95 和有效样本数。三组参考数据和 TPOT 均不参与判定。
- 构建状态反映数据采集和导出是否成功。任一模型整轮都没有可用推理用量时标记为 `UNSTABLE`。降智结论见报告，检测结果不计入综合评分。

快速、标准和深度评测默认开启 `RUN_CODEX_QUALITY`，可在构建时取消。选择 `auto` 或 `responses` 后，名称命中 GPT / Codex 或名称未知但已有指纹高置信度识别为 GPT 的模型额外执行 3 次网格题。极速档保持原有范围。

所有任务都会打印本次使用的 `BASE_URL`，评测报告也会标出该地址。模型列表和协议探测还会显示脱敏的 `API_KEY`。密钥只显示前后各 4 个字符，中间每个字符用 `*` 代替。长度不超过 8 个字符时全部隐藏。自检只显示本地模拟地址和脱敏的模拟密钥。

## 在一次构建中选择待测模型

1. 直接启动任一档评测或 GPT 降智专项。任务使用本次的地址和密钥读取模型目录，尚未发送生成请求。
2. 进入本次构建（例如 `#12`），点击 **Input**。也可从控制台输出打开以 `/input/` 结尾的链接。
3. 勾选一个或多个模型，点击 **确认选择**。默认全不选，空选会重新提示。目录超过 100 个模型时，勾选“继续选择下一页”再确认即可保留已选项并翻页。全选会检测整个目录，可能产生较高费用。
4. 任务按原目录顺序检测已选模型。报告中的 `discovery.models` 是本次拉取的目录，`models` 是实际检测的模型。无需另跑目录任务。

等待选择不占执行器，超时为 30 分钟。取消或超时会中止本次构建。任务无法读取目录时停止。手动触发时由发起人或 Jenkins 管理员确认。

单独的协议探测仍通过 `MODELS` 指定目标，可粘贴 `models.txt` 中的多行 ID，也支持英文逗号分隔。留空、单独填写 `all` 或 `*` 会使用整个目录。此任务会调用 OpenAI Chat、OpenAI Responses、Anthropic Messages 和 Gemini Native，可能计费。限流和超时归入未确认。

协议探测会先检查普通文本，每种通过的协议再单独发送一次 SSE 请求。两者的初始输出上限均为 256 个 token。若正文被截断，或推理耗尽预算且没有正文，当前请求会提高到 1024 个 token 复测一次。HTTP 429、503 和超时只标记为未确认，不加量复测。

`[HTTP/文本/SSE]` 逐项显示 HTTP 状态码、正文状态和 SSE 结果。`—` 表示未测。普通文本通过、流式未确认时，`supportedProtocols` 仍会保留该协议。归档的 `protocolChecks` 包含 `endpointStatus`、`textStatus` 和 `stream`，复测时还会保留 `initialAttempt`。

控制台按模型顺序显示进度和四种协议的结果。`OK` 表示支持，`NO` 表示明确不支持，`?` 表示未确认。例如 `?200` 表示响应未通过协议校验，`?503` 表示服务返回 HTTP 503，`?NET` 表示网络错误。并发探测时，排在前面的模型响应较慢，后面的结果可能会一起显示。

日志末尾汇总各协议支持的模型数和未确认原因，并列出最多 5 个未探测到可用协议的模型。遇到 `?200` 时，控制台还会显示结束原因、输出 token 用量与上限、推理 token 用量。完整列表见 `protocols.txt`。`protocols.json` 的每项检查记录上限 `maxTokens`，并按网关实际返回情况记录 `finishReason`、`incompleteReason`、`outputTokens` 和 `reasoningTokens`。未报告的字段会省略。

## 检测选项

- `MODEL_CONCURRENCY` 为同时执行的模型数（1–8）。协议探测默认 3，分级检测默认 2。单模型内部还有并发请求，建议独立测延迟时设为 1。
- `API_FORMAT` 默认自动选择主协议。覆盖主协议不会改变能力题调用的官方客户端。
- `RUN_CAPABILITY` 默认开启。GPT、Claude 和 Gemini 分别通过 Codex、Claude Code、AGY 使用本次填写的网关和密钥答题。模型别名保留原样。匹配不到工具或缺少相应客户端时，使用 mini-swe-agent 通过 Chat Completions 作答。已发出的原生请求失败后不换工具重试。极速档没有合格的逐题基线时跳过答题，仍显示指纹。
- 极速档不做自诊断。其他预设的 `SELF_DIAGNOSIS` 默认开启。它会把问题摘要发给被测模型分析。关闭后仍会导出本地诊断摘要。
- `PDF` 默认开启。四档评测和 GPT 专项均生成 `audit.json`、`audit.html`、`audit.css`、`audit.md`、`digest.json`，开启后另存 `audit.pdf`。
- `SELF_TEST` 默认关闭。勾选后仅连接节点内的模拟网关，忽略用户输入的网关和密钥。分级自检从三个模拟模型中勾选，极速档执行指纹采样，其余档位执行性能采样，均导出报告，分数仅用于验证流程。GPT 专项自检提供两个模拟模型，分别返回正常和降智规则命中的样本。

任务按需构建，同一任务不会同时执行两次，检测命令限时 6 小时。保留策略为 14 天、最多 30 次构建。全部协议都未确认或启用能力题但缺少评分时，任务标记为 `UNSTABLE`。参数错误、目录读取失败、评测异常或开启 PDF 后导出失败时，任务标记为 `FAILURE`，已经生成的报告仍会归档。构建成功表示任务正常完成，具体兼容性看报告。

## 直接在 Jenkins 阅读报告

能力评测对比表高亮本次得分，列出同套题参考模型和分差。极速档改为逐题展示本次结果、匹配基线和低档模型的历史正确次数。

进入构建的 **Status → Build Artifacts**，点击 **audit.html** 文件名。顶部导航可直达模型汇总表、能力对比和模型详情。点击模型名跳转到对应详情，切换标签或勾选“全部展开”查看各项结果。点击题组名或探测项可展开原始证据。选择文件右侧的 **view** 会显示源码。

直开和下载使用同一份 `artifact/reports/audit.html`。构建时用节点上的 Chromium 离线渲染下载版模板，把总览、诊断、表格、图表和详情写入 `noscript` 区域，样式归档到同目录的 `audit.css`。直开页使用原生 HTML 控件，适用于 [Jenkins 默认的构建产物安全策略](https://www.jenkins.io/doc/book/security/configuring-content-security-policy/)。下载 HTML 单文件后，用启用 JavaScript 的浏览器打开，还能排序、筛选、切换语言和主题。

即使关闭 PDF，HTML 预渲染也会运行，不会重新调用模型。若预渲染失败，Jenkins 任务标记为 `UNSTABLE`，保留简版直开页和完整下载版。控制台会提示检查 Chromium。若开启 PDF 且导出也失败，任务仍按 PDF 失败处理。

## 管理员维护

模型列表与协议探测使用自由风格任务。四档评测和 GPT 专项使用 [audit.groovy](./audit.groovy) 定义的沙箱 Pipeline，在两个 `node` 阶段之间调用 [Input Step](https://www.jenkins.io/doc/pipeline/steps/pipeline-input-step/)。在 Jenkins 插件管理中准备 `workflow-job`、`workflow-cps`、`workflow-durable-task-step`、`workflow-basic-steps`、`pipeline-stage-step`、`pipeline-input-step` 及其依赖。

只授权可信人员构建、配置任务和访问报告。运行节点应能访问被测网关，建议使用 HTTPS 和单独的低额度测试密钥。[密码参数](https://javadoc.jenkins.io/hudson/model/PasswordParameterDefinition.html)没有默认值。密钥通过构建环境提供，脚本关闭命令跟踪，避免在命令参数和产物中写入原始密钥。Jenkins 的密码参数仍属于构建记录，应按凭据管理。报告可能包含模型输出和网关元数据。

### 准备节点

在 Debian 13 x86-64 执行节点内，从与任务生成端相同的源码目录，以普通 Jenkins 用户运行 `sh jenkins/prepare-agent.sh`。节点需要 Python 3.10+、python3-venv、curl、tar、gzip、apt、dpkg-deb、Coreutils 和可写的持久工作卷 `/home/jenkins/agent`。脚本在工作卷内按引擎源码与题库的内容摘要安装 Node、ModelCheck、三款官方客户端、mini-swe-agent、Chromium 和中文字体。浏览器依赖只下载和解包，不修改系统软件。脚本会先运行四种客户端的回环测试，成功后才启用新版本。

### 生成和同步任务

在管理机使用 Node.js 22+，先运行 `npm ci` 安装项目依赖（含 TypeScript）。对接 [Jenkins Remote Access API](https://www.jenkins.io/doc/book/using/remote-access-api/) 的账号需有读取任务、创建任务和视图的权限。将 `JENKINS_USER` 和 `JENKINS_API_TOKEN` 通过本机受保护的凭据配置注入环境。它们用于管理 Jenkins，与执行任务时输入的模型网关密钥相互独立。

```sh
export JENKINS_URL='https://jenkins.example.com/jenkins/'
export MODEL_CHECK_AGENT='your-agent-label'

# 仅生成 XML 到 output/jenkins-config
node jenkins/jobs.mjs

# 初次创建七个任务和 ModelCheck 视图
node jenkins/jobs.mjs --apply

# 更新前先确认这些任务没有需要保留的手工修改
node jenkins/jobs.mjs --apply --update
```

生成任务时，`MODEL_CHECK_AGENT` 默认使用 `model-check` 标签，请指定已经准备好的节点标签。设置 `MODEL_CHECK_DEFAULT_URL` 可预填网关地址。地址中不能包含密钥。首次创建遇到重名任务会停止。`--update` 只更新本工具标记且启用的任务，并补建缺失的任务。仅当同名视图的描述和匹配规则都与旧版生成的值一致时，更新规则以包含极速和 GPT 降智任务。

从旧版自由风格任务迁移时，先确认三个检测任务没有排队或正在执行的构建。停用旧任务并改名，追加 `-freestyle-archive` 以保留历史。再运行 `node jenkins/jobs.mjs --apply --update`，用原名创建 Pipeline。同步脚本会拒绝覆盖不同类型的同名任务。

任务定义内嵌 [run.mjs](./run.mjs)、[预渲染脚本](./snapshot.mjs)、[直开页样式](./snapshot.css) 和[简版备用模板](./report.mjs)。协议探测任务还会在生成 XML 时编译并内嵌 [availability.ts](../src/core/protocol/availability.ts)。只改探测参数或归档展示时，重新生成并同步对应任务即可，已归档的历史文件不会自动更新。[engine.mjs](./engine.mjs) 对两端的引擎、题库和适配器计算同一份摘要。升级时先用同版本源码在节点运行 [prepare-agent.sh](./prepare-agent.sh)，再生成并同步任务。工作卷中保留的旧版本可以通过重新应用旧配置切回。

### 本地验证

```sh
npm run build
node --test jenkins/jobs.test.mjs
```

测试使用本地模拟网关，覆盖七份配置、目录只读、按选定模型实测协议、脱敏、参数错误、四档报告导出和 GPT 专项的请求数量与内容。默认不启动本机浏览器。若要额外验证预渲染，请将 `MODEL_CHECK_CHROME_PATH` 设为专用 Chromium 无头程序的绝对路径。线上任务已指定节点的无头程序，可分别勾选 `SELF_TEST` 核对 Jenkins 参数、执行节点以及归档和 PDF 输出。
