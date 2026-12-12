// M3 解码器单节点 / 错误 / 字母表验收测试。
// 运行：NODE_OPTIONS=--test-isolation=none node --test
//
// 期望值一律用 Unicode 码位数组输入 + AST 深度相等断言（不比对 LaTeX 快照，
// 因为规范 ASCII 的具体形状不是契约的一部分；契约管的是 AST 与 E4 不动点）。

import assert from 'node:assert/strict';
import test from 'node:test';

import { encode } from '../src/core/encode.js';
import { decode, scan } from '../src/core/decode.js';
import { parse } from '../src/core/parse.js';
import { toLatex } from '../src/core/latex.js';
import { ATOM_BY_CP, TABLE_SIZES } from '../src/core/alphabets.js';

// ---------------------------------------------------------------------------
// 期望值构造器：与 parse.test.mjs 同形，只用普通对象。
// ---------------------------------------------------------------------------

const n = (value) => ({ type: 'num', value });
const s = (name) => ({ type: 'sym', name });
const b = (op, left, right) => ({ type: 'binary', op, left, right });
const u = (op, arg) => ({ type: 'unary', op, arg });
const g = (open, close, body) => ({ type: 'group', open, close, body });
const sc = (base, sup, sub) => ({ type: 'script', base, sup, sub });
const fr = (num, den) => ({ type: 'frac', num, den });
const sq = (index, body) => ({ type: 'sqrt', index, body });
const na = (op, sub, sup, body) => ({ type: 'nary', op, sub, sup, body });
const ac = (mark, base) => ({ type: 'accent', mark, base });
const st = (variant, body) => ({ type: 'style', variant, body });
const fn = (name, arg) => ({ type: 'func', name, arg });
const tx = (value) => ({ type: 'text', value });

/** 码位数组 → 字符串。 */
const cp = (...codepoints) => String.fromCodePoint(...codepoints);
/** 字符串 → 码位数组。 */
const cps = (text) => Array.from(text, (ch) => ch.codePointAt(0));

/** 用码位数组输入 decode，断言成功，并把规范 LaTeX 重新 parse 成 AST。 */
function decodeAst(codepoints, label = '') {
  const input = String.fromCodePoint(...codepoints);
  const result = decode(input);
  assert.equal(
    result.ok,
    true,
    `${label || JSON.stringify(input)} 应解码成功，实际：${JSON.stringify(result)}`,
  );
  assert.match(result.latex, /^[\x20-\x7e]*$/, '输出必须纯 ASCII');
  assert.equal(Object.hasOwn(result, 'exact'), false, 'decode 不返回 exact（04 §9）');
  return parse(result.latex);
}

function expectAst(codepoints, expected, label) {
  assert.deepEqual(decodeAst(codepoints, label), expected, label);
}

function expectError(input, error, at, label) {
  const result = decode(input);
  assert.equal(result.ok, false, `${label || JSON.stringify(input)} 应失败`);
  assert.equal(result.error, error, `${label || JSON.stringify(input)} 的错误码`);
  assert.deepEqual(result.at, at, `${label || JSON.stringify(input)} 的位置`);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0, 'message 不能为空');
  return result;
}

// ---------------------------------------------------------------------------
// 反向表：模块加载时构建 + 自检
// ---------------------------------------------------------------------------

test('反向表：加载即自检，规模与来源一致', () => {
  assert.deepEqual(TABLE_SIZES, {
    atoms: 526,
    sup: 40,
    sub: 32,
    operators: 51,
    charOperators: 5,
    roots: 3,
    accents: 6,
  });
});

test('反向表：斜体 h 走 Letterlike 空洞回退 ℎ', () => {
  assert.deepEqual(ATOM_BY_CP.get(0x210e), {
    kind: 'letter',
    value: 'h',
    style: 'italic',
  });
});

test('反向表：ℑ/ℜ 归具名算子，不能当字形回退（04 §5.5）', () => {
  assert.equal(ATOM_BY_CP.has(0x2111), false);
  assert.equal(ATOM_BY_CP.has(0x211c), false);
  // 它们目前也没有对应命令，所以解码直接失败，而不是猜成 fraktur I/R。
  expectError(cp(0x2111), 'UNKNOWN_CODEPOINT', [0, 1]);
});

test('反向表：√ 同时属于运算符与根号两张表（同一语义，不冲突）', () => {
  assert.equal(ATOM_BY_CP.has(0x221a), false);
  assert.equal(decode(cp(0x221a, 0x1d465)).ok, true);
});

test('反向表：可达风格的自检抓住了“风格变体没有命令”的情况', () => {
  // 只收录 encode 真能产出的格：sansBold 希腊、boldScript 拉丁都不在表里。
  assert.equal(ATOM_BY_CP.has(0x1d756), false, 'sansBold 希腊不在可达集合');
  assert.equal(ATOM_BY_CP.has(0x1d4d0), false, 'boldScript 拉丁不在可达集合');
});

test('扫描：token 的 at 是码位下标，不是 UTF-16 下标', () => {
  const tokens = scan(cp(0x1d465, 0x1d466));
  const eof = tokens.find((token) => token.type === 'eof');
  assert.deepEqual(eof.at, [2, 2], '两个码位，UTF-16 长度是 4');
});

// ---------------------------------------------------------------------------
// 单节点解码：每类至少一条
// ---------------------------------------------------------------------------

test('num：ASCII 数字串', () => {
  expectAst([0x31, 0x32], [n('12')]);
});

test('sym：数学斜体字母', () => {
  expectAst([0x1d465], [s('x')]);
});

test('sym：希腊字母', () => {
  expectAst([0x1d6fc], [s('alpha')]);
});

test('sym：常数', () => {
  expectAst([0x221e], [s('infty')]);
  expectAst([0x2202], [s('partial')]);
  expectAst([0x22ef], [s('cdots')]);
});

test('binary：字符运算符', () => {
  expectAst([0x1d465, 0x2b, 0x31], [b('+', s('x'), n('1'))]);
  expectAst([0x1d465, 0x3d, 0x31], [b('=', s('x'), n('1'))]);
});

test('binary：命令运算符（别名输出短形式）', () => {
  const ast = decodeAst([0x1d44e, 0x2264, 0x1d44f]);
  assert.deepEqual(ast, [b('\\le', s('a'), s('b'))]);
  const result = decode(cp(0x1d44e, 0x2264, 0x1d44f));
  assert.equal(result.latex, 'a\\le b', '别名一律输出短形式 \\le');
});

test('binary：隐式乘 op:*', () => {
  expectAst([0x32, 0x1d465], [b('*', n('2'), s('x'))]);
});

test('unary：负号低于上标（C5）', () => {
  expectAst(
    [0x2212, 0x1d465, 0x00b2],
    [u('-', sc(s('x'), [n('2')], null))],
  );
});

test('unary：前缀命令 \\neg', () => {
  expectAst([0x00ac, 0x1d45d], [u('\\neg', s('p'))]);
});

test('group：圆括号', () => {
  expectAst(
    [...cps('('), 0x1d44e, 0x2b, 0x1d44f, 0x29],
    [g('(', ')', [b('+', s('a'), s('b'))])],
  );
});

test('group：方括号', () => {
  expectAst([0x5b, 0x1d465, 0x5d], [g('[', ']', [s('x')])]);
});

test('group：转义花括号（\\{…\\}）', () => {
  expectAst([0x7b, 0x1d465, 0x7d], [g('\\{', '\\}', [s('x')])]);
});

test('group：空分组', () => {
  expectAst(cps('()'), [g('(', ')', [])]);
  expectAst(cps('{}'), [g('\\{', '\\}', [])]);
});

test('script：上下标字符段', () => {
  expectAst(
    [0x1d465, 0x1d62, 0x00b2],
    [sc(s('x'), [n('2')], [s('i')])],
  );
});

test('script：C6 连续上标字符合并成一段', () => {
  expectAst(
    [0x1d465, 0x00b2, 0x00b3],
    [sc(s('x'), [n('23')], null)],
  );
});

test('script：结构回退 ^(…) 与嵌套', () => {
  const input = cps(cp(0x1d465) + '^(' + cp(0x1d466) + '^(' + cp(0x1d467) + '))');
  expectAst(
    input,
    [sc(s('x'), [sc(s('y'), [s('z')], null)], null)],
  );
});

test('frac：⁄ 左结合（C4 同层）', () => {
  expectAst([0x1d44e, 0x2044, 0x1d44f], [fr([s('a')], [s('b')])]);
  expectAst(
    [0x1d44e, 0x2044, 0x1d44f, 0x2044, 0x1d450],
    [fr([fr([s('a')], [s('b')])], [s('c')])],
  );
});

test('sqrt：平方根', () => {
  expectAst([0x221a, 0x1d465], [sq(null, [s('x')])]);
});

test('sqrt：∛ / ∜ 带根指数', () => {
  expectAst(
    [...cps('\u221b('), 0x1d465, 0x2b, 0x31, 0x29],
    [sq([n('3')], [b('+', s('x'), n('1'))])],
  );
  expectAst([0x221c, 0x1d465], [sq([n('4')], [s('x')])]);
});

test('sqrt：根指数换幂 x^(1/5) 还原成 sqrt（04 §6.3 / §10 R2）', () => {
  expectAst(
    cps(cp(0x1d465) + '^(1/5)'),
    [sq([n('5')], [s('x')])],
  );
  expectAst(
    cps(cp(0x1d465) + '^(1/10)'),
    [sq([n('10')], [s('x')])],
  );
});

test('nary：∑ 先吃上下限再取 body', () => {
  expectAst(
    [...cps('\u2211'), 0x1d62, 0x208c, 0x2081, 0x207f, 0x20, 0x1d456, 0x00b2],
    [na(
      'sum',
      [b('=', s('i'), n('1'))],
      [s('n')],
      [sc(s('i'), [n('2')], null)],
    )],
  );
});

test('nary：结构回退上下限', () => {
  const input = cps(cp(0x2211) + '_(' + cp(0x1d456) + ')^(' + cp(0x1d45b) + ') ' + cp(0x1d456));
  expectAst(
    input,
    [na('sum', [s('i')], [s('n')], [s('i')])],
  );
});

test('accent：组合符贴前一个 atom', () => {
  expectAst([0x1d465, 0x20d7], [ac('vec', s('x'))]);
  expectAst([0x1d465, 0x0302], [ac('hat', s('x'))]);
  expectAst([0x1d465, 0x0305], [ac('overline', s('x'))]);
});

test('accent：vector(…) 等函数回退', () => {
  expectAst(
    cps('vector(' + cp(0x1d434, 0x1d435) + ')'),
    [ac('vec', b('*', s('A'), s('B')))],
  );
  expectAst(
    cps('overline(' + cp(0x1d465, 0x1d466) + ')'),
    [ac('overline', b('*', s('x'), s('y')))],
  );
});

test('accent：NFC 不安全的单字符走函数回退，样式留在 base 上', () => {
  expectAst(cps('hat(a)'), [ac('hat', st('roman', [s('a')]))]);
});

test('style：粗体按“最大同一样式子式”收拢', () => {
  expectAst(
    [0x1d431, 0x2b, 0x1d432],
    [st('bold', [b('+', s('x'), s('y'))])],
  );
});

test('style：正体字母输出 \\mathrm', () => {
  expectAst(cps('d'), [st('roman', [s('d')])]);
  assert.equal(decode('d').latex, '\\mathrm{d}');
});

test('style：样式数字', () => {
  expectAst([0x1d7cf], [st('bold', [n('1')])]);
  expectAst([0x1d7d9], [st('doubleStruck', [n('1')])]);
});

test('style：默认斜体不写 \\mathit', () => {
  assert.equal(decode(cp(0x1d465)).latex, 'x');
});

test('func：ASCII 正体函数名 + 参数', () => {
  expectAst(cps('sin ' + cp(0x1d465)), [fn('sin', s('x'))]);
});

test('func：复合参数回读成 group 参数（新编码器统一 name + 空格 + arg）', () => {
  expectAst(
    cps('sin(2' + cp(0x1d465) + ')'),
    [fn('sin', g('(', ')', [b('*', n('2'), s('x'))]))],
  );
  expectAst(
    cps('sin (2' + cp(0x1d465) + ')'),
    [fn('sin', g('(', ')', [b('*', n('2'), s('x'))]))],
  );
});

test('func：group 参数', () => {
  expectAst(
    cps('sin (' + cp(0x1d465) + ')'),
    [fn('sin', g('(', ')', [s('x')]))],
  );
});

test('func：单个 atom 参数（含上下标）', () => {
  expectAst(cps('sin ' + cp(0x1d465, 0xb2)), [fn('sin', sc(s('x'), [n('2')], null))]);
});

test('func：以 ( 开头的原子参数（根指数换幂）归 func，不归外层上标', () => {
  const input = cps('tan (ln ' + cp(0x1d70b) + ')^(1/5)');
  expectAst(
    input,
    [fn('tan', sq([n('5')], [g('(', ')', [fn('ln', s('pi'))])]))],
  );
});

test('text：text(…) 命名语法', () => {
  expectAst(cps('text(if )'), [tx('if ')]);
  expectAst(cps('text()'), [tx('')]);
});

test('text：反转义 \\) → ) 与 \\\\ → \\', () => {
  expectAst(cps('text(a\\)b)'), [tx('a)b')]);
  expectAst(cps('text(a\\\\b)'), [tx('a\\b')]);
});

test('根指数换幂：bracket 分组不能被当成“最小括号”吞掉', () => {
  expectAst(
    [0x5b, 0x34, 0x35, 0x2212, 0x31, 0x36, 0x5d, 0x2044, 0x59],
    [fr([g('[', ']', [b('-', n('45'), n('16'))])], [st('roman', [s('Y')])])],
  );
});

// ---------------------------------------------------------------------------
// 错误：≥6 条
// ---------------------------------------------------------------------------

test('错误：未知码位（astral，at 用码位下标）', () => {
  expectError(cp(0x1d465, 0x1f600), 'UNKNOWN_CODEPOINT', [1, 2]);
});

test('错误：字母表外字符 π', () => {
  expectError('π', 'UNKNOWN_CODEPOINT', [0, 1]);
});

test('错误：NFC 失败不自动修复', () => {
  expectError('a\u0302', 'NORMALIZED_INPUT', [1, 2]);
});

test('错误：重复上标', () => {
  expectError(
    cp(0x1d465, 0x00b2) + '^(' + cp(0x1d467) + ')',
    'DUPLICATE_SCRIPT',
    [2, 3],
  );
});

test('错误：未闭合圆括号', () => {
  expectError('(' + cp(0x1d465), 'UNEXPECTED_TOKEN', [0, 1]);
});

test('空输入：空公式是合法输入，返回空 latex', () => {
  assert.deepEqual(decode(''), { ok: true, latex: '' });

  const onlySpace = decode(' \n\t');
  assert.deepEqual(onlySpace, { ok: true, latex: '' });

  assert.deepEqual(parse(''), []);
  const encoded = encode('');
  assert.equal(encoded.ok, true);
  assert.equal(encoded.unicode, '');
  assert.deepEqual(decode(encoded.unicode), { ok: true, latex: '' });
});

test('错误：结构回退缺右括号', () => {
  expectError(cp(0x1d465) + '^(', 'UNEXPECTED_TOKEN', [1, 2]);
});

test('错误：^ 后缺少结构回退', () => {
  expectError(cp(0x1d465) + '^', 'MISSING_ARGUMENT', [2, 2]);
});

test('错误：多余的右括号', () => {
  expectError(')', 'UNEXPECTED_TOKEN', [0, 1]);
});

test('错误：text(…) 未闭合', () => {
  expectError('text(a', 'UNEXPECTED_TOKEN', [4, 6]);
});

test('错误：text(…) 内非法转义', () => {
  expectError('text(a\\b)', 'UNEXPECTED_TOKEN', [6, 8]);
});

test('错误：字母表外的组合符', () => {
  expectError(cp(0x1d465, 0x0301), 'UNKNOWN_CODEPOINT', [1, 2]);
});

test('错误：根指数换幂之外的 /', () => {
  expectError('1/2', 'UNKNOWN_CODEPOINT', [1, 2]);
});

test('错误：非字符串输入', () => {
  expectError(123, 'UNEXPECTED_TOKEN', [0, 0]);
});

// ---------------------------------------------------------------------------
// 输出规范与 lossy 档
// ---------------------------------------------------------------------------

test('lossy 档的输出与 strict 同形，可解', () => {
  const encoded = encode('\\color{red}x', { profile: 'lossy' });
  assert.equal(encoded.ok, true);
  const result = decode(encoded.unicode);
  assert.equal(result.ok, true);
  assert.deepEqual(parse(result.latex), [s('x')]);
});

test('scan 的 token 流与解码结果对同一输入一致', () => {
  const input = cp(0x1d44e, 0x2044, 0x1d44f);
  const tokens = scan(input);
  assert.deepEqual(
    tokens.map((token) => token.type),
    ['sym', 'frac', 'sym', 'eof'],
  );
  assert.equal(decode(input).latex, '\\frac{a}{b}');
});

test('toLatex：显式 group 输出可见定界符，补的分组用透明花括号', () => {
  assert.equal(toLatex(g('(', ')', [s('x')])), '(x)');
  assert.equal(
    toLatex(b('*', b('\\cdot', s('a'), s('b')), s('c'))),
    '{a\\cdot b}c',
  );
});
