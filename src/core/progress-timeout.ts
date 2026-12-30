/** A first-output deadline followed by renewable inactivity deadlines. Heartbeats do not call progress(). */
export function progressTimeout(firstMs: number, idleMs: number | undefined, expire: () => void) {
  const idle = idleMs ?? Math.min(firstMs, 60_000);
  let active = false;
  let closed = false;
  let maxOutput = 0;
  let maxReasoning = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function arm(ms: number) {
    if (timer) clearTimeout(timer);
    if (ms > 0) timer = setTimeout(() => {
      closed = true;
      expire();
    }, ms);
  }
  arm(firstMs);
  return {
    // Hidden reasoning may only be observable through cumulative usage. Renew the
    // current window without shortening the first-output wait or changing TTFT.
    observeTokens(output = 0, reasoning = 0, initial = false) {
      if (closed || (output <= maxOutput && reasoning <= maxReasoning)) return;
      maxOutput = Math.max(maxOutput, output);
      maxReasoning = Math.max(maxReasoning, reasoning);
      if (!initial) timer?.refresh();
    },
    progress() {
      if (closed || firstMs <= 0) return;
      if (active) timer?.refresh();
      else {
        active = true;
        arm(idle);
      }
    },
    describe() {
      return active
        ? 'idle timeout after ' + idle + 'ms without new output'
        : 'first-output timeout after ' + firstMs + 'ms';
    },
    stop() {
      closed = true;
      if (timer) clearTimeout(timer);
    },
  };
}
