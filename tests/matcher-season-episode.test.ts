/**
 * matcher.ts 季/集解析回归测试（缺陷2：第N季 季号被误当集数）
 *
 * 缺陷2 的机制是两层叠加，测试要同时钉住：
 *   1. 集数正则不允 `第` 分支吞掉季号（数字后紧跟 季/部 时该分支不成立）
 *   2. 集数正则命中失败后，回落到「文件名 / 路径末段」提取纯数字集号
 *      （matcher.ts parseSeasonAndEpisode 末尾的 fallback，candidateName 取
 *       options.fileNameOnly 或 note 的最后一段）
 *
 * 因此仅断言最终 season/episode，不假设是哪一层修好的 —— 层内实现可以演进，
 * 对外语义不能变。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluateMatchAndNaming } from '../src/server/matcher.ts';

function parse(note: string, fileNameOnly?: string) {
  return evaluateMatchAndNaming({
    subTitle: '灵笼',
    subYear: '2024',
    tmdbId: 106449,
    mediaType: 'tv',
    note,
    fileNameOnly,
  });
}

describe('缺陷2：季号不得被当作集数', () => {
  const cases: Array<[string, string | undefined, number, string]> = [
    // [note, fileNameOnly, 期望季, 期望集]
    ['灵笼 第2季/05.mkv', undefined, 2, '05'],
    ['灵笼 第2季/05.mkv', '05.mkv', 2, '05'],
    ['灵笼 第2季 05.mkv', undefined, 2, '05'],
    ['灵笼 第3季/12.mkv', undefined, 3, '12'],
    ['某国产剧/第2季/08.mp4', '08.mp4', 2, '08'],
    ['灵笼 第2季 第08集.mkv', undefined, 2, '08'],
    ['灵笼 第2季 第08集.mkv', '灵笼 第2季 第08集.mkv', 2, '08'],
  ];

  for (const [note, fno, season, episode] of cases) {
    it(`note=${note} fno=${fno ?? '(未传)'} → S${season}E${episode}`, () => {
      const r = parse(note, fno);
      assert.equal(r.season, season);
      assert.equal(r.episode, episode);
    });
  }

  it('season_dir 与 formatted_file 同步反映正确集号', () => {
    const r = parse('灵笼 第2季/05.mkv');
    assert.equal(r.season_dir, 'Season 02');
    assert.match(r.formatted_file, /S02E05/);
  });
});

describe('缺陷2 修复不得破坏既有解析能力', () => {
  const cases: Array<[string, number, string]> = [
    ['第08集.mkv', 1, '08'],
    ['第8话.mkv', 1, '8'],
    ['第 12 期.mkv', 1, '12'],
    ['第5.mkv', 1, '5'],
    ['Show.S02E08.mkv', 2, '08'],
    ['Show.EP05.mkv', 1, '05'],
  ];

  for (const [note, season, episode] of cases) {
    it(`${note} → S${season}E${episode}`, () => {
      const r = parse(note);
      assert.equal(r.season, season);
      assert.equal(r.episode, episode);
    });
  }
});

describe('中文数字季号（缺陷6）', () => {
  it('第二季 正确解析为 Season 2', () => {
    const r = parse('灵笼 第二季/05.mkv');
    assert.equal(r.season, 2);
    assert.equal(r.episode, '05');
  });

  it('第十二季 正确解析为 Season 12（旧实现回落成 Season 1）', () => {
    const r = parse('灵笼 第十二季/01.mkv');
    assert.equal(r.season, 12);
    assert.equal(r.episode, '01');
  });

  it('第十二季 的 stripped_note 不再出现中文数字混淆', () => {
    const r = parse('灵笼 第十二季/01.mkv');
    assert.match(r.stripped_note, /S12/);
    assert.doesNotMatch(r.stripped_note, /S十二/);
  });
});

describe('第N部 同样按季处理', () => {
  it('第5部 第10集 → Season 5, Episode 10（旧实现把 5 当集数）', () => {
    const r = parse('名侦探柯南 第5部 第10集.mkv');
    assert.equal(r.season, 5);
    assert.equal(r.episode, '10');
  });
});

describe('审查回归：stripped_note 保留季号补零', () => {
  it('第02季 的 stripped_note 保留 S02（不得退化成 S2）', () => {
    const r = parse('灵笼 第02季/05.mkv');
    assert.equal(r.season, 2);
    assert.equal(r.episode, '05');
    assert.match(r.stripped_note, /S02/);
  });
});
