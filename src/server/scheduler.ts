import { clean115EmptyDirsReal, hasActive115Receive } from './drivers.ts';
import { store } from './store.ts';

let runningTick = false;
let lastPollAllAt = 0;
let lastEmbySyncAt = 0;
let lastCleanEmptyAt = 0;
let lastStagingAutoAt = 0;
let lastSkipWatchAt = 0;
let lastCheckinAttemptAt = 0;
let lastAiReviewAt = 0;
let lastDailyAttemptAt = 0;
let lastStrmSyncAt = 0;
let lastInstantCleanupAt = 0;

function getShanghaiNow(): { ymd: string; hm: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value || '';
    const m = parts.find((p) => p.type === 'month')?.value || '';
    const d = parts.find((p) => p.type === 'day')?.value || '';
    const hh = parts.find((p) => p.type === 'hour')?.value || '00';
    const mm = parts.find((p) => p.type === 'minute')?.value || '00';
    if (y && m && d) {
      return { ymd: `${y}-${m}-${d}`, hm: `${hh === '24' ? '00' : hh}:${mm}` };
    }
  } catch {
    // fallback
  }
  const iso = new Date().toISOString();
  return { ymd: iso.slice(0, 10), hm: iso.slice(11, 16) };
}

/**
 * Runs one scheduled task in isolation.
 *
 * The scheduler used to have a single try/catch around all eight tasks: one throwing
 * step (e.g. a transient 115 API error inside the Emby sync) silently skipped every
 * later task for that tick, while the `lastXxxAt` guard had already been advanced, so
 * the skipped work did not resume for a whole interval. Isolating each step keeps a
 * single failure local.
 */
async function runStep(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
  } catch (err) {
    store.addLog(
      'WARN',
      '后台调度器',
      `【${name}】执行异常，已跳过并继续后续任务：${(err as Error).message}`
    );
  }
}

export async function runScheduledTick(): Promise<void> {
  if (!store.cfg.jobs_enable || runningTick) return;
  runningTick = true;

  try {
    const now = Math.floor(Date.now() / 1000);

    const markJob = (key: string, status: 'ok' | 'warn', summary: string): void => {
      const job = store.jobs.find((j) => j.key === key);
      if (!job) return;
      job.last_run_at = now;
      job.last_status = status;
      job.last_summary = summary;
    };

    // 1. Periodic Emby Library Sync
    await runStep('Emby 媒体库同步', async () => {
      const embyInterval = Math.max(5, store.cfg.job_emby_sync_min || 30) * 60;
      if (!(store.cfg.emby_url && store.secrets.emby_api_key && now - lastEmbySyncAt >= embyInterval)) {
        return;
      }
      lastEmbySyncAt = now;
      const syncRes = await store.syncEmbyLibraryReal();
      markJob('emby_sync', syncRes.live ? 'ok' : 'warn', syncRes.msg);
      store.persist();
    });

    // 2. Periodic Active Subscription Polling + Done-Action Long-Cycle Upgrade Polling
    await runStep('订阅总巡检', async () => {
      const pollInterval = Math.max(5, store.cfg.poll_interval_min || 30) * 60;
      if (!(store.cfg.pansou_url && now - lastPollAllAt >= pollInterval)) return;
      lastPollAllAt = now;

      const activeSubs = store.subs.filter((s) => s.status === 'active');
      for (const sub of activeSubs) {
        await store.pollSubscriptionReal(sub.id);
      }

      let donePolled = 0;
      if (store.cfg.done_action === 'keep') {
        const doneIntervalSec = Math.max(24, store.cfg.done_poll_hours || 480) * 3600;
        const dueDoneSubs = store.subs.filter(
          (s) => s.status === 'done' && now - (s.last_poll_at || 0) >= doneIntervalSec
        );
        for (const sub of dueDoneSubs.slice(0, 3)) {
          await store.pollSubscriptionReal(sub.id);
          donePolled += 1;
        }
      }

      markJob(
        'watchdog',
        'ok',
        `后台自动轮询完成：已检查 ${activeSubs.length} 个追更中订阅${
          donePolled > 0 ? `、${donePolled} 个完结洗版订阅` : ''
        }`
      );
      store.persist();
    });

    // 2b. Periodic SkipWatch (疑似误判复核)
    await runStep('缺集/卡单巡检', async () => {
      const skipWatchInterval = Math.max(15, store.cfg.job_skipwatch_min || 60) * 60;
      if (now - lastSkipWatchAt < skipWatchInterval) return;
      lastSkipWatchAt = now;
      store.runSkipWatchReal();
    });

    // 2c. Periodic 115 Staging Auto-Organizer (picks up manually dropped files & async large packs)
    await runStep('115 暂存自动整理', async () => {
      const stagingCid = String(store.cfg.cdir_cid || '').trim();
      const libRootCid = String(store.cfg.library_root_cid || '').trim();
      const eligible =
        store.secrets.cookie115.trim() &&
        stagingCid &&
        stagingCid !== '0' &&
        stagingCid !== libRootCid &&
        !hasActive115Receive() &&
        now - lastStagingAutoAt >= 600;
      if (!eligible) return;
      lastStagingAutoAt = now;
      const stgRes = await store.archiveStaging115(false, { auto: true });
      markJob('staging_auto', stgRes.ok ? 'ok' : 'warn', stgRes.msg);
      store.persist();
    });

    // 3. Periodic 115 Empty Dir, 115 Expired Staging & Aliyun Expired Temp Cleanup
    await runStep('空目录与暂存清理', async () => {
      const cleanInterval = Math.max(15, store.cfg.job_clean_empty_min || 60) * 60;
      if (
        !(
          (store.secrets.cookie115.trim() || store.secrets.ali_refresh_token.trim()) &&
          now - lastCleanEmptyAt >= cleanInterval
        )
      ) {
        return;
      }
      lastCleanEmptyAt = now;
      const parts: string[] = [];
      let anyWarn = false;

      if (store.secrets.cookie115.trim()) {
        const cleaned = await clean115EmptyDirsReal(store.secrets.cookie115, store.cfg.cdir_cid || '0');
        parts.push(cleaned.msg);
        if (!cleaned.ok) anyWarn = true;

        const expiredClean = await store.clean115ExpiredStagingNow();
        parts.push(expiredClean.msg);
        if (!expiredClean.ok) anyWarn = true;
      }
      if (store.secrets.ali_refresh_token.trim() && !store.cfg.ali_auth_circuit_open) {
        const aliClean = await store.cleanAliTempNow();
        parts.push(aliClean.msg);
        if (!aliClean.ok) anyWarn = true;
      }

      const summary = parts.join('；') || '空目录与暂存清理完成';
      markJob('clean_empty', anyWarn ? 'warn' : 'ok', summary);
      store.addLog(anyWarn ? 'WARN' : 'INFO', '定时清理空目录', summary);
      store.persist();
    });

    const { ymd, hm } = getShanghaiNow();

    // 4. Daily Automatic 115 Check-in (at or after configured HH:MM in Asia/Shanghai)
    await runStep('115 每日签到', async () => {
      if (!(store.cfg.checkin_115_enable && store.secrets.cookie115.trim())) return;
      const targetHm = /^([01]\d|2[0-3]):[0-5]\d$/.test(store.cfg.checkin_115_at || '')
        ? store.cfg.checkin_115_at
        : '08:30';
      if (
        !(
          store.cfg.checkin_115_last_date !== ymd &&
          hm >= targetHm &&
          now - lastCheckinAttemptAt >= 3600
        )
      ) {
        return;
      }
      lastCheckinAttemptAt = now;
      await store.checkin115Now();
    });

    // 5. Periodic AI Pending Review (waiting items exist + LLM configured)
    await runStep('AI 辅助审核', async () => {
      const aiInterval = Math.max(30, store.cfg.job_ai_review_min || 180) * 60;
      if (
        !(
          store.cfg.llm_base.trim() &&
          store.pending.some((p) => p.state === 'wait') &&
          now - lastAiReviewAt >= aiInterval
        )
      ) {
        return;
      }
      lastAiReviewAt = now;
      await store.runAiPendingReview();
    });

    // 6. Daily Summary Report (once per day at configured HH:MM in Asia/Shanghai)
    await runStep('每日战报推送', async () => {
      const dailyTargetHm = /^([01]\d|2[0-3]):[0-5]\d$/.test(store.cfg.job_daily_at || '')
        ? store.cfg.job_daily_at
        : '09:00';
      if (
        !(
          store.cfg.daily_report_last_date !== ymd &&
          hm >= dailyTargetHm &&
          now - lastDailyAttemptAt >= 3600
        )
      ) {
        return;
      }
      lastDailyAttemptAt = now;
      await store.runDailyReport();
    });

    // 7. Periodic STRM Library Full Sync (independent configurable interval in hours)
    await runStep('STRM 定时同步', async () => {
      const strmInterval = Math.max(1, store.cfg.job_strm_sync_hours || 6) * 3600;
      if (!(store.cfg.strm_enable && store.secrets.cookie115.trim() && now - lastStrmSyncAt >= strmInterval)) {
        return;
      }
      lastStrmSyncAt = now;
      const strmRes = await store.syncStrmLibraryReal();
      markJob('strm_sync', strmRes.ok && !strmRes.circuitBroken ? 'ok' : 'warn', strmRes.msg);
      const job = store.jobs.find((j) => j.key === 'strm_sync');
      if (job) job.interval_label = `每 ${Math.max(1, store.cfg.job_strm_sync_hours || 6)} 小时`;
      store.persist();
    });

    // 8. Periodic Instant Temp STRM Expiration Cleanup (every 15 minutes)
    await runStep('即时转存临时清理', async () => {
      if (!(store.cfg.instant_enable && now - lastInstantCleanupAt >= 900)) return;
      lastInstantCleanupAt = now;
      const cleanRes = await store.cleanupExpiredInstantTempReal();
      const job = store.jobs.find((j) => j.key === 'instant_cleanup');
      if (job) {
        job.enabled = Boolean(store.cfg.instant_enable);
        job.last_run_at = now;
        job.last_status = cleanRes.ok ? 'ok' : 'warn';
        job.last_summary = cleanRes.msg;
      }
      if (cleanRes.cleanedTasks > 0) {
        store.persist();
      }
    });
  } catch (err) {
    // Only reachable for failures outside an individual step (e.g. store.persist()).
    store.addLog('WARN', '后台调度器', `定时任务调度异常：${(err as Error).message}`);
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
