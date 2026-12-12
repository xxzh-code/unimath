import test from 'node:test';
import assert from 'node:assert/strict';

import { parse } from '../src/core/parse.js';
import { ParseError } from '../src/core/errors.js';

// ---------------------------------------------------------------------------
// 期望值构造器：只用普通对象，避免测试与 ast.js 的构造函数一起写错。
// 断言用 deepEqual（node:assert/strict 下即 deepStrictEqual），不是字符串快照。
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

const fixture = (name, source, expected) => {
  test(name, () => {
    assert.deepEqual(parse(source), expected);
  });
};

const expectError = (source, code, at) => {
  assert.throws(
    () => parse(source),
    (error) => {
      assert.ok(error instanceof ParseError, '应抛出 ParseError');
      assert.equal(error.code, code);
      assert.deepEqual(error.at, at);
      assert.equal(typeof error.message, 'string');
      assert.ok(error.message.length > 0, 'message 不能为空');
      assert.deepEqual(error.toJSON(), {
        code,
        at,
        message: error.message,
      });
      return true;
    },
    `${source} 应抛出 ${code}`,
  );
};

// ---------------------------------------------------------------------------
// 正常 fixture：数字、变量、希腊、关系、四则、上下标、分式、根式、
// 求和、重音、函数、样式、括号、文本。
// ---------------------------------------------------------------------------

fixture('数字串', '12', [n('12')]);

fixture('单字母变量', 'x', [s('x')]);

fixture('并置是隐式乘 op:*', '2x', [b('*', n('2'), s('x'))]);

fixture('希腊字母', '\\alpha', [s('alpha')]);

fixture('希腊字母并置', '\\alpha\\beta', [
  b('*', s('alpha'), s('beta')),
]);

fixture('关系符', 'x=1', [b('=', s('x'), n('1'))]);

fixture('关系命令', 'a\\le b', [b('\\le', s('a'), s('b'))]);

// R1 别名归一：别名必须与规范短形式产出完全相同的 AST（op 用规范名）。
const aliasPairs = [
  ['leq', 'le'],
  ['geq', 'ge'],
  ['neq', 'ne'],
  ['rightarrow', 'to'],
  ['Rightarrow', 'implies'],
  ['Leftrightarrow', 'iff'],
];

for (const [alias, canonical] of aliasPairs) {
  test(`别名 \\${alias} 与 \\${canonical} 的 AST 深度相等`, () => {
    assert.deepEqual(
      parse(`a \\${alias} b`),
      parse(`a \\${canonical} b`),
    );
  });
}

fixture('加减左结合', 'a+b-c', [
  b('-', b('+', s('a'), s('b')), s('c')),
]);

fixture('乘除优先于加减', 'a+b\\times c', [
  b('+', s('a'), b('\\times', s('b'), s('c'))),
]);

fixture('显式 cdot 与隐式乘分开', '2\\cdot x', [
  b('\\cdot', n('2'), s('x')),
]);

test('隐式乘与显式 cdot 的 AST 不同', () => {
  assert.notDeepEqual(parse('2x'), parse('2\\cdot x'));
});

fixture('一元负号低于上标', '-x^2', [
  u('-', sc(s('x'), [n('2')], null)),
]);

fixture('上标后下标', 'x^2_i', [
  sc(s('x'), [n('2')], [s('i')]),
]);

fixture('下标后上标', 'x_i^2', [
  sc(s('x'), [n('2')], [s('i')]),
]);

fixture('上下标花括号内是并置', 'x^{2y}', [
  sc(s('x'), [b('*', n('2'), s('y'))], null),
]);

fixture('分式', '\\frac{a+b}{c}', [
  fr([b('+', s('a'), s('b'))], [s('c')]),
]);

fixture('平方根', '\\sqrt{x^2}', [
  sq(null, [sc(s('x'), [n('2')], null)]),
]);

fixture('根指数', '\\sqrt[3]{x+1}', [
  sq([n('3')], [b('+', s('x'), n('1'))]),
]);

fixture('单 atom 的平方根', '\\sqrt x', [sq(null, [s('x')])]);

fixture('求和（上下限与主体）', '\\sum_{i=1}^{n} i^2', [
  na(
    'sum',
    [b('=', s('i'), n('1'))],
    [s('n')],
    [sc(s('i'), [n('2')], null)],
  ),
]);

fixture('连乘', '\\prod_{k=1}^n k', [
  na('prod', [b('=', s('k'), n('1'))], [s('n')], [s('k')]),
]);

fixture('积分', '\\int_0^1 x', [
  na('int', [n('0')], [n('1')], [s('x')]),
]);

fixture('大运算符主体只吃下一个 atom，多项需花括号', '\\sum 2i', [
  b('*', na('sum', null, null, [n('2')]), s('i')),
]);

fixture('重音：花括号内并置合成单节点 base', '\\vec{AB}', [
  ac('vec', b('*', s('A'), s('B'))),
]);

fixture('重音后再上标', '\\hat{x}^2', [
  sc(ac('hat', s('x')), [n('2')], null),
]);

fixture('上划线重音', '\\overline{xy}', [
  ac('overline', b('*', s('x'), s('y'))),
]);

fixture('函数参数是下一个 atom', '\\sin 2x', [
  b('*', fn('sin', n('2')), s('x')),
]);

fixture('函数花括号参数', '\\sin{2x}', [
  fn('sin', b('*', n('2'), s('x'))),
]);

fixture('函数参数可带上下标', '\\sin x^2', [
  fn('sin', sc(s('x'), [n('2')], null)),
]);

// §6.4「函数上标」：^ / _ 紧贴函数名时落在函数名上，参数仍是一个 atom。
fixture('函数上标落在函数名上', '\\sin^2 x', [
  sc(fn('sin', s('x')), [n('2')], null),
]);

fixture('函数下标落在函数名上', '\\sin_2 x', [
  sc(fn('sin', s('x')), null, [n('2')]),
]);

fixture('函数上标可取负指数', '\\sin^{-1} x', [
  sc(fn('sin', s('x')), [u('-', n('1'))], null),
]);

test('\\sin^2{x} 与 \\sin^2 x 同形，\\sin{x}^2 仍是 group 底数', () => {
  assert.deepEqual(parse('\\sin^2{x}'), parse('\\sin^2 x'));
  assert.deepEqual(parse('\\sin{x}^2'), [
    sc(g('(', ')', [fn('sin', s('x'))]), [n('2')], null),
  ]);
  assert.notDeepEqual(parse('\\sin^2{x}'), parse('\\sin{x}^2'));
});

fixture('样式命令', '\\mathbf{x+y}', [
  st('bold', [b('+', s('x'), s('y'))]),
]);

fixture('样式命令接单 atom', '\\mathrm x', [st('roman', [s('x')])]);

fixture('双线体样式', '\\mathbb{R}', [st('doubleStruck', [s('R')])]);

fixture('粗斜体样式', '\\boldsymbol{x}', [st('boldItalic', [s('x')])]);

fixture('粗斜体样式可包希腊字母', '\\boldsymbol{\\alpha}', [
  st('boldItalic', [s('alpha')]),
]);

fixture('圆括号分组', '(a+b)', [
  g('(', ')', [b('+', s('a'), s('b'))]),
]);

fixture('方括号分组', '[x]', [g('[', ']', [s('x')])]);

fixture('转义花括号分组', '\\{a\\}', [
  g('\\{', '\\}', [s('a')]),
]);

fixture('文本保留尾部空格', '\\text{if }', [tx('if ')]);

fixture('文本内嵌花括号', '\\text{a{b}c}', [tx('a{b}c')]);

fixture('空文本', '\\text{}', [tx('')]);

fixture('常数', '\\infty', [s('infty')]);

fixture('逻辑否定是前缀一元', '\\neg p', [u('\\neg', s('p'))]);

fixture('逻辑否定可嵌套', '\\neg\\neg p', [
  u('\\neg', u('\\neg', s('p'))),
]);

fixture('全称量词是前缀一元', '\\forall x', [
  u('\\forall', s('x')),
]);

fixture('存在量词接花括号 atom', '\\exists{y}', [
  u('\\exists', s('y')),
]);

fixture('集合运算优先级：cap 高于 cup', 'A\\cup B\\cap C', [
  b('\\cup', s('A'), b('\\cap', s('B'), s('C'))),
]);

fixture('正负号命令', 'a\\pm b', [
  b('\\pm', s('a'), s('b')),
]);

fixture('除法命令', 'a\\div b', [
  b('\\div', s('a'), s('b')),
]);

fixture('上标里再放分式', 'x^{\\frac{1}{2}}', [
  sc(s('x'), [fr([n('1')], [n('2')])], null),
]);

fixture('空输入', '', []);

fixture('空花括号不产生节点', '{}', []);

// ---------------------------------------------------------------------------
// 错误 fixture：契约要求的 5 条 + M1 的额外边界。
// ---------------------------------------------------------------------------

test('错误：未知命令，位置是命令 token', () => {
  expectError('\\foo x', 'UNSUPPORTED_COMMAND', [0, 4]);
});

test('错误：非 ASCII，位置是第一个越界字符', () => {
  expectError('x+π', 'NON_ASCII', [2, 3]);
});

test('错误：\\frac 缺参数', () => {
  expectError('\\frac{a}b', 'MISSING_ARGUMENT', [8, 9]);
});

test('错误：重复上标', () => {
  expectError('x^2^3', 'DUPLICATE_SCRIPT', [3, 4]);
});

test('错误：未闭合圆括号', () => {
  expectError('(a', 'UNEXPECTED_TOKEN', [0, 1]);
});

test('错误：重复下标', () => {
  expectError('x_1_2', 'DUPLICATE_SCRIPT', [3, 4]);
});

test('错误：函数上标后没有参数', () => {
  expectError('\\sin^2', 'MISSING_ARGUMENT', [6, 6]);
});

test('错误：括号不匹配，位置在错误的闭括号', () => {
  expectError('(a]', 'UNEXPECTED_TOKEN', [2, 3]);
});

test('错误：\\sqrt 缺参数', () => {
  expectError('\\sqrt', 'MISSING_ARGUMENT', [5, 5]);
});

test('错误：\\sum 缺主体', () => {
  expectError('\\sum', 'MISSING_ARGUMENT', [4, 4]);
});

test('错误：未闭合 \\text', () => {
  expectError('\\text{a', 'UNEXPECTED_TOKEN', [5, 6]);
});

test('错误：M1 不实现 matrix，按未知命令处理', () => {
  expectError('\\begin{matrix}', 'UNSUPPORTED_COMMAND', [0, 6]);
});

test('错误：M1 不实现 overbrace，按未知命令处理', () => {
  expectError('\\overbrace{a}', 'UNSUPPORTED_COMMAND', [0, 10]);
});

test('错误：嵌套过深触发 DEPTH_LIMIT', () => {
  const source = '('.repeat(500) + 'x' + ')'.repeat(500);
  assert.throws(
    () => parse(source),
    (error) => {
      assert.ok(error instanceof ParseError);
      assert.equal(error.code, 'DEPTH_LIMIT');
      assert.equal(error.at.length, 2);
      assert.ok(error.message.length > 0);
      return true;
    },
  );
});
