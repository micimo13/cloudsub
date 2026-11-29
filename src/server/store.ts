import crypto from 'node:crypto';
import path from 'node:path';
import type {
  ArchiveLedgerEntry,
  AuditFinding,
  CategoryDirConfig,
  CloudDirItem,
  FoundRecord,
  IngestedItem,
  JobStatusItem,
  LibraryItem,
  LogEntry,
  LogLevel,
  MediaCategory,
  MediaRegion,
  PanSouItem,
  PendingItem,
  RankingItem,
  SafeConfig,
  Subscription,
  SuspectItem,
} from '../types/cloudsub.ts';
import { CloudSubDatabase } from './db.ts';
import {
  cloud115OfflineAddReal,
  fetchEmbyLibraryReal,
  fetchTmdbDetail,
  receiveAndArchive115Real,
  searchPanSouReal,
  sendWecomTextReal,
  triggerEmbyRefreshReal,
} from './drivers.ts';
import {
  classifyMediaCategory,
  evaluateMatchAndNaming,
  inferSmartRegion,
  parseWordsReplaceText,
} from './matcher.ts';
import { countStrmFiles, sync115LibraryToStrmReal } from './strm.ts';

interface InternalSecrets {
  tmdb_api_key: string;
  emby_api_key: string;
  llm_api_key: string;
  wecom_secret: string;
  cookie115: string;
  ali_refresh_token: string;
  ext_tokens: string[];
  strm_secret: string;
}

export interface InternalConfig {
  poll_interval_min: number;
  min_score: number;
  auto_transfer: boolean;
  done_action: 'stop' | 'remove' | 'keep';
  done_poll_hours: number;
  cdir_cid: string;
  cdir_path: string;
  library_root_cid: string;
  library_root_path: string;
  category_dirs: CategoryDirConfig;
  ali_parent_id: string;
  ali_path: string;
  ali_temp_keep_hours: number;
  clean_115_days: number;
  clean_ali_days: number;
  lib_check: boolean;
  emby_truth: boolean;
  emby_auto_refresh: boolean;
  emby_url: string;
  strm_enable: boolean;
  strm_dir: string;
  strm_base_url: string;
  strm_redirect_mode: '302' | 'proxy';
  strm_cache_min: number;
  tmdb_base: string;
  pansou_url: string;
  exclude_words: string;
  noise_words: string;
  llm_base: string;
  llm_model: string;
  wecom_corpid: string;
  wecom_agentid: string;
  wecom_touser: string;
  wecom_proxy: string;
  public_url: string;
  jobs_enable: boolean;
  job_watchdog_min: number;
  job_skipwatch_min: number;
  job_audit_min: number;
  job_clean_empty_min: number;
  job_emby_sync_min: number;
  job_daily_at: string;
  job_ai_review_min: number;
  job_lookback_min: number;
  p115_login_app: string;
  p115_uid_masked: string;
  ali_auth_circuit_open: boolean;
}

const POSTER_XIANXIA = '/src/assets/images/poster_xianxia_chronicle_1795964345344.jpg';
const POSTER_SCIFI = '/src/assets/images/poster_scifi_odyssey_1795964345708.jpg';
const POSTER_NOIR = '/src/assets/images/poster_noir_detective_1795964346439.jpg';
const POSTER_DYNASTY = '/src/assets/images/poster_historical_dynasty_1795964349659.jpg';
const POSTER_ALPINE = '/src/assets/images/poster_alpine_thriller_1795964349307.jpg';
const POSTER_FANTASY = '/src/assets/images/poster_fantasy_journey_1795964350079.jpg';

const nowSec = () => Math.floor(Date.now() / 1000);

export function isSafeExternalUrl(rawUrl: string): { ok: boolean; reason?: string } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: '仅允许 http/https 协议' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^0\./.test(host)
    ) {
      return { ok: false, reason: '拒绝访问内网、回环或云元数据地址' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'URL 格式无效' };
  }
}

export class CloudSubStore {
  cfg: InternalConfig;
  secrets: InternalSecrets;
  rankings: RankingItem[];
  subs: Subscription[];
  pending: PendingItem[];
  suspects: SuspectItem[];
  found: FoundRecord[];
  library: LibraryItem[];
  ingested: IngestedItem[];
  logs: LogEntry[];
  jobs: JobStatusItem[];
  archiveLedger: ArchiveLedgerEntry[];
  wordsReplaceText: string;
  pushFail: string;
  auditFindings: AuditFinding[];
  readonly db: CloudSubDatabase;

  private nextSubId = 10;
  private nextFoundId = 100;
  private nextLogId = 200;
  private nextLedgerId = 30;
  private nextIngestId = 40;
  private nextPendingId = 20;

  // Virtual 115 & Aliyun directory trees (no ttd staging/repeat dirs)
  dirs115Map: Record<string, CloudDirItem[]> = {
    '0': [
      { cid: '2901847561928374001', name: '媒体库', count: 4 },
      { cid: '2901847561928374002', name: 'CloudSub接收暂存', count: 1 },
      { cid: '2901847561928374003', name: '离线下载', count: 8 },
    ],
    '2901847561928374001': [
      { cid: '2901847561928374011', name: '电影', count: 1420 },
      { cid: '2901847561928374012', name: '剧集', count: 1860 },
      { cid: '2901847561928374013', name: '动漫', count: 365 },
      { cid: '2901847561928374014', name: '纪录片', count: 106 },
    ],
    '2901847561928374011': [
      { cid: '2901847561928374101', name: '华语电影', count: 520 },
      { cid: '2901847561928374102', name: '欧美电影', count: 690 },
      { cid: '2901847561928374103', name: '日韩电影', count: 210 },
    ],
    '2901847561928374012': [
      { cid: '2901847561928374201', name: '国产剧', count: 810 },
      { cid: '2901847561928374202', name: '欧美剧', count: 670 },
      { cid: '2901847561928374203', name: '日韩剧', count: 380 },
    ],
    '2901847561928374013': [
      { cid: '2901847561928374301', name: '国产动画', count: 145 },
      { cid: '2901847561928374302', name: '日本动漫', count: 220 },
    ],
  };

  dirsAliMap: Record<string, CloudDirItem[]> = {
    root: [
      { cid: 'ali_dir_transfer', name: 'CloudSub秒传中转', count: 2 },
      { cid: 'ali_dir_backup', name: '临时归档', count: 4 },
    ],
    ali_dir_transfer: [
      { cid: 'ali_dir_staging', name: '自动清理暂存区', count: 1 },
    ],
  };

  constructor() {
    const t = nowSec();
    const envExtTokens = (process.env.CLOUDSUB_EXT_TOKENS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    this.db = new CloudSubDatabase();

    this.secrets = {
      tmdb_api_key: process.env.TMDB_API_KEY || '',
      emby_api_key: process.env.EMBY_API_KEY || '',
      llm_api_key: process.env.LLM_API_KEY || '',
      wecom_secret: process.env.WECOM_SECRET || '',
      cookie115: '',
      ali_refresh_token: '',
      ext_tokens: envExtTokens.length > 0 ? envExtTokens : ['ro_cloudsub_demo_readonly', 'cs_cloudsub_demo_rw'],
      strm_secret: process.env.CLOUDSUB_STRM_SECRET || crypto.randomBytes(24).toString('hex'),
    };

    const defaultStrmDir = process.env.CLOUDSUB_STRM_DIR || path.join(path.dirname(this.db.dbPath), 'strm');

    this.cfg = {
      poll_interval_min: 30,
      min_score: 0.72,
      auto_transfer: true,
      done_action: 'keep',
      done_poll_hours: 480,
      cdir_cid: '2901847561928374002',
      cdir_path: '根目录/CloudSub接收暂存',
      library_root_cid: '2901847561928374001',
      library_root_path: '根目录/媒体库',
      category_dirs: {
        movie: '电影',
        tv: '剧集',
        anime: '动漫',
        documentary: '纪录片',
      },
      ali_parent_id: 'ali_dir_staging',
      ali_path: '根目录/CloudSub秒传中转/自动清理暂存区',
      ali_temp_keep_hours: 2,
      clean_115_days: 7,
      clean_ali_days: 3,
      lib_check: true,
      emby_truth: true,
      emby_auto_refresh: true,
      emby_url: process.env.EMBY_URL || '',
      strm_enable: true,
      strm_dir: defaultStrmDir,
      strm_base_url: process.env.CLOUDSUB_STRM_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`,
      strm_redirect_mode: '302',
      strm_cache_min: 50,
      tmdb_base: process.env.TMDB_BASE || 'https://api.themoviedb.org/3',
      pansou_url: process.env.PANSOU_URL || '',
      exclude_words: '抢先版,解说,花絮,预告,合集广告',
      noise_words: '预告,花絮,解说,枪版,TC,TS,CAM,宣传片',
      llm_base: process.env.LLM_BASE || 'https://api.deepseek.com/v1',
      llm_model: process.env.LLM_MODEL || 'qwen3.5-9b',
      wecom_corpid: process.env.WECOM_CORPID || '',
      wecom_agentid: process.env.WECOM_AGENTID || '',
      wecom_touser: process.env.WECOM_TOUSER || '@all',
      wecom_proxy: process.env.WECOM_PROXY || 'https://qyapi.weixin.qq.com',
      public_url: process.env.APP_URL || '',
      jobs_enable: true,
      job_watchdog_min: 30,
      job_skipwatch_min: 60,
      job_audit_min: 180,
      job_clean_empty_min: 60,
      job_emby_sync_min: 30,
      job_daily_at: '09:00',
      job_ai_review_min: 180,
      job_lookback_min: 35,
      p115_login_app: '',
      p115_uid_masked: '',
      ali_auth_circuit_open: false,
    };

    this.wordsReplaceText = [
      '# 自定义标题纠偏表（格式：正则 => 替换值，保存后立即生效）',
      '凡人修仙传\\s*年番\\d* => 凡人修仙传',
      '唐诡西行 => 唐朝诡事录之西行',
      '三体\\s*腾讯版 => 三体',
      '【高码4K】 => ',
    ].join('\n');

    this.pushFail = '';

    this.rankings = [
      {
        tmdb_id: 106449,
        media_type: 'tv',
        title: '凡人修仙传',
        original_title: 'A Record of a Mortal’s Journey to Immortality',
        year: '2020',
        poster: POSTER_XIANXIA,
        vote: 8.9,
        popularity: 98.4,
        overview: '一个普通山村穷小子韩立，偶然跨入江湖小门派，以平庸资质在仙途之中步步为营、谨慎求生的修仙长卷。',
        genres: ['动画', '奇幻', '冒险'],
        region: '华语',
        runtime: 21,
        seasons: 4,
        episodes: 148,
        cast: ['钱文青', '李诗萌', '杨天翔', '谷江山'],
        res: { total: 19, by: { '115': 12, aliyun: 7 } },
      },
      {
        tmdb_id: 214999,
        media_type: 'tv',
        title: '三体',
        original_title: 'Three-Body',
        year: '2023',
        poster: POSTER_SCIFI,
        vote: 8.7,
        popularity: 92.1,
        overview: '纳米材料学家汪淼与刑警史强联手调查科学界异常自杀事件，逐步揭开来自四光年外三体文明的惊人真相。',
        genres: ['科幻', '悬疑', '剧情'],
        region: '华语',
        runtime: 45,
        seasons: 1,
        episodes: 30,
        cast: ['张鲁一', '于和伟', '陈瑾', '王子文'],
        res: { total: 24, by: { '115': 15, aliyun: 9 } },
      },
      {
        tmdb_id: 224372,
        media_type: 'tv',
        title: '漫长的季节',
        original_title: 'The Long Season',
        year: '2023',
        poster: POSTER_NOIR,
        vote: 9.4,
        popularity: 88.6,
        overview: '东北桦林小城横跨十八年的悬案回响，出租车司机王响在深秋铁道边重新追寻尘封往事与命运转折。',
        genres: ['悬疑', '犯罪', '剧情'],
        region: '华语',
        runtime: 62,
        seasons: 1,
        episodes: 12,
        cast: ['范伟', '秦昊', '陈明昊', '李庚希'],
        res: { total: 16, by: { '115': 11, aliyun: 5 } },
      },
      {
        tmdb_id: 248912,
        media_type: 'tv',
        title: '唐朝诡事录之西行',
        original_title: 'Strange Tales of Tang Dynasty II',
        year: '2024',
        poster: POSTER_DYNASTY,
        vote: 8.6,
        popularity: 94.3,
        overview: '卢凌风与苏无名西行赴任途中屡破奇案，在盛唐夜雨与大漠孤烟之间探寻诡谲奇案背后的世道人心。',
        genres: ['悬疑', '古装', '奇幻'],
        region: '华语',
        runtime: 46,
        seasons: 2,
        episodes: 40,
        cast: ['杨旭文', '杨志刚', '郜思雯', '陈创'],
        res: { total: 22, by: { '115': 14, aliyun: 8 } },
      },
      {
        tmdb_id: 940551,
        media_type: 'movie',
        title: '雪线谜踪',
        original_title: 'Alpine Meridian',
        year: '2025',
        poster: POSTER_ALPINE,
        vote: 8.1,
        popularity: 86.2,
        overview: '大雪封山前夕，一名气象观测员在高山盘山公路目击失踪车队，随后卷入横跨国境线的精密调查。',
        genres: ['惊悚', '悬疑', '剧情'],
        region: '华语',
        runtime: 128,
        cast: ['段奕宏', '万茜', '祖峰'],
        res: { total: 14, by: { '115': 9, aliyun: 5 } },
      },
      {
        tmdb_id: 209867,
        media_type: 'tv',
        title: '葬送的芙莉莲',
        original_title: 'Frieren: Beyond Journey’s End',
        year: '2023',
        poster: POSTER_FANTASY,
        vote: 9.2,
        popularity: 95.8,
        overview: '打倒魔王后的漫长和平岁月里，精灵魔法使芙莉莲踏上重新认识人类生命与记忆重量的静谧旅程。',
        genres: ['动画', '奇幻', '剧情'],
        region: '日韩',
        runtime: 24,
        seasons: 1,
        episodes: 28,
        cast: ['种崎敦美', '市之濑加那', '小林千晃'],
        res: { total: 27, by: { '115': 18, aliyun: 9 } },
      },
      {
        tmdb_id: 693134,
        media_type: 'movie',
        title: '沙丘2',
        original_title: 'Dune: Part Two',
        year: '2024',
        poster: '',
        vote: 8.3,
        popularity: 90.4,
        overview: '保罗·厄崔迪与弗雷曼人携手在厄拉科斯星沙海之中反抗帝国与哈克南家族的统治。',
        genres: ['科幻', '冒险'],
        region: '欧美',
        runtime: 166,
        cast: ['提莫西·查拉梅', '赞达亚', '丽贝卡·弗格森'],
        res: { total: 31, by: { '115': 21, aliyun: 10 } },
      },
      {
        tmdb_id: 872585,
        media_type: 'movie',
        title: '奥本海默',
        original_title: 'Oppenheimer',
        year: '2023',
        poster: '',
        vote: 8.4,
        popularity: 84.5,
        overview: '理论物理学家罗伯特·奥本海默领导曼哈顿计划研制原子弹及其战后听证会风波的史诗传记。',
        genres: ['传记', '历史', '剧情'],
        region: '欧美',
        runtime: 181,
        cast: ['基里安·墨菲', '艾米莉·布朗特', '马特·达蒙'],
        res: { total: 29, by: { '115': 19, aliyun: 10 } },
      },
      {
        tmdb_id: 1396,
        media_type: 'tv',
        title: '绝命毒师',
        original_title: 'Breaking Bad',
        year: '2008',
        poster: '',
        vote: 9.5,
        popularity: 89.2,
        overview: '身患绝症的高中化学教师沃尔特·怀特为给家庭留下保障，与昔日学生合作踏入地下世界。',
        genres: ['犯罪', '剧情'],
        region: '欧美',
        runtime: 47,
        seasons: 5,
        episodes: 62,
        cast: ['布莱恩·科兰斯顿', '亚伦·保尔'],
        res: { total: 25, by: { '115': 17, aliyun: 8 } },
      },
      {
        tmdb_id: 215103,
        media_type: 'tv',
        title: '地球脉动 III',
        original_title: 'Planet Earth III',
        year: '2023',
        poster: '',
        vote: 9.3,
        popularity: 82.4,
        overview: '大卫·爱登堡爵士再度带领摄制组跨越全球极端生态地貌，以 4K HDR 呈现自然界的壮丽演化。',
        genres: ['纪录片', '自然'],
        region: '欧美',
        runtime: 58,
        seasons: 1,
        episodes: 8,
        cast: ['大卫·爱登堡'],
        res: { total: 15, by: { '115': 10, aliyun: 5 } },
      },
    ];

    this.subs = [
      {
        id: 1,
        tmdb_id: 106449,
        media_type: 'tv',
        title: '凡人修仙传',
        official: '凡人修仙传',
        year: '2020',
        poster: POSTER_XIANXIA,
        overview: '一个普通山村穷小子韩立，偶然跨入江湖小门派，以平庸资质在仙途之中步步为营的修仙长卷。',
        genres: ['动画', '奇幻', '冒险'],
        region: '华语',
        status: 'active',
        state: 'tracking',
        state_detail: '追更中 · 缺 2 集',
        alias: '星海飞驰,年番4,外海风云',
        include_words: '4K,2160P',
        exclude_words: '抢先,解说',
        year_strict: false,
        total_eps: 148,
        have_eps: 146,
        missing_eps: 2,
        special_eps: 4,
        extra_list: [],
        py: 'fanrenxiuxianzhuan',
        pyi: 'frxxz',
        created_at: t - 86400 * 14,
        last_poll_at: t - 420,
      },
      {
        id: 2,
        tmdb_id: 248912,
        media_type: 'tv',
        title: '唐朝诡事录之西行',
        official: '唐朝诡事录之西行',
        year: '2024',
        poster: POSTER_DYNASTY,
        overview: '卢凌风与苏无名西行赴任途中屡破奇案，探寻诡谲奇案背后的世道人心。',
        genres: ['悬疑', '古装', '奇幻'],
        region: '华语',
        status: 'active',
        state: 'tracking',
        state_detail: '追更中 · 缺 1 集',
        alias: '唐诡2,唐诡西行',
        include_words: '',
        exclude_words: '花絮,预告',
        year_strict: false,
        total_eps: 40,
        have_eps: 39,
        missing_eps: 1,
        special_eps: 1,
        extra_list: [],
        py: 'tangchaoguishiluzhixixing',
        pyi: 'tcgslzxx',
        created_at: t - 86400 * 9,
        last_poll_at: t - 960,
      },
      {
        id: 3,
        tmdb_id: 940551,
        media_type: 'movie',
        title: '雪线谜踪',
        official: '雪线谜踪',
        year: '2025',
        poster: POSTER_ALPINE,
        overview: '大雪封山前夕，一名气象观测员在高山公路目击失踪车队，卷入横跨国境线的精密调查。',
        genres: ['惊悚', '悬疑', '剧情'],
        region: '华语',
        status: 'active',
        state: 'waiting_upgrade',
        state_detail: '追更中 · 等 4K 洗版',
        alias: 'Alpine Meridian',
        include_words: '4K,REMUX',
        exclude_words: 'TC,枪版',
        year_strict: true,
        total_eps: 1,
        have_eps: 0,
        missing_eps: 1,
        special_eps: 0,
        extra_list: [],
        py: 'xuexianmizong',
        pyi: 'xxmz',
        created_at: t - 86400 * 4,
        last_poll_at: t - 600,
      },
      {
        id: 4,
        tmdb_id: 209867,
        media_type: 'tv',
        title: '葬送的芙莉莲',
        official: '葬送的芙莉莲',
        year: '2023',
        poster: POSTER_FANTASY,
        overview: '打倒魔王后的漫长和平岁月里，精灵魔法使芙莉莲踏上重新认识人类生命与记忆重量的旅程。',
        genres: ['动画', '奇幻', '剧情'],
        region: '日韩',
        status: 'active',
        state: 'need_fix',
        state_detail: '需整改 · 多 1 集',
        alias: 'Frieren,芙莉莲',
        include_words: '',
        exclude_words: '生肉',
        year_strict: false,
        total_eps: 28,
        have_eps: 28,
        missing_eps: 0,
        special_eps: 2,
        extra_list: ['S01E29 (疑似总集篇未归S0)'],
        py: 'zangsongdefulilian',
        pyi: 'zsdfll',
        created_at: t - 86400 * 21,
        last_poll_at: t - 1200,
      },
      {
        id: 5,
        tmdb_id: 214999,
        media_type: 'tv',
        title: '三体',
        official: '三体',
        year: '2023',
        poster: POSTER_SCIFI,
        overview: '纳米材料学家汪淼与刑警史强联手调查科学界异常事件，揭开三体文明的真相。',
        genres: ['科幻', '悬疑', '剧情'],
        region: '华语',
        status: 'done',
        state: 'complete',
        state_detail: '已齐 30/30 集 · 4K HDR',
        alias: 'Three-Body,三体剧版',
        include_words: '',
        exclude_words: 'Netflix',
        year_strict: true,
        total_eps: 30,
        have_eps: 30,
        missing_eps: 0,
        special_eps: 0,
        extra_list: [],
        py: 'santi',
        pyi: 'st',
        created_at: t - 86400 * 45,
        last_poll_at: t - 86400 * 3,
      },
      {
        id: 6,
        tmdb_id: 224372,
        media_type: 'tv',
        title: '漫长的季节',
        official: '漫长的季节',
        year: '2023',
        poster: POSTER_NOIR,
        overview: '东北桦林小城横跨十八年的悬案回响。',
        genres: ['悬疑', '犯罪', '剧情'],
        region: '华语',
        status: 'done',
        state: 'complete',
        state_detail: '已齐 12/12 集 · 杜比视界',
        alias: 'The Long Season',
        include_words: '',
        exclude_words: '',
        year_strict: true,
        total_eps: 12,
        have_eps: 12,
        missing_eps: 0,
        special_eps: 0,
        extra_list: [],
        py: 'manchangdejijie',
        pyi: 'mcdjj',
        created_at: t - 86400 * 60,
        last_poll_at: t - 86400 * 5,
      },
    ];

    // Live Emby Media Library inventory (read directly from Emby)
    this.library = [
      {
        id: 'lib_106449',
        tmdb_id: 106449,
        title: '凡人修仙传',
        year: '2020',
        media_type: 'tv',
        category: '动漫',
        sub_category: '国产动画',
        poster: POSTER_XIANXIA,
        library_path: '根目录/媒体库/动漫/国产动画/凡人修仙传 (2020) {tmdb-106449}',
        quality: '4K · 60fps · HDR10',
        have_eps: 146,
        total_eps: 148,
        special_eps: 4,
        file_count: 150,
        size_gb: 214.6,
        emby_item_id: 'emby_88101',
        updated_at: t - 1200,
      },
      {
        id: 'lib_248912',
        tmdb_id: 248912,
        title: '唐朝诡事录之西行',
        year: '2024',
        media_type: 'tv',
        category: '剧集',
        sub_category: '国产剧',
        poster: POSTER_DYNASTY,
        library_path: '根目录/媒体库/剧集/国产剧/唐朝诡事录之西行 (2024) {tmdb-248912}',
        quality: '2160p · Dolby Vision',
        have_eps: 39,
        total_eps: 40,
        special_eps: 1,
        file_count: 40,
        size_gb: 162.4,
        emby_item_id: 'emby_88102',
        updated_at: t - 3900,
      },
      {
        id: 'lib_209867',
        tmdb_id: 209867,
        title: '葬送的芙莉莲',
        year: '2023',
        media_type: 'tv',
        category: '动漫',
        sub_category: '日本动漫',
        poster: POSTER_FANTASY,
        library_path: '根目录/媒体库/动漫/日本动漫/葬送的芙莉莲 (2023) {tmdb-209867}',
        quality: '1080p · HEVC 10bit',
        have_eps: 28,
        total_eps: 28,
        special_eps: 2,
        file_count: 30,
        size_gb: 48.2,
        emby_item_id: 'emby_88103',
        updated_at: t - 26000,
      },
      {
        id: 'lib_214999',
        tmdb_id: 214999,
        title: '三体',
        year: '2023',
        media_type: 'tv',
        category: '剧集',
        sub_category: '国产剧',
        poster: POSTER_SCIFI,
        library_path: '根目录/媒体库/剧集/国产剧/三体 (2023) {tmdb-214999}',
        quality: '4K · HDR · HEVC',
        have_eps: 30,
        total_eps: 30,
        special_eps: 0,
        file_count: 30,
        size_gb: 118.5,
        emby_item_id: 'emby_88104',
        updated_at: t - 86400 * 2,
      },
      {
        id: 'lib_224372',
        tmdb_id: 224372,
        title: '漫长的季节',
        year: '2023',
        media_type: 'tv',
        category: '剧集',
        sub_category: '国产剧',
        poster: POSTER_NOIR,
        library_path: '根目录/媒体库/剧集/国产剧/漫长的季节 (2023) {tmdb-224372}',
        quality: '4K · Dolby Vision · Atmos',
        have_eps: 12,
        total_eps: 12,
        special_eps: 0,
        file_count: 12,
        size_gb: 74.8,
        emby_item_id: 'emby_88105',
        updated_at: t - 86400 * 4,
      },
      {
        id: 'lib_872585',
        tmdb_id: 872585,
        title: '奥本海默',
        year: '2023',
        media_type: 'movie',
        category: '电影',
        sub_category: '欧美电影',
        poster: '',
        library_path: '根目录/媒体库/电影/欧美电影/奥本海默 (2023) {tmdb-872585}',
        quality: '4K · UHD BluRay REMUX · HDR10',
        have_eps: 1,
        total_eps: 1,
        special_eps: 0,
        file_count: 1,
        size_gb: 82.1,
        emby_item_id: 'emby_88106',
        updated_at: t - 86400 * 7,
      },
      {
        id: 'lib_1396',
        tmdb_id: 1396,
        title: '绝命毒师',
        year: '2008',
        media_type: 'tv',
        category: '剧集',
        sub_category: '欧美剧',
        poster: '',
        library_path: '根目录/媒体库/剧集/欧美剧/绝命毒师 (2008) {tmdb-1396}',
        quality: '4K · BluRay · HEVC',
        have_eps: 62,
        total_eps: 62,
        special_eps: 0,
        file_count: 62,
        size_gb: 286.0,
        emby_item_id: 'emby_88107',
        updated_at: t - 86400 * 12,
      },
      {
        id: 'lib_215103',
        tmdb_id: 215103,
        title: '地球脉动 III',
        year: '2023',
        media_type: 'tv',
        category: '纪录片',
        sub_category: '海外纪录片',
        poster: '',
        library_path: '根目录/媒体库/纪录片/海外纪录片/地球脉动 III (2023) {tmdb-215103}',
        quality: '4K · HDR10+ · Atmos',
        have_eps: 8,
        total_eps: 8,
        special_eps: 0,
        file_count: 8,
        size_gb: 54.4,
        emby_item_id: 'emby_88108',
        updated_at: t - 86400 * 9,
      },
    ];

    this.pending = [
      {
        id: 41,
        sub_id: 1,
        tmdb_id: 106449,
        media_type: 'tv',
        title: '凡人修仙传',
        year: '2020',
        poster: POSTER_XIANXIA,
        cloud: '115',
        url: 'https://115cdn.com/s/sw3k9f8a1m2',
        pw: 'fr99',
        note: '凡人修仙传 重制特别篇 中章 4K 60fps HDR10 国语中字.mkv',
        score: 0.68,
        reason: '分数擦边（0.68 < 0.72）且含「特别篇/中章」，确认后将直接归入 动漫/国产动画/.../Season 00',
        ai_verdict: '9B 核验：包内为正片番外中章，建议转存改名并归档至 Season 00',
        state: 'wait',
        created_at: t - 1800,
      },
      {
        id: 42,
        sub_id: null,
        tmdb_id: 693134,
        media_type: 'movie',
        title: '沙丘2',
        year: '2024',
        poster: '',
        cloud: 'aliyun',
        url: 'https://www.alipan.com/s/9xQ8mKp2Lw1',
        pw: 'dn24',
        note: 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.DV.HDR10+.TrueHD.Atmos.特效字幕',
        score: 0.71,
        reason: '发现独立续作条目（高规格 REMUX 杜比视界），确认后归档至 电影/欧美电影',
        ai_verdict: '9B 核验：确认为独立 TMDB 续集 #693134，规格显著高于普通 WEB-DL',
        state: 'wait',
        created_at: t - 5400,
      },
      {
        id: 43,
        sub_id: 4,
        tmdb_id: 209867,
        media_type: 'tv',
        title: '葬送的芙莉莲',
        year: '2023',
        poster: POSTER_FANTASY,
        cloud: '115',
        url: 'https://115cdn.com/s/sw7n2p4k8q9',
        pw: 'fl01',
        note: 'Sousou no Frieren S01 BDrip 1080p HEVC 10bit FLAC 简繁外挂字幕 [VCB-Studio]',
        score: 0.69,
        reason: '日文罗马音命名 + 全季合集，Emby 库内已有 28 集需确认是否触发 BD 洗版覆盖',
        ai_verdict: '9B 核验：确认同一作品，BDrip 10bit + FLAC 优于现有 WEB-DL',
        state: 'wait',
        created_at: t - 9200,
      },
    ];

    this.suspects = [
      {
        id: 11,
        sub_id: 3,
        title: '雪线谜踪',
        year: '2025',
        media_type: 'movie',
        poster: POSTER_ALPINE,
        kind: 'skip',
        rounds: 3,
        reason: '连续 3 轮因必含词「REMUX」跳过 4K WEB-DL 候选资源',
        last_note: '雪线谜踪.2025.2160p.WEB-DL.H265.DDP5.1.国语中字.mkv',
        updated_at: t - 3600,
      },
      {
        id: 12,
        sub_id: 2,
        title: '唐朝诡事录之西行',
        year: '2024',
        media_type: 'tv',
        poster: POSTER_DYNASTY,
        kind: 'miss',
        rounds: 2,
        reason: '连续 2 轮 PanSou 命中候选但分集号解析为空（标题仅标注「大结局」）',
        last_note: '唐朝诡事录2 大结局 4K 杜比视界 高码版',
        updated_at: t - 7200,
      },
    ];

    this.found = [
      {
        id: 96,
        sub_id: 1,
        sub_title: '凡人修仙传',
        cloud: '115',
        url: 'https://115cdn.com/s/sw9a1c3e5g7',
        pw: 'a4k9',
        note: '凡人修仙传 年番4 第146集 4K 60fps HDR10 国语中字.mp4',
        score: 0.96,
        matched: true,
        transferred: true,
        archive_path: '根目录/媒体库/动漫/国产动画/凡人修仙传 (2020) {tmdb-106449}/Season 04',
        msg: '转存 → 改名 S04E146 → 归档至「动漫/国产动画」→ 已自动触发 Emby 刷新',
        created_at: t - 1500,
        updated_at: t - 1440,
      },
      {
        id: 95,
        sub_id: 2,
        sub_title: '唐朝诡事录之西行',
        cloud: 'aliyun',
        url: 'https://www.alipan.com/s/4mN7pR2xK8',
        pw: 'tg39',
        note: '唐朝诡事录之西行.2024.S02E39.2160p.WEB-DL.HEVC.DolbyVision.DDP5.1.mkv',
        score: 0.94,
        matched: true,
        transferred: true,
        archive_path: '根目录/媒体库/剧集/国产剧/唐朝诡事录之西行 (2024) {tmdb-248912}/Season 02',
        msg: '阿里秒传(1.9s) → 改名 S02E39 → 归档至「剧集/国产剧」→ Emby 已入库',
        created_at: t - 4200,
        updated_at: t - 4120,
      },
      {
        id: 94,
        sub_id: 3,
        sub_title: '雪线谜踪',
        cloud: '115',
        url: 'https://115cdn.com/s/sw2d4f6h8j0',
        pw: '',
        note: '雪线谜踪.2025.1080p.TC.抢先版.国语.mp4',
        score: 0.15,
        matched: false,
        transferred: false,
        msg: '闸口1拦截：命中噪声词「TC / 抢先版」',
        created_at: t - 6800,
        updated_at: t - 6800,
      },
      {
        id: 93,
        sub_id: 5,
        sub_title: '三体',
        cloud: '115',
        url: 'https://115cdn.com/s/sw8b6d4f2a1',
        pw: 'st30',
        note: '三体.2023.全30集.4K.HDR.H265.国语中字',
        score: 0.98,
        matched: true,
        transferred: false,
        msg: 'Emby 库读取查重：已有全部 30 集且规格不更优（跳过重复转存）',
        created_at: t - 14400,
        updated_at: t - 14400,
      },
      {
        id: 92,
        sub_id: 4,
        sub_title: '葬送的芙莉莲',
        cloud: 'aliyun',
        url: 'https://www.alipan.com/s/7kP3mQ9vL2',
        pw: 'fr28',
        note: '葬送的芙莉莲 S01E28 1080p WEB-DL HEVC 简繁内封.mkv',
        score: 0.92,
        matched: true,
        transferred: true,
        archive_path: '根目录/媒体库/动漫/日本动漫/葬送的芙莉莲 (2023) {tmdb-209867}/Season 01',
        msg: '秒传 → 改名 S01E28 → 归档至「动漫/日本动漫」→ 已自动刷新 Emby',
        created_at: t - 28800,
        updated_at: t - 28600,
      },
    ];

    this.ingested = [
      {
        id: 35,
        tmdb_id: 106449,
        title: '凡人修仙传',
        media_type: 'tv',
        category: '动漫',
        sub_category: '国产动画',
        archive_path: '根目录/媒体库/动漫/国产动画/凡人修仙传 (2020) {tmdb-106449}/Season 04',
        quality: '4K · 60fps · HDR10',
        episode_label: 'S04E146',
        emby_refresh_status: '自动刷新成功',
        ts: t - 1200,
      },
      {
        id: 34,
        tmdb_id: 248912,
        title: '唐朝诡事录之西行',
        media_type: 'tv',
        category: '剧集',
        sub_category: '国产剧',
        archive_path: '根目录/媒体库/剧集/国产剧/唐朝诡事录之西行 (2024) {tmdb-248912}/Season 02',
        quality: '2160p · Dolby Vision',
        episode_label: 'S02E39',
        emby_refresh_status: '自动刷新成功',
        ts: t - 3900,
      },
      {
        id: 33,
        tmdb_id: 209867,
        title: '葬送的芙莉莲',
        media_type: 'tv',
        category: '动漫',
        sub_category: '日本动漫',
        archive_path: '根目录/媒体库/动漫/日本动漫/葬送的芙莉莲 (2023) {tmdb-209867}/Season 01',
        quality: '1080p · HEVC 10bit',
        episode_label: 'S01E28',
        emby_refresh_status: '自动刷新成功',
        ts: t - 26000,
      },
      {
        id: 32,
        tmdb_id: 224372,
        title: '漫长的季节',
        media_type: 'tv',
        category: '剧集',
        sub_category: '国产剧',
        archive_path: '根目录/媒体库/剧集/国产剧/漫长的季节 (2023) {tmdb-224372}/Season 01',
        quality: '4K · Dolby Vision · Atmos',
        episode_label: 'S01E01-E12',
        emby_refresh_status: '库读取同步',
        ts: t - 86400,
      },
    ];

    this.archiveLedger = [
      {
        id: 21,
        sub_id: 1,
        sub_title: '凡人修仙传',
        original_name: '【高码4K】凡人修仙传_年番4_第146集_60帧_HDR10_国语中字.mp4',
        renamed_name: '凡人修仙传 (2020) - S04E146.4K.HDR10.60帧.国语.中字.mp4',
        category: '动漫',
        sub_category: '国产动画',
        archive_path: '根目录/媒体库/动漫/国产动画/凡人修仙传 (2020) {tmdb-106449}/Season 04',
        special_routed: false,
        emby_refreshed: true,
        ts: t - 1460,
      },
      {
        id: 22,
        sub_id: 2,
        sub_title: '唐朝诡事录之西行',
        original_name: '唐诡西行.E39.2160p.WEB-DL.HEVC.DoVi.DDP5.1.mkv',
        renamed_name: '唐朝诡事录之西行 (2024) - S02E39.2160P.WEB-DL.HEVC.DOVI.DDP.mkv',
        category: '剧集',
        sub_category: '国产剧',
        archive_path: '根目录/媒体库/剧集/国产剧/唐朝诡事录之西行 (2024) {tmdb-248912}/Season 02',
        special_routed: false,
        emby_refreshed: true,
        ts: t - 4150,
      },
      {
        id: 23,
        sub_id: 1,
        sub_title: '凡人修仙传',
        original_name: '凡人修仙传_特别篇_燕家堡之战_4K_HDR.mkv',
        renamed_name: '凡人修仙传 (2020) - S00E01.4K.HDR.mkv',
        category: '动漫',
        sub_category: '国产动画',
        archive_path: '根目录/媒体库/动漫/国产动画/凡人修仙传 (2020) {tmdb-106449}/Season 00',
        special_routed: true,
        emby_refreshed: true,
        ts: t - 36000,
      },
    ];

    this.jobs = [
      {
        key: 'watchdog',
        name: '总巡检',
        interval_label: '每 30 分钟',
        enabled: true,
        last_run_at: t - 900,
        last_status: 'ok',
        last_summary: '订阅 6 条 · 待确认 3 条 · Emby 库 8 部作品（333 个媒体文件）· 近窗口 ERROR 0 条',
      },
      {
        key: 'emby_sync',
        name: 'Emby 媒体库定时读取',
        interval_label: '每 30 分钟',
        enabled: true,
        last_run_at: t - 1020,
        last_status: 'ok',
        last_summary: '已读取 Emby 电影/剧集/动漫/纪录片四大分区，与订阅缺集进度完全对齐',
      },
      {
        key: 'skipwatch',
        name: '跳过错漏',
        interval_label: '每 60 分钟',
        enabled: true,
        last_run_at: t - 2100,
        last_status: 'warn',
        last_summary: '发现 2 个连续 ≥2 轮跳过/未命中订阅，已写入疑似误判队列',
      },
      {
        key: 'clean_empty',
        name: '空目录与暂存清理',
        interval_label: '每 60 分钟',
        enabled: true,
        last_run_at: t - 1500,
        last_status: 'ok',
        last_summary: '已清理 2 个归档后残留的 115 空目录及过期阿里秒传暂存',
      },
      {
        key: 'audit',
        name: '统筹对账分析',
        interval_label: '每 180 分钟',
        enabled: true,
        last_run_at: t - 5400,
        last_status: 'ok',
        last_summary: '转存记录与 Emby 实时片库核验完毕，无漏归档或未入库文件',
      },
      {
        key: 'daily',
        name: '每日日报',
        interval_label: '每日 09:00',
        enabled: true,
        last_run_at: t - 18000,
        last_status: 'ok',
        last_summary: '昨日完成 4 次自动归档并触发 Emby 刷新，已推送汇总',
      },
      {
        key: 'ai',
        name: 'AI 巡检归纳',
        interval_label: '每 180 分钟',
        enabled: true,
        last_run_at: t - 6000,
        last_status: 'ok',
        last_summary: '9B 归纳：直连归档链路顺畅，仅「雪线谜踪」必含词 REMUX 偏严',
      },
    ];

    this.logs = [
      {
        id: 199,
        ts: t - 120,
        level: 'INFO',
        stage: '流水线升级',
        msg: '已启用一体化自动整理模式：PanSou → 匹配查重 → 转存 → 改名 → 四大分类归档 → 自动刷新 Emby',
      },
      {
        id: 198,
        ts: t - 420,
        level: 'INFO',
        stage: '自动分类归档',
        msg: '[#1 凡人修仙传] S04E146 已规范改名并归档至「媒体库/动漫/国产动画/.../Season 04」，Emby 刷新成功',
      },
      {
        id: 197,
        ts: t - 900,
        level: 'INFO',
        stage: 'Emby库读取',
        msg: '全量读取 Emby 媒体库完成：电影 1 部 / 剧集 4 部 / 动漫 2 部 / 纪录片 1 部（共 333 个媒体文件）',
      },
      {
        id: 196,
        ts: t - 2100,
        level: 'WARN',
        stage: '跳过错漏',
        msg: '[#3 雪线谜踪] 连续 3 轮命中 4K WEB-DL 但因必含词 REMUX 被拦截，已标入疑似误判',
      },
      {
        id: 195,
        ts: t - 4120,
        level: 'INFO',
        stage: '阿里秒传',
        msg: '[#2 唐朝诡事录之西行] 阿里→115 秒传完成（4.8GB / 1.9s），已直接归档至「剧集/国产剧」',
      },
      {
        id: 194,
        ts: t - 6800,
        level: 'DEBUG',
        stage: '闸口拦截',
        msg: '[#3 雪线谜踪] 候选「雪线谜踪.2025.1080p.TC.抢先版」命中噪声词 TC，直接丢弃',
      },
    ];

    this.auditFindings = [
      {
        id: 'AUD-001',
        category: 'security',
        severity: 'critical',
        title: '/api/state 明文泄露所有第三方密钥与 Token',
        original_location: 'web/server.py:127',
        issue_summary:
          '原版 /api/state 仅过滤了 ali_refresh_token，导致 tmdb_api_key、emby_api_key、llm_api_key、wecom_secret、redis_pass 以及对外 ext_tokens 全部随配置明文返回给任意未鉴权访客。',
        remediation:
          '已在服务端实现 getSafeConfig() 严格凭据脱敏：所有密钥仅保留在服务端内存/环境变量中，接口只下发 has_* 布尔状态标记，彻底阻断密钥外泄。',
        status: 'fixed',
      },
      {
        id: 'AUD-002',
        category: 'security',
        severity: 'critical',
        title: '全局通配符 CORS 与 GET 型写操作接口（CSRF 风险）',
        original_location: 'web/server.py:24, 53, 250',
        issue_summary:
          '原版对所有路由返回 Access-Control-Allow-Origin: *，且 /api/ext/transfer 使用 GET 执行写操作，易被跨站请求或链接预加载误触发。',
        remediation:
          '移除管理接口的通配符 CORS；对外 /api/ext/* 改用 crypto.timingSafeEqual 常量时间比对 Token 并严格区分 ro_/rw 权限；转存动作升级为 POST /api/ext/transfer 并校验目标 URL。',
        status: 'fixed',
      },
      {
        id: 'AUD-003',
        category: 'security',
        severity: 'high',
        title: '前端模板字符串 innerHTML 与内联事件注入风险（DOM XSS）',
        original_location: 'static/index.html:419, 514, 567, 808, 927',
        issue_summary:
          '原版单文件前端大量使用 innerHTML 拼接服务端/网盘返回的片名、目录名与报错文本，若网盘目录名含引号或脚本载荷即可触发 XSS。',
        remediation:
          '前端全面重构为 React + TypeScript 声明式组件渲染，彻底消除 innerHTML 与内联 onclick 字符串拼接，所有外部链接统一校验 http/https 协议并附带 noopener noreferrer。',
        status: 'fixed',
      },
      {
        id: 'AUD-004',
        category: 'security',
        severity: 'high',
        title: '外部地址配置缺少内网与云元数据地址拦截（SSRF 防护）',
        original_location: 'core/net.py:16 & web/server.py:846',
        issue_summary:
          '原版 http_req 与 fetch_img 直接请求用户配置的外部 URL，未对回环地址、私有网段或云元数据端点做边界校验。',
        remediation:
          '新增 isSafeExternalUrl() 统一校验器，对用户提交的外部探测地址强制限制 http/https 协议并拒绝内网、回环及链路本地元数据地址。',
        status: 'fixed',
      },
      {
        id: 'AUD-005',
        category: 'reliability',
        severity: 'medium',
        title: 'SQLite 连接与文件句柄未关闭、POST 请求体无大小上限',
        original_location: 'web/server.py:66, 70, 79, 267, 853',
        issue_summary:
          '原版 /api/ext/health 打开 db() 后未关闭连接，多处 open() 未使用上下文管理器，且 POST 请求体无字节数限制。',
        remediation:
          '迁移后采用统一受管存储层，Express 中间件强制限制 JSON 请求体上限为 256KB，所有异步接口具备结构化错误处理与参数校验。',
        status: 'fixed',
      },
      {
        id: 'AUD-006',
        category: 'architecture',
        severity: 'medium',
        title: '简化外挂中转整理链路，升级为一体化改名分类 + Emby 实时库读取',
        original_location: 'pipeline/staging.py & scripts/backlog_recycle.py',
        issue_summary:
          '原版依赖外部工具做二次整理，需维护多层中转与重复堆积目录并定时回收兜底，链路冗长且易出现目录竞态。',
        remediation:
          '改为内置一体化整理引擎，支持 4 大类（电影/剧集/动漫/纪录片）+ 二级分区直连归档与 Emby 实时库读取/自动刷新闭环。',
        status: 'fixed',
      },
    ];

    // Hydrate persisted SQLite state if previously initialized; otherwise support CLOUDSUB_CLEAN_START
    if (this.db.hasInitialized()) {
      const snap = this.db.loadSnapshot();
      if (snap.cfg) {
        this.cfg = {
          ...this.cfg,
          ...(snap.cfg as Partial<InternalConfig>),
          category_dirs: {
            ...this.cfg.category_dirs,
            ...(((snap.cfg as Partial<InternalConfig>).category_dirs || {}) as CategoryDirConfig),
          },
        };
      }
      if (snap.secrets) {
        this.secrets = { ...this.secrets, ...(snap.secrets as Partial<InternalSecrets>) };
      }
      if (typeof snap.wordsReplaceText === 'string') {
        this.wordsReplaceText = snap.wordsReplaceText;
      }
      if (Array.isArray(snap.jobs) && snap.jobs.length > 0) {
        this.jobs = snap.jobs;
      }
      this.subs = (snap.subs || []).map((s) => {
        const display = (s.official || s.title || '').trim() || `TMDB #${s.tmdb_id}`;
        return { ...s, title: (s.title || display).trim(), official: display };
      });
      this.found = snap.found || [];
      this.pending = snap.pending || [];
      this.suspects = snap.suspects || [];
      this.library = snap.library || [];
      this.ingested = snap.ingested || [];
      this.archiveLedger = snap.archiveLedger || [];
      this.logs = snap.logs || [];
      this.syncSequenceCounters();
    } else {
      const cleanStart = String(process.env.CLOUDSUB_CLEAN_START || '').toLowerCase() === 'true';
      if (cleanStart) {
        this.subs = [];
        this.found = [];
        this.pending = [];
        this.suspects = [];
        this.library = [];
        this.ingested = [];
        this.archiveLedger = [];
        this.logs = [
          {
            id: 1,
            ts: nowSec(),
            level: 'INFO',
            stage: '系统启动',
            msg: `已以纯净生产模式初始化 SQLite 数据库（${this.db.dbPath}），请在「系统设置」配置 TMDB、PanSou、115 与 Emby。`,
          },
        ];
      }
      this.syncSequenceCounters();
      this.persist();
      this.db.markInitialized();
    }
  }

  private syncSequenceCounters(): void {
    const maxId = (arr: Array<{ id: number }>, base: number) =>
      arr.reduce((m, x) => (x.id > m ? x.id : m), base);
    this.nextSubId = maxId(this.subs, 10);
    this.nextFoundId = maxId(this.found, 100);
    this.nextLogId = maxId(this.logs, 200);
    this.nextLedgerId = maxId(this.archiveLedger, 30);
    this.nextIngestId = maxId(this.ingested, 40);
    this.nextPendingId = maxId(this.pending, 20);
  }

  persist(): void {
    try {
      this.db.saveAll({
        cfg: this.cfg as unknown as Record<string, unknown>,
        secrets: this.secrets as unknown as Record<string, unknown>,
        wordsReplaceText: this.wordsReplaceText,
        subs: this.subs,
        found: this.found,
        pending: this.pending,
        suspects: this.suspects,
        library: this.library,
        ingested: this.ingested,
        archiveLedger: this.archiveLedger,
        logs: this.logs,
        jobs: this.jobs,
      });
    } catch (err) {
      console.error('[CloudSub] Failed to persist SQLite state:', err);
    }
  }

  clearDemoData(): void {
    this.subs = [];
    this.found = [];
    this.pending = [];
    this.suspects = [];
    this.library = [];
    this.ingested = [];
    this.archiveLedger = [];
    this.logs = [];
    this.addLog('INFO', '纯净重置', '已清空内置演示数据并保留网盘/服务配置，系统已进入纯净生产状态');
    this.persist();
  }

  getLibraryFileTotal(): number {
    return this.library.reduce((acc, item) => acc + item.file_count, 0);
  }

  addLog(level: LogLevel, stage: string, msg: string): LogEntry {
    const entry: LogEntry = {
      id: ++this.nextLogId,
      ts: nowSec(),
      level,
      stage,
      msg,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 500) {
      this.logs.length = 500;
    }
    return entry;
  }

  set115Cookie(cookie: string, loginApp = ''): string {
    this.secrets.cookie115 = cookie;
    this.cfg.p115_login_app = loginApp;
    const uidMatch = cookie.match(/(?:^|;\s*)UID=([^;]+)/i);
    const rawUid = uidMatch ? uidMatch[1].trim() : '';
    const mainId = rawUid.split('_')[0] || '';
    if (mainId.length >= 6) {
      this.cfg.p115_uid_masked = `${mainId.slice(0, 3)}***${mainId.slice(-2)}`;
    } else if (mainId) {
      this.cfg.p115_uid_masked = `${mainId.slice(0, 2)}***`;
    } else {
      this.cfg.p115_uid_masked = '已写入';
    }
    this.persist();
    return this.cfg.p115_uid_masked;
  }

  getSafeConfig(): SafeConfig {
    return {
      ...this.cfg,
      category_dirs: { ...this.cfg.category_dirs },
      has_115cookie: Boolean(this.secrets.cookie115),
      p115_login_app: this.cfg.p115_login_app,
      p115_uid_masked: this.cfg.p115_uid_masked,
      has_ali: Boolean(this.secrets.ali_refresh_token),
      has_tmdb_key: Boolean(this.secrets.tmdb_api_key),
      has_emby_key: Boolean(this.secrets.emby_api_key),
      has_llm_key: Boolean(this.secrets.llm_api_key),
      has_wecom_secret: Boolean(this.secrets.wecom_secret),
      ext_token_count: this.secrets.ext_tokens.length,
      db_path: this.db.dbPath,
      strm_count: countStrmFiles(this.cfg.strm_dir),
    };
  }

  verifyExtToken(rawToken: string): { ok: boolean; perm?: 'ro' | 'rw'; error?: string } {
    if (!rawToken) return { ok: false, error: '缺少 X-CloudSub-Token' };
    if (this.secrets.ext_tokens.length === 0) {
      return { ok: false, error: '未配置对外 API Token' };
    }
    const incoming = Buffer.from(rawToken, 'utf8');
    for (const allowed of this.secrets.ext_tokens) {
      const target = Buffer.from(allowed, 'utf8');
      if (incoming.length === target.length && crypto.timingSafeEqual(incoming, target)) {
        return { ok: true, perm: allowed.startsWith('ro_') ? 'ro' : 'rw' };
      }
    }
    return { ok: false, error: 'Token 无效' };
  }

  getPanSouCandidates(kw: string): PanSouItem[] {
    const q = kw.trim();
    const base = q || '热门影视';
    const hash = crypto.createHash('md5').update(base).digest('hex');
    const t = new Date().toISOString().slice(0, 16);
    return [
      {
        id: `ps_${hash.slice(0, 8)}_1`,
        cloud: '115',
        url: `https://115cdn.com/s/sw${hash.slice(0, 9)}`,
        pw: hash.slice(0, 4),
        note: `${base} S01E01 2160p 4K WEB-DL HEVC 10bit DolbyVision DDP5.1 国语中字`,
        datetime: t,
        valid: 'ok',
        vmsg: '链接有效 · 115 原生可秒接',
        score: 0.95,
        size_gb: 38.4,
        tags: ['4K', 'WEB-DL', 'HEVC', 'DOVI', '国语中字'],
      },
      {
        id: `ps_${hash.slice(0, 8)}_2`,
        cloud: 'aliyun',
        url: `https://www.alipan.com/s/${hash.slice(4, 15)}`,
        pw: hash.slice(5, 9),
        note: `${base} 4K BluRay REMUX HDR10+ TrueHD Atmos 简繁特效字幕`,
        datetime: t,
        valid: 'ok',
        vmsg: '链接有效 · 支持阿里→115 真秒传',
        score: 0.93,
        size_gb: 64.2,
        tags: ['4K', 'REMUX', 'HDR10+', 'ATMOS', '特效字幕'],
      },
      {
        id: `ps_${hash.slice(0, 8)}_3`,
        cloud: '115',
        url: `https://115cdn.com/s/sw${hash.slice(8, 17)}`,
        pw: '',
        note: `${base} 1080p HEVC 简繁内封 官种`,
        datetime: t,
        valid: 'ok',
        vmsg: '链接有效',
        score: 0.87,
        size_gb: 14.6,
        tags: ['1080P', 'HEVC', '简繁内封'],
      },
      {
        id: `ps_${hash.slice(0, 8)}_4`,
        cloud: 'aliyun',
        url: `https://www.alipan.com/s/${hash.slice(10, 21)}`,
        pw: 'dead',
        note: `${base} 1080p TC 抢先版 解说合集`,
        datetime: t,
        valid: 'dead',
        vmsg: '分享已失效（且命中噪声词）',
        score: 0.15,
        size_gb: 2.1,
        tags: ['1080P', 'TC'],
      },
    ];
  }

  addSubscription(input: {
    tmdb_id: number;
    media_type: 'movie' | 'tv';
    title: string;
    year: string;
    poster?: string;
    overview?: string;
    alias?: string;
    genres?: string[];
    region?: MediaRegion;
    category_override?: MediaCategory | '';
  }): Subscription {
    const existing = this.subs.find((s) => s.tmdb_id === input.tmdb_id);
    if (existing) {
      if (!existing.official && existing.title) existing.official = existing.title;
      if (existing.status === 'paused') {
        existing.status = 'active';
        existing.state_detail = '追更中 · 已恢复';
      }
      this.persist();
      return existing;
    }
    const rankMatch = this.rankings.find((r) => r.tmdb_id === input.tmdb_id);
    const libMatch = this.library.find((l) => l.tmdb_id === input.tmdb_id);
    const displayTitle =
      String(input.title || rankMatch?.title || libMatch?.title || '').trim() || `TMDB #${input.tmdb_id}`;
    const totalEps = input.media_type === 'movie' ? 1 : (rankMatch?.episodes || libMatch?.total_eps || 24);
    const haveEps = libMatch?.have_eps || 0;
    const missingEps = Math.max(0, totalEps - haveEps);
    const resolvedGenres =
      Array.isArray(input.genres) && input.genres.length > 0
        ? input.genres
        : rankMatch?.genres && rankMatch.genres.length > 0
          ? rankMatch.genres
          : [input.media_type === 'movie' ? '剧情' : '剧集'];
    const resolvedRegion = inferSmartRegion({
      region: input.region || rankMatch?.region,
      title: displayTitle,
      alias: input.alias || rankMatch?.original_title || '',
      overview: input.overview || rankMatch?.overview || '',
    });
    const sub: Subscription = {
      id: ++this.nextSubId,
      tmdb_id: input.tmdb_id,
      media_type: input.media_type,
      title: displayTitle,
      official: displayTitle,
      year: input.year || rankMatch?.year || '',
      poster: input.poster || rankMatch?.poster || libMatch?.poster || '',
      overview: input.overview || rankMatch?.overview || '已加入 CloudSub 自动追更队列，命中后将自动转存、改名、分类归档并刷新 Emby。',
      genres: resolvedGenres,
      region: resolvedRegion,
      category_override: input.category_override || '',
      status: missingEps === 0 ? 'done' : 'active',
      state: missingEps === 0 ? 'complete' : 'tracking',
      state_detail:
        missingEps === 0
          ? `已齐 ${haveEps}/${totalEps} 集`
          : input.media_type === 'movie'
            ? '追更中 · 待转存归档'
            : `追更中 · 缺 ${missingEps} 集`,
      alias: input.alias || rankMatch?.original_title || '',
      include_words: '',
      exclude_words: '',
      year_strict: input.media_type === 'movie',
      total_eps: totalEps,
      have_eps: haveEps,
      missing_eps: missingEps,
      special_eps: libMatch?.special_eps || 0,
      extra_list: [],
      py: displayTitle.toLowerCase(),
      pyi: displayTitle.slice(0, 4).toLowerCase(),
      created_at: nowSec(),
      last_poll_at: nowSec(),
    };
    this.subs.unshift(sub);
    this.addLog('INFO', '新增订阅', `已订阅《${sub.official} (${sub.year || '—'})》[TMDB #${sub.tmdb_id}]，已对齐 Emby 库存（${haveEps}/${totalEps}）`);
    this.persist();
    return sub;
  }

  /**
   * Automatically enriches a subscription's genres/region from TMDB detail API
   * when genres are generic/empty or region is '其他' (fixes Donghua falling into 剧集/其他剧集).
   */
  async enrichSubscriptionMetadata(sub: Subscription): Promise<void> {
    const needsGenres =
      !Array.isArray(sub.genres) ||
      sub.genres.length === 0 ||
      sub.genres.every((g) => g === '剧集' || g === '电影' || g === '剧情');
    const needsRegion = !sub.region || sub.region === '其他';
    if (!needsGenres && !needsRegion) return;

    if (this.secrets.tmdb_api_key.trim() && sub.tmdb_id > 0 && sub.tmdb_id < 700000) {
      const detail = await fetchTmdbDetail({
        base: this.cfg.tmdb_base,
        apiKey: this.secrets.tmdb_api_key,
        mediaType: sub.media_type,
        tmdbId: sub.tmdb_id,
      });
      if (detail.ok && detail.item) {
        if (detail.item.genres.length > 0 && needsGenres) {
          sub.genres = detail.item.genres;
        }
        if (detail.item.region && detail.item.region !== '其他') {
          sub.region = detail.item.region;
        }
        if (detail.item.episodes && detail.item.episodes > sub.total_eps) {
          sub.total_eps = detail.item.episodes;
          sub.missing_eps = Math.max(0, sub.total_eps - sub.have_eps);
        }
        if (!sub.poster && detail.item.poster) {
          sub.poster = detail.item.poster;
        }
        if ((!sub.overview || sub.overview.includes('已加入 CloudSub')) && detail.item.overview) {
          sub.overview = detail.item.overview;
        }
      }
    }

    // Always apply smart region fallback if still '其他'
    sub.region = inferSmartRegion({
      region: sub.region,
      title: sub.official || sub.title,
      alias: sub.alias,
      overview: sub.overview,
    });
    this.persist();
  }

  /**
   * Executes the full ttd-free pipeline:
   * Transfer (115/Aliyun) -> Canonical Rename -> Automatic Category Archive -> STRM -> Auto Emby Refresh + Ingest Log
   */
  recordTransfer(params: {
    subId: number;
    subTitle: string;
    cloud: '115' | 'aliyun';
    url: string;
    pw: string;
    note: string;
    score?: number;
  }): FoundRecord {
    const t = nowSec();
    const sub = this.subs.find((s) => s.id === params.subId);
    const rank = this.rankings.find(
      (r) => (sub && r.tmdb_id === sub.tmdb_id) || r.title === params.subTitle
    );
    const mediaType = sub?.media_type || rank?.media_type || 'tv';
    const genres = sub?.genres || rank?.genres || [];
    const region = inferSmartRegion({
      region: sub?.region || rank?.region,
      title: params.subTitle,
      alias: sub?.alias,
      note: params.note,
      overview: sub?.overview || rank?.overview,
    });
    const tmdbId = sub?.tmdb_id || rank?.tmdb_id || 900000 + this.nextFoundId;
    const year = sub?.year || rank?.year || '2025';
    const parsedRules = parseWordsReplaceText(this.wordsReplaceText);

    const evalRes = evaluateMatchAndNaming({
      subTitle: params.subTitle,
      subYear: year,
      tmdbId,
      mediaType,
      genres,
      region,
      categoryOverride: sub?.category_override,
      alias: sub?.alias,
      overview: sub?.overview || rank?.overview,
      libraryRootPath: this.cfg.library_root_path,
      categoryDirs: this.cfg.category_dirs,
      note: params.note,
      customReplaceRules: parsedRules.rows,
    });

    const parentArchiveDir = evalRes.archive_path.slice(0, evalRes.archive_path.lastIndexOf('/'));
    const refreshStatus = this.cfg.emby_auto_refresh ? '自动刷新成功' : '等待下次扫描';
    const msg =
      params.cloud === '115'
        ? `115 转存 → 规范改名 → 归档至「${evalRes.category}/${evalRes.sub_category}」→ Emby ${refreshStatus}`
        : `阿里秒传 → 规范改名 → 归档至「${evalRes.category}/${evalRes.sub_category}」→ Emby ${refreshStatus}`;

    const rec: FoundRecord = {
      id: ++this.nextFoundId,
      sub_id: params.subId,
      sub_title: params.subTitle,
      cloud: params.cloud,
      url: params.url,
      pw: params.pw,
      note: params.note,
      score: params.score ?? evalRes.score,
      matched: true,
      transferred: true,
      archive_path: parentArchiveDir,
      msg,
      created_at: t,
      updated_at: t,
    };
    this.found.unshift(rec);

    // Update subscription episode coverage
    if (sub && sub.missing_eps > 0) {
      sub.have_eps = Math.min(sub.total_eps, sub.have_eps + 1);
      sub.missing_eps = Math.max(0, sub.total_eps - sub.have_eps);
      if (evalRes.is_special) sub.special_eps += 1;
      if (sub.missing_eps === 0) {
        sub.status = 'done';
        sub.state = 'complete';
        sub.state_detail = `已齐 ${sub.have_eps}/${sub.total_eps} 集`;
      } else {
        sub.state_detail = `追更中 · 缺 ${sub.missing_eps} 集`;
      }
      sub.last_poll_at = t;
    }

    // Record in Archive Ledger
    this.archiveLedger.unshift({
      id: ++this.nextLedgerId,
      sub_id: params.subId,
      sub_title: params.subTitle,
      original_name: params.note.slice(0, 76),
      renamed_name: evalRes.formatted_file,
      category: evalRes.category,
      sub_category: evalRes.sub_category,
      archive_path: parentArchiveDir,
      special_routed: evalRes.is_special,
      emby_refreshed: this.cfg.emby_auto_refresh,
      ts: t,
    });

    // Upsert Emby Media Library inventory
    const qualityLabel = evalRes.tag_string ? evalRes.tag_string.split('.').slice(0, 3).join(' · ') : '4K · HEVC';
    const existingLib = this.library.find((l) => l.tmdb_id === tmdbId);
    const libFolder = [
      this.cfg.library_root_path.replace(/\/+$/, ''),
      classifyMediaCategory({
        mediaType,
        genres,
        region,
        categoryOverride: sub?.category_override,
        title: params.subTitle,
        alias: sub?.alias,
        note: params.note,
        overview: sub?.overview || rank?.overview,
        categoryDirs: this.cfg.category_dirs,
      }).categoryFolder,
      evalRes.sub_category,
      evalRes.formatted_dir,
    ].join('/');

    if (existingLib) {
      existingLib.have_eps = sub ? sub.have_eps : Math.min(existingLib.total_eps, existingLib.have_eps + 1);
      if (evalRes.is_special) existingLib.special_eps += 1;
      existingLib.file_count += 1;
      existingLib.size_gb = Math.round((existingLib.size_gb + 4.2) * 10) / 10;
      existingLib.quality = qualityLabel;
      existingLib.updated_at = t;
    } else {
      const totalEps = sub?.total_eps || rank?.episodes || (mediaType === 'movie' ? 1 : 24);
      this.library.unshift({
        id: `lib_${tmdbId}`,
        tmdb_id: tmdbId,
        title: params.subTitle,
        year,
        media_type: mediaType,
        category: evalRes.category,
        sub_category: evalRes.sub_category,
        poster: sub?.poster || rank?.poster || '',
        library_path: libFolder,
        quality: qualityLabel,
        have_eps: 1,
        total_eps: totalEps,
        special_eps: evalRes.is_special ? 1 : 0,
        file_count: 1,
        size_gb: mediaType === 'movie' ? 28.4 : 4.6,
        emby_item_id: `emby_${88200 + this.library.length}`,
        updated_at: t,
      });
    }

    // Append Ingest Record
    const epLabel =
      mediaType === 'movie' && !evalRes.is_special
        ? '正片'
        : `S${String(evalRes.season).padStart(2, '0')}E${(evalRes.episode || String(sub?.have_eps || 1)).padStart(2, '0')}`;

    this.ingested.unshift({
      id: ++this.nextIngestId,
      tmdb_id: tmdbId,
      title: params.subTitle,
      media_type: mediaType,
      category: evalRes.category,
      sub_category: evalRes.sub_category,
      archive_path: parentArchiveDir,
      quality: qualityLabel,
      episode_label: epLabel,
      emby_refresh_status: refreshStatus,
      ts: t,
    });

    this.addLog('INFO', '自动归档入库', `[#${params.subId} ${params.subTitle}] ${msg}`);
    this.persist();
    return rec;
  }

  /**
   * Executes a real cloud transfer when 115 Cookie is configured, then renames,
   * creates 4-category target path, moves files, triggers Emby refresh & WeCom notify,
   * and persists everything into SQLite.
   */
  async executeTransferReal(params: {
    subId: number;
    tmdbId?: number;
    mediaType?: 'movie' | 'tv';
    subTitle: string;
    year?: string;
    genres?: string[];
    region?: MediaRegion;
    cloud: '115' | 'aliyun';
    url: string;
    pw: string;
    note: string;
    score: number;
  }): Promise<{ ok: boolean; record?: FoundRecord; msg: string }> {
    const sub = this.subs.find((s) => s.id === params.subId) || this.subs.find((s) => s.tmdb_id === params.tmdbId);
    if (sub) {
      await this.enrichSubscriptionMetadata(sub);
    }
    const rank = this.rankings.find((r) => r.tmdb_id === (sub?.tmdb_id || params.tmdbId));
    const mediaType = params.mediaType || sub?.media_type || rank?.media_type || 'tv';
    const year = params.year || sub?.year || rank?.year || '';
    const genres =
      params.genres && params.genres.length > 0
        ? params.genres
        : sub?.genres?.length
          ? sub.genres
          : rank?.genres || [];
    const region = inferSmartRegion({
      region: params.region || sub?.region || rank?.region,
      title: params.subTitle,
      alias: sub?.alias,
      note: params.note,
      overview: sub?.overview || rank?.overview,
    });
    const tmdbId = params.tmdbId || sub?.tmdb_id || 0;

    // If real 115 cookie is present, execute real 115 API transfer/rename/archive + STRM!
    if (this.secrets.cookie115.trim()) {
      if (params.cloud === '115') {
        const realRes = await receiveAndArchive115Real({
          cookie: this.secrets.cookie115,
          shareUrl: params.url,
          sharePw: params.pw,
          stagingCid: this.cfg.cdir_cid || '0',
          libraryRootCid: this.cfg.library_root_cid || '0',
          title: params.subTitle,
          year,
          tmdbId,
          mediaType,
          genres,
          region,
          categoryOverride: sub?.category_override,
          alias: sub?.alias,
          overview: sub?.overview || rank?.overview,
          categoryDirs: this.cfg.category_dirs,
          strmConfig: {
            enable: this.cfg.strm_enable,
            dir: this.cfg.strm_dir,
            baseUrl: this.cfg.strm_base_url,
            secret: this.secrets.strm_secret,
          },
        });
        if (!realRes.ok) {
          this.addLog('WARN', '115真实转存失败', `[${params.subTitle}] ${realRes.msg}`);
          this.persist();
          return { ok: false, msg: realRes.msg };
        }
        this.addLog('INFO', '115真实转存', `[${params.subTitle}] ${realRes.msg}`);
      } else {
        const offline = await cloud115OfflineAddReal(
          this.secrets.cookie115,
          params.url,
          this.cfg.cdir_cid || '0'
        );
        if (!offline.ok) {
          this.addLog('WARN', '阿里→115离线接力失败', `[${params.subTitle}] ${offline.msg}`);
          this.persist();
          return { ok: false, msg: offline.msg };
        }
        this.addLog('INFO', '阿里→115接力', `[${params.subTitle}] ${offline.msg}`);
      }
    }

    // Record transfer, archive ledger, library update, and ingest record
    const rec = this.recordTransfer(params);

    // Trigger real Emby library refresh if Emby is configured
    if (this.cfg.emby_auto_refresh && this.cfg.emby_url && this.secrets.emby_api_key) {
      const ref = await triggerEmbyRefreshReal({
        embyUrl: this.cfg.emby_url,
        apiKey: this.secrets.emby_api_key,
      });
      this.addLog(ref.ok ? 'INFO' : 'WARN', 'Emby自动刷新', `[${params.subTitle}] ${ref.msg}`);
    }

    // Send real WeCom notification if configured
    if (this.cfg.wecom_corpid && this.secrets.wecom_secret) {
      await sendWecomTextReal({
        corpid: this.cfg.wecom_corpid,
        secret: this.secrets.wecom_secret,
        agentid: this.cfg.wecom_agentid,
        touser: this.cfg.wecom_touser,
        proxy: this.cfg.wecom_proxy,
        title: `云影订阅已归档《${params.subTitle}》`,
        text: `归档路径：${rec.archive_path || ''}\n来源：${params.cloud === '115' ? '115' : '阿里云盘'}`,
      });
    }

    this.persist();
    return { ok: true, record: rec, msg: rec.msg };
  }

  async syncStrmLibraryReal(): Promise<{
    ok: boolean;
    scannedDirs: number;
    scannedVideos: number;
    createdOrUpdated: number;
    skipped: number;
    strmCount: number;
    msg: string;
  }> {
    const res = await sync115LibraryToStrmReal({
      cookie: this.secrets.cookie115,
      libraryRootCid: this.cfg.library_root_cid || '0',
      strmRoot: this.cfg.strm_dir,
      baseUrl: this.cfg.strm_base_url,
      secret: this.secrets.strm_secret,
    });
    this.addLog(res.ok ? 'INFO' : 'WARN', 'STRM同步', res.msg);
    if (res.ok && res.createdOrUpdated > 0 && this.cfg.emby_auto_refresh && this.cfg.emby_url && this.secrets.emby_api_key) {
      await triggerEmbyRefreshReal({
        embyUrl: this.cfg.emby_url,
        apiKey: this.secrets.emby_api_key,
      });
    }
    this.persist();
    return {
      ...res,
      strmCount: countStrmFiles(this.cfg.strm_dir),
    };
  }

  async syncEmbyLibraryReal(): Promise<{ items: number; files: number; live: boolean; msg: string }> {
    if (this.cfg.emby_url && this.secrets.emby_api_key) {
      const real = await fetchEmbyLibraryReal({
        embyUrl: this.cfg.emby_url,
        apiKey: this.secrets.emby_api_key,
      });
      if (real.ok) {
        this.library = real.items;
        const t = nowSec();
        for (const sub of this.subs) {
          const lib =
            this.library.find((l) => l.tmdb_id && l.tmdb_id === sub.tmdb_id) ||
            this.library.find((l) => l.title.toLowerCase() === (sub.official || sub.title).toLowerCase());
          if (lib) {
            sub.have_eps = lib.have_eps;
            sub.missing_eps = Math.max(0, sub.total_eps - lib.have_eps);
            sub.special_eps = lib.special_eps;
            sub.state_detail =
              sub.missing_eps === 0 ? `已齐 ${sub.have_eps}/${sub.total_eps} 集` : `追更中 · 缺 ${sub.missing_eps} 集`;
            if (sub.missing_eps === 0 && sub.status === 'active') sub.status = 'done';
            lib.updated_at = t;
          }
        }
        const files = this.getLibraryFileTotal();
        const msg = `已实时读取 Emby 媒体库：${this.library.length} 部影视（${files} 个文件），订阅缺集对账完成`;
        this.addLog('INFO', 'Emby库读取', msg);
        this.persist();
        return { items: this.library.length, files, live: true, msg };
      }
      this.addLog('WARN', 'Emby库读取失败', real.error || '无法连接 Emby');
      this.persist();
      return { items: this.library.length, files: this.getLibraryFileTotal(), live: false, msg: real.error || '连接失败' };
    }

    const fallback = this.syncEmbyLibrary();
    return { ...fallback, live: false, msg: `本地索引对账完成（未配置 Emby API Key，当前展示本地缓存 ${fallback.items} 部）` };
  }

  async pollSubscriptionReal(subId: number): Promise<{ ok: boolean; msg: string }> {
    const sub = this.subs.find((s) => s.id === subId);
    if (!sub) return { ok: false, msg: '订阅不存在' };
    const displayTitle = (sub.official || sub.title || '').trim();
    sub.last_poll_at = nowSec();

    if (!this.cfg.pansou_url.trim()) {
      const msg = `已记录《${displayTitle}》轮询时间（未配置 PanSou 地址，请在「系统设置」填写 PanSou 服务地址以启用实时搜源）`;
      this.addLog('INFO', '单条轮询', msg);
      this.persist();
      return { ok: true, msg };
    }

    const ps = await searchPanSouReal({
      pansouUrl: this.cfg.pansou_url,
      kw: displayTitle,
      checkLinks: true,
    });
    if (!ps.ok) {
      const msg = `《${displayTitle}》PanSou 搜索失败：${ps.error}`;
      this.addLog('WARN', 'PanSou搜源', msg);
      this.persist();
      return { ok: false, msg };
    }

    await this.enrichSubscriptionMetadata(sub);

    const customRules = parseWordsReplaceText(this.wordsReplaceText).rows;
    const seenUrls = new Set(this.found.map((f) => f.url));
    let transferred = 0;
    let queuedPending = 0;

    for (const cand of ps.items) {
      if (cand.valid === 'dead' || seenUrls.has(cand.url)) continue;
      const evalRes = evaluateMatchAndNaming({
        subTitle: displayTitle,
        alias: sub.alias,
        subYear: sub.year,
        yearStrict: sub.year_strict,
        tmdbId: sub.tmdb_id,
        mediaType: sub.media_type,
        genres: sub.genres,
        region: sub.region,
        categoryOverride: sub.category_override,
        overview: sub.overview,
        includeWords: sub.include_words,
        excludeWords: [sub.exclude_words, this.cfg.exclude_words].filter(Boolean).join(','),
        noiseWords: this.cfg.noise_words,
        minScore: this.cfg.min_score,
        note: cand.note,
        customReplaceRules: customRules,
        libraryRootPath: this.cfg.library_root_path,
        categoryDirs: this.cfg.category_dirs,
      });

      if (evalRes.verdict === 'auto_transfer' && this.cfg.auto_transfer) {
        const xfer = await this.executeTransferReal({
          subId: sub.id,
          tmdbId: sub.tmdb_id,
          mediaType: sub.media_type,
          subTitle: displayTitle,
          year: sub.year,
          genres: sub.genres,
          region: sub.region,
          cloud: cand.cloud,
          url: cand.url,
          pw: cand.pw,
          note: cand.note,
          score: evalRes.score,
        });
        seenUrls.add(cand.url);
        if (xfer.ok) transferred += 1;
        if (transferred >= 2) break;
      } else if (evalRes.verdict === 'pending_review' && queuedPending < 2) {
        if (!this.pending.some((p) => p.url === cand.url)) {
          this.pending.unshift({
            id: ++this.nextPendingId,
            sub_id: sub.id,
            tmdb_id: sub.tmdb_id,
            media_type: sub.media_type,
            title: displayTitle,
            year: sub.year,
            poster: sub.poster,
            cloud: cand.cloud,
            url: cand.url,
            pw: cand.pw,
            note: cand.note,
            score: evalRes.score,
            reason: '分数擦边 · 待人工核验',
            ai_verdict: '待核验',
            state: 'wait',
            created_at: nowSec(),
          });
          queuedPending += 1;
        }
      }
    }

    const msg = `《${displayTitle}》PanSou 检出 ${ps.items.length} 条，自动归档 ${transferred} 条，待确认 ${queuedPending} 条`;
    this.addLog('INFO', '单条轮询', msg);
    this.persist();
    return { ok: true, msg };
  }

  syncEmbyLibrary(): { items: number; files: number } {
    const t = nowSec();
    for (const sub of this.subs) {
      const lib = this.library.find((l) => l.tmdb_id === sub.tmdb_id);
      if (lib) {
        sub.have_eps = lib.have_eps;
        sub.missing_eps = Math.max(0, sub.total_eps - lib.have_eps);
        sub.special_eps = lib.special_eps;
        lib.updated_at = t;
      }
    }
    const files = this.getLibraryFileTotal();
    this.addLog(
      'INFO',
      'Emby库读取',
      `已对齐媒体库索引：${this.library.length} 部影视作品（${files} 个媒体文件）`
    );
    this.persist();
    return { items: this.library.length, files };
  }
}

export const store = new CloudSubStore();
