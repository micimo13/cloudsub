import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  CloudDirItem,
  LibraryRectifyApplyResult,
  LibraryRectifyItem,
  LibraryRectifyKind,
  LibraryRectifyScanResult,
  LibraryRectifyTargetRoot,
} from '../types/cloudsub';

interface LibraryRectifyPanelProps {
  onToast: (msg: string, tone?: 'info' | 'error') => void;
  onRefresh?: () => Promise<void>;
}

const KIND_META: Record<
  LibraryRectifyKind,
  { label: string; badgeClass: string }
> = {
  misclassified_dir: {
    label: '分类错位',
    badgeClass:
      'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300',
  },
  mixed_wrong_video: {
    label: '疑似错剧',
    badgeClass:
      'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300',
  },
  duplicate_dir: {
    label: '重复目录',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  },
  duplicate_episode: {
    label: '同集多版',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  },
  loose_video_archive: {
    label: '散落归档',
    badgeClass:
      'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300',
  },
  empty_or_junk: {
    label: '空目录/残留',
    badgeClass:
      'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
};

export function LibraryRectifyPanel({ onToast, onRefresh }: LibraryRectifyPanelProps) {
  const [scanMode, setScanMode] = useState<'full' | 'multi'>('full');
  const [selectedRoots, setSelectedRoots] = useState<LibraryRectifyTargetRoot[]>([]);

  // 115 multi-path directory browser state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerStack, setPickerStack] = useState<Array<{ cid: string; name: string }>>([
    { cid: '0', name: '115 根目录' },
  ]);
  const [pickerDirs, setPickerDirs] = useState<CloudDirItem[]>([]);

  // Scan & apply state
  const [scanning, setScanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [scanResult, setScanResult] = useState<LibraryRectifyScanResult | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [kindFilter, setKindFilter] = useState<'all' | LibraryRectifyKind>('all');
  const [kwFilter, setKwFilter] = useState('');
  const [applyMap, setApplyMap] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const currentBrowserPath = useMemo(() => {
    const segs = pickerStack.slice(1).map((x) => x.name);
    return segs.length > 0 ? `/${segs.join('/')}` : '/';
  }, [pickerStack]);

  const currentBrowserCid = pickerStack[pickerStack.length - 1]?.cid || '0';

  const load115Dirs = async (cid: string, nextStack: Array<{ cid: string; name: string }>) => {
    setPickerLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; dirs: CloudDirItem[]; msg?: string }>(
        `/api/115/dirs?cid=${encodeURIComponent(cid)}`
      );
      setPickerStack(nextStack);
      setPickerDirs(res.dirs || []);
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setPickerLoading(false);
    }
  };

  const openPicker = async () => {
    setPickerOpen(true);
    await load115Dirs('0', [{ cid: '0', name: '115 根目录' }]);
  };

  const toggleRootSelection = (root: LibraryRectifyTargetRoot) => {
    setSelectedRoots((prev) => {
      const exists = prev.some((x) => x.cid === root.cid);
      if (exists) return prev.filter((x) => x.cid !== root.cid);
      if (prev.length >= 20) {
        onToast('单次最多同时选择 20 个扫描路径', 'error');
        return prev;
      }
      return [...prev, root];
    });
  };

  const runScan = async () => {
    if (scanMode === 'multi' && selectedRoots.length === 0) {
      onToast('请先添加至少一个需要扫描规整的 115 目录', 'error');
      return;
    }
    setScanning(true);
    try {
      const payload = scanMode === 'multi' ? { targetRoots: selectedRoots } : {};
      const res = await apiRequest<LibraryRectifyScanResult>('/api/library/rectify/scan', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setScanResult(res);
      setApplyMap({});
      setKindFilter('all');
      setKwFilter('');
      setCheckedIds(new Set(res.items.filter((x) => x.selectedByDefault).map((x) => x.id)));
      onToast(res.msg);
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setScanning(false);
    }
  };

  const kindCounts = useMemo(() => {
    const map: Record<string, number> = { all: scanResult?.items.length || 0 };
    for (const item of scanResult?.items || []) {
      map[item.kind] = (map[item.kind] || 0) + 1;
    }
    return map;
  }, [scanResult]);

  const filteredItems = useMemo(() => {
    const items = scanResult?.items || [];
    const q = kwFilter.trim().toLowerCase();
    return items.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.currentPath.toLowerCase().includes(q) ||
        item.targetPath.toLowerCase().includes(q) ||
        item.reason.toLowerCase().includes(q)
      );
    });
  }, [scanResult, kindFilter, kwFilter]);

  const pendingCheckedIds = useMemo(() => {
    return [...checkedIds].filter((id) => !applyMap[id]?.ok);
  }, [checkedIds, applyMap]);

  const toggleItem = (id: string) => {
    if (applyMap[id]?.ok) return;
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredItems) {
        if (!applyMap[item.id]?.ok) next.add(item.id);
      }
      return next;
    });
  };

  const clearFilteredSelection = () => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredItems) {
        next.delete(item.id);
      }
      return next;
    });
  };

  const runApply = async () => {
    if (!scanResult?.scanId || pendingCheckedIds.length === 0) return;
    setApplying(true);
    try {
      const res = await apiRequest<LibraryRectifyApplyResult>('/api/library/rectify/apply', {
        method: 'POST',
        body: JSON.stringify({
          scanId: scanResult.scanId,
          itemIds: pendingCheckedIds,
        }),
      });
      setApplyMap((prev) => {
        const next = { ...prev };
        for (const r of res.results || []) {
          next[r.id] = { ok: r.ok, msg: r.msg };
        }
        return next;
      });
      setCheckedIds((prev) => {
        const next = new Set(prev);
        for (const r of res.results || []) {
          if (r.ok) next.delete(r.id);
        }
        return next;
      });
      onToast(res.msg, res.failed > 0 && res.succeeded === 0 ? 'error' : 'info');
      if (onRefresh) await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Control Card: Full Library vs Multi-Path Manual Verification */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              115 媒体库扫描矫正与人工核验
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              只读扫描 115 媒体库或任意手动多选目录，自动检出分类错位（如动画电影误入动漫区）、重复 (1) 目录、疑似混入错剧、同集多版本及刮削残留；人工逐条勾选确认后再执行规整。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setScanMode('full')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  scanMode === 'full'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                默认全库扫描
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanMode('multi');
                  if (selectedRoots.length === 0 && !pickerOpen) {
                    void openPicker();
                  }
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  scanMode === 'multi'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                手动多选路径 ({selectedRoots.length})
              </button>
            </div>

            <button
              type="button"
              disabled={scanning || applying}
              onClick={runScan}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              {scanning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ScanSearch className="h-3.5 w-3.5" />
              )}
              {scanning ? '正在只读扫描…' : scanMode === 'multi' ? '扫描已选路径' : '一键扫描全库'}
            </button>
          </div>
        </div>

        {/* Multi-path selector drawer */}
        {scanMode === 'multi' && (
          <div className="mt-4 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                已选待规整路径（可跨分区、跨目录同时勾选多个，包含库外旧目录）
              </div>
              <div className="flex items-center gap-2">
                {selectedRoots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedRoots([])}
                    className="text-xs text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
                  >
                    清空已选
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => (pickerOpen ? setPickerOpen(false) : void openPicker())}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  {pickerOpen ? '收起目录浏览器' : '浏览并添加 115 目录'}
                </button>
              </div>
            </div>

            {selectedRoots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-4 py-3 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-400">
                尚未选择路径。点击「浏览并添加 115 目录」，可自由勾选多个分区目录（如 <span className="font-mono">/媒体库/动漫/欧美动画</span>、<span className="font-mono">/旧下载</span>）一次扫描核验。
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {selectedRoots.map((root) => (
                  <div
                    key={root.cid}
                    className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-2.5 py-1.5 text-xs text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200"
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                    <span className="font-mono">{root.path}</span>
                    <button
                      type="button"
                      onClick={() => toggleRootSelection(root)}
                      aria-label={`移除 ${root.path}`}
                      className="rounded p-0.5 text-sky-600 hover:bg-sky-200/60 dark:text-sky-300 dark:hover:bg-sky-500/20"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Inline 115 Cloud Directory Picker */}
            {pickerOpen && (
              <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    {pickerStack.map((crumb, idx) => (
                      <div key={crumb.cid} className="flex items-center gap-1">
                        {idx > 0 && <ChevronRight className="h-3 w-3 text-slate-400" />}
                        <button
                          type="button"
                          onClick={() =>
                            void load115Dirs(crumb.cid, pickerStack.slice(0, idx + 1))
                          }
                          className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                            idx === pickerStack.length - 1
                              ? 'text-slate-900 dark:text-slate-100'
                              : 'text-sky-600 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-500/10'
                          }`}
                        >
                          {crumb.name}
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    {currentBrowserCid !== '0' && (
                      <button
                        type="button"
                        onClick={() =>
                          toggleRootSelection({ cid: currentBrowserCid, path: currentBrowserPath })
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300"
                      >
                        {selectedRoots.some((x) => x.cid === currentBrowserCid) ? (
                          <>
                            <Check className="h-3 w-3" />
                            当前目录已加入
                          </>
                        ) : (
                          <>
                            <Plus className="h-3 w-3" />
                            加入当前目录
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={pickerLoading}
                      onClick={() => void load115Dirs(currentBrowserCid, pickerStack)}
                      className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      title="刷新目录列表"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${pickerLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {pickerLoading ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500">
                      正在读取 115 目录树…
                    </div>
                  ) : pickerDirs.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500">
                      该目录下无子文件夹（可点击右上角「加入当前目录」直接扫描此文件夹）
                    </div>
                  ) : (
                    pickerDirs.map((dir) => {
                      const fullPath =
                        currentBrowserPath === '/'
                          ? `/${dir.name}`
                          : `${currentBrowserPath}/${dir.name}`;
                      const isPicked = selectedRoots.some((x) => x.cid === dir.cid);
                      return (
                        <div
                          key={dir.cid}
                          className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs hover:bg-white dark:hover:bg-slate-900"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void load115Dirs(dir.cid, [
                                ...pickerStack,
                                { cid: dir.cid, name: dir.name },
                              ])
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left text-slate-800 hover:text-sky-600 dark:text-slate-200 dark:hover:text-sky-400"
                          >
                            <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                            <span className="truncate font-medium">{dir.name}</span>
                            <span className="font-mono text-[11px] text-slate-400 shrink-0">
                              进入 ›
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleRootSelection({ cid: dir.cid, path: fullPath })}
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                              isPicked
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                            }`}
                          >
                            {isPicked ? (
                              <>
                                <Check className="h-3 w-3" />
                                已选
                              </>
                            ) : (
                              <>
                                <Plus className="h-3 w-3" />
                                选中
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scan Summary & Human Verification Workbench */}
      {scanResult && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {/* Metrics Strip */}
          <div className="grid grid-cols-2 divide-y divide-slate-200 border-b border-slate-200 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
            <div className="px-4 py-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">已扫描目录</div>
              <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {scanResult.scannedDirs}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">识别作品 / 视频</div>
              <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {scanResult.scannedShows} 部 · {scanResult.scannedVideos} 集
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">检出待核验项</div>
              <div
                className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                  scanResult.items.length > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {scanResult.items.length} 项
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">本次待执行</div>
              <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-sky-600 dark:text-sky-400">
                {pendingCheckedIds.length} 项已勾选
              </div>
            </div>
          </div>

          {scanResult.rateLimited && (
            <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                扫描中途触发 115 频率保护，当前展示已扫完部分结果；建议改用「手动多选路径」分批核验特定分区。
              </span>
            </div>
          )}

          {/* Filter & Execute Action Bar */}
          {scanResult.items.length > 0 ? (
            <>
              <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', '全部'],
                      ['misclassified_dir', '分类错位'],
                      ['mixed_wrong_video', '疑似错剧'],
                      ['duplicate_dir', '重复目录'],
                      ['duplicate_episode', '同集多版'],
                      ['loose_video_archive', '散落归档'],
                      ['empty_or_junk', '空目录/残留'],
                    ] as const
                  ).map(([k, label]) => {
                    const cnt = kindCounts[k] || 0;
                    if (k !== 'all' && cnt === 0) return null;
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setKindFilter(k)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          kindFilter === k
                            ? 'bg-slate-900 text-white dark:bg-sky-600'
                            : 'bg-slate-100 text-slate-600 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-slate-100'
                        }`}
                      >
                        {label} ({cnt})
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      value={kwFilter}
                      onChange={(e) => setKwFilter(e.target.value)}
                      placeholder="筛选片名或路径…"
                      className="w-44 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={selectAllFiltered}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    全选当前
                  </button>
                  <button
                    type="button"
                    onClick={clearFilteredSelection}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    取消全选
                  </button>
                  <button
                    type="button"
                    disabled={applying || pendingCheckedIds.length === 0}
                    onClick={runApply}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
                  >
                    {applying ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {applying ? '正在执行矫正…' : `执行选中矫正 (${pendingCheckedIds.length})`}
                  </button>
                </div>
              </div>

              {/* Issues Table */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[840px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="w-10 px-4 py-2.5 text-center">选</th>
                      <th className="px-3 py-2.5 font-medium">类型与动作</th>
                      <th className="px-3 py-2.5 font-medium">当前路径 → 矫正目标</th>
                      <th className="px-3 py-2.5 font-medium">核验依据</th>
                      <th className="px-4 py-2.5 text-right font-medium">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredItems.map((item: LibraryRectifyItem) => {
                      const doneState = applyMap[item.id];
                      const isDone = Boolean(doneState?.ok);
                      const isChecked = checkedIds.has(item.id);
                      const meta = KIND_META[item.kind];
                      return (
                        <tr
                          key={item.id}
                          onClick={() => toggleItem(item.id)}
                          className={`cursor-pointer transition-colors ${
                            isDone
                              ? 'bg-emerald-50/40 dark:bg-emerald-500/5'
                              : isChecked
                                ? 'bg-sky-50/40 hover:bg-sky-50/70 dark:bg-sky-500/5 dark:hover:bg-sky-500/10'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td
                            className="px-4 py-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isDone ? (
                              <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleItem(item.id)}
                                className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                              />
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span
                              className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            <div className="mt-1 font-medium text-slate-800 dark:text-slate-200">
                              {item.actionLabel}
                            </div>
                          </td>
                          <td className="max-w-md px-3 py-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {item.title}
                              {typeof item.fileCount === 'number' && item.fileCount > 0 ? (
                                <span className="ml-1.5 font-mono text-[11px] font-normal text-slate-400">
                                  ({item.fileCount} 个视频)
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-1 break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {item.currentPath}
                            </div>
                            <div className="mt-0.5 flex items-start gap-1 break-all font-mono text-[11px] text-sky-700 dark:text-sky-300">
                              <ArrowRight className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{item.targetPath}</span>
                            </div>
                          </td>
                          <td className="max-w-xs px-3 py-3 text-slate-600 dark:text-slate-300">
                            {item.reason}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {doneState ? (
                              doneState.ok ? (
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  已矫正
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400"
                                  title={doneState.msg}
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  失败
                                </span>
                              )
                            ) : (
                              <span className="text-slate-400">待核验</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-500" />
              <div className="mt-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                当前扫描范围内目录与文件规整无误
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {scanResult.msg}
              </p>
            </div>
          )}

          {/* Safety Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>
                扫描完全只读；所有移出/清理操作均移入 115 回收站（可恢复），矫正完成后自动同步 STRM 并刷新 Emby。
              </span>
            </div>
            <div className="flex items-center gap-1 font-mono">
              <Trash2 className="h-3 w-3" />
              <span>范围：{scanResult.scannedRoots.map((r) => r.path).join(' , ')}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
