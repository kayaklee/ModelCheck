import { useState } from 'react';
import { Play, Search } from 'lucide-react';
import type { ModelDiscoveryResult } from '../types';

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

  if (!discovery) {
    return (
      <div className="mc-surface rounded-xl p-8 text-center text-sm text-slate-400">
        暂无模型发现数据，请先拉取模型列表或启动一次完整检测。
      </div>
    );
  }

  const families = Object.entries(discovery.families).sort((a, b) => b[1] - a[1]);
  const filtered = discovery.models.filter((m) => {
    if (familyFilter !== 'all' && m.family !== familyFilter) return false;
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
      </div>

      {/* Models Table */}
      <div className="mc-surface rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="mc-subtle text-[11px] text-slate-400">
              <tr>
                <th className="py-2.5 px-3">Model ID</th>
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
