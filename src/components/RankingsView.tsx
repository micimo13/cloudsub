import { useEffect, useState } from 'react';
import { Check, Plus, RefreshCw, Search } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { RankingItem, Subscription } from '../types/cloudsub';
import { PosterArtwork } from './PosterArtwork';

interface RankingsViewProps {
  subs: Subscription[];
  onOpenDetail: (item: RankingItem) => void;
  onQuickSubscribe: (item: RankingItem) => Promise<void>;
}

export function RankingsView({
  subs,
  onOpenDetail,
  onQuickSubscribe,
}: RankingsViewProps) {
  const [kind, setKind] = useState<'all' | 'tv' | 'movie'>('all');
  const [feed, setFeed] = useState<'trending' | 'popular'>('trending');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<RankingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [subscribingId, setSubscribingId] = useState<number | null>(null);

  const subByTmdb = new Map(subs.map((s) => [s.tmdb_id, s]));

  const loadData = async (q = activeQuery) => {
    setLoading(true);
    try {
      if (q.trim()) {
        const res = await apiRequest<{ items: RankingItem[] }>(
          `/api/search?kw=${encodeURIComponent(q.trim())}&kind=${kind === 'all' ? 'multi' : kind}`
        );
        setItems(res.items || []);
      } else {
        const res = await apiRequest<{ items: RankingItem[] }>(
          `/api/rankings?kind=${kind}&feed=${feed}`
        );
        setItems(res.items || []);
      }
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [kind, feed, activeQuery]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const handleSubClick = async (e: React.MouseEvent, item: RankingItem) => {
    e.stopPropagation();
    setSubscribingId(item.tmdb_id);
    try {
      await onQuickSubscribe(item);
    } finally {
      setSubscribingId(null);
    }
  };

  return (
    <div className="min-w-0 space-y-6">
      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
            {[
              { id: 'all', label: '全部影视' },
              { id: 'tv', label: '热门剧集' },
              { id: 'movie', label: '热门电影' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKind(opt.id as 'all' | 'tv' | 'movie')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  kind === opt.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {!activeQuery && (
            <div className="flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
              {[
                { id: 'trending', label: '本周趋势' },
                { id: 'popular', label: '高分口碑' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFeed(opt.id as 'trending' | 'popular')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    feed === opt.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (!e.target.value.trim() && activeQuery) setActiveQuery('');
              }}
              placeholder="搜 TMDB 片名、原名或年份…"
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-sky-600 dark:hover:bg-sky-500"
          >
            检索
          </button>
          <button
            type="button"
            onClick={() => loadData()}
            aria-label="刷新榜单"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </form>
      </div>

      {activeQuery && (
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span>
            关键词「<strong className="font-medium text-slate-900 dark:text-slate-100">{activeQuery}</strong>」共找到{' '}
            <span className="font-mono tabular-nums">{items.length}</span> 个条目
          </span>
          <button
            type="button"
            onClick={() => {
              setSearchInput('');
              setActiveQuery('');
            }}
            className="font-medium text-sky-600 hover:underline dark:text-sky-400"
          >
            返回热门榜单
          </button>
        </div>
      )}

      {/* Poster Grid */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="aspect-[3/4] animate-pulse bg-slate-200 dark:bg-slate-800" />
              <div className="space-y-2 p-3.5">
                <div className="h-4 w-3/4 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500 dark:text-slate-400">暂无匹配榜单条目</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5">
          {items.map((item) => {
            const existingSub = subByTmdb.get(item.tmdb_id);
            return (
              <article
                key={item.tmdb_id}
                onClick={() => onOpenDetail(item)}
                className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
              >
                <div className="relative aspect-[3/4] w-full overflow-hidden">
                  <PosterArtwork
                    src={item.poster}
                    title={item.title}
                    year={item.year}
                    mediaType={item.media_type}
                    className="h-full w-full"
                  />
                  {/* Measured bottom contrast scrim for score & resource count */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent px-3 pb-2.5 pt-8">
                    <div className="flex items-center justify-between text-[11px] font-medium text-white/95">
                      <span className="font-mono tabular-nums">
                        TMDB {item.vote.toFixed(1)}
                      </span>
                      <span className="font-mono tabular-nums text-white/85">
                        {item.res.total} 条网盘源
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                  <div>
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </h3>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">{item.year || '—'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.media_type === 'movie' ? '电影' : '剧集'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate font-mono tabular-nums">
                        115:{item.res.by['115'] || 0} / 阿里:{item.res.by.aliyun || 0}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(existingSub) || subscribingId === item.tmdb_id}
                    onClick={(e) => handleSubClick(e, item)}
                    className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      existingSub
                        ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500'
                    }`}
                  >
                    {existingSub ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        {existingSub.status === 'done' ? '已入库完结' : '追更中'}
                      </>
                    ) : subscribingId === item.tmdb_id ? (
                      '订阅中…'
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        加入订阅
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
