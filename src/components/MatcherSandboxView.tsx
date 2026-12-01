import { useEffect, useState } from 'react';
import { CheckCircle2, FolderKanban, GitMerge, Play, Trash2, Wrench, XCircle } from 'lucide-react';
import { apiRequest, formatDateTime } from '../lib/api';
import type { ArchiveLedgerEntry, MatcherResult, MediaRegion, Subscription } from '../types/cloudsub';
import { LibraryRectifyPanel } from './LibraryRectifyPanel';

interface MatcherSandboxViewProps {
  subs: Subscription[];
  onToast: (msg: string, tone?: 'info' | 'error') => void;
  onRefresh: () => Promise<void>;
}

const SAMPLE_PRESETS = [
  {
    label: '国产动画 4K',
    subIndex: 0,
    note: '【高码4K】凡人修仙传 年番4 第147集 2160p WEB-DL HEVC 10bit HDR10 60fps 国语中字.mp4',
  },
  {
    label: '特别篇归 S0',
    subIndex: 0,
    note: '凡人修仙传 特别篇 中章 燕家堡之战 4K DolbyVision DDP5.1 特效字幕.mkv',
  },
  {
    label: '国产剧集 4K',
    subIndex: 1,
    note: '唐朝诡事录之西行 S02E40 2160p UHD BluRay REMUX HDR10+ TrueHD Atmos 官种.mkv',
  },
  {
    label: '噪声词拦截',
    subIndex: 0,
    note: '凡人修仙传 1080p 官方预告片 花絮解说.mp4',
  },
];

export function MatcherSandboxView({ subs, onToast, onRefresh }: MatcherSandboxViewProps) {
  const [selectedSubId, setSelectedSubId] = useState<number>(subs[0]?.id || 1);
  const [regionOverride, setRegionOverride] = useState<MediaRegion>(subs[0]?.region || '华语');
  const [note, setNote] = useState(SAMPLE_PRESETS[0].note);
  const [ext, setExt] = useState('mkv');
  const [result, setResult] = useState<MatcherResult | null>(null);
  const [ledger, setLedger] = useState<ArchiveLedgerEntry[]>([]);
  const [testing, setTesting] = useState(false);
  const [busyTool, setBusyTool] = useState<string | null>(null);

  const runTest = async (
    customNote = note,
    customSubId = selectedSubId,
    customRegion = regionOverride
  ) => {
    setTesting(true);
    try {
      const res = await apiRequest<{ result: MatcherResult }>('/api/matcher/test', {
        method: 'POST',
        body: JSON.stringify({
          sub_id: customSubId,
          region: customRegion,
          note: customNote,
          ext,
        }),
      });
      setResult(res.result);
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setTesting(false);
    }
  };

  const loadLedger = async () => {
    try {
      const res = await apiRequest<{ items: ArchiveLedgerEntry[] }>('/api/staging/archive_log');
      setLedger(res.items || []);
    } catch {
      setLedger([]);
    }
  };

  useEffect(() => {
    runTest();
    loadLedger();
  }, []);

  const triggerOp = async (endpoint: string, body: Record<string, unknown>, label: string) => {
    setBusyTool(`${endpoint}:${JSON.stringify(body)}`);
    try {
      const res = await apiRequest<{ msg: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onToast(res.msg || `${label}完成`);
      await Promise.all([loadLedger(), onRefresh()]);
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setBusyTool(null);
    }
  };

  return (
    <div className="min-w-0 space-y-6">
      {/* 6-Step Direct Pipeline Reference Bar */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        {[
          { step: '01', name: 'PanSou 检索', desc: '115 / 阿里云盘寻源' },
          { step: '02', name: '匹配与查重', desc: 'Emby 库存对比' },
          { step: '03', name: '网盘转存', desc: '原生接管 / 阿里秒传' },
          { step: '04', name: '规范改名', desc: 'TMDB 官方名+规格' },
          { step: '05', name: '自动分类', desc: '4 大类 + 二级分区' },
          { step: '06', name: 'Emby 入库', desc: '自动刷新+写记录' },
        ].map((item) => (
          <div key={item.step} className="px-3.5 py-3 sm:px-4">
            <div className="font-mono text-[11px] font-semibold text-sky-600 dark:text-sky-400">
              {item.step}. {item.name}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{item.desc}</div>
          </div>
        ))}
      </div>

      {/* Live Matcher, Renaming & Classification Evaluator */}
      <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              匹配、改名与分类归档沙盒
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              实时演练 6 道匹配闸口、7 类规格标签提取、Season 0 特别篇路由与最终 115 媒体库分类路径。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {SAMPLE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  const targetSub = subs[preset.subIndex] || subs[0];
                  const nextId = targetSub?.id || selectedSubId;
                  const nextRegion = targetSub?.region || '华语';
                  setSelectedSubId(nextId);
                  setRegionOverride(nextRegion);
                  setNote(preset.note);
                  runTest(preset.note, nextId, nextRegion);
                }}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runTest();
          }}
          className="mt-4 grid gap-3 lg:grid-cols-12"
        >
          <div className="lg:col-span-3">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              目标订阅上下文
            </label>
            <select
              value={selectedSubId}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                const nextSub = subs.find((s) => s.id === nextId);
                const nextRegion = nextSub?.region || '华语';
                setSelectedSubId(nextId);
                setRegionOverride(nextRegion);
                runTest(note, nextId, nextRegion);
              }}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {subs.map((s) => (
                <option key={s.id} value={s.id}>
                  #{s.id} {s.official || s.title || `TMDB #${s.tmdb_id}`} ({s.year || '—'})
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              产地二级分区
            </label>
            <select
              value={regionOverride}
              onChange={(e) => {
                const nextReg = e.target.value as MediaRegion;
                setRegionOverride(nextReg);
                runTest(note, selectedSubId, nextReg);
              }}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="华语">华语</option>
              <option value="欧美">欧美</option>
              <option value="日韩">日韩</option>
              <option value="其他">其他</option>
            </select>
          </div>

          <div className="lg:col-span-5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              候选分享标题 / 原始文件名
            </label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="输入任意网盘标题或文件名进行打分、改名与分类预览…"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="flex items-end gap-2 lg:col-span-2">
            <select
              value={ext}
              onChange={(e) => setExt(e.target.value)}
              aria-label="扩展名"
              className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="mkv">.mkv</option>
              <option value="mp4">.mp4</option>
              <option value="ts">.ts</option>
            </select>
            <button
              type="submit"
              disabled={testing}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              <Play className="h-3.5 w-3.5" />
              演算
            </button>
          </div>
        </form>

        {result && (
          <div className="mt-6 space-y-5 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">综合判定</div>
                <div
                  className={`mt-1 text-sm font-semibold ${
                    result.verdict === 'auto_transfer'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : result.verdict === 'pending_review'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {result.verdict === 'auto_transfer'
                    ? '放行 · 自动转存并分类归档'
                    : result.verdict === 'pending_review'
                      ? '擦边 · 推待确认队列'
                      : '拦截 · 拒绝转存'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">匹配得分</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {(result.score * 100).toFixed(0)} / 100
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">自动分类命中</div>
                <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {result.category} / {result.sub_category}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">季目录与规格分</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {result.season_dir || '电影目录'} · 规格 {result.quality_rank}
                </div>
              </div>
            </div>

            {/* Direct Archive Output Path */}
            <div className="rounded-lg bg-slate-50 p-4 font-mono text-xs dark:bg-slate-950">
              <div className="text-slate-500 dark:text-slate-400">
                最终 115 媒体库分类归档路径（直供 Emby 读取，无需外部整理器）
              </div>
              <div className="mt-1.5 break-all text-slate-900 dark:text-sky-300">
                {result.archive_path}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="break-all">剥离规格后主干：{result.stripped_note || '—'}</span>
                <span className="break-all">保留规格标签：{result.tag_string || '无'}</span>
              </div>
            </div>

            {/* Gate Checklist */}
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {result.gates.map((gate) => (
                <div
                  key={gate.name}
                  className="flex items-start gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 dark:border-slate-800"
                >
                  {gate.passed ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      {gate.name}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {gate.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 115 Library Scan, Multi-Path Manual Verification & Rectification */}
      <LibraryRectifyPanel onToast={onToast} onRefresh={onRefresh} />

      {/* Archive Ledger & Direct Maintenance Ops */}
      <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-3.5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-4 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              自动分类归档台账与存量整理
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              追溯每次转存后的改名与分类落盘路径，支持一键整理存量文件、合并 115 重复 (1) 目录及清理空目录。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyTool !== null}
              onClick={() => triggerOp('/api/staging/archive', { dry: true }, '存量归档演练')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Wrench className="h-3.5 w-3.5" />
              存量分类演练
            </button>
            <button
              type="button"
              disabled={busyTool !== null}
              onClick={() => triggerOp('/api/staging/archive', { dry: false }, '一键存量分类归档')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              <FolderKanban className="h-3.5 w-3.5" />
              一键归档存量
            </button>
            <button
              type="button"
              disabled={busyTool !== null}
              onClick={() => triggerOp('/api/staging/merge_dupes', {}, '合并重复 (1) 目录')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <GitMerge className="h-3.5 w-3.5" />
              合并重复 (1) 目录
            </button>
            <button
              type="button"
              disabled={busyTool !== null}
              onClick={() => triggerOp('/api/staging/clean_empty', {}, '空目录清理')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清理空目录
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-4 py-3 font-medium">时间</th>
                <th className="px-4 py-3 font-medium">订阅与分类</th>
                <th className="px-4 py-3 font-medium">规范重命名结果</th>
                <th className="px-4 py-3 font-medium">115 归档路径</th>
                <th className="px-4 py-3 font-medium">Emby 刷新</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {ledger.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-500 whitespace-nowrap dark:text-slate-400">
                    {formatDateTime(row.ts)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {row.sub_title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {row.category} / {row.sub_category}
                    </div>
                  </td>
                  <td
                    className="max-w-xs truncate px-4 py-3 font-mono text-slate-900 dark:text-slate-100"
                    title={row.renamed_name}
                  >
                    {row.renamed_name}
                    {row.special_routed ? ' (S0)' : ''}
                  </td>
                  <td
                    className="max-w-xs truncate px-4 py-3 font-mono text-slate-600 dark:text-slate-400"
                    title={row.archive_path}
                  >
                    {row.archive_path}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={
                        row.emby_refreshed
                          ? 'font-medium text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500'
                      }
                    >
                      {row.emby_refreshed ? '已自动刷新' : '等待同步'}
                    </span>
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
