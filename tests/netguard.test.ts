/**
 * netGuard.ts 主机安全护栏测试（缺陷3：SSRF 私网拦截的 3 类绕过）
 *
 * 三处原始缺口：
 *   1. WHATWG URL 对 IPv6 字面量保留方括号 → host === '::1' 永不成立
 *   2. IPv4-mapped IPv6 被规范化为 [::ffff:7f00:1] → 任何前缀规则都匹配不上
 *   3. 不做 DNS 解析 → 解析到内网的域名在字符串层面"看起来是公网"（本模块未解决，见文件头注释）
 *
 * netGuard.ts 无任何 import，可直接测。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  checkHostSafety,
  expandIpv6,
  isPrivateIpv4,
  normalizeHost,
} from '../src/server/netGuard.ts';

describe('normalizeHost', () => {
  it('小写化、去掉 IPv6 方括号、去掉 FQDN 尾点', () => {
    assert.equal(normalizeHost('[::1]'), '::1');
    assert.equal(normalizeHost('Example.COM'), 'example.com');
    assert.equal(normalizeHost('localhost.'), 'localhost');
    assert.equal(normalizeHost('  [::FFFF:127.0.0.1]  '), '::ffff:127.0.0.1');
  });

  it('空输入返回空串', () => {
    assert.equal(normalizeHost(''), '');
  });
});

describe('expandIpv6', () => {
  it('展开 :: 压缩与内嵌点分 IPv4', () => {
    assert.deepEqual(expandIpv6('::1'), [0, 0, 0, 0, 0, 0, 0, 1]);
    assert.deepEqual(expandIpv6('::'), [0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(expandIpv6('::ffff:127.0.0.1'), [0, 0, 0, 0, 0, 0xffff, 0x7f00, 0x0001]);
    assert.deepEqual(expandIpv6('2001:db8::1'), [0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
  });

  it('非 IPv6 或非法输入返回 null（不能误判成"安全"）', () => {
    assert.equal(expandIpv6('example.com'), null);
    assert.equal(expandIpv6('127.0.0.1'), null);
    assert.equal(expandIpv6('fe80:1'), null);
    assert.equal(expandIpv6('::ffff:999.1.1.1'), null);
    assert.equal(expandIpv6('1::2::3'), null);
  });
});

describe('isPrivateIpv4', () => {
  it('覆盖保留段：回环 / RFC1918 / 链路本地 / CGNAT / 组播', () => {
    for (const h of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.100.100.100', '224.0.0.1', '0.0.0.0']) {
      assert.equal(isPrivateIpv4(h), true, `${h} 应判为私网`);
    }
  });

  it('公网地址与边界值不误判', () => {
    for (const h of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '100.63.255.255', '100.128.0.0']) {
      assert.equal(isPrivateIpv4(h), false, `${h} 应判为公网`);
    }
  });

  it('非法 IPv4 字面量返回 false，交由其它分支处理', () => {
    assert.equal(isPrivateIpv4('999.1.1.1'), false);
    assert.equal(isPrivateIpv4('127.0.0'), false);
    assert.equal(isPrivateIpv4('example.com'), false);
  });
});

/** [hostname, allowLan, 期望放行] */
const CASES: Array<[string, boolean, boolean]> = [
  // --- 缺陷3 的三类绕过（必须拦） ---
  ['[::1]', false, false],
  ['[::ffff:127.0.0.1]', false, false],
  ['[::ffff:7f00:1]', false, false],
  // --- 元数据端点：任何模式都必须拦 ---
  ['169.254.169.254', false, false],
  ['[::ffff:169.254.169.254]', false, false],
  ['metadata.google.internal', false, false],
  ['metadata.goog', false, false],
  // --- IPv6 特殊地址 ---
  ['[::]', false, false],
  ['[fe80::1]', false, false],
  ['[fc00::1]', false, false],
  ['[ff02::1]', false, false],
  // --- IPv4 私网/保留 ---
  ['127.0.0.1', false, false],
  ['0.0.0.0', false, false],
  ['10.0.0.5', false, false],
  ['172.16.0.1', false, false],
  ['192.168.1.1', false, false],
  ['100.100.100.100', false, false],
  ['224.0.0.1', false, false],
  // --- 域名形态 ---
  ['localhost', false, false],
  ['LOCALHOST.', false, false],
  ['foo.localhost', false, false],
  ['a.local', false, false],
  ['a.internal', false, false],
  // --- 公网：必须放行，否则会误伤正常资源 ---
  ['example.com', false, true],
  ['8.8.8.8', false, true],
  ['172.32.0.1', false, true],
  ['[2001:db8::1]', false, true],
  // --- allowLan：自托管场景要能配内网 Emby / Docker 服务名 ---
  ['192.168.100.254', true, true],
  ['emby', true, true],
  ['127.0.0.1', true, true],
  ['[::1]', true, true],
  // --- allowLan 也不许放开的三类 ---
  ['169.254.169.254', true, false],
  ['[::ffff:169.254.169.254]', true, false],
  ['[fe80::1]', true, false],
  ['metadata.google.internal', true, false],
];

describe('checkHostSafety', () => {
  for (const [host, allowLan, want] of CASES) {
    it(`${want ? '放行' : '拦截'} ${host}${allowLan ? '（allowLan）' : ''}`, () => {
      assert.equal(checkHostSafety(host, { allowLan }).ok, want);
    });
  }

  it('拦截时给出可读原因', () => {
    const r = checkHostSafety('[::1]');
    assert.equal(r.ok, false);
    assert.ok(r.reason && r.reason.length > 0);
  });

  it('空主机名一律拦截', () => {
    assert.equal(checkHostSafety('').ok, false);
  });
});

describe('已知残留与边界（记录当前语义）', () => {
  it('解析到内网的域名仍会放行 —— 本模块明确不解决 DNS-rebinding', () => {
    // netGuard.ts 顶部注释已声明该限制；彻底修复需异步解析 + IP 钉扎。
    // 这条断言是为了防止将来有人误以为这里已经处理了。
    assert.equal(checkHostSafety('localtest.me').ok, true);
  });

  it('裸 "0" 目前放行 —— 仅因 URL 层会把它规范化成 0.0.0.0 才没有实际危害', () => {
    // new URL('http://0/').hostname === '0.0.0.0'，实际调用路径拿不到裸 "0"。
    // 若将来把 checkHostSafety 直接暴露给原始输入，这里需要补 /^0$/。
    assert.equal(checkHostSafety('0').ok, true);
  });
});
