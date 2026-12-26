# Jenkins 里的 ModelCheck

打开 **ModelCheck** 视图，选择任务，点击 **参数化构建（Build with Parameters）**。`BASE_URL` 默认填入 `https://dawnfm.gravarc.cn/v1`，可按需修改。确认网关地址后，在密码框中填写 `API_KEY`，正常使用时保持 `SELF_TEST` 未勾选。结果可在本次构建的“控制台输出”和“构建产物”中查看。

| Job | 选择模型 | 结果 |
| --- | --- | --- |
| `model-check-models` | 读取全部目录 | 生成 `models.txt` 和 `models.json` |
| `model-check-protocols` | `MODELS` 留空探测全部，或粘贴选中的 ID | `protocols.txt` 按模型列出支持、不支持和未确认的协议，`protocols.json` 包含 HTTP 状态、耗时和错误 |
| `model-check-quick` | 启动后勾选 | 快速初筛，默认 3 轮指纹和能力测试 |
| `model-check-standard` | 启动后勾选 | 标准评测，默认 4 轮 |
| `model-check-deep` | 启动后勾选 | 深度评测，默认 5 轮，包含更长的上下文和更多压测请求 |

## 在一次构建中选择待测模型

1. 直接启动快速、标准或深度检测。任务使用本次的地址和密钥读取模型目录，尚未发送生成请求。
2. 进入本次构建（例如 `#12`），点击 **Input**。也可从控制台输出打开以 `/input/` 结尾的链接。
3. 勾选一个或多个模型，点击 **确认选择**。默认全不选，空选会重新提示。目录超过 100 个模型时，勾选“继续选择下一页”再确认即可保留已选项并翻页。全选会检测整个目录，可能产生较高费用。
4. 任务按原目录顺序检测已选模型。报告中的 `discovery.models` 是本次拉取的目录，`models` 是实际检测的模型。无需另跑目录任务。

等待选择不占执行器，超时为 30 分钟。取消或超时会中止本次构建。任务无法读取目录时停止。手动触发时由发起人或 Jenkins 管理员确认。

单独的协议探测仍通过 `MODELS` 指定目标，可粘贴 `models.txt` 中的多行 ID，也支持英文逗号分隔。留空、单独填写 `all` 或 `*` 会使用整个目录。此任务会调用 OpenAI Chat、OpenAI Responses、Anthropic Messages 和 Gemini Native，可能计费。限流和超时归入未确认。

## 检测选项

- `MODEL_CONCURRENCY` 为同时执行的模型数（1–8）。协议探测默认 3，分级检测默认 2。单模型内部还有并发请求，建议独立测延迟时设为 1。
- `API_FORMAT` 默认自动选择主协议。覆盖主协议不会改变能力题调用的官方客户端。
- `RUN_CAPABILITY` 默认开启。GPT、Claude 和 Gemini 分别通过 Codex、Claude Code、AGY 使用本次填写的网关和密钥答题。仅支持 Chat Completions 的网关可取消勾选。
- `SELF_DIAGNOSIS` 默认开启。它会把问题摘要发给被测模型分析。关闭后仍会导出本地诊断摘要。
- `PDF` 默认开启。三档检测均生成 `audit.json`、`audit.html`、`audit.md`、`digest.json`，开启后另存 `audit.pdf`。下载 HTML 后可在本地查看交互报告。
- `SELF_TEST` 默认关闭。勾选后仅连接节点内的模拟网关，忽略用户输入的网关和密钥。分级自检从三个模拟模型中勾选，只执行性能采样和报告导出，分数仅用于验证流程。

任务按需构建，同一任务不会同时执行两次，检测命令限时 6 小时。保留策略为 14 天、最多 30 次构建。全部协议都未确认或启用能力题但缺少评分时，任务标记为 `UNSTABLE`。参数错误、目录读取失败、评测异常或开启 PDF 后导出失败时，任务标记为 `FAILURE`，已经生成的报告仍会归档。构建成功表示任务正常完成，具体兼容性看报告。

## 管理员维护

模型列表与协议探测使用自由风格任务。三档检测使用 [audit.groovy](./audit.groovy) 定义的沙箱 Pipeline，在两个 `node` 阶段之间调用 [Input Step](https://www.jenkins.io/doc/pipeline/steps/pipeline-input-step/)。在 Jenkins 插件管理中准备 `workflow-job`、`workflow-cps`、`workflow-durable-task-step`、`workflow-basic-steps`、`pipeline-stage-step`、`pipeline-input-step` 及其依赖。

只授权可信人员构建、配置任务和访问报告。运行节点应能访问被测网关，建议使用 HTTPS 和单独的低额度测试密钥。[密码参数](https://javadoc.jenkins.io/hudson/model/PasswordParameterDefinition.html)没有默认值。密钥通过构建环境提供，脚本关闭命令跟踪，避免在命令参数和产物中写入原始密钥。Jenkins 的密码参数仍属于构建记录，应按凭据管理。报告可能包含模型输出和网关元数据。

### 准备节点

在 Debian 13 x86-64 执行节点内，以普通 Jenkins 用户运行 `sh jenkins/prepare-agent.sh`。节点需要 curl、tar、gzip、apt、dpkg-deb、Coreutils 和可写的持久工作卷 `/home/jenkins/agent`。脚本在工作卷内按提交版本安装 Node、ModelCheck、三款官方客户端、Chromium 和中文字体。浏览器依赖只下载和解包，不修改系统软件。脚本会先运行三种客户端的回环测试，成功后才启用新版本。

### 生成和同步任务

在管理机使用 Node.js 22+ 运行以下命令。对接 [Jenkins Remote Access API](https://www.jenkins.io/doc/book/using/remote-access-api/) 的账号需有读取任务、创建任务和视图的权限。将 `JENKINS_USER` 和 `JENKINS_API_TOKEN` 通过本机受保护的凭据配置注入环境。它们用于管理 Jenkins，与执行任务时输入的模型网关密钥相互独立。

```sh
export JENKINS_URL='https://jenkins.example.com/jenkins/'
export MODEL_CHECK_AGENT='your-agent-label'

# 仅生成 XML 到 output/jenkins-config
node jenkins/jobs.mjs

# 初次创建五个任务和 ModelCheck 视图
node jenkins/jobs.mjs --apply

# 更新前先确认这些任务没有需要保留的手工修改
node jenkins/jobs.mjs --apply --update
```

生成任务时，可用 `MODEL_CHECK_DEFAULT_URL` 覆盖默认网关地址，设为空字符串则不预填。地址中不能包含密钥。首次创建遇到重名任务会停止。`--update` 只更新本工具标记且启用的任务，并补建缺失的任务。已有的同名视图保持不变。

从旧版自由风格任务迁移时，先确认三个检测任务没有排队或正在执行的构建。停用旧任务并改名，追加 `-freestyle-archive` 以保留历史。再运行 `node jenkins/jobs.mjs --apply --update`，用原名创建 Pipeline。同步脚本会拒绝覆盖不同类型的同名任务。

任务定义内嵌 [run.mjs](./run.mjs)，执行节点使用 [prepare-agent.sh](./prepare-agent.sh) 固定的 Git 提交。升级引擎时同步更新提交和源码包校验值，在节点运行准备脚本，再更新任务。工作卷中保留的旧版本可以通过重新应用旧配置切回。

### 本地验证

```sh
npm run build
node --test jenkins/jobs.test.mjs
```

测试使用本地模拟网关，覆盖五份配置、目录只读、按选定模型实测协议、脱敏、参数错误和三档报告导出。上线后可分别勾选 `SELF_TEST` 核对 Jenkins 参数、执行节点以及归档和 PDF 输出。
