<div align="center">

# ModelCheck

**Full-Spectrum LLM API Quality, Authenticity, Multi-Protocol Compatibility, Stability & Cost Auditing Suite**

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md)

</div>

---

**ModelCheck** (`model-check`) is a comprehensive auditing toolkit built for LLM API gateways, third-party relays, cloud proxies, and self-hosted inference servers. It ships with a **CLI**, a **local Web Studio dashboard**, **zero-CDN self-contained interactive HTML reports**, and an **Antigravity Skill**.

Give it any **Base URL** and **API Key** to verify whether an endpoint is serving the authentic model without spoofing or silent degradation, measure true streaming speed and concurrency resilience, detect silent multimodal/context drops, and audit token billing accuracy — all locally with offline reference banks.

## Key Capabilities

### 1. Multi-Protocol Model Discovery
- Automatically probes and aggregates `GET /v1/models` (OpenAI `Bearer` & Anthropic `x-api-key`) and `GET /v1beta/models` (Gemini Native) with pagination cursor support.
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

### 8. Interactive Offline HTML Reports, Web Studio & Antigravity Skill
- **Zero-CDN Single-File HTML Reports**: Executive summary KPI strip, sortable/filterable multi-model comparison table (click any model row to smooth-scroll to deep-dive details), 6 interactive tabs per model, expandable raw redacted request/response evidence, inline SVG charts, and dark/light theme toggle.
- **Local Web Studio**: Real-time SSE audit progress, interactive drill-down tabs, SQLite history drawer, and one-click JSON / Markdown / HTML export.
- **Antigravity Skill**: Built-in workflow in [`.agents/skills/model-check/SKILL.md`](./.agents/skills/model-check/SKILL.md) for guided interactive model selection and auditing inside AI agent sessions.

---

## Quick Start

Requires **Node.js ≥ 22** (uses built-in `fetch`, `WebAssembly`, and `node:sqlite`).

```bash
git clone https://github.com/kayaklee/ModelCheck.git
cd ModelCheck
npm install
npm run build
```

### 1. CLI Usage

Using environment variables (`MODEL_CHECK_BASE_URL` / `MODEL_CHECK_API_KEY`) is recommended so API keys are never saved in your shell history (see [`.env.example`](./.env.example)):

```bash
export MODEL_CHECK_BASE_URL="https://api.example.com"
export MODEL_CHECK_API_KEY="your-api-key"

# 1) Discover available models
npm run cli -- models

# 2) Run a comprehensive quality audit (single model, comma-separated list, or "all")
# Passing --out-html without a path writes a timestamped report to ./output/reports/
npm run cli -- check \
  -m claude-sonnet-4-6 \
  --preset standard \
  --out-html

# Or specify a bare filename (automatically placed in ./output/reports/)
npm run cli -- check \
  --model all \
  --preset quick \
  --out-html all-models-audit.html \
  --out-json all-models-audit.json

# 3) Run focused API stability & concurrency stress testing
npm run cli -- stability \
  -m claude-sonnet-4-6 \
  --seq 5 --waves 3 --concurrency 4 \
  --out-html

# 4) List saved SQLite history runs (stored in ./output/history.sqlite)
npm run cli -- history
```

> See [`.agents/skills/model-check/references/cli-options.md`](./.agents/skills/model-check/references/cli-options.md) for the complete list of CLI flags, module toggles, and presets (`quick`, `standard`, `deep`).

### 2. Local Web Studio Dashboard

```bash
# Production build (single-port server)
npm run build && npm start
# Or via CLI with custom port
npm run cli -- ui --port 4789

# Development mode (hot reload)
npm run dev
```

Open `http://127.0.0.1:4789` in your browser to discover models, monitor live SSE progress, inspect every probe's assertions and redacted HTTP evidence, browse local audit history, and export JSON / Markdown / standalone HTML reports.

### 3. Install as a Global Antigravity Skill

```bash
npm run build
npm run install-skill
```

This installs the skill to `~/.gemini/config/skills/model-check` and records your local repository path automatically (without modifying tracked repository files). Once installed, share a Base URL and API Key in chat to interactively pick models, choose an audit preset, and receive a standalone HTML report under `./output/reports/`.

---

## Runtime Outputs & Directory Layout

All runtime artifacts are isolated under `./output/` (gitignored by default):

```text
output/                          # Ignored by Git (configurable via MODEL_CHECK_OUTPUT_DIR)
├── history.sqlite               # Local SQLite audit run history (configurable via MODEL_CHECK_DB_PATH)
└── reports/                     # Default destination for exported HTML / Markdown / JSON reports
    └── model-check-report-YYYYMMDD-HHmmss.html
```

- `--out-html` / `--out-md` / `--out-json` with **no filename** generates a timestamped file under `./output/reports/`.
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
│       ├── html-reporter.ts     # Zero-CDN interactive single-file HTML builder
│       ├── reporters.ts         # Terminal ANSI & Markdown report formatters
│       ├── fingerprint/         # Dubias 84-model, ModelTrace v6, Bayesian tokenizer
│       ├── intelligence/        # Deterministic anti-degradation suite
│       ├── protocol/            # OpenAI Chat/Responses, Anthropic, Gemini, Provider FP
│       ├── performance/         # Streaming TTFT / TPOT / ITL / TPS benchmark
│       ├── stability/           # Sequential + concurrent burst stress runner
│       └── boundary/            # Stepped long-context, timeout recovery, Unicode suite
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
