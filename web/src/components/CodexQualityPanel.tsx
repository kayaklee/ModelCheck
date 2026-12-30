import { codexQualityView } from '../../../src/core/codex-quality-view';
import type { CodexQualityReport } from '../types';

const tones = {
  normal: 'text-emerald-400',
  suspect: 'text-amber-400',
  degraded: 'text-red-400',
  unknown: 'text-slate-400',
};

export function CodexQualityPanel({ report }: { report: CodexQualityReport }) {
  const { title, summary, notes, tables } = codexQualityView(report);
  return (
    <section className="mc-surface rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 className="font-semibold">{title}</h3>
        <span className={'text-sm ' + tones[report.verdict]}>{summary}</span>
      </div>
      {tables.map(({ columns, rows }) => (
        <div key={columns[0]} className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="text-slate-400">
              <tr>{columns.map(col => <th key={col} className="whitespace-nowrap px-3 py-2">{col}</th>)}</tr>
            </thead>
            <tbody>{rows.map((row, i) => (
              <tr key={i} className="border-t border-slate-700/40">
                {row.map((cell, j) => <td key={j} className="px-3 py-2 break-words">{cell}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      ))}
      <div className="text-xs text-slate-400 space-y-1 break-words">
        {notes.map(note => <p key={note}>{note}</p>)}
      </div>
    </section>
  );
}
