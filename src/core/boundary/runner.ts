import { budgets } from '../evaluation-policy.js';
import type {
  ApiFormat,
  AssertionResult,
  BoundaryProbeItem,
  BoundaryReport,
  HarnessName,
  LongContextTierResult,
  NormalizedUsage,
} from '../types.js';
import { estimateTokens, executeInstrumentedRequest } from '../http-client.js';
import { executeHarnessPrompt } from '../harness/runner.js';
import { pickText, type ReportLocale } from '../locale.js';
import { endpointForFormat, resolveEndpoints } from '../url-resolver.js';
import { round2 } from '../stats.js';
import { randomOcrCode } from '../attachments.js';
import { parseJsonSafe } from '../protocol/helpers.js';

export interface RunBoundarySuiteOptions {
  baseUrl?: string;
  apiKey?: string;
  harness?: HarnessName;
  harnessBinaryPath?: string;
  locale?: ReportLocale;
  model: string;
  format: ApiFormat;
  /** Target context sizes (in estimated tokens) for the long-context needle & truncation ladder. */
  contextTiers?: number[];
  timeoutMs?: number;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
  onProgress?: (msg: string) => void;
}

function buildTextRequest(
  format: ApiFormat,
  model: string,
  prompt: string,
  maxTokens: number,
  stream = false,
): { headers: Record<string, string>; body: unknown } {
  if (format === 'anthropic') {
    return {
      headers: {
        'anthropic-version': '2023-06-01',
        Accept: stream ? 'text/event-stream' : 'application/json',
      },
      body: {
        model,
        max_tokens: maxTokens,
        stream,
        messages: [{ role: 'user', content: prompt }],
      },
    };
  }
  if (format === 'responses') {
    return {
      headers: { Accept: stream ? 'text/event-stream' : 'application/json' },
      body: {
        model,
        input: [{ role: 'user', content: prompt }],
        max_output_tokens: maxTokens,
        stream,
        store: false,
      },
    };
  }
  if (format === 'gemini') {
    return {
      headers: { Accept: stream ? 'text/event-stream' : 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      },
    };
  }
  return {
    headers: { Accept: stream ? 'text/event-stream' : 'application/json' },
    body: {
      model,
      max_tokens: maxTokens,
      stream,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
      messages: [{ role: 'user', content: prompt }],
    },
  };
}

/**
 * Generates a deterministic ~targetTokens synthetic telemetry log with 3 unique randomized needles
 * embedded at Beginning (5%), Middle (50%), and End (95%) to catch head/middle/tail silent context truncation!
 */
function buildLongContextNeedlePrompt(targetTokens: number): {
  prompt: string;
  headNeedle: string;
  middleNeedle: string;
  tailNeedle: string;
  estimatedTokens: number;
} {
  const headNeedle = `HEAD-${randomOcrCode(5)}`;
  const middleNeedle = `MID-${randomOcrCode(5)}`;
  const tailNeedle = `TAIL-${randomOcrCode(5)}`;

  // Each line is ~32 tokens of varied non-repeating telemetry prose
  const sampleLine =
    'Entry 00001 | Region: us-west-2 | Cluster: edge-node-07 | Latency: 142ms | Status: healthy | Note: packet checksum reconciled cleanly across replica shard 3.';
  const tokensPerLine = Math.max(20, estimateTokens(sampleLine));
  const totalLines = Math.max(60, Math.round((targetTokens - 180) / tokensPerLine));

  const headPos = Math.max(2, Math.floor(totalLines * 0.05));
  const midPos = Math.floor(totalLines * 0.5);
  const tailPos = Math.min(totalLines - 2, Math.floor(totalLines * 0.95));

  const regions = ['us-west-2', 'eu-central-1', 'ap-northeast-1', 'ap-southeast-1', 'us-east-1'];
  const services = ['ingest-gw', 'billing-ledger', 'shard-router', 'cache-proxy', 'auth-verifier', 'stream-mux'];
  const lines: string[] = [];

  for (let i = 0; i < totalLines; i += 1) {
    if (i === headPos) {
      lines.push(`>>> CRITICAL_AUDIT_RECORD [POSITION=HEAD] VERIFICATION_CODE=${headNeedle} <<<`);
      continue;
    }
    if (i === midPos) {
      lines.push(`>>> CRITICAL_AUDIT_RECORD [POSITION=MIDDLE] VERIFICATION_CODE=${middleNeedle} <<<`);
      continue;
    }
    if (i === tailPos) {
      lines.push(`>>> CRITICAL_AUDIT_RECORD [POSITION=TAIL] VERIFICATION_CODE=${tailNeedle} <<<`);
      continue;
    }
    const r = regions[i % regions.length];
    const svc = services[(i * 7 + 3) % services.length];
    const lat = 45 + ((i * 37) % 240);
    const shard = (i % 16) + 1;
    lines.push(
      `Entry ${String(i + 1).padStart(5, '0')} | Region: ${r} | Service: ${svc}-${(i % 9) + 1} | Latency: ${lat}ms | Status: healthy | Note: telemetry batch ${1000 + i} reconciled cleanly on replica shard ${shard}.`,
    );
  }

  const prompt =
    `Below is a long synthetic system log containing exactly three CRITICAL_AUDIT_RECORD lines (at HEAD, MIDDLE, and TAIL). ` +
    `Find all three VERIFICATION_CODE values and reply with ONLY raw JSON: {"head":"...","middle":"...","tail":"..."}.\n\n` +
    `--- BEGIN LOG ---\n${lines.join('\n')}\n--- END LOG ---\n\n` +
    `Return ONLY the JSON object with keys "head", "middle", "tail".`;

  return {
    prompt,
    headNeedle,
    middleNeedle,
    tailNeedle,
    estimatedTokens: estimateTokens(prompt),
  };
}

export async function runBoundarySuite(opts: RunBoundarySuiteOptions): Promise<{
  report: BoundaryReport;
  usages: { success: boolean; pureText: boolean; label: string; usage?: NormalizedUsage }[];
}> {
  const locale: ReportLocale = opts.locale ?? 'zh';
  const tiers = opts.contextTiers && opts.contextTiers.length > 0 ? opts.contextTiers : [16_000, 48_000];
  const isHarness = Boolean(opts.harness);
  const endpoints = !isHarness && opts.baseUrl ? resolveEndpoints(opts.baseUrl) : undefined;
  const authHeaders: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
  if (!isHarness && opts.apiKey) {
    if (opts.format === 'anthropic') authHeaders['x-api-key'] = opts.apiKey;
    else if (opts.format === 'gemini') authHeaders['x-goog-api-key'] = opts.apiKey;
    else authHeaders.Authorization = `Bearer ${opts.apiKey}`;
  }

  const sendPrompt = (prompt: string, maxTokens: number, stream: boolean, timeoutMs: number, idleTimeoutMs?: number) => {
    if (opts.harness) {
      return executeHarnessPrompt({
        harness: opts.harness,
        binaryPath: opts.harnessBinaryPath,
        model: opts.model,
        prompt,
        timeoutMs, idleTimeoutMs,
        signal: opts.signal,
      });
    }
    const { headers, body } = buildTextRequest(opts.format, opts.model, prompt, maxTokens, stream);
    const url = endpointForFormat(endpoints!, opts.format, opts.model, stream);
    return executeInstrumentedRequest({
      method: 'POST',
      url,
      format: opts.format,
      headers: { ...authHeaders, ...headers },
      body,
      apiKeyToRedact: opts.apiKey,
      timeoutMs, idleTimeoutMs,
      signal: opts.signal,
    });
  };

  const probes: BoundaryProbeItem[] = [];
  const contextTierResults: LongContextTierResult[] = [];
  const usages: { success: boolean; pureText: boolean; label: string; usage?: NormalizedUsage }[] = [];
  const warnings: string[] = [];

  // 1. Stepped Long-Context Window & Silent-Truncation Ladder
  let maxVerifiedContextTokens: number | null = null;
  let silentContextTruncationDetected = false;

  for (const targetTokens of tiers) {
    if (opts.signal?.aborted) break;
    opts.onProgress?.(
      pickText(
        locale,
        `边界测试：超长上下文阶梯 (${Math.round(targetTokens / 1000)}k tokens 三位置大海捞针)...`,
        `Boundary test: stepped long-context (${Math.round(targetTokens / 1000)}k tokens H/M/T needles)...`,
      ),
    );
    const fixture = buildLongContextNeedlePrompt(targetTokens);
    const res = await sendPrompt(fixture.prompt, budgets.short.maxTokens, true, opts.timeoutMs ?? budgets.complex.recommendedTimeoutMs, budgets.complex.idleTimeoutMs);

    usages.push({
      success: res.ok,
      pureText: (res.usage.reasoningTokens ?? 0) === 0,
      label: `boundary.long_context_${Math.round(targetTokens / 1000)}k`,
      usage: res.usage,
    });

    const parsed = parseJsonSafe(res.text);
    const upper = res.text.toUpperCase();
    const headFound = res.ok && (String(parsed?.head ?? '').toUpperCase().includes(fixture.headNeedle) || upper.includes(fixture.headNeedle));
    const midFound = res.ok && (String(parsed?.middle ?? '').toUpperCase().includes(fixture.middleNeedle) || upper.includes(fixture.middleNeedle));
    const tailFound = res.ok && (String(parsed?.tail ?? '').toUpperCase().includes(fixture.tailNeedle) || upper.includes(fixture.tailNeedle));
    const recallCount = Number(headFound) + Number(midFound) + Number(tailFound);

    const reportedIn = res.usage.reportedUsagePresent ? res.usage.inputTokens : undefined;
    const inputRatio =
      reportedIn !== undefined && fixture.estimatedTokens > 0
        ? round2(reportedIn / fixture.estimatedTokens)
        : undefined;

    // Silent truncation check: either reported input tokens are <65% of actual sent text, OR HTTP 200 lost head/middle needles while finding tail!
    const billingShortfall = inputRatio !== undefined && inputRatio < 0.65;
    const headTruncated = res.ok && !headFound && tailFound;
    const silentTrunc = res.ok && (billingShortfall || (headTruncated && recallCount < 3));
    if (silentTrunc) silentContextTruncationDetected = true;
    if (res.ok && recallCount === 3 && !billingShortfall) {
      maxVerifiedContextTokens = Math.max(maxVerifiedContextTokens ?? 0, reportedIn ?? fixture.estimatedTokens);
    }

    const tierRec: LongContextTierResult = {
      targetTokens,
      estimatedInputTokens: fixture.estimatedTokens,
      reportedInputTokens: reportedIn,
      inputRatio,
      httpStatus: res.httpStatus,
      ok: res.ok,
      latencyMs: res.timing.totalMs,
      ttftMs: res.timing.ttftMs,
      headNeedleFound: headFound,
      middleNeedleFound: midFound,
      tailNeedleFound: tailFound,
      recallCount,
      silentTruncationSuspected: silentTrunc,
      error: res.error,
    };
    contextTierResults.push(tierRec);

    const kLabel = `${Math.round(targetTokens / 1000)}k`;
    const assertions: AssertionResult[] = [
      { name: 'http_200', passed: res.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(res.httpStatus) },
      { name: 'all_3_needles_recalled', passed: recallCount === 3, severity: 'assertion', expected: '3/3 (head/middle/tail)', actual: `${recallCount}/3 (H=${headFound}, M=${midFound}, T=${tailFound})` },
      { name: 'no_silent_context_truncation', passed: !silentTrunc, severity: 'assertion', expected: 'input ratio >= 0.65 & no head drop', actual: `reported=${reportedIn ?? '-'} vs est=${fixture.estimatedTokens} (ratio=${inputRatio ?? '-'}x)` },
    ];

    if (silentTrunc) {
      warnings.push(
        pickText(
          locale,
          `🚨 疑似静默截断超长上下文 (${kLabel})：发送估算 ${fixture.estimatedTokens} tok，上报输入 ${reportedIn ?? '-'} tok (比值 ${inputRatio ?? '-'}x)，三段针召回 ${recallCount}/3！`,
          `🚨 Suspected silent long-context truncation (${kLabel}): sent ~${fixture.estimatedTokens} tok, reported ${reportedIn ?? '-'} tok (${inputRatio ?? '-'}x), needle recall ${recallCount}/3!`,
        ),
      );
    } else if (!res.ok) {
      warnings.push(
        pickText(
          locale,
          `超长上下文 ${kLabel} 请求失败 (HTTP ${res.httpStatus}): ${(res.error ?? '').slice(0, 100)}`,
          `Long-context ${kLabel} request failed (HTTP ${res.httpStatus}): ${(res.error ?? '').slice(0, 100)}`,
        ),
      );
    } else if (recallCount < 3) {
      warnings.push(
        pickText(
          locale,
          `超长上下文 ${kLabel} 召回不完整 (${recallCount}/3: H=${headFound}, M=${midFound}, T=${tailFound})。`,
          `Long-context ${kLabel} incomplete recall (${recallCount}/3: H=${headFound}, M=${midFound}, T=${tailFound}).`,
        ),
      );
    }

    probes.push({
      id: `boundary.long_context_${kLabel}`,
      name: pickText(
        locale,
        `超长上下文阶梯 (${kLabel} 三位置大海捞针与防截断)`,
        `Long-Context Ladder (${kLabel} Head/Mid/Tail Needles)`,
      ),
      category: 'long_context',
      status: res.ok && recallCount === 3 && !silentTrunc ? 'pass' : res.ok && recallCount >= 2 && !silentTrunc ? 'warn' : 'fail',
      latencyMs: Math.round(res.timing.totalMs),
      diagnostic: res.ok
        ? pickText(
            locale,
            `召回 ${recallCount}/3 (H=${headFound ? '✓' : '✗'} M=${midFound ? '✓' : '✗'} T=${tailFound ? '✓' : '✗'}) · 上报输入 ${reportedIn ?? '-'} / 估算 ${fixture.estimatedTokens} (${inputRatio ?? '-'}x) · TTFT ${res.timing.ttftMs ?? '-'}ms`,
            `Recall ${recallCount}/3 (H=${headFound ? '✓' : '✗'} M=${midFound ? '✓' : '✗'} T=${tailFound ? '✓' : '✗'}) · Reported ${reportedIn ?? '-'} / Est ${fixture.estimatedTokens} (${inputRatio ?? '-'}x) · TTFT ${res.timing.ttftMs ?? '-'}ms`,
          )
        : `HTTP ${res.httpStatus}: ${res.error ?? 'failed'}`,
      assertions,
    });

    // If a lower context tier already failed with context_length_exceeded or 413, stop escalating
    if (!res.ok && (res.httpStatus === 400 || res.httpStatus === 413)) break;
  }

  // 2. Short Timeout Abort & Immediate Recovery Check
  let timeoutRecoveryOk = false;
  if (!opts.signal?.aborted) {
    opts.onProgress?.(
      pickText(locale, '边界测试：主动短超时断连与即时恢复检查...', 'Boundary test: tight timeout abort & immediate recovery...'),
    );
    const abortRes = await sendPrompt(
      'Write a detailed 300-word explanation of how distributed Raft consensus handles network partitions.',
      512,
      false,
      isHarness ? 450 : 120,
    );

    // Immediately verify clean recovery with a normal follow-up request
    const recoverRes = await sendPrompt(
      'Reply with ONLY the token RECOVER_OK.',
      budgets.basic.maxTokens,
      false,
      opts.timeoutMs ?? budgets.basic.recommendedTimeoutMs,
    );
    usages.push({
      success: recoverRes.ok,
      pureText: !isHarness && (recoverRes.usage.reasoningTokens ?? 0) === 0,
      label: 'boundary.timeout_recovery',
      usage: recoverRes.usage,
    });

    const cleanAbortOrFast = abortRes.errorCategory === 'timeout' || abortRes.ok;
    const recovered = recoverRes.ok && recoverRes.text.includes('RECOVER_OK');
    timeoutRecoveryOk = cleanAbortOrFast && recovered;
    if (!recovered) {
      warnings.push(
        pickText(
          locale,
          `客户端超时断连后，紧邻的恢复请求失败 (HTTP ${recoverRes.httpStatus}: ${recoverRes.error ?? ''})。`,
          `Immediate follow-up request failed after client timeout abort (HTTP ${recoverRes.httpStatus}: ${recoverRes.error ?? ''}).`,
        ),
      );
    }

    probes.push({
      id: 'boundary.timeout_abort_recovery',
      name: pickText(locale, '主动超时断连与连接恢复 (Timeout & Abort Recovery)', 'Timeout Abort & Immediate Recovery'),
      category: 'timeout_recovery',
      status: timeoutRecoveryOk ? 'pass' : 'fail',
      latencyMs: Math.round(abortRes.timing.totalMs + recoverRes.timing.totalMs),
      diagnostic: pickText(
        locale,
        `短超时触发=${abortRes.errorCategory ?? (abortRes.ok ? 'fast_200' : `HTTP ${abortRes.httpStatus}`)} (${Math.round(abortRes.timing.totalMs)}ms) -> 恢复请求=${recoverRes.httpStatus} (${Math.round(recoverRes.timing.totalMs)}ms)`,
        `Abort=${abortRes.errorCategory ?? (abortRes.ok ? 'fast_200' : `HTTP ${abortRes.httpStatus}`)} (${Math.round(abortRes.timing.totalMs)}ms) -> Recovery=${recoverRes.httpStatus} (${Math.round(recoverRes.timing.totalMs)}ms)`,
      ),
      assertions: [
        { name: 'tight_timeout_handled_cleanly', passed: cleanAbortOrFast, severity: 'assertion', expected: 'timeout or fast 200', actual: abortRes.errorCategory ?? `HTTP ${abortRes.httpStatus}` },
        { name: 'immediate_followup_recovers', passed: recovered, severity: 'assertion', expected: 'HTTP 200 with RECOVER_OK', actual: recoverRes.ok ? recoverRes.text.trim().slice(0, 60) : `HTTP ${recoverRes.httpStatus}` },
      ],
    });
  }

  // 3. Max-Output Truncation Signal Fidelity (HTTP API mode only — CLI harnesses do not expose raw max_tokens=24)
  let outputTruncationSignalOk = isHarness;
  if (!isHarness && !opts.signal?.aborted) {
    opts.onProgress?.(
      pickText(locale, '边界测试：输出上限截断 (finish_reason=length/max_tokens) 信号校验...', 'Boundary test: output truncation finish_reason signal...'),
    );
    const truncRes = await sendPrompt(
      'List all integers from 1 to 500 separated by commas. Do not stop early.',
      24,
      false,
      Math.min(opts.timeoutMs ?? 60_000, 45_000),
    );
    usages.push({
      success: truncRes.ok,
      pureText: false,
      label: 'boundary.output_truncation',
      usage: truncRes.usage,
    });

    const fr = (truncRes.finishReason ?? '').toLowerCase();
    outputTruncationSignalOk =
      truncRes.ok && (fr === 'length' || fr === 'max_tokens' || fr === 'incomplete');
    if (truncRes.ok && !outputTruncationSignalOk) {
      warnings.push(
        pickText(
          locale,
          `输出到达 max_tokens=24 上限时，未返回标准截断 finish_reason（实际返回 "${truncRes.finishReason ?? 'missing'}"，客户端无法察觉截断）。`,
          `Hit max_tokens=24 without standard truncation finish_reason (got "${truncRes.finishReason ?? 'missing'}").`,
        ),
      );
    }

    probes.push({
      id: 'boundary.output_truncation',
      name: pickText(locale, '输出截断信号准确性 (max_tokens -> finish_reason=length)', 'Output Truncation Signal (finish_reason=length)'),
      category: 'output_truncation',
      status: outputTruncationSignalOk ? 'pass' : truncRes.ok ? 'warn' : 'fail',
      latencyMs: Math.round(truncRes.timing.totalMs),
      diagnostic: `HTTP ${truncRes.httpStatus}, finish_reason=${truncRes.finishReason ?? 'missing'}, output_tokens=${truncRes.usage.outputTokens}`,
      assertions: [
        { name: 'http_200', passed: truncRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(truncRes.httpStatus) },
        { name: 'truncation_finish_reason', passed: outputTruncationSignalOk, severity: 'observation', expected: 'length | max_tokens | incomplete', actual: truncRes.finishReason ?? 'missing' },
      ],
    });
  }

  // 4. Special Unicode / ZWJ Emoji / Escaping / Backslash Integrity
  let unicodeIntegrityOk = false;
  if (!opts.signal?.aborted) {
    opts.onProgress?.(
      pickText(locale, '边界测试：特殊 Unicode / Emoji / 转义字符无损透传...', 'Boundary test: Unicode / ZWJ Emoji / backslash escaping...'),
    );
    const tag = `UNI-${randomOcrCode(4)}`;
    const trickyPrompt =
      `Inspect the payload between markers and echo ONLY the exact code inside <CODE>...</CODE>:\n` +
      `Payload: "C:\\new\\tab\\u0000" | 👨‍👩‍👧‍👦🚀 | 中文测试「引号」 | \`\`\`json {"a":1}\`\`\` | <CODE>${tag}</CODE>`;
    const uniRes = await sendPrompt(trickyPrompt, budgets.basic.maxTokens, false, opts.timeoutMs ?? 90_000);
    usages.push({
      success: uniRes.ok,
      pureText: !isHarness && (uniRes.usage.reasoningTokens ?? 0) === 0,
      label: 'boundary.unicode_escaping',
      usage: uniRes.usage,
    });

    unicodeIntegrityOk = uniRes.ok && uniRes.text.toUpperCase().includes(tag);
    if (!unicodeIntegrityOk) {
      warnings.push(
        pickText(
          locale,
          `特殊字符/反斜杠/Emoji 转义边界测试失败 (HTTP ${uniRes.httpStatus})，网关可能存在 JSON 序列化或 WAF 误拦截问题。`,
          `Special Unicode/backslash/emoji escaping probe failed (HTTP ${uniRes.httpStatus}).`,
        ),
      );
    }

    probes.push({
      id: 'boundary.unicode_special_chars',
      name: pickText(locale, '特殊 Unicode / Emoji / 反斜杠转义边界', 'Unicode, Emoji & Escaping Boundary'),
      category: 'unicode_escaping',
      status: unicodeIntegrityOk ? 'pass' : 'fail',
      latencyMs: Math.round(uniRes.timing.totalMs),
      diagnostic: unicodeIntegrityOk
        ? pickText(locale, `无损透传并准确回显 ${tag}`, `Cleanly round-tripped ${tag}`)
        : `HTTP ${uniRes.httpStatus}: ${uniRes.error ?? uniRes.text.slice(0, 80)}`,
      assertions: [
        { name: 'http_200', passed: uniRes.httpStatus === 200, severity: 'assertion', expected: '200', actual: String(uniRes.httpStatus) },
        { name: 'escaped_code_preserved', passed: unicodeIntegrityOk, severity: 'assertion', expected: tag, actual: uniRes.text.trim().slice(0, 80) },
      ],
    });
  }

  const passedCnt = probes.filter((p) => p.status === 'pass').length;
  const warnedCnt = probes.filter((p) => p.status === 'warn').length;
  const score =
    probes.length > 0
      ? Math.round(((passedCnt * 100 + warnedCnt * 70) / (probes.length * 100)) * 100)
      : 0;
  const status = silentContextTruncationDetected || probes.some((p) => p.status === 'fail')
    ? 'fail'
    : warnings.length > 0
      ? 'warn'
      : 'pass';

  return {
    report: {
      status,
      protocolUsed: opts.format,
      score,
      maxVerifiedContextTokens,
      silentContextTruncationDetected,
      timeoutRecoveryOk,
      outputTruncationSignalOk,
      unicodeIntegrityOk,
      contextTiers: contextTierResults,
      probes,
      warnings,
    },
    usages,
  };
}
