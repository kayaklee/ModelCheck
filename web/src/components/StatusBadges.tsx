import type { AuthenticityVerdict, ProbeStatus, ProtocolSampleOutcome } from '../types';

export function protocolStatusText(
  result: ProtocolSampleOutcome, stream: ProtocolSampleOutcome['status'] | 'not_tested' = 'not_tested',
) {
  const endpoint = { reachable: '可达', unsupported: '不支持', unknown: '未确认' }[result.endpointStatus];
  const text = { ok: '正常', empty: '为空', truncated: '截断', unknown: '未确认' }[result.textStatus];
  const sse = { supported: '支持', unsupported: '不支持', unknown: '未确认', not_tested: '未测' }[stream];
  return `接口${endpoint} · 文本${text} · SSE ${sse}`;
}

export function ProbeStatusBadge({ status }: { status: ProbeStatus }) {
  const map: Record<ProbeStatus, { label: string; cls: string }> = {
    pass: { label: 'PASS', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
    warn: { label: 'WARN', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
    fail: { label: 'FAIL', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
    unsupported: { label: 'UNSUPPORTED', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
    skipped: { label: 'SKIPPED', cls: 'bg-slate-500/10 text-slate-500 border-slate-500/20' },
    evidence_insufficient: { label: '证据不足', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  };
  const item = map[status];
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold tracking-wide rounded border font-mono ${item.cls}`}>
      {item.label}
    </span>
  );
}

export const VERDICT_META: Record<
  AuthenticityVerdict,
  { label: string; short: string; cls: string; borderCls: string }
> = {
  verified_authentic: {
    label: '高度可信 · 真模型无掺水',
    short: '高度可信',
    cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    borderCls: 'border-emerald-500/40 bg-emerald-500/5',
  },
  likely_authentic: {
    label: '基本符合预期模型',
    short: '基本符合',
    cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    borderCls: 'border-sky-500/40 bg-sky-500/5',
  },
  suspected_mismatch: {
    label: '存在异常 · 疑似混用或降智',
    short: '疑似异常',
    cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    borderCls: 'border-amber-500/40 bg-amber-500/5',
  },
  likely_spoofed: {
    label: '高危警报 · 疑似偷换模型/严重掺水',
    short: '高危疑似掺水',
    cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    borderCls: 'border-rose-500/40 bg-rose-500/5',
  },
  uncertain: {
    label: '证据不足 · 建议复检',
    short: '证据不足',
    cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    borderCls: 'border-slate-500/40 bg-slate-500/5',
  },
  unregistered: {
    label: '未收录于指纹库',
    short: '库外模型',
    cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    borderCls: 'border-indigo-500/40 bg-indigo-500/5',
  },
  not_run: {
    label: '未运行',
    short: '未运行',
    cls: 'bg-slate-500/10 text-slate-400 border-slate-500/20',
    borderCls: 'border-slate-700',
  },
};

export function VerdictBadge({ verdict }: { verdict: AuthenticityVerdict }) {
  const m = VERDICT_META[verdict];
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-full border ${m.cls}`}>
      {m.label}
    </span>
  );
}

export function fmtMs(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1)} ms`;
}

export function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

export function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString();
}
