---
name: model-check
description: >-
  Interactive LLM API quality auditing workflow. Use this skill whenever the user wants to
  audit, test, or verify an LLM API provider / relay / gateway using a Base URL and API Key:
  discovering available models, checking whether models are authentic or spoofed/degraded
  (Dubias 84-model fingerprint + ModelTrace v6 open-set + adaptive Bayesian tokenizer +
  Thinking signature tamper forensics + deterministic anti-degradation tasks), probing
  multi-protocol compatibility (OpenAI Chat, OpenAI Responses, Anthropic Messages, Gemini Native),
  measuring TTFT / TPOT / TPS latency, running API stability & concurrency stress tests,
  accounting token usage & cost, and generating a single self-contained interactive HTML report.
---

# Model-Check · 一站式大模型质量检测 Skill

当用户提供（或准备提供）大模型 API 的 `Base URL` 与 `API Key` 进行质量检测时，严格按以下 4 步执行，让用户无需手敲任何复杂 CLI 参数即可通过原生点选小组件完成全维度审计并拿到单文件交互式 HTML 报告。

## 执行路径约定

- 辅助封装脚本：本 Skill 目录下的 [scripts/model-check.sh](./scripts/model-check.sh)（自动定位仓库或 `MODEL_CHECK_HOME`、检查并构建 `dist/`，再执行 CLI）
- 进阶参数文档：[references/cli-options.md](./references/cli-options.md)
- 默认产出目录：当前工作目录下的 `./output/reports/`（SQLite 历史默认写入 `./output/history.sqlite`，可通过 `MODEL_CHECK_OUTPUT_DIR` 覆盖）

---

## 标准交互流程

### Step 1 · 收集 Base URL 与 API Key

- 检查用户消息中是否同时包含 `base_url` 与 `api_key`。
- 若缺少任意一项，直接向用户简明索取（说明 API Key 仅在本次探测内存中使用，报告与历史库中全部自动脱敏为 `[REDACTED]`，不会明文落盘）。

### Step 2 · 拉取模型列表并立即弹出原生点选小组件 (`ask_question`)

先探测目标站点的模型列表（自动并行尝试 OpenAI `/v1/models`、Anthropic `/v1/models`、Gemini `/v1beta/models`）：

```bash
bash "<skill_dir>/scripts/model-check.sh" \
  models -b "<base_url>" -k "<api_key>" --json
```

> 提示：`<skill_dir>` 为本 `SKILL.md` 所在的目录路径。由于需要访问外部网络，若在沙箱中报网络错误，请对单条探测命令使用联网权限重试。

- 若目标站点未开放 `/models` 接口或返回 0 个模型：如实告知 HTTP 状态码与原因，请用户提供要测试的模型 ID（逗号分隔）。
- 若成功拉取到模型（数量 $\ge 1$）：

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
        "(Recommended) 标准体检 standard — 协议与供应商画像 + 跨协议多模态OCR/PDF防丢图 + 四维真伪防降智 + 极限边界与长上下文 + 性能 + 稳定性 + 用量对账",
        "快速冒烟 quick — 更快完成（含单图OCR防丢图与16k边界），适合多模型或全测",
        "深度取证 deep — 最大采样、96k超长上下文阶梯与更高并发稳定性压测",
        "仅测 API 稳定性与并发压测 stability — 专注 SLA、429/5xx、并发退化、流式卡顿与切流"
      ]
    }
  ]
}
```

- **模型选项拼装规则**：
  - 第 1 项固定为：`(Recommended) 全部模型 (全测共 N 个)`（单模型时可直接放该模型）。
  - 其余选项格式为：`<model_id> [指纹库已收录]` 或 `<model_id> [未收录]`（把 `inFingerprintBank` 状态直接写在点选项上，方便用户边看边勾选）。
  - 若拉取到的模型数 `<= 15`，**全部**列为独立可点选项；若 `> 15`，优先列出前 14 个核心/指纹库已收录模型（其余可通过小组件自带的 Other 输入框补充）。

### Step 3 · 解析点选结果并执行检测，生成单一交互式 HTML 报告

用户提交 `ask_question` 点选小组件后：
1. 组装待测模型参数：
   - 若用户勾选了包含 `全部模型` 的选项 → 使用 `--model all`
   - 否则 → 提取用户勾选的每个模型选项开头的原始 `<model_id>`（去掉末尾的 ` [指纹库已收录]` / ` [未收录]` 标签），拼成逗号分隔字符串 `--model "model-a,model-b"`
2. 确定 HTML 报告保存路径：
   - 统一保存在当前工作目录下的输出目录：`./output/reports/model-check-report-<YYYYMMDD-HHmmss>.html`（CLI 会自动创建父目录；若直接传 `--out-html` 不带文件名也会自动输出到 `./output/reports/`）。
3. 执行审计命令并一次性生成包含全部结果的单文件交互式 HTML 报告：

**常规全面检测（`quick` / `standard` / `deep`）**：
```bash
bash "<skill_dir>/scripts/model-check.sh" \
  check \
  -b "<base_url>" \
  -k "<api_key>" \
  --model "<selected_models_or_all>" \
  --preset "<quick|standard|deep>" \
  --out-html "./output/reports/model-check-report-<YYYYMMDD-HHmmss>.html"
```

**若用户选择了“仅测 API 稳定性”**：
```bash
bash "<skill_dir>/scripts/model-check.sh" \
  stability \
  -b "<base_url>" \
  -k "<api_key>" \
  --model "<selected_models_or_all>" \
  --seq 5 --waves 3 --concurrency 4 \
  --out-html "./output/reports/model-check-stability-<YYYYMMDD-HHmmss>.html"
```

> 耗时提示：单个模型 `quick` 约需 1.5–3 分钟，`standard` 约需 3–5 分钟；一次测试多个或全部模型时，请将 `NotificationTimeoutSeconds` 设为充足值（例如 `模型数 × 360`，最高 `1800` 秒），并在后台运行等待系统唤醒通知，不要循环轮询。

### Step 4 · 返回 HTML 报告与结构化总结

审计完成后：
1. 第一时间给出可点击的本地 HTML 报告链接：`[report-name.html](file:///absolute/path/to/report.html)`，并说明该报告为**零外链离线交互式单文件 HTML**：
   - 顶部为执行总览与**可排序、可筛选的多模型汇总对比表**；
   - 点击表格中的任意模型行或「查看详情 ↓」可直接平滑跳转至下方该模型的深度详情；
   - 每个模型内置六大交互标签页（真实性与防降智、多协议与供应商特征画像+跨协议多模态防丢图矩阵、API 稳定性与并发压测 SVG 时序图、极限边界与超长上下文防截断、TTFT/TPOT/TPS 性能图、用量统计与本地自计双向对账）与深浅色主题切换。
2. 在回复中附上一张简明摘要表（模型 ID、综合评级、真实性结论、多协议兼容分、API 稳定性 SLA、TTFT/TPOT/TPS、总 Token 与估算费用）及最关键的风险提示（如网关丢弃 `json_schema`、HTTP 200 静默丢图、触发 429 限流、疑似套壳或降智等）。
3. **安全红线**：回复文本、日志摘录及保存的报告路径中**绝对不要**出现完整明文 `api_key`。
