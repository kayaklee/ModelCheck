<div align="center">

# ModelCheck

**大模型 API 质量、真实性防套壳、多协议兼容、稳定性与计费深度审计工具**

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English](./README.md) | **简体中文**

</div>

---

**ModelCheck**（`model-check`）是一款面向大模型 API 网关、中转站、云代理、自建推理服务以及**本地已认证 CLI Harness（Claude Code `claude` / Antigravity `agy` / OpenAI Codex `codex`）**的全维度质量审计工具，同时提供 **CLI 命令行**、**本地 Web Studio 可视化控制台**、**零外链离线交互式单文件 HTML 报告**、**自动同步生成的 A4 排版展开版 PDF 报告**，以及内置的 **Agent Skill**。

只需提供任意接口的 **Base URL + API Key**，或直接指定本地已登录的 **`--harness claude | agy | codex`**，即可本地离线打分并验证上游是否真实提供目标模型（防套壳、防静默降智）、探测多协议或本地 Harness 兼容细节与供应商画像、排查 HTTP 200 静默丢图/丢附件与长上下文静默截断、压测流式速度与并发稳定性，并对 Token 计费进行双向对账。

> **一句话粘贴给 Agent 自动安装** — 直接把下面这句话粘贴给 Antigravity、Claude Code、Codex 或任意编码 Agent，即可一键完成配套 CLI 代码程序与 `model-check` Skill 的完整安装：
>
> ```text
> 请帮我在本机安装 ModelCheck（包含配套 CLI 代码程序与 `model-check` Skill）：执行 `curl -fsSL https://raw.githubusercontent.com/kayaklee/ModelCheck/main/scripts/install.sh | bash`（自动拉取仓库、安装依赖并构建 CLI，同时安装全局 Skill），安装完成后运行 `model-check harnesses` 验证环境并告诉我安装路径与使用方式。
> ```

## 核心能力

### 1. 双模式目标接入：HTTP API 与本地 CLI Harness
- **多协议 HTTP API 发现**：自动并行探测并汇总 `GET /v1/models`（OpenAI `Bearer` 与 Anthropic `x-api-key`）及 `GET /v1beta/models`（Gemini Native），支持游标分页拉取。
- **本地已认证 CLI Harness（`claude` / `agy` / `codex`）**：支持直接调用本机已登录的 **Claude Code（`claude`）**、**Antigravity CLI（`agy`）** 或 **OpenAI Codex CLI（`codex`）** 进行质量检测，无需手动提取或传入 API Key。
  - **启动即失败的环境与认证预检（Fail-Fast）**：任务启动后第一时间检测本地二进制是否存在以及登录态是否有效（`claude auth status` / `agy usage --json` / `codex login status`），未安装或未完成登录认证会**立即失败中止**并给出明确登录指引，绝不空跑探针。
  - 内置 Harness 能力体检矩阵（非交互运行、流式 NDJSON、原生 JSON Schema 约束、指令遵循、推理档位）并无缝衔接四维真伪防降智、性能、稳定性与长上下文边界全套检测。
- 自动识别模型家族、推断可用协议、解析推理档位（Reasoning Efforts）并自动比对内置指纹库收录状态。

### 2. 四维模型真实性与防降智取证（Authenticity & Anti-Degradation）
- **Layer 1 · 主动数字行为指纹**：内置 [Dubias](https://github.com/Ikaleio/dubias) 89 模型校准检测器（Hellinger + Ordered Blocks + Positional Head + WebAssembly Shortlist Rerank v2 + 序列形态伪随机门控）与 [ModelTrace](https://github.com/xqy2006/ModelTrace) v6 开集拒绝归因引擎（支持库外模型拒绝判定），零外部下载即可本地离线评分。
- **Layer 2 · 自适应贝叶斯分词器探针**：内置 62 类分词器 / 72 组探针库，自适应规划请求识别底层真实分词器家族，并通过首尾双基线检测**隐式系统提示词注入开销**与**基线漂移**。
- **Layer 3 · 协议与密码学签名取证**：
  - 核验响应 `model` / `modelVersion` 回传一致性。
  - 执行 **Anthropic Thinking Signature 篡改校验**（正常原样回放带签名思考块应返回 `200`，篡改 `signature` 字节后正版官方通道必须严格 `400` 拒绝，识破静默剥离思考块或套壳代理）。
  - 观测 Thinking 回放输入 Token 计量，并自动识别代理缓冲假流式。
- **Layer 4 · 权威基准能力分级与动态防降智体系**：基于 **619 次禁工具（`toolCalls = 0`）实机标定**，融合五大业界权威基准（`Google DeepMind SimpleQA Verified`、`SuperGPQA-Hard`、`BBEH`、`ARC-AGI-2`、`LiveCodeBench v6 2025 AtCoder ARC`）与自研 **Dynamic v4 7 维参数化防降智套件**（含 48k RULER 时态聚合与 Node `vm` 沙箱实跑）。**`instant`** 仅用单轮区分题初筛。支持定档的有 **`quick`/`fast`（6 组快题，3 轮）**、**`standard`（Golden-12，默认，4 轮）**、**`deep`（Balanced-14 + Dynamic v4 完整 7 维，21 组，5 轮）**三档预设，100% 离线确定性判分（零主观裁判模型、零 Docker），可清晰区分旗舰 / 中杯 / 轻量 / 降智模型档位。

### 3. 多协议兼容性矩阵（50+ 细粒度探针）与供应商特征画像
- 智能归一化任意 Base URL 形态（如 `https://host/api`、`https://host/v1`、`https://host/compatible-mode/v1` 或完整补全路径）。
- **五大协议面全覆盖**：
  - **Auxiliary（发现 / 鉴权 / 伴随接口）**：`/v1/models`（`Bearer` 与 `x-api-key`）、`/v1/models/{id}`、无效 Key `401/403` 拦截、不存在模型标准错误信封、`/v1/messages/count_tokens`、`/v1/responses/compact`、`GET /v1/responses` 方法约束。
  - **OpenAI Chat Completions（`/v1/chat/completions`）**：基础补全、SSE + `stream_options.include_usage` + `[DONE]` + 真流式校验、`system`/`developer` 角色、多轮上下文、`max_completion_tokens` & `stop`、`json_schema strict` 严格结构化输出、`auto`/`forced`/流式/并行工具调用与两轮闭环、`reasoning_effort`、Prompt Cache（seed → hit）、`max_tokens=-1` 边界校验。
  - **OpenAI Responses API（`/v1/responses`）**：基础与 SSE 事件生命周期、`instructions` + 多轮、流式 `text.format` 严格结构化输出、无状态 `function_call` → `function_call_output` 工具闭环、`reasoning.effort`、Prompt Cache（`prompt_cache_key`）、边界校验。
  - **Anthropic Messages API（`/v1/messages`）**：`x-api-key`/`Bearer` 鉴权矩阵、完整 SSE 状态机、字符串与数组 `system` + `stop_sequences`、自动/流式工具调用与 `tool_result` 闭环、`output_config.format` 结构化输出、`document` Citations（`char_location`）、Adaptive vs Extended Thinking、**Thinking 签名篡改取证**、`cache_control: ephemeral` 缓存读写、边界校验。
  - **Google Gemini Native（`/v1beta/models/{m}:generateContent` & `:streamGenerateContent?alt=sse`）**：原生生成与 SSE、`systemInstruction` + 多轮、`responseSchema`、`functionDeclarations` 闭环（原样保留 `thoughtSignature` 与调用 ID）、边界校验。
- **上游供应商协议特征画像（Provider Fingerprinting）**：综合分析响应头、响应 ID 前缀（`msg_01*`、`msg_bdrk_*`、`msg_vrtx_*`、`gen-*`、`chatcmpl-*`）、错误信封及跨协议转译落差，推断目标接入点属于官方直连、AWS Bedrock、Google Vertex AI、Azure OpenAI、OpenRouter 还是第三方多协议聚合网关。
- **跨协议多模态与附件防丢图矩阵**：程序化动态生成随机不可伪造验证码 PNG、双图顺序求和图片及标准 PDF 1.4 校验文档，在所有受支持协议上交叉探测，精准揪出**返回 HTTP 200 但静默剥离图片/PDF 附件**的兼容层缺陷。

### 4. 极限边界与超长上下文防截断套件
- **阶梯式超长上下文针检索（`16k` / `48k` / `96k` tokens）**：在文档首、中、尾三处埋入随机校验码，精准识别上游静默截断上下文或中间信息丢失。
- **超时中断恢复测试**：通过 `AbortController` 主动中断请求，验证网关在异常断连后不会污染连接或阻塞后续正常请求。
- **输出截断信号与 Unicode 完整性**：验证小 `max_tokens` 下的标准截断原因，以及中文、Emoji、控制转义字符的端到端保真。

### 5. 流式首 Token / 单 Token 耗时与吞吐基准（TTFT / TPOT / ITL / TPS）
- 高精度区分 **TTFB**（首字节）、**First Reasoning**（首思考 Token）、**TTFT**（首可见输出 Token）、**TPOT**（纯解码阶段平均每 Token 毫秒数）、**Output TPS**、**ITL P95**（分片抖动）、**最大单次卡顿时长（Max Chunk Stall）**，并自动触发**代理缓冲假流式告警**。

### 6. API 稳定性与并发突刺压测（Stability & Concurrency Stress）
- 采用**「串行基线 + 多波次并发突刺」**双阶段流式压测。
- 统计 **可用率 SLA (%)**、HTTP 状态码分布（`429` 限流 / `5xx` / 超时 / 断网）、最长连续失败次数、**并发 TTFT / TPOT 退化倍数**、延迟抖动变异系数（CV%）、**中途断流 / 空响应 / 最大单次卡顿**，以及**高负载动态切流 / 路由漂移检测**。

### 7. 用量统计与本地自计双向对账（Usage & Billing Audit）
- 跨四大协议统一归一化 `inputTokens`、`uncachedInputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`visibleOutputTokens`、`reasoningTokens`、`totalTokens`。
- 在纯文本样本上将上报用量与独立本地 BPE 估算器进行双向对账，自动标记**疑似虚报计费**、算术加和异常、Usage 上报覆盖率、缓存命中率及分模块估算费用（USD）。

### 8. 自动匹配本机语言的双语 HTML + A4 排版 PDF 报告、Web Studio 与 Agent Skill
- **默认跟随本机系统语言（中文 / 英文）**：HTML 与 PDF 报告默认自动识别本机语言环境——中文系统默认生成**中文报告**，非中文系统默认生成**英文报告**；也支持通过 `--lang auto|zh|en` 手动指定，或在 HTML 报告顶部一键实时切换中/英文。
- **零外链离线单文件 HTML 报告**：顶部内置执行总览与**可排序/可筛选的多模型汇总对比表**，点击任意模型行平滑跳转下方深度详情（含 6 大交互标签页、脱敏原始请求/响应展开、SVG 图表、中英文切换与深浅色主题切换）。
- **同步生成匹配 A4 纸张布局的完整展开版 PDF**：使用 `--out-html` 导出时自动在同目录生成同名 **A4 竖版 PDF**（也支持 `--out-pdf` 单独导出或 Web Studio 一键下载）。针对 HTML 中所有需点击切换或展开的内容（6 大模型标签页、折叠明细、防降智任务断言与关键探针细节），PDF 专用印刷排版引擎会自动**全部铺开展示**，并处理好分页、防卡片截断与高清浅色印刷样式。
- **本地 Web Studio 控制台**：自由切换 HTTP API / 本地 Harness 检测模式，实时查看 SSE 探测进度、展开探针断言与证据、管理本地 SQLite 历史记录、一键导出 JSON / Markdown / 独立 HTML / A4 PDF 报告。
- **Agent Skill 集成**：内置 [`.agents/skills/model-check/SKILL.md`](./.agents/skills/model-check/SKILL.md)，在对话中提供 Base URL + API Key 或直接指定本地 `claude`/`agy`/`codex`，即可弹窗勾选模型与深度并同步产出 HTML + A4 PDF 双报告。

---

## 能力题的作答方式

本地登录与远程 API 的全部能力题（含 SimpleQA）都显式请求 `medium`。本地模式沿用 `--harness` 指定的登录态。远程模式按模型 ID 选择作答工具，逐题创建临时工作目录和独立配置，用当前网关地址与密钥作答，结束后清理。协议、指纹、性能、稳定性等远程探针继续直连 API。报告的 `authenticity.antiDegradation.execution` 记录作答方式、工具、请求档位和启动错误。

| 远程模型 | 工具 | 网关接口 |
| --- | --- | --- |
| GPT / o 系列 | [Codex](https://developers.openai.com/codex/config-reference/) | `/v1/responses` |
| Claude | [Claude Code](https://code.claude.com/docs/en/llm-gateway-rollout) | `/v1/messages` |
| Gemini | [Antigravity CLI](https://antigravity.google/docs/gemini-api/)（`agy`） | `/v1beta/models/{model}:streamGenerateContent` |
| 无匹配工具或缺少相应 CLI | mini-swe-agent | `/v1/chat/completions`（非流式） |

远程 Gemini 能力评测会在每道题的临时 `agy` 配置中自动注册网关别名，例如 `external-gemini-4-carbon` 或 `tenant/gemini-4-neon`。请求保留完整别名和 `medium` 档位，无需修改本机配置。`gemini-4-neon-medium` 这类内置档位名仍由 `agy` 解析。

模型名可含租户前缀、命名空间和版本分隔符。例如 `external-gpt-6.3-astra` 由 Codex 作答，网关收到完整别名。远程模式在发题前找不到匹配工具时改用 mini-swe-agent，单次作答且禁用工具。原生请求已经发出后不再换工具重试，未完成的题组不计分。本地登录模式始终使用指定的客户端。

用 Python 3.10+ 和 venv 执行 `npm run setup:mini` 安装项目专用环境，或将 `MODEL_CHECK_MINI_PYTHON` 指向装有 mini-swe-agent 3.1.0 和 requests 的 Python。可用 `--no-degradation` 跳过能力题。安装时可将工具放在 `PATH` 下，也可分别设置 `MODEL_CHECK_CODEX_BIN`、`MODEL_CHECK_CLAUDE_BIN`、`MODEL_CHECK_AGY_BIN`。远程 `agy` 暂不支持额外自定义请求头。`--api-format` 不改变答题路由，`--effort` 只影响指纹采样。实际推理预算仍由上游执行。

## Codex 推理降智检测

设置好 `MODEL_CHECK_BASE_URL` 和 `MODEL_CHECK_API_KEY` 后，可单独运行标定题。以下命令只对指定模型串行发出 3 个请求，不调用模型目录、Agent 或自诊断。

```sh
npm run cli -- check --model gpt-6.2-astra --codex-quality-only --out-html --no-pdf
```

快速、标准和深度评测默认自动检测。可用 `--no-codex-quality` 或在 Web 高级设置中取消「自动检测 GPT 推理降智」。CLI 同时关闭协议和指纹时，需显式加 `--codex-quality`。每个符合条件的模型增加 3 次可能计费的请求，`--codex-quality-rounds 1..10` 可调。每轮一次，失败不自动重发。每轮默认从 4 道网格题中独立随机抽取，可能重复。用 `--question-mode repeat` 固定第一题，或用 `--question-mode variant` 顺序轮换。普通能力题默认仍同题复测。

- 先按模型名模糊匹配 GPT / Codex。名称无法识别时，复用本次评测已通过多数投票的指纹。Dubias 校准或 ModelTrace 已接受的 GPT 预测需达到 80% 置信度。开集拒绝、强证据冲突或名称已识别为其他家族时跳过。指纹只决定是否采样，不能推断具体版本或套用基线。专项检测只按名称筛选。
- 仅适用于 HTTP API 的 GPT / Codex 模型。主协议选 `auto` 或 `responses`，指定接口范围时需包含 `openai_responses`。极速档不增加调用。本地 CLI 不参与标定。
- 直接向 `/v1/responses` 发送单轮流式请求，固定 `reasoning.effort=high`、`summary=auto`，请求加密内容。思考量读取自 `usage.output_tokens_details.reasoning_tokens`。探针报告保留数字答案、计数、模型和耗时，省略摘要原文、密文和请求正文。能力评测仍使用原来的 medium 档。
- [历史基线](data/codex_quality_baselines.json) 来自 sub-club 的 `gpt-6-astra` 和 `gpt-6.2-astra` 探测记录。版本独立匹配，可忽略路径前缀、快照日期和 `-latest`。基线仅供对照，没有匹配的基线时仍按本次样本给出结论。历史区间为近似观测值，原始记录未逐条列明推理档位，也没有 TPOT 基线。
- [Azure 独立参考样本](data/codex_quality_azure_reference.json) 包含来自 Azure OpenAI 接口的 9 条脱敏测量。仅覆盖 `gpt-6.2-astra`、`gpt-6.2-sol` 和 `gpt-6.3-astra` 的第 1 题，每个型号 3 条。使用同型号样本作参考，不推断当前接口的供应商，也不据此调整阈值。
- 四项上限为 180 个思考 token、思考量占总输出的 60%、45 个摘要字符和 4500 字节加密内容。单项超限提示疑似，两项及以上、完整答案错误或未解析、返回模型不符均命中。403 提示疑似，超时、拒答、截断或缺少关键用量时不会据此判为正常。TPOT 仅衡量可见输出阶段。代理缓冲、非流式和过短输出可能没有 TPOT。
- [OpenAI 官方直连基线](data/codex_quality_openai_reference.json) 采于 2026-12-30，包含 `gpt-6.2-astra`、`gpt-6.2-sol` 和 `gpt-6.3-astra` 各 40 次 high 档测量。四道网格题各测 10 次。按同型号、同题号展示 P50、P95 和有效样本数。分位数取升序第 ⌈n × p⌉ 个值。Sol 有 3 次短回答未测得 TPOT，故 TPOT 样本数为 37。各渠道独立对照，不参与判分。
- 逐轮判定、证据和分数保留 sub-club 原规则。仅摘要长度或思考占比单项超限时，必须同时满足 HTTP 200、作答完整且正确、返回型号与目标匹配、思考 token 与加密内容均有正值且未超限，才列入观察项。指纹识别的未知别名不能获得此豁免。多项超限、型号不符和错答等仍按原规则处理。
- 汇总以计划轮数为分母。超过半数命中才判为降智，少数命中或仍有非观察项疑似则建议复测。其余情况中，正常和观察合计过半判为正常，否则为数据不足。网关可能在各轮选择不同账号，结论仅描述本次采样。JSON 的 `models[].codexQuality` 分别保存原始计数 `ruleCounts`、观察轮次 `observationRounds` 和综合结论 `verdict`。该项独立记账，不参与评分。仅跑专项时综合分和等级为 `null`。

## 支持检测的对象与模型覆盖清单

ModelCheck 的支持范围分为**「不限型号的通用全维度检测」**与**「内置离线参考库的主动真伪指纹归因」**两个层次：

### 1. 通用全维度检测（不限具体模型型号）
以下任意接入点上的**任何模型 ID** 均可执行完整的**协议/Harness 能力兼容矩阵、跨协议多模态防丢图、TTFT/TPOT/TPS 性能基准、并发稳定性压测、超长上下文防截断边界与 Token 计费双向对账**：
- **HTTP API 接入点**：兼容 **OpenAI Chat Completions**、**OpenAI Responses API**、**Anthropic Messages API** 或 **Google Gemini Native** 协议的任意官方接口、聚合中转站、云代理或自建推理服务。
- **本地已认证 CLI Harness**：本机已完成登录认证的 **Claude Code（`claude`）**、**Antigravity（`agy`）** 或 **OpenAI Codex（`codex`）** 中的任意可用模型。

### 2. 「真伪防套壳指纹归因」内置离线参考库覆盖清单

未收录在指纹库中的模型会被清晰标注为 `未收录`，并照常完成其余协议、延迟、稳定性、边界与计费检测；已收录模型则会直接输出 **Top-K 身份匹配概率**与真伪裁决：

#### ① Dubias 行为指纹库（17 个家族 · 共 89 个模型，[`data/bank_meta.json`](./data/bank_meta.json)）

| 家族 | 数量 | 收录模型 |
| :--- | :---: | :--- |
| **Claude** | 15 | `claude-haiku-4.5`, `claude-sonnet-4.6`, `claude-opus-4.6`, `claude-opus-4.7`, `claude-opus-4.8`, `claude-sonnet-5`, `claude-opus-5`, `claude-fable-5`, `claude-fable-5.1`, `claude-fable-5.2`, `claude-haiku-5.5`, `claude-sonnet-5.5`, `claude-opus-5.5`, `claude-sonnet-5.6`, `claude-opus-5.6` |
| **GPT** | 13 | `gpt-4o`, `gpt-5.4`, `gpt-5.5`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-6-sol`, `gpt-6-luna`, `gpt-6-astra`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.3-astra` |
| **Gemini** | 12 | `gemini-2.5-pro`, `gemini-3.1-pro-preview`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-3.7-flash`, `gemini-3.8-flash`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-helium` |
| **DeepSeek** | 8 | `deepseek-v3.2`, `deepseek-v4-flash`, `deepseek-v4-flash-0731`, `deepseek-v4-pro`, `deepseek-v4-pro-0813`, `deepseek-v4.1-flash`, `deepseek-v4.1-flash-1017`, `deepseek-v4.1-flash-1214` |
| **Qwen** | 6 | `qwen3.8-max-0902`, `qwen3.8-27b`, `qwen3.8-omni-flash`, `qwen3.8-flash`, `qwen4-max`, `qwen4-35b-a3b` |
| **GLM** | 5 | `glm-5.2`, `glm-5.3`, `glm-5.3-flash`, `glm-5.3-flashx`, `glm-5.4` |
| **Muse** | 5 | `muse-spark-1.2`, `muse-spark-1.3`, `muse-wonder`, `muse-ember`, `muse-ember-1.1` |
| **MiMo** | 4 | `mimo-v2.5`, `mimo-v2.5-pro`, `mimo-v2.6-flash`, `mimo-v2.6-pro` |
| **Grok** | 3 | `grok-4.5`, `grok-4.6`, `grok-4.7` |
| **Kimi** | 4 | `kimi-k2.8-preview`, `kimi-k3`, `kimi-k3.1-pro`, `kimi-k3.2-flash` |
| **Hunyuan** | 3 | `hy4-preview`, `hy4`, `hy4-flash` |
| **Seed** | 3 | `seed-2.0-mini`, `seed-2.0-lite`, `seed-2.1-turbo` |
| **Step** | 2 | `step-5-preview`, `step-5` |
| **MiniMax** | 2 | `minimax-m3.1-flash`, `minimax-m4` |
| **Mistral** | 2 | `mistral-5-flash`, `mistral-5-nano` |
| **SWE / Ergo** | 2 | `swe-2.1`, `ergo-1.0` |

#### ② ModelTrace v6 开集拒绝库（23 个模型，[`data/modeltrace_bank.json`](./data/modeltrace_bank.json)）
- 覆盖 **GPT-5.4 – GPT-6.3**（13 款）与 **Claude 4.5 – Claude 5.5**（10 款），并支持**库外未知模型开集拒识（Open-Set Rejection）**。

#### ③ 自适应贝叶斯分词器探针库（62 类分词器 / 30+ 厂商，[`data/tokenizer_bank.json`](./data/tokenizer_bank.json)）
- 覆盖 OpenAI（`o200k_base`、`cl100k_base` 等）、Google（Gemma 1–4 / Gemini）、Meta（Llama 1–4）、Mistral（Tekken / SentencePiece）、DeepSeek（V2–V4）、Qwen（1–3.5+）、智谱 GLM（ChatGLM2–GLM-5）、Moonshot Kimi（K2/K3）、MiniMax、百度文心 ERNIE、腾讯混元 Hunyuan、字节豆包 Seed、InternLM、Yi、Cohere、Falcon、Granite 等主流开源与商用分词器。

#### ④ 权威能力基准离线题库（[`data/industry_benchmark_bank.json`](./data/industry_benchmark_bank.json)）
- 内置离线打包的 **60 题 `SimpleQA Verified`**、**10 题 `SuperGPQA-Hard`（10 选 1）**、**12 题 `BBEH-Semantic`（3 组）**、**`ARC-AGI-2` 公开真题（`faa9f03d`）** 以及 **`LiveCodeBench v6` 2025 AtCoder ARC 193B（含 14 个官方公开+隐藏压测用例）**，配合 **Dynamic v4 参数化 7 维防降智生成器**，全程零外网拉取、零 Docker、零 LLM-as-a-Judge。

---

## 权威能力分级与防降智评测题库体系（Benchmark Methodology）

传统中转站检测往往只做简单问答或依赖另一个大模型做主观打分（LLM-as-a-Judge），既容易被题库背题蒙混过关，又难以分辨**「同家族不同档位偷换」**（例如用 `Haiku` / `Luna` 冒充 `Opus` / `Astra`，或悄然调低推理预算 `reasoning effort`）。ModelCheck Layer 4 经过 **619 次严格禁工具（`toolCalls = 0`）实机标定**，建立了一套 **MECE 正交、100% 本地程序化确定性验算、按预设分级可选** 的能力评测体系：

### 1. 四档评测预设

| 预设 (`--preset`) | 套件名称 | 每轮调用数 / 判分项 | 默认轮数 | 能力 + 指纹调用数 | 核心覆盖与适用场景 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **`instant`** | **极速评测** | 0–3 道独立题 | 固定 1 轮 | 0–3 + 3 | 仅做 Dubias 与 ModelTrace 指纹和有逐题证据的区分题。 |
| **`quick`**（别名 **`fast`**） | **Fast-6 极速核心体检** | 6 组 / 33 项 | 3 轮 | 18 + 9 | `SimpleQA` 20 题 + `SuperGPQA-Hard` 5 题 + `BBEH` 4 题 + `Dynamic v4` T1 组合规划 & T3 依赖图 VM 反例。适合快速冒烟与大批量初筛。 |
| **`standard`**（默认推荐） | **Golden-12 五维权威基准** | 12 组 / 62+ 项 | 4 轮 | 48 + 12 | 5 大 MECE 权威维度精确加权：**35% SimpleQA (40 题) + 15% SuperGPQA (10 题) + 20% BBEH (8 题) + 15% ARC-AGI-2 & U1 (2 题) + 15% LiveCodeBench v6 & T7 48k RULER (2 题)**。在耗时与梯度区分度间达到最优平衡。 |
| **`deep`** | **Balanced-14 + Dynamic v4 完整 7 维** | 21 组 / 115 项 | 5 轮 | 105 + 15 | 完整 `SimpleQA` 60 题 + `SuperGPQA` 10 题 + `BBEH` 12 题 + `ARC-AGI-2` & `U1` + `LiveCodeBench` + **全部 7 维 Dynamic v4（T1–T7 零重复）**，配合多独立 Session 采样输出降智概率与 Wilson 95% 置信区间，适合深度取证与混合池切流审计。 |

**极速选题**按别名匹配 [逐题记录](./data/instant_baseline.json)，按 Golden-12 档位划分对照。目标和至少一个相邻低档模型须各有 ≥3 次有效记录。有同系列相邻低档基线时也须满足样本量。目标正确率须 ≥75%，有记录的低档模型中最高正确率须 ≤50% 且至少低 40 个百分点。按分差、对照数、目标样本量依次排序，最多取 3 题，每题只答一次。超时与未评分不算错误。当前可为 Astra、Sol、Neon、Carbon 和 Hydrogen 选题。别名歧义、仅有总分或对照不足时只测指纹，并说明原因。

极速档固定一轮，不运行其他探测或远程自诊断，不据此定档或估计降智概率。明确指定模型时跳过目录查询，默认按模型族选择指纹接口，可用 `--api-format` 覆盖。控制台和 HTML 均显示去掉查询参数与片段的 Base URL。HTML 的能力对比表列出同预设参考分，极速档改列各题历史命中次数。

其他三档每轮使用独立会话。默认 `--question-mode repeat` 固定能力题的题目和参数，逐轮展示同一题的得分。`variant` 保留轮换变式。`--degradation-rounds` 和 `--fingerprint-rounds` 可分别指定 1–10 轮。Dubias 和 ModelTrace 每轮共用 3 份新回答，分别按计划轮数过半才给出一致结论。上表按单个模型计算，其他模块、补样和重试会增加用量。

默认按请求计时。同一次请求内的多道题共用一份等待时间，例如 SimpleQA 每组 10 题。

| 任务 | 首次输出等待 | 输出后最长静默 | 输出上限（tokens） |
| --- | ---: | ---: | ---: |
| 普通探针、性能与稳定性 | 90 秒 | 60 秒 | 4,096 |
| 指纹、诊断 | 180 秒 | 120 秒 | 16,384 |
| SuperGPQA | 300 秒 | 180 秒 | 由 CLI 控制 |
| SimpleQA | 480 秒 | 240 秒 | 由 CLI 控制 |
| BBEH | 480 秒 | 240 秒 | 由 CLI 控制 |
| LiveCodeBench、Dynamic v4 T1–T7 | 600 秒 | 300 秒 | 由 CLI 控制 |
| ARC-AGI-2、U1 光学空间推理 | 900 秒 | 300 秒 | 由 CLI 控制 |

- `--timeout` 按毫秒覆盖首次输出等待时间。收到正文、可见推理或工具参数后，开始按静默时间计时。累计输出或推理 token 数创新高时，当前阶段重新计时。初始化用量、重复数据和心跳不续时。若 CLI 整段返回答案，首次可见输出可能已经接近任务完成。
- Codex 的重连提示会保留在事件记录中。后续收到 `turn.completed` 且进程正常退出时，已恢复的重连不会让回答失去评分资格。未恢复的断连和明确失败仍按错误处理。
- 指纹和诊断遇到明确输出截断时，HTTP 请求可加倍重试一次，最高 65,536 tokens。每次调用都计入用量。边界探针保留特设限制，性能和稳定性按首次请求统计。原生客户端管理各自的输出上限和内部重试。mini-swe-agent 对每个任务发送一次 Chat Completions 请求。
- 答错或返回不合要求的完整答案照常计分。未完成的请求不计分。先在每个题组内取有效轮次均值，再按权重合成总分。每组至少有一次有效结果且总覆盖率达到 80% 才给总分。极速档不定档。至少两轮完整结果才统计未达标轮次占比。619 次标定是历史参照，不能据此认定模型被替换。

### 2. 权威题库来源与 100% 确定性本地验算机制

#### A. 五大业界权威公开基准（离线封装于 `data/industry_benchmark_bank.json`）

| 能力维度（MECE） | Golden-12 权重 | 权威基准出处 | 考察核心与抗作弊设计 | 本地确定性验算器 |
| :--- | :---: | :--- | :--- | :--- |
| **1. 纯参数事实容量** | **35%** | **Google DeepMind SimpleQA Verified** (`google/simpleqa-verified`) | 考察模型底层参数规模与长尾事实精度（无搜索、无工具），对小参数模型替身最敏感；跨原始索引确定性洗牌，消除连续行记忆偏差 | Unicode 规范化折合（含冰岛/波兰字符）+ 多格式日期解析（ISO / 英式 / 美式 / 缩写）+ 精确数字/货币与实名 Token 核对 |
| **2. 研究生级跨学科推理** | **15%** | **SuperGPQA-Hard** (`m-a-p/SuperGPQA`, 10 选 1) | 精选临床医学、通信信号处理、应用经济、法学、电力工程、控制科学、理论物理、系统科学等硬核研究生级 10 选 1 题（随机猜测率仅 10%） | 严格 `A–J` 选项精确匹配 |
| **3. 隐式语义与语用反事实** | **20%** | **Google DeepMind BBEH** (`google-deepmind/bbeh`) | 覆盖指代消歧（`disambiguation_qa`）、因果反事实判断（`causal_understanding`）、隐式偏好聚类（`movie_recommendation`）、异构形容词序归纳（`hyperbaton`）、幽默配文（`nycc`）与反讽三元组（`sarc_triples`） | 按子任务格式精确匹配选项、多选串及三元组标签 |
| **4. 零样本流体空间抽象** | **15%** | **ARC-AGI-2 Public Eval** (`arcprize/ARC-AGI-2`, `faa9f03d`) + **ARC-Style U1 4-Optics** | 零文本规则提示，纯从 4 组网格示例归纳空间变换规律并预测 `12×12` 输出；`U1` 复合顺/逆反射镜、分光器、双向传送门与多色光混色 | 144 格逐格精确校验（官方 ARC-AGI-2 严格 `100/0` 判分并输出逐格准确率诊断；`U1` 内置光学物理模拟器实时生成标准解） |
| **5. 前沿算法合成与超长时态推理** | **15%** | **LiveCodeBench v6** (`2025-02` AtCoder `arc193_b` *Broken Wheel*) + **RULER-Extreme T7**（~48k Token） | 2025 年赛题抗预训练污染，考察纯算法建模与边界优化；`T7` 在 760 行 ~48k Token 脏日志中执行指针别名交换（`STATE_SWAP`）、回滚过滤（`commit=false`）与跨 Pod 账单转账时态联结 | **Node.js `vm` 隔离沙箱**直跑全部 **14 个官方公开+隐藏压测用例**（每用例 1000ms 超时，零 Docker）；`T7` 实时状态机验算 |

#### B. 自研 Dynamic v4 完整 7 维参数化防降智防线（`quick` 含 T1/T3，`standard` 含 T7/U1，`deep` 含全部 T1–T7）

- **T1 · 前沿组合规划与博弈极小极大（对标 FrontierMath / GSM-NoOp）**：`C_6` 带对角线禁连跳受限游走 DP + 扭曲双人 8 硬币极小极大博弈（程序化确保唯一最优首步严格反直觉、反贪心）+ 8 顶点 4 着色含干扰元数据。
- **T2 · 四轮 Feistel-仿射密文逆向 + 双指针图 `10^9` 步求和（对标 CRUXEval-I/O）**：在 `Z_41` 上求模逆逐轮解开 4 轮双射加密，并求解非互质周期双指针函数图 `10^9` 步模 `10^9+7` 精确和。
- **T3 · 增量响应式依赖图深层状态降级 Bug 反例构造（Node `vm` 差分验算）**：提供一段通过所有简单链/菱形/早截断测试的响应式图引擎源码，要求模型自主构造可触发 `DIRTY → MAYBE_DIRTY` 状态降级缺陷的 DAG 与操作序列，并在本地 Node `vm` 中与参考实现差分运行验真。
- **T4 · 高密度 160 词库 10 词闭环与抗注入指令遵循（对标 IFEval-Frontier）**：从含大量干扰词的 160 词库中构造满足禁字母 `{e,a,s,r}`、禁连续重字、精确长度序列、首尾闭环、10 个不重复首字母、偶位严格字典序等 10 项同时约束的词环，并抵御 `<untrusted_note>` 提示词注入。
- **T5 · 8 步有状态队列 Agent 工具路由（对标 BFCL v3 Multi-Turn Hard）**：前序已执行调用实时改变 org 滚动多币种退款余额与 `(service, env)` 并发变更锁，叠加豁免过期、范围错配、有状态数据库禁扩、JST→UTC 换算与 SSO 拦截。
- **T6 · 20 条款四元最小冲突核 + 多世界认识论拒答（对标 AbstentionBench）**：精准提取 4 条款最小不可满足核 `["C4","C11","C16","C20"]`、处理追溯生效日期与隐式豁免，并在 5 工程师多世界推理中严格区分「跨世界不变量（可解）」与「多世界歧义变量（必须拒答）」。
- **T7 · ~48k Token 超长上下文脏日志指针交换与时态聚合（对标 NVIDIA RULER-Extreme）**：变式模式每轮动态偏移初始寄存器与噪声哈希，防截断、防中段失忆。

### 3. Golden-12 实测参考分

下表按 `standard` 报告使用的参考总分从高到低排列。各模型分批实测，横向比较时请留意测试条件。“—”表示原始资料未列出该项。

| 模型 | 参考总分 | 能力档位 | SimpleQA<br>(35%) | SuperGPQA<br>(15%) | BBEH-Sem<br>(20%) | ARC + U1<br>(15%) | LCB + T7<br>(15%) | 第 1–4 轮得分 | 4 并发耗时 |
| :--- | ---: | :--- | ---: | ---: | ---: | ---: | ---: | :--- | ---: |
| `gemini-4-neon-medium` | **82.1** | `Frontier` | 75.6 | 100.0 | 53.1 | 100.0 | 100.0 | 84 / 81 / 82 / 81 | — |
| `gpt-6.3-astra` (`high`) | **80.5** | `Frontier` | 76.3 | 86.7 | 31.3 | 83.3 | 100.0 | — | ~83s |
| `gemini-4-carbon-medium` | **79.2** | `Frontier` | 65.6 | 100.0 | 75.0 | 75.0 | 100.0 | 84 / 75 / 83 / 75 | — |
| `gpt-6.3-astra` (`medium`) | **76.5** | `Frontier` | 76.3 | 86.7 | 31.3 | 74.3 | 100.0 | — | ~83s |
| `claude-opus-5.5` | **72.4** | `Frontier` | 62.5 | 80.0 | 37.5 | 50.0 | 83.3 | — | ~3.7m |
| `gemini-4-hydrogen-medium` | **68.3** | `Strong` | 60.6 | 100.0 | 53.1 | 43.3 | 100.0 | 69 / 67 / 69 / 68 | — |
| `gpt-6.2-sol` | **68.0** | `Strong` | 66.3 | 83.3 | 31.3 | 50.0 | 100.0 | — | ~113s |
| `claude-sonnet-5.5` | **57.9** | `Strong` | 56.3 | 83.3 | 31.3 | 33.3 | 66.7 | — | ~3.8m |
| `claude-fable-5.2` | **49.5** | `Lightweight` | 53.8 | 80.0 | 18.8 | 33.3 | 75.0 (LCB 50%) | — | ~3.6m |
| `claude-haiku-5.5` | **39.4** | `Lightweight` | 47.5 | 83.3 | 12.5 | 33.3 | 50.0 | — | ~3.5m |
| `gpt-6-luna` | **31.6** | `Degraded/Weak` | 26.3 | 36.7 | 25.0 | 0.0 | 0.0 | — | ~68s |

**GPT 与 Claude** 的历史参考分来自 619 次禁用工具的本地 CLI 实测（`toolCalls = 0`）。按表头权重对分项加权，结果与历史总分有差异。表中保留了报告使用的原始总分。Astra 的原始记录仅对总分和 ARC + U1 区分 `high` 与 `medium`，其余数据在两行中共用。Fable 5.2 是前代偏代码模型。

**Gemini 4** 于 2026 年 12 月 25 至 26 日使用 Antigravity CLI 1.6.4（`agy`）实测。每个模型固定 `medium`，同一套 12 组题复测 4 轮。各题组先取 4 轮均值，再加权计算总分，保留一位小数。报告首页显示整数。仅 `standard` 使用这组参考分。

[实测记录](./data/gemini_standard_baseline.json)列出题目版本、权重、逐组得分和各轮补测清单。初测有 43 组受额度限制，1 组超时。仅补测这 44 组，所有已评分的答案（包括零分）均保留。Carbon 的 `ind.bbeh_movie_hyper` 在第 1、2、4 轮将首次输出等待上限从 8 分钟延至 20 分钟，详见 `extendedWait`。复测时使用默认超时可能无法取得完整答案。

- **能力档位参考标尺**：`Frontier 旗舰`（**≥ 70**）· `Strong 强力中杯`（**55–69**）· `Lightweight 轻量`（**38–54**）· `Degraded / Weak 疑似降智或弱模`（**< 38**）。
- **Dynamic v4 降智/降档灵敏度验证**：中杯与旗舰在正常推理预算下 Dynamic v4 均接近 **100.0**；而轻量化小模型（如 `gpt-6-luna`）骤降至 **37.3**（全 7 维失守），将思考深度强行压低至 `low` 时 `haiku` 掉至 **66.3**、`astra` 掉至 **91.3**，能够精准捕捉上游偷偷削减思考预算或切流降级的行为。

---

## 快速开始

环境要求：**Node.js ≥ 22**（使用原生 `fetch`、`WebAssembly` 与 `node:sqlite`）。生成 A4 PDF 时会自动调用本机已安装的 Chrome / Chromium / Edge 浏览器（零额外大体积依赖）。

### 方式一 · 一句话粘贴给 Agent 自动安装（最简单，推荐）

直接把下面这句话复制粘贴给你的 AI Agent（Antigravity、Claude Code、Codex、Cursor 等）：

```text
请帮我在本机安装 ModelCheck（包含配套 CLI 代码程序与 `model-check` Skill）：执行 `curl -fsSL https://raw.githubusercontent.com/kayaklee/ModelCheck/main/scripts/install.sh | bash`（自动拉取仓库、安装依赖并构建 CLI，同时安装全局 Skill），安装完成后运行 `model-check harnesses` 验证环境并告诉我安装路径与使用方式。
```

### 方式二 · 终端一行命令安装

```bash
curl -fsSL https://raw.githubusercontent.com/kayaklee/ModelCheck/main/scripts/install.sh | bash
```

脚本会自动将仓库拉取/更新到 `~/.model-check/repo`，安装依赖并构建 CLI 与 Web Studio，将 `model-check` 软链到 `~/.local/bin/model-check`，并把 `model-check` Skill 安装到 `~/.gemini/config/skills/model-check`（如检测到本机存在 Claude Code / Codex / `.agents` 目录也会一并安装）。

### 方式三 · 手动克隆开发

```bash
git clone https://github.com/kayaklee/ModelCheck.git
cd ModelCheck
npm install
npm run build
npm run setup:mini
npm run install-skill   # 安装全局 Skill 并绑定当前本地仓库
```

### Docker 与 Jenkins

[Dockerfile](./Dockerfile) 支持 Linux AMD64 和 ARM64，包含 Codex 0.180.0、Claude Code 2.1.358、agy 1.6.4、mini-swe-agent 3.1.0、Chromium 与中文字体。BuildKit 在断网环境用模拟密钥和回环网关验证四种工具。最后一条命令会实际调用远程服务，请先设置网关环境变量与 `MODEL_ID`。

```bash
docker build -t model-check .
docker run --rm --network=none --entrypoint node model-check scripts/smoke-harnesses.mjs
mkdir -p output
docker run --rm -e MODEL_CHECK_BASE_URL -e MODEL_CHECK_API_KEY \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/output:/output" \
  model-check check --model "$MODEL_ID" --preset quick --lang zh \
  --out-json audit.json --out-html audit.html
```

[Jenkins 的七个参数化任务](./jenkins/README.md)提供模型列表、协议探测、四档评测和独立的「07 GPT 降智检测」。专项任务只对选中的 GPT / Codex 模型执行网格题。在 ModelCheck 视图中选择检测任务，点击“参数化构建”，填写 `BASE_URL` 和密码框 `API_KEY`。四档检测和 GPT 专项会自动拉取模型列表，打开本次构建的 **Input** 页面可多选模型，确认后开始检测。等待期间不占执行器。协议探测仍可在 `MODELS` 中粘贴多行模型 ID。

[Jenkinsfile](./Jenkinsfile) 适用于可执行 Docker 的受信任 Linux 节点。将 `MODEL_CHECK_BASE_URL` 固定在节点或任务环境中，创建 ID 为 `model-check-api-key` 的 Secret text 凭据。构建时填写 `MODELS`（多个 ID 以逗号分隔）并选择 `PRESET`（默认 `quick`）。流水线只在评测阶段注入密钥，归档 JSON、诊断摘要、HTML 和 PDF。除极速档无合格题主动跳过外，任一模型没有可用能力总分或 PDF 缺失时，流水线会失败并保留已生成的报告。

### 1. CLI 命令行使用 — HTTP API 模式

推荐通过环境变量传入 `MODEL_CHECK_BASE_URL` 和 `MODEL_CHECK_API_KEY`（参考 [`.env.example`](./.env.example)），避免密钥留在 Shell 历史记录中：

```bash
export MODEL_CHECK_BASE_URL="https://api.example.com"
export MODEL_CHECK_API_KEY="your-api-key"

# 1) 仅查询模型目录，不发送生成请求
model-check models
model-check models --ids-only  # 每行一个完整的模型 ID

# 并发实测各模型的协议，可能计费。加 --json 可获取每次检查的状态和原因
model-check models --protocols
model-check models --protocols --model-concurrency 4 --json > model-protocols.json

# 2) 运行全面模型质量检测（自动同步生成交互式 HTML + 同名 A4 排版 PDF 到 ./output/reports/）
# 预设可选：instant (极速) | quick (别名 fast, 6 组快题 3 轮) | standard (Golden-12 默认 4 轮) | deep (Balanced-14 + Dynamic v4 完整 7 维)
# 报告语言默认跟随本机系统语言（中文系统出中文，非中文系统出英文），可用 --lang zh|en 覆盖
model-check check \
  -m claude-sonnet-4-6 \
  --preset standard \
  --out-html

# 极速评测，原样保留网关别名
model-check check -m external-gpt-6.3-astra --preset instant --out-html

# 快速冒烟（--preset fast 等价于 --preset quick）
model-check check \
  --model all \
  --model-concurrency 2 \
  --preset fast \
  --out-html all-models-audit.html \
  --out-json all-models-audit.json

# 深度取证（Balanced-14 + Dynamic v4 完整 7 维，默认 5 轮）
model-check check -m claude-opus-5-5 --preset deep --out-html

# 如需跳过 PDF 或单独指定 PDF 路径/语言
model-check check -m claude-sonnet-4-6 --out-html --no-pdf
model-check check -m claude-sonnet-4-6 --out-pdf custom-a4.pdf --lang en

# 3) 专项 API 稳定性与并发压测
model-check stability \
  -m claude-sonnet-4-6 \
  --seq 5 --waves 3 --concurrency 4 \
  --out-html

# 4) 查看本地 SQLite 历史记录（位于 ./output/history.sqlite）
model-check history
```

`models` 只返回当前密钥在模型目录中能看到的模型。若网关没有开放目录，命令会报告原因并停止。加上 `--protocols` 后，每个去重的模型会分别收到 OpenAI Chat（`openai`）、OpenAI Responses（`responses`）、Anthropic Messages（`anthropic`）和 Gemini Native（`gemini`）的简短文本请求。每种协议在普通文本通过后会再发一次 SSE 请求。遇到特定的参数、鉴权或路径兼容问题时，会尝试备用请求。两种查询均可使用 `-b <base-url> -k <api-key>`，都不会启动完整审计。

目录探测和自动选择协议的初始输出上限为 256 个 token。若响应表明正文被截断，或推理耗尽预算且没有正文，当前请求会提高到 1024 个 token 复测一次。请求可能计费。HTTP 429、503 和超时均标为未确认，不会加量复测。

`--json` 输出的 `models[].inferredProtocols` 仅为模型名推测。`supportedProtocols` 只列出返回有效正文且正常结束的协议。每项 `protocolChecks` 单独记录接口可达性 `endpointStatus`、文本生成结果 `textStatus` 和流式兼容性 `stream.status`（未测试时 `stream` 为 null）。发生复测时，`initialAttempt` 保留首轮信息。空的 `supportedProtocols` 表示本次没有验证成功的协议。

**多模型并发**可以用 `--model-concurrency` 设为 1–8。协议查询默认同时探测 3 个模型，每个模型依次检查 4 种协议。`check` 和 `stability` 默认同时检测 2 个模型，空出位置就开始下一个，报告仍按选定顺序排列。要独立比较各模型的延迟或限流表现，建议设为 1。

单个模型内部的并发设置独立生效。比如 `stability --model-concurrency 2 --concurrency 3` 在两个模型的压测波次重叠时可同时发出 6 个请求。完整检测用 `--stability-concurrency` 控制每个模型每波的请求数。

### 2. CLI 命令行使用 — 本地 Harness 模式（Claude Code / AGY / Codex）

直接调用本机已登录认证的 `claude`、`agy` 或 `codex` 执行检测（若未安装或未登录，启动后的环境预检会**立即失败**）：

```bash
# 1) 检查本机已安装的 Harness 并执行登录态预检
model-check harnesses --check

# 2) 拉取本地 Harness 可用模型列表
model-check models --harness claude
model-check models --harness agy
model-check models --harness codex

# 3) 通过本地 Harness 运行全面检测（同步产出交互式 HTML + A4 排版 PDF）
model-check check --harness claude --preset standard --out-html
model-check check --harness agy -m gemini-3-pro-high --preset quick --out-html
model-check check --harness codex --preset quick --out-html

# 4) 通过本地 Harness 进行稳定性与并发压测
model-check stability --harness claude --seq 4 --waves 2 --concurrency 3 --out-html
```

> 若 `~/.local/bin` 不在 `PATH` 中，可在仓库目录用 `npm run cli --` 代替 `model-check`，或执行 `bash ~/.gemini/config/skills/model-check/scripts/model-check.sh`。更多高级参数与环境变量请见 [`.agents/skills/model-check/references/cli-options.md`](./.agents/skills/model-check/references/cli-options.md)。

### 3. 启动本地 Web Studio 可视化控制台

```bash
# 生产模式（编译后单端口服务）
npm run build && npm start
# 或通过 CLI 指定端口启动
model-check ui --port 4789

# 开发模式（前后端热重载）
npm run dev
```

打开浏览器访问 `http://127.0.0.1:4789` 即可在可视化检测工作台中自由切换 HTTP API / 本地 Harness 模式，查看实时进度并导出 JSON / Markdown / 独立 HTML / A4 PDF 报告。

在 HTTP API 模式填写 Base URL 和 API Key 后，点击「获取模型列表」或「获取模型 + 协议」。可按协议筛选、展开查看详情，并导出当前筛选结果的 JSON。协议探测过程中可以停止查询。

也可直接向本地服务的 `POST /api/discover` 发送 JSON。仅查目录时省略 `probeProtocols`，需要实测时将它设为布尔值 `true`。返回结构与 CLI 的 `--json` 一致。

```json
{ "baseUrl": "https://api.example.com/v1", "apiKey": "your-api-key", "probeProtocols": true, "modelConcurrency": 3 }
```

Web 页面可分别设置“探测并发”和“检测并发”。`POST /api/discover` 和 `POST /api/audits` 都接受整数 `modelConcurrency`（1–8），仅查模型目录时不会发起协议测试。

---

## 运行产出物目录与 Git 忽略规范

所有运行产出物统一归档在 `./output/` 目录下（默认已被 `.gitignore` 忽略，不会被误提交到 Git）：

```text
output/                          # 已加入 .gitignore（可通过 MODEL_CHECK_OUTPUT_DIR 自定义）
├── history.sqlite               # 本地 SQLite 历史记录（可通过 MODEL_CHECK_DB_PATH 自定义）
└── reports/                     # CLI / Skill 默认报告导出目录（HTML / A4 PDF / Markdown / JSON）
    ├── model-check-report-YYYYMMDD-HHmmss.html
    └── model-check-report-YYYYMMDD-HHmmss.pdf
```

- `--out-html` / `--out-pdf` / `--out-md` / `--out-json` **省略路径**时，自动生成带时间戳的文件到 `./output/reports/`。
- 使用 `--out-html` 时会自动在同一目录生成同名 A4 排版 `.pdf`（传入 `--no-pdf` 可关闭）。
- 传入**纯文件名**（如 `--out-html report.html`）时，自动写入 `./output/reports/report.html`（或通过 `--out-dir <dir>` 指定目录）。
- 传入**包含目录分隔符的显式路径**（如 `./custom/report.html` 或 `/tmp/report.html`）时，按指定路径写入并自动创建父目录。

---

## 安全与隐私保障

- 远程答题密钥通过子进程环境传入。请使用受信任的执行节点，限制对容器配置、进程环境和报告的访问。
- **全链路自动脱敏**：所有鉴权与敏感头（`Authorization`、`x-api-key`、`x-goog-api-key`、`api-key`、`Cookie`、`Set-Cookie`、`Proxy-Authorization`）均完整脱敏为 `[REDACTED]`（仅保留如 `Bearer [REDACTED]` 的方案前缀，不暴露任何密钥首尾片段）；URL 中的敏感查询参数（`key`、`api_key`、`token` 等）以及上游报错、响应头、正文预览中偶发回显的密钥内容也会被自动替换。
- **Base URL 清洗**：拒绝包含内嵌账号密码的 URL，并在写入报告前剥离查询参数。
- **仓库安全规则**：`.env`、`.env.*`（保留 `.env.example`）、`output/`、`reports/`、`.model-check/` 与 `*.sqlite*` 均已配置在 [`.gitignore`](./.gitignore) 中。

---

## 项目目录结构

```text
.
├── src/
│   ├── cli/                     # Commander 命令行入口
│   ├── server/                  # 本地 HTTP + SSE Web Studio 服务端
│   └── core/
│       ├── auditor.ts           # 全维度审计主编排器
│       ├── http-client.ts       # 流式计时、指标提取与全链路脱敏客户端
│       ├── paths.ts             # 统一 output/ 产出路径解析模块
│       ├── storage.ts           # Node 原生 SQLite 历史持久化
│       ├── url-resolver.ts      # 多协议 Base URL 归一化解析器
│       ├── attachments.ts       # 程序化 OCR PNG 与 PDF 1.4 生成器
│       ├── locale.ts            # 本机系统语言自动检测（zh / en）
│       ├── html-reporter.ts     # 中英双语单文件 HTML 与 A4 打印展开排版引擎
│       ├── pdf-reporter.ts      # Headless Chrome A4 PDF 生成器
│       ├── reporters.ts         # 终端 ANSI 与 Markdown 报告格式化器
│       ├── harness/             # 本地 Claude Code / AGY / Codex 调用器与启动即失败预检
│       ├── fingerprint/         # Dubias 89 模型、ModelTrace v6 开集与贝叶斯分词器引擎
│       ├── intelligence/        # 权威基准分级与 Dynamic v4 7 维防降智引擎（含 Node VM 沙箱验算）
│       ├── protocol/            # OpenAI Chat/Responses、Anthropic、Gemini 与供应商画像
│       ├── performance/         # 流式 TTFT / TPOT / ITL / TPS 基准压测
│       ├── stability/           # 串行基线 + 多波次并发突刺稳定性压测
│       └── boundary/            # 阶梯长上下文、超时恢复与 Unicode 边界套件
├── scripts/
│   └── install.sh               # 一键安装 CLI + 多 Agent Skill 脚本
├── web/                         # React 19 + Vite + Tailwind CSS Web Studio 前端
├── data/                        # 内置离线开源指纹、分词器与权威基准参考库（SimpleQA/SuperGPQA/BBEH/ARC/LCB）
├── tests/                       # Vitest 单元测试与 Mock 网关端到端测试
├── .agents/skills/model-check/  # 可移植 Antigravity Skill 包
└── output/                      # 运行产出物目录（已 gitignore）
```

---

## 开发与测试

```bash
npm run typecheck   # 全量 TypeScript 类型检查（服务端、核心引擎、CLI 与前端）
npm test            # 运行 Vitest 单元测试与端到端 Mock 网关测试
npm run build       # 构建 dist/（服务端 + CLI + Web Studio 静态资源）
```

---

## 开源协议与致谢

本项目基于 [MIT License](./LICENSE) 开源。

内置的开源参考库与基准题目来自 [Ikaleio/dubias](https://github.com/Ikaleio/dubias)、[xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace)、[SimpleQA Verified](https://huggingface.co/datasets/google/simpleqa-verified)、[SuperGPQA](https://huggingface.co/datasets/m-a-p/SuperGPQA)、[BBEH](https://github.com/google-deepmind/bbeh)、[ARC-AGI-2](https://github.com/arcprize/ARC-AGI-2) 与 [LiveCodeBench](https://github.com/LiveCodeBench/LiveCodeBench)，完整声明与致谢请见 [NOTICE.md](./NOTICE.md)。
