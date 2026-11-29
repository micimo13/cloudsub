import type {
  CategoryDirConfig,
  MatcherGate,
  MatcherResult,
  MediaCategory,
  MediaRegion,
} from '../types/cloudsub.ts';

/**
 * CloudSub End-to-End Matching, Naming & Automatic Classification Engine (no ttd).
 * Covers:
 * 1. 7-category release tag extraction (res/src/codec/effect/audio/sub/team)
 * 2. words_replace title normalization & QUAL spec stripping
 * 3. Season/Episode & Season 0 special routing
 * 4. Automatic 4-category + region sub-partition classification (电影/剧集/动漫/纪录片)
 * 5. Direct Emby-ready archive path assembly
 */

export const WORDS_REPLACE_DEFAULT: Array<[string, string]> = [
  ['第([0-9一二三四五六七八九十]+)季', 'S$1'],
  ['年番(\\d+)', '年番$1'],
  ['国漫', ''],
  ['【[^】]{1,20}】', ''],
  ['\\[[^\\]]{1,24}\\]', ''],
];

const RELEASE_TAG_PATTERNS: Record<string, RegExp> = {
  res: /(8k|4320p?|4k|2160p?|1440p?|2k|1080p?|720p?|480p)/gi,
  src: /(remux|blu-?ray|bluray|bdmv|minibd|bd(?:25|50|66|100)|bdrip|brrip|web-?dl|web-?rip|webrip|hdtv(?:rip)?|hdrip|dvdrip)/gi,
  codec: /(hevc|h[\s._-]?265|x265|avc|h[\s._-]?264|x264|vc[\s._-]?1|av1|12bit|10bit|8bit)/gi,
  effect: /(dolby[\s._-]?vision|杜比视界|dovi|(?<![A-Za-z])dv(?![A-Za-z])|hdr10\+|hdr10plus|hdr10|hdr[\s._-]?vivid|hdrvivid|(?<![A-Za-z])hdr(?![A-Za-z])|imax|60fps|60帧|高帧率)/gi,
  audio: /(dts[\s._-]?hd(?:[\s._-]?ma)?|dts[\s.:_]?x|truehd|atmos|e?ac[\s._-]?3|ddp|dd\+|flac|lpcm|aac|全景声|无损)/gi,
  sub: /(特效字幕|简繁|简中|繁中|中英|双语|中字|国语|國語|粤语|内嵌|内封|外挂|官种|官组|chs|cht)/gi,
  team: /(?<![A-Za-z0-9])(wiki|frds|cmct|qhstudios|hdsky|nyhd|hdchina|chd|ade|pter|ntb|framestor|audies|hares|ourbt|diy)(?![A-Za-z0-9])/gi,
};

const QUAL_STRIP_RE =
  /(8k|4320p?|4k|2160p?|1440p?|2k|1080p?|720p?|480p|uhd|remux|blu-?ray|bluray|bdmv|bd(?:25|50|66|100)|bdrip|web-?dl|web-?rip|webrip|hdtv|hevc|h\.?265|x265|avc|h\.?264|x264|av1|10bit|12bit|dolby\s?vision|dovi|杜比视界|杜比全景声|hdr10\+|hdr10|hdrvivid|hdr|imax|60fps|60帧|dts-?hd(?:\s?ma)?|dts[.:]?x|truehd|atmos|ddp|dd\+|flac|aac|特效字幕|简繁|简中|繁中|中英|双语|中字|国语|粤语|内嵌|内封|官种|高码率|蓝光|高清|更新至?\d+集?|全\d+集|完结|合集版?|已刮削|年番\d*)/gi;

const SPECIAL_RE = /(特别篇|番外|中章|终章|前传|OVA|OAD|SP\d*|总集篇|剧场版|E\d+\.5|第\d+\.5集)/i;

const CN_NUM: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

export function parseWordsReplaceText(text: string): {
  rows: Array<[string, string]>;
  invalid: string[];
} {
  const rows: Array<[string, string]> = [];
  const invalid: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sep = line.includes('=>') ? '=>' : '=';
    const idx = line.indexOf(sep);
    if (idx <= 0) {
      invalid.push(line);
      continue;
    }
    const pattern = line.slice(0, idx).trim();
    const replacement = line.slice(idx + sep.length).trim();
    try {
      if (pattern.length > 120) {
        invalid.push(line);
        continue;
      }
      new RegExp(pattern, 'i');
      rows.push([pattern, replacement]);
    } catch {
      invalid.push(line);
    }
  }
  return { rows, invalid };
}

export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s._\-:：·•/\\()（）【】[\]《》"'`~!@#$%^&*+=?,<>|]+/g, '')
    .trim();
}

export function applyWordsReplace(input: string, customRules: Array<[string, string]>): string {
  let out = input;
  for (const [pat, rep] of [...WORDS_REPLACE_DEFAULT, ...customRules]) {
    try {
      out = out.replace(new RegExp(pat, 'gi'), rep);
    } catch {
      // Skip invalid rule safely
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function extractReleaseTags(text: string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [cat, regex] of Object.entries(RELEASE_TAG_PATTERNS)) {
    const found = new Set<string>();
    const matches = text.match(regex) || [];
    for (const m of matches) {
      found.add(m.replace(/\s+/g, '').toUpperCase());
    }
    if (found.size > 0) {
      result[cat] = Array.from(found);
    }
  }
  return result;
}

export function computeQualityRank(tags: Record<string, string[]>): number {
  let rank = 10;
  const flat = Object.values(tags).flat().join(' ');
  if (/8K|4320P/.test(flat)) rank += 45;
  else if (/4K|2160P/.test(flat)) rank += 35;
  else if (/1080P/.test(flat)) rank += 20;
  else if (/720P/.test(flat)) rank += 10;

  if (/REMUX|BDMV/.test(flat)) rank += 25;
  else if (/BLURAY|BLU-RAY|BD25|BD50/.test(flat)) rank += 18;
  else if (/WEB-DL|WEBDL/.test(flat)) rank += 12;

  if (/DOLBYVISION|DOVI|杜比视界|DV/.test(flat)) rank += 10;
  if (/HDR10\+|HDR10|HDR/.test(flat)) rank += 6;
  if (/TRUEHD|ATMOS|DTS-HD|DTSX|全景声/.test(flat)) rank += 8;
  if (/60FPS|60帧/.test(flat)) rank += 4;
  return Math.min(100, rank);
}

const ANIME_TEXT_HINT_RE =
  /(国漫|动漫|动画版?|番剧|年番|3D动画|玄幻动画|修仙动画|剧场版动画|\bOVA\b|\bOAD\b|animation|donghua|anime)/i;

const KNOWN_DONGHUA_RE =
  /(凡人修仙传|斗破苍穹|斗罗大陆|完美世界|吞噬星空|遮天|仙逆|神印王座|沧元图|师兄啊师兄|牧神记|剑来|一念永恒|武动乾坤|星辰变|画江湖|不良人|一人之下|狐妖小红娘|雾山五行|灵笼|刺客伍六七|时光代理人|镇魂街|全职高手|魔道祖师|天官赐福|罗小黑|百炼成神|永生|炼气十万年|斩神|大主宰|西行纪|逆天邪神|眷思量|长歌行动画|诛仙动画|成何体统|诡秘之主动画)/i;

const JP_KR_TEXT_RE = /([\u3040-\u30ff\uac00-\ud7af]|日漫|日本动漫|日剧|韩剧|日本|韩国)/i;
const CN_TEXT_HINT_RE = /(国漫|国产|华语|大陆|中国|国语|年番|修仙|仙侠|武侠|玄幻|古风)/i;
const WESTERN_TEXT_HINT_RE = /(欧美|美剧|英剧|好莱坞|\bHBO\b|\bNetflix\b|\bApple\s?TV\b)/i;

export function inferSmartRegion(params: {
  region?: MediaRegion;
  title?: string;
  alias?: string;
  note?: string;
  overview?: string;
}): MediaRegion {
  if (params.region && params.region !== '其他') {
    return params.region;
  }
  const combined = `${params.title || ''} ${params.alias || ''} ${params.note || ''} ${params.overview || ''}`.trim();
  if (!combined) return params.region || '华语';
  if (JP_KR_TEXT_RE.test(combined)) return '日韩';
  if (CN_TEXT_HINT_RE.test(combined) || KNOWN_DONGHUA_RE.test(combined)) return '华语';
  if (WESTERN_TEXT_HINT_RE.test(combined)) return '欧美';
  // If title is predominantly Chinese characters (and not Japanese/Korean), prefer 华语 over 其他
  const titleText = (params.title || '').trim();
  const cjkCount = (titleText.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinCount = (titleText.match(/[A-Za-z]/g) || []).length;
  if (cjkCount >= 2 && cjkCount >= latinCount && !/[\u3040-\u30ff\uac00-\ud7af]/.test(combined)) {
    return '华语';
  }
  return params.region || '其他';
}

/**
 * Classifies media into Primary Category (电影/剧集/动漫/纪录片)
 * and Secondary Sub-Category (华语电影/国产剧/国产动画/日本动漫/欧美剧/中外纪录片 etc.)
 */
export function classifyMediaCategory(params: {
  mediaType: 'movie' | 'tv';
  genres?: string[];
  region?: MediaRegion;
  categoryDirs?: CategoryDirConfig;
  categoryOverride?: MediaCategory | '';
  title?: string;
  alias?: string;
  note?: string;
  overview?: string;
}): {
  category: MediaCategory;
  categoryFolder: string;
  subCategory: string;
} {
  const genres = params.genres || [];
  const region: MediaRegion = inferSmartRegion({
    region: params.region,
    title: params.title,
    alias: params.alias,
    note: params.note,
    overview: params.overview,
  });
  const dirs: CategoryDirConfig = params.categoryDirs || {
    movie: '电影',
    tv: '剧集',
    anime: '动漫',
    documentary: '纪录片',
  };

  const combinedText = `${params.title || ''} ${params.alias || ''} ${params.note || ''} ${params.overview || ''}`;
  const hasDoc = genres.some((g) => /纪录|documentary/i.test(g));
  const hasAnime =
    genres.some((g) => /动画|动漫|番剧|国漫|animation|anime/i.test(g)) ||
    ANIME_TEXT_HINT_RE.test(combinedText) ||
    KNOWN_DONGHUA_RE.test(combinedText);

  const chosenCategory: MediaCategory =
    params.categoryOverride && ['电影', '剧集', '动漫', '纪录片'].includes(params.categoryOverride)
      ? params.categoryOverride
      : hasDoc
        ? '纪录片'
        : hasAnime
          ? '动漫'
          : params.mediaType === 'movie'
            ? '电影'
            : '剧集';

  if (chosenCategory === '纪录片') {
    return {
      category: '纪录片',
      categoryFolder: dirs.documentary || '纪录片',
      subCategory: region === '华语' ? '华语纪录片' : '海外纪录片',
    };
  }

  if (chosenCategory === '动漫') {
    const subMap: Record<MediaRegion, string> = {
      华语: '国产动画',
      日韩: '日本动漫',
      欧美: '欧美动画',
      其他: '其他动画',
    };
    return {
      category: '动漫',
      categoryFolder: dirs.anime || '动漫',
      subCategory: subMap[region] || '国产动画',
    };
  }

  if (chosenCategory === '电影') {
    const subMap: Record<MediaRegion, string> = {
      华语: '华语电影',
      欧美: '欧美电影',
      日韩: '日韩电影',
      其他: '其他电影',
    };
    return {
      category: '电影',
      categoryFolder: dirs.movie || '电影',
      subCategory: subMap[region] || '华语电影',
    };
  }

  const tvSubMap: Record<MediaRegion, string> = {
    华语: '国产剧',
    欧美: '欧美剧',
    日韩: '日韩剧',
    其他: '其他剧集',
  };
  return {
    category: '剧集',
    categoryFolder: dirs.tv || '剧集',
    subCategory: tvSubMap[region] || '国产剧',
  };
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) {
    return a.includes(b) || b.includes(a) ? 0.85 : 0;
  }
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigrams.get(bg) || 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      overlap++;
    }
  }
  return (2 * overlap) / (a.length + b.length - 2);
}

function parseSeasonAndEpisode(note: string, mediaType: 'movie' | 'tv'): {
  season: number;
  episode: string | null;
  isSpecial: boolean;
} {
  const isSpecial = SPECIAL_RE.test(note);
  if (mediaType === 'movie' && !isSpecial) {
    return { season: 0, episode: null, isSpecial: false };
  }

  let season = 1;
  const sMatch = note.match(/S(\d{1,2})/i) || note.match(/第([0-9一二三四五六七八九十]+)季/);
  if (sMatch) {
    const rawS = sMatch[1];
    season = CN_NUM[rawS] ?? (parseInt(rawS, 10) || 1);
  } else if (/年番\s*(\d+)/.test(note)) {
    const nf = note.match(/年番\s*(\d+)/);
    if (nf) season = parseInt(nf[1], 10) || 1;
  }

  let episode: string | null = null;
  const seMatch = note.match(/S(\d{1,2})\s*E(\d{1,4}(?:\.5)?)/i);
  if (seMatch) {
    season = parseInt(seMatch[1], 10);
    episode = seMatch[2];
  } else {
    const eMatch =
      note.match(/(?:EP?|第)\s*(\d{1,4}(?:\.5)?)\s*[集话]?/i) ||
      note.match(/SP\s*(\d{1,2})/i);
    if (eMatch) {
      episode = eMatch[1];
    }
  }

  if (isSpecial) {
    season = 0;
    if (!episode) episode = '01';
  }

  return { season, episode, isSpecial };
}

export function evaluateMatchAndNaming(params: {
  subTitle: string;
  subYear: string;
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  genres?: string[];
  region?: MediaRegion;
  categoryOverride?: MediaCategory | '';
  overview?: string;
  libraryRootPath?: string;
  categoryDirs?: CategoryDirConfig;
  alias?: string;
  includeWords?: string;
  excludeWords?: string;
  noiseWords?: string;
  yearStrict?: boolean;
  minScore?: number;
  note: string;
  ext?: string;
  customReplaceRules?: Array<[string, string]>;
}): MatcherResult {
  const {
    subTitle,
    subYear,
    tmdbId,
    mediaType,
    genres = [],
    region,
    categoryOverride = '',
    overview = '',
    libraryRootPath = '根目录/媒体库',
    categoryDirs,
    alias = '',
    includeWords = '',
    excludeWords = '',
    noiseWords = '预告,花絮,解说,枪版,TC,TS,CAM,宣传片,采访',
    yearStrict = false,
    minScore = 0.72,
    note,
    ext = 'mkv',
    customReplaceRules = [],
  } = params;

  const cleanedNote = applyWordsReplace(note, customReplaceRules);
  const tags = extractReleaseTags(note);
  const strippedNote = cleanedNote
    .replace(QUAL_STRIP_RE, ' ')
    .replace(/S\d{1,2}E\d{1,4}(?:\.5)?/gi, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const normCand = normalizeText(strippedNote);
  const candidates = [subTitle, ...alias.split(/[,，]/).map((s) => s.trim()).filter(Boolean)];
  let bestSim = 0;
  let matchedBy = subTitle;
  for (const c of candidates) {
    const nc = normalizeText(c);
    if (!nc) continue;
    let sim = diceSimilarity(nc, normCand);
    if (normCand.includes(nc)) {
      const coverage = nc.length / Math.max(nc.length, normCand.length);
      sim = Math.max(sim, 0.78 + 0.22 * coverage);
    }
    if (sim > bestSim) {
      bestSim = sim;
      matchedBy = c;
    }
  }

  const tmdbHint = note.match(/tmdb[=:\s-]+(\d+)/i);
  const hasTmdbExact = tmdbHint ? Number(tmdbHint[1]) === Number(tmdbId) : false;
  if (hasTmdbExact) {
    bestSim = 1.0;
  }

  const noiseList = [...noiseWords.split(/[,，]/), ...excludeWords.split(/[,，]/)]
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  const lowerNote = note.toLowerCase();
  const hitNoise = noiseList.find((w) => lowerNote.includes(w));

  const incList = includeWords
    .split(/[,，]/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  const matchedInc = incList.find((w) => lowerNote.includes(w));
  const missingInc = incList.length > 0 && !matchedInc ? incList.join(' / ') : undefined;

  const yearMatch = note.match(/\b(19\d{2}|20\d{2})\b/);
  const noteYear = yearMatch ? yearMatch[1] : '';
  const yearMismatch = Boolean(yearStrict && subYear && noteYear && noteYear !== subYear);

  let finalScore = bestSim;
  if (hitNoise) finalScore = Math.min(finalScore, 0.15);
  if (missingInc) finalScore = Math.min(finalScore, 0.35);
  if (yearMismatch) finalScore = Math.max(0, finalScore - 0.32);
  if (subYear && noteYear === subYear) finalScore = Math.min(1, finalScore + 0.05);
  finalScore = Math.round(finalScore * 100) / 100;

  const { season, episode, isSpecial } = parseSeasonAndEpisode(note, mediaType);
  const qualityRank = computeQualityRank(tags);

  const orderedTagTokens = [
    ...(tags.res || []).slice(0, 1),
    ...(tags.src || []).slice(0, 1),
    ...(tags.codec || []).slice(0, 1),
    ...(tags.effect || []).slice(0, 2),
    ...(tags.audio || []).slice(0, 1),
    ...(tags.sub || []).slice(0, 2),
    ...(tags.team || []).slice(0, 1),
  ];
  const tagString = orderedTagTokens.join('.');

  const cleanExt = ext.replace(/^\.+/, '') || 'mkv';
  const yearPart = subYear ? ` (${subYear})` : '';
  const formattedDir = `${subTitle}${yearPart} {tmdb-${tmdbId}}`;

  let formattedFile = `${subTitle}${yearPart}`;
  let seasonDir: string | null = null;
  if (mediaType === 'tv' || isSpecial) {
    const sStr = String(season).padStart(2, '0');
    const eStr = episode ? episode.padStart(2, '0') : '01';
    formattedFile += ` - S${sStr}E${eStr}`;
    seasonDir = `Season ${sStr}`;
  }
  if (tagString) {
    formattedFile += `.${tagString}`;
  }
  formattedFile += `.${cleanExt}`;

  const { category, categoryFolder, subCategory } = classifyMediaCategory({
    mediaType,
    genres,
    region,
    categoryDirs,
    categoryOverride,
    title: subTitle,
    alias,
    note,
    overview,
  });

  const cleanRoot = libraryRootPath.replace(/\/+$/, '') || '根目录/媒体库';
  const archiveSegments = [cleanRoot, categoryFolder, subCategory, formattedDir];
  if (seasonDir) archiveSegments.push(seasonDir);
  archiveSegments.push(formattedFile);
  const archivePath = archiveSegments.join('/');

  const gates: MatcherGate[] = [
    {
      name: '1. 噪声与排除词过滤',
      passed: !hitNoise,
      detail: hitNoise ? `命中排除/噪声词「${hitNoise}」` : '未命中预告、枪版或排除词',
    },
    {
      name: '2. 必含词校验',
      passed: !missingInc,
      detail: missingInc ? `缺少必含词（需含其一：${missingInc}）` : incList.length ? `命中必含词「${matchedInc}」` : '未设置必含词限制',
    },
    {
      name: '3. 主体与别名匹配',
      passed: bestSim >= minScore,
      detail: hasTmdbExact
        ? `命中显式 tmdb=${tmdbId} 标识`
        : `最佳匹配「${matchedBy}」，相似度 ${(bestSim * 100).toFixed(0)}%`,
    },
    {
      name: '4. 年份核验',
      passed: !yearMismatch,
      detail: yearMismatch
        ? `严格年份模式不匹配（订阅 ${subYear} vs 资源 ${noteYear}）`
        : noteYear
          ? `资源年份 ${noteYear} 与订阅一致`
          : '资源未标注年份，按剧集宽松放行',
    },
    {
      name: '5. 规范改名与分类路由',
      passed: true,
      detail: `自动归入 ${category} / ${subCategory}${seasonDir ? ` / ${seasonDir}` : ''}`,
    },
    {
      name: '6. Emby 查重与预洗版评估',
      passed: qualityRank >= 20,
      detail: `规格评分 ${qualityRank}/100（${tagString || '标准画质'}），归档后自动触发 Emby 刷新`,
    },
  ];

  let verdict: MatcherResult['verdict'] = 'rejected';
  if (!hitNoise && !missingInc && !yearMismatch && finalScore >= minScore) {
    verdict = 'auto_transfer';
  } else if (!hitNoise && finalScore >= minScore - 0.14) {
    verdict = 'pending_review';
  }

  return {
    normalized_title: normalizeText(subTitle),
    stripped_note: strippedNote,
    score: finalScore,
    passed_threshold: verdict === 'auto_transfer',
    verdict,
    season,
    episode,
    is_special: isSpecial,
    tags,
    tag_string: tagString,
    category,
    sub_category: subCategory,
    season_dir: seasonDir,
    formatted_dir: formattedDir,
    formatted_file: formattedFile,
    archive_path: archivePath,
    quality_rank: qualityRank,
    gates,
  };
}
