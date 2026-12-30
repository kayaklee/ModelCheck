import { setImmediate } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runFullAudit } from '../src/core/auditor.js';
import { discoverModels } from '../src/core/model-discovery.js';
import type { AuditConfig, AuditProgressEvent } from '../src/core/types.js';

const target = { baseUrl: 'https://mock.invalid/v1', apiKey: 'local-test-only' };
const ids = ['alpha', 'beta', 'gamma', 'omega'];
const audit: AuditConfig = {
  ...target, models: ['all'], preferredProtocol: 'openai', diagnosisMode: 'none', benchmarkSamples: 1,
  modules: {
    discovery: true, performance: true, protocol: false, fingerprint: false, tokenizer: false,
    promptInjection: false, antiDegradation: false, stability: false, boundary: false,
  },
};

// Delay the first model by one event-loop turn so other models can finish out of order.
function gateway() {
  const stats = { started: [] as string[], finished: [] as string[], peak: 0, active: 0, aborted: 0 };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (init?.method === 'GET') return Response.json({ data: ids });
    const body = JSON.parse(String(init?.body));
    const model = body.model ?? String(url).split('/models/')[1].split(':')[0];
    stats.started.push(model);
    stats.peak = Math.max(stats.peak, ++stats.active);
    if (model === ids[0]) await setImmediate();
    else await Promise.resolve();
    stats.active--;
    if (init?.signal?.aborted) {
      stats.aborted++;
      throw init.signal.reason;
    }
    stats.finished.push(model);
    if (!String(url).endsWith('/chat/completions')) return Response.json({}, { status: 405 });
    const tokens = ids.indexOf(model) + 1;
    return Response.json({
      model, choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: tokens, completion_tokens: 1, total_tokens: tokens + 1 },
    });
  });
  return stats;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('bounded model concurrency', () => {
  it.each([[undefined, 3], [1, 1], [2, 2], [8, 4]])(
    'limits protocol checks at %s and reports progress per model', async (modelConcurrency, expected) => {
      const stats = gateway();
      const progress: number[] = [];
      const catalog = await discoverModels({
        ...target, probeProtocols: true, modelConcurrency, onProtocolProgress: (done) => progress.push(done),
      });
      expect(stats.peak).toBe(expected);
      expect(stats.started.slice(0, expected)).toEqual(ids.slice(0, expected));
      expect(stats.started).toHaveLength(5 * ids.length);
      expect(progress).toEqual([0, 1, 2, 3, 4]);
      expect(catalog.models.map((m) => m.id)).toEqual(ids);
      for (const m of catalog.models) {
        expect(m.protocolChecks?.map((c) => c.protocol)).toEqual(['openai', 'responses', 'anthropic', 'gemini']);
        expect(m.supportedProtocols).toEqual(['openai']);
      }
    },
  );

  it('stops in-flight protocol checks and queued models when cancelled after the first result', async () => {
    const stats = gateway();
    const controller = new AbortController();
    const progress: number[] = [];
    await expect(discoverModels({
      ...target, probeProtocols: true, modelConcurrency: 2, signal: controller.signal,
      onProtocolProgress: (done) => {
        progress.push(done);
        if (done === 1) controller.abort();
      },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(progress).toEqual([0, 1]);
    expect(stats.started).toEqual(['alpha', 'beta', 'beta', 'beta', 'beta', 'beta']);
    expect(stats.aborted).toBe(1);
    expect(stats.active).toBe(0);
  });

  it('reuses free slots, preserves catalog order, and counts usage once when models finish out of order', async () => {
    const stats = gateway();
    const events: AuditProgressEvent[] = [];
    const report = await runFullAudit(audit, { onProgress: (event) => events.push(event) });
    expect(stats.peak).toBe(2);
    expect(stats.started).toEqual(ids);
    expect(stats.finished).toEqual(['beta', 'gamma', 'omega', 'alpha']);
    expect(report.modelConcurrency).toBe(2);
    expect(report.models.map((m) => m.model)).toEqual(ids);
    expect(report.models.map((m) => m.usage.totalTokens)).toEqual([2, 3, 4, 5]);
    expect(report.totalUsage.totalTokens).toBe(14);
    const progress = events.map((event) => event.percent);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress.at(-1)).toBe(100);
    expect(events.filter((event) => event.phase === 'complete')).toHaveLength(1);
  });

  it.each([1, 3])('respects a limit of %i for explicitly selected models', async (modelConcurrency) => {
    const stats = gateway();
    const models = ['alpha', 'omega', 'gamma', 'beta'];
    const report = await runFullAudit({ ...audit, models, modelConcurrency });
    expect(stats.peak).toBe(modelConcurrency);
    expect(report.models.map((m) => m.model)).toEqual(models);
    if (modelConcurrency === 1) expect(stats.finished).toEqual(models);
  });

  it('accepts the legacy top-level concurrency and prefers an explicit model limit', async () => {
    const stats = gateway();
    await runFullAudit({ ...audit, concurrency: 1 });
    expect(stats.peak).toBe(1);
    await runFullAudit({ ...audit, concurrency: 1, modelConcurrency: 3 });
    expect(stats.peak).toBe(3);
  });

  it('rejects invalid limits in the core before contacting the gateway', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
    await expect(runFullAudit({ ...audit, modelConcurrency: 0 })).rejects.toThrow(/modelConcurrency/);
    await expect(discoverModels({ ...target, probeProtocols: true, modelConcurrency: 9 })).rejects.toThrow(/modelConcurrency/);
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps the per-model burst width independent of the model limit', async () => {
    const stats = gateway();
    const report = await runFullAudit({
      ...audit, modelConcurrency: 2, modules: { ...audit.modules, performance: false, stability: true },
      stability: { sequentialCount: 0, burstWaves: 1, concurrency: 3 },
    });
    expect(stats.peak).toBe(6);
    expect(report.models.map((m) => m.stability?.totalRequests)).toEqual([3, 3, 3, 3]);
  });

  it('cancels in-flight probes, retains started models and skips the queue', async () => {
    const stats = gateway();
    const controller = new AbortController();
    const report = await runFullAudit(audit, {
      signal: controller.signal,
      onProgress: (event) => {
        if (event.model === 'beta' && stats.finished.length > 0) controller.abort();
      },
    });
    expect(report.status).toBe('cancelled');
    expect(stats.started).toEqual(['alpha', 'beta']);
    expect(stats.aborted).toBe(1);
    expect(report.models.map((m) => m.model)).toEqual(['alpha', 'beta']);
  });

  it('stops siblings and drains in-flight work on a fatal error', async () => {
    const stats = gateway();
    await expect(runFullAudit(audit, {
      onProgress: (event) => { if (event.model === 'beta') throw new Error('fatal'); },
    })).rejects.toThrow('fatal');
    expect(stats.started).toEqual(['alpha']);
    expect(stats.active).toBe(0);
    expect(stats.aborted).toBe(1);
  });
});
