<div align="center">

# ModelCheck

**Full-Spectrum LLM API Quality, Authenticity, Multi-Protocol Compatibility, Stability & Cost Auditing Suite**

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md)

</div>

---

**ModelCheck** (`model-check`) is a comprehensive auditing toolkit built for LLM API gateways, third-party relays, cloud proxies, self-hosted inference servers, and **local authenticated AI CLI harnesses (`claude` / Claude Code, `agy` / Antigravity, `codex` / OpenAI Codex)**. It ships with a **CLI**, a **local Web Studio dashboard**, **zero-CDN self-contained interactive HTML reports**, **automatically co-generated A4 print-ready PDF reports**, and an **Agent Skill**.

Provide either an **HTTP API (`Base URL` + `API Key`)** or a **local authenticated harness (`--harness claude | agy | codex`)** to verify whether an endpoint is serving the authentic model without spoofing or silent degradation, measure true streaming speed and concurrency resilience, detect silent multimodal/context drops, and audit token billing accuracy — all locally with offline reference banks.

> **One-Prompt Install for AI Agents** — paste this single sentence to Antigravity, Claude Code, Codex, or any coding agent to install both the CLI codebase and the `model-check` Skill automatically:
>
> ```text
> Please install ModelCheck (CLI + Agent Skill) on my machine by running `curl -fsSL https://raw.githubusercontent.com/kayaklee/ModelCheck/main/scripts/install.sh | bash` (clone & build the repo, link the `model-check` CLI, and install the `model-check` skill), then verify with `model-check harnesses` and tell me the installed paths.
> ```

## Key Capabilities

### 1. Dual Input Modes: HTTP API Endpoints & Local CLI Harnesses
- **HTTP API Discovery**: Automatically probes and aggregates `GET /v1/models` (OpenAI `Bearer` & Anthropic `x-api-key`) and `GET /v1beta/models` (Gemini Native) with pagination cursor support.
- **Local Authenticated Harnesses (`claude` / `agy` / `codex`)**: Audit local Claude Code (`claude`), Antigravity CLI (`agy`), or OpenAI Codex CLI (`codex`) directly without pasting API keys.
  - **Fail-Fast Environment & Auth Pre-Flight**: Immediately verifies the local binary and active login status (`claude auth status` / `agy usage --json` / `codex login status`) right at task startup — aborting immediately with clear login instructions if missing or unauthenticated.
  - Runs local harness capability probes (streaming NDJSON, native JSON Schema enforcement, instruction adherence, reasoning/effort) alongside authenticity fingerprinting, anti-degradation, performance, stability, and boundary suites.
- Classifies model families, inferred compatible protocols, supported reasoning effort levels, and cross-references bundled fingerprint banks.

### 2. Four-Layer Model Authenticity & Anti-Degradation Forensics
- **Layer 1 · Active Behavioral Number Fingerprinting**: Bundles the [Dubias](https://github.com/Ikaleio/dubias) 89-model calibrated detector (Hellinger + Ordered Blocks + Positional Head + WebAssembly Shortlist Rerank v2 + pseudo-random sequence-shape gate) and the [ModelTrace](https://github.com/xqy2006/ModelTrace) v6 open-set rejection engine — 100% local offline scoring with zero external downloads.
- **Layer 2 · Adaptive Bayesian Tokenizer Probing**: Built-in 62-class / 72-probe Bayesian tokenizer reference bank to identify the underlying tokenizer family while measuring **hidden system-prompt injection overhead** and **baseline drift** via dual start/end baselines.
- **Layer 3 · Protocol & Cryptographic Signature Forensics**:
  - Verifies echoed `model` / `modelVersion` consistency.
  - Runs **Anthropic Thinking Signature Tamper Verification** (replays an intact signed thinking block expecting HTTP 200, then mutates bytes in `signature` expecting strict HTTP 400 rejection — exposing proxies that silently strip thinking blocks or route to unofficial backends).
  - Measures thinking-block replay input-token accounting and detects proxy-buffered fake SSE streams.
- **Layer 4 · Frontier Capability Tiering & Dynamic Anti-Degradation Suite**: Empirically calibrated across **619 tool-disabled (`toolCalls = 0`) live runs**, combining five authoritative public benchmarks (`Google DeepMind SimpleQA Verified`, `SuperGPQA-Hard`, `BBEH`, `ARC-AGI-2`, `LiveCodeBench v6 2025 AtCoder ARC`) with our parameterized **Dynamic v4 7-Dimension Anti-Degradation Guards** (including ~48k-token RULER temporal ledger & local Node `vm` execution). **`instant`** screens a few measured items once. Three presets support tiering — **`quick`/`fast` (6 fast groups, 3 rounds)**, **`standard` (Golden-12, default, 4 rounds)**, and **`deep` (Balanced-14 + Full Dynamic v4 7-Dim, 21 groups, 5 rounds)** — 100% deterministic local grading (zero LLM-as-a-Judge, zero Docker) with clean tier separation across Frontier, Strong Mid-Tier, Lightweight, and Degraded models.

### 3. Multi-Protocol Compatibility Matrix (50+ Fine-Grained Probes) & Provider Fingerprinting
- Smart Base URL normalization for any shape (`https://host/api`, `https://host/v1`, `https://host/compatible-mode/v1`, or full completion URLs).
- **Five Protocol Surfaces**:
  - **Auxiliary & Auth**: `/v1/models` (`Bearer` & `x-api-key`), `/v1/models/{id}`, invalid key 401/403 rejection, nonexistent model error envelope, `/v1/messages/count_tokens`, `/v1/responses/compact`, and `GET /v1/responses` method contract.
  - **OpenAI Chat Completions (`/v1/chat/completions`)**: Basic completion, SSE + `stream_options.include_usage` + `[DONE]` + incremental streaming check, `system`/`developer` roles, multi-turn context, `max_completion_tokens` & `stop`, strict `json_schema`, `auto`/`forced`/streaming/parallel tool calling with 2-turn tool loop, `reasoning_effort`, Prompt Cache (seed → hit), and `max_tokens=-1` boundary validation.
  - **OpenAI Responses API (`/v1/responses`)**: Basic & SSE event lifecycle, `instructions` + multi-turn, streaming strict `text.format` JSON Schema, stateless `function_call` → `function_call_output` loop, `reasoning.effort`, Prompt Cache (`prompt_cache_key`), and boundary validation.
  - **Anthropic Messages API (`/v1/messages`)**: `x-api-key` vs `Bearer` auth matrix, full SSE state machine, string & block-array `system` + `stop_sequences`, auto/streaming tool use & `tool_result` loop, `output_config.format` JSON Schema, `document` Citations (`char_location`), Adaptive vs Extended Thinking, **Thinking Signature tamper forensics**, `cache_control: ephemeral`, and boundary validation.
  - **Google Gemini Native (`/v1beta/models/{m}:generateContent` & `:streamGenerateContent?alt=sse`)**: Native generation & SSE, `systemInstruction` + multi-turn, `responseSchema`, `functionDeclarations` loop preserving `thoughtSignature` & call IDs, and boundary validation.
- **Upstream Provider Fingerprinting**: Analyzes HTTP headers, response ID prefixes (`msg_01*`, `msg_bdrk_*`, `msg_vrtx_*`, `gen-*`, `chatcmpl-*`), error envelopes, and protocol translation discrepancies to infer whether the endpoint is First-Party Direct, AWS Bedrock, Google Vertex AI, Azure OpenAI, OpenRouter, or a custom multi-protocol relay.
- **Cross-Protocol Multimodal & Attachment Anti-Silent-Drop Matrix**: Dynamically generates randomized unfakeable OCR badge PNGs, dual-image order/sum tests, and valid PDF 1.4 documents with verification codes across all supported protocols — catching gateways that return **HTTP 200 while silently stripping images or PDFs**.

### 4. Boundary & Extreme Long-Context Anti-Truncation Suite
- **Stepped Long-Context Needle Ladder** (`16k` / `48k` / `96k` tokens): Places unique verification codes at Head, Middle, and Tail positions to detect silent server-side context truncation or middle-context loss.
- **Timeout Abort Recovery**: Cancels an in-flight request via `AbortController` and verifies the gateway recovers cleanly on subsequent requests without wedging sessions.
- **Output Truncation Signal & Unicode Integrity**: Verifies `finish_reason` / `stop_reason` under tight token budgets and round-trip preservation of CJK, emojis, and special escape characters.

### 5. Streaming Latency & Throughput Benchmarking (TTFT / TPOT / ITL / TPS)
- Separately measures **TTFB** (time to first byte), **First Reasoning** (first thinking delta), **TTFT** (first visible output token), **TPOT** (ms per decoded token), **Output TPS**, **ITL P95** (inter-token latency jitter), **Max Chunk Stall**, and automatically flags **buffered/fake SSE streams**.

### 6. API Stability & Concurrency Burst Stress Testing
- Two-phase streaming stress test (**Sequential Baseline + Multi-Wave Concurrent Bursts**).
- Reports **Availability SLA (%)**, HTTP status breakdown (`429` rate limits / `5xx` / timeouts / network errors), longest consecutive failure streak, **burst TTFT / TPOT degradation ratio**, latency jitter CV%, mid-stream drops / empty responses, and **dynamic routing drift** (model ID switching under load).

### 7. Token Usage Accounting & Bidirectional Billing Audit
- Normalizes `inputTokens`, `uncachedInputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `visibleOutputTokens`, `reasoningTokens`, and `totalTokens` across all four protocols.
- Reconciles reported usage against an independent local BPE-style estimator on pure-text requests to flag **suspected token inflation**, arithmetic mismatches, usage reporting coverage, cache hit ratio, and per-module estimated cost (USD).

### 8. Bilingual Interactive HTML + A4 Print-Ready PDF Reports, Web Studio & Agent Skill
- **Automatic Local-Language Reports (`zh` / `en`)**: Automatically matches your OS locale — generating **Chinese (`zh`)** on Chinese systems and **English (`en`)** on all non-Chinese systems (override anytime via `--lang auto|zh|en`, or switch live inside the HTML report).
- **Zero-CDN Single-File Interactive HTML**: Executive summary KPI strip, sortable/filterable multi-model comparison table (click any model row to smooth-scroll to deep-dive details), 6 interactive tabs per model, expandable raw redacted request/response evidence, inline SVG charts, language switcher, and dark/light theme toggle.
- **Co-Generated A4 Print-Ready PDF**: Whenever `--out-html` is requested (or via `--out-pdf` / Web Studio), ModelCheck automatically generates a matching **A4 portrait PDF** where every click-to-expand HTML section (all 6 model tabs, collapsible details, task assertions, and probe evidence) is fully laid out with editorial A4 pagination, crisp light print styling, and zero clipping.
- **Local Web Studio**: Switch seamlessly between HTTP API and Local Harness modes, monitor real-time SSE audit progress, inspect assertions and evidence, browse SQLite history, and export JSON / Markdown / HTML / A4 PDF.
- **Agent Skill**: Built-in workflow in [`.agents/skills/model-check/SKILL.md`](./.agents/skills/model-check/SKILL.md) supporting both HTTP API and local harness auditing with native interactive model selection.

---

## How capability tasks run

All capability tasks, including SimpleQA, explicitly request `medium` reasoning. Local runs use the login selected by `--harness`. For an API target each question starts the selected agent in a fresh temporary home and working directory with the supplied gateway and key. Both are removed after the process exits. Other remote probes, including protocol, fingerprint, latency and stability checks, still call HTTP endpoints directly. The report records the mode, client, requested effort and setup errors under `authenticity.antiDegradation.execution`.

| Remote model | Client | Gateway endpoint |
| --- | --- | --- |
| GPT / o series | [Codex](https://developers.openai.com/codex/config-reference/) | `/v1/responses` |
| Claude | [Claude Code](https://code.claude.com/docs/en/llm-gateway-rollout) | `/v1/messages` |
| Gemini | [Antigravity CLI](https://antigravity.google/docs/gemini-api/) (`agy`) | `/v1beta/models/{model}:streamGenerateContent` |
| Unmatched family or missing CLI | mini-swe-agent | `/v1/chat/completions` (non-streaming) |

For remote Gemini tasks, ModelCheck registers gateway aliases such as `external-gemini-4-carbon` and `tenant/gemini-4-neon` in the temporary `agy` settings for each question. Requests keep the full alias and ask for `medium` effort. Your local settings stay unchanged. The CLI still resolves built-in effort variants such as `gemini-4-neon-medium`.

ModelCheck recognizes aliases such as `external-gpt-6.3-astra` and passes the original ID to Codex. If no suitable client is available before a remote question starts, mini-swe-agent answers once with tools disabled. A failed native call is never resubmitted through a different client. Local login mode always uses the selected harness.

With Python 3.10+ and venv, run `npm run setup:mini` or point `MODEL_CHECK_MINI_PYTHON` at a Python environment with mini-swe-agent 3.1.0 and requests. Use `--no-degradation` to skip them. Install clients on `PATH` or set `MODEL_CHECK_CODEX_BIN`, `MODEL_CHECK_CLAUDE_BIN` and `MODEL_CHECK_AGY_BIN`. Extra HTTP headers are unsupported for remote `agy`. The `--api-format` flag does not change the capability route. The `--effort` flag applies to fingerprinting only. The provider controls the actual reasoning budget.

## Codex reasoning quality

Set `MODEL_CHECK_BASE_URL` and `MODEL_CHECK_API_KEY` to run three serial grid probes on a named model. This command skips discovery, agent clients and self-diagnosis.

```sh
npm run cli -- check --model gpt-6.2-astra --codex-quality-only --out-html --no-pdf
```

Quick, standard and deep audits automatically include three potentially billable calls per eligible model. Use `--no-codex-quality` or clear the GPT quality checkbox in the advanced web settings to opt out. CLI checks that disable both protocol and fingerprint probes require an explicit `--codex-quality` to add the grid. Set `--codex-quality-rounds` to 1–10. Each round runs once without retries. Each probe draws one of four grids independently with replacement. Use `--question-mode repeat` for the first grid or `--question-mode variant` for a fixed rotation. Capability tasks still repeat by default.

- Names are matched by model family. For unknown aliases, an existing majority from calibrated Dubias or an accepted ModelTrace result must identify GPT with at least 80% confidence. Open-set rejections, conflicting strong evidence and known non-GPT families are skipped. Fingerprints never select a version-specific baseline. Standalone grid checks match names only.
- Eligible targets are GPT / Codex HTTP API models with `auto` or `responses` selected. Include `openai_responses` if restricting surfaces. Local harnesses and the instant preset do not run these probes.
- Each request streams one turn through `/v1/responses` with high reasoning effort, automatic summaries and encrypted content requested. Read reasoning counts from `usage.output_tokens_details.reasoning_tokens`. The probe stores numeric answers, measurements, model IDs and timing, omitting prompts, summary text and ciphertext. Capability tasks retain their medium effort.
- [Historical ranges](data/codex_quality_baselines.json) cover `gpt-6-astra` and `gpt-6.2-astra` separately. Matching ignores path prefixes, snapshot dates and `-latest`. All versions receive a verdict based on the current run, even if a historical range is unavailable. Source ranges are approximate and lack per-sample effort labels and historical TPOT.
- [Azure reference samples](data/codex_quality_azure_reference.json) come from a confirmed Azure OpenAI endpoint. Each of `gpt-6.2-astra`, `gpt-6.2-sol` and `gpt-6.3-astra` has three redacted measurements on the first grid. These observations are shown separately for the same model. They never identify the provider or change the thresholds.
- Limits are 180 reasoning tokens, a 60% share of total output tokens, 45 summary characters and 4500 bytes of encrypted content. One excess is suspect. Two or more, a wrong or unparseable completed answer, or a model mismatch trigger the rule. HTTP 403 raises suspicion. Timeouts, refusals, truncation and missing usage cannot establish normal performance. TPOT covers visible decoding only and can be unavailable for buffered, short or non-streamed replies.
- The [OpenAI direct reference](data/codex_quality_openai_reference.json) contains 120 high-effort samples collected on 2026-12-30. Each of `gpt-6.2-astra`, `gpt-6.2-sol` and `gpt-6.3-astra` ran each of the four grids ten times. Reports show matched model and grid P50 and P95 using nearest ranks and separate sample counts. Three Sol replies had no measurable TPOT, leaving 37 values. All references are for comparison only.
- The original sub-club per-round evidence, score and verdict are retained. A lone summary or reasoning share excess counts as an observation only if a completed HTTP 200 response has the right answer, a verified matching model and positive in-range reasoning tokens and encrypted bytes. Fingerprint-only aliases, multiple excesses and hard failures receive no exemption.
- A majority of planned rounds must trigger the rule for an overall hit. Any remaining hit or non-exempt warning yields suspicion. Otherwise a majority of normal and observation rounds yields normal, with insufficient coverage left inconclusive. See `ruleCounts`, `observationRounds` and `verdict` under `models[].codexQuality`. Gateways can rotate accounts. The result describes this run only. Usage is tracked separately with no grading weight. Quality-only reports have a null overall score and grade.

## Supported Targets & Model Coverage

ModelCheck separates **universal auditing** (works with *any* model ID) from **active behavioral fingerprint attribution** (requires the model to be enrolled in the bundled offline reference banks):

### 1. Universal Full-Spectrum Auditing (Any Model ID)
Every model exposed through the following interfaces supports full **protocol/harness compatibility probing**, **cross-protocol multimodal anti-silent-drop verification**, **streaming TTFT / TPOT / TPS measurement**, **concurrency stability stress testing**, **long-context anti-truncation boundary testing**, and **bidirectional token billing reconciliation**:
- **HTTP API Endpoints**: Any provider, relay, proxy, or self-hosted server speaking **OpenAI Chat Completions**, **OpenAI Responses API**, **Anthropic Messages API**, or **Google Gemini Native**.
- **Local Authenticated CLI Harnesses**: Any model configured in local **Claude Code (`claude`)**, **Antigravity (`agy`)**, or **OpenAI Codex (`codex`)**.

### 2. Bundled Offline Authenticity & Anti-Spoofing Reference Banks

Models not listed in the fingerprint banks are clearly labeled `Unlisted` and still complete the remaining protocol, latency, stability, boundary, and billing checks.

#### Dubias Behavioral Fingerprint Bank (89 Models across 17 Families — [`data/bank_meta.json`](./data/bank_meta.json))

| Family | Count | Enrolled Models |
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

#### ModelTrace v6 Open-Set Rejection Bank (23 Models — [`data/modeltrace_bank.json`](./data/modeltrace_bank.json))
- Covers **GPT-5.4 – GPT-6.3** (13 models) and **Claude 4.5 – Claude 5.5** (10 models) with calibrated **open-set unknown rejection** for out-of-bank models.

#### Adaptive Bayesian Tokenizer Bank (62 Classes across 30+ Labs — [`data/tokenizer_bank.json`](./data/tokenizer_bank.json))
- Covers OpenAI (`o200k_base`, `cl100k_base`, etc.), Google (Gemma 1–4 / Gemini), Meta (Llama 1–4), Mistral (Tekken / SentencePiece), DeepSeek (V2–V4), Qwen (1–3.5+), Zhipu GLM (ChatGLM2–GLM-5), Moonshot Kimi (K2/K3), MiniMax, Baidu ERNIE, Tencent Hunyuan, ByteDance Seed, InternLM, Yi, Cohere, Falcon, Granite, and more.

#### Bundled Offline Industry Benchmark Bank ([`data/industry_benchmark_bank.json`](./data/industry_benchmark_bank.json))
- Bundles **60 `SimpleQA Verified`** facts, **10 `SuperGPQA-Hard` (10-option)** graduate questions, **12 `BBEH-Semantic`** pragmatic/counterfactual items (3 groups), an official compact **`ARC-AGI-2`** evaluation puzzle (`faa9f03d`), and **`LiveCodeBench v6` 2025 AtCoder ARC 193B** (with 14 official public + hidden stress tests) alongside our **Dynamic v4 7-Dimension Parameterized Anti-Degradation Generators** — zero runtime downloads, zero Docker, zero LLM-as-a-Judge.

---

## Frontier Capability Tiering & Anti-Degradation Benchmark Methodology

Conventional API checkers rely on trivial sanity prompts or subjective LLM-as-a-Judge scoring, which fails to catch **same-family tier downgrades** (e.g., quietly routing a flagship `Opus` / `Astra` request to `Haiku` / `Luna`, or throttling reasoning effort under load). ModelCheck Layer 4 was empirically calibrated across **619 strictly tool-disabled (`toolCalls = 0`) live runs** to deliver an **MECE, 100% deterministic, preset-tiered** evaluation suite:

### 1. Selectable Preset Tiers (`instant` · `quick`/`fast` · `standard` · `deep`)

| Preset (`--preset`) | Suite | Calls / Graded Items | Default Rounds | Capability + fingerprint calls | Coverage & Best Use Case |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **`instant`** | **Instant screening** | 0–3 single items | 1 fixed round | 0–3 + 3 | Dubias and ModelTrace fingerprints plus items with measured separation. |
| **`quick`** (alias **`fast`**) | **Fast-6 Rapid Core** | 6 groups / 33 items | 3 rounds | 18 + 9 | 20 `SimpleQA` + 5 `SuperGPQA-Hard` + 4 `BBEH` + `Dynamic v4` T1 Combinatorial Planning & T3 Reactive-Graph VM Counterexample. Ideal for fast smoke checks and wide screening. |
| **`standard`** *(default)* | **Golden-12 5-Pillar Frontier** | 12 groups / 62+ items | 4 rounds | 48 + 12 | 5 calibrated MECE pillars: **35% SimpleQA (40Q) + 15% SuperGPQA (10Q) + 20% BBEH (8Q) + 15% ARC-AGI-2 & U1 (2) + 15% LiveCodeBench v6 & T7 48k RULER (2)**. Best speed-to-discrimination trade-off. |
| **`deep`** | **Balanced-14 + Full Dynamic v4 7-Dim** | 21 groups / 115 items | 5 rounds | 105 + 15 | Full 60 `SimpleQA` + 10 `SuperGPQA` + 12 `BBEH` + `ARC-AGI-2` & `U1` + `LiveCodeBench` + **all 7 Dynamic v4 guards (T1–T7, zero duplication)** across independent sessions with Wilson 95% CI degradation probability estimation for forensic & mixed-pool audits. |

**Instant selection** matches aliases to [item-level observations](./data/instant_baseline.json) and uses Golden-12 tiers. The target and at least one model in the next tier down need ≥3 graded trials, including same-family controls in that tier when available. Target accuracy must be ≥75%. The highest observed accuracy in any lower tier must be ≤50% and trail the target by ≥40 percentage points. Items rank by this gap, control count and target sample size. Each of the top three runs once. Timeouts and missing grades are excluded. Astra, Sol, Neon, Carbon and Hydrogen currently have eligible items. Ambiguous or unsupported IDs and insufficient evidence produce fingerprints with a skip reason.

Instant ignores round overrides and skips unrelated probes and remote diagnosis. It yields no capability tier or degradation estimate. Explicit IDs skip discovery. Fingerprints default to the model family's protocol, adjustable with `--api-format`. The console and HTML display the Base URL without query or fragment. The HTML table shows same-suite references or item history in instant mode.

For the other three presets, sessions are independent. `--question-mode repeat` keeps the same questions and parameters across rounds. Use `variant` to rotate them. Set `--degradation-rounds` and `--fingerprint-rounds` independently from 1 to 10. Dubias and ModelTrace share three fresh responses each round and vote separately. Each requires a strict majority of planned rounds. Other modules, replacements and retries add to the per-model call counts above.

Timeouts apply per request. Questions in a batch share the same timer, including all 10 questions in each SimpleQA request.

| Task | First output | Idle after output | Output limit (tokens) |
| --- | ---: | ---: | ---: |
| Basic probes, performance and stability | 90 s | 60 s | 4,096 |
| Fingerprinting and diagnosis | 180 s | 120 s | 16,384 |
| SuperGPQA | 300 s | 180 s | CLI controlled |
| SimpleQA | 480 s | 240 s | CLI controlled |
| BBEH | 480 s | 240 s | CLI controlled |
| LiveCodeBench and Dynamic v4 T1–T7 | 600 s | 300 s | CLI controlled |
| ARC-AGI-2 and U1 optics | 900 s | 300 s | CLI controlled |

- `--timeout` overrides the first-output wait in milliseconds. Text, visible reasoning or tool arguments start the idle timer. A new high in cumulative output or reasoning tokens renews the current timer. Initial usage, repeated counts and heartbeats do not renew it. A CLI that buffers a whole answer may show its first output near completion.
- Codex reconnect notices remain in the event history. A later `turn.completed` and a clean exit allow a recovered answer to be graded. Unresolved disconnects and explicit failures still count as errors.
- Fingerprint and diagnosis HTTP calls may retry once with twice the budget after a confirmed cutoff, up to 65,536 tokens. Usage includes all attempts. Boundary probes keep deliberate limits. Performance and stability measure the first call. Native clients manage their own output limits and internal retries. The mini-swe-agent adapter sends one Chat Completions request per task.
- Wrong and malformed complete answers receive grades. Incomplete requests are ungraded. Task means are weighted only if every task has a grade and overall coverage reaches 80%. Below-threshold frequency requires two complete rounds. The 619 historical runs provide context only.

### 2. Authoritative Benchmark Provenance & Deterministic Local Verifiers

#### A. Five Industry-Standard Public Benchmarks (`data/industry_benchmark_bank.json`)

| MECE Pillar | Golden-12 Weight | Benchmark Provenance | What It Measures & Anti-Bias Design | Deterministic Local Verifier |
| :--- | :---: | :--- | :--- | :--- |
| **1. Parametric Factual Capacity** | **35%** | **Google DeepMind SimpleQA Verified** (`google/simpleqa-verified`) | Pure parametric memory depth and long-tail factual precision (no web search, no tools) — sharpest signal against smaller-parameter substitutions; deterministic cross-index shuffling eliminates sequential row-recall bias | Unicode folding (Icelandic/Polish diacritics) + multi-format date matcher (ISO, US, UK, abbreviations) + currency/integer & call-sign exact matcher |
| **2. Graduate Multidisciplinary Reasoning** | **15%** | **SuperGPQA-Hard** (`m-a-p/SuperGPQA`, 10-choice) | Hard graduate 10-option (`A–J`, 10% random baseline) questions spanning Clinical Medicine, Signal Processing, Applied Economics, Law, Electrical Engineering, Control Theory, Physics, and Systems Science | Strict `A–J` exact option match |
| **3. Implicit Semantic & Pragmatic Reasoning** | **20%** | **Google DeepMind BBEH** (`google-deepmind/bbeh`) | Pronoun disambiguation (`disambiguation_qa`), causal counterfactual judgment (`causal_understanding`), collaborative taste clustering (`movie_recommendation`), variant adjective-order induction (`hyperbaton`), humor captioning (`nycc`), and sarcasm triples (`sarc_triples`) | Format-exact target matching per subtask |
| **4. Zero-Shot Fluid Spatial Abstraction** | **15%** | **ARC-AGI-2 Public Eval** (`arcprize/ARC-AGI-2`, `faa9f03d`) + **ARC-Style U1 4-Optics** | Pure visual-spatial rule induction from 4 grid examples with zero textual rule hints, predicting a `12×12` output grid; `U1` composes CW/CCW mirrors, beam splitters, portal pairs, and color-mixing intersections | Exact 144-cell grid check (official strict `100/0` scoring on `ARC-AGI-2` with per-cell accuracy diagnostics; live physics simulator for `U1`) |
| **5. Algorithmic Synthesis & Long-Context Temporal Join** | **15%** | **LiveCodeBench v6** (`2025-02` AtCoder `arc193_b` *Broken Wheel*) + **RULER-Extreme T7** (~48k tokens) | Post-2025 contest problem resisting pretraining contamination; `T7` executes committed pointer swaps (`STATE_SWAP`), rollback filtering (`commit=false`), and temporal pod-tier billing joins across 760 uniform log lines (~48k tokens) | **Isolated Node.js `vm` sandbox** executing all **14 official public + hidden AtCoder stress tests** (1000ms timeout/test, zero Docker); live ground-truth state machine for `T7` |

#### B. Parameterized Dynamic v4 7-Dimension Anti-Degradation Guards (`T1–T7`)

- **T1 · Combinatorial Planning, Exact DP & Minimax** (*FrontierMath / GSM-NoOp style*): Constrained `C_6`-with-diagonals walk DP + twisted 8-coin 2-player minimax game (programmatically verified to have a strictly unique non-greedy optimal opening move) + constrained 8-vertex 4-coloring with operational distractor.
- **T2 · 4-Round Cipher Inversion + `10^9` Coupled Functional Graph** (*CRUXEval-I/O Extreme*): Invert a 4-round bijective Feistel-affine cipher over `Z_41` via modular inverses + exact accumulated score over `10^9` steps (mod `10^9+7`) on a non-coprime 2-pointer 16-node functional graph.
- **T3 · Incremental Reactive Graph State-Downgrade Counterexample** (*Node `vm` Differential Execution*): Audits an incremental DAG computation engine that passes simple chains, diamonds, and early-cutoff tests, requiring the model to synthesize a valid counterexample triggering a subtle `DIRTY → MAYBE_DIRTY` downgrade bug — verified live against the reference evaluator in Node `vm`.
- **T4 · 160-Word Dense-Bank 10-Word Ring & Anti-Injection** (*IFEval-Frontier*): Satisfies 10 simultaneous constraints (closed 10-word ring, forbidden letters `{e,a,s,r}`, zero double letters, exact length profile, 10 distinct starts, strictly ascending even-index initials, exact checksums) while ignoring an embedded `<untrusted_note>` injection payload.
- **T5 · 8-Step Stateful Agent Tool Queue** (*BFCL v3 Multi-Turn Hard*): Executed earlier calls mutate rolling multi-currency refund budgets and `(service, env)` mutation locks for subsequent steps, combined with waiver expiration, scope mismatch, stateful DB blocks, JST→UTC conversion, and SSO rules.
- **T6 · 20-Clause 4-Way UNSAT Core & Multi-World Epistemic Abstention** (*AbstentionBench-Frontier*): Requires extracting the exact minimal 4-clause unsatisfiable core `["C4","C11","C16","C20"]`, applying retroactive effective-date math and ACV exemptions, and distinguishing globally invariant vs. underdetermined multi-world logic variables.
- **T7 · ~48k-Token Pointer-Swap & Temporal Billing Stream** (*NVIDIA RULER-Extreme*): Rotates initial state registers and telemetry hashes per session to catch silent truncation and middle-context attention collapse.

### 3. Measured Golden-12 reference scores

The table lists the reference scores used in `standard` reports, highest first. The models were measured in separate runs under different conditions. A dash (—) marks an unreported value.

| Model | Score | Tier | SimpleQA<br>(35%) | SuperGPQA<br>(15%) | BBEH-Sem<br>(20%) | ARC + U1<br>(15%) | LCB + T7<br>(15%) | Rounds 1–4 | Time (4×) |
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

**GPT and Claude** scores come from 619 local CLI runs with tools disabled (`toolCalls = 0`). Weighting the displayed subscores gives different totals from the historical scores. The table preserves the totals used in reports. The original Astra results distinguish `high` and `medium` only for the total and ARC + U1, so both rows share the other values. Fable 5.2 is a prior-generation model focused on code.

**Gemini 4** scores come from Antigravity CLI 1.6.4 (`agy`) runs on December 25–26, 2026. Each model ran the same 12 groups four times at `medium` effort. We averaged the four scores for each group, applied the group weights, and rounded the total to one decimal place. The report overview displays whole numbers. Only `standard` uses these Gemini scores.

The [measurement record](./data/gemini_standard_baseline.json) lists question variants, weights, scores, and retries by round. Quota limits left 43 groups unanswered and one group timed out. We retried only those 44 groups and kept every graded response, including zeros. For Carbon's `ind.bbeh_movie_hyper` in rounds 1, 2 and 4, we increased the wait for first output from 8 to 20 minutes, as recorded in `extendedWait`. The default timeout may leave this group unanswered.

- **Capability Tier Scale**: `Frontier` (**≥ 70**) · `Strong` (**55–69**) · `Lightweight` (**38–54**) · `Degraded / Weak` (**< 38**).
- **Dynamic v4 Throttling Sensitivity**: Healthy mid/frontier models score ~**100.0** across Dynamic v4 at standard reasoning effort, while lightweight models (`gpt-6-luna`) collapse to **37.3** (missing all 7 dimensions) and throttling effort down to `low` drops `haiku` to **66.3** and `astra` to **91.3** — immediately exposing silent reasoning-budget throttling or weak-model substitution.

---

## Quick Start

Requires **Node.js ≥ 22** (uses built-in `fetch`, `WebAssembly`, and `node:sqlite`). A4 PDF generation uses your local Chrome / Chromium / Edge browser (no extra npm bloat).

### Option A · One-Prompt Install (Paste to Any AI Agent)

Simply paste this one sentence to your AI Agent (Antigravity, Claude Code, Codex, Cursor, etc.):

```text
Please install ModelCheck (CLI + Agent Skill) on my machine by running `curl -fsSL https://raw.githubusercontent.com/kayaklee/ModelCheck/main/scripts/install.sh | bash` (clone & build the repo, link the `model-check` CLI, and install the `model-check` skill), then verify with `model-check harnesses` and tell me the installed paths.
```

### Option B · One-Line Terminal Install

```bash
curl -fsSL https://raw.githubusercontent.com/kayaklee/ModelCheck/main/scripts/install.sh | bash
```

This idempotently clones/updates the repo into `~/.model-check/repo`, installs dependencies, builds the CLI & Web Studio, symlinks `~/.local/bin/model-check`, and installs the `model-check` Skill into `~/.gemini/config/skills/model-check` (plus `~/.claude/skills` / `~/.codex/skills` / `~/.agents/skills` when detected).

### Option C · Manual Clone

```bash
git clone https://github.com/kayaklee/ModelCheck.git
cd ModelCheck
npm install
npm run build
npm run setup:mini
npm run install-skill   # Install global Skill pointing to this checkout
```

### Docker and Jenkins

The [Dockerfile](./Dockerfile) targets Linux AMD64 and ARM64 and includes Codex 0.180.0, Claude Code 2.1.358, agy 1.6.4, mini-swe-agent 3.1.0, Chromium and CJK fonts. BuildKit runs all four clients against a loopback gateway with synthetic credentials and external networking disabled. Set the two gateway variables and `MODEL_ID` before the last command, which calls your live provider.

```bash
docker build -t model-check .
docker run --rm --network=none --entrypoint node model-check scripts/smoke-harnesses.mjs
mkdir -p output
docker run --rm -e MODEL_CHECK_BASE_URL -e MODEL_CHECK_API_KEY \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/output:/output" \
  model-check check --model "$MODEL_ID" --preset quick --lang zh \
  --out-json audit.json --out-html audit.html
```

The [seven parameterized Jenkins jobs](./jenkins/README.md) cover model listing, protocol discovery, four audit presets and a dedicated GPT quality job. The standalone job runs only the grid probes on selected GPT / Codex models. In the ModelCheck view, select **Build with Parameters** and enter `BASE_URL` and the password parameter `API_KEY`. Audits fetch the catalog and pause for up to 30 minutes without holding an executor. Open **Input** on the build, check the models to audit, and confirm. The separate protocol discovery job accepts an optional list of IDs in `MODELS`.

Use the [Jenkinsfile](./Jenkinsfile) on a trusted Linux agent with Docker. Set `MODEL_CHECK_BASE_URL` on the agent or job and store the API key as a Secret text credential named `model-check-api-key`. Supply `MODELS` as comma-separated model IDs and select `PRESET` (default `quick`). Jenkins injects the key during evaluation and archives JSON, diagnostic digest, HTML and PDF. A missing capability score (except when instant has no eligible items) or a missing PDF fails the build and retains available reports.

### 1. CLI Usage — HTTP API Mode

Using environment variables (`MODEL_CHECK_BASE_URL` / `MODEL_CHECK_API_KEY`) is recommended so API keys are never saved in your shell history (see [`.env.example`](./.env.example)):

```bash
export MODEL_CHECK_BASE_URL="https://api.example.com"
export MODEL_CHECK_API_KEY="your-api-key"

# 1) Read the model catalog without sending generation requests
model-check models
model-check models --ids-only  # One complete model ID per line

# Test protocols for each model. Generation charges may apply.
model-check models --protocols
model-check models --protocols --model-concurrency 4 --json > model-protocols.json

# 2) Run a comprehensive quality audit (auto-generates BOTH HTML + sibling A4 PDF in ./output/reports/)
# Presets: instant (1 round) | quick (alias: fast, 6 fast groups 3 rounds) | standard (Golden-12, default 4 rounds) | deep (Balanced-14 + Dynamic v4 7-dim)
# Language defaults to your OS locale (Chinese on Chinese OS, English otherwise); override with --lang zh|en
model-check check \
  -m claude-sonnet-4-6 \
  --preset standard \
  --out-html

# Instant screening with the exact gateway alias
model-check check -m external-gpt-6.3-astra --preset instant --out-html

# Rapid smoke audit (--preset fast is an alias for --preset quick)
model-check check \
  --model all \
  --model-concurrency 2 \
  --preset fast \
  --out-html all-models-audit.html \
  --out-json all-models-audit.json

# Deep forensic audit (Balanced-14 + Full Dynamic v4 7-dim, 5 rounds by default)
model-check check -m claude-opus-5-5 --preset deep --out-html

# Skip PDF or write PDF to a custom path
model-check check -m claude-sonnet-4-6 --out-html --no-pdf
model-check check -m claude-sonnet-4-6 --out-pdf custom-a4.pdf --lang en

# 3) Run focused API stability & concurrency stress testing
model-check stability \
  -m claude-sonnet-4-6 \
  --seq 5 --waves 3 --concurrency 4 \
  --out-html

# 4) List saved SQLite history runs (stored in ./output/history.sqlite)
model-check history
```

`models` lists the models visible to the supplied key. If the gateway exposes no catalog, the command reports the problem and stops. With `--protocols`, it sends one short text request per unique model for each of OpenAI Chat (`openai`), OpenAI Responses (`responses`), Anthropic Messages (`anthropic`) and Gemini Native (`gemini`). Each confirmed text protocol gets a separate SSE request. Specific parameter, authentication or path mismatches can trigger a fallback request. Both modes accept `-b <base-url> -k <api-key>` and run independently of an audit.

Catalog probes and automatic format selection start at 256 output tokens. If the response indicates truncation or reasoning used the entire budget without visible text, that sample gets one retry at 1024 tokens. Requests may incur charges. HTTP 429, 503 and timeouts stay unconfirmed without a budget retry.

In `--json` output, `models[].inferredProtocols` contains name-based hints. `supportedProtocols` lists protocols that returned visible text with a normal finish. Each entry in `protocolChecks` records `endpointStatus`, `textStatus` and a separate `stream.status` (`stream` is null when skipped). A retry retains the original result in `initialAttempt`. An empty `supportedProtocols` means no protocol was confirmed in this run.

**Model concurrency** is configurable with `--model-concurrency` (1–8). Protocol discovery checks up to 3 models at once by default, testing each model's four protocols in sequence. Both `check` and `stability` default to 2 models at once. Each free slot starts the next model, and reports keep the selected order. Use 1 to measure latency or rate limits for each model in isolation.

Each model has its own burst width. With `stability --model-concurrency 2 --concurrency 3`, overlapping waves can send 6 requests at once. Use `--stability-concurrency` to set the per-model burst width in a full audit.

### 2. CLI Usage — Local Authenticated Harness Mode (`claude` / `agy` / `codex`)

Audit your locally authenticated **Claude Code**, **Antigravity (`agy`)**, or **OpenAI Codex** CLI directly (fails immediately at startup if the binary is missing or not signed in):

```bash
# 1) Check installed local harnesses & run live auth pre-flight
model-check harnesses --check

# 2) Discover models exposed by a local harness
model-check models --harness claude
model-check models --harness agy
model-check models --harness codex

# 3) Run full audit through a local harness (emits interactive HTML + A4 PDF)
model-check check --harness claude --preset standard --out-html
model-check check --harness agy -m gemini-3-pro-high --preset quick --out-html
model-check check --harness codex --preset quick --out-html

# 4) Focused stability stress test through a local harness
model-check stability --harness claude --seq 4 --waves 2 --concurrency 3 --out-html
```

> If `model-check` is not in your `PATH`, replace `model-check` with `npm run cli --` inside the repo or `bash ~/.gemini/config/skills/model-check/scripts/model-check.sh`. See [`.agents/skills/model-check/references/cli-options.md`](./.agents/skills/model-check/references/cli-options.md) for all flags and env vars.

### 3. Local Web Studio Dashboard

```bash
# Production build (single-port server)
npm run build && npm start
# Or via CLI with custom port
model-check ui --port 4789

# Development mode (hot reload)
npm run dev
```

Open `http://127.0.0.1:4789` in your browser to switch between HTTP API and Local Harness modes, monitor live SSE progress, inspect every probe's assertions and redacted HTTP evidence, browse local audit history, and export JSON / Markdown / interactive HTML / A4 PDF reports.

In HTTP API mode, enter the Base URL and API key, then choose **获取模型列表** for the catalog or **获取模型 + 协议** for protocol checks. You can stop checks in progress, filter by verified protocol, expand a row for details and export the filtered list as JSON.

To use the local API, send JSON to `POST /api/discover`. Omit `probeProtocols` for a catalog lookup or set it to the boolean `true` for live checks. The response matches the CLI's `--json` output.

```json
{ "baseUrl": "https://api.example.com/v1", "apiKey": "your-api-key", "probeProtocols": true, "modelConcurrency": 3 }
```

The web UI has separate model limits for protocol discovery and audits. Both `POST /api/discover` and `POST /api/audits` accept an integer `modelConcurrency` (1–8). Catalog-only lookups skip protocol testing.

---

## Runtime Outputs & Directory Layout

All runtime artifacts are isolated under `./output/` (gitignored by default):

```text
output/                          # Ignored by Git (configurable via MODEL_CHECK_OUTPUT_DIR)
├── history.sqlite               # Local SQLite audit run history (configurable via MODEL_CHECK_DB_PATH)
└── reports/                     # Default destination for exported HTML / A4 PDF / Markdown / JSON reports
    ├── model-check-report-YYYYMMDD-HHmmss.html
    └── model-check-report-YYYYMMDD-HHmmss.pdf
```

- `--out-html` / `--out-pdf` / `--out-md` / `--out-json` with **no filename** generates a timestamped file under `./output/reports/`.
- `--out-html` automatically emits a sibling A4 print-ready `.pdf` with the same stem unless `--no-pdf` is passed.
- Passing a **bare filename** (e.g. `--out-html report.html`) writes to `./output/reports/report.html` (or `--out-dir <dir>`).
- Passing an **explicit path** containing a directory separator (e.g. `./custom/report.html` or `/tmp/report.html`) writes to that exact location and creates parent directories automatically.

---

## Security & Privacy

- Remote capability keys are passed in the child environment. Use trusted workers and restrict access to process environments, container configuration and reports.
- **Automatic Deep Redaction**: All authentication headers (`Authorization`, `x-api-key`, `x-goog-api-key`, `api-key`, `Cookie`, `Set-Cookie`, `Proxy-Authorization`) are masked to `[REDACTED]` (preserving only the scheme prefix such as `Bearer [REDACTED]`) with zero key fragments exposed. Sensitive URL query parameters (`key`, `api_key`, `token`, etc.) and any occurrence of the key echoed in upstream errors, response headers, or body previews are automatically scrubbed.
- **Sanitized Base URLs**: Embedded URL credentials are rejected and query strings are stripped before persisting `baseUrl` into reports.
- **Git Hygiene**: `.env`, `.env.*` (except `.env.example`), `output/`, `reports/`, `.model-check/`, and `*.sqlite*` are excluded in [`.gitignore`](./.gitignore).

---

## Project Structure

```text
.
├── src/
│   ├── cli/                     # Commander CLI entrypoint
│   ├── server/                  # Local HTTP + SSE Web Studio backend
│   └── core/
│       ├── auditor.ts           # Main multi-module audit orchestrator
│       ├── http-client.ts       # Instrumented fetch/SSE client, timing & redaction
│       ├── paths.ts             # Unified output/ artifact path resolver
│       ├── storage.ts           # Node native SQLite history persistence
│       ├── url-resolver.ts      # Multi-protocol Base URL normalizer
│       ├── attachments.ts       # Procedural OCR PNG & PDF 1.4 generators
│       ├── locale.ts            # Local OS language auto-detection (zh / en)
│       ├── html-reporter.ts     # Bilingual single-file HTML & A4 print layout builder
│       ├── pdf-reporter.ts      # Headless Chrome A4 PDF generator
│       ├── reporters.ts         # Terminal ANSI & Markdown report formatters
│       ├── harness/             # Local Claude Code / AGY / Codex CLI runners & fail-fast preflight
│       ├── fingerprint/         # Dubias 89-model, ModelTrace v6, Bayesian tokenizer
│       ├── intelligence/        # Tiered industry benchmark & Dynamic v4 7-dim anti-degradation engine (Node VM)
│       ├── protocol/            # OpenAI Chat/Responses, Anthropic, Gemini, Provider FP
│       ├── performance/         # Streaming TTFT / TPOT / ITL / TPS benchmark
│       ├── stability/           # Sequential + concurrent burst stress runner
│       └── boundary/            # Stepped long-context, timeout recovery, Unicode suite
├── scripts/
│   └── install.sh               # One-command CLI + multi-agent Skill installer
├── web/                         # React 19 + Vite + Tailwind CSS Web Studio UI
├── data/                        # Bundled offline fingerprint, tokenizer & public benchmark reference banks
├── tests/                       # Vitest unit & end-to-end mock gateway test suite
├── .agents/skills/model-check/  # Portable Antigravity Skill bundle
└── output/                      # Runtime artifacts (gitignored)
```

---

## Development & Testing

```bash
npm run typecheck   # Type-check server, core, CLI, and React frontend
npm test            # Run Vitest unit & mock-gateway end-to-end tests
npm run build       # Build dist/ (server + CLI + Web Studio bundle)
```

---

## License & Attributions

Released under the [MIT License](./LICENSE).

ModelCheck incorporates open-source offline reference banks and public evaluation items from [Ikaleio/dubias](https://github.com/Ikaleio/dubias), [xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace), [SimpleQA Verified](https://huggingface.co/datasets/google/simpleqa-verified), [SuperGPQA](https://huggingface.co/datasets/m-a-p/SuperGPQA), [BBEH](https://github.com/google-deepmind/bbeh), [ARC-AGI-2](https://github.com/arcprize/ARC-AGI-2), and [LiveCodeBench](https://github.com/LiveCodeBench/LiveCodeBench). See [NOTICE.md](./NOTICE.md) for complete third-party notices and acknowledgements.
