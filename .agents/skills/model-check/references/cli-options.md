# Model-Check CLI Advanced Reference

## Environment Variables

- `MODEL_CHECK_BASE_URL`: Default target API Base URL (avoids passing `-b` on every invocation).
- `MODEL_CHECK_API_KEY`: Default API Key (recommended to avoid leaking keys into shell history).
- `MODEL_CHECK_OUTPUT_DIR`: Root directory for runtime artifacts (default: `./output`).
- `MODEL_CHECK_DB_PATH`: Custom SQLite history file path (default: `<output>/history.sqlite`).
- `MODEL_CHECK_HOME`: Optional explicit path to the ModelCheck repository for `scripts/model-check.sh`.

## Subcommands

1. `models -b <url> -k <key> [--json]`
   Discovers available models across OpenAI (`/v1/models` Bearer), Anthropic (`/v1/models` x-api-key), and Gemini (`/v1beta/models` x-goog-api-key) endpoints and cross-references the bundled 84-model Dubias fingerprint bank.

2. `check -b <url> -k <key> [options]`
   - `-m, --model <list>`: Comma-separated model IDs, or `all` / `*` to audit every discovered model.
   - `--all-models`: Alias for auditing all discovered models.
   - `-p, --preset <quick|standard|deep>`:
     - `quick`: Core protocol probes (including single-image OCR silent-drop check), 3 fingerprint samples, 3 anti-degradation tasks, 16k context boundary ladder, 3 perf samples, 6 stability probes (3 seq + 1×3 burst).
     - `standard` (default): Full 50+ protocol probes incl. multi-image/PDF/cache/forensics, 3 fingerprint samples, adaptive Bayesian tokenizer probe, 5 anti-degradation tasks, 16k/48k context ladder, 4 perf samples, 10 stability probes (4 seq + 2×3 burst).
     - `deep`: Full probes + 16k/48k/96k context ladder + 6 perf samples + 18 stability probes (6 seq + 3×4 burst).
   - `--api-format <auto|openai|responses|anthropic|gemini>`: Override primary protocol used for fingerprint, anti-degradation, performance, boundary, and stability.
   - `--surfaces <list>`: Restrict protocol surfaces (`auxiliary,openai_chat,openai_responses,anthropic_messages,gemini_native`).
   - `--stability-seq <n>`, `--stability-waves <n>`, `--stability-concurrency <n>`, `--stability-interval <ms>`: Customize stability waves.
   - `--context-tiers <list>`: Comma-separated long-context needle & silent-truncation ladder tiers (e.g. `16k,48k,96k`).
   - Module toggles: `--no-discovery`, `--no-protocol`, `--no-fingerprint`, `--no-tokenizer`, `--no-degradation`, `--no-performance`, `--no-stability`, `--no-boundary`, `--no-cache`, `--no-vision`, `--no-forensics`.
   - Report outputs:
     - `--out-dir <dir>`: Base directory for exported reports (default: `./output/reports`).
     - `--out-html [path]`: Standalone interactive HTML report (omit path for timestamped filename under `output/reports/`, or pass a bare filename to place it under `output/reports/`, or pass an explicit path).
     - `--out-md [path]`: Markdown report.
     - `--out-json [path]`: Full JSON report.
     - `--no-save`: Skip persisting the run to local SQLite history (`output/history.sqlite`).

3. `stability -b <url> -k <key> [options]`
   Focused API stability & concurrency stress test only (`--seq`, `--waves`, `-c/--concurrency`, `--interval`, `--out-dir`, `--out-html`, `--out-md`, `--out-json`).

4. `history [-n <limit>]`
   Lists locally saved SQLite audit runs from `output/history.sqlite`.

5. `ui [-p <port>] [--host <host>]`
   Starts the local Web Studio dashboard (`http://127.0.0.1:4789`).
