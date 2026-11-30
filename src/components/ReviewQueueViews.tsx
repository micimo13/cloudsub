import { useState } from 'react';
import { Check, ExternalLink, Plus, RotateCcw, X } from 'lucide-react';
import { apiRequest, formatRelative, isSafeHttpHref } from '../lib/api';
import type { PendingItem, SuspectItem } from '../types/cloudsub';
import { PosterArtwork } from './PosterArtwork';

interface PendingViewProps {
  items: PendingItem[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export function PendingView({ items, onRefresh, onToast }: PendingViewProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const act = async (id: number, action: 'go' | 'sub' | 'ignore') => {
    setBusyKey(`${id}:${action}`);
    try {
      const res = await apiRequest<{ msg?: string }>('/api/pending/act', {
        method: 'POST',
        body: JSON.stringify({ id, act: action }),
      });
      onToast(res.msg || '操作完成');
      await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white py-16 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">待确认队列已清空</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          仅当候选资源处于分数擦边区间、发现独立新季或 9B 核验无法自动拍板时才会进入此处。
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {items.map((item) => (
            <div key={item.id} className="flex flex-col gap-5 p-5 lg:flex-row lg:items-start">
              <PosterArtwork
                src={item.poster}
                title={item.title}
                year={item.year}
                mediaType={item.media_type}
                compact
                className="aspect-[3/4] w-20 shrink-0 rounded-lg border border-slate-200 dark:border-slate-800"
              />

              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {item.year || '—'} · {item.cloud === '115' ? '115 网盘' : '阿里云盘'} · 匹配度{' '}
                      {(item.score * 100).toFixed(0)}%
                    </span>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-400">
                    #{item.id} · {formatRelative(item.created_at)}
                  </span>
                </div>

                <div className="font-mono text-xs text-slate-700 break-all dark:text-slate-300">
                  {item.note}
                  {item.pw ? `  (提取码: ${item.pw})` : ''}
                </div>

                <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <div>
                    <span className="font-medium text-slate-700 dark:text-slate-200">进入原因：</span>
                    {item.reason}
                  </div>
                  <div>
                    <span className="font-medium text-slate-700 dark:text-slate-200">AI 核验：</span>
                    {item.ai_verdict}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {item.sub_id === null ? (
                    <button
                      type="button"
                      disabled={busyKey === `${item.id}:sub`}
                      onClick={() => act(item.id, 'sub')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {item.from_staging ? '新增订阅并归档暂存' : '新增订阅并转存'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyKey === `${item.id}:go`}
                      onClick={() => act(item.id, 'go')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
                    >
                      <Check className="h-3.5 w-3.5" />
                      确认转存
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyKey === `${item.id}:ignore`}
                    onClick={() => act(item.id, 'ignore')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                    忽略候选
                  </button>

                  {isSafeHttpHref(item.url) && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      查看分享页
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface SuspectViewProps {
  items: SuspectItem[];
  onRefresh: () => Promise<void>;
  onOpenSubById: (subId: number) => void;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export function SuspectView({
  items,
  onRefresh,
  onOpenSubById,
  onToast,
}: SuspectViewProps) {
  const [clearingId, setClearingId] = useState<number | null>(null);

  const handleClear = async (id: number) => {
    setClearingId(id);
    try {
      await apiRequest('/api/suspect/clear', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      onToast('已清除疑似误判标记，下轮轮询将重新核验');
      await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setClearingId(null);
    }
  };

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white py-16 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">暂无疑似误判记录</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          当某订阅连续 ≥2 轮被跳过或命中候选却无法解析集号时，跳过错漏巡检会将其汇总至此供人工复核。
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {items.map((item) => (
          <div key={item.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
            <PosterArtwork
              src={item.poster}
              title={item.title}
              year={item.year}
              mediaType={item.media_type}
              compact
              className="aspect-[3/4] w-16 shrink-0 rounded-lg border border-slate-200 dark:border-slate-800"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {item.title}
                </h3>
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  {item.kind === 'skip' ? '连续跳过' : '连续未命中'} · {item.rounds} 轮
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-400">
                  {formatRelative(item.updated_at)}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">{item.reason}</p>
              <p className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                最近候选：{item.last_note}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onOpenSubById(item.sub_id)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                调整筛选词
              </button>
              <button
                type="button"
                disabled={clearingId === item.id}
                onClick={() => handleClear(item.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                清除标记
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
