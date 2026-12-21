# Third-Party Notices & Attributions

`model-check` incorporates MIT-licensed reference data and algorithmic components from the following open-source projects:

1. **Dubias (`Ikaleio/dubias`, `lmfpd`)** — MIT License (Copyright (c) 2026)
   - `data/shared_detector.bin`: 84-model calibrated number-fingerprint detector (`shared-detector-v2`).
   - `data/bank_meta.json`: Model metadata extracted from `unified_bank.json`.
   - `data/tokenizer_bank.json`: 62-class / 72-probe Bayesian tokenizer identification bank (`tokenizer-bank-v1`).
   - `src/core/fingerprint/rerank-wasm.ts`: Shortlist rerank WebAssembly kernel.
   - Algorithmic basis for Hellinger/ordered-block/positional feature extraction, sequence-shape gate, adaptive Bayesian tokenizer probing, and streaming throughput metering.

2. **ModelTrace (`xqy2006/ModelTrace`)** — MIT License (Copyright (c) 2026 xqy2006)
   - `data/modeltrace_bank.json`: Unified v6 open-set portable bank (22 GPT & Claude reference classes).
   - `src/core/fingerprint/modeltrace-core.js`: Double-precision multi-view open-set rejection inference core.

3. **Architectural & Protocol Suite Inspiration**
   - Multi-protocol capability probing, expected-model verdict rules, cross-turn thinking signature tamper/drop-thinking verification, and multi-dimensional SLA/latency calculation draw design inspiration from `ohmyrouter`, `dawn-fm`, and `sub-club`.
