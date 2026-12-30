import { useState } from 'react';
import { Download, Play, Search } from 'lucide-react';
import { downloadModelList } from '../api';
import { protocolStatusText } from './StatusBadges';
import type { DiscoveredModel, HttpApiFormat, ModelDiscoveryResult } from '../types';

const PROTOCOL_LABELS: Record<HttpApiFormat, string> = {
  openai: 'OpenAI Chat',
  responses: 'OpenAI Responses',
  anthropic: 'Anthropic Messages',
  gemini: 'Gemini Native',
};

function ProtocolResults({ model }: { model: DiscoveredModel }) {
  const unknown = model.protocolChecks?.filter((c) => c.status === 'unknown').length ?? 0;
  return (
    <details className="min-w-56 max-w-sm">
      <summary className="cursor-pointer leading-6">
        {model.supportedProtocols?.length ? model.supportedProtocols.map((protocol) => (
          <span key={protocol} className="inline-block mr-1.5 px-1.5 rounded bg-emerald-500/10 text-emerald-500 font-medium leading-5">
            {PROTOCOL_LABELS[protocol]}
          </span>
        )) : '暂无已验证协议'}
        {unknown > 0 && <span className="text-amber-500 text-[11px]">{unknown} 项未确认</span>}
      </summary>
      <div className="mt-2 space-y-2 text-[11px] text-[var(--muted)]">
        {model.protocolChecks?.map((c) => (
          <div key={c.protocol} className="break-words">
            <div className="font-medium">
              {PROTOCOL_LABELS[c.protocol]} · {{ supported: '支持', unsupported: '不支持', unknown: '未确认' }[c.status]}
              {c.httpStatus > 0 && ` · HTTP ${c.httpStatus}`} · {c.latencyMs}ms
            </div>
            {c.endpointStatus && <div>{protocolStatusText(c, c.stream?.status)}</div>}
            <div className="break-all font-mono">{c.endpointUrl} · {c.authMode}</div>
            {(c.initialAttempt || c.stream?.initialAttempt) && <div>输出上限已从 256 提至 1024 复测</div>}
            {c.error && <div className="break-all">{c.error}</div>}
            {c.stream?.error && <div className="break-all">SSE · {c.stream.httpStatus ? 'HTTP ' + c.stream.httpStatus : '网络错误'} · {c.stream.error}</div>}
          </div>
        ))}
      </div>
    </details>
  );
}

export function ModelCatalogTab({
  discovery,
  onAuditSingleModel,
  running,
}: {
  discovery?: ModelDiscoveryResult;
  onAuditSingleModel: (modelId: string) => void;
  running: boolean;
}) {
  const [query, setQuery] = useState('');
  const [familyFilter, setFamilyFilter] = useState('all');
  const [protocolFilter, setProtocolFilter] = useState('all');

  if (!discovery) {
    return (
      <div className="mc-surface rounded-xl p-8 text-center text-sm text-slate-400">
        暂无模型发现数据，请先拉取模型列表或启动一次完整检测。
      </div>
    );
  }

  const withProtocols = discovery.models.some((m) => m.supportedProtocols !== undefined);
  const families = Object.entries(discovery.families).sort((a, b) => b[1] - a[1]);
  const filtered = discovery.models.filter((m) => {
    if (familyFilter !== 'all' && m.family !== familyFilter) return false;
    if (withProtocols && protocolFilter !== 'all' && !m.supportedProtocols?.some((p) => p === protocolFilter)) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      m.id.toLowerCase().includes(q) ||
      (m.displayName ?? '').toLowerCase().includes(q) ||
      (m.expectedBankCategory ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      {/* Discovery Endpoint Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {discovery.surfaceChecks.map((sc) => (
          <div key={sc.surface} className="mc-surface rounded-xl p-3.5 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{sc.surface}</span>
              <span
                className={`font-mono px-1.5 py-0.5 rounded text-[10px] ${
                  sc.ok ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-700/60 text-slate-400'
                }`}
              >
                HTTP {sc.httpStatus}
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-400 truncate" title={sc.url}>
              {sc.url}
            </div>
            <div className="font-mono text-[11px] text-slate-300">
              {sc.ok ? `发现 ${sc.modelCount} 个模型 · ${sc.latencyMs}ms` : sc.detail ?? '不可用'}
            </div>
            {sc.ok && sc.detail && discovery.authModeUsed !== 'harness' && (
              <div className="text-amber-500 break-all">{sc.detail}</div>
            )}
          </div>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索模型 ID / 名称..."
            className="w-full h-8 pl-8 pr-3 rounded-lg mc-surface text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        {withProtocols && (
          <select
            aria-label="按已验证协议筛选"
            value={protocolFilter}
            onChange={(e) => setProtocolFilter(e.target.value)}
            className="h-8 px-2.5 rounded-lg mc-surface text-xs"
          >
            <option value="all">全部协议</option>
            {Object.entries(PROTOCOL_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        )}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setFamilyFilter('all')}
            className={`px-2.5 py-1 rounded text-xs border cursor-pointer ${
              familyFilter === 'all' ? 'border-blue-500 bg-blue-500/15 text-blue-300' : 'border-slate-800 text-slate-400'
            }`}
          >
            全部 ({discovery.totalCount})
          </button>
          {families.map(([fam, count]) => (
            <button
              type="button"
              key={fam}
              onClick={() => setFamilyFilter(fam)}
              className={`px-2.5 py-1 rounded text-xs border cursor-pointer ${
                familyFilter === fam ? 'border-blue-500 bg-blue-500/15 text-blue-300' : 'border-slate-800 text-slate-400'
              }`}
            >
              {fam} ({count})
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={!filtered.length}
          onClick={() => downloadModelList(filtered, withProtocols)}
          className="ml-auto h-8 px-2.5 rounded-lg mc-surface hover:border-blue-500 text-xs inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> 导出 JSON ({filtered.length})
        </button>
      </div>

      {/* Models Table */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="mc-subtle text-[11px] text-slate-400">
              <tr>
                <th className="py-2.5 px-3">Model ID</th>
                {withProtocols && <th className="py-2.5 px-3">文本验证通过的协议（展开查看 SSE）</th>}
                <th className="py-2.5 px-3">展示名称</th>
                <th className="py-2.5 px-3">家族</th>
                <th className="py-2.5 px-3">指纹库匹配</th>
                <th className="py-2.5 px-3">推理档位</th>
                <th className="py-2.5 px-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.map((m) => (
                <tr key={m.id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-3 font-mono font-medium">{m.id}</td>
                  {withProtocols && <td className="py-2.5 px-3"><ProtocolResults model={m} /></td>}
                  <td className="py-2.5 px-3 text-slate-300">{m.displayName ?? '—'}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-400">{m.family}</td>
                  <td className="py-2.5 px-3 font-mono">
                    {m.inFingerprintBank ? (
                      <span className="text-emerald-400">✓ {m.expectedBankCategory}</span>
                    ) : (
                      <span className="text-slate-500">未收录</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400">
                    {m.supportedEfforts.length > 0 ? m.supportedEfforts.join(', ') : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => onAuditSingleModel(m.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 disabled:opacity-40 cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      检测
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
