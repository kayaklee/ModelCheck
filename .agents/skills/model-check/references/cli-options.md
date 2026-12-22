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

1. `harnesses [--check] [--lang <auto|zh|en>] [--json]`
   Lists local CLI harnesses (`claude`, `agy`, `codex`) and their binary detection status. Pass `--check` to run live authentication pre-flight checks against every installed harness.

2. `models (-b <url> -k <key> | --harness <claude|agy|codex>) [--lang <auto|zh|en>] [--json]`
   - **HTTP API mode**: Discovers available models across OpenAI (`/v1/models` Bearer), Anthropic (`/v1/models` x-api-key), and Gemini (`/v1beta/models` x-goog-api-key) endpoints and cross-references the bundled 84-model Dubias fingerprint bank.
   - **Local Harness mode**: Runs immediate fail-fast authentication pre-flight first (exits non-zero immediately if missing or not signed in), then lists models available to that harness.

3. `check (-b <url> -k <key> | --harness <claude|agy|codex>) [options]`
   - `--harness <claude|agy|codex>`: Audit through a local authenticated CLI harness instead of HTTP Base URL + API Key. Fails fast on environment/auth pre-flight before running any probe.
   - `--lang <auto|zh|en>`: Language for HTML & A4 PDF reports (default: `auto`, matching OS language: Chinese for Chinese locales, English for non-Chinese locales).
   - `-m, --model <list>`: Comma-separated model IDs, or `all` / `*` to audit every discovered model.
   - `--all-models`: Alias for auditing all discovered models.
   - `-p, --preset <quick|standard|deep>`:
     - `quick`: Core protocol/harness probes (including single-image OCR silent-drop check in HTTP mode), 3 fingerprint samples, 3 anti-degradation tasks, 16k context boundary ladder, 3 perf samples, 6 stability probes (3 seq + 1×3 burst).
     - `standard` (default): Full 50+ protocol probes incl. multi-image/PDF/cache/forensics (or full harness capability suite), 3 fingerprint samples, adaptive Bayesian tokenizer probe, 5 anti-degradation tasks, 16k/48k context ladder, 4 perf samples, 10 stability probes (4 seq + 2×3 burst).
     - `deep`: Full probes + 16k/48k/96k context ladder + 6 perf samples + 18 stability probes (6 seq + 3×4 burst).
   - `--api-format <auto|openai|responses|anthropic|gemini>`: Override primary HTTP protocol used for fingerprint, anti-degradation, performance, boundary, and stability.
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
