/**
 * matcher.ts 文本层回归测试
 *
 * 覆盖三处历史缺陷与一处审查回归：
 *   - 缺陷6：第X季 归一化把中文数字吐成 "S二"
 *   - 缺陷7：装饰性 emoji 被当作反和谐替代符
 *   - 审查回归：第X季 归一化丢掉补零（第02季 曾从 S02 变 S2）
 *
 * matcher.ts 只 import type、无模块级副作用，故本文件可纯函数直测，不需要起服务。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  applyWordsReplace,
  parseCnOrdinal,
  parseWordsReplaceText,
  restoreCensoredEmojis,
  stripResidualEmojis,
} from '../src/server/matcher.ts';

describe('parseCnOrdinal', () => {
  it('接受阿拉伯数字并保留其数值', () => {
    assert.equal(parseCnOrdinal('2'), 2);
    assert.equal(parseCnOrdinal('02'), 2);
    assert.equal(parseCnOrdinal('12'), 12);
  });

  it('覆盖 一..九、十、十一..九十九（旧 CN_NUM 表只能到十）', () => {
    assert.equal(parseCnOrdinal('一'), 1);
    assert.equal(parseCnOrdinal('九'), 9);
    assert.equal(parseCnOrdinal('十'), 10);
    assert.equal(parseCnOrdinal('十一'), 11);
    assert.equal(parseCnOrdinal('二十'), 20);
    assert.equal(parseCnOrdinal('二十一'), 21);
    assert.equal(parseCnOrdinal('九十九'), 99);
  });

  it('无法解析时返回 null，而不是静默回落成 1', () => {
    assert.equal(parseCnOrdinal(''), null);
    assert.equal(parseCnOrdinal('   '), null);
    assert.equal(parseCnOrdinal('百'), null);
    assert.equal(parseCnOrdinal('abc'), null);
    assert.equal(parseCnOrdinal('十一季'), null);
  });
});

describe('applyWordsReplace：第X季 归一化', () => {
  it('中文数字转成阿拉伯数字（缺陷6）', () => {
    assert.match(applyWordsReplace('灵笼 第二季', []), /S2/);
    assert.doesNotMatch(applyWordsReplace('灵笼 第二季', []), /S二/);
  });

  it('中文数字超过十也能转（旧实现会得到 NaN → 回落 S1）', () => {
    assert.match(applyWordsReplace('灵笼 第十二季', []), /S12/);
    assert.match(applyWordsReplace('灵笼 第二十季', []), /S20/);
  });

  it('阿拉伯数字保留补零，与内置默认规则的行为一致（审查回归护栏）', () => {
    // 归一化之前，内置规则 '第([0-9...]+)季' → 'S$1' 会产出 S02；
    // 归一化若用 parseInt 取值就会变成 S2，而 stripped_note 会进入相似度计算。
    assert.match(applyWordsReplace('灵笼 第02季', []), /S02/);
    assert.doesNotMatch(applyWordsReplace('灵笼 第02季', []), /(^|[^\d])S2($|[^\d])/);
    assert.match(applyWordsReplace('灵笼 第2季', []), /S2/);
  });

  it('容忍季号前后的空白', () => {
    assert.match(applyWordsReplace('灵笼 第 2 季', []), /S2/);
    assert.match(applyWordsReplace('灵笼 第  二  季', []), /S2/);
  });

  it('同一串里多个季号都能归一化', () => {
    const out = applyWordsReplace('灵笼 第一季 与 第02季', []);
    assert.match(out, /S1/);
    assert.match(out, /S02/);
  });

  it('无法解析的季号保持原样，不产生垃圾串', () => {
    assert.match(applyWordsReplace('灵笼 第九十九点五季', []), /第九十九点五季/);
  });

  it('自定义规则仍然生效（归一化不能吃掉用户的规则）', () => {
    assert.equal(applyWordsReplace('灵笼ABC', [['ABC', 'XYZ']]), '灵笼XYZ');
  });

  it('自定义规则里的坏正则被安全跳过，不抛异常', () => {
    assert.doesNotThrow(() => applyWordsReplace('灵笼 第2季', [['([', 'x']]));
  });
});

describe('parseWordsReplaceText', () => {
  it('解析合法规则行并忽略注释/空行', () => {
    const r = parseWordsReplaceText('A=>B\n\n# 注释\nC=>D');
    assert.deepEqual(r.rows, [['A', 'B'], ['C', 'D']]);
    assert.deepEqual(r.invalid, []);
  });

  it('非法规则进入 invalid，不静默丢弃', () => {
    const r = parseWordsReplaceText('没有分隔符\nE=>F');
    assert.deepEqual(r.rows, [['E', 'F']]);
    assert.equal(r.invalid.length, 1);
  });
});

describe('restoreCensoredEmojis：位置敏感策略', () => {
  it('紧贴汉字的 emoji 才视为反和谐替代符（emoji 层）', () => {
    assert.equal(restoreCensoredEmojis('凡人修🧚传'), '凡人修仙传');
    // 这一层只做 emoji→汉字；"血落大鹿" → "血洛大陆" 的谐音折叠发生在后续
    // normalizeText / fuzzyHomophoneFold 与 WORDS_REPLACE_DEFAULT 规则里。
    assert.equal(restoreCensoredEmojis('🩸落大🦌'), '血落大鹿');
  });

  it('反和谐走完整流水线后得到正确片名（emoji 层 + 谐音折叠）', () => {
    assert.equal(applyWordsReplace('🩸落大🦌', []), '血洛大陆');
    assert.equal(applyWordsReplace('凡人修🧚传', []), '凡人修仙传');
  });

  it('独立装饰 emoji 不被替换成汉字（缺陷7）', () => {
    // 旧实现会把这里变成 "斗罗大陆 火 第2季"，污染所有下游相似度/命名
    assert.equal(restoreCensoredEmojis('斗罗大陆 🔥 第2季'), '斗罗大陆 🔥 第2季');
    assert.equal(restoreCensoredEmojis('间谍过家家 🌸'), '间谍过家家 🌸');
  });

  it('已知取舍：被空白隔开的反和谐符不再还原（记录当前语义，非缺陷）', () => {
    // 位置敏感策略的代价：'斗破苍穹 🩸' 不再还原成 '斗破苍穹 血'。
    // 若将来放宽，这条断言需要同步修改。
    assert.equal(restoreCensoredEmojis('斗破苍穹 🩸'), '斗破苍穹 🩸');
  });

  it('空输入与无 emoji 输入原样返回', () => {
    assert.equal(restoreCensoredEmojis(''), '');
    assert.equal(restoreCensoredEmojis('灵笼 第2季'), '灵笼 第2季');
  });
});

describe('stripResidualEmojis', () => {
  it('剥掉独立残留 emoji，保留汉字文本', () => {
    const out = stripResidualEmojis('斗罗大陆 🔥 第2季');
    assert.doesNotMatch(out, /🔥/);
    assert.match(out, /斗罗大陆/);
    assert.match(out, /第2季/);
  });
});
