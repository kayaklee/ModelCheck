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
- **Layer 1 · Active Behavioral Number Fingerprinting**: Bundles the [Dubias](https://github.com/Ikaleio/dubias) 84-model calibrated detector (Hellinger + Ordered Blocks + Positional Head + WebAssembly Shortlist Rerank v2 + pseudo-random sequence-shape gate) and the [ModelTrace](https://github.com/xqy2006/ModelTrace) v6 open-set rejection engine — 100% local offline scoring with zero external downloads.
- **Layer 2 · Adaptive Bayesian Tokenizer Probing**: Built-in 62-class / 72-probe Bayesian tokenizer reference bank to identify the underlying tokenizer family while measuring **hidden system-prompt injection overhead** and **baseline drift** via dual start/end baselines.
- **Layer 3 · Protocol & Cryptographic Signature Forensics**:
  - Verifies echoed `model` / `modelVersion` consistency.
  - Runs **Anthropic Thinking Signature Tamper Verification** (replays an intact signed thinking block expecting HTTP 200, then mutates bytes in `signature` expecting strict HTTP 400 rejection — exposing proxies that silently strip thinking blocks or route to unofficial backends).
  - Measures thinking-block replay input-token accounting and detects proxy-buffered fake SSE streams.
- **Layer 4 · Deterministic Anti-Degradation Suite**: 5 programmatically graded high-discrimination tasks (unique-optimum constraint scheduling, 6-step deterministic state machine, multi-constraint strict instruction following, 120-entry long-context ledger aggregation & needle retrieval, and subtle code-bug diagnosis) with no subjective LLM judge.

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
npm run install-skill   # Install global Skill pointing to this checkout
```

### 1. CLI Usage — HTTP API Mode

Using environment variables (`MODEL_CHECK_BASE_URL` / `MODEL_CHECK_API_KEY`) is recommended so API keys are never saved in your shell history (see [`.env.example`](./.env.example)):

```bash
export MODEL_CHECK_BASE_URL="https://api.example.com"
export MODEL_CHECK_API_KEY="your-api-key"

# 1) Discover available models
model-check models

# 2) Run a comprehensive quality audit (auto-generates BOTH HTML + sibling A4 PDF in ./output/reports/)
# Language defaults to your OS locale (Chinese on Chinese OS, English otherwise); override with --lang zh|en
model-check check \
  -m claude-sonnet-4-6 \
  --preset standard \
  --out-html

# Or specify a bare filename (writes ./output/reports/all-models-audit.html AND .pdf)
model-check check \
  --model all \
  --preset quick \
  --out-html all-models-audit.html \
  --out-json all-models-audit.json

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

- **In-Memory Only Credentials**: API keys are never written to disk, SQLite history, or exported reports.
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
│       ├── fingerprint/         # Dubias 84-model, ModelTrace v6, Bayesian tokenizer
│       ├── intelligence/        # Deterministic anti-degradation suite
│       ├── protocol/            # OpenAI Chat/Responses, Anthropic, Gemini, Provider FP
│       ├── performance/         # Streaming TTFT / TPOT / ITL / TPS benchmark
│       ├── stability/           # Sequential + concurrent burst stress runner
│       └── boundary/            # Stepped long-context, timeout recovery, Unicode suite
├── scripts/
│   └── install.sh               # One-command CLI + multi-agent Skill installer
├── web/                         # React 19 + Vite + Tailwind CSS Web Studio UI
├── data/                        # Bundled offline reference banks (MIT-licensed)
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

ModelCheck incorporates MIT-licensed offline fingerprint and tokenizer reference banks from [Ikaleio/dubias](https://github.com/Ikaleio/dubias) and [xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace). See [NOTICE.md](./NOTICE.md) for complete third-party notices and acknowledgements.
