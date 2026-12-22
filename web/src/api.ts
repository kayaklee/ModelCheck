import type {
  AuditConfig,
  AuditProgressEvent,
  AuditReport,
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
    | { baseUrl: string; apiKey: string; harness?: undefined; locale?: ReportLocale | 'auto' }
    | { harness: HarnessName; baseUrl?: undefined; apiKey?: undefined; locale?: ReportLocale | 'auto' },
): Promise<ModelDiscoveryResult & { preflight?: HarnessPreflightResult }> {
  const res = await fetch('/api/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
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
