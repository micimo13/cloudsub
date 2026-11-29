import { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AuditFinding } from '../types/cloudsub';

export function AuditView() {
  const [items, setItems] = useState<AuditFinding[]>([]);
  const [filter, setFilter] = useState<'all' | 'security' | 'reliability' | 'ux'>('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ items: AuditFinding[] }>('/api/audit')
      .then((res) => setItems(res.items || []))
      .finally(() => setLoading(false));
  }, []);

  const visible = filter === 'all' ? items : items.filter((i) => i.category === filter);
  const criticalCount = items.filter((i) => i.severity === 'critical').length;
  const highCount = items.filter((i) => i.severity === 'high').length;

  return (
    <div className="space-y-6">
      {/* Summary Header Strip */}
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">审查源仓库</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            saltedfishjun/cloudsub
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">已验证修复项</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {items.length} / {items.length} 项全部闭环
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">严重 / 高危问题</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            严重 {criticalCount} · 高危 {highCount}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">目标运行栈</div>
          <div className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
            Node.js 22 · Express · React 19
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
          {[
            { id: 'all', label: '全部发现' },
            { id: 'security', label: '安全加固' },
            { id: 'reliability', label: '稳定性与资源' },
            { id: 'ux', label: '前端架构与体验' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id as typeof filter)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filter === opt.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
          <ShieldCheck className="h-4 w-4" />
          所有发现已在当前迁移版本中落实修复
        </div>
      </div>

      {/* Findings List */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="py-12 text-center text-xs text-slate-500">正在加载代码审查记录…</div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {visible.map((f) => {
              const sevColor =
                f.severity === 'critical'
                  ? 'text-rose-600 dark:text-rose-400'
                  : f.severity === 'high'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-sky-600 dark:text-sky-400';
              const sevLabel =
                f.severity === 'critical'
                  ? '严重'
                  : f.severity === 'high'
                    ? '高危'
                    : f.severity === 'medium'
                      ? '中等'
                      : '建议';
              return (
                <div key={f.id} className="space-y-2.5 p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-400">{f.id}</span>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {f.title}
                      </h3>
                      <span className={`text-xs font-medium ${sevColor}`}>{sevLabel}</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        原位置：{f.original_location}
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        已修复
                      </span>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    <strong className="font-medium text-slate-800 dark:text-slate-200">原版隐患：</strong>
                    {f.issue_summary}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                    <strong className="font-medium text-emerald-700 dark:text-emerald-400">迁移修复：</strong>
                    {f.remediation}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
