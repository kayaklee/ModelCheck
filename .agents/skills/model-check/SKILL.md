---
name: model-check
description: >-
  Interactive LLM quality auditing workflow for both HTTP API endpoints (Base URL + API Key)
  and local authenticated CLI harnesses (Claude Code `claude`, Antigravity `agy`, OpenAI Codex `codex`).
  Use this skill whenever the user wants to audit, test, or verify an LLM API provider / relay / gateway
  or a local CLI harness: running immediate fail-fast auth preflight for local harnesses, discovering
  available models, checking whether models are authentic or spoofed/degraded (Dubias 84-model
  fingerprint + ModelTrace v6 open-set + adaptive Bayesian tokenizer + Thinking signature tamper
  forensics + deterministic anti-degradation tasks), probing multi-protocol compatibility (OpenAI Chat,
  OpenAI Responses, Anthropic Messages, Gemini Native) or local harness capabilities, measuring
  TTFT / TPOT / TPS latency, running stability & concurrency stress tests, accounting token usage &
  cost, and generating both a self-contained interactive HTML report and a fully-expanded A4 print-ready
  PDF report in the user's local system language (Chinese on Chinese locales, English otherwise).
---

# Model-Check · 一站式大模型质量检测 Skill

支持两种检测目标接入方式：
1. **HTTP API 接入点**：用户提供 `Base URL` + `API Key`（覆盖 OpenAI Chat / Responses、Anthropic Messages、Gemini Native 四大协议）。
2. **本地已认证 CLI Harness**：用户指定本地已登录的 `claude`（Claude Code）、`agy`（Antigravity CLI）或 `codex`（OpenAI Codex CLI）。任务启动后第一时间执行本地环境与登录态预检，**未安装或未完成登录认证将立即失败中止**。

最终自动生成**离线交互式单文件 HTML 报告**，并默认同步生成**匹配 A4 纸张排版的完整展开版 PDF 报告**（HTML 中所有点击展开的标签页、折叠明细与断言在 PDF 中全部优雅铺开）。报告语言默认跟随本机系统语言（中文系统生成中文，非中文系统生成英文）。

## 执行路径约定

- 辅助封装脚本：本 Skill 目录下的 [scripts/model-check.sh](./scripts/model-check.sh)（自动定位仓库或 `MODEL_CHECK_HOME`、检查并构建 `dist/`，再执行 CLI）
- 进阶参数文档：[references/cli-options.md](./references/cli-options.md)
- 默认产出目录：当前工作目录下的 `./output/reports/`（SQLite 历史默认写入 `./output/history.sqlite`，可通过 `MODEL_CHECK_OUTPUT_DIR` 覆盖）

---

## 标准交互流程

### Step 1 · 确定检测模式（HTTP API 或本地 Harness）

- 检查用户消息属于以下哪一种模式：
  - **模式 A（HTTP API）**：包含 `base_url` 与 `api_key`（缺少任意一项时直接向用户简明索取；说明 API Key 仅在本次探测内存中使用，报告与历史库中全部自动脱敏为 `[REDACTED]`）。
  - **模式 B（本地 Harness）**：用户指定了 `claude` / `claude code`、`agy` / `antigravity` 或 `codex`（无需索取 Base URL 和 API Key）。
- 若用户只说“帮我测一下模型质量”而未指定方式，直接询问其想检测 **HTTP API（提供 Base URL + API Key）** 还是 **本地 CLI Harness（`claude` / `agy` / `codex`）**。

### Step 2 · 环境预检 + 拉取模型列表，并立即弹出原生点选小组件 (`ask_question`)

根据用户选择的模式执行模型发现：

**模式 A（HTTP API）**：
```bash
bash "<skill_dir>/scripts/model-check.sh" \
  models -b "<base_url>" -k "<api_key>" --json
```

**模式 B（本地 Harness — 立即执行 fail-fast 认证预检）**：
```bash
bash "<skill_dir>/scripts/model-check.sh" \
  models --harness "<claude|agy|codex>" --json
```

> 提示：`<skill_dir>` 为本 `SKILL.md` 所在的目录路径。由于需要访问外部网络或本机 CLI 认证状态（如 `~/.claude`、`~/.codex`、`~/.gemini`），若在沙箱中报网络/权限错误，请对单条探测命令使用提权/联网权限重试。

- **本地 Harness 预检失败处理（Fail-Fast）**：
  - 若 `models --harness <name> --json` 返回非零退出码（例如未安装二进制、或未登录认证），**必须立即中止后续流程**，把具体错误和对应的登录命令（`claude auth login` / `codex login` / Antigravity 登录）如实报告给用户。
- 若 HTTP API 站点未开放 `/models` 接口或返回 0 个模型：如实告知 HTTP 状态码与原因，请用户提供要测试的模型 ID（逗号分隔）。
- 若成功拉取到模型（数量 ≥ 1）：

**⚠️ 强制交互铁律（禁止让用户在输入框手敲模型名）**：
1. 拿到 `models --json` 输出后的**同一回合内**，**严禁**只输出一张 Markdown 表格后就结束回合让用户打字回复！
2. 必须在输出简明模型列表摘要表的同时，**直接调用 `ask_question` 工具**，使用 Agent 原生的**勾选/单选交互小组件**让用户点选模型与检测深度（不要替用户拍板，也不要让用户手敲）。
3. 严格按以下结构调用 `ask_question`（注意：`options` 数组内**不要**手写序号，也**不要**自己加“其他/Other”选项，原生小组件会自动补充编号与自定义输入框）：

```json
{
  "questions": [
    {
      "question": "请选择要检测的模型（勾选首项将全测，也可直接点选任意一个或多个模型）",
      "is_multi_select": true,
      "options": [
        "(Recommended) 全部模型 (全测共 N 个)",
        "<model_id_1> [指纹库已收录]",
        "<model_id_2> [指纹库已收录]",
        "<model_id_3> [未收录]"
      ]
    },
    {
      "question": "请选择检测深度",
      "is_multi_select": false,
      "options": [
        "(Recommended) 标准体检 standard — 协议/Harness 能力体检 + 四维真伪防降智 + 极限边界与长上下文 + 性能 + 稳定性 + 用量对账",
        "快速冒烟 quick — 更快完成（含单图/基础能力与 16k 边界），适合多模型或全测",
        "深度取证 deep — 最大采样、96k 超长上下文阶梯与更高并发稳定性压测",
        "仅测稳定性与并发压测 stability — 专注 SLA、429/5xx、并发退化、流式卡顿与切流"
      ]
    }
  ]
}
```

- **模型选项拼装规则**：
  - 第 1 项固定为：`(Recommended) 全部模型 (全测共 N 个)`（单模型时可直接放该模型）。
  - 其余选项格式为：`<model_id> [指纹库已收录]` 或 `<model_id> [未收录]`（把 `inFingerprintBank` 状态直接写在点选项上）。
  - 若拉取到的模型数 `<= 15`，**全部**列为独立可点选项；若 `> 15`，优先列出前 14 个核心/指纹库已收录模型（其余可通过小组件自带的 Other 输入框补充）。

### Step 3 · 解析点选结果并执行检测，同步生成交互式 HTML + A4 排版 PDF

用户提交 `ask_question` 点选小组件后：
1. 组装待测模型参数：
   - 若用户勾选了包含 `全部模型` 的选项 → 使用 `--model all`
   - 否则 → 提取用户勾选的每个模型选项开头的原始 `<model_id>`（去掉末尾的 ` [指纹库已收录]` / ` [未收录]` 标签），拼成逗号分隔字符串 `--model "model-a,model-b"`
2. 报告路径与语言规则：
   - 保存到 `./output/reports/model-check-report-<YYYYMMDD-HHmmss>.html`；CLI 在写入 `.html` 的同时会**自动生成同名 A4 纸张排版 PDF**（`./output/reports/model-check-report-<YYYYMMDD-HHmmss>.pdf`），无需额外参数（若用户明确不需要 PDF 可加 `--no-pdf`）。
   - 报告语言默认自动检测本机系统语言（`--lang auto`：中文系统生成中文，非中文系统生成英文）；仅在用户明确指定语言时传入 `--lang zh` 或 `--lang en`。
3. 执行审计命令：

**模式 A（HTTP API · 全面检测）**：
```bash
bash "<skill_dir>/scripts/model-check.sh" \
  check \
  -b "<base_url>" \
  -k "<api_key>" \
  --model "<selected_models_or_all>" \
  --preset "<quick|standard|deep>" \
  --out-html "./output/reports/model-check-report-<YYYYMMDD-HHmmss>.html"
```

**模式 B（本地 Harness · 全面检测）**：
```bash
bash "<skill_dir>/scripts/model-check.sh" \
  check \
  --harness "<claude|agy|codex>" \
  --model "<selected_models_or_all>" \
  --preset "<quick|standard|deep>" \
  --out-html "./output/reports/model-check-report-<YYYYMMDD-HHmmss>.html"
```

**若用户选择了“仅测稳定性与并发压测”**：
```bash
# HTTP API 模式：
bash "<skill_dir>/scripts/model-check.sh" \
  stability -b "<base_url>" -k "<api_key>" \
  --model "<selected_models_or_all>" \
  --seq 5 --waves 3 --concurrency 4 \
  --out-html "./output/reports/model-check-stability-<YYYYMMDD-HHmmss>.html"

# 本地 Harness 模式：
bash "<skill_dir>/scripts/model-check.sh" \
  stability --harness "<claude|agy|codex>" \
  --model "<selected_models_or_all>" \
  --seq 5 --waves 3 --concurrency 4 \
  --out-html "./output/reports/model-check-stability-<YYYYMMDD-HHmmss>.html"
```

> 耗时提示：单个模型 `quick` 约需 1.5–3 分钟，`standard` 约需 3–5 分钟；本地 Harness 单次子进程调用略慢于直连 HTTP，建议将 `NotificationTimeoutSeconds` 设为充足值（例如 `模型数 × 420`，最高 `1800` 秒），并在后台运行等待系统唤醒通知，不要循环轮询。

### Step 4 · 返回 HTML + A4 PDF 双报告与结构化总结

审计完成后：
1. 第一时间给出**两个可点击的本地报告链接**：
   - 离线交互式 HTML 报告：`[report-name.html](file:///absolute/path/to/report.html)`（支持多模型排序筛选、6 大交互标签页、明细折叠展开、中英文一键切换、深浅色主题切换）
   - A4 排版 PDF 报告：`[report-name.pdf](file:///absolute/path/to/report.pdf)`（所有点击展开的标签页、折叠明细、防降智任务断言与探针细节均已完整铺开，匹配 A4 纸张分页打印与分享）
2. 在回复中附上一张简明摘要表（模型 ID、综合评级、真实性结论、协议/Harness 兼容分、稳定性 SLA、TTFT/TPOT/TPS、总 Token 与估算费用）及最关键的风险提示（如网关丢弃 `json_schema`、HTTP 200 静默丢图、触发 429 限流、疑似套壳或降智等）。
3. **安全红线**：回复文本、日志摘录及保存的报告路径中**绝对不要**出现完整明文 `api_key`。
