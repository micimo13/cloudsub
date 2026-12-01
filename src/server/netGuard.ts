/**
 * Shared host-level network safety guard (SSRF defense-in-depth).
 *
 * Why this module exists
 * ----------------------
 * The original implementation inlined two nearly-identical hostname string checks in
 * `store.ts` (isSafeExternalUrl) and `drivers.ts` (validateServiceUrl). Both compared
 * `new URL(...).hostname` against literal lower-case IPv4 prefixes. That leaves three
 * concrete gaps, all of which were reproduced:
 *
 *   1. IPv6 literals keep their brackets — `http://[::1]/` yields hostname `[::1]`,
 *      so the `host === '::1'` comparison never fires.
 *   2. IPv4-mapped IPv6 — `http://[::ffff:127.0.0.1]/` is normalized by WHATWG URL to
 *      `[::ffff:7f00:1]`, which matches no prefix at all.
 *   3. No DNS resolution — a name that resolves into a private range (e.g. localtest.me
 *      -> 127.0.0.1) always looks "public" at the string level.
 *
 * This module fixes (1) and (2) and keeps the same allowLan semantics as before.
 *
 * Known residual limitation: (3) is NOT solved here. Resolution happens later inside
 * `fetch`, and hardening that would require making callers async + pinning resolved IPs
 * (which also breaks HTTP proxies). Deployments exposing the panel/API to untrusted
 * networks should additionally block outbound traffic to RFC1918 from the container.
 */

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const ALWAYS_BLOCKED_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'instance-data', // AWS legacy alias
]);

/** Lowercase and unwrap the brackets WHATWG URL keeps around IPv6 literals. */
export function normalizeHost(hostname: string): string {
  let host = String(hostname || '').trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host.endsWith('.')) host = host.slice(0, -1); // fully-qualified trailing dot
  return host;
}

/** Expand any IPv6 textual form (incl. `::` compression and dotted tail) to 8 hextets. */
export function expandIpv6(host: string): number[] | null {
  if (!host.includes(':')) return null;
  let text = host;

  // Trailing embedded dotted IPv4, e.g. `::ffff:127.0.0.1`
  const dotted = text.match(/^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dotted) {
    const octets = dotted[2].split('.').map(Number);
    if (octets.some((n) => n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${dotted[1]}${hi}:${lo}`;
  }

  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  const all = [...head, ...new Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (all.length !== 8) return null;

  const hextets = all.map((h) => (h === '' ? 0 : parseInt(h, 16)));
  if (hextets.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
  return hextets;
}

function ipv6MappedV4(h: number[]): string {
  const isMapped = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
  if (!isMapped) return '';
  return `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
}

function isIpv6Loopback(h: number[]): boolean {
  return h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1;
}

function isIpv6Unspecified(h: number[]): boolean {
  return h.every((n) => n === 0);
}

function isIpv6LinkLocal(h: number[]): boolean {
  return (h[0] & 0xffc0) === 0xfe80;
}

function isIpv6UniqueLocal(h: number[]): boolean {
  return (h[0] & 0xfe00) === 0xfc00;
}

function isIpv6Multicast(h: number[]): boolean {
  return (h[0] & 0xff00) === 0xff00;
}

export function isPrivateIpv4(host: string): boolean {
  const m = host.match(IPV4_RE);
  if (!m) return false;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (octets.some((n) => n > 255)) return false;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export interface HostSafetyOptions {
  /** Allow RFC1918 / loopback targets (self-hosted NAS & Docker service URLs). */
  allowLan?: boolean;
}

export interface HostSafetyVerdict {
  ok: boolean;
  reason?: string;
}

export function checkHostSafety(
  hostname: string,
  options: HostSafetyOptions = {}
): HostSafetyVerdict {
  const allowLan = Boolean(options.allowLan);
  const host = normalizeHost(hostname);
  if (!host) return { ok: false, reason: 'URL 缺少主机名' };

  const ipv6 = expandIpv6(host);
  const embeddedV4 = ipv6 ? ipv6MappedV4(ipv6) : '';
  const ipv4Host = embeddedV4 || (ipv6 ? '' : host);

  // --- Tier 1: never allowed, even for self-hosted deployments -------------
  if (ALWAYS_BLOCKED_HOSTS.has(host) || host === '169.254.169.254') {
    return { ok: false, reason: '拒绝访问云元数据或保留网段地址' };
  }
  if (ipv4Host && /^0\./.test(ipv4Host)) {
    return { ok: false, reason: '拒绝访问云元数据或保留网段地址' };
  }
  if (ipv4Host && /^169\.254\./.test(ipv4Host)) {
    return { ok: false, reason: '拒绝访问云元数据或保留网段地址' };
  }
  if (ipv6 && (isIpv6Unspecified(ipv6) || isIpv6LinkLocal(ipv6) || isIpv6Multicast(ipv6))) {
    return { ok: false, reason: '拒绝访问链路本地、组播或未指定地址' };
  }

  // --- Tier 2: private/LAN targets, allowed only when explicitly opted in --
  if (allowLan) return { ok: true };

  if (ipv4Host && isPrivateIpv4(ipv4Host)) {
    return { ok: false, reason: '拒绝访问内网、回环或云元数据地址' };
  }
  if (ipv6 && (isIpv6Loopback(ipv6) || isIpv6UniqueLocal(ipv6))) {
    return { ok: false, reason: '拒绝访问内网、回环或云元数据地址' };
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, reason: '拒绝访问内网、回环或云元数据地址' };
  }

  return { ok: true };
}
