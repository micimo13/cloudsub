import { useMemo, useState } from 'react';
import { Pause, Play, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { formatRelative } from '../lib/api';
import type { Subscription } from '../types/cloudsub';
import { PosterArtwork } from './PosterArtwork';

interface SubscriptionsViewProps {
  mode: 'active' | 'done';
  subs: Subscription[];
  onSelectSub: (sub: Subscription) => void;
  onPollSub: (id: number) => Promise<void>;
  onTogglePause: (sub: Subscription) => Promise<void>;
  onSyncLibrary: () => Promise<void>;
  onGoToRankings: () => void;
}

export function SubscriptionsView({
  mode,
  subs,
  onSelectSub,
  onPollSub,
  onTogglePause,
  onSyncLibrary,
  onGoToRankings,
}: SubscriptionsViewProps) {
  const [kw, setKw] = useState('');
  const [sortBy, setSortBy] = useState<'time_desc' | 'missing_desc' | 'title_asc'>('time_desc');
  const [pollingId, setPollingId] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);

  const filtered = useMemo(() => {
    const base = subs.filter((s) =>
      mode === 'active' ? s.status === 'active' : s.status !== 'active'
    );
    const q = kw.trim().toLowerCase();
    const matched = q
      ? base.filter((s) => {
          const hay = [s.title, s.official, s.year, s.tmdb_id, s.alias, s.state_detail, s.py, s.pyi]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return q.split(/\s+/).every((part) => hay.includes(part));
        })
      : base;

    return matched.slice().sort((a, b) => {
      if (sortBy === 'missing_desc') return b.missing_eps - a.missing_eps;
      if (sortBy === 'title_asc') {
        const ta = a.official || a.title || `TMDB #${a.tmdb_id}`;
        const tb = b.official || b.title || `TMDB #${b.tmdb_id}`;
        return ta.localeCompare(tb, 'zh-CN');
      }
      return b.created_at - a.created_at;
    });
  }, [subs, mode, kw, sortBy]);

  const handlePoll = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    setPollingId(id);
    try {
      await onPollSub(id);
    } finally {
      setPollingId(null);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onSyncLibrary();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 items-center gap-2">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              placeholder="按片名、别名、年份或 TMDB ID 筛选…"
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="排序方式"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-sky-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="time_desc">最近加入</option>
            <option value="missing_desc">缺集优先</option>
            <option value="title_asc">片名 A-Z</option>
          </select>
        </div>

        <button
          type="button"
          disabled={syncing}
          onClick={handleSync}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? '正在对账 Emby…' : '刷新 Emby 库索引'}
        </button>
      </div>

      {/* Content */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {kw
              ? '没有匹配的订阅条目'
              : mode === 'active'
                ? '当前没有追更中的订阅'
                : '暂无已完结或暂停的订阅'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {mode === 'active' ? '前往热门榜单或检索 TMDB 一键添加订阅。' : '当剧集全部入库齐集后会自动归入此处，并按长周期洗版检索。'}
          </p>
          {mode === 'active' && !kw && (
            <button
              type="button"
              onClick={onGoToRankings}
              className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              前往热门榜单
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filtered.map((sub) => {
              const displayTitle = (sub.official || sub.title || '').trim() || `TMDB #${sub.tmdb_id}`;
              const pct = sub.total_eps > 0 ? Math.min(100, Math.round((sub.have_eps / sub.total_eps) * 100)) : 0;
              const needsFix = (sub.state_detail || '').includes('整改');
              return (
                <div
                  key={sub.id}
                  onClick={() => onSelectSub(sub)}
                  className="group flex cursor-pointer flex-col gap-4 p-4 transition-colors hover:bg-slate-50/80 sm:flex-row sm:items-center dark:hover:bg-slate-800/40"
                >
                  <PosterArtwork
                    src={sub.poster}
                    title={displayTitle}
                    year={sub.year}
                    mediaType={sub.media_type}
                    compact
                    className="aspect-[3/4] w-14 shrink-0 rounded-md border border-slate-200 dark:border-slate-800"
                  />

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {displayTitle}
                      </h3>
                      <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        {sub.year || '—'} · TMDB #{sub.tmdb_id}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          needsFix
                            ? 'text-amber-600 dark:text-amber-400'
                            : sub.status === 'done'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : sub.status === 'paused'
                                ? 'text-slate-500 dark:text-slate-400'
                                : 'text-sky-600 dark:text-sky-400'
                        }`}
                      >
                        {sub.state_detail}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{sub.media_type === 'movie' ? '电影' : '剧集'}</span>
                      {sub.alias ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-xs">别名: {sub.alias}</span>
                        </>
                      ) : null}
                      {sub.include_words ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>必含: {sub.include_words}</span>
                        </>
                      ) : null}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">上次轮询 {formatRelative(sub.last_poll_at)}</span>
                    </div>

                    {/* Slim Episode Coverage Bar */}
                    <div className="flex items-center gap-3 pt-0.5">
                      <div className="h-1.5 w-40 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct === 100
                              ? 'bg-emerald-500'
                              : needsFix
                                ? 'bg-amber-500'
                                : 'bg-sky-600'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                        {sub.have_eps}/{sub.total_eps} 集 ({pct}%)
                        {sub.special_eps > 0 ? ` · S0 ${sub.special_eps} 集` : ''}
                      </span>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={pollingId === sub.id}
                      onClick={(e) => handlePoll(e, sub.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${pollingId === sub.id ? 'animate-spin' : ''}`} />
                      轮询
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePause(sub);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      title={sub.status === 'paused' ? '恢复追更' : '暂停轮询'}
                    >
                      {sub.status === 'paused' ? (
                        <Play className="h-3.5 w-3.5" />
                      ) : (
                        <Pause className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectSub(sub);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      title="详情与筛选规则"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
