import QRCode from 'qrcode';
import type {
  P115DeviceOption,
  Qr115InitResponse,
  Qr115StatusResponse,
  QrAliInitResponse,
  QrAliStatusResponse,
} from '../types/cloudsub.ts';

const UA_115_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 115Browser/27.0.6.7';

const UA_ALI_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

interface P115DeviceInternal extends P115DeviceOption {
  ua: string;
  /** Whether /api/1.0/{app}/1.0/status responds natively with 90038/90037 instead of 90033 */
  nativeStatusEndpoint: boolean;
}

export const P115_DEVICES: P115DeviceInternal[] = [
  {
    id: 'alipaymini',
    label: '支付宝小程序',
    group: '常用 / 小程序',
    hint: '独立小程序设备位，不挤占手机或电脑端登录',
    recommended: true,
    ua: UA_115_WEB,
    nativeStatusEndpoint: true,
  },
  {
    id: 'wechatmini',
    label: '微信小程序',
    group: '常用 / 小程序',
    hint: '独立小程序设备位，适合长期后台挂载',
    recommended: true,
    ua: UA_115_WEB,
    nativeStatusEndpoint: true,
  },
  {
    id: 'qandroid',
    label: '115 管理（安卓端）',
    group: '常用 / 小程序',
    hint: '115 组织/管理端通道，与日常主客户端隔离',
    ua: 'Mozilla/5.0 (Linux; Android 13; 22021211RC Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 115wangpan_android/36.2.20',
    nativeStatusEndpoint: true,
  },
  {
    id: 'web',
    label: '网页端 (Web)',
    group: '桌面 / 网页',
    hint: '浏览器网页版会话，与手机端互不冲突',
    ua: UA_115_WEB,
    nativeStatusEndpoint: true,
  },
  {
    id: 'windows',
    label: 'Windows 桌面端',
    group: '桌面 / 网页',
    hint: '115 电脑客户端 (Windows)',
    ua: UA_115_WEB,
    nativeStatusEndpoint: false,
  },
  {
    id: 'mac',
    label: 'macOS 桌面端',
    group: '桌面 / 网页',
    hint: '115 电脑客户端 (Mac)',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 115Browser/27.0.6.7',
    nativeStatusEndpoint: false,
  },
  {
    id: 'linux',
    label: 'Linux 桌面端',
    group: '桌面 / 网页',
    hint: '115 桌面客户端 (Linux)',
    ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 115Browser/27.0.6.7',
    nativeStatusEndpoint: false,
  },
  {
    id: 'tv',
    label: '电视端 (Android TV)',
    group: '移动 / 平板 / 电视',
    hint: '115 电视大屏端通道，独立设备位，不挤手机与网页',
    recommended: true,
    ua: 'Mozilla/5.0 (Linux; Android 11; SHIELD Android TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 115tv/3.0.0',
    nativeStatusEndpoint: false,
  },
  {
    id: 'ipad',
    label: 'iPad 平板端',
    group: '移动 / 平板 / 电视',
    hint: 'iPad 客户端会话，不挤占 iPhone 手机端',
    ua: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 115wangpan_ios/36.2.20',
    nativeStatusEndpoint: false,
  },
  {
    id: 'android',
    label: '安卓手机端 (Android)',
    group: '移动 / 平板 / 电视',
    hint: '115 手机安卓客户端（若日常用安卓手机可能互踢）',
    ua: 'Mozilla/5.0 (Linux; Android 13; 22021211RC Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 115wangpan_android/36.2.20',
    nativeStatusEndpoint: true,
  },
  {
    id: 'ios',
    label: '苹果手机端 (iOS)',
    group: '移动 / 平板 / 电视',
    hint: '115 iPhone 客户端（若日常用 iPhone 可能互踢）',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 115wangpan_ios/36.2.20',
    nativeStatusEndpoint: true,
  },
  {
    id: 'harmony',
    label: '鸿蒙手机端 (HarmonyOS)',
    group: '移动 / 平板 / 电视',
    hint: '115 鸿蒙客户端会话',
    ua: 'Mozilla/5.0 (Phone; HarmonyOS 4.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 115wangpan_harmony/36.2.20',
    nativeStatusEndpoint: true,
  },
];

export function listP115Devices(): P115DeviceOption[] {
  return P115_DEVICES.map(({ id, label, group, hint, recommended }) => ({
    id,
    label,
    group,
    hint,
    recommended,
  }));
}

export function normalizeP115App(rawApp: string): {
  valid: boolean;
  app: string;
  tokenApp: string;
  label: string;
  ua: string;
} {
  const cleaned = String(rawApp || 'alipaymini').trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,24}$/.test(cleaned)) {
    return { valid: false, app: '', tokenApp: 'web', label: '', ua: UA_115_WEB };
  }
  const preset = P115_DEVICES.find((d) => d.id === cleaned);
  if (preset) {
    return {
      valid: true,
      app: preset.id,
      tokenApp: preset.nativeStatusEndpoint ? preset.id : 'web',
      label: preset.label,
      ua: preset.ua,
    };
  }
  // Custom app ID: safely fetch/poll via web token endpoint and exchange cookie using the requested app
  return {
    valid: true,
    app: cleaned,
    tokenApp: 'web',
    label: `自定义客户端 (${cleaned})`,
    ua: UA_115_WEB,
  };
}

async function renderQrDataUrl(content: string): Promise<string> {
  return QRCode.toDataURL(content, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

export async function start115Qr(rawApp: string): Promise<Qr115InitResponse> {
  const info = normalizeP115App(rawApp);
  if (!info.valid) {
    return { ok: false, error: '无效的 115 客户端标识（仅允许字母、数字、下划线或短横线）' };
  }

  try {
    const resp = await fetch(`https://qrcodeapi.115.com/api/1.0/${info.tokenApp}/1.0/token`, {
      headers: {
        'User-Agent': info.ua,
        Referer: 'https://115.com/',
      },
      signal: AbortSignal.timeout(15000),
    });
    const data = (await resp.json().catch(() => null)) as {
      state?: number | boolean;
      message?: string;
      data?: { uid?: string; time?: number | string; sign?: string; qrcode?: string };
    } | null;

    const x = data?.data;
    if (!x?.uid || !x?.qrcode) {
      return {
        ok: false,
        error: data?.message || '无法从 115 获取二维码令牌，请稍后重试',
      };
    }

    const qrDataUrl = await renderQrDataUrl(x.qrcode);
    return {
      ok: true,
      uid: String(x.uid),
      time: x.time,
      sign: String(x.sign || ''),
      qrcode: String(x.qrcode),
      qr_data_url: qrDataUrl,
      app: info.app,
      app_label: info.label,
      token_app: info.tokenApp,
    };
  } catch (err) {
    return {
      ok: false,
      error: `连接 115 二维码接口失败：${(err as Error).message}`,
    };
  }
}

async function exchange115Cookie(
  uid: string,
  app: string,
  sign: string,
  ua: string
): Promise<{ cookie: string; error?: string }> {
  const endpoints = [
    `https://qrcodeapi.115.com/app/1.0/${app}/1.0/login/qrcode/`,
    `https://passportapi.115.com/app/1.0/${app}/1.0/login/qrcode/`,
  ];

  let lastMsg = '';
  for (const endpoint of endpoints) {
    try {
      const body = new URLSearchParams({ account: uid, app, sign });
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'User-Agent': ua,
          Referer: 'https://115.com/',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(15000),
      });
      const json = (await resp.json().catch(() => null)) as {
        message?: string;
        data?: { cookie?: Record<string, string> };
      } | null;

      const cj = json?.data?.cookie;
      if (cj && typeof cj === 'object' && Object.keys(cj).length > 0) {
        const ck = Object.entries(cj)
          .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
        if (ck && ck.includes('UID=')) {
          return { cookie: ck };
        }
      }
      if (json?.message) lastMsg = json.message;
    } catch (err) {
      lastMsg = (err as Error).message;
    }
  }
  return { cookie: '', error: lastMsg || '未能换取有效 115 Cookie' };
}

export async function poll115QrStatus(params: {
  uid: string;
  time: string;
  sign: string;
  app: string;
  onCookieSaved: (cookie: string, app: string) => string;
}): Promise<Qr115StatusResponse> {
  const info = normalizeP115App(params.app);
  if (!info.valid || !params.uid || !params.time || !params.sign) {
    return { status: -1, msg: '缺少扫码参数或客户端标识无效' };
  }

  const qs = new URLSearchParams({
    uid: params.uid,
    time: params.time,
    sign: params.sign,
  });

  try {
    const resp = await fetch(
      `https://qrcodeapi.115.com/api/1.0/${info.tokenApp}/1.0/status?${qs.toString()}`,
      {
        headers: {
          'User-Agent': info.ua,
          Referer: 'https://115.com/',
        },
        signal: AbortSignal.timeout(15000),
      }
    );

    const d = (await resp.json().catch(() => null)) as {
      state?: number | boolean;
      code?: number;
      message?: string;
      data?: { status?: number; msg?: string };
    } | null;

    if (!d || typeof d !== 'object') {
      return { status: 0, msg: '等待扫码…' };
    }

    const code = typeof d.code === 'number' ? d.code : undefined;
    const msg = String(d.message || d.data?.msg || '');
    const innerStatus = typeof d.data?.status === 'number' ? d.data.status : undefined;

    const confirmed =
      innerStatus === 2 ||
      (Boolean(d.state) && (innerStatus === undefined || innerStatus === 2)) ||
      (code === 0 && (innerStatus === undefined || innerStatus === 2));

    if (confirmed) {
      const exchanged = await exchange115Cookie(params.uid, info.app, params.sign, info.ua);
      if (exchanged.cookie) {
        const uidMasked = params.onCookieSaved(exchanged.cookie, info.app);
        return {
          status: 2,
          saved: true,
          app: info.app,
          uid_masked: uidMasked,
          msg: `115（${info.label}）扫码登录成功，凭据已安全保存至服务端`,
        };
      }
      return {
        status: -1,
        saved: false,
        app: info.app,
        msg: `手机已确认，但换取 Cookie 失败：${exchanged.error || '请切换其他设备端重试'}`,
      };
    }

    if (innerStatus === 1 || code === 90037 || msg.includes('确认')) {
      return { status: 1, app: info.app, msg: '已扫码，请在 115 App 上点击确认登录…' };
    }

    if (
      innerStatus === -1 ||
      innerStatus === -2 ||
      code === 90033 ||
      code === 90039 ||
      code === 90040 ||
      msg.includes('过期') ||
      msg.includes('失效') ||
      msg.includes('取消')
    ) {
      return { status: -1, app: info.app, msg: msg || '二维码已失效或已取消，请重新生成' };
    }

    return { status: 0, app: info.app, msg: '等待 115 App 扫码…' };
  } catch (err) {
    return { status: 0, app: info.app, msg: `状态轮询中（${(err as Error).message.slice(0, 40)}）` };
  }
}

export async function startAliQr(): Promise<QrAliInitResponse> {
  try {
    const resp = await fetch(
      'https://passport.aliyundrive.com/newlogin/qrcode/generate.do?appName=aliyun_drive&fromSite=52&appEntrance=web&_bx-v=2.5.31',
      {
        method: 'POST',
        headers: {
          'User-Agent': UA_ALI_WEB,
          Referer: 'https://www.aliyundrive.com/',
          Origin: 'https://www.aliyundrive.com',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: '',
        signal: AbortSignal.timeout(15000),
      }
    );
    const json = (await resp.json().catch(() => null)) as {
      content?: { data?: { t?: string | number; ck?: string; codeContent?: string } };
    } | null;

    const x = json?.content?.data;
    if (!x?.t || !x?.ck || !x?.codeContent) {
      return { ok: false, error: '无法获取阿里云盘二维码，请稍后重试' };
    }

    const qrDataUrl = await renderQrDataUrl(x.codeContent);
    return {
      ok: true,
      t: String(x.t),
      ck: String(x.ck),
      qrcode: String(x.codeContent),
      qr_data_url: qrDataUrl,
    };
  } catch (err) {
    return {
      ok: false,
      error: `连接阿里云盘二维码接口失败：${(err as Error).message}`,
    };
  }
}

function findRefreshTokenRecursive(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findRefreshTokenRecursive(item);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    const lower = k.toLowerCase();
    if ((lower === 'refreshtoken' || lower === 'refresh_token') && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
    const nested = findRefreshTokenRecursive(v);
    if (nested) return nested;
  }
  return null;
}

export async function pollAliQrStatus(params: {
  t: string;
  ck: string;
  onTokenSaved: (refreshToken: string) => void;
}): Promise<QrAliStatusResponse> {
  if (!params.t || !params.ck) {
    return { status: 'EXPIRED', ok: false, msg: '缺少阿里云盘扫码参数' };
  }

  try {
    const body = new URLSearchParams({
      t: params.t,
      ck: params.ck,
      appName: 'aliyun_drive',
      fromSite: '52',
    });
    const resp = await fetch(
      'https://passport.aliyundrive.com/newlogin/qrcode/query.do?appName=aliyun_drive&fromSite=52&_bx-v=2.5.31',
      {
        method: 'POST',
        headers: {
          'User-Agent': UA_ALI_WEB,
          Referer: 'https://www.aliyundrive.com/',
          Origin: 'https://www.aliyundrive.com',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(15000),
      }
    );
    const json = (await resp.json().catch(() => null)) as {
      content?: { data?: { qrCodeStatus?: string; bizExt?: string } };
    } | null;

    const x = json?.content?.data;
    if (!x) {
      return { status: 'NEW', msg: '等待扫码…' };
    }

    const st = String(x.qrCodeStatus || 'NEW');
    if (st === 'CONFIRMED') {
      let rt: string | null = null;
      try {
        const b64 = String(x.bizExt || '');
        if (b64) {
          const decoded = Buffer.from(b64, 'base64').toString('utf8');
          const parsed = JSON.parse(decoded);
          rt = findRefreshTokenRecursive(parsed);
        }
      } catch {
        rt = null;
      }

      if (rt) {
        params.onTokenSaved(rt);
        return {
          status: 'CONFIRMED',
          ok: true,
          msg: '阿里云盘扫码登录成功，凭据已安全保存并解除熔断',
        };
      }
      return {
        status: 'CONFIRMED',
        ok: false,
        msg: '手机已确认，但未解析出 refresh_token，请重试或手动粘贴',
      };
    }

    if (st === 'SCANED') {
      return { status: 'SCANED', msg: '已扫码，请在阿里云盘 App 上点击确认登录…' };
    }
    if (st === 'EXPIRED' || st === 'CANCELED') {
      return { status: st, ok: false, msg: st === 'CANCELED' ? '已取消扫码登录' : '二维码已过期，请重新生成' };
    }

    return { status: st, msg: '等待阿里云盘 App 扫码…' };
  } catch (err) {
    return { status: 'NEW', msg: `状态轮询中（${(err as Error).message.slice(0, 40)}）` };
  }
}
