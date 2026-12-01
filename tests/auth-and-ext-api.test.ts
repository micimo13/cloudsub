/**
 * Web 面板会话 + /api/ext 加固的集成测试（缺陷 A2 / A4）
 *
 * 这两项都在 startServer() 内部，没法纯函数直测，所以这里真起进程、真发 HTTP：
 *   - A2：/api/ext 的 CORS 不再反射任意 Origin；令牌只接受请求头，查询参数被拒
 *   - A4：会话签名密钥持久化 —— 重启后旧会话令牌仍然有效；登出后立即失效
 *
 * 用一次性数据目录 + 动态端口，互不干扰。
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const PASSWORD = 'test-panel-password';
const EXT_TOKEN = 'cs_test_rw_token';
const ALLOWED_ORIGIN = 'https://allowed.example';
const DENIED_ORIGIN = 'https://evil.example';

let dataDir = '';
let child: ChildProcess | undefined;
let baseUrl = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function startServer(): Promise<void> {
  const port = await freePort();
  child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      CLOUDSUB_DATA: dataDir,
      CLOUDSUB_CLEAN_START: 'true',
      CLOUDSUB_WEB_PASSWORD: PASSWORD,
      CLOUDSUB_EXT_TOKENS: EXT_TOKEN,
      CLOUDSUB_EXT_CORS_ORIGINS: ALLOWED_ORIGIN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  baseUrl = `http://127.0.0.1:${port}`;

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early (code ${child.exitCode})`);
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return;
    } catch {
      // 尚未监听，继续等
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not become healthy in time');
}

async function stopServer(): Promise<void> {
  if (!child) return;
  const proc = child;
  child = undefined;
  proc.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudsub-it-'));
  await startServer();
});

after(async () => {
  await stopServer();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('A2：/api/ext CORS 不再反射任意 Origin', () => {
  it('白名单内的 Origin 会拿到对应的 ACAO', async () => {
    const r = await fetch(`${baseUrl}/api/ext/health`, {
      method: 'OPTIONS',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  });

  it('未授权 Origin 不下发 ACAO（浏览器自行拦截）', async () => {
    const r = await fetch(`${baseUrl}/api/ext/health`, {
      method: 'OPTIONS',
      headers: { Origin: DENIED_ORIGIN },
    });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  });

  it('同源请求（Origin 与 Host 一致）被放行', async () => {
    const r = await fetch(`${baseUrl}/api/ext/health`, {
      method: 'OPTIONS',
      headers: { Origin: baseUrl },
    });
    assert.equal(r.headers.get('access-control-allow-origin'), baseUrl);
  });

  it('始终声明 Vary: Origin，避免中间缓存串源', async () => {
    const r = await fetch(`${baseUrl}/api/ext/health`, { headers: { Origin: DENIED_ORIGIN } });
    assert.match(String(r.headers.get('vary') || ''), /Origin/i);
  });
});

describe('A2：令牌只接受请求头', () => {
  it('请求头带令牌可用', async () => {
    const r = await fetch(`${baseUrl}/api/ext/health`, {
      headers: { 'X-CloudSub-Token': EXT_TOKEN },
    });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
  });

  it('查询参数带令牌被拒绝，并提示改用请求头', async () => {
    const r = await fetch(`${baseUrl}/api/ext/health?token=${EXT_TOKEN}`);
    assert.equal(r.status, 401);
    const body = await r.json();
    assert.match(String(body.error || ''), /X-CloudSub-Token/);
  });

  it('无令牌一律 401', async () => {
    assert.equal((await fetch(`${baseUrl}/api/ext/health`)).status, 401);
  });
});

describe('A4：面板会话与密钥持久化', () => {
  let sessionToken = '';

  it('密码正确时下发会话令牌', async () => {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.ok, true);
    assert.ok(String(body.token || '').includes('.'));
    sessionToken = body.token;
  });

  it('错误密码不下发令牌', async () => {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(r.status, 401);
  });

  it('令牌可访问受保护接口', async () => {
    const r = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    assert.equal((await r.json()).authenticated, true);
  });

  it('★ 重启后同一会话令牌仍然有效（说明签名密钥已持久化）', async () => {
    await stopServer();
    await startServer();

    const r = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    const body = await r.json();
    assert.equal(body.authRequired, true);
    assert.equal(body.authenticated, true, '重启前签发的会话令牌不应失效');
  });

  it('登出后该令牌立即失效', async () => {
    await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    const r = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    assert.equal((await r.json()).authenticated, false);
  });
});
