import { Clock, Trash2, X } from 'lucide-react';
import type { HistorySummaryRow } from '../types';

export function HistoryDrawer({
  open,
  items,
  activeId,
  onClose,
  onSelect,
  onDelete,
}: {
  open: boolean;
  items: HistorySummaryRow[];
  activeId?: string;
  onClose: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-md mc-surface h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Clock className="w-4 h-4 text-blue-400" />
            历史检测记录 ({items.length})
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
          {items.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">暂无本地保存的历史审计记录。</div>
          )}
          {items.map((item) => (
            <div
              key={item.id}
              onClick={() => {
                onSelect(item.id);
                onClose();
              }}
              className={`px-5 py-3.5 hover:bg-slate-800/40 cursor-pointer flex items-start justify-between gap-3 ${
                activeId === item.id ? 'bg-blue-500/10' : ''
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold truncate">{item.models.join(', ') || item.id}</span>
                  {item.primaryGrade && (
                    <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 font-mono text-[10px] font-bold">
                      {item.primaryGrade} ({item.primaryScore})
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-slate-400 truncate">{item.baseUrl}</div>
                <div className="text-[11px] font-mono text-slate-500 flex items-center gap-3">
                  <span>{item.createdAt.slice(0, 19).replace('T', ' ')}</span>
                  <span>{item.totalTokens.toLocaleString()} tok</span>
                  <span>{(item.durationMs / 1000).toFixed(1)}s</span>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(item.id);
                }}
                className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                title="删除记录"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
