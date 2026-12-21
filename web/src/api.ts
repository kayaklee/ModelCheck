import type {
  AuditConfig,
  AuditProgressEvent,
  AuditReport,
  HealthInfo,
  HistorySummaryRow,
  ModelDiscoveryResult,
} from './types';

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`Health check failed: HTTP ${res.status}`);
  return res.json();
}

export async function apiDiscoverModels(baseUrl: string, apiKey: string): Promise<ModelDiscoveryResult> {
  const res = await fetch('/api/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl, apiKey }),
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

export function exportUrl(id: string, format: 'json' | 'md' | 'html'): string {
  return `/api/audits/${encodeURIComponent(id)}/export?format=${format}`;
}
