// M4 visual 档案验收测试（internal/00-施工计划.md §16）。
// 运行：NODE_OPTIONS=--test-isolation=none node --test
//
// 与 encode.test.mjs 一样，期望值一律用码位数组：数学字母与组合符在编辑器里
// 容易被隐藏字符或 NFC 改坏。

import assert from 'node:assert/strict';
import test from 'node:test';

import { checkAlphabet, encode } from '../src/core/encode.js';
import { decode } from '../src/core/decode.js';
import {
  hbox,
  textBox,
  textWidth,
  vbox,
} from '../src/core/layout.js';
import { VISUAL_DEFAULTS } from '../src/core/visual.js';

const cps = (text) => Array.from(text, (ch) => ch.codePointAt(0));

const A = 0x1d434;
const B = 0x1d435;
const a = 0x1d44e;
const b = 0x1d44f;
const c = 0x1d450;
const i = 0x1d456;
const n = 0x1d45b;
const x = 0x1d465;

const BAR = 0x23af; // ⎯
const SUM_TOP = 0x23b2; // ⎲
const SUM_BOTTOM = 0x23b3; // ⎳
const FRAC_SLASH = 0x2044; // ⁄
const SQRT = 0x221a; // √

function visual(source, options) {
  const result = encode(source, { profile: 'visual', ...options });
  assert.equal(result.ok, true, `${JSON.stringify(source)} 应成功：${JSON.stringify(result)}`);
  return result;
}

function expectVisual(source, expected, options) {
  const result = visual(source, options);
  assert.deepEqual(
    cps(result.unicode),
    expected,
    `${JSON.stringify(source)} 的视觉输出码位不符`,
  );
  return result;
}

/** 断言多行输出每行等宽（按码位，不是 UTF-16 单元），返回切好的行。 */
function assertEqualWidths(unicode, label) {
  const lines = unicode.split('\n');
  assert.ok(lines.length >= 2, `${label} 应是多行输出`);
  const widths = lines.map(textWidth);
  for (const width of widths) {
    assert.equal(width, widths[0], `${label}：各行宽度不一致 ${JSON.stringify(widths)}`);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 保守规则表（04 §15.3 / 施工计划 §15.2）：每行一条，逐码位断言
// ---------------------------------------------------------------------------

test('保守视觉：\\vec{AB} → 𝐴𝐵⃗（组合符贴最后一个字符）', () => {
  expectVisual('\\vec{AB}', [A, B, 0x20d7]);
});

test('保守视觉：\\hat{ab} → 𝑎𝑏̂', () => {
  expectVisual('\\hat{ab}', [a, b, 0x0302]);
});

test('保守视觉：x^{y^{z}} → 𝑥ʸᶻ（逐字上标穿透嵌套）', () => {
  expectVisual('x^{y^{z}}', [x, 0x02b8, 0x1dbb]);
});

test('保守视觉：\\sqrt[5]{x} → ⁵√𝑥', () => {
  expectVisual('\\sqrt[5]{x}', [0x2075, SQRT, x]);
});

test('保守视觉：可映射的下标嵌套也逐字展平（同向才展平）', () => {
  // x_{i_j}：上标规则的对偶；ᵢ ⱼ 都在 SUBSCRIPT 表里。
  expectVisual('x_{i_j}', [x, 0x1d62, 0x2c7c]);
});

test('保守视觉：没有上标码位的字符整棵子树退回严格层', () => {
  for (const source of ['x^{\\pi}', 'x^{y\\pi}', '\\sqrt[\\pi]{x}', '\\hat{\\mathrm{a}}']) {
    const strict = encode(source);
    assert.equal(strict.ok, true, `${source} 的严格层应成功`);
    const result = visual(source);
    assert.equal(
      result.unicode,
      strict.unicode,
      `${source} 落不了地时必须退回严格层，不能输出半个字符`,
    );
    assert.equal(result.unicode.includes('\u02b8'), false, `${source} 不应有半个上标`);
  }
});

test('保守视觉：输出仍在可逆字母表内，且是 NFC 稳定串', () => {
  for (const source of ['\\vec{AB}', '\\hat{ab}', 'x^{y^{z}}', '\\sqrt[5]{x}']) {
    const result = visual(source);
    assert.equal(result.unicode.normalize('NFC'), result.unicode, `${source} 不是 NFC 稳定串`);
    assert.equal(checkAlphabet(result.unicode), true, `${source} 的输出不在可逆字母表内`);
  }
});

// ---------------------------------------------------------------------------
// 二维堆叠（04 §15.4 / 施工计划 §15.4）
// ---------------------------------------------------------------------------

test('堆叠：\\frac{a}{b} → 分子 / ⎯ / 分母', () => {
  const result = visual('\\frac{a}{b}', { stacking: true });
  assert.deepEqual(
    result.unicode.split('\n').map(cps),
    [[a], [BAR], [b]],
  );
});

test('堆叠：\\sum_{i=1}^{n} i^2 → 上限 / ⎲⎳ / 下限，再拼 body', () => {
  const result = visual('\\sum_{i=1}^{n} i^2', { stacking: true });
  const lines = result.unicode.split('\n');
  assert.deepEqual(
    lines.map(cps),
    [
      [n, 0x20, 0x20, 0x20, 0x20],
      [SUM_TOP, 0x20, 0x20, i, 0x00b2],
      [SUM_BOTTOM, 0x20, 0x20, 0x20, 0x20],
      [i, 0x3d, 0x31, 0x20, 0x20],
    ],
  );
  assert.equal(lines.length, 4, '∑ 由 ⎲/⎳ 两行拼成，加上下限共四行');
  assertEqualWidths(result.unicode, '\\sum');
});

test('堆叠：嵌套两层 frac', () => {
  const result = visual('\\frac{\\frac{a}{b}}{c}', { stacking: true });
  assert.deepEqual(
    result.unicode.split('\n').map(cps),
    [[a], [BAR], [b], [BAR], [c]],
  );
});

test('堆叠：只对 sum / int / iint 生效，prod 与 oint 退回单行', () => {
  for (const source of ['\\prod_{i=1}^{n} i', '\\oint_C f']) {
    const result = visual(source, { stacking: true });
    assert.equal(result.unicode.includes('\n'), false, `${source} 不应堆叠`);
    assert.equal(result.unicode, encode(source).unicode, `${source} 应退回单行保守输出`);
  }
  // \oint 保留 ∮ 本身：不能拿积分族的 ⌠/⌡ 硬拼（会丢掉圆圈、变成普通积分）。
  const ointText = visual('\\oint_C f', { stacking: true }).unicode;
  assert.ok(ointText.includes('∮'), '\\oint 单行输出必须保留 ∮');
  assert.equal(ointText.includes('\u2320'), false, '\\oint 不应出现积分的半截件');

  for (const source of ['\\sum_{i=1}^{n} i^2', '\\int_0^1 x', '\\iint_C x']) {
    const result = visual(source, { stacking: true });
    assert.ok(result.unicode.includes('\n'), `${source} 应堆叠`);
    assertEqualWidths(result.unicode, source);
    assert.equal(
      decode(result.unicode).error,
      'UNKNOWN_CODEPOINT',
      `${source} 的堆叠输出应天然隔离`,
    );
  }
});

test('堆叠：分式深度超过 2 退回单行（用 ⁄）', () => {
  const result = visual('\\frac{\\frac{\\frac{a}{b}}{c}}{d}', { stacking: true });
  const lines = result.unicode.split('\n');
  assert.deepEqual(
    lines,
    ['𝑎⁄𝑏', '⎯⎯⎯', '𝑐  ', '⎯⎯⎯', '𝑑  '],
  );
  assert.deepEqual(cps(lines[0]), [a, FRAC_SLASH, b]);
});

test('堆叠：水平拼接（a+frac）按分式的横线行对齐', () => {
  const result = visual('a+\\frac{b}{c}', { stacking: true });
  assert.deepEqual(result.unicode.split('\n'), ['  𝑏', '𝑎+⎯', '  𝑐']);
});

test('堆叠：所有输出行等宽', () => {
  const sources = ['\\frac{a}{b}', '\\sum_{i=1}^{n} i^2', '\\frac{\\frac{a}{b}}{c}'];
  for (const source of sources) {
    const result = visual(source, { stacking: true });
    assertEqualWidths(result.unicode, source);
  }
});

test('堆叠：decode 必须失败，且是 UNKNOWN_CODEPOINT（天然隔离）', () => {
  const sources = ['\\frac{a}{b}', '\\sum_{i=1}^{n} i^2', '\\frac{\\frac{a}{b}}{c}'];
  for (const source of sources) {
    const result = visual(source, { stacking: true });
    const decoded = decode(result.unicode);
    assert.equal(decoded.ok, false, `${source} 的堆叠输出不应被 decode 接受`);
    assert.equal(decoded.error, 'UNKNOWN_CODEPOINT', `${source}：${JSON.stringify(decoded)}`);
  }
});

test('堆叠：堆叠件不在可逆字母表内（checkAlphabet 为 false，但 visual 仍成功）', () => {
  const result = visual('\\frac{a}{b}', { stacking: true });
  assert.equal(checkAlphabet(result.unicode), false);
});

// ---------------------------------------------------------------------------
// 默认值与参数
// ---------------------------------------------------------------------------

test('默认值：stacking === false（visual 默认单行、保守）', () => {
  assert.deepEqual({ ...VISUAL_DEFAULTS }, { stacking: false });
  assert.ok(Object.isFrozen(VISUAL_DEFAULTS));

  // 不传参数：单行（stacking 默认 false），保守规则生效。
  const plain = visual('\\frac{a}{b}');
  assert.equal(plain.unicode.includes('\n'), false);
  assert.equal(plain.unicode, encode('\\frac{a}{b}').unicode);
  assert.notEqual(visual('\\vec{AB}').unicode, encode('\\vec{AB}').unicode);

  const explicit = visual('\\frac{a}{b}', { stacking: false });
  assert.equal(explicit.unicode, plain.unicode);
});

test('visualLevel 已删除：传入时任何档案都静默忽略，不报错', () => {
  for (const value of ['conservative', 'aggressive', 'radical', undefined]) {
    const visualResult = encode('\\vec{AB}', { profile: 'visual', visualLevel: value });
    assert.equal(visualResult.ok, true, `visual + visualLevel=${String(value)} 应成功`);
    assert.equal(visualResult.unicode, '𝐴𝐵⃗');

    const strictResult = encode('x', { visualLevel: value });
    assert.equal(strictResult.ok, true, `strict + visualLevel=${String(value)} 应成功`);
    assert.equal(strictResult.unicode, '𝑥');
  }
});

test('非 visual 档传 stacking → INVALID_OPTION', () => {
  for (const options of [{ stacking: true }, { stacking: false }]) {
    const result = encode('x', options);
    assert.equal(result.ok, false, JSON.stringify(options));
    assert.equal(result.error, 'INVALID_OPTION', JSON.stringify(options));
    assert.equal(result.at, null);
  }
});

test('visual 参数取值校验：非布尔 stacking → INVALID_OPTION', () => {
  for (const stacking of ['yes', 1, null]) {
    const result = encode('x', { profile: 'visual', stacking });
    assert.equal(result.ok, false, JSON.stringify(stacking));
    assert.equal(result.error, 'INVALID_OPTION', JSON.stringify(stacking));
  }
});

test('visual 解析错误与严格档同形（仍走 parse）', () => {
  const result = encode('\\foo x', { profile: 'visual' });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'UNSUPPORTED_COMMAND');
  assert.deepEqual(result.at, [0, 4]);
});

// ---------------------------------------------------------------------------
// Box 模型（施工计划 §15.3）
// ---------------------------------------------------------------------------

test('Box：hbox 按 baseline 对齐、短侧补空行；vbox 基线落在分隔行', () => {
  const tall = { lines: ['a', 'b'], width: 1, baseline: 1 };
  const joined = hbox(textBox('x'), tall);
  assert.equal(joined.width, 2);
  assert.equal(joined.baseline, 1);
  assert.deepEqual(joined.lines, [' a', 'xb']);

  const stacked = vbox(textBox('n'), '⎯', textBox('d'));
  assert.equal(stacked.width, 1);
  assert.equal(stacked.baseline, 1);
  assert.deepEqual(stacked.lines, ['n', '⎯', 'd']);
});

test('Box：1 码位 = 1 列，代理对不按 UTF-16 长度算', () => {
  assert.equal(textWidth('𝑥'), 1);
  assert.equal(textWidth('⎯'), 1);
  const joined = hbox(textBox('𝑥'), textBox('y'));
  assert.equal(joined.width, 2);
  assert.deepEqual(joined.lines, ['𝑥y']);
});
