# Model-Check CLI Advanced Reference

## Environment Variables

- `MODEL_CHECK_BASE_URL`: Default target API Base URL (avoids passing `-b` on every invocation).
- `MODEL_CHECK_API_KEY`: Default API Key (recommended to avoid leaking keys into shell history).
- `MODEL_CHECK_HARNESS`: Default local authenticated CLI harness (`claude` | `agy` | `codex`).
- `MODEL_CHECK_LANG`: Default report language for HTML & A4 PDF (`auto` | `zh` | `en`). Defaults to `auto` (Chinese on Chinese OS locales, English on all non-Chinese locales).
- `MODEL_CHECK_OUTPUT_DIR`: Root directory for runtime artifacts (default: `./output`).
- `MODEL_CHECK_DB_PATH`: Custom SQLite history file path (default: `<output>/history.sqlite`).
- `MODEL_CHECK_CHROME_PATH`: Explicit path to Chrome / Chromium / Edge binary for headless A4 PDF rendering.
- `MODEL_CHECK_CLAUDE_BIN` / `MODEL_CHECK_AGY_BIN` / `MODEL_CHECK_CODEX_BIN`: Explicit binary overrides for local harnesses.
- `MODEL_CHECK_HOME`: Optional explicit path to the ModelCheck repository for `scripts/model-check.sh`.

## Subcommands

Use `--model-concurrency <n>` (1–8) to limit simultaneous models. The default is 3 for `models --protocols` and 2 for `check` and `stability`. Protocol discovery sends one request at a time per model. Set the model limit to 1 for isolated latency and rate-limit measurements. Each model retains its own burst width (`check --stability-concurrency` or `stability --concurrency`), so overlapping waves can multiply the request count.

1. `harnesses [--check] [--lang <auto|zh|en>] [--json]`
   Lists local CLI harnesses (`claude`, `agy`, `codex`) and their binary detection status. Pass `--check` to run live authentication pre-flight checks against every installed harness.

2. `models (-b <url> -k <key> | --harness <claude|agy|codex>) [--lang <auto|zh|en>] [--ids-only | [--protocols [--model-concurrency <n>]] [--json]]`
   - `--ids-only` prints one complete model ID per line. The default HTTP lookup only reads model catalogs.
   - `--protocols` tests all four HTTP text protocols for every unique model. Charges may apply. Combine with `--json` to read `models[].supportedProtocols` and the individual `protocolChecks`. The `inferredProtocols` field only contains name-based hints.
   - **HTTP API mode**: Discovers available models across OpenAI (`/v1/models` Bearer), Anthropic (`/v1/models` x-api-key), and Gemini (`/v1beta/models` x-goog-api-key) endpoints and cross-references the bundled 89-model Dubias fingerprint bank.
   - **Local Harness mode**: Runs immediate fail-fast authentication pre-flight first (exits non-zero immediately if missing or not signed in), then lists models available to that harness.

3. `check (-b <url> -k <key> | --harness <claude|agy|codex>) [options]`
   - `--harness <claude|agy|codex>`: Audit through a local authenticated CLI harness instead of HTTP Base URL + API Key. Fails fast on environment/auth pre-flight before running any probe.
   - `--lang <auto|zh|en>`: Language for HTML & A4 PDF reports (default: `auto`, matching OS language: Chinese for Chinese locales, English for non-Chinese locales).
   - `-m, --model <list>`: Comma-separated model IDs, or `all` / `*` to audit every discovered model.
   - `--all-models`: Alias for auditing all discovered models.
   - `-p, --preset <instant|quick|fast|standard|deep>`:
     - `instant` runs only one shared round of three fingerprint samples and at most three individual questions selected by model-specific item history. Aliases preserve the gateway ID. No eligible items means fingerprints only. Round overrides and remote diagnosis are disabled.
     - `quick` (alias `fast`): Core protocol/harness probes (including single-image OCR silent-drop check in HTTP mode), 9 fingerprint samples, **Fast-6** capability & anti-degradation suite (6 fast groups / 33 items: 20 SimpleQA + 5 SuperGPQA-Hard + 4 BBEH + Dynamic v4 T1 & T3 VM, 3 rounds by default), 16k context boundary ladder, 3 perf samples, 6 stability probes (3 seq + 1×3 burst).
     - `standard` (default): Full 50+ protocol probes incl. multi-image/PDF/cache/forensics (or full harness capability suite), 12 fingerprint samples, adaptive Bayesian tokenizer probe, **Golden-12** 5-pillar frontier suite (12 groups / 62+ items: 35% SimpleQA 40Q + 15% SuperGPQA 10Q + 20% BBEH 8Q + 15% ARC-AGI-2 & U1 + 15% LiveCodeBench v6 VM & T7 48k RULER, 4 rounds by default), 16k/48k context ladder, 4 perf samples, 10 stability probes (4 seq + 2×3 burst).
     - `deep`: Full probes + **Balanced-14 + Full Dynamic v4 7-Dim** suite (21 unique groups / 115 items: 60 SimpleQA + 10 SuperGPQA + 12 BBEH + ARC-AGI-2 & U1 + LiveCodeBench v6 + all 7 Dynamic v4 guards T1–T7, 5 rounds by default, plus 15 fingerprint samples) + 16k/48k/96k context ladder + 6 perf samples + 18 stability probes (6 seq + 3×4 burst).
   - `--degradation-rounds <n>` and `--fingerprint-rounds <n>` independently override the defaults of 3 quick, 4 standard, 5 deep (1–10). Dubias and ModelTrace share three fresh responses per round. A strict majority is required per method.
   - Capability tasks request `medium` in both modes. Remote GPT uses Codex (Responses), Claude uses Claude Code (Messages), and Gemini uses agy (Gemini native). For unknown model families or missing native clients, remote tasks use mini-swe-agent through Chat Completions. Run `npm run setup:mini` with Python 3.10+ and venv. Failed native requests are never replayed. `--effort` applies only to fingerprinting.
   - `--question-mode repeat|variant` defaults to `repeat` (same questions, fresh sessions). Variant mode rotates questions and parameters.
   - `--timeout <ms>` overrides time to first output. Streaming content renews a separate idle timeout. Truncation retries count towards usage, never as extra rounds.
   - `--api-format <auto|openai|responses|anthropic|gemini>`: Override primary HTTP protocol used for fingerprint, performance, boundary, and stability.
   - `--surfaces <list>`: Restrict HTTP protocol surfaces (`auxiliary,openai_chat,openai_responses,anthropic_messages,gemini_native`).
   - `--stability-seq <n>`, `--stability-waves <n>`, `--stability-concurrency <n>`, `--stability-interval <ms>`: Customize stability waves.
   - `--context-tiers <list>`: Comma-separated long-context needle & silent-truncation ladder tiers (e.g. `16k,48k,96k`).
   - Module toggles: `--no-discovery`, `--no-protocol`, `--no-fingerprint`, `--no-tokenizer`, `--no-prompt-injection`, `--no-degradation`, `--no-performance`, `--no-stability`, `--no-boundary`, `--no-cache`, `--no-vision`, `--no-forensics`.
   - AI diagnostic summary options:
     - `--diagnosis <auto|self|defer|none>`: Default `auto` uses the audited model itself to analyze all detected issues when executed from CLI; pass `defer` when executed by an Agent via Skill so the Agent analyzes the compact digest directly and injects its analysis via `render`.
     - `--diagnosis-model <model>`: Optional explicit model ID for self-diagnosis.
     - `--out-digest [path]`: Write compact structured issue digest JSON (`model-check.digest.v1`) for Agent-side diagnosis.
   - Report outputs:
     - `--out-dir <dir>`: Base directory for exported reports (default: `./output/reports`).
     - `--out-html [path]`: Standalone interactive HTML report **and** automatic sibling A4 print-ready PDF (`<same-stem>.pdf`) with all collapsible content expanded. Omit path for timestamped filenames under `output/reports/`, pass a bare filename to place under `output/reports/`, or pass an explicit path.
     - `--out-pdf [path]`: Explicitly generate an A4 print-ready PDF report (also works standalone without `--out-html`, or overrides the automatic sibling PDF path).
     - `--no-pdf`: Skip automatic A4 PDF co-generation when `--out-html` is passed.
     - `--out-md [path]`: Markdown report.
     - `--out-json [path]`: Full JSON report.
     - `--no-save`: Skip persisting the run to local SQLite history (`output/history.sqlite`).

4. `stability (-b <url> -k <key> | --harness <claude|agy|codex>) [options]`
   Focused stability & concurrency stress test only (`--seq`, `--waves`, `-c/--concurrency`, `--interval`, `--lang`, `--diagnosis`, `--out-dir`, `--out-html`, `--out-pdf`, `--no-pdf`, `--out-md`, `--out-json`, `--out-digest`).

5. `render <inputJson> [--diagnosis-file <path> | --diagnosis-json <json>] [--analyzer <name>] [--lang <auto|zh|en>] [--out-html [path]] [--out-pdf [path]] [--out-json [path]] [--out-md [path]]`
   Injects an Agent-produced `DiagnosticAnalysis` JSON into a saved `AuditReport` JSON, updates SQLite history, and renders final HTML + A4 PDF / Markdown / JSON reports.

6. `diagnose <inputJson> [--dump-digest] [-b <url> -k <key> | --harness <claude|agy|codex>] [-m <model>] [--out-html [path]]`
   Either dumps the compact issue digest (`--dump-digest`) for external/Agent analysis, or invokes an audited/specified model to generate AI diagnostic analysis on a previously saved JSON report and re-render outputs.

7. `history [-n <limit>]`
   Lists locally saved SQLite audit runs from `output/history.sqlite`.

8. `ui [-p <port>] [--host <host>]`
   Starts the local Web Studio dashboard (`http://127.0.0.1:4789`), supporting both HTTP API and local harness auditing plus JSON / Markdown / HTML / A4 PDF export.
