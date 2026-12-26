import type {
  AuditConfig,
  AuditProgressEvent,
  AuditReport,
  DiscoveredModel,
  HarnessInstallStatus,
  HarnessName,
  HarnessPreflightResult,
  HealthInfo,
  HistorySummaryRow,
  ModelDiscoveryResult,
  ReportLocale,
} from './types';

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`Health check failed: HTTP ${res.status}`);
  return res.json();
}

export async function apiListHarnesses(): Promise<HarnessInstallStatus[]> {
  const res = await fetch('/api/harnesses');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export async function apiPreflightHarness(
  harness: HarnessName,
  locale?: ReportLocale | 'auto',
): Promise<HarnessPreflightResult> {
  const res = await fetch('/api/harnesses/preflight', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ harness, locale }),
  });
  const data = await res.json();
  if (!res.ok && !data?.harness) throw new Error(data.error || `HTTP ${res.status}`);
  return data as HarnessPreflightResult;
}

export async function apiDiscoverModels(
  params:
    | { baseUrl: string; apiKey: string; probeProtocols?: boolean; modelConcurrency?: number; harness?: undefined; locale?: ReportLocale | 'auto' }
    | { harness: HarnessName; baseUrl?: undefined; apiKey?: undefined; locale?: ReportLocale | 'auto' },
  signal?: AbortSignal,
  onProgress?: (completed: number, total: number) => void,
): Promise<ModelDiscoveryResult & { preflight?: HarnessPreflightResult }> {
  const res = await fetch('/api/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: onProgress ? 'application/x-ndjson' : 'application/json' },
    body: JSON.stringify(params),
    signal,
  });
  if (res.body && res.headers.get('content-type')?.includes('application/x-ndjson')) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw new Error('协议探测连接已中断，请重试。');
        const lines = (pending + value).split('\n');
        pending = lines.pop()!;
        for (const line of lines) {
          const event = JSON.parse(line);
          if (event.error) throw new Error(event.error);
          if (event.result) return event.result;
          onProgress?.(event.completed, event.total);
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export function downloadModelList(models: DiscoveredModel[], withProtocols: boolean): void {
  const rows = models.map(({ id, supportedProtocols }) => withProtocols ? { id, supportedProtocols } : id);
  const file = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = withProtocols ? 'model-protocols.json' : 'models.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

export async function apiStartAudit(config: AuditConfig): Promise<{ id: string; status: string }> {
  const res = await fetch('/api/audits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function apiCancelAudit(id: string): Promise<void> {
  await fetch(`/api/audits/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
}

export async function apiGetAudit(id: string): Promise<AuditReport> {
  const res = await fetch(`/api/audits/${encodeURIComponent(id)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function apiListHistory(limit = 30): Promise<HistorySummaryRow[]> {
  const res = await fetch(`/api/history?limit=${limit}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export async function apiDeleteHistory(id: string): Promise<void> {
  await fetch(`/api/audits/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function subscribeAuditEvents(
  id: string,
  handlers: {
    onProgress: (ev: AuditProgressEvent) => void;
    onDone: (info: { id: string; status: string }) => void;
    onError: (message: string) => void;
  },
): () => void {
  const es = new EventSource(`/api/audits/${encodeURIComponent(id)}/events`);
  es.addEventListener('progress', (e) => {
    try {
      handlers.onProgress(JSON.parse((e as MessageEvent).data));
    } catch {
      // ignore malformed event
    }
  });
  es.addEventListener('done', (e) => {
    try {
      handlers.onDone(JSON.parse((e as MessageEvent).data));
    } finally {
      es.close();
    }
  });
  es.addEventListener('error', (e) => {
    const raw = (e as MessageEvent).data;
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        handlers.onError(parsed.error || 'Audit error');
      } catch {
        handlers.onError(String(raw));
      }
      es.close();
    }
  });
  return () => es.close();
}

export function exportUrl(
  id: string,
  format: 'json' | 'md' | 'html' | 'pdf',
  lang?: ReportLocale | 'auto',
): string {
  const qs = new URLSearchParams({ format });
  if (lang && lang !== 'auto') qs.set('lang', lang);
  return `/api/audits/${encodeURIComponent(id)}/export?${qs.toString()}`;
}
