import crypto from 'node:crypto';
import type {
  CloudDirItem,
  DiscoveredSeriesCandidate,
  LibraryItem,
  MediaCategory,
  MediaRegion,
  MediaType,
  PanSouItem,
  RankingItem,
  Subscription,
  TmdbSeasonInfo,
} from '../types/cloudsub.ts';
import {
  analyzeShareVideoOwnership,
  classifyMediaCategory,
  cleanTitleForDiscovery,
  computeQualityRank,
  evaluateMatchAndNaming,
  extractReleaseTags,
  inferSmartRegion,
  normalizeText,
} from './matcher.ts';
import { recordStrmManifestEntry, writeStrmFile } from './strm.ts';

const UA_115 =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 115Browser/27.0.6.7';

const UA_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const VIDEO_EXT_RE = /\.(mkv|mp4|avi|ts|m2ts|mov|wmv|flv|webm|iso|rmvb)$/i;
const SUBTITLE_EXT_RE = /\.(ass|srt|ssa|sub|sup|vtt)$/i;

const TMDB_GENRE_MAP: Record<number, string> = {
  12: '冒险',
  14: '奇幻',
  16: '动画',
  18: '剧情',
  27: '恐怖',
  28: '动作',
  35: '喜剧',
  36: '历史',
  37: '西部',
  53: '惊悚',
  80: '犯罪',
  99: '纪录',
  878: '科幻',
  9648: '悬疑',
  10402: '音乐',
  10749: '爱情',
  10751: '家庭',
  10752: '战争',
  10759: '动作冒险',
  10762: '儿童',
  10763: '新闻',
  10764: '真人秀',
  10765: '科幻奇幻',
  10766: '肥皂剧',
  10767: '脱口秀',
  10768: '战争政治',
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function validateServiceUrl(
  rawUrl: string,
  options: { allowLan?: boolean } = {}
): { ok: boolean; reason?: string } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: '仅允许 http/https 协议' };
    }
    const host = parsed.hostname.toLowerCase();
    // Always block cloud instance metadata endpoints
    if (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host === 'metadata.goog' ||
      /^169\.254\./.test(host) ||
      /^0\./.test(host)
    ) {
      return { ok: false, reason: '拒绝访问云元数据或保留网段地址' };
    }
    if (!options.allowLan) {
      if (
        host === 'localhost' ||
        host === '::1' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^127\./.test(host) ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        return { ok: false, reason: '公网地址不能指向内网或回环地址' };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'URL 格式无效' };
  }
}

function inferRegionFromTmdb(countries?: string[], lang?: string, title?: string): MediaRegion {
  const c = (countries || []).map((x) => x.toUpperCase());
  const l = (lang || '').toLowerCase();

  // 1. Original language is the strongest indicator of a work's cultural/production origin
  //    (prevents English-language Hollywood films with minor CN co-production from becoming 华语电影)
  if (l === 'zh' || l.startsWith('zh-') || l === 'cn' || l === 'cmn' || l === 'yue') {
    return '华语';
  }
  if (l === 'ja' || l === 'ko') {
    return '日韩';
  }
  const westernLangs = new Set([
    'en', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'sv', 'no', 'da', 'fi', 'pl', 'ru', 'cs', 'uk', 'el', 'hu', 'ro', 'is',
  ]);
  if (westernLangs.has(l)) {
    return '欧美';
  }

  // 2. Fall back to primary production/origin country first, then any listed country
  const cnSet = new Set(['CN', 'HK', 'TW', 'SG', 'MO']);
  const jpKrSet = new Set(['JP', 'KR']);
  const westernSet = new Set([
    'US', 'GB', 'CA', 'FR', 'DE', 'AU', 'NZ', 'IE', 'ES', 'IT', 'NL', 'SE', 'NO', 'DK', 'FI', 'BE', 'CH', 'AT', 'PL', 'RU', 'MX', 'BR',
  ]);

  if (c.length > 0) {
    if (cnSet.has(c[0])) return '华语';
    if (jpKrSet.has(c[0])) return '日韩';
    if (westernSet.has(c[0])) return '欧美';
    if (c.some((x) => westernSet.has(x))) return '欧美';
    if (c.some((x) => jpKrSet.has(x))) return '日韩';
    if (c.some((x) => cnSet.has(x))) return '华语';
  }

  return inferSmartRegion({ region: '其他', title });
}

// ============================================================================
// 1. TMDB Real API Driver
// ============================================================================
function buildTmdbRequest(base: string, apiKey: string, endpoint: string, params: Record<string, string>) {
  const cleanBase = (base || 'https://api.themoviedb.org/3').replace(/\/+$/, '');
  const qs = new URLSearchParams({ language: 'zh-CN', ...params });
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': UA_WEB,
  };
  if (apiKey.length > 60 && apiKey.includes('.')) {
    headers.Authorization = `Bearer ${apiKey}`;
  } else {
    qs.set('api_key', apiKey);
  }
  return { url: `${cleanBase}${endpoint}?${qs.toString()}`, headers };
}

function mapTmdbItem(raw: Record<string, unknown>, fallbackType: MediaType): RankingItem {
  const mediaType: MediaType =
    raw.media_type === 'movie' || raw.media_type === 'tv' ? raw.media_type : fallbackType;
  const title =
    String(raw.title || raw.name || raw.original_title || raw.original_name || '').trim() ||
    `TMDB #${raw.id || 0}`;
  const originalTitle = String(raw.original_title || raw.original_name || '').trim();
  const dateStr = String(raw.release_date || raw.first_air_date || '');
  const year = dateStr.slice(0, 4);
  const posterPath = String(raw.poster_path || '');
  const poster = posterPath ? `https://image.tmdb.org/t/p/w500${posterPath}` : '';

  let genres: string[] = [];
  if (Array.isArray(raw.genres)) {
    genres = raw.genres
      .map((g) => (typeof g === 'object' && g && 'name' in g ? String((g as { name: string }).name) : ''))
      .filter(Boolean);
  } else if (Array.isArray(raw.genre_ids)) {
    genres = raw.genre_ids.map((id) => TMDB_GENRE_MAP[Number(id)]).filter(Boolean);
  }

  const countries = Array.isArray(raw.origin_country)
    ? (raw.origin_country as string[])
    : Array.isArray(raw.production_countries)
      ? (raw.production_countries as Array<{ iso_3166_1?: string }>)
          .map((c) => c.iso_3166_1 || '')
          .filter(Boolean)
      : [];

  const seasonMap: TmdbSeasonInfo[] | undefined = Array.isArray(raw.seasons)
    ? (raw.seasons as Array<Record<string, unknown>>)
        .map((s) => ({
          season_number: Number(s.season_number ?? 0),
          episode_count: Number(s.episode_count ?? 0),
          name: typeof s.name === 'string' ? s.name : undefined,
          air_date: typeof s.air_date === 'string' ? s.air_date : undefined,
        }))
        .filter((s) => s.season_number >= 1 && s.episode_count > 0)
        .sort((a, b) => a.season_number - b.season_number)
    : undefined;

  return {
    tmdb_id: Number(raw.id || 0),
    media_type: mediaType,
    title,
    original_title: originalTitle && originalTitle !== title ? originalTitle : undefined,
    year,
    poster,
    vote: Number(raw.vote_average || 0),
    popularity: Number(raw.popularity || 0),
    overview: String(raw.overview || '').trim() || '暂无中文简介。',
    genres: genres.length > 0 ? genres : [mediaType === 'movie' ? '电影' : '剧集'],
    region: inferRegionFromTmdb(countries, String(raw.original_language || ''), title),
    runtime: typeof raw.runtime === 'number' ? raw.runtime : undefined,
    seasons: typeof raw.number_of_seasons === 'number' ? raw.number_of_seasons : undefined,
    episodes:
      typeof raw.number_of_episodes === 'number'
        ? raw.number_of_episodes
        : mediaType === 'movie'
          ? 1
          : undefined,
    season_map: seasonMap && seasonMap.length > 0 ? seasonMap : undefined,
    tmdb_status: typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim() : undefined,
    res: { total: 0, by: { '115': 0, aliyun: 0 } },
  };
}

export async function fetchTmdbRankings(params: {
  base: string;
  apiKey: string;
  kind: 'all' | 'tv' | 'movie';
  feed: 'trending' | 'popular';
}): Promise<{ ok: boolean; items: RankingItem[]; error?: string }> {
  if (!params.apiKey.trim()) {
    return { ok: false, items: [], error: '未配置 TMDB API Key' };
  }
  try {
    const endpoints: Array<{ ep: string; type: MediaType }> =
      params.kind === 'all'
        ? params.feed === 'popular'
          ? [
              { ep: '/tv/popular', type: 'tv' },
              { ep: '/movie/popular', type: 'movie' },
            ]
          : [{ ep: '/trending/all/week', type: 'tv' }]
        : params.feed === 'popular'
          ? [{ ep: `/${params.kind}/popular`, type: params.kind }]
          : [{ ep: `/trending/${params.kind}/week`, type: params.kind }];

    const collected: RankingItem[] = [];
    for (const target of endpoints) {
      const req = buildTmdbRequest(params.base, params.apiKey.trim(), target.ep, { page: '1' });
      const res = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        return { ok: false, items: [], error: `TMDB HTTP ${res.status}` };
      }
      const json = (await res.json()) as { results?: Array<Record<string, unknown>> };
      for (const r of json.results || []) {
        if (r.media_type === 'person') continue;
        collected.push(mapTmdbItem(r, target.type));
      }
    }

    // Deduplicate by media_type + tmdb_id
    const seen = new Set<string>();
    const items = collected.filter((x) => {
      const key = `${x.media_type}:${x.tmdb_id}`;
      if (seen.has(key) || !x.tmdb_id) return false;
      seen.add(key);
      return true;
    });
    return { ok: true, items: items.slice(0, 24) };
  } catch (err) {
    return { ok: false, items: [], error: (err as Error).message };
  }
}

export async function searchTmdb(params: {
  base: string;
  apiKey: string;
  kw: string;
  kind: 'multi' | 'tv' | 'movie';
}): Promise<{ ok: boolean; items: RankingItem[]; error?: string }> {
  if (!params.apiKey.trim()) {
    return { ok: false, items: [], error: '未配置 TMDB API Key' };
  }
  try {
    const ep = params.kind === 'movie' ? '/search/movie' : params.kind === 'tv' ? '/search/tv' : '/search/multi';
    const req = buildTmdbRequest(params.base, params.apiKey.trim(), ep, {
      query: params.kw,
      include_adult: 'false',
      page: '1',
    });
    const res = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { ok: false, items: [], error: `TMDB HTTP ${res.status}` };
    const json = (await res.json()) as { results?: Array<Record<string, unknown>> };
    const items = (json.results || [])
      .filter((r) => r.media_type !== 'person')
      .map((r) => mapTmdbItem(r, params.kind === 'movie' ? 'movie' : 'tv'))
      .filter((x) => x.tmdb_id > 0);
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: (err as Error).message };
  }
}

export async function fetchTmdbDetail(params: {
  base: string;
  apiKey: string;
  mediaType: MediaType;
  tmdbId: number;
}): Promise<{ ok: boolean; item?: RankingItem; error?: string }> {
  if (!params.apiKey.trim()) {
    return { ok: false, error: '未配置 TMDB API Key' };
  }
  try {
    const req = buildTmdbRequest(params.base, params.apiKey.trim(), `/${params.mediaType}/${params.tmdbId}`, {});
    const res = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { ok: false, error: `TMDB HTTP ${res.status}` };
    const raw = (await res.json()) as Record<string, unknown>;
    return { ok: true, item: mapTmdbItem(raw, params.mediaType) };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export interface TmdbCrossFormatConflictResult {
  hasConflict: boolean;
  conflictTmdbId?: number;
  conflictTitle?: string;
  conflictYear?: string;
  conflictCategory?: MediaCategory;
  source: 'tmdb' | 'cache' | 'none';
}

const CROSS_FORMAT_CONFLICT_TTL_MS = 6 * 60 * 60 * 1000;
const CROSS_FORMAT_ERROR_TTL_MS = 2 * 60 * 1000;
const crossFormatConflictCache = new Map<
  string,
  { expiresAt: number; result: TmdbCrossFormatConflictResult }
>();

function normalizeCoreConflictTitle(raw: string): string {
  const stripped = String(raw || '')
    .replace(/(?:动画版|动漫版|真人版|电视剧版|剧版|电视剧|动漫|动画)\s*$/i, '')
    .trim();
  return normalizeText(stripped || raw);
}

/**
 * Checks TMDB /search/tv (with a 6-hour in-memory TTL cache) to detect whether a same-title
 * cross-format counterpart exists (e.g. 2024 Anime "成何体统" vs 2026 Live-Action TV "成何体统").
 * When true, CloudSub automatically tightens auto-transfer gates for bare/unlabeled candidates.
 */
export async function detectTmdbCrossFormatConflictReal(params: {
  base: string;
  apiKey: string;
  title: string;
  tmdbId: number;
  mediaType: MediaType;
  subCategory: MediaCategory;
  subYear?: string;
}): Promise<TmdbCrossFormatConflictResult> {
  const cleanTitle = String(params.title || '').trim();
  const apiKey = String(params.apiKey || '').trim();
  if (
    !cleanTitle ||
    !apiKey ||
    params.mediaType !== 'tv' ||
    (params.subCategory !== '动漫' && params.subCategory !== '剧集')
  ) {
    return { hasConflict: false, source: 'none' };
  }

  const coreTitle = normalizeCoreConflictTitle(cleanTitle);
  if (!coreTitle || coreTitle.length < 2) {
    return { hasConflict: false, source: 'none' };
  }

  const cacheKey = `${params.tmdbId || 0}|${params.subCategory}|${coreTitle}`;
  const now = Date.now();
  const cached = crossFormatConflictCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { ...cached.result, source: 'cache' };
  }

  try {
    const req = buildTmdbRequest(params.base, apiKey, '/search/tv', {
      query: cleanTitle,
      include_adult: 'false',
      page: '1',
    });
    const res = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      const errResult: TmdbCrossFormatConflictResult = { hasConflict: false, source: 'none' };
      crossFormatConflictCache.set(cacheKey, { expiresAt: now + CROSS_FORMAT_ERROR_TTL_MS, result: errResult });
      return errResult;
    }

    const json = (await res.json()) as {
      results?: Array<{
        id?: number;
        name?: string;
        original_name?: string;
        first_air_date?: string;
        genre_ids?: number[];
      }>;
    };

    const matches: Array<{
      id: number;
      title: string;
      year: string;
      category: MediaCategory;
    }> = [];

    for (const r of json.results || []) {
      const otherId = Number(r.id || 0);
      if (!otherId || (params.tmdbId && otherId === Number(params.tmdbId))) continue;

      const nameCore = normalizeCoreConflictTitle(String(r.name || ''));
      const origCore = normalizeCoreConflictTitle(String(r.original_name || ''));
      if (nameCore !== coreTitle && origCore !== coreTitle) continue;

      const genreIds = Array.isArray(r.genre_ids) ? r.genre_ids : [];
      const otherIsAnime = genreIds.includes(16);
      const isCounterpart =
        (params.subCategory === '动漫' && !otherIsAnime) ||
        (params.subCategory === '剧集' && otherIsAnime);
      if (!isCounterpart) continue;

      matches.push({
        id: otherId,
        title: String(r.name || r.original_name || cleanTitle).trim(),
        year: String(r.first_air_date || '').slice(0, 4),
        category: otherIsAnime ? '动漫' : '剧集',
      });
    }

    // Prefer a counterpart that has a distinct release year (and most recent if multiple)
    matches.sort((a, b) => {
      const aDiff = a.year && a.year !== params.subYear ? 2 : a.year ? 1 : 0;
      const bDiff = b.year && b.year !== params.subYear ? 2 : b.year ? 1 : 0;
      if (bDiff !== aDiff) return bDiff - aDiff;
      return (parseInt(b.year || '0', 10) || 0) - (parseInt(a.year || '0', 10) || 0);
    });

    const best = matches[0];
    const result: TmdbCrossFormatConflictResult = best
      ? {
          hasConflict: true,
          conflictTmdbId: best.id,
          conflictTitle: best.title,
          conflictYear: best.year || undefined,
          conflictCategory: best.category,
          source: 'tmdb',
        }
      : { hasConflict: false, source: 'tmdb' };

    if (crossFormatConflictCache.size >= 500) {
      const firstKey = crossFormatConflictCache.keys().next().value;
      if (firstKey) crossFormatConflictCache.delete(firstKey);
    }
    crossFormatConflictCache.set(cacheKey, {
      expiresAt: now + CROSS_FORMAT_CONFLICT_TTL_MS,
      result,
    });
    return result;
  } catch {
    const errResult: TmdbCrossFormatConflictResult = { hasConflict: false, source: 'none' };
    crossFormatConflictCache.set(cacheKey, { expiresAt: now + CROSS_FORMAT_ERROR_TTL_MS, result: errResult });
    return errResult;
  }
}

// ============================================================================
// 2. PanSou Real Search & Link Liveness Check Driver
// ============================================================================
export async function searchPanSouReal(params: {
  pansouUrl: string;
  kw: string;
  checkLinks?: boolean;
}): Promise<{ ok: boolean; items: PanSouItem[]; error?: string }> {
  const base = (params.pansouUrl || '').trim().replace(/\/+$/, '');
  if (!base) {
    return { ok: false, items: [], error: '未配置 PanSou 地址' };
  }
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) {
    return { ok: false, items: [], error: `PanSou 地址无效：${chk.reason}` };
  }

  try {
    const qs = new URLSearchParams({
      kw: params.kw,
      cloud_types: '115,aliyun',
      res: 'all',
    });
    const res = await fetch(`${base}/api/search?${qs.toString()}`, {
      headers: { 'User-Agent': UA_WEB, Accept: 'application/json' },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      return { ok: false, items: [], error: `PanSou HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      data?: {
        merged_by_type?: Record<
          string,
          Array<{ url?: string; password?: string; note?: string; datetime?: string; source?: string }>
        >;
      };
    };

    const merged = json?.data?.merged_by_type || {};
    const rawList: PanSouItem[] = [];
    for (const cloudKey of ['115', 'aliyun'] as const) {
      const list = merged[cloudKey] || [];
      for (const it of list) {
        const url = String(it.url || '').trim();
        if (!url) continue;
        const id = `ps_${crypto.createHash('md5').update(url).digest('hex').slice(0, 12)}`;
        const note = String(it.note || params.kw).trim();
        const tags: string[] = [];
        if (/4K|2160P/i.test(note)) tags.push('4K');
        else if (/1080P/i.test(note)) tags.push('1080P');
        if (/REMUX/i.test(note)) tags.push('REMUX');
        if (/DV|Dolby|杜比/i.test(note)) tags.push('DOVI');
        if (/HDR/i.test(note)) tags.push('HDR');
        if (/60fps|60帧/i.test(note)) tags.push('60FPS');
        rawList.push({
          id,
          cloud: cloudKey,
          url,
          pw: String(it.password || '').trim(),
          note,
          datetime: String(it.datetime || '').slice(0, 16),
          valid: 'unknown',
          vmsg: '未验活',
          score: 0.78,
          tags,
        });
      }
    }

    // Optional link liveness check for top 15 candidates
    if (params.checkLinks && rawList.length > 0) {
      try {
        const head = rawList.slice(0, 15);
        const checkResp = await fetch(`${base}/api/check/links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': UA_WEB },
          body: JSON.stringify({
            view_token: 'cloudsub',
            items: head.map((x) => ({ disk_type: x.cloud, url: x.url, password: x.pw })),
          }),
          signal: AbortSignal.timeout(20000),
        });
        if (checkResp.ok) {
          const checkJson = (await checkResp.json()) as {
            results?: Array<{ url?: string; state?: string; summary?: string }>;
          };
          const byUrl = new Map((checkJson.results || []).map((r) => [r.url || '', r]));
          for (const item of head) {
            const hit = byUrl.get(item.url);
            if (!hit) continue;
            const st = String(hit.state || '').toLowerCase();
            if (st === 'valid' || st === 'ok' || st === 'alive') {
              item.valid = 'ok';
              item.vmsg = hit.summary || '链接有效';
            } else if (st === 'invalid' || st === 'dead' || st === 'expired') {
              item.valid = 'dead';
              item.vmsg = hit.summary || '链接已失效';
            } else {
              item.vmsg = hit.summary || '未知状态';
            }
          }
        }
      } catch {
        // Non-fatal: link check optional
      }
    }

    return { ok: true, items: rawList.slice(0, 60) };
  } catch (err) {
    return { ok: false, items: [], error: (err as Error).message };
  }
}

// ============================================================================
// 3. 115 Netdisk Real File / Folder / Share Receive / Rename / Move Driver
// ============================================================================
export function parse115ShareUrl(url: string): { code: string; pw: string } | null {
  const m = String(url || '').match(/\/(?:s|sw)\/([A-Za-z0-9]+)/);
  if (!m) return null;
  const m2 = String(url || '').match(/(?:password|pwd|p)=([A-Za-z0-9]+)/i);
  return { code: m[1], pw: m2 ? m2[1] : '' };
}

export interface P115FileEntry {
  fid: string;
  cid: string;
  pickCode: string;
  name: string;
  isDir: boolean;
  size: number;
  updatedAt?: number;
}

// In-process serialized lock & short-lived CID cache to prevent concurrent mkdir races / (1) duplicates
const dirCidCache = new Map<string, { cid: string; expAt: number }>();
const dirLockChains = new Map<string, Promise<unknown>>();

// Global 115 API rate limiter & risk-control exponential backoff
const P115_MIN_GAP_MS = 850;
const P115_JITTER_MS = 220;
let p115QueueChain: Promise<void> = Promise.resolve();
let p115LastReqAt = 0;
let p115BackoffUntil = 0;
let p115RiskHits = 0;

const P115_RISK_ERRNOS = new Set([990001, 990002, 50038, 405, 429]);
const P115_RISK_MSG_RE = /频繁|风控|异常访问|人机验证|安全验证|请稍后再试|too\s*many|rate\s*limit/i;
const P115_COOKIE_EXPIRED_RE = /未登录|重新登录|登录已失效|登录过期|请先登录/i;

type P115AlertKind = 'risk_backoff' | 'cookie_expired';
let p115AlertHook: ((kind: P115AlertKind, detail: string) => void) | null = null;

export function set115AlertHook(fn: (kind: P115AlertKind, detail: string) => void): void {
  p115AlertHook = fn;
}

function emit115Alert(kind: P115AlertKind, detail: string): void {
  try {
    p115AlertHook?.(kind, detail);
  } catch {
    // ignore alert listener failure
  }
}

export function get115RateLimitState(): { backoffRemainingSec: number; riskHits: number } {
  const rem = Math.max(0, Math.ceil((p115BackoffUntil - Date.now()) / 1000));
  return { backoffRemainingSec: rem, riskHits: p115RiskHits };
}

export function reset115RateLimitState(): void {
  p115LastReqAt = 0;
  p115BackoffUntil = 0;
  p115RiskHits = 0;
}

function trigger115RiskBackoff(reason: string): { ok: false; rateLimited: true; error: string } {
  p115RiskHits = Math.min(4, p115RiskHits + 1);
  const cooldownSec = p115RiskHits === 1 ? 60 : p115RiskHits === 2 ? 180 : 600;
  p115BackoffUntil = Date.now() + cooldownSec * 1000;
  const msg = `115 触发风控/限流保护（${reason}），已自动暂停 115 请求 ${cooldownSec} 秒以防封禁`;
  emit115Alert('risk_backoff', msg);
  return {
    ok: false,
    rateLimited: true,
    error: msg,
  };
}

export async function p115FetchJsonGuarded<T extends Record<string, unknown>>(
  url: string,
  init: RequestInit,
  opts?: { minGapMs?: number }
): Promise<{ ok: true; status: number; json: T | null } | { ok: false; rateLimited?: boolean; error: string }> {
  const nowCheck = Date.now();
  if (nowCheck < p115BackoffUntil) {
    const remSec = Math.max(1, Math.ceil((p115BackoffUntil - nowCheck) / 1000));
    return {
      ok: false,
      rateLimited: true,
      error: `115 频率保护冷却中（剩余 ${remSec} 秒），已跳过本次请求以防触发风控`,
    };
  }

  const gap = Math.max(250, opts?.minGapMs ?? P115_MIN_GAP_MS);
  const waitSlot = p115QueueChain.then(async () => {
    const now = Date.now();
    const jitter = Math.floor(Math.random() * P115_JITTER_MS);
    const waitMs = p115LastReqAt + gap + jitter - now;
    if (waitMs > 0) {
      await sleep(waitMs);
    }
    p115LastReqAt = Date.now();
  });
  p115QueueChain = waitSlot.catch(() => {});
  await waitSlot;

  // Re-check backoff after waiting in queue in case an earlier queued call tripped risk control
  if (Date.now() < p115BackoffUntil) {
    const remSec = Math.max(1, Math.ceil((p115BackoffUntil - Date.now()) / 1000));
    return {
      ok: false,
      rateLimited: true,
      error: `115 频率保护冷却中（剩余 ${remSec} 秒），已自动中止后续请求`,
    };
  }

  try {
    const res = await fetch(url, init);
    if (res.status === 405 || res.status === 429 || res.status === 503) {
      return trigger115RiskBackoff(`HTTP ${res.status}`);
    }
    const json = (await res.json().catch(() => null)) as T | null;
    if (json) {
      const errno = Number(json.errno ?? json.errNo ?? json.code ?? 0);
      const errText = String(json.error ?? json.error_msg ?? json.message ?? '');
      const stateFlag = json.state;
      if (stateFlag === false && (P115_RISK_ERRNOS.has(errno) || P115_RISK_MSG_RE.test(errText))) {
        return trigger115RiskBackoff(errText || `errno=${errno}`);
      }
    }
    if (res.ok) {
      p115RiskHits = 0;
    }
    return { ok: true, status: res.status, json };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

function cookieHashKey(cookie: string): string {
  return crypto.createHash('sha1').update(cookie.trim()).digest('hex').slice(0, 12);
}

async function with115DirLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = dirLockChains.get(lockKey) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const next = prev.then(() => gate);
  dirLockChains.set(lockKey, next);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (dirLockChains.get(lockKey) === next) {
      dirLockChains.delete(lockKey);
    }
  }
}

export function clear115DirCache(): void {
  dirCidCache.clear();
}

export async function list115FilesReal(
  cookie: string,
  cid: string,
  limit = 200,
  offset = 0
): Promise<{ ok: boolean; items: P115FileEntry[]; total?: number; rateLimited?: boolean; error?: string }> {
  if (!cookie.trim()) return { ok: false, items: [], error: '未配置 115 Cookie' };
  const qs = new URLSearchParams({
    aid: '1',
    cid: String(cid || '0'),
    o: 'user_ptime',
    asc: '0',
    show_dir: '1',
    fc_mix: '0',
    limit: String(limit),
    offset: String(offset),
    natsort: '1',
  });
  const req = await p115FetchJsonGuarded<{
    state?: boolean;
    errno?: number;
    errNo?: number;
    cid?: string | number;
    count?: number;
    error?: string;
    data?: Array<{
      fid?: string;
      cid?: string;
      pc?: string;
      n?: string;
      s?: number;
      te?: string | number;
      tp?: string | number;
      t?: string | number;
    }>;
  }>(`https://webapi.115.com/files?${qs.toString()}`, {
    headers: { Cookie: cookie, 'User-Agent': UA_115, Referer: 'https://115.com/' },
    signal: AbortSignal.timeout(20000),
  });

  if (!req.ok) {
    return { ok: false, items: [], rateLimited: req.rateLimited, error: req.error };
  }
  const json = req.json;
  if (!json || !json.state) {
    const errText = String(json?.error || '');
    const errno = Number(json?.errno ?? json?.errNo ?? 0);
    if (errno === 99 || P115_COOKIE_EXPIRED_RE.test(errText)) {
      emit115Alert('cookie_expired', `115 Cookie 可能已过期或失效（${errText || `errno=${errno}`}），请重新扫码登录`);
    }
    return { ok: false, items: [], error: errText || '115 列目录失败（请检查 Cookie 是否有效）' };
  }

  // Anti-root-fallback guard: if cid doesn't exist, 115 silently returns cid=0
  const respCid = json.cid !== undefined && json.cid !== null ? String(json.cid) : '';
  if (cid !== '0' && cid !== '' && respCid !== '' && respCid !== String(cid)) {
    return { ok: false, items: [], error: `115 目录 cid=${cid} 不存在或已失效` };
  }

  const parseTs = (raw: string | number | undefined): number | undefined => {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const num = Number(raw);
    if (Number.isFinite(num) && num > 1_000_000_000) return Math.floor(num);
    const parsed = Date.parse(String(raw));
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed / 1000);
    return undefined;
  };

  const items: P115FileEntry[] = (json.data || []).map((f) => {
    const isDir = !f.fid;
    return {
      fid: String(f.fid || f.cid || ''),
      cid: String(f.cid || ''),
      pickCode: String(f.pc || ''),
      name: String(f.n || ''),
      isDir,
      size: Number(f.s || 0),
      updatedAt: parseTs(f.te) ?? parseTs(f.tp) ?? parseTs(f.t),
    };
  });
  return { ok: true, items, total: Number(json.count || items.length) };
}

export async function list115AllFilesReal(
  cookie: string,
  cid: string,
  maxItems = 1000
): Promise<{ ok: boolean; items: P115FileEntry[]; rateLimited?: boolean; error?: string }> {
  const all: P115FileEntry[] = [];
  const pageSize = 200;
  let offset = 0;
  while (all.length < maxItems) {
    const page = await list115FilesReal(cookie, cid, pageSize, offset);
    if (!page.ok) {
      if (page.rateLimited) {
        return { ok: false, items: all, rateLimited: true, error: page.error };
      }
      if (all.length > 0) return { ok: true, items: all };
      return { ok: false, items: [], error: page.error };
    }
    all.push(...page.items);
    const total = page.total ?? all.length;
    if (page.items.length < pageSize || all.length >= total) break;
    offset += pageSize;
  }
  return { ok: true, items: all };
}

export async function list115DirsReal(
  cookie: string,
  cid: string
): Promise<{ ok: boolean; dirs: CloudDirItem[]; error?: string }> {
  const listed = await list115AllFilesReal(cookie, cid, 600);
  if (!listed.ok) return { ok: false, dirs: [], error: listed.error };
  const dirs: CloudDirItem[] = listed.items
    .filter((x) => x.isDir)
    .map((x) => ({ cid: x.fid, name: x.name, count: 0 }));
  return { ok: true, dirs };
}

const DUP_SUFFIX_RE = /\s*[（(](\d+)[)）]$/;

export function stripDuplicateSuffix(name: string): { base: string; isDup: boolean } {
  const trimmed = name.trim();
  const m = trimmed.match(DUP_SUFFIX_RE);
  if (!m) return { base: trimmed, isDup: false };
  const idx = Number(m[1]);
  // Do not treat 4-digit years like "(2024)" as duplicate suffixes; only small counters (1..20)
  if (idx < 1 || idx > 20) return { base: trimmed, isDup: false };
  const base = trimmed.slice(0, m.index).trim();
  return base ? { base, isDup: true } : { base: trimmed, isDup: false };
}

function findMatching115Dir(items: P115FileEntry[], targetName: string): P115FileEntry | undefined {
  const dirs = items.filter((x) => x.isDir);
  const normTarget = targetName.trim().toLowerCase();

  // 1. Exact case-insensitive match
  const exact = dirs.find((x) => x.name.trim().toLowerCase() === normTarget);
  if (exact) return exact;

  // 2. Canonical Season folder equivalence (e.g. "Season 01" == "Season 1")
  const seasonTarget = normTarget.match(/^season\s*0?(\d+)$/i);
  if (seasonTarget) {
    const num = Number(seasonTarget[1]);
    const matchSeason = dirs.find((x) => {
      const m = x.name.trim().match(/^season\s*0?(\d+)$/i);
      return m && Number(m[1]) === num;
    });
    if (matchSeason) return matchSeason;
  }

  // 3. Same {tmdb-XXXXX} folder match (preferring canonical folder without "(1)" suffix)
  const tmdbTarget = normTarget.match(/\{tmdb-(\d+)\}/i);
  if (tmdbTarget) {
    const tmdbTag = `{tmdb-${tmdbTarget[1]}}`;
    const sameTmdb = dirs.filter((x) => x.name.toLowerCase().includes(tmdbTag));
    if (sameTmdb.length > 0) {
      return sameTmdb.find((x) => !stripDuplicateSuffix(x.name).isDup) || sameTmdb[0];
    }
  }

  return undefined;
}

export async function mkdir115Real(
  cookie: string,
  parentCid: string,
  folderName: string
): Promise<{ ok: boolean; cid?: string; error?: string }> {
  const name = folderName.trim().replace(/[/\\:*?"<>|]/g, '_');
  if (!cookie.trim() || !name) return { ok: false, error: '参数不足' };

  const cHash = cookieHashKey(cookie);
  const lockKey = `${cHash}:${parentCid}`;
  const cacheKey = `${cHash}:${parentCid}:${name.toLowerCase()}`;

  return with115DirLock(lockKey, async () => {
    const cached = dirCidCache.get(cacheKey);
    if (cached && Date.now() < cached.expAt) {
      return { ok: true, cid: cached.cid };
    }

    // Paginated scan to ensure we never miss existing folders when >200 items exist
    const existing = await list115AllFilesReal(cookie, parentCid, 1000);
    if (!existing.ok && existing.rateLimited) {
      return { ok: false, error: existing.error };
    }
    if (existing.ok) {
      const found = findMatching115Dir(existing.items, name);
      if (found) {
        dirCidCache.set(cacheKey, { cid: found.fid, expAt: Date.now() + 10 * 60 * 1000 });
        return { ok: true, cid: found.fid };
      }
    }

    const req = await p115FetchJsonGuarded<{
      state?: boolean;
      errno?: number;
      cid?: string;
      file_id?: string;
      file_name?: string;
      cname?: string;
      error?: string;
      data?: { cid?: string; file_id?: string; file_name?: string; cname?: string };
    }>('https://webapi.115.com/files/add', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'User-Agent': UA_115,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `https://115.com/?cid=${parentCid}`,
      },
      body: new URLSearchParams({ cname: name, pid: String(parentCid) }),
      signal: AbortSignal.timeout(20000),
    });

    if (!req.ok) {
      return { ok: false, error: req.error };
    }
    const json = req.json;

    const createdCid = json?.cid || json?.file_id || json?.data?.cid || json?.data?.file_id;
    const createdName = String(
      json?.file_name || json?.cname || json?.data?.file_name || json?.data?.cname || ''
    ).trim();

    // Guard against 115 silently auto-suffixing "(1)" when a race/index-lag duplicate happened
    if (createdCid && createdName && stripDuplicateSuffix(createdName).isDup && !stripDuplicateSuffix(name).isDup) {
      await sleep(700);
      const recheck = await list115AllFilesReal(cookie, parentCid, 1000);
      if (recheck.ok) {
        const canonical = findMatching115Dir(
          recheck.items.filter((x) => x.fid !== String(createdCid)),
          name
        );
        if (canonical) {
          // Remove the newly created empty "(1)" duplicate and reuse canonical folder
          await delete115Real(cookie, [String(createdCid)]);
          dirCidCache.set(cacheKey, { cid: canonical.fid, expAt: Date.now() + 10 * 60 * 1000 });
          return { ok: true, cid: canonical.fid };
        }
      }
    }

    if (createdCid) {
      dirCidCache.set(cacheKey, { cid: String(createdCid), expAt: Date.now() + 10 * 60 * 1000 });
      return { ok: true, cid: String(createdCid) };
    }

    // Race / errno=20004 ("该目录名称已存在") fallback: wait briefly for 115 index & re-list
    await sleep(700);
    const recheck = await list115AllFilesReal(cookie, parentCid, 1000);
    if (recheck.ok) {
      const found = findMatching115Dir(recheck.items, name);
      if (found) {
        dirCidCache.set(cacheKey, { cid: found.fid, expAt: Date.now() + 10 * 60 * 1000 });
        return { ok: true, cid: found.fid };
      }
    }
    return { ok: false, error: json?.error || `创建目录 ${name} 失败` };
  });
}

export async function ensure115PathReal(
  cookie: string,
  rootCid: string,
  segments: string[]
): Promise<{ ok: boolean; cid?: string; error?: string }> {
  let currentCid = rootCid;
  for (const seg of segments.filter((s) => s.trim() !== '')) {
    const mk = await mkdir115Real(cookie, currentCid, seg);
    if (!mk.ok || !mk.cid) {
      return { ok: false, error: mk.error || `无法创建路径段 ${seg}` };
    }
    currentCid = mk.cid;
  }
  return { ok: true, cid: currentCid };
}

export async function batchRename115Real(
  cookie: string,
  entries: Array<{ fid: string; newName: string }>,
  refererCid = '0'
): Promise<{ ok: boolean; count: number; rateLimited?: boolean; error?: string }> {
  if (!cookie.trim() || entries.length === 0) return { ok: true, count: 0 };
  let renamed = 0;
  for (let i = 0; i < entries.length; i += 40) {
    const chunk = entries.slice(i, i + 40);
    const body = new URLSearchParams();
    for (const item of chunk) {
      if (!item.fid || !item.newName.trim()) continue;
      body.set(`files_new_name[${item.fid}]`, item.newName.trim().slice(0, 120));
    }
    const req = await p115FetchJsonGuarded<{ state?: boolean; error?: string }>(
      'https://webapi.115.com/files/batch_rename',
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'User-Agent': UA_115,
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: `https://115.com/?cid=${refererCid}`,
        },
        body,
        signal: AbortSignal.timeout(25000),
      }
    );
    if (!req.ok) {
      return { ok: false, count: renamed, rateLimited: req.rateLimited, error: req.error };
    }
    if (!req.json?.state) {
      return { ok: false, count: renamed, error: req.json?.error || '115 批量重命名失败' };
    }
    renamed += chunk.length;
  }
  return { ok: true, count: renamed };
}

export async function rename115Real(
  cookie: string,
  fid: string,
  newName: string,
  refererCid = '0'
): Promise<{ ok: boolean; rateLimited?: boolean; error?: string }> {
  if (!cookie.trim() || !fid || !newName.trim()) return { ok: false, error: '参数不足' };
  const res = await batchRename115Real(cookie, [{ fid, newName }], refererCid);
  return { ok: res.ok, rateLimited: res.rateLimited, error: res.error };
}

export async function move115Real(
  cookie: string,
  fids: string[],
  targetPid: string
): Promise<{ ok: boolean; rateLimited?: boolean; error?: string }> {
  if (!cookie.trim() || fids.length === 0 || !targetPid) return { ok: false, error: '参数不足' };
  for (let i = 0; i < fids.length; i += 40) {
    const chunk = fids.slice(i, i + 40);
    const body = new URLSearchParams({ pid: String(targetPid) });
    chunk.forEach((fid, idx) => body.set(`fid[${idx}]`, String(fid)));
    const req = await p115FetchJsonGuarded<{ state?: boolean; error?: string }>(
      'https://webapi.115.com/files/move',
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'User-Agent': UA_115,
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: `https://115.com/?cid=${targetPid}`,
        },
        body,
        signal: AbortSignal.timeout(30000),
      }
    );
    if (!req.ok) {
      return { ok: false, rateLimited: req.rateLimited, error: req.error };
    }
    if (!req.json?.state) {
      return { ok: false, error: req.json?.error || '115 移动文件失败' };
    }
  }
  return { ok: true };
}

export async function delete115Real(
  cookie: string,
  fids: string[]
): Promise<{ ok: boolean; rateLimited?: boolean; error?: string }> {
  if (!cookie.trim() || fids.length === 0) return { ok: false, error: '参数不足' };
  for (let i = 0; i < fids.length; i += 40) {
    const chunk = fids.slice(i, i + 40);
    const body = new URLSearchParams();
    chunk.forEach((fid, idx) => body.set(`fid[${idx}]`, String(fid)));
    const req = await p115FetchJsonGuarded<{ state?: boolean; error?: string }>(
      'https://webapi.115.com/rb/delete',
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'User-Agent': UA_115,
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://115.com/',
        },
        body,
        signal: AbortSignal.timeout(30000),
      }
    );
    if (!req.ok) {
      return { ok: false, rateLimited: req.rateLimited, error: req.error };
    }
    if (!req.json?.state) {
      return { ok: false, error: req.json?.error || '115 删除失败' };
    }
  }
  return { ok: true };
}

export async function cloud115OfflineAddReal(
  cookie: string,
  url: string,
  targetCid: string
): Promise<{ ok: boolean; msg: string }> {
  if (!cookie.trim()) return { ok: false, msg: '未配置 115 Cookie' };
  try {
    const res = await fetch('https://115.com/web/lixian/?ct=lixian&ac=add_task_urls', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'User-Agent': UA_115,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://115.com/',
      },
      body: new URLSearchParams({ url, wp_path_id: String(targetCid) }),
      signal: AbortSignal.timeout(30000),
    });
    const json = (await res.json().catch(() => null)) as {
      state?: boolean;
      error_msg?: string;
      result?: Array<{ state?: boolean; info_hash?: string; error_msg?: string }>;
    } | null;
    if (json?.state) {
      const r0 = json.result?.[0];
      if (!r0 || r0.state) {
        return { ok: true, msg: `115 云下载任务已添加${r0?.info_hash ? ` (${r0.info_hash.slice(0, 12)})` : ''}` };
      }
      return { ok: false, msg: r0.error_msg || '115 云下载任务添加失败' };
    }
    return { ok: false, msg: json?.error_msg || '115 云下载接口返回失败' };
  } catch (err) {
    return { ok: false, msg: (err as Error).message };
  }
}

/**
 * Full real 115 pipeline:
 * 1) Snapshot cdir_cid before receive
 * 2) POST webapi.115.com/share/receive
 * 3) Wait up to 12s for newly landed items (diff vs before-snapshot)
 * 4) Recursively unpack multi-season/nested wrapper folders so raw folders are never moved to cause "(1)" dupes
 * 5) Rename video files to TMDB canonical names via files/batch_rename
 * 6) Ensure 4-category + region + Show (Year) {tmdb-id} [+ Season XX] under library_root_cid (locked & deduplicated)
 * 7) Move renamed items into the final library directory & write .strm
 */
function extractSubtitleLangAndExt(subFileName: string): { stem: string; suffix: string } {
  const extMatch = subFileName.match(/(\.(?:ass|srt|ssa|sub|sup|vtt))$/i);
  if (!extMatch) return { stem: subFileName, suffix: '.srt' };
  const ext = extMatch[1].toLowerCase();
  const baseNoExt = subFileName.slice(0, subFileName.length - ext.length);
  const langMatch = baseNoExt.match(
    /(\.(?:zh|chs|cht|sc|tc|zh-cn|zh-tw|zh-hans|zh-hant|cn|en|eng|jp|jpn|ja|ko|kor|bi|bilingual|简体|繁体|简繁|双语|特效))$/i
  );
  if (langMatch) {
    return {
      stem: baseNoExt.slice(0, baseNoExt.length - langMatch[1].length),
      suffix: `${langMatch[1]}${ext}`,
    };
  }
  return { stem: baseNoExt, suffix: ext };
}

function extractEpisodeKeyFromFile(name: string, mediaType: MediaType): string | null {
  if (mediaType === 'movie') return 'movie';
  const m = name.match(/\bS(\d{1,2})E(\d{1,4})\b/i);
  if (m) return `S${Number(m[1])}E${Number(m[2])}`;
  return null;
}

/**
 * Scans a target 115 folder for duplicate episodes (or duplicate movie files),
 * keeps the highest-quality version (tie-break by largest file size),
 * and moves older lower-quality duplicates to 115 Recycle Bin.
 */
export async function clean115DuplicateEpisodesInFolderReal(
  cookie: string,
  folderCid: string,
  mediaType: MediaType
): Promise<{ ok: boolean; removed: number; removedNames: string[]; error?: string }> {
  const listed = await list115AllFilesReal(cookie, folderCid, 400);
  if (!listed.ok) {
    return { ok: false, removed: 0, removedNames: [], error: listed.error };
  }

  const videos = listed.items.filter((x) => !x.isDir && VIDEO_EXT_RE.test(x.name));
  if (videos.length < 2) {
    return { ok: true, removed: 0, removedNames: [] };
  }

  const groups = new Map<string, P115FileEntry[]>();
  for (const v of videos) {
    const key = extractEpisodeKeyFromFile(v.name, mediaType);
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(v);
    groups.set(key, list);
  }

  const toDeleteFids: string[] = [];
  const removedNames: string[] = [];

  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const scored = list.map((f) => ({
      file: f,
      rank: computeQualityRank(extractReleaseTags(f.name)),
    }));
    scored.sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      return b.file.size - a.file.size;
    });
    const best = scored[0];
    for (const candidate of scored.slice(1)) {
      // Only auto-remove when strictly lower quality OR significantly smaller duplicate
      if (candidate.rank < best.rank || (candidate.rank === best.rank && candidate.file.size < best.file.size * 0.85)) {
        toDeleteFids.push(candidate.file.fid);
        removedNames.push(candidate.file.name);
      }
    }
  }

  if (toDeleteFids.length === 0) {
    return { ok: true, removed: 0, removedNames: [] };
  }
  const del = await delete115Real(cookie, toDeleteFids);
  if (!del.ok) {
    return { ok: false, removed: 0, removedNames: [], error: del.error };
  }
  return { ok: true, removed: toDeleteFids.length, removedNames };
}

/**
 * Full real 115 pipeline:
 * 1) Snapshot cdir_cid before receive
 * 2) POST webapi.115.com/share/receive
 * 3) Wait up to 12s for newly landed items (diff vs before-snapshot)
 * 4) Recursively unpack multi-season/nested wrapper folders (videos + companion subtitles)
 * 5) Rename video & subtitle files to TMDB canonical names via files/batch_rename
 * 6) Ensure 4-category + region + Show (Year) {tmdb-id} [+ Season XX] under library_root_cid (locked & deduplicated)
 * 7) Move renamed items into the final library directory, optionally clean lower-quality dupes, & write .strm + manifest
 */
export async function receiveAndArchive115Real(params: {
  cookie: string;
  shareUrl: string;
  sharePw?: string;
  stagingCid: string;
  libraryRootCid: string;
  sourceSubId?: number;
  title: string;
  year: string;
  tmdbId: number;
  mediaType: MediaType;
  genres: string[];
  region: MediaRegion;
  categoryOverride?: MediaCategory | '';
  alias?: string;
  overview?: string;
  seasonMap?: TmdbSeasonInfo[];
  allSubs?: Subscription[];
  customReplaceRules?: Array<[string, string]>;
  categoryDirs: { movie: string; tv: string; anime: string; documentary: string };
  upgradeDeleteOld?: boolean;
  hasCrossFormatCounterpart?: boolean;
  counterpartYear?: string;
  strmConfig?: {
    enable: boolean;
    dir: string;
    baseUrl: string;
    secret: string;
  };
}): Promise<{
  ok: boolean;
  receivedCount: number;
  renamedFiles: Array<{ oldName: string; newName: string }>;
  strmGenerated: number;
  upgradedCleaned?: number;
  excludedCount?: number;
  routedOtherCount?: number;
  discoveredSeries?: DiscoveredSeriesCandidate[];
  finalCid?: string;
  msg: string;
}> {
  const parsed = parse115ShareUrl(params.shareUrl);
  if (!parsed) {
    return { ok: false, receivedCount: 0, renamedFiles: [], strmGenerated: 0, msg: '无法解析 115 分享码' };
  }
  const pw = params.sharePw?.trim() || parsed.pw || '';

  // 1. Before snapshot
  const beforeRes = await list115AllFilesReal(params.cookie, params.stagingCid, 400);
  if (!beforeRes.ok) {
    return {
      ok: false,
      receivedCount: 0,
      renamedFiles: [],
      strmGenerated: 0,
      msg: `读取 115 暂存目录失败：${beforeRes.error}`,
    };
  }
  const beforeFids = new Set(beforeRes.items.map((x) => x.fid));

  // 2. Receive share into stagingCid (guarded by global 115 rate limiter)
  const recvReq = await p115FetchJsonGuarded<{
    state?: boolean;
    error?: string;
    errno?: number;
  }>('https://webapi.115.com/share/receive', {
    method: 'POST',
    headers: {
      Cookie: params.cookie,
      'User-Agent': UA_115,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://115.com/',
    },
    body: new URLSearchParams({
      share_code: parsed.code,
      receive_code: pw,
      cid: String(params.stagingCid),
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!recvReq.ok || !recvReq.json?.state) {
    return {
      ok: false,
      receivedCount: 0,
      renamedFiles: [],
      strmGenerated: 0,
      msg: `115 转存失败：${!recvReq.ok ? recvReq.error : recvReq.json?.error || `errno=${recvReq.json?.errno ?? 'unknown'}`}`,
    };
  }

  // 3. Wait for newly received files/folders (max 12s)
  let landed: P115FileEntry[] = [];
  for (let i = 0; i < 6; i++) {
    await sleep(2000);
    const afterRes = await list115AllFilesReal(params.cookie, params.stagingCid, 400);
    if (!afterRes.ok) {
      if (afterRes.rateLimited) {
        return {
          ok: false,
          receivedCount: 0,
          renamedFiles: [],
          strmGenerated: 0,
          msg: afterRes.error || '115 触发频率保护，已暂停',
        };
      }
      continue;
    }
    landed = afterRes.items.filter((x) => !beforeFids.has(x.fid));
    if (landed.length > 0) break;
  }

  if (landed.length === 0) {
    return {
      ok: true,
      receivedCount: 0,
      renamedFiles: [],
      strmGenerated: 0,
      msg: '115 已接受转存请求（大包异步落盘中，可稍后通过「一键归档存量」整理）',
    };
  }

  // 4. Recursively unpack nested season/wrapper folders (videos + companion subtitles)
  interface UnpackedFile {
    file: P115FileEntry;
    parentHint: string;
    relFolders: string[];
    parentCid: string;
  }
  const videosToProcess: UnpackedFile[] = [];
  const subtitlesToProcess: UnpackedFile[] = [];
  const foldersToClean: string[] = [];
  let rateLimitAborted = '';

  const collectMedia = async (
    items: P115FileEntry[],
    parentCid: string,
    relFolders: string[],
    depth: number
  ) => {
    for (const item of items) {
      if (rateLimitAborted || videosToProcess.length >= 160) break;
      if (item.isDir) {
        if (depth >= 4) continue;
        const inner = await list115AllFilesReal(params.cookie, item.fid, 400);
        if (inner.rateLimited) {
          rateLimitAborted = inner.error || '115 触发频率保护';
          return;
        }
        if (inner.ok) {
          await collectMedia(inner.items, item.fid, [...relFolders, item.name], depth + 1);
        }
        foldersToClean.push(item.fid);
      } else if (VIDEO_EXT_RE.test(item.name)) {
        videosToProcess.push({
          file: item,
          parentHint: relFolders.join(' '),
          relFolders,
          parentCid,
        });
      } else if (SUBTITLE_EXT_RE.test(item.name)) {
        subtitlesToProcess.push({
          file: item,
          parentHint: relFolders.join(' '),
          relFolders,
          parentCid,
        });
      }
    }
  };

  await collectMedia(landed, params.stagingCid, [], 0);
  if (rateLimitAborted && videosToProcess.length === 0) {
    return {
      ok: false,
      receivedCount: 0,
      renamedFiles: [],
      strmGenerated: 0,
      msg: rateLimitAborted,
    };
  }

  if (videosToProcess.length === 0) {
    return {
      ok: true,
      receivedCount: landed.length,
      renamedFiles: [],
      strmGenerated: 0,
      msg: `115 转存完成，暂存目录中未检出视频文件（已保留 ${landed.length} 项在暂存目录）`,
    };
  }

  const cls = classifyMediaCategory({
    mediaType: params.mediaType,
    genres: params.genres,
    region: params.region,
    categoryDirs: params.categoryDirs,
    categoryOverride: params.categoryOverride,
    title: params.title,
    alias: params.alias,
    overview: params.overview,
  });

  // 4.5 Multi-show & format-conflict share ownership filtering: exclude unsubscribed unrelated shows
  // or anime/live-action conflicts, route other active subscriptions, and hold companion series for confirmation.
  const ownership = analyzeShareVideoOwnership({
    entries: videosToProcess.map((v) => ({
      id: v.file.fid,
      relFolders: v.relFolders,
      fileName: v.file.name,
    })),
    targetSub: {
      id: params.sourceSubId || 0,
      title: params.title,
      alias: params.alias,
      year: params.year,
      status: 'active',
      mediaType: params.mediaType,
      category: cls.category,
      hasCrossFormatCounterpart: params.hasCrossFormatCounterpart,
      counterpartYear: params.counterpartYear,
    },
    allSubs: (params.allSubs || []).map((s) => ({
      id: s.id,
      title: s.official || s.title,
      alias: s.alias,
      year: s.year,
      status: s.status,
      mediaType: s.media_type,
      category: classifyMediaCategory({
        mediaType: s.media_type,
        genres: s.genres,
        region: s.region,
        categoryOverride: s.category_override,
        title: s.official || s.title,
        alias: s.alias,
        overview: s.overview,
      }).category,
    })),
    customReplaceRules: params.customReplaceRules,
  });

  const discoveredSeries: DiscoveredSeriesCandidate[] = ownership.discoveredGroups.map((g) => ({
    rawFolderName: g.rawFolderName,
    cleanedTitle: g.cleanedTitle,
    mediaTypeGuess: g.mediaTypeGuess,
    fileCount: g.fileCount,
    relationReason: g.relationReason,
    sourceSubId: params.sourceSubId || 0,
    sourceSubTitle: params.title,
    cloud: '115',
    shareUrl: params.shareUrl,
    sharePw: pw,
    fromStaging: true,
  }));

  // 5 & 6. Group kept/routed videos (+ companion subtitles) by target season path, then batch rename + move
  const catRootName = cls.categoryFolder;
  const showDirName = `${params.title}${params.year ? ` (${params.year})` : ''}${params.tmdbId ? ` {tmdb-${params.tmdbId}}` : ''}`;

  interface PlannedItem {
    file: P115FileEntry;
    finalName: string;
    isVideo: boolean;
  }
  interface PlannedGroup {
    targetSegments: string[];
    parentCid: string;
    mediaType: MediaType;
    items: PlannedItem[];
  }
  const groupMap = new Map<string, PlannedGroup>();

  interface VideoPlanRef {
    parentCid: string;
    origStem: string;
    epKey: string | null;
    finalStem: string;
    groupKey: string;
  }
  const videoRefs: VideoPlanRef[] = [];
  const excludedVideoFids: string[] = [];
  const excludedParentCids = new Set<string>();
  let archivedVideoCount = 0;
  let routedOtherCount = 0;

  for (const { file: f, parentHint, parentCid } of videosToProcess) {
    const decision = ownership.decisions.get(f.fid) || { action: 'keep_target' as const };
    if (decision.action === 'discover_companion') {
      // Keep companion/theatrical folder intact in staging until user confirms subscription
      continue;
    }
    if (decision.action === 'exclude_unrelated') {
      excludedVideoFids.push(f.fid);
      excludedParentCids.add(parentCid);
      continue;
    }

    const routedSub =
      decision.action === 'route_other_sub'
        ? (params.allSubs || []).find((s) => s.id === decision.matchedSubId)
        : undefined;

    const effTitle = routedSub ? routedSub.official || routedSub.title : params.title;
    const effYear = routedSub ? routedSub.year : params.year;
    const effTmdbId = routedSub ? routedSub.tmdb_id : params.tmdbId;
    const effMediaType: MediaType = routedSub ? routedSub.media_type : params.mediaType;
    const effGenres = routedSub ? routedSub.genres : params.genres;
    const effRegion = routedSub ? routedSub.region : params.region;
    const effCatOverride = routedSub ? routedSub.category_override : params.categoryOverride;
    const effAlias = routedSub ? routedSub.alias : params.alias;
    const effOverview = routedSub ? routedSub.overview : params.overview;
    const effSeasonMap = routedSub ? routedSub.season_map : params.seasonMap;

    const effCls = routedSub
      ? classifyMediaCategory({
          mediaType: effMediaType,
          genres: effGenres,
          region: effRegion,
          categoryDirs: params.categoryDirs,
          categoryOverride: effCatOverride,
          title: effTitle,
          alias: effAlias,
          overview: effOverview,
        })
      : cls;
    const effShowDir = `${effTitle}${effYear ? ` (${effYear})` : ''}${effTmdbId ? ` {tmdb-${effTmdbId}}` : ''}`;

    const ext = f.name.match(/(\.[A-Za-z0-9]{2,5})$/)?.[1] || '.mkv';
    const hasOwnSeason = /\bS\d{1,2}\b|Season\s*\d{1,2}|第\s*[0-9一二三四五六七八九十]+\s*[季部]|年番\s*\d+/i.test(
      f.name
    );
    const evalNote = !hasOwnSeason && parentHint ? `${parentHint} ${f.name}` : f.name;

    const evaluated = evaluateMatchAndNaming({
      subTitle: effTitle,
      subYear: effYear,
      tmdbId: effTmdbId,
      mediaType: effMediaType,
      genres: effGenres,
      region: effRegion,
      categoryOverride: effCatOverride,
      alias: effAlias,
      overview: effOverview,
      categoryDirs: params.categoryDirs,
      note: evalNote,
      fileNameOnly: f.name,
      seasonMap: effSeasonMap,
      customReplaceRules: params.customReplaceRules,
      ext: ext.replace(/^\./, ''),
    });

    const targetSegments = [effCls.categoryFolder, effCls.subCategory, effShowDir];
    if (evaluated.season_dir) targetSegments.push(evaluated.season_dir);
    const key = `${parentCid}::${targetSegments.join('/')}`;
    let grp = groupMap.get(key);
    if (!grp) {
      grp = { targetSegments, parentCid, mediaType: effMediaType, items: [] };
      groupMap.set(key, grp);
    }
    grp.items.push({ file: f, finalName: evaluated.formatted_file, isVideo: true });
    archivedVideoCount += 1;
    if (routedSub) routedOtherCount += 1;

    const origStem = f.name.replace(VIDEO_EXT_RE, '').toLowerCase();
    const finalStem = evaluated.formatted_file.replace(/\.[A-Za-z0-9]{2,5}$/, '');
    videoRefs.push({
      parentCid,
      origStem,
      epKey: extractEpisodeKeyFromFile(evaluated.formatted_file, effMediaType),
      finalStem,
      groupKey: key,
    });
  }

  // Move excluded non-subscribed videos (and their sibling subtitles) from this receive to 115 Recycle Bin
  if (excludedVideoFids.length > 0) {
    const excludedSubFids = subtitlesToProcess
      .filter((s) => excludedParentCids.has(s.parentCid) && !videoRefs.some((v) => v.parentCid === s.parentCid))
      .map((s) => s.file.fid);
    await delete115Real(params.cookie, [...excludedVideoFids, ...excludedSubFids]);
  }

  // Pair companion subtitles to sibling videos (by filename stem or SxxExx)
  let subtitleCount = 0;
  for (const sub of subtitlesToProcess) {
    const { stem: subStemRaw, suffix } = extractSubtitleLangAndExt(sub.file.name);
    const subStem = subStemRaw.toLowerCase();
    const subEpKey = extractEpisodeKeyFromFile(sub.file.name, params.mediaType);
    const siblings = videoRefs.filter((v) => v.parentCid === sub.parentCid);
    const matched =
      siblings.find((v) => v.origStem === subStem || subStem.startsWith(`${v.origStem}.`)) ||
      (subEpKey ? siblings.find((v) => v.epKey === subEpKey) : undefined) ||
      (siblings.length === 1 ? siblings[0] : undefined);
    if (!matched) continue;
    const grp = groupMap.get(matched.groupKey);
    if (!grp) continue;
    grp.items.push({
      file: sub.file,
      finalName: `${matched.finalStem}${suffix}`,
      isVideo: false,
    });
    subtitleCount += 1;
  }

  const renamedFiles: Array<{ oldName: string; newName: string }> = [];
  let strmGenerated = 0;
  let upgradedCleaned = 0;
  let lastDestCid = params.libraryRootCid;

  for (const grp of groupMap.values()) {
    const ensured = await ensure115PathReal(params.cookie, params.libraryRootCid, grp.targetSegments);
    if (!ensured.ok || !ensured.cid) {
      return {
        ok: false,
        receivedCount: landed.length,
        renamedFiles,
        strmGenerated,
        msg: `已转存，但创建分类目录失败：${ensured.error}`,
      };
    }
    lastDestCid = ensured.cid;

    // Batch rename all changed filenames in chunks of 40 (1 API call per 40 items)
    const toRename = grp.items
      .filter((x) => x.finalName !== x.file.name)
      .map((x) => ({ fid: x.file.fid, newName: x.finalName, oldName: x.file.name }));
    if (toRename.length > 0) {
      const rn = await batchRename115Real(
        params.cookie,
        toRename.map((x) => ({ fid: x.fid, newName: x.newName })),
        grp.parentCid
      );
      if (rn.ok) {
        for (const x of toRename) {
          renamedFiles.push({ oldName: x.oldName, newName: x.newName });
        }
      } else if (rn.rateLimited) {
        return {
          ok: false,
          receivedCount: videosToProcess.length,
          renamedFiles,
          strmGenerated,
          msg: rn.error || '115 触发频率保护，已暂停批量改名',
        };
      }
    }

    // Batch move all video + subtitle files in this season group
    const mv = await move115Real(
      params.cookie,
      grp.items.map((x) => x.file.fid),
      ensured.cid
    );
    if (!mv.ok && mv.rateLimited) {
      return {
        ok: false,
        receivedCount: videosToProcess.length,
        renamedFiles,
        strmGenerated,
        msg: mv.error || '115 触发频率保护，已暂停批量移动',
      };
    }

    // Optional: clean older lower-quality duplicates in the target folder (move to 115 Recycle Bin)
    if (params.upgradeDeleteOld) {
      const dedup = await clean115DuplicateEpisodesInFolderReal(params.cookie, ensured.cid, grp.mediaType);
      if (dedup.ok && dedup.removed > 0) {
        upgradedCleaned += dedup.removed;
      }
    }

    // 7. Automatically write .strm files + manifest entries pointing to CloudSub 302 accelerator
    if (params.strmConfig?.enable) {
      for (const { file: f, finalName, isVideo } of grp.items) {
        if (!isVideo || !f.pickCode) continue;
        const wr = writeStrmFile({
          strmRoot: params.strmConfig.dir,
          baseUrl: params.strmConfig.baseUrl,
          secret: params.strmConfig.secret,
          relativeSegments: grp.targetSegments,
          mediaFileName: finalName,
          pickCode: f.pickCode,
        });
        if (wr.ok) {
          strmGenerated += 1;
          if (wr.strmPath) {
            recordStrmManifestEntry({
              strmRoot: params.strmConfig.dir,
              strmPath: wr.strmPath,
              fid: f.fid,
              pickCode: f.pickCode,
              fileName: finalName,
            });
          }
        }
      }
    }
  }

  // Clean emptied wrapper folders bottom-up (batch delete; preserves non-empty companion folders!)
  const emptyWrapperFids: string[] = [];
  for (const dirFid of foldersToClean) {
    const checkEmpty = await list115FilesReal(params.cookie, dirFid, 5);
    if (checkEmpty.rateLimited) break;
    if (checkEmpty.ok && checkEmpty.items.length === 0) {
      emptyWrapperFids.push(dirFid);
    }
  }
  if (emptyWrapperFids.length > 0) {
    await delete115Real(params.cookie, emptyWrapperFids);
  }

  const extras: string[] = [];
  if (subtitleCount > 0) extras.push(`附带字幕 ${subtitleCount} 个`);
  if (routedOtherCount > 0) extras.push(`分流至其他已订阅剧集 ${routedOtherCount} 个`);
  if (excludedVideoFids.length > 0) {
    extras.push(
      `剔除非订阅无关剧 ${excludedVideoFids.length} 个${ownership.excludedFolders.length ? `（${ownership.excludedFolders.slice(0, 3).join('、')}）` : ''}`
    );
  }
  if (discoveredSeries.length > 0) {
    extras.push(
      `发现同系列/衍生作品 ${discoveredSeries.map((d) => `《${d.cleanedTitle}》`).join('、')} 已留存暂存区待确认订阅`
    );
  }
  if (strmGenerated > 0) extras.push(`生成 ${strmGenerated} 个 302 STRM`);
  if (upgradedCleaned > 0) extras.push(`洗版移入回收站旧版 ${upgradedCleaned} 个`);
  const extraStr = extras.length > 0 ? `（${extras.join('，')}）` : '';

  if (archivedVideoCount === 0 && excludedVideoFids.length > 0 && discoveredSeries.length === 0) {
    return {
      ok: false,
      receivedCount: 0,
      renamedFiles,
      strmGenerated: 0,
      upgradedCleaned: 0,
      excludedCount: excludedVideoFids.length,
      routedOtherCount: 0,
      discoveredSeries,
      msg: `分享内 ${excludedVideoFids.length} 个视频均与当前「${cls.category}」订阅类型/年份不符，已自动移入 115 回收站防止错入库`,
    };
  }

  return {
    ok: true,
    receivedCount: archivedVideoCount,
    renamedFiles,
    strmGenerated,
    upgradedCleaned,
    excludedCount: excludedVideoFids.length,
    routedOtherCount,
    discoveredSeries,
    finalCid: lastDestCid,
    msg: `115 真实转存完成：解包并批量归档 ${archivedVideoCount} 个视频（规范改名 ${renamedFiles.length} 个）至「${catRootName}/${cls.subCategory}/${showDirName}」${extraStr}`,
  };
}

/**
 * Real Staging Area Batch Archive (存量一键归档):
 * Recursively scans stagingCid, matches videos against subscriptions (or TMDB fallback),
 * previews on dry=true, or batch renames, moves, cleans lower-quality dupes, and writes .strm on dry=false.
 */
export async function archive115StagingReal(params: {
  cookie: string;
  stagingCid: string;
  libraryRootCid: string;
  subs: Subscription[];
  categoryDirs: { movie: string; tv: string; anime: string; documentary: string };
  tmdbBase?: string;
  tmdbApiKey?: string;
  customReplaceRules?: Array<[string, string]>;
  upgradeDeleteOld?: boolean;
  dry: boolean;
  strmConfig?: {
    enable: boolean;
    dir: string;
    baseUrl: string;
    secret: string;
  };
}): Promise<{
  ok: boolean;
  dry: boolean;
  scannedVideos: number;
  matchedCount: number;
  archivedCount: number;
  unmatchedCount: number;
  strmGenerated: number;
  preview: Array<{ fileName: string; targetPath: string; finalName: string; matchedBy: string }>;
  msg: string;
}> {
  if (!params.cookie.trim()) {
    return {
      ok: false,
      dry: params.dry,
      scannedVideos: 0,
      matchedCount: 0,
      archivedCount: 0,
      unmatchedCount: 0,
      strmGenerated: 0,
      preview: [],
      msg: '未登录 115 网盘，请先在「网盘与分类路径」扫码登录 115',
    };
  }

  interface StagedEntry {
    file: P115FileEntry;
    parentCid: string;
    parentHint: string;
  }
  const videos: StagedEntry[] = [];
  const subtitles: StagedEntry[] = [];
  const foldersToClean: string[] = [];
  let rateLimitErr = '';

  const scan = async (cid: string, hint: string, depth: number) => {
    if (rateLimitErr || depth > 4 || videos.length >= 160) return;
    const listed = await list115AllFilesReal(params.cookie, cid, 400);
    if (listed.rateLimited) {
      rateLimitErr = listed.error || '115 触发频率保护';
      return;
    }
    if (!listed.ok) return;
    for (const item of listed.items) {
      if (rateLimitErr || videos.length >= 160) break;
      if (item.isDir) {
        await scan(item.fid, [hint, item.name].filter(Boolean).join(' '), depth + 1);
        foldersToClean.push(item.fid);
      } else if (VIDEO_EXT_RE.test(item.name)) {
        videos.push({ file: item, parentCid: cid, parentHint: hint });
      } else if (SUBTITLE_EXT_RE.test(item.name)) {
        subtitles.push({ file: item, parentCid: cid, parentHint: hint });
      }
    }
  };

  await scan(params.stagingCid || '0', '', 0);
  if (rateLimitErr && videos.length === 0) {
    return {
      ok: false,
      dry: params.dry,
      scannedVideos: 0,
      matchedCount: 0,
      archivedCount: 0,
      unmatchedCount: 0,
      strmGenerated: 0,
      preview: [],
      msg: rateLimitErr,
    };
  }

  if (videos.length === 0) {
    return {
      ok: true,
      dry: params.dry,
      scannedVideos: 0,
      matchedCount: 0,
      archivedCount: 0,
      unmatchedCount: 0,
      strmGenerated: 0,
      preview: [],
      msg: '115 暂存目录中未检出待整理视频文件',
    };
  }

  const tmdbCache = new Map<string, RankingItem | null>();
  const lookupTmdbByQuery = async (rawHint: string): Promise<RankingItem | null> => {
    if (!params.tmdbApiKey?.trim()) return null;
    const cleaned = cleanTitleForDiscovery(rawHint, params.customReplaceRules).slice(0, 32);
    if (!cleaned || cleaned.length < 2) return null;
    if (tmdbCache.has(cleaned)) return tmdbCache.get(cleaned) || null;
    const res = await searchTmdb({
      base: params.tmdbBase || 'https://api.themoviedb.org/3',
      apiKey: params.tmdbApiKey,
      kw: cleaned,
      kind: 'multi',
    });
    const hit = res.ok && res.items.length > 0 ? res.items[0] : null;
    tmdbCache.set(cleaned, hit);
    return hit;
  };

  interface PlannedGroup {
    targetSegments: string[];
    parentCid: string;
    mediaType: MediaType;
    items: Array<{ file: P115FileEntry; finalName: string; isVideo: boolean }>;
  }
  const groupMap = new Map<string, PlannedGroup>();
  const preview: Array<{ fileName: string; targetPath: string; finalName: string; matchedBy: string }> = [];
  const videoRefs: Array<{
    parentCid: string;
    origStem: string;
    epKey: string | null;
    finalStem: string;
    groupKey: string;
  }> = [];

  let matchedCount = 0;
  let unmatchedCount = 0;

  for (const entry of videos) {
    const ext = entry.file.name.match(/(\.[A-Za-z0-9]{2,5})$/)?.[1] || '.mkv';
    const evalNote = entry.parentHint ? `${entry.parentHint} ${entry.file.name}` : entry.file.name;

    let bestSub: Subscription | null = null;
    let bestEval: ReturnType<typeof evaluateMatchAndNaming> | null = null;

    for (const sub of params.subs) {
      const ev = evaluateMatchAndNaming({
        subTitle: sub.official || sub.title,
        alias: sub.alias,
        subYear: sub.year,
        tmdbId: sub.tmdb_id,
        mediaType: sub.media_type,
        genres: sub.genres,
        region: sub.region,
        categoryOverride: sub.category_override,
        overview: sub.overview,
        categoryDirs: params.categoryDirs,
        note: evalNote,
        fileNameOnly: entry.file.name,
        seasonMap: sub.season_map,
        ext: ext.replace(/^\./, ''),
        customReplaceRules: params.customReplaceRules,
      });
      if (ev.verdict !== 'rejected' && ev.score >= 0.65 && (!bestEval || ev.score > bestEval.score)) {
        bestSub = sub;
        bestEval = ev;
      }
    }

    let matchedBy = '';
    let targetMediaType: MediaType = 'tv';
    let targetSegments: string[] = [];
    let finalName = entry.file.name;

    if (bestSub && bestEval) {
      matchedBy = `订阅 #${bestSub.id}`;
      targetMediaType = bestSub.media_type;
      const cls = classifyMediaCategory({
        mediaType: bestSub.media_type,
        genres: bestSub.genres,
        region: bestSub.region,
        categoryDirs: params.categoryDirs,
        categoryOverride: bestSub.category_override,
        title: bestSub.official || bestSub.title,
        alias: bestSub.alias,
        overview: bestSub.overview,
      });
      const title = bestSub.official || bestSub.title;
      const showDir = `${title}${bestSub.year ? ` (${bestSub.year})` : ''}${bestSub.tmdb_id ? ` {tmdb-${bestSub.tmdb_id}}` : ''}`;
      targetSegments = [cls.categoryFolder, cls.subCategory, showDir];
      if (bestEval.season_dir) targetSegments.push(bestEval.season_dir);
      finalName = bestEval.formatted_file;
    } else {
      const tmdbHit = await lookupTmdbByQuery(entry.parentHint || entry.file.name);
      if (tmdbHit) {
        const ev = evaluateMatchAndNaming({
          subTitle: tmdbHit.title,
          alias: tmdbHit.original_title || '',
          subYear: tmdbHit.year,
          tmdbId: tmdbHit.tmdb_id,
          mediaType: tmdbHit.media_type,
          genres: tmdbHit.genres,
          region: tmdbHit.region,
          overview: tmdbHit.overview,
          categoryDirs: params.categoryDirs,
          note: evalNote,
          fileNameOnly: entry.file.name,
          seasonMap: tmdbHit.season_map,
          ext: ext.replace(/^\./, ''),
          customReplaceRules: params.customReplaceRules,
        });
        matchedBy = `TMDB #${tmdbHit.tmdb_id}`;
        targetMediaType = tmdbHit.media_type;
        const cls = classifyMediaCategory({
          mediaType: tmdbHit.media_type,
          genres: tmdbHit.genres,
          region: tmdbHit.region,
          categoryDirs: params.categoryDirs,
          title: tmdbHit.title,
          alias: tmdbHit.original_title,
          overview: tmdbHit.overview,
        });
        const showDir = `${tmdbHit.title}${tmdbHit.year ? ` (${tmdbHit.year})` : ''} {tmdb-${tmdbHit.tmdb_id}}`;
        targetSegments = [cls.categoryFolder, cls.subCategory, showDir];
        if (ev.season_dir) targetSegments.push(ev.season_dir);
        finalName = ev.formatted_file;
      }
    }

    if (targetSegments.length === 0) {
      unmatchedCount += 1;
      continue;
    }

    matchedCount += 1;
    const key = `${entry.parentCid}::${targetSegments.join('/')}`;
    let grp = groupMap.get(key);
    if (!grp) {
      grp = { targetSegments, parentCid: entry.parentCid, mediaType: targetMediaType, items: [] };
      groupMap.set(key, grp);
    }
    grp.items.push({ file: entry.file, finalName, isVideo: true });
    if (preview.length < 30) {
      preview.push({
        fileName: entry.file.name,
        targetPath: targetSegments.join('/'),
        finalName,
        matchedBy,
      });
    }
    videoRefs.push({
      parentCid: entry.parentCid,
      origStem: entry.file.name.replace(VIDEO_EXT_RE, '').toLowerCase(),
      epKey: extractEpisodeKeyFromFile(finalName, targetMediaType),
      finalStem: finalName.replace(/\.[A-Za-z0-9]{2,5}$/, ''),
      groupKey: key,
    });
  }

  // Pair companion subtitles
  for (const sub of subtitles) {
    const { stem: subStemRaw, suffix } = extractSubtitleLangAndExt(sub.file.name);
    const subStem = subStemRaw.toLowerCase();
    const siblings = videoRefs.filter((v) => v.parentCid === sub.parentCid);
    const matched =
      siblings.find((v) => v.origStem === subStem || subStem.startsWith(`${v.origStem}.`)) ||
      (siblings.length === 1 ? siblings[0] : undefined);
    if (!matched) continue;
    const grp = groupMap.get(matched.groupKey);
    if (!grp) continue;
    grp.items.push({ file: sub.file, finalName: `${matched.finalStem}${suffix}`, isVideo: false });
  }

  if (params.dry) {
    return {
      ok: true,
      dry: true,
      scannedVideos: videos.length,
      matchedCount,
      archivedCount: 0,
      unmatchedCount,
      strmGenerated: 0,
      preview,
      msg: `演练扫描完成：暂存区共 ${videos.length} 个视频，成功匹配 ${matchedCount} 个（未识别 ${unmatchedCount} 个保留原位）`,
    };
  }

  let archivedCount = 0;
  let strmGenerated = 0;
  let upgradedCleaned = 0;

  for (const grp of groupMap.values()) {
    const ensured = await ensure115PathReal(params.cookie, params.libraryRootCid, grp.targetSegments);
    if (!ensured.ok || !ensured.cid) continue;

    const toRename = grp.items
      .filter((x) => x.finalName !== x.file.name)
      .map((x) => ({ fid: x.file.fid, newName: x.finalName }));
    if (toRename.length > 0) {
      const rn = await batchRename115Real(params.cookie, toRename, grp.parentCid);
      if (rn.rateLimited) {
        rateLimitErr = rn.error || '115 触发频率保护';
        break;
      }
    }

    const mv = await move115Real(
      params.cookie,
      grp.items.map((x) => x.file.fid),
      ensured.cid
    );
    if (!mv.ok) {
      if (mv.rateLimited) {
        rateLimitErr = mv.error || '115 触发频率保护';
        break;
      }
      continue;
    }

    const movedVideos = grp.items.filter((x) => x.isVideo);
    archivedCount += movedVideos.length;

    if (params.upgradeDeleteOld) {
      const dedup = await clean115DuplicateEpisodesInFolderReal(params.cookie, ensured.cid, grp.mediaType);
      if (dedup.ok && dedup.removed > 0) upgradedCleaned += dedup.removed;
    }

    if (params.strmConfig?.enable) {
      for (const item of movedVideos) {
        if (!item.file.pickCode) continue;
        const wr = writeStrmFile({
          strmRoot: params.strmConfig.dir,
          baseUrl: params.strmConfig.baseUrl,
          secret: params.strmConfig.secret,
          relativeSegments: grp.targetSegments,
          mediaFileName: item.finalName,
          pickCode: item.file.pickCode,
        });
        if (wr.ok) {
          strmGenerated += 1;
          if (wr.strmPath) {
            recordStrmManifestEntry({
              strmRoot: params.strmConfig.dir,
              strmPath: wr.strmPath,
              fid: item.file.fid,
              pickCode: item.file.pickCode,
              fileName: item.finalName,
            });
          }
        }
      }
    }
  }

  // Clean emptied staging folders bottom-up
  const emptyFids: string[] = [];
  for (const dirFid of foldersToClean) {
    if (rateLimitErr) break;
    const chk = await list115FilesReal(params.cookie, dirFid, 5);
    if (chk.rateLimited) break;
    if (chk.ok && chk.items.length === 0) emptyFids.push(dirFid);
  }
  if (emptyFids.length > 0) {
    await delete115Real(params.cookie, emptyFids);
  }

  const extras: string[] = [];
  if (strmGenerated > 0) extras.push(`生成 ${strmGenerated} 个 STRM`);
  if (upgradedCleaned > 0) extras.push(`清理旧画质 ${upgradedCleaned} 个`);
  if (unmatchedCount > 0) extras.push(`未识别保留 ${unmatchedCount} 个`);
  if (rateLimitErr) extras.push(`中途触发限流保护：${rateLimitErr}`);
  const extraStr = extras.length > 0 ? `（${extras.join('，')}）` : '';

  return {
    ok: !rateLimitErr || archivedCount > 0,
    dry: false,
    scannedVideos: videos.length,
    matchedCount,
    archivedCount,
    unmatchedCount,
    strmGenerated,
    preview,
    msg: `存量归档完成：扫描 ${videos.length} 个视频，成功归档 ${archivedCount} 个${extraStr}`,
  };
}

/**
 * Recursively merges duplicate "(1)" / "（1）" folders under 115 media library root
 * back into their canonical sibling folder (e.g. "剑来 (2024) {tmdb-...}(1)" -> "剑来 (2024) {tmdb-...}").
 */
export async function merge115DuplicateFoldersReal(
  cookie: string,
  libraryRootCid: string
): Promise<{
  ok: boolean;
  mergedFolders: number;
  movedItems: number;
  renamedOrphans: number;
  msg: string;
}> {
  if (!cookie.trim()) {
    return { ok: false, mergedFolders: 0, movedItems: 0, renamedOrphans: 0, msg: '未登录 115 网盘' };
  }

  let mergedFolders = 0;
  let movedItems = 0;
  let renamedOrphans = 0;
  let rateLimitErr = '';

  const mergeFolderInto = async (srcCid: string, dstCid: string, depth: number): Promise<void> => {
    if (rateLimitErr || depth > 4 || srcCid === dstCid) return;
    const srcList = await list115AllFilesReal(cookie, srcCid, 500);
    if (srcList.rateLimited) {
      rateLimitErr = srcList.error || '115 触发频率保护';
      return;
    }
    const dstList = await list115AllFilesReal(cookie, dstCid, 500);
    if (dstList.rateLimited) {
      rateLimitErr = dstList.error || '115 触发频率保护';
      return;
    }
    if (!srcList.ok || !dstList.ok) return;

    const dstDirs = dstList.items.filter((x) => x.isDir);
    const dstFileNames = new Set(
      dstList.items.filter((x) => !x.isDir).map((x) => x.name.trim().toLowerCase())
    );

    const filesToMove: string[] = [];
    for (const item of srcList.items) {
      if (rateLimitErr) return;
      if (item.isDir) {
        const cleanDirName = stripDuplicateSuffix(item.name).base;
        const matchDstDir = findMatching115Dir(dstDirs, cleanDirName);
        if (matchDstDir) {
          await mergeFolderInto(item.fid, matchDstDir.fid, depth + 1);
          if (rateLimitErr) return;
          const check = await list115FilesReal(cookie, item.fid, 5);
          if (check.rateLimited) {
            rateLimitErr = check.error || '115 触发频率保护';
            return;
          }
          if (check.ok && check.items.length === 0) {
            await delete115Real(cookie, [item.fid]);
          }
        } else {
          if (cleanDirName !== item.name) {
            const rn = await rename115Real(cookie, item.fid, cleanDirName, srcCid);
            if (rn.rateLimited) {
              rateLimitErr = rn.error || '115 触发频率保护';
              return;
            }
          }
          const mv = await move115Real(cookie, [item.fid], dstCid);
          if (mv.rateLimited) {
            rateLimitErr = mv.error || '115 触发频率保护';
            return;
          }
          if (mv.ok) movedItems += 1;
        }
      } else {
        if (!dstFileNames.has(item.name.trim().toLowerCase())) {
          filesToMove.push(item.fid);
        }
      }
    }

    if (filesToMove.length > 0 && !rateLimitErr) {
      const mv = await move115Real(cookie, filesToMove, dstCid);
      if (mv.rateLimited) {
        rateLimitErr = mv.error || '115 触发频率保护';
        return;
      }
      if (mv.ok) movedItems += filesToMove.length;
    }
  };

  const scanLevel = async (parentCid: string, depth: number): Promise<void> => {
    if (rateLimitErr || depth > 3) return;
    const listed = await list115AllFilesReal(cookie, parentCid, 800);
    if (listed.rateLimited) {
      rateLimitErr = listed.error || '115 触发频率保护';
      return;
    }
    if (!listed.ok) return;

    const dirs = listed.items.filter((x) => x.isDir);
    const deletedCids = new Set<string>();

    for (const d of dirs) {
      if (rateLimitErr) return;
      const { base, isDup } = stripDuplicateSuffix(d.name);
      if (!isDup) continue;

      const canonical = findMatching115Dir(
        dirs.filter((x) => x.fid !== d.fid && !deletedCids.has(x.fid) && !stripDuplicateSuffix(x.name).isDup),
        base
      );

      if (canonical) {
        await mergeFolderInto(d.fid, canonical.fid, 0);
        if (rateLimitErr) return;
        const remain = await list115FilesReal(cookie, d.fid, 5);
        if (remain.rateLimited) {
          rateLimitErr = remain.error || '115 触发频率保护';
          return;
        }
        if (remain.ok && remain.items.length === 0) {
          await delete115Real(cookie, [d.fid]);
          deletedCids.add(d.fid);
        }
        mergedFolders += 1;
      } else {
        const rn = await rename115Real(cookie, d.fid, base, parentCid);
        if (rn.rateLimited) {
          rateLimitErr = rn.error || '115 触发频率保护';
          return;
        }
        if (rn.ok) renamedOrphans += 1;
      }
    }

    for (const d of dirs) {
      if (rateLimitErr) return;
      if (deletedCids.has(d.fid)) continue;
      await scanLevel(d.fid, depth + 1);
    }
  };

  await scanLevel(libraryRootCid || '0', 0);
  clear115DirCache();

  if (rateLimitErr) {
    return {
      ok: false,
      mergedFolders,
      movedItems,
      renamedOrphans,
      msg: `${rateLimitErr}（暂停前已合并 ${mergedFolders} 个目录，迁移 ${movedItems} 项）`,
    };
  }
  if (mergedFolders === 0 && renamedOrphans === 0) {
    return {
      ok: true,
      mergedFolders: 0,
      movedItems: 0,
      renamedOrphans: 0,
      msg: '115 媒体库扫描完成，未发现带 (1) 后缀的重复目录',
    };
  }
  return {
    ok: true,
    mergedFolders,
    movedItems,
    renamedOrphans,
    msg: `已合并 ${mergedFolders} 个重复 (1) 目录（迁移 ${movedItems} 项），修正 ${renamedOrphans} 个孤立后缀目录`,
  };
}

export async function clean115EmptyDirsReal(
  cookie: string,
  stagingCid: string
): Promise<{ ok: boolean; removed: number; msg: string }> {
  const listed = await list115AllFilesReal(cookie, stagingCid, 400);
  if (!listed.ok) return { ok: false, removed: 0, msg: listed.error || '读取目录失败' };
  const emptyFids: string[] = [];
  for (const item of listed.items) {
    if (!item.isDir) continue;
    await sleep(300);
    const sub = await list115FilesReal(cookie, item.fid, 5);
    if (sub.ok && sub.items.length === 0) {
      emptyFids.push(item.fid);
    }
  }
  if (emptyFids.length === 0) {
    return { ok: true, removed: 0, msg: '115 暂存目录干净，未发现空文件夹' };
  }
  const del = await delete115Real(cookie, emptyFids);
  if (!del.ok) {
    return { ok: false, removed: 0, msg: `清理空目录失败：${del.error}` };
  }
  return { ok: true, removed: emptyFids.length, msg: `已清理 115 暂存区 ${emptyFids.length} 个空文件夹` };
}

/**
 * 115 Daily Points Check-in (115 每日积分签到)
 * Uses official 115 app points_sign endpoint:
 *   POST https://proapi.115.com/{app}/2.0/user/points_sign
 *   token = SHA1("${userId}-Points_Sign@#115-${t}")
 */
export async function checkin115Real(
  cookie: string,
  loginApp = ''
): Promise<{
  ok: boolean;
  alreadyChecked?: boolean;
  points?: number;
  continuousDays?: number;
  msg: string;
}> {
  const cleanCookie = cookie.trim();
  if (!cleanCookie) {
    return { ok: false, msg: '尚未登录 115 网盘，请先扫码登录' };
  }

  // Extract userId from UID=<id>_... cookie or fallback to uploadinfo
  let userId = cleanCookie.match(/(?:^|;\s*)UID=(\d+)/i)?.[1] || '';
  if (!userId) {
    try {
      const uRes = await fetch('https://proapi.115.com/app/uploadinfo', {
        headers: { Cookie: cleanCookie, 'User-Agent': UA_115, Referer: 'https://115.com/' },
        signal: AbortSignal.timeout(15000),
      });
      const uJson = (await uRes.json().catch(() => null)) as { user_id?: string | number } | null;
      if (uJson?.user_id) userId = String(uJson.user_id);
    } catch {
      // ignore
    }
  }
  if (!userId) {
    return { ok: false, msg: '无法识别 115 用户 UID，请重新扫码登录 115' };
  }

  // Build ordered app channel list (115 points_sign rejects pure "web" cookies)
  const preferred = loginApp.trim().toLowerCase();
  const appCandidates = Array.from(
    new Set(
      [
        preferred && preferred !== 'web' && preferred !== 'manual' ? preferred : '',
        'android',
        'ios',
        'ipad',
        'alipaymini',
      ].filter(Boolean)
    )
  );

  let lastErr = '签到接口未返回有效结果';

  for (const app of appCandidates) {
    const t = Math.floor(Date.now() / 1000);
    const token = crypto
      .createHash('sha1')
      .update(`${userId}-Points_Sign@#115-${t}`, 'ascii')
      .digest('hex');

    try {
      const res = await fetch(`https://proapi.115.com/${encodeURIComponent(app)}/2.0/user/points_sign`, {
        method: 'POST',
        headers: {
          Cookie: cleanCookie,
          'User-Agent': UA_115,
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://115.com/',
        },
        body: new URLSearchParams({ token, token_time: String(t) }),
        signal: AbortSignal.timeout(15000),
      });
      const json = (await res.json().catch(() => null)) as {
        state?: boolean;
        errno?: number;
        code?: number;
        error?: string;
        message?: string;
        data?: {
          points?: number;
          score?: number;
          balance?: number;
          continuous_days?: number;
          sign_days?: number;
          add_points?: number;
          reward?: number;
          is_sign?: number | boolean;
        };
      } | null;

      if (!json) continue;

      const errText = String(json.error || json.message || '');
      const already =
        /已签到|重复签到|signed/i.test(errText) ||
        Boolean(json.data?.is_sign) ||
        Number(json.errno) === 10001;

      if (json.state || already) {
        // Optionally fetch total points balance
        let balance = Number(json.data?.balance ?? json.data?.points ?? json.data?.score ?? 0);
        const continuous = Number(json.data?.continuous_days ?? json.data?.sign_days ?? 0);
        const reward = Number(json.data?.add_points ?? json.data?.reward ?? 0);

        if (!balance) {
          try {
            const balRes = await fetch(
              `https://points.115.com/api/1.0/${encodeURIComponent(app)}/1.0/user/balance`,
              {
                headers: { Cookie: cleanCookie, 'User-Agent': UA_115, Referer: 'https://115.com/' },
                signal: AbortSignal.timeout(10000),
              }
            );
            const balJson = (await balRes.json().catch(() => null)) as {
              data?: { balance?: number; points?: number };
              balance?: number;
            } | null;
            balance = Number(balJson?.data?.balance ?? balJson?.data?.points ?? balJson?.balance ?? 0);
          } catch {
            // Optional balance query
          }
        }

        const parts = [already ? '115 今日已签到' : '115 每日签到成功'];
        if (reward > 0) parts.push(`获得 +${reward} 积分`);
        if (continuous > 0) parts.push(`连续 ${continuous} 天`);
        if (balance > 0) parts.push(`当前总积分 ${balance}`);
        return {
          ok: true,
          alreadyChecked: already,
          points: balance || undefined,
          continuousDays: continuous || undefined,
          msg: parts.join(' · '),
        };
      }

      lastErr = errText || `errno=${json.errno ?? json.code ?? 'unknown'}`;
      // If login/cookie rejected, no need to retry other channels
      if (/登录|cookie|token|990001|990002/i.test(lastErr)) {
        break;
      }
    } catch (err) {
      lastErr = (err as Error).message;
    }
  }

  const webHint =
    preferred === 'web'
      ? '（提示：115 网页端 Cookie 不支持积分签到，建议在扫码登录处改用「支付宝小程序 / 电视端 / 平板 / 手机端」重新扫码）'
      : '';
  return {
    ok: false,
    msg: `115 签到失败：${lastErr}${webHint}`,
  };
}

// ============================================================================
// 4. Aliyunpan Global Rate Limiter, Real Token Refresh & Directory Browser
// ============================================================================
const ALI_MIN_GAP_MS = 450;
const ALI_JITTER_MS = 180;
let aliQueueChain: Promise<void> = Promise.resolve();
let aliLastReqAt = 0;
let aliBackoffUntil = 0;
let aliRiskHits = 0;

const ALI_RISK_CODES = new Set([
  'TooManyRequests',
  'TooManyRequest',
  'RateLimitExceeded',
  'RequestLimitExceeded',
  'UserRequestLimitExceeded',
  'ShareLinkTooManyRequests',
  'AccountRateLimit',
  'ExceedRateLimit',
  'ForbiddenFileInTheSameTime',
]);
const ALI_RISK_MSG_RE = /too\s*many|rate\s*limit|频繁|限流|风控|请求过多|操作过于频繁|请稍后再试/i;

type AliAlertKind = 'risk_backoff' | 'auth_expired';
let aliAlertHook: ((kind: AliAlertKind, detail: string) => void) | null = null;

export function setAliAlertHook(fn: (kind: AliAlertKind, detail: string) => void): void {
  aliAlertHook = fn;
}

function emitAliAlert(kind: AliAlertKind, detail: string): void {
  try {
    aliAlertHook?.(kind, detail);
  } catch {
    // ignore alert listener failure
  }
}

export function getAliRateLimitState(): { backoffRemainingSec: number; riskHits: number } {
  const rem = Math.max(0, Math.ceil((aliBackoffUntil - Date.now()) / 1000));
  return { backoffRemainingSec: rem, riskHits: aliRiskHits };
}

export function resetAliRateLimitState(): void {
  aliLastReqAt = 0;
  aliBackoffUntil = 0;
  aliRiskHits = 0;
}

function triggerAliRiskBackoff(
  reason: string,
  retryAfterSec?: number
): { ok: false; rateLimited: true; error: string } {
  aliRiskHits = Math.min(4, aliRiskHits + 1);
  const baseSec = aliRiskHits === 1 ? 60 : aliRiskHits === 2 ? 180 : 600;
  const headerSec =
    retryAfterSec && Number.isFinite(retryAfterSec) && retryAfterSec > 0
      ? Math.min(900, Math.ceil(retryAfterSec))
      : 0;
  const cooldownSec = Math.max(baseSec, headerSec);
  aliBackoffUntil = Date.now() + cooldownSec * 1000;
  const msg = `阿里云盘触发风控/限流保护（${reason}），已自动暂停阿里云盘请求 ${cooldownSec} 秒以防封禁`;
  emitAliAlert('risk_backoff', msg);
  return {
    ok: false,
    rateLimited: true,
    error: msg,
  };
}

export async function aliFetchJsonGuarded<T extends Record<string, unknown>>(
  url: string,
  init: RequestInit,
  opts?: { minGapMs?: number }
): Promise<{ ok: true; status: number; json: T | null } | { ok: false; rateLimited?: boolean; error: string }> {
  const nowCheck = Date.now();
  if (nowCheck < aliBackoffUntil) {
    const remSec = Math.max(1, Math.ceil((aliBackoffUntil - nowCheck) / 1000));
    return {
      ok: false,
      rateLimited: true,
      error: `阿里云盘频率保护冷却中（剩余 ${remSec} 秒），已跳过本次请求以防触发限流`,
    };
  }

  const gap = Math.max(200, opts?.minGapMs ?? ALI_MIN_GAP_MS);
  const waitSlot = aliQueueChain.then(async () => {
    const now = Date.now();
    const jitter = Math.floor(Math.random() * ALI_JITTER_MS);
    const waitMs = aliLastReqAt + gap + jitter - now;
    if (waitMs > 0) {
      await sleep(waitMs);
    }
    aliLastReqAt = Date.now();
  });
  aliQueueChain = waitSlot.catch(() => {});
  await waitSlot;

  // Re-check backoff after waiting in queue in case an earlier queued call tripped risk control
  if (Date.now() < aliBackoffUntil) {
    const remSec = Math.max(1, Math.ceil((aliBackoffUntil - Date.now()) / 1000));
    return {
      ok: false,
      rateLimited: true,
      error: `阿里云盘频率保护冷却中（剩余 ${remSec} 秒），已自动中止后续请求`,
    };
  }

  try {
    const res = await fetch(url, init);
    if (res.status === 429 || res.status === 405 || res.status === 503) {
      const retryAfterRaw = res.headers.get('retry-after');
      const retryAfterNum = retryAfterRaw ? Number(retryAfterRaw) : NaN;
      return triggerAliRiskBackoff(`HTTP ${res.status}`, Number.isFinite(retryAfterNum) ? retryAfterNum : undefined);
    }

    const json = res.status === 204 ? null : ((await res.json().catch(() => null)) as T | null);
    if (!res.ok && json) {
      const code = String(json.code ?? '');
      const message = String(json.message ?? json.error ?? '');
      if (ALI_RISK_CODES.has(code) || ALI_RISK_MSG_RE.test(code) || ALI_RISK_MSG_RE.test(message)) {
        return triggerAliRiskBackoff(message || code || `HTTP ${res.status}`);
      }
    }

    if (res.ok || res.status === 204 || res.status === 202) {
      aliRiskHits = 0;
    }
    return { ok: true, status: res.status, json };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

const aliTokenCache: {
  rtHash: string;
  accessToken: string;
  driveId: string;
  userId: string;
  deviceId: string;
  nickName: string;
  expAt: number;
} = {
  rtHash: '',
  accessToken: '',
  driveId: '',
  userId: '',
  deviceId: '',
  nickName: '',
  expAt: 0,
};

export async function refreshAliTokenReal(
  refreshToken: string,
  onRotatedToken?: (newRt: string) => void
): Promise<{
  ok: boolean;
  accessToken?: string;
  driveId?: string;
  userId?: string;
  deviceId?: string;
  nickName?: string;
  fatalAuth?: boolean;
  rateLimited?: boolean;
  msg: string;
}> {
  const rt = refreshToken.trim();
  if (!rt) return { ok: false, msg: '未配置阿里云盘 refresh_token' };

  const hash = crypto.createHash('sha1').update(rt).digest('hex');
  if (
    aliTokenCache.rtHash === hash &&
    aliTokenCache.accessToken &&
    aliTokenCache.userId &&
    Date.now() < aliTokenCache.expAt
  ) {
    return {
      ok: true,
      accessToken: aliTokenCache.accessToken,
      driveId: aliTokenCache.driveId,
      userId: aliTokenCache.userId,
      deviceId: aliTokenCache.deviceId,
      nickName: aliTokenCache.nickName,
      msg: `阿里云盘已登录：${aliTokenCache.nickName || '有效会话'}`,
    };
  }

  const req = await aliFetchJsonGuarded<{
    access_token?: string;
    refresh_token?: string;
    default_drive_id?: string;
    resource_drive_id?: string;
    user_id?: string;
    device_id?: string;
    nick_name?: string;
    user_name?: string;
    expires_in?: number;
    code?: string;
    message?: string;
  }>(
    'https://auth.aliyundrive.com/v2/account/token',
    {
      method: 'POST',
      headers: { 'User-Agent': UA_WEB, 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: rt }),
      signal: AbortSignal.timeout(15000),
    },
    { minGapMs: 500 }
  );

  if (!req.ok) {
    return {
      ok: false,
      fatalAuth: false,
      rateLimited: req.rateLimited,
      msg: req.error,
    };
  }

  const json = req.json;
  if (req.status < 200 || req.status >= 300 || !json?.access_token) {
    const code = String(json?.code || '');
    const fatal =
      req.status === 400 ||
      req.status === 401 ||
      code.includes('RefreshToken') ||
      code.includes('InvalidToken');
    const msg = json?.message || `阿里云盘刷新令牌失败 (HTTP ${req.status})`;
    if (fatal) {
      emitAliAlert('auth_expired', msg);
    }
    return {
      ok: false,
      fatalAuth: fatal,
      msg,
    };
  }

  const nextRt = json.refresh_token && json.refresh_token !== rt ? json.refresh_token : rt;
  if (nextRt !== rt && onRotatedToken) {
    onRotatedToken(nextRt);
  }

  const userId = String(json.user_id || '');
  const deviceId =
    String(json.device_id || '').trim() ||
    crypto
      .createHash('sha256')
      .update(`cloudsub-ali-dev:${userId || json.default_drive_id || nextRt.slice(0, 12)}`)
      .digest('hex')
      .slice(0, 24);

  aliTokenCache.rtHash = crypto.createHash('sha1').update(nextRt).digest('hex');
  aliTokenCache.accessToken = json.access_token;
  aliTokenCache.driveId = String(json.default_drive_id || json.resource_drive_id || '');
  aliTokenCache.userId = userId;
  aliTokenCache.deviceId = deviceId;
  aliTokenCache.nickName = String(json.nick_name || json.user_name || '');
  aliTokenCache.expAt = Date.now() + Math.max(600, Number(json.expires_in || 7200) - 300) * 1000;

  return {
    ok: true,
    accessToken: aliTokenCache.accessToken,
    driveId: aliTokenCache.driveId,
    userId: aliTokenCache.userId,
    deviceId: aliTokenCache.deviceId,
    nickName: aliTokenCache.nickName,
    msg: `阿里云盘已登录：${aliTokenCache.nickName || '已验证'}`,
  };
}

export async function listAliDirsReal(
  refreshToken: string,
  parentId: string,
  onRotatedToken?: (newRt: string) => void
): Promise<{ ok: boolean; dirs: CloudDirItem[]; rateLimited?: boolean; error?: string }> {
  const auth = await refreshAliTokenReal(refreshToken, onRotatedToken);
  if (!auth.ok || !auth.accessToken || !auth.driveId) {
    return { ok: false, dirs: [], rateLimited: auth.rateLimited, error: auth.msg };
  }

  const req = await aliFetchJsonGuarded<{
    items?: Array<{ file_id?: string; name?: string }>;
    message?: string;
  }>('https://api.alipan.com/adrive/v3/file/list', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': UA_WEB,
      Referer: 'https://www.alipan.com/',
      Origin: 'https://www.alipan.com',
    },
    body: JSON.stringify({
      drive_id: auth.driveId,
      parent_file_id: parentId || 'root',
      limit: 100,
      type: 'folder',
      order_by: 'name',
      order_direction: 'ASC',
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!req.ok) {
    return { ok: false, dirs: [], rateLimited: req.rateLimited, error: req.error };
  }
  if (req.status < 200 || req.status >= 300 || !req.json?.items) {
    return { ok: false, dirs: [], error: req.json?.message || `HTTP ${req.status}` };
  }
  return {
    ok: true,
    dirs: req.json.items.map((x) => ({
      cid: String(x.file_id || ''),
      name: String(x.name || ''),
      count: 0,
    })),
  };
}


// ============================================================================
// 5. Emby Real Media Library Reader & Auto Refresh Driver
// ============================================================================
async function getEmbyAdminUid(embyUrl: string, apiKey: string): Promise<string | null> {
  const base = embyUrl.trim().replace(/\/+$/, '');
  const res = await fetch(`${base}/emby/Users?api_key=${encodeURIComponent(apiKey)}`, {
    headers: { Accept: 'application/json', 'User-Agent': UA_WEB },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;
  const users = (await res.json().catch(() => [])) as Array<{
    Id?: string;
    Policy?: { IsAdministrator?: boolean };
  }>;
  const admin = users.find((u) => u.Policy?.IsAdministrator) || users[0];
  return admin?.Id || null;
}

export async function fetchEmbyLibraryReal(params: {
  embyUrl: string;
  apiKey: string;
}): Promise<{ ok: boolean; items: LibraryItem[]; error?: string }> {
  const base = (params.embyUrl || '').trim().replace(/\/+$/, '');
  const key = (params.apiKey || '').trim();
  if (!base || !key) {
    return { ok: false, items: [], error: '未配置 Emby 地址或 API Key' };
  }
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) return { ok: false, items: [], error: `Emby 地址无效：${chk.reason}` };

  try {
    const uid = await getEmbyAdminUid(base, key);
    if (!uid) {
      return { ok: false, items: [], error: '无法获取 Emby 管理员用户（请核对 Emby 地址与 API Key）' };
    }

    const qs = new URLSearchParams({
      api_key: key,
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Series',
      Fields: 'Path,ProductionYear,ProviderIds,Genres,ChildCount,RecursiveItemCount,DateCreated,MediaSources',
      SortBy: 'DateCreated',
      SortOrder: 'Descending',
      Limit: '500',
    });
    const res = await fetch(`${base}/emby/Users/${encodeURIComponent(uid)}/Items?${qs.toString()}`, {
      headers: { Accept: 'application/json', 'User-Agent': UA_WEB },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      return { ok: false, items: [], error: `Emby Items API HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      Items?: Array<{
        Id?: string;
        Name?: string;
        Type?: string;
        ProductionYear?: number;
        Path?: string;
        Genres?: string[];
        ProviderIds?: Record<string, string>;
        RecursiveItemCount?: number;
        ChildCount?: number;
        DateCreated?: string;
        MediaSources?: Array<{ Size?: number; Name?: string }>;
        ImageTags?: { Primary?: string };
      }>;
    };

    const out: LibraryItem[] = [];
    for (const raw of json.Items || []) {
      const id = String(raw.Id || '');
      if (!id) continue;
      const mediaType: MediaType = raw.Type === 'Movie' ? 'movie' : 'tv';
      const title = String(raw.Name || '').trim() || `Emby #${id}`;
      const tmdbId = Number(raw.ProviderIds?.Tmdb || raw.ProviderIds?.tmdb || 0);
      const genres = Array.isArray(raw.Genres) ? raw.Genres : [];
      const libPath = String(raw.Path || '');

      let region: MediaRegion = '其他';
      if (/华语|国产|中国|港台/i.test(libPath)) region = '华语';
      else if (/日韩|日本|韩国|日漫/i.test(libPath)) region = '日韩';
      else if (/欧美|美剧|海外/i.test(libPath)) region = '欧美';

      const cls = classifyMediaCategory({
        mediaType,
        genres,
        region,
        title,
        note: libPath,
      });

      const fileCount =
        mediaType === 'movie'
          ? 1
          : Math.max(1, Number(raw.RecursiveItemCount || raw.ChildCount || 1));
      const sourceName = raw.MediaSources?.[0]?.Name || libPath;
      const qualityParts: string[] = [];
      if (/4K|2160/i.test(sourceName)) qualityParts.push('4K');
      else if (/1080/i.test(sourceName)) qualityParts.push('1080P');
      if (/REMUX/i.test(sourceName)) qualityParts.push('REMUX');
      if (/DV|Dolby|杜比/i.test(sourceName)) qualityParts.push('Dolby Vision');
      else if (/HDR/i.test(sourceName)) qualityParts.push('HDR');
      if (qualityParts.length === 0) qualityParts.push('1080P · WEB-DL');

      const sizeBytes = Number(raw.MediaSources?.[0]?.Size || 0);
      const sizeGb = sizeBytes > 0 ? Number((sizeBytes / 1024 ** 3).toFixed(1)) : 0;
      const updatedAt = raw.DateCreated
        ? Math.floor(new Date(raw.DateCreated).getTime() / 1000) || Math.floor(Date.now() / 1000)
        : Math.floor(Date.now() / 1000);

      out.push({
        id: `emby_${id}`,
        tmdb_id: tmdbId,
        title,
        year: raw.ProductionYear ? String(raw.ProductionYear) : '',
        media_type: mediaType,
        category: cls.category,
        sub_category: cls.subCategory,
        poster: raw.ImageTags?.Primary ? `/api/emby/image/${encodeURIComponent(id)}` : '',
        library_path: libPath || `Emby/${cls.category}/${cls.subCategory}/${title}`,
        quality: qualityParts.join(' · '),
        have_eps: fileCount,
        total_eps: fileCount,
        special_eps: 0,
        file_count: fileCount,
        size_gb: sizeGb,
        emby_item_id: id,
        updated_at: updatedAt,
      });
    }

    return { ok: true, items: out };
  } catch (err) {
    return { ok: false, items: [], error: (err as Error).message };
  }
}

const embyAuthBackoff = {
  keySig: '',
  until: 0,
};

export async function triggerEmbyRefreshReal(params: {
  embyUrl: string;
  apiKey: string;
}): Promise<{ ok: boolean; skipped?: boolean; msg: string }> {
  const base = (params.embyUrl || '').trim().replace(/\/+$/, '');
  const key = (params.apiKey || '').trim();
  if (!base || !key) {
    return { ok: false, msg: '未配置 Emby 地址或 API Key' };
  }
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) return { ok: false, msg: `Emby 地址无效：${chk.reason}` };

  const keySig = crypto.createHash('sha1').update(`${base}|${key}`).digest('hex');
  if (embyAuthBackoff.keySig === keySig && Date.now() < embyAuthBackoff.until) {
    return {
      ok: false,
      skipped: true,
      msg: 'Emby 鉴权冷却中（最近返回 HTTP 401，请更新有效 API Key 后自动恢复）',
    };
  }

  try {
    const res = await fetch(`${base}/emby/Library/Refresh?api_key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'User-Agent': UA_WEB },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok || res.status === 204) {
      if (embyAuthBackoff.keySig === keySig) embyAuthBackoff.until = 0;
      return { ok: true, msg: '已向 Emby 发送全库增量刷新指令' };
    }
    if (res.status === 401) {
      embyAuthBackoff.keySig = keySig;
      embyAuthBackoff.until = Date.now() + 3 * 60 * 1000;
      return { ok: false, msg: 'Emby 刷新返回 HTTP 401（API Key 无效或 Emby 尚未初始化）' };
    }
    return { ok: false, msg: `Emby 刷新返回 HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, msg: (err as Error).message };
  }
}

export async function fetchEmbyViewsWithPostersReal(params: {
  embyUrl: string;
  apiKey: string;
  sortBy?: 'random' | 'latest' | 'rating';
}): Promise<{
  ok: boolean;
  views: Array<{
    id: string;
    name: string;
    collectionType: string;
    itemCount: number;
    currentCoverUrl: string;
    posters: Array<{
      id: string;
      title: string;
      year: string;
      posterUrl: string;
      backdropUrl?: string;
    }>;
  }>;
  error?: string;
}> {
  const base = (params.embyUrl || '').trim().replace(/\/+$/, '');
  const key = (params.apiKey || '').trim();
  if (!base || !key) {
    return { ok: false, views: [], error: '未配置 Emby 地址或 API Key' };
  }
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) return { ok: false, views: [], error: `Emby 地址无效：${chk.reason}` };

  try {
    const uid = await getEmbyAdminUid(base, key);
    if (!uid) {
      return { ok: false, views: [], error: '无法获取 Emby 管理员用户（请核对 Emby 地址与 API Key）' };
    }

    const viewsRes = await fetch(
      `${base}/emby/Users/${encodeURIComponent(uid)}/Views?api_key=${encodeURIComponent(key)}`,
      {
        headers: { Accept: 'application/json', 'User-Agent': UA_WEB },
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!viewsRes.ok) {
      return { ok: false, views: [], error: `Emby Views API HTTP ${viewsRes.status}` };
    }
    const viewsJson = (await viewsRes.json().catch(() => null)) as {
      Items?: Array<{
        Id?: string;
        Name?: string;
        CollectionType?: string;
        ImageTags?: { Primary?: string };
      }>;
    } | null;

    const rawViews = (viewsJson?.Items || []).filter((v) => {
      const ct = String(v.CollectionType || '').toLowerCase();
      return Boolean(v.Id && v.Name) && ct !== 'livetv' && ct !== 'playlists' && ct !== 'boxsets';
    });

    const sortParam =
      params.sortBy === 'latest'
        ? 'DateCreated'
        : params.sortBy === 'rating'
          ? 'CommunityRating'
          : 'Random';

    const out: Array<{
      id: string;
      name: string;
      collectionType: string;
      itemCount: number;
      currentCoverUrl: string;
      posters: Array<{
        id: string;
        title: string;
        year: string;
        posterUrl: string;
        backdropUrl?: string;
      }>;
    }> = [];

    for (const view of rawViews.slice(0, 16)) {
      const libId = String(view.Id || '');
      const libName = String(view.Name || '').trim();
      const collectionType = String(view.CollectionType || 'mixed').trim();
      const currentCoverUrl = view.ImageTags?.Primary
        ? `/api/emby/image/${encodeURIComponent(libId)}?type=Primary&maxWidth=720&tag=${encodeURIComponent(view.ImageTags.Primary)}`
        : '';

      const qs = new URLSearchParams({
        api_key: key,
        ParentId: libId,
        Recursive: 'true',
        IncludeItemTypes: 'Movie,Series',
        SortBy: sortParam,
        SortOrder: 'Descending',
        Limit: '14',
        Fields: 'ProductionYear',
        ImageTypes: 'Primary',
      });
      const itemsRes = await fetch(
        `${base}/emby/Users/${encodeURIComponent(uid)}/Items?${qs.toString()}`,
        {
          headers: { Accept: 'application/json', 'User-Agent': UA_WEB },
          signal: AbortSignal.timeout(15000),
        }
      ).catch(() => null);

      const itemsJson = itemsRes?.ok
        ? ((await itemsRes.json().catch(() => null)) as {
            TotalRecordCount?: number;
            Items?: Array<{
              Id?: string;
              Name?: string;
              ProductionYear?: number;
              ImageTags?: { Primary?: string };
              BackdropImageTags?: string[];
            }>;
          } | null)
        : null;

      const posters = (itemsJson?.Items || [])
        .filter((it) => Boolean(it.Id && it.ImageTags?.Primary))
        .slice(0, 12)
        .map((it) => {
          const itemId = String(it.Id || '');
          const hasBackdrop = Array.isArray(it.BackdropImageTags) && it.BackdropImageTags.length > 0;
          return {
            id: itemId,
            title: String(it.Name || '').trim() || '未命名影片',
            year: it.ProductionYear ? String(it.ProductionYear) : '',
            posterUrl: `/api/emby/image/${encodeURIComponent(itemId)}?type=Primary&maxWidth=520`,
            backdropUrl: hasBackdrop
              ? `/api/emby/image/${encodeURIComponent(itemId)}?type=Backdrop&maxWidth=1280`
              : undefined,
          };
        });

      out.push({
        id: libId,
        name: libName,
        collectionType,
        itemCount: Number(itemsJson?.TotalRecordCount ?? posters.length),
        currentCoverUrl,
        posters,
      });
    }

    return { ok: true, views: out };
  } catch (err) {
    return { ok: false, views: [], error: (err as Error).message };
  }
}

export async function uploadEmbyLibraryCoverReal(params: {
  embyUrl: string;
  apiKey: string;
  libraryId: string;
  imageBase64: string;
  mimeType?: string;
}): Promise<{ ok: boolean; msg: string }> {
  const base = (params.embyUrl || '').trim().replace(/\/+$/, '');
  const key = (params.apiKey || '').trim();
  const libId = (params.libraryId || '').trim();
  if (!base || !key) {
    return { ok: false, msg: '未配置 Emby 地址或 API Key，无法上传封面' };
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(libId)) {
    return { ok: false, msg: '无效的 Emby 媒体库 ID' };
  }
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) return { ok: false, msg: `Emby 地址无效：${chk.reason}` };

  const cleanMime = params.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const pureBase64 = params.imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').replace(/\s+/g, '');
  if (!pureBase64 || !/^[A-Za-z0-9+/=]+$/.test(pureBase64)) {
    return { ok: false, msg: '封面图像 Base64 数据格式无效' };
  }
  if (pureBase64.length > 10 * 1024 * 1024) {
    return { ok: false, msg: '封面图像过大（上限 7.5MB）' };
  }

  try {
    // Emby / Jellyfin image upload endpoint expects raw Base64 text with Content-Type: image/png or image/jpeg
    const res = await fetch(
      `${base}/emby/Items/${encodeURIComponent(libId)}/Images/Primary?api_key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': cleanMime,
          'User-Agent': UA_WEB,
        },
        body: pureBase64,
        signal: AbortSignal.timeout(25000),
      }
    );
    if (res.ok || res.status === 204) {
      return { ok: true, msg: '封面已成功上传至 Emby 媒体库并即时生效' };
    }
    const errText = (await res.text().catch(() => '')).slice(0, 160);
    return { ok: false, msg: `Emby 封面上传失败 (HTTP ${res.status}${errText ? `: ${errText}` : ''})` };
  } catch (err) {
    return { ok: false, msg: (err as Error).message };
  }
}

// ============================================================================
// 6. OpenAI-Compatible LLM Driver
// ============================================================================
export async function callLlmReal(params: {
  base: string;
  model: string;
  apiKey: string;
  prompt: string;
}): Promise<{ ok: boolean; reply: string }> {
  const cleanBase = (params.base || '').trim().replace(/\/+$/, '');
  if (!cleanBase) return { ok: false, reply: '未配置 LLM 接口基址' };
  const chk = validateServiceUrl(cleanBase, { allowLan: true });
  if (!chk.ok) return { ok: false, reply: `LLM 地址校验失败：${chk.reason}` };

  const endpoint = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.model || 'qwen3.5-9b',
        messages: [{ role: 'user', content: params.prompt }],
        temperature: 0,
        max_tokens: 512,
      }),
      signal: AbortSignal.timeout(30000),
    });
    const json = (await res.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      error?: { message?: string };
    } | null;

    if (!res.ok) {
      return { ok: false, reply: json?.error?.message || `LLM HTTP ${res.status}` };
    }
    const msg = json?.choices?.[0]?.message;
    const text = (msg?.content || msg?.reasoning_content || '').trim();
    return { ok: Boolean(text), reply: text || '模型返回内容为空' };
  } catch (err) {
    return { ok: false, reply: (err as Error).message };
  }
}

// ============================================================================
// 7. WeCom (Enterprise WeChat) Real Notification Driver
// ============================================================================
const wecomTokenCache = { key: '', token: '', expAt: 0 };

export async function sendWecomTextReal(params: {
  corpid: string;
  secret: string;
  agentid: string;
  touser: string;
  proxy?: string;
  title: string;
  text: string;
}): Promise<{ ok: boolean; msg: string }> {
  if (!params.corpid.trim() || !params.secret.trim()) {
    return { ok: false, msg: '未配置企业微信 corpid 或 secret' };
  }
  const base = (params.proxy || 'https://qyapi.weixin.qq.com').trim().replace(/\/+$/, '');
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) return { ok: false, msg: `企微接口地址无效：${chk.reason}` };

  try {
    const cacheKey = `${base}|${params.corpid}|${params.secret.slice(0, 6)}`;
    let token = '';
    if (wecomTokenCache.key === cacheKey && wecomTokenCache.token && Date.now() < wecomTokenCache.expAt) {
      token = wecomTokenCache.token;
    } else {
      const qs = new URLSearchParams({ corpid: params.corpid.trim(), corpsecret: params.secret.trim() });
      const tkRes = await fetch(`${base}/cgi-bin/gettoken?${qs.toString()}`, {
        signal: AbortSignal.timeout(15000),
      });
      const tkJson = (await tkRes.json().catch(() => null)) as {
        errcode?: number;
        errmsg?: string;
        access_token?: string;
        expires_in?: number;
      } | null;
      if (!tkJson?.access_token) {
        return { ok: false, msg: `获取企微 token 失败：${tkJson?.errmsg || `errcode=${tkJson?.errcode}`}` };
      }
      token = tkJson.access_token;
      wecomTokenCache.key = cacheKey;
      wecomTokenCache.token = token;
      wecomTokenCache.expAt = Date.now() + Math.max(300, Number(tkJson.expires_in || 7200) - 300) * 1000;
    }

    const sendRes = await fetch(`${base}/cgi-bin/message/send?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        touser: params.touser.trim() || '@all',
        msgtype: 'text',
        agentid: Number(params.agentid || 0),
        text: { content: `${params.title}\n${params.text}` },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const sendJson = (await sendRes.json().catch(() => null)) as { errcode?: number; errmsg?: string } | null;
    if (sendJson?.errcode === 0) {
      return { ok: true, msg: `企业微信推送成功（接收人：${params.touser || '@all'}）` };
    }
    return { ok: false, msg: `企业微信推送失败：${sendJson?.errmsg || `errcode=${sendJson?.errcode}`}` };
  } catch (err) {
    return { ok: false, msg: (err as Error).message };
  }
}

// ============================================================================
// 8. 115 Expired Staging Cleanup & Emby Lightweight Health Probe
// ============================================================================

/**
 * Moves top-level items in 115 stagingCid older than `keepDays` to 115 Recycle Bin,
 * strictly protecting any folder referenced by waiting companion-series PendingItems.
 */
export async function clean115ExpiredStagingReal(
  cookie: string,
  stagingCid: string,
  keepDays: number,
  protectedNames: string[] = []
): Promise<{ ok: boolean; removed: number; skippedProtected: number; msg: string }> {
  if (!cookie.trim()) {
    return { ok: false, removed: 0, skippedProtected: 0, msg: '未登录 115 网盘' };
  }
  const cleanCid = (stagingCid || '').trim();
  if (!cleanCid || cleanCid === '0') {
    return {
      ok: true,
      removed: 0,
      skippedProtected: 0,
      msg: '115 暂存目录为根目录 0，已跳过自动过期清理以防误删',
    };
  }
  const days = Math.max(1, Math.floor(keepDays || 7));
  const listed = await list115AllFilesReal(cookie, cleanCid, 400);
  if (!listed.ok) {
    return { ok: false, removed: 0, skippedProtected: 0, msg: listed.error || '读取 115 暂存目录失败' };
  }

  const cutoffSec = Math.floor(Date.now() / 1000) - days * 86400;
  const protectedLowers = protectedNames.map((n) => n.trim().toLowerCase()).filter(Boolean);
  const expiredFids: string[] = [];
  let skippedProtected = 0;

  for (const item of listed.items) {
    if (!item.updatedAt || item.updatedAt <= 0 || item.updatedAt >= cutoffSec) continue;
    const itemLower = item.name.trim().toLowerCase();
    const isProtected = protectedLowers.some(
      (p) => itemLower === p || itemLower.includes(p) || p.includes(itemLower)
    );
    if (isProtected) {
      skippedProtected += 1;
      continue;
    }
    expiredFids.push(item.fid);
  }

  if (expiredFids.length === 0) {
    const protNote = skippedProtected > 0 ? `（保留 ${skippedProtected} 个待确认同系列目录）` : '';
    return {
      ok: true,
      removed: 0,
      skippedProtected,
      msg: `115 暂存区无超过 ${days} 天的过期残留${protNote}`,
    };
  }

  const del = await delete115Real(cookie, expiredFids.slice(0, 50));
  if (!del.ok) {
    return {
      ok: false,
      removed: 0,
      skippedProtected,
      msg: `115 过期暂存清理失败：${del.error}`,
    };
  }
  const protNote = skippedProtected > 0 ? `，保护 ${skippedProtected} 个待确认目录` : '';
  return {
    ok: true,
    removed: Math.min(expiredFids.length, 50),
    skippedProtected,
    msg: `已将 115 暂存区 ${Math.min(expiredFids.length, 50)} 个超过 ${days} 天的过期项移入回收站${protNote}`,
  };
}

/**
 * Lightweight probe for Emby /System/Info (used by one-click environment diagnostics).
 */
export async function checkEmbyConnectionReal(params: {
  embyUrl: string;
  apiKey: string;
}): Promise<{ ok: boolean; serverName?: string; version?: string; msg: string }> {
  const base = params.embyUrl.trim().replace(/\/+$/, '');
  const key = params.apiKey.trim();
  if (!base || !key) {
    return { ok: false, msg: '未配置 Emby 地址或 API Key' };
  }
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) return { ok: false, msg: `Emby 地址无效：${chk.reason}` };

  try {
    const res = await fetch(`${base}/emby/System/Info?api_key=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { ok: false, msg: `Emby 返回 HTTP ${res.status}（请检查 API Key 权限）` };
    }
    const json = (await res.json().catch(() => null)) as {
      ServerName?: string;
      Version?: string;
    } | null;
    const serverName = String(json?.ServerName || 'Emby');
    const version = String(json?.Version || '');
    return {
      ok: true,
      serverName,
      version,
      msg: `已连接 ${serverName}${version ? ` v${version}` : ''}`,
    };
  } catch (err) {
    return { ok: false, msg: `无法连接 Emby：${(err as Error).message}` };
  }
}

