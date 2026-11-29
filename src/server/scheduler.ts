import { clean115EmptyDirsReal } from './drivers.ts';
import { store } from './store.ts';

let runningTick = false;
let lastPollAllAt = 0;
let lastEmbySyncAt = 0;
let lastCleanEmptyAt = 0;

export async function runScheduledTick(): Promise<void> {
  if (!store.cfg.jobs_enable || runningTick) return;
  runningTick = true;
  const now = Math.floor(Date.now() / 1000);

  try {
    // 1. Periodic Emby Library Sync
    const embyInterval = Math.max(5, store.cfg.job_emby_sync_min || 30) * 60;
    if (
      store.cfg.emby_url &&
      store.secrets.emby_api_key &&
      now - lastEmbySyncAt >= embyInterval
    ) {
      lastEmbySyncAt = now;
      const syncRes = await store.syncEmbyLibraryReal();
      const job = store.jobs.find((j) => j.key === 'emby_sync');
      if (job) {
        job.last_run_at = now;
        job.last_status = syncRes.live ? 'ok' : 'warn';
        job.last_summary = syncRes.msg;
      }
      store.persist();
    }

    // 2. Periodic Active Subscription Polling via PanSou -> Match -> 115 Archive
    const pollInterval = Math.max(5, store.cfg.poll_interval_min || 30) * 60;
    if (store.cfg.pansou_url && now - lastPollAllAt >= pollInterval) {
      lastPollAllAt = now;
      const activeSubs = store.subs.filter((s) => s.status === 'active');
      for (const sub of activeSubs) {
        await store.pollSubscriptionReal(sub.id);
      }
      const job = store.jobs.find((j) => j.key === 'watchdog');
      if (job) {
        job.last_run_at = now;
        job.last_status = 'ok';
        job.last_summary = `后台自动轮询完成：已检查 ${activeSubs.length} 个追更中订阅`;
      }
      store.persist();
    }

    // 3. Periodic 115 Empty Directory Cleanup
    const cleanInterval = Math.max(15, store.cfg.job_clean_empty_min || 60) * 60;
    if (store.secrets.cookie115 && now - lastCleanEmptyAt >= cleanInterval) {
      lastCleanEmptyAt = now;
      const cleaned = await clean115EmptyDirsReal(store.secrets.cookie115, store.cfg.cdir_cid || '0');
      const job = store.jobs.find((j) => j.key === 'clean_empty');
      if (job) {
        job.last_run_at = now;
        job.last_status = cleaned.ok ? 'ok' : 'warn';
        job.last_summary = cleaned.msg;
      }
      store.addLog(cleaned.ok ? 'INFO' : 'WARN', '定时清理空目录', cleaned.msg);
      store.persist();
    }
  } catch (err) {
    store.addLog('WARN', '后台调度器', `定时任务执行异常：${(err as Error).message}`);
    store.persist();
  } finally {
    runningTick = false;
  }
}

export function startBackgroundScheduler(): () => void {
  const timer = setInterval(() => {
    void runScheduledTick();
  }, 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
