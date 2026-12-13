/**
 * M3：AST 源码位置（span）与编码期精确定位。
 *
 * span 是**不可枚举**自有属性，所以既有的 `deepStrictEqual(parse(s), 期望AST)`
 * 断言、`JSON.stringify` 与对象展开都看不到它；本文件钉住三件事：
 *   1. 哪些节点有 span、区间是否覆盖正确的源码字符；
 *   2. `STYLE_UNAVAILABLE` 的 `at` 取自失败节点；
 *   3. span 不改变 AST 的可枚举形状。
 *
 * 位置一律是源码字符下标（源为纯 ASCII），区间半开 `[start, end)`。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { getSpan, setSpan, walk } from '../src/core/ast.js';
import { encode } from '../src/core/encode.js';
import { parse } from '../src/core/parse.js';

const nodesOfType = (source, type) => {
  const found = [];
  walk(parse(source), (node) => {
    if (node.type === type) found.push(node);
  });
  return found;
};

/** 断言 STYLE_UNAVAILABLE 的 at 落在 expectedText 上。 */
const assertStyleFailureAt = (source, expectedAt, expectedText, options) => {
  const result = encode(source, options);
  assert.equal(result.ok, false, source);
  assert.equal(result.error, 'STYLE_UNAVAILABLE', source);
  assert.deepEqual(result.at, expectedAt, source);
  assert.equal(source.slice(result.at[0], result.at[1]), expectedText, source);
};

// ---------------------------------------------------------------------------
// 1. 失败节点的 span 与 encode().at
// ---------------------------------------------------------------------------

test('\\mathbb{\\pi}：at 精确到 \\pi', () => {
  assertStyleFailureAt('\\mathbb{\\pi}', [8, 11], '\\pi');

  const [styleNode] = nodesOfType('\\mathbb{\\pi}', 'style');
  const [pi] = nodesOfType('\\mathbb{\\pi}', 'sym');
  assert.deepEqual(getSpan(styleNode), [0, 12], 'style 覆盖整个 \\command{…}');
  assert.deepEqual(getSpan(pi), [8, 11], 'sym 覆盖 \\pi 本身');
});

test('\\mathfrak{I}：at 精确到单个字母 I', () => {
  assertStyleFailureAt('\\mathfrak{I}', [10, 11], 'I');

  const [letter] = nodesOfType('\\mathfrak{I}', 'sym');
  assert.deepEqual(getSpan(letter), [10, 11]);
});

test('\\mathcal{P} 实际可编码（U+1D4AB），不能作为 STYLE_UNAVAILABLE 案例', () => {
  // 规格点名的 \mathcal{P} 在 STYLE 表里确实有码位（script P = U+1D4AB）；
  // 真正缺字形的是 fraktur I/R 与非粗体希腊字母，下一拍用 \mathrm{\alpha} 覆盖。
  const result = encode('\\mathcal{P}');
  assert.equal(result.ok, true);
  assert.equal(result.unicode, '\u{1D4AB}');
  assert.deepEqual(getSpan(nodesOfType('\\mathcal{P}', 'style')[0]), [0, 11]);
  assert.deepEqual(getSpan(nodesOfType('\\mathcal{P}', 'sym')[0]), [9, 10]);
});

test('样式命令内的希腊字母：\\mathrm{\\alpha} at 精确到 \\alpha', () => {
  assertStyleFailureAt('\\mathrm{\\alpha}', [8, 14], '\\alpha');
});

test('带前缀的 x+\\mathbb{\\pi}：at 落在 \\pi 而不是整个式子', () => {
  assertStyleFailureAt('x+\\mathbb{\\pi}', [10, 13], '\\pi');
});

test('多字母场景：\\mathbb{xy\\pi} 只指向失败的 \\pi', () => {
  assertStyleFailureAt('\\mathbb{xy\\pi}', [10, 13], '\\pi');
});

test('多字母场景：前后都有字母时也精确到 \\pi', () => {
  assertStyleFailureAt('ab\\mathbb{\\pi}cd', [10, 13], '\\pi');
});

test('style 节点的 span 覆盖整个命令（花括号 / 单 atom 两种形式）', () => {
  assert.deepEqual(getSpan(nodesOfType('\\mathbf{x}', 'style')[0]), [0, 10]);
  assert.deepEqual(getSpan(nodesOfType('\\mathbf x', 'style')[0]), [0, 9]);
});

test('三档（strict / lossy / visual）的 at 都精确到 \\pi', () => {
  for (const profile of ['strict', 'lossy', 'visual']) {
    assertStyleFailureAt('\\mathbb{\\pi}', [8, 11], '\\pi', { profile });
  }
});

test('lossy：剥离命令后 span 仍映射回原串坐标', () => {
  // \color{red} 被剥离，但 at 是原串里的下标，与 ParseError 的映射规则一致。
  assertStyleFailureAt('\\color{red}\\mathbb{\\pi}', [19, 22], '\\pi', {
    profile: 'lossy',
  });
});

// ---------------------------------------------------------------------------
// 2. span 不可枚举
// ---------------------------------------------------------------------------

test('span 不可枚举：deepStrictEqual / JSON / Object.keys / 展开都不受影响', () => {
  const ast = parse('x');
  const node = ast[0];

  // 既有 415 条测试依赖这条：span 不能出现在可枚举自有属性里。
  assert.deepEqual(ast, [{ type: 'sym', name: 'x' }]);
  assert.deepEqual(Object.keys(node), ['type', 'name']);
  assert.equal(JSON.stringify(ast), '[{"type":"sym","name":"x"}]');
  assert.deepEqual({ ...node }, { type: 'sym', name: 'x' });

  const descriptor = Object.getOwnPropertyDescriptor(node, 'span');
  assert.equal(descriptor.enumerable, false);
  assert.equal(descriptor.configurable, true);
  assert.equal(descriptor.writable, true);
  assert.deepEqual(descriptor.value, [0, 1]);
  assert.deepEqual(getSpan(node), [0, 1]);
});

test('嵌套 style 的 AST 序列化仍不含 span', () => {
  assert.equal(
    JSON.stringify(parse('\\mathbb{x}')),
    '[{"type":"style","variant":"doubleStruck","body":[{"type":"sym","name":"x"}]}]',
  );
});

// ---------------------------------------------------------------------------
// 3. 无 span 的回退
// ---------------------------------------------------------------------------

test('无 span 时 getSpan 返回 null（encode 不接受 AST，回退分支只能内部触发）', () => {
  // encode() 只接受字符串、内部自己 parse；parse 产出的 sym / style 现在都带
  // span，因此“无 span → [0, 源长度]”无法从公开 API 直接构造（decode 产出的
  // AST 也只进 toLatex，不回 encode）。这里验证判定条件本身：
  assert.equal(getSpan({ type: 'sym', name: 'pi' }), null);
  assert.equal(getSpan(null), null);
  assert.equal(getSpan({}), null);
  assert.equal(getSpan({ span: [1] }), null);
  assert.equal(getSpan({ span: '8,11' }), null);

  // 对照：setSpan 之后能读回；重复设置以最后一次为准。
  const node = { type: 'sym', name: 'pi' };
  setSpan(node, 8, 11);
  assert.deepEqual(getSpan(node), [8, 11]);
  setSpan(node, 1, 3);
  assert.deepEqual(getSpan(node), [1, 3]);
});
