/**
 * M5 命名结构（04 §17）验收测试：matrix / pmatrix / bmatrix / vmatrix / cases / overbrace。
 *
 * 断言口径：
 *   - parse 用 named 节点的深相等；
 *   - encode 用码位拼出的精确字符串（数学字母不用字面量，避免编辑器改坏）；
 *   - decode 用 `parse(decode(u).latex)` 深相等；
 *   - 往返一律用 E4（字符串不动点）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { encode } from '../src/core/encode.js';
import { decode } from '../src/core/decode.js';
import { parse } from '../src/core/parse.js';
import { ParseError } from '../src/core/errors.js';

// ---------------------------------------------------------------------------
// 期望值构造器
// ---------------------------------------------------------------------------

const n = (value) => ({ type: 'num', value });
const s = (name) => ({ type: 'sym', name });
const b = (op, left, right) => ({ type: 'binary', op, left, right });
const u = (op, arg) => ({ type: 'unary', op, arg });
const nd = (name, args) => ({ type: 'named', name, args });

/** 常用数学斜体字母的码位。 */
const MATH = Object.freeze({
  a: 0x1d44e,
  b: 0x1d44f,
  c: 0x1d450,
  d: 0x1d451,
  n: 0x1d45b,
  x: 0x1d465,
});

const cp = (...codepoints) => String.fromCodePoint(...codepoints);
const m = (name) => cp(MATH[name]);

const MATRIX_2X2 = '\\begin{matrix}1&2\\\\3&4\\end{matrix}';

const expectParseError = (source, code, at) => {
  assert.throws(
    () => parse(source),
    (error) => {
      assert.ok(error instanceof ParseError, '应抛出 ParseError');
      assert.equal(error.code, code);
      assert.deepEqual(error.at, at);
      assert.equal(typeof error.message, 'string');
      assert.ok(error.message.length > 0);
      return true;
    },
    `${source} 应抛出 ${code}`,
  );
};

const decodeOk = (text, label) => {
  const result = decode(text);
  assert.equal(result.ok, true, `${label ?? text} 应解码成功：${JSON.stringify(result)}`);
  assert.match(result.latex, /^[\x20-\x7e]*$/, 'decode 输出必须纯 ASCII');
  return parse(result.latex);
};

const expectE4 = (source, label) => {
  const first = encode(source);
  assert.equal(first.ok, true, `${label}：encode 应成功（${first.error}）`);
  const back = decode(first.unicode);
  assert.equal(back.ok, true, `${label}：decode 应成功（${back.error}）`);
  const second = encode(back.latex);
  assert.equal(second.ok, true, `${label}：再编码应成功（${second.error}）`);
  assert.equal(second.unicode, first.unicode, `${label}：E4 字符串不动点被破坏`);
  assert.deepEqual(decode(first.unicode), back, `${label}：解码应当幂等`);
  return first;
};

// ---------------------------------------------------------------------------
// parse：五种环境 + overbrace
// ---------------------------------------------------------------------------

test('parse：matrix 2×2 → named 行/列', () => {
  assert.deepEqual(parse(MATRIX_2X2), [
    nd('matrix', [[n('1'), n('2')], [n('3'), n('4')]]),
  ]);
});

test('parse：pmatrix', () => {
  assert.deepEqual(parse('\\begin{pmatrix}a\\end{pmatrix}'), [
    nd('pmatrix', [[s('a')]]),
  ]);
});

test('parse：bmatrix', () => {
  assert.deepEqual(parse('\\begin{bmatrix}a\\end{bmatrix}'), [
    nd('bmatrix', [[s('a')]]),
  ]);
});

test('parse：vmatrix', () => {
  assert.deepEqual(parse('\\begin{vmatrix}a\\end{vmatrix}'), [
    nd('vmatrix', [[s('a')]]),
  ]);
});

test('parse：cases 的行 / 条件列', () => {
  assert.deepEqual(
    parse('\\begin{cases}x&x>0\\\\-x&x\\le 0\\end{cases}'),
    [
      nd('cases', [
        [s('x'), b('>', s('x'), n('0'))],
        [u('-', s('x')), b('\\le', s('x'), n('0'))],
      ]),
    ],
  );
});

test('parse：overbrace 带标签 → args = [body, label]', () => {
  assert.deepEqual(parse('\\overbrace{a+b}^{n}'), [
    nd('overbrace', [[b('+', s('a'), s('b'))], [s('n')]]),
  ]);
});

test('parse：overbrace 无标签 → args 只有一个槽', () => {
  assert.deepEqual(parse('\\overbrace{x}'), [nd('overbrace', [[s('x')]])]);
});

test('parse：矩阵套矩阵（深度 2）允许', () => {
  assert.deepEqual(
    parse('\\begin{matrix}\\begin{matrix}1\\end{matrix}\\end{matrix}'),
    [nd('matrix', [[nd('matrix', [[n('1')]])]])],
  );
});

// ---------------------------------------------------------------------------
// parse 错误
// ---------------------------------------------------------------------------

test('错误：\\end 与 \\begin 不同名', () => {
  expectParseError('\\begin{matrix}a\\end{pmatrix}', 'UNEXPECTED_TOKEN', [20, 28]);
});

test('错误：未知环境名', () => {
  expectParseError('\\begin{array}a\\end{array}', 'UNSUPPORTED_COMMAND', [7, 13]);
});

test('错误：\\end 没有对应的 \\begin', () => {
  expectParseError('\\end{matrix}', 'UNEXPECTED_TOKEN', [0, 4]);
});

test('错误：\\begin 未闭合', () => {
  expectParseError('\\begin{matrix}a', 'UNEXPECTED_TOKEN', [0, 6]);
});

test('错误：overbrace 重复标签（04 §17.5）', () => {
  expectParseError('\\overbrace{x}^{a}^{b}', 'DUPLICATE_SCRIPT', [17, 18]);
});

test('错误：命名结构嵌套超过 2 层（04 §17.5）', () => {
  const source = '\\begin{matrix}'.repeat(3) + '1' + '\\end{matrix}'.repeat(3);
  expectParseError(source, 'DEPTH_LIMIT', [28, 34]);
});

test('错误：空单元格 → NOT_ENCODABLE（04 §17.2）', () => {
  const source = '\\begin{matrix}a&' + '\\\\' + 'b&c\\end{matrix}';
  expectParseError(source, 'NOT_ENCODABLE', [16, 18]);
  const result = encode(source);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'NOT_ENCODABLE');
});

test('错误：空行 → NOT_ENCODABLE（04 §17.2）', () => {
  const source = '\\begin{matrix}a' + '\\\\' + '\\end{matrix}';
  expectParseError(source, 'NOT_ENCODABLE', [17, 21]);
  assert.equal(encode(source).error, 'NOT_ENCODABLE');
});

test('错误：空环境 → NOT_ENCODABLE', () => {
  expectParseError('\\begin{matrix}\\end{matrix}', 'NOT_ENCODABLE', [14, 18]);
});

// ---------------------------------------------------------------------------
// encode：每种环境逐字节断言
// ---------------------------------------------------------------------------

test('encode：matrix(1,2;3,4)', () => {
  const result = encode(MATRIX_2X2);
  assert.equal(result.ok, true);
  assert.equal(result.unicode, 'matrix(1,2;3,4)');
  assert.equal(result.exact, true);
  assert.deepEqual(result.warnings, []);
});

test('encode：pmatrix', () => {
  assert.equal(
    encode('\\begin{pmatrix}a\\end{pmatrix}').unicode,
    'pmatrix(' + m('a') + ')',
  );
});

test('encode：bmatrix', () => {
  assert.equal(
    encode('\\begin{bmatrix}a\\end{bmatrix}').unicode,
    'bmatrix(' + m('a') + ')',
  );
});

test('encode：vmatrix', () => {
  assert.equal(
    encode('\\begin{vmatrix}a\\end{vmatrix}').unicode,
    'vmatrix(' + m('a') + ')',
  );
});

test('encode：cases', () => {
  assert.equal(
    encode('\\begin{cases}x&x>0\\\\-x&x\\le 0\\end{cases}').unicode,
    'cases(' + m('x') + ',' + m('x') + '>0;' + cp(0x2212) + m('x') + ',' +
      m('x') + cp(0x2264) + '0)',
  );
});

test('encode：overbrace 带标签', () => {
  assert.equal(
    encode('\\overbrace{a+b}^{n}').unicode,
    'overbrace(' + m('a') + '+' + m('b') + ',' + m('n') + ')',
  );
});

test('encode：overbrace 无标签', () => {
  assert.equal(
    encode('\\overbrace{x}').unicode,
    'overbrace(' + m('x') + ')',
  );
});

test('encode：\\mathrm{…} 拼出六个保留字都 → AMBIGUOUS（04 §17.4）', () => {
  for (const name of [
    'matrix',
    'pmatrix',
    'bmatrix',
    'vmatrix',
    'cases',
    'overbrace',
  ]) {
    const result = encode(`\\mathrm{${name}}`);
    assert.equal(result.ok, false, name);
    assert.equal(result.error, 'AMBIGUOUS', name);
  }
});

test('encode：visual 档案不做二维排版，退回单行命名形式（04 §17.5）', () => {
  const result = encode(MATRIX_2X2, { profile: 'visual' });
  assert.equal(result.ok, true);
  assert.equal(result.unicode, 'matrix(1,2;3,4)');
  assert.equal(result.exact, false);

  // 即使显式 stacking: true，矩阵也不做二维排版。
  const stacked = encode(MATRIX_2X2, { profile: 'visual', stacking: true });
  assert.equal(stacked.ok, true);
  assert.equal(stacked.unicode, 'matrix(1,2;3,4)');
});

// ---------------------------------------------------------------------------
// decode：命名形式 → AST
// ---------------------------------------------------------------------------

test('decode：matrix(1,2;3,4) 解回 named AST', () => {
  assert.deepEqual(decodeOk('matrix(1,2;3,4)'), [
    nd('matrix', [[n('1'), n('2')], [n('3'), n('4')]]),
  ]);
});

test('decode：matrix(matrix(1)) 正确分层', () => {
  assert.deepEqual(decodeOk('matrix(matrix(1))'), [
    nd('matrix', [[nd('matrix', [[n('1')]])]]),
  ]);
});

test('decode：overbrace(body,label) 与 overbrace(body)', () => {
  assert.deepEqual(
    decodeOk('overbrace(' + m('a') + '+' + m('b') + ',' + m('n') + ')'),
    [nd('overbrace', [[b('+', s('a'), s('b'))], [s('n')]])],
  );
  assert.deepEqual(decodeOk('overbrace(' + m('x') + ')'), [
    nd('overbrace', [[s('x')]]),
  ]);
});

test('decode：text(…) 内的逗号整段跳过，不算单元格分隔符', () => {
  const source = '\\begin{matrix}\\text{a,b}&1\\end{matrix}';
  const encoded = encode(source);
  assert.equal(encoded.ok, true);
  assert.equal(encoded.unicode, 'matrix(text(a,b),1)');
  assert.deepEqual(decodeOk(encoded.unicode), parse(source));
});

test('decode 错误：空单元格', () => {
  const result = decode('matrix(1,,2)');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'UNEXPECTED_TOKEN');
});

test('decode 错误：空行', () => {
  const result = decode('matrix(1;)');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'UNEXPECTED_TOKEN');
});

test('decode 错误：空命名结构', () => {
  const result = decode('matrix()');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'MISSING_ARGUMENT');
});

test('decode 错误：命名结构嵌套超过 2 层', () => {
  const result = decode('matrix(matrix(matrix(1)))');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'DEPTH_LIMIT');
  assert.deepEqual(result.at, [14, 20]);
});

test('decode 错误：命名结构之外的 , / ;', () => {
  const result = decode('1,2');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'UNKNOWN_CODEPOINT');
  assert.deepEqual(result.at, [1, 2]);
});

// ---------------------------------------------------------------------------
// 往返：每种环境一条 E4
// ---------------------------------------------------------------------------

const E4_SOURCES = [
  ['matrix 2×2', MATRIX_2X2],
  ['pmatrix', '\\begin{pmatrix}a\\end{pmatrix}'],
  ['bmatrix', '\\begin{bmatrix}a\\end{bmatrix}'],
  ['vmatrix', '\\begin{vmatrix}a\\end{vmatrix}'],
  ['cases', '\\begin{cases}x&x>0\\\\-x&x\\le 0\\end{cases}'],
  ['overbrace 带标签', '\\overbrace{a+b}^{n}'],
  ['overbrace 无标签', '\\overbrace{x}'],
  ['矩阵套矩阵', '\\begin{matrix}\\begin{matrix}1\\end{matrix}\\end{matrix}'],
];

for (const [label, source] of E4_SOURCES) {
  test(`E4：${label}`, () => {
    expectE4(source, label);
  });
}

// ---------------------------------------------------------------------------
// 手写清单：真实公式（2×2 行列式、分段函数、overbrace 求和）
// ---------------------------------------------------------------------------

test('手写清单：2×2 行列式', () => {
  const source = '\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}';
  const result = expectE4(source, '2×2 行列式');
  assert.equal(
    result.unicode,
    'vmatrix(' + m('a') + ',' + m('b') + ';' + m('c') + ',' + m('d') + ')',
  );
});

test('手写清单：分段函数', () => {
  expectE4(
    '\\begin{cases}x^2&x\\ge 0\\\\-x&x<0\\end{cases}',
    '分段函数',
  );
});

test('手写清单：overbrace 求和', () => {
  expectE4('\\overbrace{a_1+a_2+\\cdots+a_n}^{n}', 'overbrace 求和');
});
