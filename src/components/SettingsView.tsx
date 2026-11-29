import { useEffect, useState } from 'react';
import {
  ChevronRight,
  Database,
  Folder,
  KeyRound,
  Play,
  RefreshCw,
  Save,
  Send,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { apiRequest, formatRelative } from '../lib/api';
import type { CloudDirItem, JobStatusItem, SafeConfig } from '../types/cloudsub';
import { CloudQrLoginPanel } from './CloudQrLoginPanel';

interface SettingsViewProps {
  cfg: SafeConfig;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

type SettingsTab = 'cloud' | 'match' | 'replace' | 'emby' | 'jobs' | 'ai' | 'ext';

export function SettingsView({ cfg, onRefresh, onToast }: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('cloud');
  const [form, setForm] = useState<SafeConfig>(cfg);
  const [saving, setSaving] = useState(false);

  // Write-only secret inputs (never pre-filled from server)
  const [tmdbKey, setTmdbKey] = useState('');
  const [embyKey, setEmbyKey] = useState('');
  const [llmKey, setLlmKey] = useState('');
  const [wecomSecret, setWecomSecret] = useState('');
  const [extTokens, setExtTokens] = useState('');
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);

  // words_replace state
  const [wrText, setWrText] = useState('');
  const [wrBuiltinCount, setWrBuiltinCount] = useState(0);

  // jobs state
  const [jobs, setJobs] = useState<JobStatusItem[]>([]);
  const [runningJob, setRunningJob] = useState<string | null>(null);
  const [testingEmby, setTestingEmby] = useState(false);
  const [syncingStrm, setSyncingStrm] = useState(false);

  // Directory Picker Modal state (no ttd staging/repeat pickers)
  const [dirPicker, setDirPicker] = useState<{
    open: boolean;
    target: 'cdir' | 'library' | 'ali';
    title: string;
    stack: Array<{ cid: string; name: string }>;
    dirs: CloudDirItem[];
  }>({
    open: false,
    target: 'library',
    title: '',
    stack: [{ cid: '0', name: '根目录' }],
    dirs: [],
  });

  useEffect(() => {
    setForm(cfg);
  }, [cfg]);

  useEffect(() => {
    if (tab === 'replace') {
      apiRequest<{ text: string; builtin: Array<[string, string]> }>('/api/words_replace')
        .then((res) => {
          setWrText(res.text || '');
          setWrBuiltinCount((res.builtin || []).length);
        })
        .catch(() => {});
    }
    if (tab === 'jobs') {
      apiRequest<{ items: JobStatusItem[] }>('/api/jobs')
        .then((res) => setJobs(res.items || []))
        .catch(() => {});
    }
  }, [tab]);

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      await apiRequest('/api/settings', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          tmdb_api_key: tmdbKey || undefined,
          emby_api_key: embyKey || undefined,
          llm_api_key: llmKey || undefined,
          wecom_secret: wecomSecret || undefined,
          ext_tokens: extTokens || undefined,
        }),
      });
      setTmdbKey('');
      setEmbyKey('');
      setLlmKey('');
      setWecomSecret('');
      setExtTokens('');
      onToast('系统设置已持久化写入本地数据库并立即生效');
      await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClearDemoData = async () => {
    setClearingDemo(true);
    try {
      const res = await apiRequest<{ msg: string }>('/api/system/clear_demo', {
        method: 'POST',
        body: '{}',
      });
      setConfirmClearDemo(false);
      onToast(res.msg);
      await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setClearingDemo(false);
    }
  };

  const openDirPicker = async (target: 'cdir' | 'library' | 'ali') => {
    const isAli = target === 'ali';
    const rootCid = isAli ? 'root' : '0';
    const titleMap = {
      library: '选择 115 最终媒体库根目录（自动分类归档目标）',
      cdir: '选择 115 接收暂存目录（仅用于转存改名瞬间缓冲）',
      ali: '选择阿里云盘秒传暂存目录',
    };
    const res = await apiRequest<{ dirs: CloudDirItem[] }>(
      isAli ? `/api/ali/dirs?parent=${rootCid}` : `/api/115/dirs?cid=${rootCid}`
    );
    setDirPicker({
      open: true,
      target,
      title: titleMap[target],
      stack: [{ cid: rootCid, name: '根目录' }],
      dirs: res.dirs || [],
    });
  };

  const navigateDir = async (cid: string, name: string) => {
    const isAli = dirPicker.target === 'ali';
    const res = await apiRequest<{ dirs: CloudDirItem[] }>(
      isAli ? `/api/ali/dirs?parent=${encodeURIComponent(cid)}` : `/api/115/dirs?cid=${encodeURIComponent(cid)}`
    );
    const idx = dirPicker.stack.findIndex((s) => s.cid === cid);
    const nextStack =
      idx >= 0 ? dirPicker.stack.slice(0, idx + 1) : [...dirPicker.stack, { cid, name }];
    setDirPicker((prev) => ({
      ...prev,
      stack: nextStack,
      dirs: res.dirs || [],
    }));
  };

  const confirmDirPick = async () => {
    const current = dirPicker.stack[dirPicker.stack.length - 1];
    const fullPath = dirPicker.stack.map((s) => s.name).join('/');
    const patch: Partial<SafeConfig> = {};
    if (dirPicker.target === 'library') {
      patch.library_root_cid = current.cid;
      patch.library_root_path = fullPath;
    } else if (dirPicker.target === 'cdir') {
      patch.cdir_cid = current.cid;
      patch.cdir_path = fullPath;
    } else {
      patch.ali_parent_id = current.cid;
      patch.ali_path = fullPath;
    }
    setForm((prev) => ({ ...prev, ...patch }));
    setDirPicker((prev) => ({ ...prev, open: false }));
    await apiRequest('/api/settings', { method: 'POST', body: JSON.stringify(patch) });
    onToast(`已更新目录：${fullPath}`);
    await onRefresh();
  };

  const handleSaveWordsReplace = async () => {
    try {
      const res = await apiRequest<{ saved: number; invalid: string[] }>('/api/words_replace', {
        method: 'POST',
        body: JSON.stringify({ text: wrText }),
      });
      onToast(
        res.invalid.length > 0
          ? `已保存 ${res.saved} 条规则，忽略 ${res.invalid.length} 条格式无效行`
          : `已保存 ${res.saved} 条标题纠偏规则`
      );
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const handleTestEmbyRead = async () => {
    setTestingEmby(true);
    try {
      const res = await apiRequest<{ msg: string }>('/api/emby/refresh', {
        method: 'POST',
        body: '{}',
      });
      onToast(res.msg);
      await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setTestingEmby(false);
    }
  };

  const handleSyncStrm = async () => {
    setSyncingStrm(true);
    try {
      const res = await apiRequest<{ msg: string }>('/api/strm/sync', {
        method: 'POST',
        body: '{}',
      });
      onToast(res.msg);
      await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setSyncingStrm(false);
    }
  };

  const handleRunJob = async (key: string) => {
    setRunningJob(key);
    try {
      const res = await apiRequest<{ job: JobStatusItem }>('/api/jobs/run', {
        method: 'POST',
        body: JSON.stringify({ name: key }),
      });
      setJobs((prev) => prev.map((j) => (j.key === key ? res.job : j)));
      onToast(`任务「${res.job.name}」执行完成`);
      await onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setRunningJob(null);
    }
  };

  const handleTestLlm = async () => {
    try {
      const res = await apiRequest<{ reply: string }>('/api/llm/test');
      onToast(res.reply);
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const handleTestWecom = async () => {
    try {
      const res = await apiRequest<{ msg: string }>('/api/wecom/notify', {
        method: 'POST',
        body: JSON.stringify({ title: 'CloudSub 连通测试', text: '配置链路正常' }),
      });
      onToast(res.msg);
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'cloud', label: '网盘与分类路径' },
    { id: 'match', label: '匹配与清洗' },
    { id: 'replace', label: '标题纠偏表' },
    { id: 'emby', label: 'Emby 与 STRM 加速' },
    { id: 'jobs', label: '定时巡检' },
    { id: 'ai', label: 'AI 与企微' },
    { id: 'ext', label: '对外 API' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab !== 'replace' && tab !== 'jobs' && (
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveSettings}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-sky-600 dark:hover:bg-sky-500"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? '保存中…' : '保存全部设置'}
          </button>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        {tab === 'cloud' && (
          <div className="space-y-6">
            <CloudQrLoginPanel cfg={cfg} onRefresh={onRefresh} onToast={onToast} />

            <div className="border-t border-slate-200 pt-6 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                115 媒体库直连归档路径
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                转存改名后直接落盘至「115 最终媒体库根目录 / 一级大类 / 二级分区 / 剧目目录 / Season XX」。
              </p>
              <div className="mt-4 space-y-3">
                {[
                  { label: '115 最终媒体库根目录', value: form.library_root_path, target: 'library' as const },
                  { label: '115 接收暂存目录', value: form.cdir_path, target: 'cdir' as const },
                  { label: '阿里云盘秒传暂存目录', value: form.ali_path, target: 'ali' as const },
                ].map((row) => (
                  <div key={row.label} className="grid items-center gap-2 sm:grid-cols-12">
                    <div className="text-xs font-medium text-slate-700 sm:col-span-3 dark:text-slate-300">
                      {row.label}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:col-span-9">
                      <input
                        readOnly
                        value={row.value}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
                      />
                      <button
                        type="button"
                        onClick={() => openDirPicker(row.target)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <Folder className="h-3.5 w-3.5" />
                        浏览目录
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-200 pt-6 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                四大自动分类目录映射（电影 / 剧集 / 动漫 / 纪录片）
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                自动依据 TMDB 流派与产地建二级分区（如华语电影、国产剧、国产动画、日本动漫、海外纪录片）。
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-4">
                {[
                  { key: 'movie' as const, label: '电影目录名' },
                  { key: 'tv' as const, label: '剧集目录名' },
                  { key: 'anime' as const, label: '动漫目录名' },
                  { key: 'documentary' as const, label: '纪录片目录名' },
                ].map((cat) => (
                  <label key={cat.key} className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      {cat.label}
                    </span>
                    <input
                      value={form.category_dirs[cat.key]}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          category_dirs: { ...form.category_dirs, [cat.key]: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="grid gap-4 border-t border-slate-200 pt-6 sm:grid-cols-4 dark:border-slate-800">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">自动转存与归档</span>
                <select
                  value={form.auto_transfer ? 'true' : 'false'}
                  onChange={(e) => setForm({ ...form, auto_transfer: e.target.value === 'true' })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="true">开启（命中即转存分类）</option>
                  <option value="false">关闭（仅记录候选）</option>
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">阿里暂存保留（小时）</span>
                <input
                  type="number"
                  value={form.ali_temp_keep_hours}
                  onChange={(e) => setForm({ ...form, ali_temp_keep_hours: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">115 暂存保留（天）</span>
                <input
                  type="number"
                  value={form.clean_115_days}
                  onChange={(e) => setForm({ ...form, clean_115_days: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">阿里保留（天）</span>
                <input
                  type="number"
                  value={form.clean_ali_days}
                  onChange={(e) => setForm({ ...form, clean_ali_days: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>

            {/* Real Upstream Services (TMDB / PanSou) & Local SQLite Persistence */}
            <div className="border-t border-slate-200 pt-6 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                上游数据源（TMDB / PanSou）与本地持久化
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                配置后立即启用实时 TMDB 片库检索、PanSou 实时搜源验活与后台定时追更；所有配置和订阅自动持久化至 SQLite。
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    TMDB API Key（{cfg.has_tmdb_key ? '服务端已配置，留空不变' : '未配置'}）
                  </span>
                  <input
                    type="password"
                    value={tmdbKey}
                    onChange={(e) => setTmdbKey(e.target.value)}
                    placeholder="支持 v3 Key 或 v4 Bearer Token"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">TMDB 接口基址（支持反代）</span>
                  <input
                    value={form.tmdb_base || ''}
                    onChange={(e) => setForm({ ...form, tmdb_base: e.target.value })}
                    placeholder="https://api.themoviedb.org/3"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">PanSou 搜源服务地址</span>
                  <input
                    value={form.pansou_url || ''}
                    onChange={(e) => setForm({ ...form, pansou_url: e.target.value })}
                    placeholder="http://192.168.1.10:8888"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>

              <div className="mt-4 flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950">
                <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                  <Database className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>
                    SQLite 持久化路径：
                    <code className="ml-1 font-mono text-slate-800 dark:text-slate-200">
                      {cfg.db_path || 'data/cloudsub.db'}
                    </code>
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!confirmClearDemo ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClearDemo(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      清空示例数据（切纯净空库）
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={clearingDemo}
                        onClick={handleClearDemoData}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50 whitespace-nowrap"
                      >
                        {clearingDemo ? '清空中…' : '确认清空（保留配置与凭据）'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearDemo(false)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        取消
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'match' && (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">订阅轮询间隔（分钟）</span>
                <input
                  type="number"
                  value={form.poll_interval_min}
                  onChange={(e) => setForm({ ...form, poll_interval_min: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">最低自动匹配阈值 (0.50-0.95)</span>
                <input
                  type="number"
                  step="0.02"
                  value={form.min_score}
                  onChange={(e) => setForm({ ...form, min_score: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">已完成订阅策略</span>
                <select
                  value={form.done_action}
                  onChange={(e) => setForm({ ...form, done_action: e.target.value as SafeConfig['done_action'] })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="keep">保留并长周期洗版</option>
                  <option value="stop">停止轮询</option>
                  <option value="remove">自动移除订阅</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">全局排除词（逗号分隔）</span>
              <input
                value={form.exclude_words}
                onChange={(e) => setForm({ ...form, exclude_words: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">噪声词库（预告 / 枪版 / 解说拦截）</span>
              <input
                value={form.noise_words}
                onChange={(e) => setForm({ ...form, noise_words: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>
        )}

        {tab === 'replace' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  标题纠偏表（data/words_replace.txt）
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  已加载内置规则 <span className="font-mono tabular-nums">{wrBuiltinCount}</span> 条。自定义规则格式为{' '}
                  <code className="font-mono">正则 =&gt; 替换结果</code>，保存后立即生效。
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveWordsReplace}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
              >
                <Save className="h-3.5 w-3.5" />
                保存纠偏表
              </button>
            </div>
            <textarea
              rows={10}
              value={wrText}
              onChange={(e) => setWrText(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs leading-relaxed text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        )}

        {tab === 'emby' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Emby 媒体库直读与自动刷新联动
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  直接读取 Emby 现有库存作为查重和补集事实源，归档完成后自动触发 Emby 增量扫描并写入入库记录。
                </p>
              </div>
              <button
                type="button"
                disabled={testingEmby}
                onClick={handleTestEmbyRead}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${testingEmby ? 'animate-spin' : ''}`} />
                测试读取并刷新 Emby 库
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Emby 库查重拦截</span>
                <select
                  value={form.lib_check ? 'true' : 'false'}
                  onChange={(e) => setForm({ ...form, lib_check: e.target.value === 'true' })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="true">开启（按分集查漏补缺）</option>
                  <option value="false">关闭</option>
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">以 Emby 实况为准</span>
                <select
                  value={form.emby_truth ? 'true' : 'false'}
                  onChange={(e) => setForm({ ...form, emby_truth: e.target.value === 'true' })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="true">开启（库中缺失则自动回补）</option>
                  <option value="false">关闭（仅信转存历史）</option>
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">归档后自动通知 Emby 刷新</span>
                <select
                  value={form.emby_auto_refresh ? 'true' : 'false'}
                  onChange={(e) => setForm({ ...form, emby_auto_refresh: e.target.value === 'true' })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="true">开启（归档完毕立刻扫库并记入库）</option>
                  <option value="false">关闭（等待 Emby 定时扫描）</option>
                </select>
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Emby 地址</span>
                <input
                  value={form.emby_url}
                  onChange={(e) => setForm({ ...form, emby_url: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Emby API Key（{cfg.has_emby_key ? '服务端已配置，留空保持不变' : '未配置'}）
                </span>
                <input
                  type="password"
                  value={embyKey}
                  onChange={(e) => setEmbyKey(e.target.value)}
                  placeholder="输入新的 Emby API Key 以更新"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>

            {/* Built-in STRM generation + 115 302 Direct-Link Playback Accelerator */}
            <div className="space-y-4 border-t border-slate-200 pt-6 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Zap className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                    STRM 自动生成与 115 302 直链加速
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    每次 115 归档自动在本地写入同名 <code className="font-mono">.strm</code> 文件；Emby / Infuse 播放时直连 CloudSub 签名接口，实时缓存并 302 跳转至 115 CDN 满速播放，无需再额外部署中转加速。
                  </p>
                </div>
                <button
                  type="button"
                  disabled={syncingStrm}
                  onClick={handleSyncStrm}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-sky-600 dark:hover:bg-sky-500"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingStrm ? 'animate-spin' : ''}`} />
                  {syncingStrm ? '正在扫描 115 生成…' : '全量同步 115 生成 STRM'}
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">自动生成 .strm 文件</span>
                  <select
                    value={form.strm_enable ? 'true' : 'false'}
                    onChange={(e) => setForm({ ...form, strm_enable: e.target.value === 'true' })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="true">开启（115 归档即写入 .strm）</option>
                    <option value="false">关闭</option>
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">播放加速模式</span>
                  <select
                    value={form.strm_redirect_mode || '302'}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        strm_redirect_mode: e.target.value === 'proxy' ? 'proxy' : '302',
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="302">302 直链重定向（满速不占本机带宽·推荐）</option>
                    <option value="proxy">服务端流代理（客户端无法直连 115 时启用）</option>
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">直链缓存时长（分钟）</span>
                  <input
                    type="number"
                    min={5}
                    max={180}
                    value={form.strm_cache_min ?? 50}
                    onChange={(e) => setForm({ ...form, strm_cache_min: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    STRM 本地输出目录（挂载给 Emby 扫库）
                  </span>
                  <input
                    value={form.strm_dir || ''}
                    onChange={(e) => setForm({ ...form, strm_dir: e.target.value })}
                    placeholder="./data/strm 或 /data/strm"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    302 加速服务地址（填 Emby / 播放器可访问的 CloudSub 地址）
                  </span>
                  <input
                    value={form.strm_base_url || ''}
                    onChange={(e) => setForm({ ...form, strm_base_url: e.target.value })}
                    placeholder="http://192.168.1.10:3000"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <span>
                  当前已生成 STRM 文件：
                  <strong className="ml-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {cfg.strm_count ?? 0}
                  </strong>{' '}
                  个
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  播放入口：{(form.strm_base_url || 'http://127.0.0.1:3000').replace(/\/+$/, '')}/api/strm/play?pc=…&amp;sign=…
                </span>
              </div>
            </div>
          </div>
        )}

        {tab === 'jobs' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  内置巡检与定时任务
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  覆盖总巡检、Emby 媒体库定时读取、跳过错漏、空目录清理、统筹对账、每日日报与 AI 归纳。
                </p>
              </div>
              <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
                调度器状态：{cfg.jobs_enable ? '运行中' : '已暂停'}
              </span>
            </div>

            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {jobs.map((job) => (
                <div
                  key={job.key}
                  className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {job.name}
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {job.interval_label}
                      </span>
                      <span className="text-xs text-slate-400">· 上次执行 {formatRelative(job.last_run_at)}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{job.last_summary}</p>
                  </div>
                  <button
                    type="button"
                    disabled={runningJob === job.key}
                    onClick={() => handleRunJob(job.key)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {runningJob === job.key ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    立即执行
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <div className="space-y-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  OpenAI 兼容 LLM（擦边匹配核验 / 巡检归纳）
                </h3>
                <button
                  type="button"
                  onClick={handleTestLlm}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  测试连通
                </button>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">接口基址</span>
                  <input
                    value={form.llm_base}
                    onChange={(e) => setForm({ ...form, llm_base: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">模型名</span>
                  <input
                    value={form.llm_model}
                    onChange={(e) => setForm({ ...form, llm_model: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    LLM API Key（{cfg.has_llm_key ? '已配置' : '留空表示免鉴权'}）
                  </span>
                  <input
                    type="password"
                    value={llmKey}
                    onChange={(e) => setLlmKey(e.target.value)}
                    placeholder="只写不回显"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>
            </div>

            <div className="space-y-4 border-t border-slate-200 pt-6 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  企业微信自建应用通知
                </h3>
                <button
                  type="button"
                  onClick={handleTestWecom}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Send className="h-3.5 w-3.5" />
                  发送测试推送
                </button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">企业 ID (corpid)</span>
                  <input
                    value={form.wecom_corpid}
                    onChange={(e) => setForm({ ...form, wecom_corpid: e.target.value })}
                    placeholder="ww..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">AgentId</span>
                  <input
                    value={form.wecom_agentid}
                    onChange={(e) => setForm({ ...form, wecom_agentid: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">接收人 touser</span>
                  <input
                    value={form.wecom_touser}
                    onChange={(e) => setForm({ ...form, wecom_touser: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    应用 Secret（{cfg.has_wecom_secret ? '已配置' : '未配置'}）
                  </span>
                  <input
                    type="password"
                    value={wecomSecret}
                    onChange={(e) => setWecomSecret(e.target.value)}
                    placeholder="只写不回显"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  企微接口代理地址（国内直连保持默认 https://qyapi.weixin.qq.com，固定出口 IP 可填自建反代）
                </span>
                <input
                  value={form.wecom_proxy || ''}
                  onChange={(e) => setForm({ ...form, wecom_proxy: e.target.value })}
                  placeholder="https://qyapi.weixin.qq.com"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>
          </div>
        )}

        {tab === 'ext' && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  对外集成 API（v1）与权限隔离
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  当前服务端已加载 <span className="font-mono font-semibold tabular-nums">{cfg.ext_token_count}</span> 个对外 Token。
                  使用 <code className="font-mono">ro_</code> 前缀的 Token 仅允许只读查询，写接口{' '}
                  <code className="font-mono">POST /api/ext/transfer</code> 会直接触发转存、规范改名、分类归档与 Emby 刷新。
                </p>
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                重置对外 API Token 列表（逗号分隔，留空保持当前配置不变）
              </span>
              <input
                type="password"
                value={extTokens}
                onChange={(e) => setExtTokens(e.target.value)}
                placeholder="例如：ro_readonly_key,cs_readwrite_key"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </label>

            <div className="rounded-lg bg-slate-50 p-4 font-mono text-xs text-slate-700 dark:bg-slate-950 dark:text-slate-300">
              <div className="text-slate-500"># 示例：触发一次外部转存并自动分类归档</div>
              <div className="mt-1.5 break-all">
                curl -X POST -H &quot;X-CloudSub-Token: &lt;YOUR_RW_TOKEN&gt;&quot; -H &quot;Content-Type: application/json&quot; -d
                &#39;&#123;&quot;url&quot;:&quot;https://115cdn.com/s/xxxx&quot;,&quot;sub_id&quot;:1&#125;&#39; /api/ext/transfer
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Directory Tree Picker Modal */}
      {dirPicker.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setDirPicker((p) => ({ ...p, open: false }))}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {dirPicker.title}
              </h3>
              <button
                type="button"
                onClick={() => setDirPicker((p) => ({ ...p, open: false }))}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="flex flex-wrap items-center gap-1">
                {dirPicker.stack.map((node, i) => (
                  <span key={node.cid} className="inline-flex items-center gap-1">
                    {i > 0 && <ChevronRight className="h-3 w-3 text-slate-400" />}
                    <button
                      type="button"
                      onClick={() => navigateDir(node.cid, node.name)}
                      className="font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                      {node.name}
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="max-h-72 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
              {dirPicker.dirs.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-slate-500">
                  当前目录下无子文件夹，可直接点击下方「选定此目录」
                </div>
              ) : (
                dirPicker.dirs.map((d) => (
                  <button
                    key={d.cid}
                    type="button"
                    onClick={() => navigateDir(d.cid, d.name)}
                    className="flex w-full items-center justify-between px-5 py-3 text-left text-sm transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <span className="flex items-center gap-2.5 text-slate-800 dark:text-slate-200">
                      <Folder className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                      {d.name}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-slate-400">
                      {d.count} 项
                    </span>
                  </button>
                ))
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <span className="font-mono text-[11px] text-slate-500">
                CID: {dirPicker.stack[dirPicker.stack.length - 1]?.cid}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDirPicker((p) => ({ ...p, open: false }))}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={confirmDirPick}
                  className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
                >
                  选定此目录
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
