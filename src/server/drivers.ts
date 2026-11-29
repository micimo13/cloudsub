import crypto from 'node:crypto';
import type {
  CloudDirItem,
  LibraryItem,
  MediaCategory,
  MediaRegion,
  MediaType,
  PanSouItem,
  RankingItem,
} from '../types/cloudsub.ts';
import { classifyMediaCategory, evaluateMatchAndNaming, inferSmartRegion } from './matcher.ts';
import { writeStrmFile } from './strm.ts';

const UA_115 =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 115Browser/27.0.6.7';

const UA_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const VIDEO_EXT_RE = /\.(mkv|mp4|avi|ts|m2ts|mov|wmv|flv|webm|iso|rmvb)$/i;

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
  if (
    c.some((x) => ['CN', 'HK', 'TW', 'SG', 'MO'].includes(x)) ||
    l === 'zh' ||
    l.startsWith('zh-') ||
    l === 'cn' ||
    l === 'cmn'
  ) {
    return '华语';
  }
  if (c.some((x) => ['JP', 'KR'].includes(x)) || l === 'ja' || l === 'ko') {
    return '日韩';
  }
  if (c.some((x) => ['US', 'GB', 'CA', 'FR', 'DE', 'AU', 'ES', 'IT', 'NL', 'SE'].includes(x)) || l === 'en') {
    return '欧美';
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
}

export async function list115FilesReal(
  cookie: string,
  cid: string,
  limit = 200
): Promise<{ ok: boolean; items: P115FileEntry[]; error?: string }> {
  if (!cookie.trim()) return { ok: false, items: [], error: '未配置 115 Cookie' };
  try {
    const qs = new URLSearchParams({
      aid: '1',
      cid: String(cid || '0'),
      o: 'user_ptime',
      asc: '0',
      show_dir: '1',
      limit: String(limit),
      offset: '0',
      natsort: '1',
    });
    const res = await fetch(`https://webapi.115.com/files?${qs.toString()}`, {
      headers: { Cookie: cookie, 'User-Agent': UA_115, Referer: 'https://115.com/' },
      signal: AbortSignal.timeout(20000),
    });
    const json = (await res.json().catch(() => null)) as {
      state?: boolean;
      cid?: string | number;
      error?: string;
      data?: Array<{ fid?: string; cid?: string; pc?: string; n?: string; s?: number }>;
    } | null;

    if (!json || !json.state) {
      return { ok: false, items: [], error: json?.error || '115 列目录失败（请检查 Cookie 是否有效）' };
    }

    // Anti-root-fallback guard: if cid doesn't exist, 115 silently returns cid=0
    const respCid = json.cid !== undefined && json.cid !== null ? String(json.cid) : '';
    if (cid !== '0' && cid !== '' && respCid !== '' && respCid !== String(cid)) {
      return { ok: false, items: [], error: `115 目录 cid=${cid} 不存在或已失效` };
    }

    const items: P115FileEntry[] = (json.data || []).map((f) => {
      const isDir = !f.fid;
      return {
        fid: String(f.fid || f.cid || ''),
        cid: String(f.cid || ''),
        pickCode: String(f.pc || ''),
        name: String(f.n || ''),
        isDir,
        size: Number(f.s || 0),
      };
    });
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: (err as Error).message };
  }
}

export async function list115DirsReal(
  cookie: string,
  cid: string
): Promise<{ ok: boolean; dirs: CloudDirItem[]; error?: string }> {
  const listed = await list115FilesReal(cookie, cid, 200);
  if (!listed.ok) return { ok: false, dirs: [], error: listed.error };
  const dirs: CloudDirItem[] = listed.items
    .filter((x) => x.isDir)
    .map((x) => ({ cid: x.fid, name: x.name, count: 0 }));
  return { ok: true, dirs };
}

export async function mkdir115Real(
  cookie: string,
  parentCid: string,
  folderName: string
): Promise<{ ok: boolean; cid?: string; error?: string }> {
  const name = folderName.trim().replace(/[/\\:*?"<>|]/g, '_');
  if (!cookie.trim() || !name) return { ok: false, error: '参数不足' };

  // Check if already exists
  const existing = await list115FilesReal(cookie, parentCid, 200);
  if (existing.ok) {
    const found = existing.items.find((x) => x.isDir && x.name.trim() === name);
    if (found) return { ok: true, cid: found.fid };
  }

  await sleep(350);
  try {
    const res = await fetch('https://webapi.115.com/files/add', {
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
    const json = (await res.json().catch(() => null)) as {
      state?: boolean;
      cid?: string;
      file_id?: string;
      error?: string;
      data?: { cid?: string; file_id?: string };
    } | null;

    const createdCid = json?.cid || json?.file_id || json?.data?.cid || json?.data?.file_id;
    if (createdCid) return { ok: true, cid: String(createdCid) };

    // Race fallback: folder might have just been created
    const recheck = await list115FilesReal(cookie, parentCid, 200);
    if (recheck.ok) {
      const found = recheck.items.find((x) => x.isDir && x.name.trim() === name);
      if (found) return { ok: true, cid: found.fid };
    }
    return { ok: false, error: json?.error || `创建目录 ${name} 失败` };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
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

export async function rename115Real(
  cookie: string,
  fid: string,
  newName: string,
  refererCid = '0'
): Promise<{ ok: boolean; error?: string }> {
  if (!cookie.trim() || !fid || !newName.trim()) return { ok: false, error: '参数不足' };
  await sleep(350);
  try {
    const body = new URLSearchParams();
    body.set(`files_new_name[${fid}]`, newName.trim().slice(0, 120));
    const res = await fetch('https://webapi.115.com/files/batch_rename', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'User-Agent': UA_115,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `https://115.com/?cid=${refererCid}`,
      },
      body,
      signal: AbortSignal.timeout(20000),
    });
    const json = (await res.json().catch(() => null)) as { state?: boolean; error?: string } | null;
    if (json?.state) return { ok: true };
    return { ok: false, error: json?.error || '115 重命名失败' };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function move115Real(
  cookie: string,
  fids: string[],
  targetPid: string
): Promise<{ ok: boolean; error?: string }> {
  if (!cookie.trim() || fids.length === 0 || !targetPid) return { ok: false, error: '参数不足' };
  await sleep(350);
  try {
    const body = new URLSearchParams({ pid: String(targetPid) });
    fids.forEach((fid, idx) => body.set(`fid[${idx}]`, String(fid)));
    const res = await fetch('https://webapi.115.com/files/move', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'User-Agent': UA_115,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `https://115.com/?cid=${targetPid}`,
      },
      body,
      signal: AbortSignal.timeout(30000),
    });
    const json = (await res.json().catch(() => null)) as { state?: boolean; error?: string } | null;
    if (json?.state) return { ok: true };
    return { ok: false, error: json?.error || '115 移动文件失败' };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function delete115Real(cookie: string, fids: string[]): Promise<{ ok: boolean; error?: string }> {
  if (!cookie.trim() || fids.length === 0) return { ok: false, error: '参数不足' };
  await sleep(350);
  try {
    const body = new URLSearchParams();
    fids.forEach((fid, idx) => body.set(`fid[${idx}]`, String(fid)));
    const res = await fetch('https://webapi.115.com/rb/delete', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'User-Agent': UA_115,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://115.com/',
      },
      body,
      signal: AbortSignal.timeout(30000),
    });
    const json = (await res.json().catch(() => null)) as { state?: boolean; error?: string } | null;
    if (json?.state) return { ok: true };
    return { ok: false, error: json?.error || '115 删除失败' };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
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
 * 4) Rename video files to TMDB canonical names via files/batch_rename
 * 5) Ensure 4-category + region + Show (Year) {tmdb-id} [+ Season XX] under library_root_cid
 * 6) Move renamed items into the final library directory
 */
export async function receiveAndArchive115Real(params: {
  cookie: string;
  shareUrl: string;
  sharePw?: string;
  stagingCid: string;
  libraryRootCid: string;
  title: string;
  year: string;
  tmdbId: number;
  mediaType: MediaType;
  genres: string[];
  region: MediaRegion;
  categoryOverride?: MediaCategory | '';
  alias?: string;
  overview?: string;
  categoryDirs: { movie: string; tv: string; anime: string; documentary: string };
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
  finalCid?: string;
  msg: string;
}> {
  const parsed = parse115ShareUrl(params.shareUrl);
  if (!parsed) {
    return { ok: false, receivedCount: 0, renamedFiles: [], strmGenerated: 0, msg: '无法解析 115 分享码' };
  }
  const pw = params.sharePw?.trim() || parsed.pw || '';

  // 1. Before snapshot
  const beforeRes = await list115FilesReal(params.cookie, params.stagingCid, 200);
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

  // 2. Receive share into stagingCid
  await sleep(350);
  const recvResp = await fetch('https://webapi.115.com/share/receive', {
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
  const recvJson = (await recvResp.json().catch(() => null)) as {
    state?: boolean;
    error?: string;
    errno?: number;
  } | null;

  if (!recvJson?.state) {
    return {
      ok: false,
      receivedCount: 0,
      renamedFiles: [],
      strmGenerated: 0,
      msg: `115 转存失败：${recvJson?.error || `errno=${recvJson?.errno ?? 'unknown'}`}`,
    };
  }

  // 3. Wait for newly received files/folders (max 12s)
  let landed: P115FileEntry[] = [];
  for (let i = 0; i < 6; i++) {
    await sleep(2000);
    const afterRes = await list115FilesReal(params.cookie, params.stagingCid, 200);
    if (!afterRes.ok) continue;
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

  // Expand single top-level folder if share was wrapped in a folder
  let filesToProcess: P115FileEntry[] = [];
  const foldersToClean: string[] = [];
  for (const item of landed) {
    if (item.isDir) {
      const inner = await list115FilesReal(params.cookie, item.fid, 200);
      if (inner.ok && inner.items.some((f) => !f.isDir && VIDEO_EXT_RE.test(f.name))) {
        filesToProcess.push(...inner.items.filter((f) => !f.isDir && VIDEO_EXT_RE.test(f.name)));
        foldersToClean.push(item.fid);
      } else {
        filesToProcess.push(item);
      }
    } else if (VIDEO_EXT_RE.test(item.name)) {
      filesToProcess.push(item);
    }
  }
  if (filesToProcess.length === 0) filesToProcess = landed;

  // 4 & 5 & 6. Classify, rename, ensure 4-category target path, move, and write .strm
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
  const catRootName = cls.categoryFolder;
  const showDirName = `${params.title}${params.year ? ` (${params.year})` : ''}${params.tmdbId ? ` {tmdb-${params.tmdbId}}` : ''}`;

  const renamedFiles: Array<{ oldName: string; newName: string }> = [];
  let strmGenerated = 0;
  let lastDestCid = params.libraryRootCid;

  for (const f of filesToProcess.slice(0, 40)) {
    const ext = f.name.match(/(\.[A-Za-z0-9]{2,5})$/)?.[1] || '.mkv';
    const evaluated = evaluateMatchAndNaming({
      subTitle: params.title,
      subYear: params.year,
      tmdbId: params.tmdbId,
      mediaType: params.mediaType,
      genres: params.genres,
      region: params.region,
      categoryOverride: params.categoryOverride,
      alias: params.alias,
      overview: params.overview,
      categoryDirs: params.categoryDirs,
      note: f.name,
      ext: ext.replace(/^\./, ''),
    });

    const targetSegments = [catRootName, cls.subCategory, showDirName];
    if (evaluated.season_dir) targetSegments.push(evaluated.season_dir);

    const ensured = await ensure115PathReal(params.cookie, params.libraryRootCid, targetSegments);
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

    let finalName = f.name;
    if (!f.isDir) {
      finalName = evaluated.formatted_file;
      if (finalName !== f.name) {
        const rn = await rename115Real(params.cookie, f.fid, finalName, params.stagingCid);
        if (rn.ok) {
          renamedFiles.push({ oldName: f.name, newName: finalName });
        }
      }
    }

    await move115Real(params.cookie, [f.fid], ensured.cid);

    // 7. Automatically write .strm file pointing to CloudSub 302 accelerator
    if (params.strmConfig?.enable && !f.isDir && f.pickCode) {
      const wr = writeStrmFile({
        strmRoot: params.strmConfig.dir,
        baseUrl: params.strmConfig.baseUrl,
        secret: params.strmConfig.secret,
        relativeSegments: targetSegments,
        mediaFileName: finalName,
        pickCode: f.pickCode,
      });
      if (wr.ok) strmGenerated += 1;
    }
  }

  // Clean wrapper folders if emptied
  for (const dirFid of foldersToClean) {
    const checkEmpty = await list115FilesReal(params.cookie, dirFid, 10);
    if (checkEmpty.ok && checkEmpty.items.length === 0) {
      await delete115Real(params.cookie, [dirFid]);
    }
  }

  const strmSummary = strmGenerated > 0 ? `，生成 ${strmGenerated} 个 302 STRM` : '';
  return {
    ok: true,
    receivedCount: filesToProcess.length,
    renamedFiles,
    strmGenerated,
    finalCid: lastDestCid,
    msg: `115 真实转存完成：处理 ${filesToProcess.length} 项，规范改名 ${renamedFiles.length} 个并归档至「${catRootName}/${cls.subCategory}/${showDirName}」${strmSummary}`,
  };
}

export async function clean115EmptyDirsReal(
  cookie: string,
  stagingCid: string
): Promise<{ ok: boolean; removed: number; msg: string }> {
  const listed = await list115FilesReal(cookie, stagingCid, 200);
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

// ============================================================================
// 4. Aliyunpan Real Token Refresh & Directory Browser
// ============================================================================
const aliTokenCache: {
  rtHash: string;
  accessToken: string;
  driveId: string;
  nickName: string;
  expAt: number;
} = {
  rtHash: '',
  accessToken: '',
  driveId: '',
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
  nickName?: string;
  fatalAuth?: boolean;
  msg: string;
}> {
  const rt = refreshToken.trim();
  if (!rt) return { ok: false, msg: '未配置阿里云盘 refresh_token' };

  const hash = crypto.createHash('sha1').update(rt).digest('hex');
  if (aliTokenCache.rtHash === hash && aliTokenCache.accessToken && Date.now() < aliTokenCache.expAt) {
    return {
      ok: true,
      accessToken: aliTokenCache.accessToken,
      driveId: aliTokenCache.driveId,
      nickName: aliTokenCache.nickName,
      msg: `阿里云盘已登录：${aliTokenCache.nickName || '有效会话'}`,
    };
  }

  try {
    const res = await fetch('https://auth.aliyundrive.com/v2/account/token', {
      method: 'POST',
      headers: { 'User-Agent': UA_WEB, 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: rt }),
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json().catch(() => null)) as {
      access_token?: string;
      refresh_token?: string;
      default_drive_id?: string;
      nick_name?: string;
      user_name?: string;
      expires_in?: number;
      code?: string;
      message?: string;
    } | null;

    if (!res.ok || !json?.access_token) {
      const code = String(json?.code || '');
      const fatal =
        res.status === 400 ||
        res.status === 401 ||
        code.includes('RefreshToken') ||
        code.includes('InvalidToken');
      return {
        ok: false,
        fatalAuth: fatal,
        msg: json?.message || `阿里云盘刷新令牌失败 (HTTP ${res.status})`,
      };
    }

    const nextRt = json.refresh_token && json.refresh_token !== rt ? json.refresh_token : rt;
    if (nextRt !== rt && onRotatedToken) {
      onRotatedToken(nextRt);
    }

    aliTokenCache.rtHash = crypto.createHash('sha1').update(nextRt).digest('hex');
    aliTokenCache.accessToken = json.access_token;
    aliTokenCache.driveId = String(json.default_drive_id || '');
    aliTokenCache.nickName = String(json.nick_name || json.user_name || '');
    aliTokenCache.expAt = Date.now() + Math.max(600, Number(json.expires_in || 7200) - 300) * 1000;

    return {
      ok: true,
      accessToken: aliTokenCache.accessToken,
      driveId: aliTokenCache.driveId,
      nickName: aliTokenCache.nickName,
      msg: `阿里云盘已登录：${aliTokenCache.nickName || '已验证'}`,
    };
  } catch (err) {
    return { ok: false, fatalAuth: false, msg: (err as Error).message };
  }
}

export async function listAliDirsReal(
  refreshToken: string,
  parentId: string,
  onRotatedToken?: (newRt: string) => void
): Promise<{ ok: boolean; dirs: CloudDirItem[]; error?: string }> {
  const auth = await refreshAliTokenReal(refreshToken, onRotatedToken);
  if (!auth.ok || !auth.accessToken || !auth.driveId) {
    return { ok: false, dirs: [], error: auth.msg };
  }
  try {
    const res = await fetch('https://api.aliyundrive.com/adrive/v3/file/list', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': UA_WEB,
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
    const json = (await res.json().catch(() => null)) as {
      items?: Array<{ file_id?: string; name?: string }>;
      message?: string;
    } | null;
    if (!res.ok || !json?.items) {
      return { ok: false, dirs: [], error: json?.message || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      dirs: json.items.map((x) => ({
        cid: String(x.file_id || ''),
        name: String(x.name || ''),
        count: 0,
      })),
    };
  } catch (err) {
    return { ok: false, dirs: [], error: (err as Error).message };
  }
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

export async function triggerEmbyRefreshReal(params: {
  embyUrl: string;
  apiKey: string;
}): Promise<{ ok: boolean; msg: string }> {
  const base = (params.embyUrl || '').trim().replace(/\/+$/, '');
  const key = (params.apiKey || '').trim();
  if (!base || !key) {
    return { ok: false, msg: '未配置 Emby 地址或 API Key' };
  }
  const chk = validateServiceUrl(base, { allowLan: true });
  if (!chk.ok) return { ok: false, msg: `Emby 地址无效：${chk.reason}` };

  try {
    const res = await fetch(`${base}/emby/Library/Refresh?api_key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'User-Agent': UA_WEB },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok || res.status === 204) {
      return { ok: true, msg: '已向 Emby 发送全库增量刷新指令' };
    }
    return { ok: false, msg: `Emby 刷新返回 HTTP ${res.status}` };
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
