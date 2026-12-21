<div align="center">

# ModelCheck

**大模型 API 质量、真实性防套壳、多协议兼容、稳定性与计费深度审计工具**

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English](./README.md) | **简体中文**

</div>

---

**ModelCheck**（`model-check`）是一款面向大模型 API 网关、中转站、云代理与自建推理服务的全维度质量审计工具，同时提供 **CLI 命令行**、**本地 Web Studio 可视化控制台**、**零外链离线交互式单文件 HTML 报告**，以及内置的 **Antigravity Skill**。

只需提供任意接口的 **Base URL** 与 **API Key**，即可本地离线打分并验证上游是否真实提供目标模型（防套壳、防静默降智）、探测多协议兼容细节与上游供应商画像、排查 HTTP 200 静默丢图/丢附件与长上下文静默截断、压测流式速度与并发稳定性，并对 Token 计费进行双向对账。

## 核心能力

### 1. 多协议模型列表发现（Model Discovery）
- 自动并行探测并汇总 `GET /v1/models`（OpenAI `Bearer` 与 Anthropic `x-api-key`）及 `GET /v1beta/models`（Gemini Native），支持游标分页拉取。
- 自动识别模型家族、推断可用协议、解析推理档位（Reasoning Efforts）并自动比对内置指纹库收录状态。

### 2. 四维模型真实性与防降智取证（Authenticity & Anti-Degradation）
- **Layer 1 · 主动数字行为指纹**：内置 [Dubias](https://github.com/Ikaleio/dubias) 84 模型校准检测器（Hellinger + Ordered Blocks + Positional Head + WebAssembly Shortlist Rerank v2 + 序列形态伪随机门控）与 [ModelTrace](https://github.com/xqy2006/ModelTrace) v6 开集拒绝归因引擎（支持库外模型拒绝判定），零外部下载即可本地离线评分。
- **Layer 2 · 自适应贝叶斯分词器探针**：内置 62 类分词器 / 72 组探针库，自适应规划请求识别底层真实分词器家族，并通过首尾双基线检测**隐式系统提示词注入开销**与**基线漂移**。
- **Layer 3 · 协议与密码学签名取证**：
  - 核验响应 `model` / `modelVersion` 回传一致性。
  - 执行 **Anthropic Thinking Signature 篡改校验**（正常原样回放带签名思考块应返回 `200`，篡改 `signature` 字节后正版官方通道必须严格 `400` 拒绝，识破静默剥离思考块或套壳代理）。
  - 观测 Thinking 回放输入 Token 计量，并自动识别代理缓冲假流式。
- **Layer 4 · 确定性防降智能力体检**：5 项 100% 程序化自动判分的高区分度任务（唯一最优解约束调度、6 步确定性状态机推演、多约束严格指令遵循、120 条长上下文账本聚合与针检索、隐蔽代码缺陷精准诊断），不依赖主观裁判模型。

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

### 8. 交互式单文件 HTML 报告、Web Studio 与 Antigravity Skill
- **零外链离线单文件 HTML 报告**：顶部内置执行总览与**可排序/可筛选的多模型汇总对比表**，点击任意模型行平滑跳转下方深度详情（含 6 大交互标签页、脱敏原始请求/响应展开、SVG 图表与深浅色主题切换）。
- **本地 Web Studio 控制台**：实时查看 SSE 探测进度、展开探针断言与证据、管理本地 SQLite 历史记录、一键导出 JSON / Markdown / 独立 HTML 报告。
- **Antigravity Skill 集成**：内置 [`.agents/skills/model-check/SKILL.md`](./.agents/skills/model-check/SKILL.md)，在对话中直接提供 Base URL 与 API Key 即可弹窗勾选模型与深度并自动产出 HTML 报告。

---

## 快速开始

环境要求：**Node.js ≥ 22**（使用原生 `fetch`、`WebAssembly` 与 `node:sqlite`）。

```bash
git clone https://github.com/kayaklee/ModelCheck.git
cd ModelCheck
npm install
npm run build
```

### 1. CLI 命令行使用

推荐通过环境变量传入 `MODEL_CHECK_BASE_URL` 和 `MODEL_CHECK_API_KEY`（参考 [`.env.example`](./.env.example)），避免密钥留在 Shell 历史记录中：

```bash
export MODEL_CHECK_BASE_URL="https://api.example.com"
export MODEL_CHECK_API_KEY="your-api-key"

# 1) 发现并检查可用模型列表
npm run cli -- models

# 2) 运行全面模型质量检测（支持单模型、逗号分隔多模型或 --model all 全测）
# 直接传 --out-html（不带路径）会自动在 ./output/reports/ 下生成带时间戳的 HTML 报告
npm run cli -- check \
  -m claude-sonnet-4-6 \
  --preset standard \
  --out-html

# 传入纯文件名也会自动归档至 ./output/reports/
npm run cli -- check \
  --model all \
  --preset quick \
  --out-html all-models-audit.html \
  --out-json all-models-audit.json

# 3) 专项 API 稳定性与并发压测
npm run cli -- stability \
  -m claude-sonnet-4-6 \
  --seq 5 --waves 3 --concurrency 4 \
  --out-html

# 4) 查看本地 SQLite 历史记录（位于 ./output/history.sqlite）
npm run cli -- history
```

> 更多高级参数、模块开关与 `quick` / `standard` / `deep` 预设说明请见 [`.agents/skills/model-check/references/cli-options.md`](./.agents/skills/model-check/references/cli-options.md)。

### 2. 启动本地 Web Studio 可视化控制台

```bash
# 生产模式（编译后单端口服务）
npm run build && npm start
# 或通过 CLI 指定端口启动
npm run cli -- ui --port 4789

# 开发模式（前后端热重载）
npm run dev
```

打开浏览器访问 `http://127.0.0.1:4789` 即可使用可视化检测工作台。

### 3. 一键安装为全局 Antigravity Skill

```bash
npm run build
npm run install-skill
```

该命令会将 Skill 安装到 `~/.gemini/config/skills/model-check`，并自动在本地记录你的仓库路径（不污染 Git 追踪文件）。安装后只需在对话中发送 Base URL 和 API Key，即可通过原生多选框勾选模型并自动生成交互式 HTML 报告到 `./output/reports/`。

---

## 运行产出物目录与 Git 忽略规范

所有运行产出物统一归档在 `./output/` 目录下（默认已被 `.gitignore` 忽略，不会被误提交到 Git）：

```text
output/                          # 已加入 .gitignore（可通过 MODEL_CHECK_OUTPUT_DIR 自定义）
├── history.sqlite               # 本地 SQLite 历史记录（可通过 MODEL_CHECK_DB_PATH 自定义）
└── reports/                     # CLI / Skill 默认报告导出目录（HTML / Markdown / JSON）
    └── model-check-report-YYYYMMDD-HHmmss.html
```

- `--out-html` / `--out-md` / `--out-json` **省略路径**时，自动生成带时间戳的文件到 `./output/reports/`。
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
│       ├── html-reporter.ts     # 零外链交互式单文件 HTML 报告生成器
│       ├── reporters.ts         # 终端 ANSI 与 Markdown 报告格式化器
│       ├── fingerprint/         # Dubias 84 模型、ModelTrace v6 开集与贝叶斯分词器引擎
│       ├── intelligence/        # 确定性防降智能力体检套件
│       ├── protocol/            # OpenAI Chat/Responses、Anthropic、Gemini 与供应商画像
│       ├── performance/         # 流式 TTFT / TPOT / ITL / TPS 基准压测
│       ├── stability/           # 串行基线 + 多波次并发突刺稳定性压测
│       └── boundary/            # 阶梯长上下文、超时恢复与 Unicode 边界套件
├── web/                         # React 19 + Vite + Tailwind CSS Web Studio 前端
├── data/                        # 内置离线开源指纹与分词器参考库（MIT 协议）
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

内置的 MIT 开源模型指纹参考库与分词器参考库来自 [Ikaleio/dubias](https://github.com/Ikaleio/dubias) 与 [xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace)，完整声明与致谢请见 [NOTICE.md](./NOTICE.md)。
