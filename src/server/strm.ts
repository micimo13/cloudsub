import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { list115FilesReal, type P115FileEntry } from './drivers.ts';

const UA_115 =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 115Browser/27.0.6.7';

const VIDEO_EXT_RE = /\.(mkv|mp4|avi|ts|m2ts|mov|wmv|flv|webm|iso|rmvb)$/i;
const PICKCODE_RE = /^[A-Za-z0-9]{6,32}$/;

interface DirectLinkCacheEntry {
  url: string;
  fileName: string;
  fileSize: number;
  expiresAt: number;
}

const directLinkCache = new Map<string, DirectLinkCacheEntry>();

export function isValidPickCode(pc: string): boolean {
  return PICKCODE_RE.test(pc.trim());
}

export function signPickCode(pickCode: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`115:${pickCode.trim()}`)
    .digest('hex')
    .slice(0, 24);
}

export function verifyPickCodeSig(pickCode: string, sig: string, secret: string): boolean {
  if (!isValidPickCode(pickCode) || !sig || !secret) return false;
  const expected = signPickCode(pickCode, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function sanitizeFsSegment(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[\x00-\x1f]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/^\.+$/, '_')
    .trim();
  return cleaned || '_';
}

/**
 * Resolves a safe .strm path confined strictly inside strmRoot.
 * Enforces path.resolve + trailing path.sep boundary check to prevent traversal.
 */
export function resolveSafeStrmPath(
  strmRoot: string,
  relativeSegments: string[],
  mediaFileName: string
): string {
  const rootResolved = path.resolve(strmRoot || path.resolve(process.cwd(), 'data', 'strm'));
  const safeSegments = relativeSegments
    .filter((s) => s.trim() !== '')
    .map(sanitizeFsSegment);
  const baseName = sanitizeFsSegment(mediaFileName.replace(VIDEO_EXT_RE, '')) + '.strm';
  const targetPath = path.resolve(rootResolved, ...safeSegments, baseName);

  if (!targetPath.startsWith(rootResolved + path.sep)) {
    throw new Error('STRM 目标路径越界，已拒绝写入');
  }
  return targetPath;
}

export function buildStrmPlayUrl(params: {
  baseUrl: string;
  pickCode: string;
  secret: string;
  fileName?: string;
}): string {
  const cleanBase = (params.baseUrl || 'http://127.0.0.1:3000').trim().replace(/\/+$/, '');
  const pc = params.pickCode.trim();
  const sign = signPickCode(pc, params.secret);
  const qs = new URLSearchParams({ pc, sign });
  if (params.fileName) {
    qs.set('name', params.fileName.slice(0, 120));
  }
  return `${cleanBase}/api/strm/play?${qs.toString()}`;
}

export function writeStrmFile(params: {
  strmRoot: string;
  baseUrl: string;
  secret: string;
  relativeSegments: string[];
  mediaFileName: string;
  pickCode: string;
}): { ok: boolean; strmPath?: string; changed: boolean; url?: string; error?: string } {
  try {
    if (!isValidPickCode(params.pickCode)) {
      return { ok: false, changed: false, error: '无效的 115 pickcode' };
    }
    const strmPath = resolveSafeStrmPath(
      params.strmRoot,
      params.relativeSegments,
      params.mediaFileName
    );
    const playUrl = buildStrmPlayUrl({
      baseUrl: params.baseUrl,
      pickCode: params.pickCode,
      secret: params.secret,
      fileName: params.mediaFileName,
    });

    const parent = path.dirname(strmPath);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }

    if (fs.existsSync(strmPath)) {
      const existing = fs.readFileSync(strmPath, 'utf8').trim();
      if (existing === playUrl) {
        return { ok: true, strmPath, changed: false, url: playUrl };
      }
    }

    fs.writeFileSync(strmPath, `${playUrl}\n`, 'utf8');
    return { ok: true, strmPath, changed: true, url: playUrl };
  } catch (err) {
    return { ok: false, changed: false, error: (err as Error).message };
  }
}

export function countStrmFiles(strmRoot: string): number {
  const rootResolved = path.resolve(strmRoot || path.resolve(process.cwd(), 'data', 'strm'));
  if (!fs.existsSync(rootResolved)) return 0;
  let total = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > 8) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.isDirectory()) {
        walk(path.join(dir, ent.name), depth + 1);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.strm')) {
        total += 1;
      }
    }
  };
  walk(rootResolved, 0);
  return total;
}

/**
 * Resolves a real 115 CDN direct-download URL for 302 playback acceleration (like tg-to-go / p115 302).
 * Caches by (pickCode + UA hash) so player seeks & retries respond in <2ms without hitting 115 rate limits.
 */
export async function resolve115DirectUrlReal(params: {
  cookie: string;
  pickCode: string;
  userAgent?: string;
  cacheMin?: number;
}): Promise<{
  ok: boolean;
  url?: string;
  fileName?: string;
  fileSize?: number;
  cached?: boolean;
  error?: string;
}> {
  const pc = params.pickCode.trim();
  if (!isValidPickCode(pc)) {
    return { ok: false, error: '无效的文件 pickcode' };
  }
  if (!params.cookie.trim()) {
    return { ok: false, error: '未登录 115 网盘，无法获取 302 直链' };
  }

  const ua = (params.userAgent || '').trim() || UA_115;
  const uaHash = crypto.createHash('sha1').update(ua).digest('hex').slice(0, 12);
  const cacheKey = `${pc}:${uaHash}`;
  const now = Date.now();

  const hit = directLinkCache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return {
      ok: true,
      url: hit.url,
      fileName: hit.fileName,
      fileSize: hit.fileSize,
      cached: true,
    };
  }

  try {
    const qs = new URLSearchParams({ pickcode: pc });
    const res = await fetch(`https://webapi.115.com/files/download?${qs.toString()}`, {
      headers: {
        Cookie: params.cookie,
        'User-Agent': ua,
        Referer: 'https://115.com/',
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(15000),
    });

    const json = (await res.json().catch(() => null)) as {
      state?: boolean;
      file_url?: string;
      file_name?: string;
      file_size?: number | string;
      msg?: string;
      error?: string;
    } | null;

    if (!json?.state || !json.file_url) {
      return {
        ok: false,
        error: json?.msg || json?.error || `115 直链接口返回失败 (HTTP ${res.status})`,
      };
    }

    const ttlMs = Math.max(5, Math.min(110, Number(params.cacheMin || 50))) * 60 * 1000;
    const entry: DirectLinkCacheEntry = {
      url: json.file_url,
      fileName: String(json.file_name || ''),
      fileSize: Number(json.file_size || 0),
      expiresAt: now + ttlMs,
    };
    directLinkCache.set(cacheKey, entry);

    // Trim cache if large
    if (directLinkCache.size > 2000) {
      for (const [k, v] of directLinkCache.entries()) {
        if (v.expiresAt <= now) directLinkCache.delete(k);
      }
    }

    return {
      ok: true,
      url: entry.url,
      fileName: entry.fileName,
      fileSize: entry.fileSize,
      cached: false,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Recursively walks the 115 media library root and generates/updates local .strm files
 * pointing to CloudSub's built-in 302 direct-link accelerator.
 */
export async function sync115LibraryToStrmReal(params: {
  cookie: string;
  libraryRootCid: string;
  strmRoot: string;
  baseUrl: string;
  secret: string;
  maxDepth?: number;
}): Promise<{
  ok: boolean;
  scannedDirs: number;
  scannedVideos: number;
  createdOrUpdated: number;
  skipped: number;
  msg: string;
}> {
  if (!params.cookie.trim()) {
    return {
      ok: false,
      scannedDirs: 0,
      scannedVideos: 0,
      createdOrUpdated: 0,
      skipped: 0,
      msg: '未登录 115 网盘，无法扫描生成 STRM 文件',
    };
  }

  const maxDepth = params.maxDepth ?? 6;
  let scannedDirs = 0;
  let scannedVideos = 0;
  let createdOrUpdated = 0;
  let skipped = 0;

  const walk = async (cid: string, relSegments: string[], depth: number): Promise<string | null> => {
    if (depth > maxDepth) return null;
    scannedDirs += 1;
    if (scannedDirs > 1) await sleep(280);

    const listed = await list115FilesReal(params.cookie, cid, 500);
    if (!listed.ok) {
      return listed.error || '列目录失败';
    }

    const dirs: P115FileEntry[] = [];
    for (const item of listed.items) {
      if (item.isDir) {
        dirs.push(item);
      } else if (VIDEO_EXT_RE.test(item.name) && item.pickCode) {
        scannedVideos += 1;
        const wr = writeStrmFile({
          strmRoot: params.strmRoot,
          baseUrl: params.baseUrl,
          secret: params.secret,
          relativeSegments: relSegments,
          mediaFileName: item.name,
          pickCode: item.pickCode,
        });
        if (wr.ok) {
          if (wr.changed) createdOrUpdated += 1;
          else skipped += 1;
        }
      }
    }

    for (const d of dirs) {
      const err = await walk(d.fid, [...relSegments, d.name], depth + 1);
      if (err && depth === 0) return err;
    }
    return null;
  };

  const topErr = await walk(params.libraryRootCid || '0', [], 0);
  if (topErr && scannedVideos === 0) {
    return {
      ok: false,
      scannedDirs,
      scannedVideos,
      createdOrUpdated,
      skipped,
      msg: `扫描 115 媒体库失败：${topErr}`,
    };
  }

  return {
    ok: true,
    scannedDirs,
    scannedVideos,
    createdOrUpdated,
    skipped,
    msg: `STRM 同步完成：扫描 ${scannedDirs} 个目录 / ${scannedVideos} 个视频，新增或更新 ${createdOrUpdated} 个 .strm，已有跳过 ${skipped} 个`,
  };
}
