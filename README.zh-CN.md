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
- **Layer 1 · 主动数字行为指纹**：内置 [Dubias](https://github.com/Ikaleio/dubias) 84 模型校准检测器（Hellinger + Ordered Blocks + Positional Head + WebAssembly Shortlist Rerank v2 + 序列形态伪随机门控）与 [ModelTrace](https://github.com/xqy2006/ModelTrace) v6 开集拒绝归因引擎（支持库外模型拒绝判定），零外部下载即可本地离线评分。
- **Layer 2 · 自适应贝叶斯分词器探针**：内置 62 类分词器 / 72 组探针库，自适应规划请求识别底层真实分词器家族，并通过首尾双基线检测**隐式系统提示词注入开销**与**基线漂移**。
- **Layer 3 · 协议与密码学签名取证**：
  - 核验响应 `model` / `modelVersion` 回传一致性。
  - 执行 **Anthropic Thinking Signature 篡改校验**（正常原样回放带签名思考块应返回 `200`，篡改 `signature` 字节后正版官方通道必须严格 `400` 拒绝，识破静默剥离思考块或套壳代理）。
  - 观测 Thinking 回放输入 Token 计量，并自动识别代理缓冲假流式。
- **Layer 4 · 权威基准能力分级与动态防降智体系**：基于 **619 次禁工具（`toolCalls = 0`）实机标定**，融合五大业界权威基准（`Google DeepMind SimpleQA Verified`、`SuperGPQA-Hard`、`BBEH`、`ARC-AGI-2`、`LiveCodeBench v6 2025 AtCoder ARC`）与自研 **Dynamic v4 7 维参数化防降智套件**（含 48k RULER 时态聚合与 Node `vm` 沙箱实跑）。提供 **`quick`/`fast`（6 组快题，~40s）**、**`standard`（Golden-12，默认，~1.5–3.5m）**、**`deep`（Balanced-14 + Dynamic v4 完整 7 维，21 组）**三档预设，100% 离线确定性判分（零主观裁判模型、零 Docker），可清晰区分旗舰 / 中杯 / 轻量 / 降智模型档位。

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

## 支持检测的对象与模型覆盖清单

ModelCheck 的支持范围分为**「不限型号的通用全维度检测」**与**「内置离线参考库的主动真伪指纹归因」**两个层次：

### 1. 通用全维度检测（不限具体模型型号）
以下任意接入点上的**任何模型 ID** 均可执行完整的**协议/Harness 能力兼容矩阵、跨协议多模态防丢图、确定性防降智体检、TTFT/TPOT/TPS 性能基准、并发稳定性压测、超长上下文防截断边界与 Token 计费双向对账**：
- **HTTP API 接入点**：兼容 **OpenAI Chat Completions**、**OpenAI Responses API**、**Anthropic Messages API** 或 **Google Gemini Native** 协议的任意官方接口、聚合中转站、云代理或自建推理服务。
- **本地已认证 CLI Harness**：本机已完成登录认证的 **Claude Code（`claude`）**、**Antigravity（`agy`）** 或 **OpenAI Codex（`codex`）** 中的任意可用模型。

### 2. 「真伪防套壳指纹归因」内置离线参考库覆盖清单

未收录在指纹库中的模型会被清晰标注为 `未收录`，并照常完成其余全部能力、协议、延迟、稳定性、边界与计费检测；已收录模型则会直接输出 **Top-K 身份匹配概率**与真伪裁决：

#### ① Dubias 行为指纹库（16 个家族 · 共 84 个模型，[`data/bank_meta.json`](./data/bank_meta.json)）

| 家族 | 数量 | 收录模型 |
| :--- | :---: | :--- |
| **Claude** | 13 | `claude-haiku-4.5`, `claude-sonnet-4.6`, `claude-opus-4.6`, `claude-opus-4.7`, `claude-opus-4.8`, `claude-sonnet-5`, `claude-opus-5`, `claude-fable-5`, `claude-fable-5.1`, `claude-fable-5.2`, `claude-haiku-5.5`, `claude-sonnet-5.5`, `claude-opus-5.5` |
| **GPT** | 13 | `gpt-4o`, `gpt-5.4`, `gpt-5.5`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-6-sol`, `gpt-6-luna`, `gpt-6-astra`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.3-astra` |
| **Gemini** | 12 | `gemini-2.5-pro`, `gemini-3.1-pro-preview`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-3.7-flash`, `gemini-3.8-flash`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-helium` |
| **DeepSeek** | 8 | `deepseek-v3.2`, `deepseek-v4-flash`, `deepseek-v4-flash-0731`, `deepseek-v4-pro`, `deepseek-v4-pro-0813`, `deepseek-v4.1-flash`, `deepseek-v4.1-flash-1017`, `deepseek-v4.1-flash-1214` |
| **Qwen** | 6 | `qwen3.8-max-0902`, `qwen3.8-27b`, `qwen3.8-omni-flash`, `qwen3.8-flash`, `qwen4-max`, `qwen4-35b-a3b` |
| **GLM** | 5 | `glm-5.2`, `glm-5.3`, `glm-5.3-flash`, `glm-5.3-flashx`, `glm-5.4` |
| **Muse** | 5 | `muse-spark-1.2`, `muse-spark-1.3`, `muse-wonder`, `muse-ember`, `muse-ember-1.1` |
| **MiMo** | 4 | `mimo-v2.5`, `mimo-v2.5-pro`, `mimo-v2.6-flash`, `mimo-v2.6-pro` |
| **Grok** | 3 | `grok-4.5`, `grok-4.6`, `grok-4.7` |
| **Kimi** | 3 | `kimi-k2.8-preview`, `kimi-k3`, `kimi-k3.1-pro` |
| **Hunyuan** | 3 | `hy4-preview`, `hy4`, `hy4-flash` |
| **Seed** | 3 | `seed-2.0-mini`, `seed-2.0-lite`, `seed-2.1-turbo` |
| **Step** | 2 | `step-5-preview`, `step-5` |
| **MiniMax** | 2 | `minimax-m3.1-flash`, `minimax-m4` |
| **SWE / Ergo** | 2 | `swe-2.1`, `ergo-1.0` |

#### ② ModelTrace v6 开集拒绝库（22 个模型，[`data/modeltrace_bank.json`](./data/modeltrace_bank.json)）
- 覆盖 **GPT-5.4 – GPT-6.2**（12 款）与 **Claude 4.5 – Claude 5.5**（10 款），并支持**库外未知模型开集拒识（Open-Set Rejection）**。

#### ③ 自适应贝叶斯分词器探针库（62 类分词器 / 30+ 厂商，[`data/tokenizer_bank.json`](./data/tokenizer_bank.json)）
- 覆盖 OpenAI（`o200k_base`、`cl100k_base` 等）、Google（Gemma 1–4 / Gemini）、Meta（Llama 1–4）、Mistral（Tekken / SentencePiece）、DeepSeek（V2–V4）、Qwen（1–3.5+）、智谱 GLM（ChatGLM2–GLM-5）、Moonshot Kimi（K2/K3）、MiniMax、百度文心 ERNIE、腾讯混元 Hunyuan、字节豆包 Seed、InternLM、Yi、Cohere、Falcon、Granite 等主流开源与商用分词器。

#### ④ 权威能力基准离线题库（[`data/industry_benchmark_bank.json`](./data/industry_benchmark_bank.json)）
- 内置离线打包的 **60 题 `SimpleQA Verified`**、**10 题 `SuperGPQA-Hard`（10 选 1）**、**12 题 `BBEH-Semantic`（3 组）**、**`ARC-AGI-2` 公开真题（`faa9f03d`）** 以及 **`LiveCodeBench v6` 2025 AtCoder ARC 193B（含 14 个官方公开+隐藏压测用例）**，配合 **Dynamic v4 参数化 7 维防降智生成器**，全程零外网拉取、零 Docker、零 LLM-as-a-Judge。

---

## 权威能力分级与防降智评测题库体系（Benchmark Methodology）

传统中转站检测往往只做简单问答或依赖另一个大模型做主观打分（LLM-as-a-Judge），既容易被题库背题蒙混过关，又难以分辨**「同家族不同档位偷换」**（例如用 `Haiku` / `Luna` 冒充 `Opus` / `Astra`，或悄然调低推理预算 `reasoning effort`）。ModelCheck Layer 4 经过 **619 次严格禁工具（`toolCalls = 0`）实机标定**，建立了一套 **MECE 正交、100% 本地程序化确定性验算、按预设分级可选** 的能力评测体系：

### 1. 三档可选预设分级（Presets）

| 预设 (`--preset`) | 套件名称 | 每轮调用数 / 判分项 | 默认轮数 | 4 并发参考耗时 | 核心覆盖与适用场景 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **`quick`**（别名 **`fast`**） | **Fast-6 极速核心体检** | 6 组 / 33 项 | 1 轮 | **~40 秒** | `SimpleQA` 20 题 + `SuperGPQA-Hard` 5 题 + `BBEH` 4 题 + `Dynamic v4` T1 组合规划 & T3 依赖图 VM 反例。适合快速冒烟与大批量初筛。 |
| **`standard`**（默认推荐） | **Golden-12 五维权威基准** | 12 组 / 62+ 项 | 1 轮 | **~1.5–3.5 分钟** | 5 大 MECE 权威维度精确加权：**35% SimpleQA (40 题) + 15% SuperGPQA (10 题) + 20% BBEH (8 题) + 15% ARC-AGI-2 & U1 (2 题) + 15% LiveCodeBench v6 & T7 48k RULER (2 题)**。在耗时与梯度区分度间达到最优平衡。 |
| **`deep`** | **Balanced-14 + Dynamic v4 完整 7 维** | 21 组 / 115 项 | 2 轮 | **~5–10 分钟** | 完整 `SimpleQA` 60 题 + `SuperGPQA` 10 题 + `BBEH` 12 题 + `ARC-AGI-2` & `U1` + `LiveCodeBench` + **全部 7 维 Dynamic v4（T1–T7 零重复）**，配合多独立 Session 采样输出降智概率与 Wilson 95% 置信区间，适合深度取证与混合池切流审计。 |

> 任意预设均可通过 `--degradation-rounds <1-10>` 自定义独立 Session 轮数；每轮自动注入独立 Session Nonce 并对题目顺序/动态参数做确定性轮换，防止网关前缀缓存作弊。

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
- **T7 · ~48k Token 超长上下文脏日志指针交换与时态聚合（对标 NVIDIA RULER-Extreme）**：每轮动态偏移初始寄存器与噪声哈希，防截断、防中段失忆。

### 3. Golden-12 实测参考分

GPT 与 Claude 的历史参考分来自 619 次本地 CLI 实测，测试时禁用了工具（`toolCalls = 0`）。

| 模型家族与型号 | Golden-12 加权总分 | 档位判定 | SimpleQA (35%) | SuperGPQA (15%) | BBEH-Sem (20%) | ARC + U1 (15%) | LCB + T7 (15%) | 4 并发参考耗时 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`gpt-6.3-astra`**（高思考 / 中思考） | **80.5 / 76.5** | `Frontier` 旗舰 | 76.3 | 86.7 | 31.3 | 83.3 / 74.3 | 100.0 | ~83s |
| **`gpt-6.2-sol`** | **68.0** | `Strong` 强力中杯 | 66.3 | 83.3 | 31.3 | 50.0 | 100.0 | ~113s |
| **`gpt-6-luna`** | **31.6** | `Degraded/Weak` 轻量弱模 | 26.3 | 36.7 | 25.0 | 0.0 | 0.0 | ~68s |
| **`claude-opus-5.5`** | **72.4** | `Frontier` 旗舰 | 62.5 | 80.0 | 37.5 | 50.0 | 83.3 | ~3.7m |
| **`claude-sonnet-5.5`** | **57.9** | `Strong` 强力中杯 | 56.3 | 83.3 | 31.3 | 33.3 | 66.7 | ~3.8m |
| **`claude-fable-5.2`**（前代偏代码模型） | **49.5** | `Lightweight` 轻量偏科 | 53.8 | 80.0 | 18.8 | 33.3 | 75.0（LCB 50%） | ~3.6m |
| **`claude-haiku-5.5`** | **39.4** | `Lightweight` 轻量级 | 47.5 | 83.3 | 12.5 | 33.3 | 50.0 | ~3.5m |

**Gemini 4 本地基线**于 2026 年 12 月 25 至 26 日使用 Antigravity CLI 1.6.4（`agy`）实测。每个模型固定 `medium`，按 `standard` 同题复测 4 轮，每轮 12 组。参考分按题组跨轮均值加权后保留一位小数，报告首页显示整数。仅 `standard` 使用这组参考分。

| 本地模型 ID | 加权参考分 | 第 1 至 4 轮 | SimpleQA | SuperGPQA | BBEH | ARC + U1 | LCB + T7 |
| :--- | ---: | :--- | ---: | ---: | ---: | ---: | ---: |
| `gemini-4-hydrogen-medium` | **68.3** | 69 / 67 / 69 / 68 | 60.6 | 100 | 53.1 | 43.3 | 100 |
| `gemini-4-neon-medium` | **82.1** | 84 / 81 / 82 / 81 | 75.6 | 100 | 53.1 | 100 | 100 |
| `gemini-4-carbon-medium` | **79.2** | 84 / 75 / 83 / 75 | 65.6 | 100 | 75 | 75 | 100 |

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
npm run install-skill   # 安装全局 Skill 并绑定当前本地仓库
```

### 1. CLI 命令行使用 — HTTP API 模式

推荐通过环境变量传入 `MODEL_CHECK_BASE_URL` 和 `MODEL_CHECK_API_KEY`（参考 [`.env.example`](./.env.example)），避免密钥留在 Shell 历史记录中：

```bash
export MODEL_CHECK_BASE_URL="https://api.example.com"
export MODEL_CHECK_API_KEY="your-api-key"

# 1) 发现并检查可用模型列表
model-check models

# 2) 运行全面模型质量检测（自动同步生成交互式 HTML + 同名 A4 排版 PDF 到 ./output/reports/）
# 预设可选：quick (别名 fast, 6 组快题 ~40s) | standard (Golden-12 默认 ~1.5–3.5m) | deep (Balanced-14 + Dynamic v4 完整 7 维)
# 报告语言默认跟随本机系统语言（中文系统出中文，非中文系统出英文），可用 --lang zh|en 覆盖
model-check check \
  -m claude-sonnet-4-6 \
  --preset standard \
  --out-html

# 极速冒烟（--preset fast 等价于 --preset quick）
model-check check \
  --model all \
  --preset fast \
  --out-html all-models-audit.html \
  --out-json all-models-audit.json

# 深度取证（Balanced-14 + Dynamic v4 完整 7 维，默认 2 轮独立 Session）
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

- **密钥仅在内存中流转**：API Key 绝不以明文写入本地磁盘、SQLite 历史库或任何导出的报告。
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
│       ├── fingerprint/         # Dubias 84 模型、ModelTrace v6 开集与贝叶斯分词器引擎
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
