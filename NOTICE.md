# Third-Party Notices & Attributions

`model-check` incorporates MIT-licensed reference data and algorithmic components from the following open-source projects:

1. **Dubias** ([Ikaleio/dubias at fec1f13](https://github.com/Ikaleio/dubias/tree/fec1f13a4a747eddbe6b787dd07d4d70a6eb5c08)) — MIT License (Copyright (c) 2026 xqy2006)
   - `data/shared_detector.bin`: 89-model calibrated number-fingerprint detector (`shared-detector-v2`).
   - `data/bank_meta.json`: Model metadata extracted from `unified_bank.json`.
   - `data/tokenizer_bank.json`: 62-class / 72-probe Bayesian tokenizer identification bank (`tokenizer-bank-v1`).
   - `src/core/fingerprint/rerank-wasm.ts`: Shortlist rerank WebAssembly kernel.
   - Algorithmic basis for Hellinger/ordered-block/positional feature extraction, sequence-shape gate, adaptive Bayesian tokenizer probing, and streaming throughput metering.

2. **ModelTrace** ([xqy2006/ModelTrace at 9dfc8ae](https://github.com/xqy2006/ModelTrace/tree/9dfc8ae9e6a162b5a7f27e088bf7db7e2ecca6ab)) — MIT License (Copyright (c) 2026 xqy2006)
   - `data/modeltrace_bank.json`: Unified v6 open-set portable bank (23 GPT & Claude reference classes).
   - `src/core/fingerprint/modeltrace-core.js`: Double-precision multi-view open-set rejection inference core.

3. **Public Evaluation Benchmark Items (`data/industry_benchmark_bank.json`)**
   `model-check` bundles compact offline subsets from the following open research benchmarks for deterministic local capability tiering and anti-degradation auditing:
   - **Google DeepMind SimpleQA Verified** (`google/simpleqa-verified`) — 60 verified factual questions for pure-parametric capacity evaluation.
   - **SuperGPQA** (`m-a-p/SuperGPQA`) — 10 `hard`-tier 10-option graduate multidisciplinary questions.
   - **Google DeepMind BIG-Bench Extra Hard (BBEH)** (`google-deepmind/bbeh`, Apache-2.0) — 12 semantic/pragmatic/counterfactual items across `disambiguation_qa`, `causal_understanding`, `movie_recommendation`, `hyperbaton`, `nycc`, and `sarc_triples`.
   - **ARC-AGI-2 Public Evaluation** (`arcprize/ARC-AGI-2`, Apache-2.0) — 1 compact `12×12` public evaluation task (`faa9f03d`) for zero-shot fluid spatial reasoning.
   - **LiveCodeBench v6** (`livecodebench/code_generation_lite`, MIT) — 1 post-2025 AtCoder Regular Contest problem (`arc193_b` *Broken Wheel*) with 14 official public + hidden test cases executed locally inside Node.js `vm`.

4. **Architectural & Protocol Suite Inspiration**
   - Multi-protocol capability probing, expected-model verdict rules, cross-turn thinking signature tamper/drop-thinking verification, and multi-dimensional SLA/latency calculation draw design inspiration from `ohmyrouter`, `dawn-fm`, and `sub-club`.
   - Dynamic v4 anti-degradation tasks (`T1–T7`, `U1`) take methodological inspiration from FrontierMath, GSM-NoOp, CRUXEval, IFEval, BFCL v3, AbstentionBench, and NVIDIA RULER.

## License for Dubias and ModelTrace

MIT License

Copyright (c) 2026 xqy2006

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
