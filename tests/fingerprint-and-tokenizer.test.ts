import { describe, expect, it } from 'vitest';
import {
  analyzeWithDubias,
  loadDubiasBankMeta,
  loadDubiasDetector,
  parseNumbers,
} from '../src/core/fingerprint/dubias-core.js';
import { matchExpectedBankModel, modelsMatchLoosely, normalizeModelTokens } from '../src/core/fingerprint/expected-model.js';
import { analyzeWithModelTraceOpenSet } from '../src/core/fingerprint/modeltrace-v6.js';
import {
  computeTokenizerPosterior,
  evaluateTokenizerClaim,
  loadTokenizerBank,
} from '../src/core/fingerprint/tokenizer-probe.js';
import { corruptBase64Signature, parseJsonSafe, parseStrictJsonOnly } from '../src/core/protocol/helpers.js';

describe('model name normalization & bank matching', () => {
  it('keeps decimal version tokens atomic so 5.5 never collides with 5', () => {
    const t5 = normalizeModelTokens('claude-opus-5');
    const t55 = normalizeModelTokens('claude-opus-5-5');
    expect(t5.has('5')).toBe(true);
    expect(t55.has('5.5')).toBe(true);
    expect(t55.has('5')).toBe(false);
  });

  it('matches hyphenated Claude model IDs to their exact Dubias bank categories', () => {
    const bank = loadDubiasBankMeta();
    const list = bank.models.map((m) => ({ id: m.id, displayName: m.display_name }));
    const pairs: [string, string][] = [
      ['claude-opus-5-6', 'claude-opus-5.6'],
      ['claude-sonnet-5-6', 'claude-sonnet-5.6'],
      ['claude-haiku-5-5', 'claude-haiku-5.5'],
      ['claude-fable-5-2', 'claude-fable-5.2'],
      ['claude-sonnet-5-5', 'claude-sonnet-5.5'],
      ['claude-opus-5-5', 'claude-opus-5.5'],
      ['claude-fable-5-1', 'claude-fable-5.1'],
      ['claude-opus-5', 'claude-opus-5'],
      ['claude-fable-5', 'claude-fable-5'],
      ['claude-sonnet-5', 'claude-sonnet-5'],
      ['claude-haiku-4-5', 'claude-haiku-4.5'],
      ['claude-opus-4-6', 'claude-opus-4.6'],
      ['claude-opus-4-7', 'claude-opus-4.7'],
      ['claude-opus-4-8', 'claude-opus-4.8'],
      ['claude-sonnet-4-6', 'claude-sonnet-4.6'],
    ];
    for (const [input, expected] of pairs) {
      expect(matchExpectedBankModel(input, list)).toBe(expected);
    }
  });

  it('matches loosely across date suffixes and vendor prefixes', () => {
    expect(modelsMatchLoosely('claude-haiku-4-5', 'claude-haiku-4-5-20251001')).toBe(true);
    expect(modelsMatchLoosely('claude-opus-5-5', 'claude-haiku-4-5')).toBe(false);
  });
});

describe('Dubias 89-model detector & ModelTrace v6 open-set engine', () => {
  it('loads bundled shared_detector.bin and matches 89-model metadata cleanly', () => {
    const meta = loadDubiasBankMeta();
    const detector = loadDubiasDetector();
    expect(meta.models.length).toBe(89);
    expect(detector.model_ids).toEqual(meta.models.map(m => m.id));
    expect(detector.source_reference_sha256).toBe(meta.reference_sha256);
    expect(detector.bank_built_at).toBe(meta.built_at);
  });

  it('flags sorted / synthetic uniform sequences via sequence-shape gate', () => {
    const sorted = Array.from({ length: 300 }, (_, i) => (i % 355) + 1).join(', ');
    const res = analyzeWithDubias(
      [
        { text: sorted, expectedCount: 300 },
        { text: sorted, expectedCount: 300 },
        { text: sorted, expectedCount: 300 },
      ],
      'claude-opus-5',
    );
    expect(res.decision).toBe('not_model');
    expect(res.sequenceShape?.modelLike).toBe(false);
  });

  it('scores alternating LLM-like sequences with Wasm rerank and ModelTrace v6 without error', async () => {
    // Construct alternating high/low numbers (negative lag-1 autocorrelation like LLMs avoiding nearby numbers)
    const makeSeq = (seed: number) => {
      const nums: number[] = [];
      for (let i = 0; i < 300; i += 1) {
        const val = i % 2 === 0 ? 17 + ((i * 37 + seed) % 140) : 195 + ((i * 53 + seed) % 150);
        nums.push(val);
      }
      return nums.join(', ');
    };
    const outputs = [
      { text: makeSeq(3), expectedCount: 300 },
      { text: makeSeq(11), expectedCount: 300 },
      { text: makeSeq(29), expectedCount: 300 },
    ];
    expect(parseNumbers(outputs[0].text).length).toBe(300);

    const dubias = analyzeWithDubias(outputs, 'claude-opus-5');
    expect(dubias.decision).toBe('calibrated');
    expect(dubias.topCandidates.length).toBeGreaterThan(0);
    expect(dubias.probability).not.toBeNull();

    const mt = await analyzeWithModelTraceOpenSet(outputs, 'claude-opus-5');
    expect(mt).toBeDefined();
    expect(mt!.bankModelCount).toBe(23);
    expect(mt!.decisionChecks).toMatchObject({
      minimumProbability: expect.any(Boolean), rivalDominance: expect.any(Boolean), unknownDominance: expect.any(Boolean),
    });
    const astra = await analyzeWithModelTraceOpenSet(outputs, 'gpt-6.3-astra');
    expect(astra?.expectedCategory).toBe('gpt-6.3-astra');
    expect(mt!.unknownProbability).toBeGreaterThanOrEqual(0);
    expect(mt!.unknownProbability).toBeLessThanOrEqual(1);
  });
});

describe('Adaptive Bayesian Tokenizer Posterior', () => {
  it('identifies o200k accurately from exact probe counts and validates claims', () => {
    const bank = loadTokenizerBank();
    const o200k = bank.classes.find((c) => c.id === 'o200k')!;
    expect(o200k).toBeDefined();

    const overhead = 42;
    const observations = [
      { probe: null, tokens: overhead },
      ...bank.probes.slice(0, 12).map((p, idx) => ({
        probe: p.id,
        tokens: overhead + o200k.counts[idx],
      })),
    ];
    const posterior = computeTokenizerPosterior(bank, observations)!;
    expect(posterior).not.toBeNull();
    expect(posterior.classes[0].id).toBe('o200k');
    expect(posterior.classes[0].exact).toBeGreaterThan(0.95);

    const claimGpt4o = evaluateTokenizerClaim(bank, posterior, 'gpt-4o');
    expect(claimGpt4o?.status).toBe('consistent');

    const claimDeepseek = evaluateTokenizerClaim(bank, posterior, 'deepseek-v3.2');
    expect(claimDeepseek?.status).toBe('inconsistent');
  });
});

describe('corruptBase64Signature & strict JSON validation', () => {
  it('mutates characters while preserving valid base64 length', () => {
    const orig = 'ErUBCkYICBgCIkA1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ==';
    const corrupted = corruptBase64Signature(orig);
    expect(corrupted).not.toBe(orig);
    expect(corrupted.length).toBe(orig.length);
  });

  it('parseStrictJsonOnly rejects fenced or prose-wrapped JSON while accepting pure JSON', () => {
    expect(parseStrictJsonOnly('{"order_id":"TR-2048","status":"shipped"}')).toEqual({
      order_id: 'TR-2048',
      status: 'shipped',
    });
    expect(parseStrictJsonOnly('```json\n{"order_id":"TR-2048","status":"shipped"}\n```')).toBeNull();
    expect(parseStrictJsonOnly('No schema came through. {"order_id":"TR-2048","status":"shipped"}')).toBeNull();
    expect(parseJsonSafe('```json\n{"order_id":"TR-2048","status":"shipped"}\n```')).toEqual({
      order_id: 'TR-2048',
      status: 'shipped',
    });
  });
});
