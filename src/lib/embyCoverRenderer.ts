import type {
  EmbyCoverBackground,
  EmbyCoverFont,
  EmbyCoverLayout,
  EmbyCoverPosterCandidate,
  EmbyCoverRecipe,
  EmbyCoverTexture,
  EmbyCoverTitlePos,
  EmbyCoverTitleStyle,
} from '../types/cloudsub';

export const COVER_WIDTH = 1920;
export const COVER_HEIGHT = 1080;

export interface CoverPresetDef {
  id: string;
  name: string;
  desc: string;
  patch: Partial<EmbyCoverRecipe>;
}

export interface CoverColorPalette {
  id: string;
  name: string;
  accent: string;
  secondary: string;
}

export const COVER_COLOR_PALETTES: CoverColorPalette[] = [
  { id: 'midnight', name: '极夜深蓝', accent: '#1d4ed8', secondary: '#0ea5e9' },
  { id: 'crimson', name: '绯红映象', accent: '#be123c', secondary: '#f97316' },
  { id: 'amber', name: '琥珀流金', accent: '#b45309', secondary: '#f59e0b' },
  { id: 'emerald', name: '翡翠森林', accent: '#047857', secondary: '#14b8a6' },
  { id: 'indigo', name: '深紫星云', accent: '#4338ca', secondary: '#a855f7' },
  { id: 'graphite', name: '岩灰极简', accent: '#334155', secondary: '#64748b' },
  { id: 'sakura', name: '樱落绯粉', accent: '#db2777', secondary: '#fb7185' },
  { id: 'celadon', name: '青瓷松绿', accent: '#0f766e', secondary: '#38bdf8' },
];

export const COVER_LAYOUT_OPTIONS: Array<{ id: EmbyCoverLayout; label: string; hint: string }> = [
  { id: 'slant_wall', label: '斜切九宫海报墙', hint: '右侧 3×3 斜切海报矩阵，经典片库风' },
  { id: 'fan_deck', label: '立体扇形堆叠', hint: '多张主海报错落扇形排布，层次立体' },
  { id: 'split_mosaic', label: '画册双栏拼贴', hint: '一大四小非对称画报排布，比例利落' },
  { id: 'filmstrip', label: '胶片放映画廊', hint: '横向胶片齿孔长条，呈现影院胶片感' },
  { id: 'backdrop_cinema', label: '宽幕剧照单幅', hint: '全幅宽幕剧照底图搭配精致角标海报' },
  { id: 'minimal_typo', label: '极简平面排版', hint: '大字号平面设计主导，底部细窄缩略条' },
];

export const COVER_BACKGROUND_OPTIONS: Array<{ id: EmbyCoverBackground; label: string; hint: string }> = [
  { id: 'auto_blur', label: '海报柔焦自适应', hint: '提取主海报深度虚化，色调自然融合' },
  { id: 'mesh_gradient', label: '多色流光渐变', hint: '基于主辅双色生成柔和立体光斑渐变' },
  { id: 'dark_obsidian', label: '影院黑曜纯暗', hint: '低噪点深岩黑底板配柔和顶光照明' },
  { id: 'frosted_light', label: '磨砂浅调画廊', hint: '清爽浅灰白磨砂底板配深墨色文字' },
  { id: 'duotone_cinema', label: '双色调胶片底', hint: '主海报经双色滤镜染印，质感统一' },
];

export const COVER_TITLE_POS_OPTIONS: Array<{ id: EmbyCoverTitlePos; label: string }> = [
  { id: 'left', label: '左侧居中' },
  { id: 'bottom_left', label: '左下影院' },
  { id: 'top_left', label: '左上画报' },
  { id: 'center', label: '正中焦点' },
];

export const COVER_TITLE_STYLE_OPTIONS: Array<{ id: EmbyCoverTitleStyle; label: string }> = [
  { id: 'clean', label: '纯净无框' },
  { id: 'accent_bar', label: '色条强调' },
  { id: 'glass_card', label: '磨砂铭牌' },
  { id: 'editorial_rule', label: '画报分割线' },
];

export const COVER_FONT_OPTIONS: Array<{ id: EmbyCoverFont; label: string }> = [
  { id: 'sans', label: '现代无衬线' },
  { id: 'heavy', label: '粗黑力量感' },
  { id: 'serif', label: '杂志衬线体' },
  { id: 'mono', label: '极客等宽混排' },
];

export const COVER_TEXTURE_OPTIONS: Array<{ id: EmbyCoverTexture; label: string }> = [
  { id: 'none', label: '纯净无纹理' },
  { id: 'grain', label: '胶片细颗粒' },
  { id: 'grid', label: '建筑细网格' },
  { id: 'glow', label: '柔和角落光晕' },
];

export const COVER_PRESETS: CoverPresetDef[] = [
  {
    id: 'mp_slant',
    name: '经典斜切海报墙',
    desc: '右侧 3×3 斜切矩阵 + 海报柔焦 + 左侧色条标题',
    patch: {
      layout: 'slant_wall',
      background: 'auto_blur',
      titlePosition: 'left',
      titleStyle: 'accent_bar',
      fontFamily: 'heavy',
      texture: 'glow',
      posterRadius: 18,
      posterTilt: -14,
      posterShadow: 65,
      posterScale: 100,
      scrimOpacity: 58,
      blurStrength: 28,
    },
  },
  {
    id: 'fan_glass',
    name: '立体扇形堆叠',
    desc: '多海报扇形展开 + 多色流光渐变 + 干净大标题',
    patch: {
      layout: 'fan_deck',
      background: 'mesh_gradient',
      titlePosition: 'left',
      titleStyle: 'clean',
      fontFamily: 'sans',
      texture: 'glow',
      posterRadius: 24,
      posterTilt: 10,
      posterShadow: 75,
      posterScale: 102,
      scrimOpacity: 42,
      blurStrength: 22,
    },
  },
  {
    id: 'editorial_mosaic',
    name: '画册双栏拼贴',
    desc: '非对称一大四小网格 + 黑曜底板 + 磨砂铭牌',
    patch: {
      layout: 'split_mosaic',
      background: 'dark_obsidian',
      titlePosition: 'bottom_left',
      titleStyle: 'glass_card',
      fontFamily: 'serif',
      texture: 'grid',
      posterRadius: 14,
      posterTilt: 0,
      posterShadow: 55,
      posterScale: 100,
      scrimOpacity: 50,
      blurStrength: 18,
    },
  },
  {
    id: 'cinema_filmstrip',
    name: '胶片放映画廊',
    desc: '35mm 齿孔胶片条 + 双色胶片底 + 上下画报分割线',
    patch: {
      layout: 'filmstrip',
      background: 'duotone_cinema',
      titlePosition: 'top_left',
      titleStyle: 'editorial_rule',
      fontFamily: 'mono',
      texture: 'grain',
      posterRadius: 10,
      posterTilt: 0,
      posterShadow: 48,
      posterScale: 100,
      scrimOpacity: 54,
      blurStrength: 20,
    },
  },
  {
    id: 'widescreen_backdrop',
    name: '宽幕剧照流媒体',
    desc: '全幅宽幕柔暗氛围 + 右侧精选海报 + 左下影院排版',
    patch: {
      layout: 'backdrop_cinema',
      background: 'auto_blur',
      titlePosition: 'bottom_left',
      titleStyle: 'accent_bar',
      fontFamily: 'sans',
      texture: 'grain',
      posterRadius: 20,
      posterTilt: 4,
      posterShadow: 70,
      posterScale: 100,
      scrimOpacity: 62,
      blurStrength: 14,
    },
  },
  {
    id: 'nordic_minimal',
    name: '极简磨砂杂志',
    desc: '浅调磨砂画廊底 + 正中大字报 + 底部精致缩略条',
    patch: {
      layout: 'minimal_typo',
      background: 'frosted_light',
      titlePosition: 'center',
      titleStyle: 'editorial_rule',
      fontFamily: 'serif',
      texture: 'grid',
      posterRadius: 12,
      posterTilt: 0,
      posterShadow: 30,
      posterScale: 100,
      scrimOpacity: 20,
      blurStrength: 16,
    },
  },
];

export function suggestSubtitleForLibrary(name: string, collectionType?: string): string {
  const n = name.trim();
  if (/动漫|动画|番剧|anime/i.test(n)) return 'ANIME COLLECTION';
  if (/纪录|documentary/i.test(n)) return 'DOCUMENTARY';
  if (/综艺|真人秀|show/i.test(n)) return 'VARIETY SHOWS';
  if (/华语.*电影|国产.*电影/i.test(n)) return 'CHINESE CINEMA';
  if (/欧美.*电影|外语.*电影/i.test(n)) return 'WESTERN CINEMA';
  if (/日韩.*电影/i.test(n)) return 'EAST ASIAN CINEMA';
  if (/国产.*剧|华语.*剧/i.test(n)) return 'CHINESE SERIES';
  if (/欧美.*剧|美剧|英剧/i.test(n)) return 'WESTERN SERIES';
  if (/日韩.*剧|日剧|韩剧/i.test(n)) return 'EAST ASIAN SERIES';
  if (/4k|原盘|remux|高码/i.test(n)) return 'ULTRA HD · 4K';
  if (/儿童|亲子|少儿/i.test(n)) return 'FAMILY & KIDS';
  if (/电影|movie/i.test(n) || collectionType === 'movies') return 'MOVIES';
  if (/剧集|电视|连续剧|tv|series/i.test(n) || collectionType === 'tvshows') return 'TV SERIES';
  if (/音乐|music|mv/i.test(n)) return 'MUSIC & LIVE';
  return 'MEDIA LIBRARY';
}

export function suggestPaletteForLibrary(name: string, index = 0): CoverColorPalette {
  const n = name.trim();
  if (/动漫|动画|番剧|anime/i.test(n)) return COVER_COLOR_PALETTES[1]; // crimson
  if (/纪录|documentary/i.test(n)) return COVER_COLOR_PALETTES[2]; // amber
  if (/剧集|连续剧|tv|series/i.test(n)) return COVER_COLOR_PALETTES[3]; // emerald
  if (/电影|movie/i.test(n)) return COVER_COLOR_PALETTES[0]; // midnight
  if (/4k|原盘|remux/i.test(n)) return COVER_COLOR_PALETTES[4]; // indigo
  if (/儿童|亲子/i.test(n)) return COVER_COLOR_PALETTES[6]; // sakura
  return COVER_COLOR_PALETTES[index % COVER_COLOR_PALETTES.length];
}

export function createDefaultRecipe(
  libName: string,
  collectionType?: string,
  index = 0
): EmbyCoverRecipe {
  const pal = suggestPaletteForLibrary(libName, index);
  const preset = COVER_PRESETS[index % 3];
  return {
    layout: preset.patch.layout || 'slant_wall',
    background: preset.patch.background || 'auto_blur',
    titlePosition: preset.patch.titlePosition || 'left',
    titleStyle: preset.patch.titleStyle || 'accent_bar',
    fontFamily: preset.patch.fontFamily || 'heavy',
    texture: preset.patch.texture || 'glow',
    title: libName || '媒体库',
    subtitle: suggestSubtitleForLibrary(libName, collectionType),
    badgeText: '',
    showCountBadge: true,
    accentColor: pal.accent,
    secondaryColor: pal.secondary,
    posterRadius: preset.patch.posterRadius ?? 18,
    posterTilt: preset.patch.posterTilt ?? -14,
    posterShadow: preset.patch.posterShadow ?? 65,
    posterScale: preset.patch.posterScale ?? 100,
    scrimOpacity: preset.patch.scrimOpacity ?? 55,
    blurStrength: preset.patch.blurStrength ?? 26,
    posterSort: 'random',
    selectedPosterIds: [],
  };
}

export function createRandomModularRecipe(base: EmbyCoverRecipe): EmbyCoverRecipe {
  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
  const layout = pick(COVER_LAYOUT_OPTIONS).id;
  const background = pick(COVER_BACKGROUND_OPTIONS).id;
  const pal = pick(COVER_COLOR_PALETTES);
  const titlePosition: EmbyCoverTitlePos =
    layout === 'minimal_typo'
      ? pick(['center', 'left'])
      : layout === 'filmstrip'
        ? pick(['top_left', 'bottom_left'])
        : layout === 'slant_wall' || layout === 'fan_deck'
          ? pick(['left', 'bottom_left', 'top_left'])
          : pick(['left', 'bottom_left', 'top_left', 'center']);
  const titleStyle = pick(COVER_TITLE_STYLE_OPTIONS).id;
  const fontFamily = pick(COVER_FONT_OPTIONS).id;
  const texture = pick(COVER_TEXTURE_OPTIONS).id;
  const posterTilt =
    layout === 'slant_wall'
      ? pick([-18, -14, -10, 12, 16])
      : layout === 'fan_deck'
        ? pick([6, 10, 14, -10])
        : layout === 'backdrop_cinema'
          ? pick([0, 4, -4])
          : 0;

  return {
    ...base,
    layout,
    background,
    titlePosition,
    titleStyle,
    fontFamily,
    texture,
    accentColor: pal.accent,
    secondaryColor: pal.secondary,
    posterRadius: pick([8, 14, 20, 26]),
    posterTilt,
    posterShadow: pick([40, 55, 70, 82]),
    posterScale: pick([96, 100, 104]),
    scrimOpacity: background === 'frosted_light' ? pick([15, 22, 28]) : pick([42, 52, 62]),
    blurStrength: pick([16, 24, 32]),
  };
}

// ============================================================================
// Image Loader Cache (avoids re-fetching posters on slider changes)
// ============================================================================
const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

export function loadCanvasImage(url: string): Promise<HTMLImageElement | null> {
  const clean = (url || '').trim();
  if (!clean) return Promise.resolve(null);
  const existing = imageCache.get(clean);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    const timer = window.setTimeout(() => {
      resolve(null);
    }, 10000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      imageCache.delete(clean);
      resolve(null);
    };
    img.src = clean;
  });
  imageCache.set(clean, promise);
  return promise;
}

// ============================================================================
// Canvas Drawing Helpers
// ============================================================================
function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 29, g: 78, b: 216 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  if (!sw || !sh) return;
  const srcRatio = sw / sh;
  const dstRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let cropW = sw;
  let cropH = sh;
  if (srcRatio > dstRatio) {
    cropW = sh * dstRatio;
    sx = (sw - cropW) / 2;
  } else {
    cropH = sw / dstRatio;
    sy = (sh - cropH) / 2;
  }
  ctx.drawImage(img, sx, sy, cropW, cropH, dx, dy, dw, dh);
}

function drawSyntheticPoster(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  accent: string,
  secondary: string,
  index: number,
  label?: string
) {
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, index % 2 === 0 ? rgba(accent, 0.92) : rgba(secondary, 0.9));
  g.addColorStop(1, '#0f172a');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);

  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(x + w * 0.78, y + h * 0.25, w * 0.42, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '700 26px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText((label || `REEL 0${index + 1}`).slice(0, 10), x + 22, y + h - 24);
}

function drawPosterCard(params: {
  ctx: CanvasRenderingContext2D;
  img: HTMLImageElement | null;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  shadowStrength: number;
  accent: string;
  secondary: string;
  index: number;
  label?: string;
  lightMode?: boolean;
  borderAlpha?: number;
}) {
  const { ctx, img, x, y, w, h, radius, shadowStrength, accent, secondary, index, label, lightMode } = params;
  const s = Math.max(0, Math.min(1, shadowStrength / 100));

  ctx.save();
  if (s > 0.01) {
    ctx.shadowColor = lightMode ? `rgba(15, 23, 42, ${0.28 * s})` : `rgba(2, 6, 23, ${0.72 * s})`;
    ctx.shadowBlur = 18 + 44 * s;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 12 + 24 * s;
    drawRoundedRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  if (img) {
    drawCoverImage(ctx, img, x, y, w, h);
  } else {
    drawSyntheticPoster(ctx, x, y, w, h, accent, secondary, index, label);
  }

  // Subtle top sheen
  const sheen = ctx.createLinearGradient(x, y, x, y + h * 0.45);
  sheen.addColorStop(0, 'rgba(255,255,255,0.14)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h * 0.45);
  ctx.restore();

  // Crisp subtle rim
  ctx.save();
  drawRoundedRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.strokeStyle = lightMode
    ? `rgba(15, 23, 42, ${params.borderAlpha ?? 0.12})`
    : `rgba(255, 255, 255, ${params.borderAlpha ?? 0.22})`;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function getFontStack(fontFamily: EmbyCoverFont): { display: string; sub: string; weight: number } {
  switch (fontFamily) {
    case 'serif':
      return {
        display: '"Songti SC", "Noto Serif SC", "Source Han Serif CN", Georgia, serif',
        sub: '"Plus Jakarta Sans", "PingFang SC", sans-serif',
        weight: 700,
      };
    case 'heavy':
      return {
        display: '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", "Plus Jakarta Sans", sans-serif',
        sub: '"Plus Jakarta Sans", "PingFang SC", sans-serif',
        weight: 800,
      };
    case 'mono':
      return {
        display: '"PingFang SC", "Microsoft YaHei", "JetBrains Mono", monospace',
        sub: '"JetBrains Mono", "SF Mono", ui-monospace, monospace',
        weight: 700,
      };
    case 'sans':
    default:
      return {
        display: '"Plus Jakarta Sans", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
        sub: '"Plus Jakarta Sans", "PingFang SC", sans-serif',
        weight: 700,
      };
  }
}

// ============================================================================
// Layer 1: Background Engine
// ============================================================================
function renderBackground(
  ctx: CanvasRenderingContext2D,
  recipe: EmbyCoverRecipe,
  leadImg: HTMLImageElement | null,
  backdropImg: HTMLImageElement | null
) {
  const W = COVER_WIDTH;
  const H = COVER_HEIGHT;
  const heroBg = backdropImg || leadImg;
  const scrim = Math.max(0.05, Math.min(0.9, recipe.scrimOpacity / 100));

  if (recipe.background === 'frosted_light') {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#f8fafc');
    grad.addColorStop(0.55, '#eef2f6');
    grad.addColorStop(1, '#e2e8f0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Soft tinted ambient washes
    const orb1 = ctx.createRadialGradient(W * 0.16, H * 0.22, 20, W * 0.16, H * 0.22, W * 0.55);
    orb1.addColorStop(0, rgba(recipe.accentColor, 0.22));
    orb1.addColorStop(1, rgba(recipe.accentColor, 0));
    ctx.fillStyle = orb1;
    ctx.fillRect(0, 0, W, H);

    const orb2 = ctx.createRadialGradient(W * 0.84, H * 0.78, 20, W * 0.84, H * 0.78, W * 0.52);
    orb2.addColorStop(0, rgba(recipe.secondaryColor, 0.2));
    orb2.addColorStop(1, rgba(recipe.secondaryColor, 0));
    ctx.fillStyle = orb2;
    ctx.fillRect(0, 0, W, H);
    return;
  }

  if (recipe.background === 'dark_obsidian') {
    const base = ctx.createLinearGradient(0, 0, W, H);
    base.addColorStop(0, '#090d16');
    base.addColorStop(0.55, '#0f172a');
    base.addColorStop(1, '#070a12');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);

    const keyLight = ctx.createRadialGradient(W * 0.22, H * 0.15, 30, W * 0.22, H * 0.15, W * 0.65);
    keyLight.addColorStop(0, rgba(recipe.accentColor, 0.28));
    keyLight.addColorStop(1, rgba(recipe.accentColor, 0));
    ctx.fillStyle = keyLight;
    ctx.fillRect(0, 0, W, H);
    return;
  }

  if (recipe.background === 'mesh_gradient') {
    const base = ctx.createLinearGradient(0, 0, W, H);
    base.addColorStop(0, '#0b1020');
    base.addColorStop(1, '#090d18');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);

    const orbs: Array<[number, number, number, string, number]> = [
      [W * 0.18, H * 0.25, W * 0.56, recipe.accentColor, 0.78],
      [W * 0.78, H * 0.2, W * 0.52, recipe.secondaryColor, 0.68],
      [W * 0.62, H * 0.88, W * 0.55, recipe.accentColor, 0.52],
      [W * 0.14, H * 0.85, W * 0.42, recipe.secondaryColor, 0.4],
    ];
    for (const [cx, cy, rad, col, alpha] of orbs) {
      const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, rad);
      g.addColorStop(0, rgba(col, alpha));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.fillStyle = `rgba(6, 10, 20, ${scrim * 0.55})`;
    ctx.fillRect(0, 0, W, H);
    return;
  }

  if (recipe.background === 'duotone_cinema') {
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, W, H);

    if (heroBg) {
      ctx.save();
      const blurPx = Math.max(4, Math.min(44, recipe.blurStrength));
      ctx.filter = `blur(${blurPx}px) grayscale(100%) contrast(1.18)`;
      drawCoverImage(ctx, heroBg, -60, -60, W + 120, H + 120);
      ctx.restore();
    }

    const duo = ctx.createLinearGradient(0, 0, W, H);
    duo.addColorStop(0, rgba(recipe.accentColor, 0.74));
    duo.addColorStop(0.55, rgba(recipe.secondaryColor, 0.48));
    duo.addColorStop(1, '#090d16');
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = duo;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    const tint = ctx.createLinearGradient(0, 0, W, 0);
    tint.addColorStop(0, `rgba(6, 10, 20, ${Math.min(0.86, scrim + 0.16)})`);
    tint.addColorStop(0.55, `rgba(6, 10, 20, ${scrim * 0.72})`);
    tint.addColorStop(1, `rgba(6, 10, 20, ${scrim * 0.45})`);
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, W, H);
    return;
  }

  // Default: auto_blur
  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, W, H);
  if (heroBg) {
    ctx.save();
    const blurPx =
      recipe.layout === 'backdrop_cinema'
        ? Math.max(0, Math.min(24, Math.round(recipe.blurStrength * 0.45)))
        : Math.max(8, Math.min(54, recipe.blurStrength));
    ctx.filter = blurPx > 0 ? `blur(${blurPx}px) saturate(1.22)` : 'saturate(1.12)';
    const pad = blurPx * 2 + 20;
    drawCoverImage(ctx, heroBg, -pad, -pad, W + pad * 2, H + pad * 2);
    ctx.restore();
  } else {
    const fallback = ctx.createLinearGradient(0, 0, W, H);
    fallback.addColorStop(0, rgba(recipe.accentColor, 0.75));
    fallback.addColorStop(1, '#090d16');
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, W, H);
  }

  // Directional color wash + legibility scrim
  const wash = ctx.createLinearGradient(0, 0, W, H);
  wash.addColorStop(0, rgba(recipe.accentColor, 0.32));
  wash.addColorStop(1, rgba(recipe.secondaryColor, 0.14));
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);

  const darkScrim = ctx.createLinearGradient(0, 0, W, 0);
  darkScrim.addColorStop(0, `rgba(7, 11, 20, ${Math.min(0.92, scrim + 0.22)})`);
  darkScrim.addColorStop(0.48, `rgba(7, 11, 20, ${scrim})`);
  darkScrim.addColorStop(1, `rgba(7, 11, 20, ${scrim * 0.52})`);
  ctx.fillStyle = darkScrim;
  ctx.fillRect(0, 0, W, H);
}

// ============================================================================
// Layer 2: Texture Overlay
// ============================================================================
function renderTexture(ctx: CanvasRenderingContext2D, recipe: EmbyCoverRecipe) {
  const W = COVER_WIDTH;
  const H = COVER_HEIGHT;
  const isLight = recipe.background === 'frosted_light';

  if (recipe.texture === 'none') return;

  if (recipe.texture === 'grid') {
    ctx.save();
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    const step = 72;
    for (let x = step; x < W; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = step; y < H; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (recipe.texture === 'glow') {
    ctx.save();
    const g1 = ctx.createRadialGradient(W * 0.12, H * 0.88, 10, W * 0.12, H * 0.88, W * 0.45);
    g1.addColorStop(0, rgba(recipe.accentColor, isLight ? 0.16 : 0.34));
    g1.addColorStop(1, rgba(recipe.accentColor, 0));
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);

    const g2 = ctx.createRadialGradient(W * 0.9, H * 0.1, 10, W * 0.9, H * 0.1, W * 0.38);
    g2.addColorStop(0, rgba(recipe.secondaryColor, isLight ? 0.14 : 0.28));
    g2.addColorStop(1, rgba(recipe.secondaryColor, 0));
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    return;
  }

  if (recipe.texture === 'grain') {
    // Deterministic lightweight cinema stipple grain
    ctx.save();
    const dotColor = isLight ? 'rgba(15, 23, 42, 0.045)' : 'rgba(255, 255, 255, 0.045)';
    ctx.fillStyle = dotColor;
    let seed = 1337;
    const nextRand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2400; i++) {
      const gx = nextRand() * W;
      const gy = nextRand() * H;
      const sz = nextRand() > 0.7 ? 2.2 : 1.3;
      ctx.fillRect(gx, gy, sz, sz);
    }
    ctx.restore();
  }
}

// ============================================================================
// Layer 3: Poster Composition Engines (6 Distinct Layouts)
// ============================================================================
function renderPosterLayout(
  ctx: CanvasRenderingContext2D,
  recipe: EmbyCoverRecipe,
  imgs: Array<HTMLImageElement | null>,
  candidates: EmbyCoverPosterCandidate[]
) {
  const W = COVER_WIDTH;
  const H = COVER_HEIGHT;
  const isLight = recipe.background === 'frosted_light';
  const scale = Math.max(0.75, Math.min(1.25, recipe.posterScale / 100));
  const rad = recipe.posterRadius;
  const sh = recipe.posterShadow;

  const getImg = (i: number) => (imgs.length > 0 ? imgs[i % imgs.length] : null);
  const getLabel = (i: number) => (candidates.length > 0 ? candidates[i % candidates.length]?.title : undefined);

  if (recipe.layout === 'slant_wall') {
    // MoviePilot-inspired 3x3 diagonal tilted poster wall on right half
    ctx.save();
    const cx = recipe.titlePosition === 'center' ? W * 0.5 : W * 0.73;
    const cy = H * 0.52;
    ctx.translate(cx, cy);
    ctx.rotate((recipe.posterTilt * Math.PI) / 180);
    ctx.scale(scale, scale);

    const cardW = 285;
    const cardH = 420;
    const gapX = 34;
    const gapY = 34;
    let idx = 0;
    for (let col = -1; col <= 1; col++) {
      const colShiftY = col === 0 ? -42 : col === 1 ? 36 : 18;
      for (let row = -1; row <= 1; row++) {
        const x = col * (cardW + gapX) - cardW / 2;
        const y = row * (cardH + gapY) - cardH / 2 + colShiftY;
        drawPosterCard({
          ctx,
          img: getImg(idx),
          x,
          y,
          w: cardW,
          h: cardH,
          radius: rad,
          shadowStrength: sh,
          accent: recipe.accentColor,
          secondary: recipe.secondaryColor,
          index: idx,
          label: getLabel(idx),
          lightMode: isLight,
        });
        idx++;
      }
    }
    ctx.restore();

    // Soft readability fade on title side
    if (recipe.titlePosition !== 'center') {
      const fade = ctx.createLinearGradient(0, 0, W * 0.62, 0);
      if (isLight) {
        fade.addColorStop(0, 'rgba(248, 250, 252, 0.94)');
        fade.addColorStop(0.55, 'rgba(248, 250, 252, 0.78)');
        fade.addColorStop(1, 'rgba(248, 250, 252, 0)');
      } else {
        fade.addColorStop(0, `rgba(7, 11, 20, ${Math.min(0.92, recipe.scrimOpacity / 100 + 0.3)})`);
        fade.addColorStop(0.52, `rgba(7, 11, 20, ${Math.min(0.75, recipe.scrimOpacity / 100 + 0.08)})`);
        fade.addColorStop(1, 'rgba(7, 11, 20, 0)');
      }
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, W * 0.65, H);
    }
    return;
  }

  if (recipe.layout === 'fan_deck') {
    // Layered 5-card fanned poster deck on right side (or center-back when title is centered)
    const anchorX = recipe.titlePosition === 'center' ? W * 0.5 : W * 0.68;
    const anchorY = H * 0.53;
    const tiltFactor = recipe.posterTilt === 0 ? 10 : recipe.posterTilt;
    const slots = [
      { idx: 4, dx: 240, dy: 44, angle: tiltFactor * 1.65, s: 0.78 },
      { idx: 3, dx: -235, dy: 52, angle: -tiltFactor * 1.45, s: 0.78 },
      { idx: 2, dx: 135, dy: 14, angle: tiltFactor * 0.85, s: 0.89 },
      { idx: 1, dx: -130, dy: 20, angle: -tiltFactor * 0.75, s: 0.89 },
      { idx: 0, dx: 0, dy: -16, angle: tiltFactor * 0.12, s: 1.02 },
    ];
    for (const slot of slots) {
      ctx.save();
      ctx.translate(anchorX + slot.dx * scale, anchorY + slot.dy * scale);
      ctx.rotate((slot.angle * Math.PI) / 180);
      const cw = 370 * slot.s * scale;
      const ch = 550 * slot.s * scale;
      drawPosterCard({
        ctx,
        img: getImg(slot.idx),
        x: -cw / 2,
        y: -ch / 2,
        w: cw,
        h: ch,
        radius: rad,
        shadowStrength: sh,
        accent: recipe.accentColor,
        secondary: recipe.secondaryColor,
        index: slot.idx,
        label: getLabel(slot.idx),
        lightMode: isLight,
        borderAlpha: slot.idx === 0 ? 0.42 : 0.18,
      });
      ctx.restore();
    }
    return;
  }

  if (recipe.layout === 'split_mosaic') {
    // Editorial asymmetric mosaic on the right 54% of canvas
    const margin = 56;
    const gap = 24;
    const rightStart = W * 0.44;
    const rightW = W - rightStart - margin;
    const areaH = H - margin * 2;
    const bigW = rightW * 0.52;
    const smallW = rightW - bigW - gap;
    const smallH = (areaH - gap * 2) / 3;

    ctx.save();
    const cx = rightStart + rightW / 2;
    const cy = H / 2;
    ctx.translate(cx, cy);
    ctx.rotate((recipe.posterTilt * 0.4 * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);

    // Lead tall hero poster
    drawPosterCard({
      ctx,
      img: getImg(0),
      x: rightStart,
      y: margin,
      w: bigW,
      h: areaH,
      radius: rad,
      shadowStrength: sh,
      accent: recipe.accentColor,
      secondary: recipe.secondaryColor,
      index: 0,
      label: getLabel(0),
      lightMode: isLight,
    });

    // 3 stacked side posters
    for (let row = 0; row < 3; row++) {
      drawPosterCard({
        ctx,
        img: getImg(row + 1),
        x: rightStart + bigW + gap,
        y: margin + row * (smallH + gap),
        w: smallW,
        h: smallH,
        radius: rad,
        shadowStrength: sh,
        accent: recipe.accentColor,
        secondary: recipe.secondaryColor,
        index: row + 1,
        label: getLabel(row + 1),
        lightMode: isLight,
      });
    }
    ctx.restore();
    return;
  }

  if (recipe.layout === 'filmstrip') {
    // 35mm cinema filmstrip band across lower or upper half depending on title position
    const stripOnTop = recipe.titlePosition === 'bottom_left';
    const stripH = Math.round(455 * scale);
    const stripY = stripOnTop ? 88 : H - stripH - 76;

    ctx.save();
    ctx.translate(W / 2, stripY + stripH / 2);
    ctx.rotate((recipe.posterTilt * 0.35 * Math.PI) / 180);
    ctx.translate(-W / 2, -(stripY + stripH / 2));

    // Film base band
    ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.88)' : 'rgba(4, 7, 14, 0.86)';
    ctx.fillRect(-80, stripY, W + 160, stripH);

    // Sprocket perforations top & bottom
    ctx.fillStyle = isLight ? 'rgba(241, 245, 249, 0.35)' : 'rgba(255, 255, 255, 0.22)';
    for (let sx = -40; sx < W + 60; sx += 56) {
      drawRoundedRectPath(ctx, sx, stripY + 14, 28, 16, 4);
      ctx.fill();
      drawRoundedRectPath(ctx, sx, stripY + stripH - 30, 28, 16, 4);
      ctx.fill();
    }

    // 6 frames inside the filmstrip
    const frameCount = 6;
    const frameGap = 24;
    const frameH = stripH - 88;
    const frameW = Math.round(frameH * 0.72);
    const totalW = frameCount * frameW + (frameCount - 1) * frameGap;
    const startX = (W - totalW) / 2;
    for (let i = 0; i < frameCount; i++) {
      drawPosterCard({
        ctx,
        img: getImg(i),
        x: startX + i * (frameW + frameGap),
        y: stripY + 44,
        w: frameW,
        h: frameH,
        radius: Math.min(rad, 16),
        shadowStrength: sh * 0.5,
        accent: recipe.accentColor,
        secondary: recipe.secondaryColor,
        index: i,
        label: getLabel(i),
        lightMode: false,
        borderAlpha: 0.16,
      });
    }
    ctx.restore();
    return;
  }

  if (recipe.layout === 'backdrop_cinema') {
    // Widescreen streaming look: bottom cinematic vignette + 2 crisp floating posters on the right
    const vig = ctx.createLinearGradient(0, H * 0.25, 0, H);
    vig.addColorStop(0, 'rgba(6, 10, 18, 0)');
    vig.addColorStop(1, isLight ? 'rgba(241, 245, 249, 0.88)' : 'rgba(6, 10, 18, 0.86)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, H * 0.25, W, H * 0.75);

    const cardW = 310 * scale;
    const cardH = 465 * scale;
    // Secondary trailing poster
    ctx.save();
    ctx.translate(W - 390, H * 0.53);
    ctx.rotate(((recipe.posterTilt - 6) * Math.PI) / 180);
    drawPosterCard({
      ctx,
      img: getImg(1),
      x: -cardW * 0.45,
      y: -cardH * 0.45,
      w: cardW * 0.9,
      h: cardH * 0.9,
      radius: rad,
      shadowStrength: sh,
      accent: recipe.accentColor,
      secondary: recipe.secondaryColor,
      index: 1,
      label: getLabel(1),
      lightMode: isLight,
    });
    ctx.restore();

    // Primary hero poster
    ctx.save();
    ctx.translate(W - 255, H * 0.5);
    ctx.rotate((recipe.posterTilt * Math.PI) / 180);
    drawPosterCard({
      ctx,
      img: getImg(0),
      x: -cardW / 2,
      y: -cardH / 2,
      w: cardW,
      h: cardH,
      radius: rad,
      shadowStrength: sh,
      accent: recipe.accentColor,
      secondary: recipe.secondaryColor,
      index: 0,
      label: getLabel(0),
      lightMode: isLight,
      borderAlpha: 0.36,
    });
    ctx.restore();
    return;
  }

  // minimal_typo: architectural accent lines + sleek bottom miniature poster ribbon
  ctx.save();
  ctx.strokeStyle = isLight ? rgba(recipe.accentColor, 0.22) : rgba(recipe.accentColor, 0.35);
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, 52, 52, W - 104, H - 104, 24);
  ctx.stroke();

  const thumbCount = 7;
  const thumbW = Math.round(132 * scale);
  const thumbH = Math.round(196 * scale);
  const gap = 22;
  const totalW = thumbCount * thumbW + (thumbCount - 1) * gap;
  const startX = (W - totalW) / 2;
  const thumbY = H - thumbH - 86;

  for (let i = 0; i < thumbCount; i++) {
    drawPosterCard({
      ctx,
      img: getImg(i),
      x: startX + i * (thumbW + gap),
      y: thumbY,
      w: thumbW,
      h: thumbH,
      radius: Math.min(rad, 16),
      shadowStrength: sh * 0.65,
      accent: recipe.accentColor,
      secondary: recipe.secondaryColor,
      index: i,
      label: getLabel(i),
      lightMode: isLight,
    });
  }
  ctx.restore();
}

// ============================================================================
// Layer 4: Typography & Title Frame Module
// ============================================================================
function renderTypography(
  ctx: CanvasRenderingContext2D,
  recipe: EmbyCoverRecipe,
  itemCount: number
) {
  const W = COVER_WIDTH;
  const H = COVER_HEIGHT;
  const isLight = recipe.background === 'frosted_light';
  const fonts = getFontStack(recipe.fontFamily);
  const titleText = (recipe.title || '媒体库').trim();
  const subText = (recipe.subtitle || '').trim();
  const autoCount = recipe.showCountBadge && itemCount > 0 ? `${itemCount} 部馆藏` : '';
  const metaParts = [recipe.badgeText.trim(), autoCount].filter(Boolean);
  const metaLine = metaParts.join('  ·  ');

  const inkPrimary = isLight ? '#0f172a' : '#f8fafc';
  const inkSecondary = isLight ? 'rgba(15, 23, 42, 0.64)' : 'rgba(241, 245, 249, 0.74)';
  const inkMeta = isLight ? 'rgba(15, 23, 42, 0.52)' : 'rgba(226, 232, 240, 0.66)';

  const mainFontSize =
    titleText.length <= 3 ? 132 : titleText.length <= 5 ? 116 : titleText.length <= 8 ? 96 : 78;
  const subFontSize = 30;
  const metaFontSize = 24;

  ctx.save();
  ctx.font = `${fonts.weight} ${mainFontSize}px ${fonts.display}`;
  const mainWidth = ctx.measureText(titleText).width;
  ctx.font = `600 ${subFontSize}px ${fonts.sub}`;
  const subWidth = subText ? ctx.measureText(subText.toUpperCase()).width + subText.length * 4 : 0;
  ctx.font = `500 ${metaFontSize}px ${fonts.sub}`;
  const metaWidth = metaLine ? ctx.measureText(metaLine).width : 0;

  const blockW = Math.min(W - 220, Math.max(mainWidth, subWidth, metaWidth, 340));
  const blockH = mainFontSize + (subText ? 54 : 0) + (metaLine ? 46 : 0);

  let x = 112;
  let y = H / 2 - blockH / 2;
  let align: CanvasTextAlign = 'left';

  if (recipe.titlePosition === 'bottom_left') {
    x = 112;
    y = recipe.layout === 'minimal_typo' ? 160 : H - blockH - 118;
  } else if (recipe.titlePosition === 'top_left') {
    x = 112;
    y = 118;
  } else if (recipe.titlePosition === 'center') {
    x = W / 2;
    y = recipe.layout === 'minimal_typo' ? H * 0.34 - blockH / 2 : H / 2 - blockH / 2;
    align = 'center';
  }

  // Optional subtle center contrast scrim when title sits over dense posters
  if (recipe.titlePosition === 'center' && recipe.layout !== 'minimal_typo' && recipe.titleStyle !== 'glass_card') {
    const radScrim = ctx.createRadialGradient(W / 2, y + blockH / 2, 40, W / 2, y + blockH / 2, blockW * 0.95);
    radScrim.addColorStop(0, isLight ? 'rgba(248, 250, 252, 0.88)' : 'rgba(6, 10, 20, 0.82)');
    radScrim.addColorStop(1, isLight ? 'rgba(248, 250, 252, 0)' : 'rgba(6, 10, 20, 0)');
    ctx.fillStyle = radScrim;
    ctx.fillRect(0, 0, W, H);
  }

  // Title frame style: glass_card
  if (recipe.titleStyle === 'glass_card') {
    const padX = 56;
    const padY = 44;
    const cardW = blockW + padX * 2;
    const cardH = blockH + padY * 2;
    const cardX = align === 'center' ? x - cardW / 2 : x - padX * 0.65;
    const cardY = y - padY;

    ctx.save();
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 28);
    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.78)' : 'rgba(15, 23, 42, 0.68)';
    ctx.shadowColor = 'rgba(2, 6, 23, 0.35)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 16;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.1)' : 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // Title frame style: accent_bar
  if (recipe.titleStyle === 'accent_bar') {
    ctx.save();
    const barGrad = ctx.createLinearGradient(0, y, 0, y + blockH);
    barGrad.addColorStop(0, recipe.accentColor);
    barGrad.addColorStop(1, recipe.secondaryColor);
    ctx.fillStyle = barGrad;
    if (align === 'center') {
      drawRoundedRectPath(ctx, x - 52, y - 30, 104, 8, 4);
    } else {
      drawRoundedRectPath(ctx, x - 34, y + 10, 10, Math.max(88, blockH - 16), 5);
    }
    ctx.fill();
    ctx.restore();
  }

  // Title frame style: editorial_rule
  if (recipe.titleStyle === 'editorial_rule') {
    ctx.save();
    const ruleW = Math.min(blockW + 40, 620);
    const ruleX = align === 'center' ? x - ruleW / 2 : x;
    ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.25)' : 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(ruleX, y - 26, ruleW, 2);
    ctx.fillRect(ruleX, y + blockH + 22, ruleW, 2);
    ctx.fillStyle = recipe.accentColor;
    ctx.fillRect(ruleX, y - 27, Math.min(120, ruleW * 0.26), 4);
    ctx.restore();
  }

  ctx.textAlign = align;
  ctx.textBaseline = 'top';

  // Main Chinese Title
  ctx.save();
  ctx.font = `${fonts.weight} ${mainFontSize}px ${fonts.display}`;
  ctx.fillStyle = inkPrimary;
  if (!isLight) {
    ctx.shadowColor = 'rgba(2, 6, 23, 0.55)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
  }
  ctx.fillText(titleText, x, y);
  ctx.restore();

  // English Subtitle (spaced tracking)
  let cursorY = y + mainFontSize + 18;
  if (subText) {
    ctx.save();
    ctx.font = `600 ${subFontSize}px ${fonts.sub}`;
    ctx.fillStyle = inkSecondary;
    const upper = subText.toUpperCase();
    // Manual wide letter spacing for clean cinema poster typography
    const tracked = upper.split('').join('\u200A');
    ctx.fillText(tracked, x, cursorY);
    ctx.restore();
    cursorY += 46;
  }

  // Quiet unboxed metadata line (custom badgeText · item count)
  if (metaLine) {
    ctx.save();
    ctx.font = `500 ${metaFontSize}px ${fonts.sub}`;
    ctx.fillStyle = inkMeta;
    ctx.fillText(metaLine, x, cursorY + 6);
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// Main Entry: Render Full 1920x1080 Emby Library Cover onto Canvas
// ============================================================================
export async function renderEmbyCoverToCanvas(params: {
  canvas: HTMLCanvasElement;
  recipe: EmbyCoverRecipe;
  posters: EmbyCoverPosterCandidate[];
  itemCount: number;
  customImageUrls?: string[];
}): Promise<void> {
  const { canvas, recipe, posters, itemCount, customImageUrls = [] } = params;
  if (canvas.width !== COVER_WIDTH) canvas.width = COVER_WIDTH;
  if (canvas.height !== COVER_HEIGHT) canvas.height = COVER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Build ordered active poster list (selectedPosterIds first, else all candidates)
  let activeCandidates: EmbyCoverPosterCandidate[] = [];
  if (recipe.selectedPosterIds && recipe.selectedPosterIds.length > 0) {
    const map = new Map(posters.map((p) => [p.id, p]));
    for (const id of recipe.selectedPosterIds) {
      const found = map.get(id);
      if (found) activeCandidates.push(found);
    }
  }
  if (activeCandidates.length === 0) {
    activeCandidates = posters.slice(0, 9);
  }

  const customCandidates: EmbyCoverPosterCandidate[] = customImageUrls.map((u, idx) => ({
    id: `custom_${idx}`,
    title: `自定义图 ${idx + 1}`,
    year: '',
    posterUrl: u,
    backdropUrl: u,
  }));
  const mergedCandidates = [...customCandidates, ...activeCandidates];

  const loadedImgs = await Promise.all(
    mergedCandidates.slice(0, 9).map((c) => loadCanvasImage(c.posterUrl))
  );
  const validImgs = loadedImgs.filter((im): im is HTMLImageElement => Boolean(im));

  // Optional backdrop image for lead item
  const leadBackdropUrl = mergedCandidates[0]?.backdropUrl || '';
  const backdropImg = leadBackdropUrl ? await loadCanvasImage(leadBackdropUrl) : null;

  ctx.clearRect(0, 0, COVER_WIDTH, COVER_HEIGHT);
  renderBackground(ctx, recipe, validImgs[0] || null, backdropImg);
  renderTexture(ctx, recipe);
  renderPosterLayout(ctx, recipe, validImgs, mergedCandidates);
  renderTypography(ctx, recipe, itemCount);
}
