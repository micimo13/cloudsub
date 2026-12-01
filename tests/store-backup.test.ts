/**
 * store.ts 备份安全契约测试（缺陷4：导出未按文档关闭危险开关）
 *
 * 契约：备份导出必须剥离密钥，并且**永远**把 strm_delete_cloud_on_missing 写成 false；
 * 恢复时若收到 true，必须强制关闭并留下 WARN 日志（不静默修改用户配置）。
 *
 * store.ts 在模块顶层创建 CloudSubStore 单例（构造函数会打开 SQLite），
 * 因此这里先指向临时目录、再动态 import，保证测试可重复且不碰真实数据。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

let tmpDir = '';
let store: (typeof import('../src/server/store.ts'))['store'];

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudsub-test-'));
  process.env.CLOUDSUB_DATA = tmpDir;
  process.env.CLOUDSUB_DB = path.join(tmpDir, 'test.db');
  process.env.CLOUDSUB_CLEAN_START = 'true';
  ({ store } = await import('../src/server/store.ts'));
});

after(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('exportBackup 安全性', () => {
  it('导出结构里不含 secrets 字段（密钥与 cfg 在类型上就是两组字段）', () => {
    const dump = store.exportBackup() as unknown as Record<string, unknown>;
    assert.equal('secrets' in dump, false);
    const json = JSON.stringify(dump);
    for (const needle of ['cookie115', 'ali_refresh_token', 'tmdb_api_key', 'llm_api_key', 'strm_secret']) {
      assert.equal(json.includes(needle), false, `导出内容不应包含 ${needle}`);
    }
  });

  it('无论运行时开关是什么，导出都强制写 false', () => {
    store.cfg.strm_delete_cloud_on_missing = true;
    assert.equal(store.exportBackup().cfg.strm_delete_cloud_on_missing, false);

    store.cfg.strm_delete_cloud_on_missing = false;
    assert.equal(store.exportBackup().cfg.strm_delete_cloud_on_missing, false);
  });

  it('导出带 version 与导出时间戳', () => {
    const dump = store.exportBackup();
    assert.equal(dump.version, 1);
    assert.ok(!Number.isNaN(Date.parse(dump.exported_at)));
  });
});

describe('restoreBackup 安全契约', () => {
  it('恢复一份被动手脚的备份时，强制关闭危险开关并留 WARN 日志', () => {
    const before = store.logs.length;
    const res = store.restoreBackup({
      version: 1,
      cfg: { strm_delete_cloud_on_missing: true },
      subs: [],
    });

    assert.equal(res.ok, true);
    assert.equal(store.cfg.strm_delete_cloud_on_missing, false);

    const added = store.logs.slice(before);
    assert.ok(
      added.some((l) => l.level === 'WARN' && l.msg.includes('strm_delete_cloud_on_missing')),
      '应写入一条可定位的 WARN 日志'
    );
  });

  it('拒绝非对象根节点', () => {
    for (const bad of [null, undefined, 'x', 42, []]) {
      assert.equal(store.restoreBackup(bad).ok, false);
    }
  });

  it('拒绝不支持的版本号', () => {
    assert.equal(store.restoreBackup({ version: 99, cfg: {}, subs: [] }).ok, false);
  });

  it('正常恢复订阅并返回恢复条数', () => {
    const res = store.restoreBackup({
      version: 1,
      cfg: {},
      subs: [
        // tmdb_id 与 official/title 是必填：缺任一都会被静默跳过（restoredSubs 不计数）
        { id: 1, tmdb_id: 106449, title: '灵笼', official: '灵笼', year: '2024', status: 'active', genres: [], extra_list: [] },
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(res.restoredSubs, 1);
  });

  it('缺 tmdb_id 的订阅条目被跳过而不是写坏数据', () => {
    const res = store.restoreBackup({
      version: 1,
      cfg: {},
      subs: [{ id: 2, title: '无 ID 的条目', official: '无 ID 的条目', year: '2024' }],
    });
    assert.equal(res.ok, true);
    assert.equal(res.restoredSubs, 0);
  });
});
