// M2 编码器验收测试。
// 运行：NODE_OPTIONS=--test-isolation=none node --test
//
// 期望值一律用码位数组，不用字符串快照：数学字母与组合符在编辑器里容易被
// 隐藏字符或 NFC 改坏，而码位数组是唯一的。

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  ALLOWED_CODEPOINTS,
  alphabetViolation,
  checkAlphabet,
  encode,
} from '../src/core/encode.js';
import { OPERATORS, charOf } from '../src/core/tables/operators.js';

const cps = (text) => Array.from(text, (ch) => ch.codePointAt(0));

// 常用码位，避免每个 fixture 都写 0x1D4xx。
const A = 0x1d434;
const B = 0x1d435;
const a = 0x1d44e;
const b = 0x1d44f;
const c = 0x1d450;
const i = 0x1d456;
const j = 0x1d457;
const x = 0x1d465;
const y = 0x1d466;
const z = 0x1d467;

const FORBIDDEN = [0x2126, 0x212a, 0x212b];

function encodeOk(source, options) {
  const result = encode(source, options);
  assert.equal(result.ok, true, `${JSON.stringify(source)} 应成功：${JSON.stringify(result)}`);
  return result;
}

function expectUnicode(source, expected, options) {
  const result = encodeOk(source, options);
  assert.deepEqual(cps(result.unicode), expected, `${JSON.stringify(source)} 的输出码位不符`);
  return result;
}

function assertAlphabetOk(unicode) {
  assert.equal(checkAlphabet(unicode), true, `输出未通过 checkAlphabet：${unicode}`);
  for (const cp of cps(unicode)) {
    assert.ok(ALLOWED_CODEPOINTS.has(cp), `U+${cp.toString(16).toUpperCase()} 不在允许集合`);
    assert.ok(!FORBIDDEN.includes(cp), `输出含禁用码位 U+${cp.toString(16).toUpperCase()}`);
  }
}

// ---------------------------------------------------------------------------
// 节点分派：每个节点至少一条 fixture
// ---------------------------------------------------------------------------

test('num：数字串原样输出 ASCII', () => {
  expectUnicode('12', [0x31, 0x32]);
});

test('sym：默认样式是数学斜体', () => {
  expectUnicode('x', [x]);
});

test('sym：希腊字母查 GREEK_STYLES.italic', () => {
  expectUnicode('\\alpha', [0x1d6fc]);
});

test('sym：常数查 operators 映射', () => {
  expectUnicode('\\infty', [0x221e]);
  expectUnicode('\\partial', [0x2202]);
  expectUnicode('\\cdots', [0x22ef]);
});

test('binary：关系符输出 ASCII =', () => {
  expectUnicode('x=1', [x, 0x3d, 0x31]);
});

test('binary：命令运算符查 operators.js', () => {
  expectUnicode('a\\times b', [a, 0x00d7, b]);
  expectUnicode('a\\le b', [a, 0x2264, b]);
});

test('binary：隐式乘输出并置，无分隔符', () => {
  expectUnicode('2x', [0x32, x]);
});

test('binary：显式 \\cdot 输出中点', () => {
  expectUnicode('2\\cdot x', [0x32, 0x00b7, x]);
});

test('unary：负号输出 U+2212，且低于上标', () => {
  expectUnicode('-x^2', [0x2212, x, 0x00b2]);
});

test('group：圆括号 / 方括号 / 转义花括号', () => {
  expectUnicode('(a+b)', [0x28, a, 0x2b, b, 0x29]);
  expectUnicode('[x]', [0x5b, x, 0x5d]);
  expectUnicode('\\{a\\}', [0x7b, a, 0x7d]);
});

test('script：上下标固定先 sub 后 sup', () => {
  const expected = [x, 0x1d62, 0x00b2]; // 𝑥 ᵢ ²
  expectUnicode('x_i^2', expected);
  expectUnicode('x^2_i', expected);
});

test('script：可映射的数字序列合并成上标字符', () => {
  expectUnicode('x^{23}', [x, 0x00b2, 0x00b3]);
});

test('script：可映射的下标表达式逐字符映射', () => {
  expectUnicode('x_{i=1}', [x, 0x1d62, 0x208c, 0x2081]);
});

test('script：嵌套上标走结构回退（04 §15.3 的固定形式）', () => {
  expectUnicode('x^{y^{z}}', [
    x,
    0x5e,
    0x28,
    0x1d466,
    0x5e,
    0x28,
    0x1d467,
    0x29,
    0x29,
  ]);
});

test('script：上标的底数是 script 时加括号，避免 C6 的连续上标合并', () => {
  expectUnicode('{x^2}^3', [0x28, x, 0x00b2, 0x29, 0x00b3]);
});

test('frac：a⁄b，U+2044 FRACTION SLASH', () => {
  expectUnicode('\\frac{a}{b}', [a, 0x2044, b]);
});

test('sqrt：平方根与三次根', () => {
  expectUnicode('\\sqrt{x}', [0x221a, x]);
  expectUnicode('\\sqrt[3]{x+1}', [0x221b, 0x28, x, 0x2b, 0x31, 0x29]);
  expectUnicode('\\sqrt[4]{x}', [0x221c, x]);
});

test('sqrt：index 2/3/4 用字符，其余换幂，1 退化为原式', () => {
  expectUnicode('\\sqrt[5]{x}', [x, 0x5e, 0x28, 0x31, 0x2f, 0x35, 0x29]);
  expectUnicode('\\sqrt[1]{x}', [x]);
});

test('nary：∑ + 下标 + 上标 + 固定一个空格 + 主体', () => {
  expectUnicode('\\sum_{i=1}^{n} i^2', [
    0x2211,
    0x1d62,
    0x208c,
    0x2081,
    0x207f,
    0x20,
    i,
    0x00b2,
  ]);
});

test('accent：单字符且 NFC 安全 → 基字符 + 组合符', () => {
  expectUnicode('\\vec{x}', [x, 0x20d7]);
  expectUnicode('\\hat{x}', [x, 0x0302]);
});

test('accent：多字符 → vector(…) 函数回退', () => {
  expectUnicode('\\vec{AB}', cps('vector(𝐴𝐵)'));
});

test('accent：NFC 不安全 → 函数回退', () => {
  expectUnicode('\\hat{\\mathrm{a}}', cps('hat(a)'));
});

test('accent：多字符 overline 回退', () => {
  expectUnicode('\\overline{xy}', cps('overline(𝑥𝑦)'));
});

test('style：bold 入栈后字母走粗体，运算符不变', () => {
  expectUnicode('\\mathbf{x+y}', [0x1d431, 0x2b, 0x1d432]);
});

test('style：roman 输出 ASCII 正体', () => {
  expectUnicode('\\mathrm{d}', [0x64]);
});

test('style：doubleStruck 走空心体与 Letterlike 回退', () => {
  expectUnicode('\\mathbb{R}', [0x211d]);
});

test('style：斜体 h 走空洞回退 ℎ', () => {
  expectUnicode('\\mathit{h}', [0x210e]);
});

test('style：等宽体', () => {
  expectUnicode('\\mathtt{A}', [0x1d670]);
});

test('style：boldItalic（\\boldsymbol）已预留映射', () => {
  expectUnicode('\\boldsymbol{x}', [0x1d499]);
  expectUnicode('\\boldsymbol{\\alpha}', [0x1d736]);
  // 数字没有 boldItalic 表，按 no-op 处理。
  expectUnicode('\\boldsymbol{1}', [0x31]);
});

test('style：数字样式仅在存在时生效', () => {
  expectUnicode('\\mathbf{12}', [0x1d7cf, 0x1d7d0]);
  expectUnicode('\\mathrm{12}', [0x31, 0x32]);
  expectUnicode('12', [0x31, 0x32]);
});

test('func：ASCII 正体函数名 + 空格 + 参数', () => {
  expectUnicode('\\sin x', [0x73, 0x69, 0x6e, 0x20, x]);
});

test('func：空格固定，复合参数加括号，单原子不加', () => {
  expectUnicode('\\sin{2x}', [0x73, 0x69, 0x6e, 0x20, 0x28, 0x32, x, 0x29]);
  expectUnicode('\\sin(2x)', [0x73, 0x69, 0x6e, 0x20, 0x28, 0x32, x, 0x29]);
  expectUnicode('\\sin{x^2}', [0x73, 0x69, 0x6e, 0x20, x, 0x00b2]);
  expectUnicode('\\sin{\\sqrt{x}}', [0x73, 0x69, 0x6e, 0x20, 0x221a, x]);
  expectUnicode('\\sin{\\sin x}', [
    0x73, 0x69, 0x6e, 0x20, 0x28, 0x73, 0x69, 0x6e, 0x20, x, 0x29,
  ]);
  assert.equal(encode('\\sin{2x}').unicode, encode('\\sin(2x)').unicode);
});

test('func：保留字前的非 BMP 字符不会打乱屏蔽索引（P0 回归）', () => {
  expectUnicode('x+\\sin{y}', [x, 0x2b, 0x73, 0x69, 0x6e, 0x20, y]);
  expectUnicode('2\\sin{y}', [0x32, 0x73, 0x69, 0x6e, 0x20, y]);
  expectUnicode('a\\sin{x}', [a, 0x73, 0x69, 0x6e, 0x20, x]);
  expectUnicode('\\alpha\\sin{x}', [0x1d6fc, 0x73, 0x69, 0x6e, 0x20, x]);
});

test('func：函数上标 —— name + 上下标 + 一个空格 + 参数', () => {
  // sin² 𝑥
  expectUnicode('\\sin^2 x', [0x73, 0x69, 0x6e, 0x00b2, 0x20, x]);
  // sin₂ 𝑥
  expectUnicode('\\sin_2 x', [0x73, 0x69, 0x6e, 0x2082, 0x20, x]);
  // sin⁻¹ 𝑥
  expectUnicode('\\sin^{-1} x', [0x73, 0x69, 0x6e, 0x207b, 0x00b9, 0x20, x]);
  // 先 sub 后 sup：sin₂³ 𝑥
  expectUnicode('\\sin_2^3 x', [0x73, 0x69, 0x6e, 0x2082, 0x00b3, 0x20, x]);
});

test('func：\\sin{x}^2 仍是 group 底数，不并入函数上标', () => {
  expectUnicode('\\sin{x}^2', [0x28, 0x73, 0x69, 0x6e, 0x20, x, 0x29, 0x00b2]);
});

test('num：相邻数字原子返回 NOT_ENCODABLE', () => {
  for (const source of ['89 80', '2 3x', 'x 2 3', '\\sin 2 3']) {
    const result = encode(source);
    assert.equal(result.ok, false, source);
    assert.equal(result.error, 'NOT_ENCODABLE', source);
    assert.match(result.message, /相邻数字/);
  }
});

test('text：text(…) 命名语法，内容按 \\ 与 ) 转义', () => {
  expectUnicode('\\text{if }', cps('text(if )'));
  expectUnicode('\\text{}', cps('text()'));
  expectUnicode('\\text{a)}', cps('text(a\\))'));
  expectUnicode('\\text{a\\b}', cps('text(a\\\\b)'));
});

test('nary：复合主体加括号，单原子不加', () => {
  expectUnicode('\\sum {i+j}', [0x2211, 0x20, 0x28, i, 0x2b, j, 0x29]);
  expectUnicode('\\sum i^2', [0x2211, 0x20, i, 0x00b2]);
});

// ---------------------------------------------------------------------------
// 括号规则：至少 6 条（分式嵌套、根式、负号、右边乘方等）
// ---------------------------------------------------------------------------

test('括号规则：分式的并置分子 / 分母都加括号', () => {
  expectUnicode('\\frac{ab}{cd}', [0x28, a, b, 0x29, 0x2044, 0x28, c, 0x1d451, 0x29]);
});

test('括号规则：分式的加减分子加括号', () => {
  expectUnicode('\\frac{a+b}{c}', [0x28, a, 0x2b, b, 0x29, 0x2044, c]);
});

test('括号规则：根式参数非原子加括号', () => {
  expectUnicode('\\sqrt{x^2}', [0x221a, 0x28, x, 0x00b2, 0x29]);
});

test('括号规则：根式被上标时括起来', () => {
  expectUnicode('\\sqrt{x}^2', [0x28, 0x221a, x, 0x29, 0x00b2]);
});

test('括号规则：负号低于上标，不加括号', () => {
  expectUnicode('-x^2', [0x2212, x, 0x00b2]);
});

test('括号规则：显式分组保留括号', () => {
  expectUnicode('(-x)^2', [0x28, 0x2212, x, 0x29, 0x00b2]);
});

test('括号规则：分母里的分式需要括号，分子里的左结合分式不需要', () => {
  expectUnicode('\\frac{a}{\\frac{b}{c}}', [a, 0x2044, 0x28, b, 0x2044, c, 0x29]);
  expectUnicode('\\frac{\\frac{a}{b}}{c}', [a, 0x2044, b, 0x2044, c]);
});

test('括号规则：同优先级的右操作数加括号', () => {
  expectUnicode('a\\cdot\\frac{b}{c}', [a, 0x00b7, 0x28, b, 0x2044, c, 0x29]);
});

// ---------------------------------------------------------------------------
// 三档行为与错误
// ---------------------------------------------------------------------------

test('strict：默认档成功，exact true，warnings 为空数组', () => {
  const result = expectUnicode('\\frac{a}{b}', [a, 0x2044, b]);
  assert.equal(result.exact, true);
  assert.deepEqual(result.warnings, []);
});

test('lossy：丢弃颜色并逐条 warning', () => {
  const result = expectUnicode('\\color{red}x', [x], { profile: 'lossy' });
  assert.equal(result.exact, false);
  assert.equal(result.warnings.length, 1);
  const warning = result.warnings[0];
  assert.equal(warning.kind, 'DROPPED');
  assert.match(warning.what, /red/);
  assert.deepEqual(warning.at, [0, 11]);
  assert.ok(warning.message.length > 0);
});

test('lossy：没有损失时仍然 exact true', () => {
  const result = expectUnicode('x', [x], { profile: 'lossy' });
  assert.equal(result.exact, true);
  assert.deepEqual(result.warnings, []);
});

test('strict：宽松层命令硬失败', () => {
  const result = encode('\\color{red}x');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'UNSUPPORTED_COMMAND');
  assert.deepEqual(result.at, [0, 6]);
  assert.ok(result.message.length > 0);
});

test('lossy：\\text 内的字面量不被剥离', () => {
  const result = expectUnicode('\\text{\\color{red}}', cps('text(\\\\color{red})'), {
    profile: 'lossy',
  });
  assert.equal(result.exact, true);
});

test('lossy：嵌套在分式里的宽松命令也能剥离', () => {
  const result = expectUnicode('\\frac{\\color{red}a}{b}', [a, 0x2044, b], {
    profile: 'lossy',
  });
  assert.equal(result.exact, false);
  assert.equal(result.warnings.length, 1);
  assert.deepEqual(result.warnings[0].at, [6, 17]);
});

test('lossy：剥离后的 parse 错误位置映射回原串', () => {
  const source = '\\color{red}\\frac{a}b';
  const result = encode(source, { profile: 'lossy' });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'MISSING_ARGUMENT');
  assert.deepEqual(result.at, [19, 20]);
});

function assertFailure(result, error) {
  assert.equal(result.ok, false);
  assert.equal(result.error, error);
  assert.equal(result.at, null);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
}

test('visual：M4 起走 visual 档案，不再返回 NOT_IMPLEMENTED', () => {
  const result = encode('x', { profile: 'visual' });
  assert.equal(result.ok, true);
  assert.notEqual(result.error, 'NOT_IMPLEMENTED');
  assert.equal(result.unicode, '𝑥');

  const stacked = encode('\\frac{a}{b}', {
    profile: 'visual',
    stacking: true,
  });
  assert.equal(stacked.ok, true);
  assert.ok(stacked.unicode.includes('\n'));
});

test('options：非 visual 档传 stacking → INVALID_OPTION', () => {
  assertFailure(encode('x', { profile: 'lossy', stacking: false }), 'INVALID_OPTION');
  assertFailure(encode('x', { profile: 'visualish' }), 'INVALID_OPTION');
});

test('parse 的 ParseError 被捕获成 { ok:false }，不穿透', () => {
  const result = encode('\\foo x');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'UNSUPPORTED_COMMAND');
  assert.deepEqual(result.at, [0, 4]);

  const nonAscii = encode('x+π');
  assert.equal(nonAscii.ok, false);
  assert.equal(nonAscii.error, 'NON_ASCII');
  assert.deepEqual(nonAscii.at, [2, 3]);
});

test('STYLE_UNAVAILABLE：样式对目标字符无码位', () => {
  for (const source of ['\\mathbb{\\pi}', '\\mathfrak{I}', '\\mathfrak{R}', '\\mathrm{\\alpha}']) {
    const result = encode(source);
    assert.equal(result.ok, false, source);
    assert.equal(result.error, 'STYLE_UNAVAILABLE', source);
    assert.equal(result.at.length, 2);
    assert.ok(result.message.length > 0);
  }
});

test('AMBIGUOUS：\\mathrm{sin} 与函数保留字同形', () => {
  const result = encode('\\mathrm{sin}');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'AMBIGUOUS');
  assert.ok(result.message.length > 0);
});

test('text 里的保留字不会被误判为 AMBIGUOUS', () => {
  const result = encode('\\text{sin}');
  assert.equal(result.ok, true);
  assert.deepEqual(cps(result.unicode), cps('text(sin)'));
});

// ---------------------------------------------------------------------------
// 输出字母表全扫
// ---------------------------------------------------------------------------

const FIXTURE_SOURCES = [
  '12',
  'x',
  '\\alpha',
  '\\infty',
  'x=1',
  'a\\times b',
  'a\\le b',
  '2x',
  '2\\cdot x',
  '-x^2',
  '(a+b)',
  '[x]',
  '\\{a\\}',
  'x_i^2',
  '{x^2}^3',
  'x^{23}',
  'x_{i=1}',
  'x^{y^{z}}',
  '\\frac{a}{b}',
  '\\frac{ab}{cd}',
  '\\frac{a}{\\frac{b}{c}}',
  '\\sqrt{x}',
  '\\sqrt{x^2}',
  '\\sqrt{x}^2',
  '\\sqrt[3]{x+1}',
  '\\sqrt[5]{x}',
  '\\sum_{i=1}^{n} i^2',
  '\\vec{x}',
  '\\vec{AB}',
  '\\hat{\\mathrm{a}}',
  '\\overline{xy}',
  '\\mathbf{x+y}',
  '\\boldsymbol{x}',
  '\\boldsymbol{\\alpha}',
  '\\mathrm{d}',
  '\\mathbb{R}',
  '\\mathit{h}',
  '\\mathtt{A}',
  '\\mathbf{12}',
  '\\sin x',
  '\\sin{2x}',
  '\\sin^2 x',
  '\\sin_2 x',
  '\\sin^{-1} x',
  '\\sin_2^3 x',
  '\\sin{x}^2',
  'x+\\sin{y}',
  '2\\sin{y}',
  'a\\sin{x}',
  '\\alpha\\sin{x}',
  '\\text{if }',
  '\\text{}',
  '\\text{a)}',
  '\\sum {i+j}',
  '\\sum i^2',
];

test('输出字母表：所有 fixture 都通过 checkAlphabet', () => {
  for (const source of FIXTURE_SOURCES) {
    const result = encodeOk(source);
    assertAlphabetOk(result.unicode);
  }
});

test('输出字母表：8 种可达样式与希腊粗体/斜体全部通过', () => {
  const sources = [
    '\\mathbf{A}',
    '\\mathit{A}',
    '\\mathrm{A}',
    '\\mathcal{A}',
    '\\mathbb{A}',
    '\\mathfrak{A}',
    '\\mathsf{A}',
    '\\mathtt{A}',
    '\\mathbf{\\alpha}',
    '\\mathit{\\alpha}',
  ];
  for (const source of sources) {
    const result = encodeOk(source);
    assertAlphabetOk(result.unicode);
  }
});

test('checkAlphabet：拒绝禁用码位、字母表外码位与 NFC 不稳定串', () => {
  for (const cp of [0x2126, 0x212a, 0x212b, 0x03a9, 0x2329]) {
    assert.equal(checkAlphabet(String.fromCodePoint(cp)), false, `U+${cp.toString(16)} 应被拒绝`);
  }
  // a + U+0302 会被 NFC 合成 â，因此整串不是 NFC 稳定。
  assert.equal(checkAlphabet('a\u0302'), false);
  assert.equal(checkAlphabet('𝑥⃗'), true);

  const violation = alphabetViolation('Ω');
  assert.equal(violation.error, 'AMBIGUOUS');
  assert.equal(violation.codepoint, 0x03a9);
  assert.equal(alphabetViolation('𝑥'), null);
});

// ---------------------------------------------------------------------------
// operators.js 生成物
// ---------------------------------------------------------------------------

test('operators.js：生成物头、charOf 与码位约束', () => {
  const source = readFileSync(new URL('../src/core/tables/operators.js', import.meta.url), 'utf8');
  assert.ok(source.startsWith('// 由 tools/build-tables.mjs 生成，不要手改。'));

  assert.equal(charOf('\\sum'), '∑');
  assert.equal(charOf('\\frac'), '⁄');
  assert.equal(charOf('\\sqrt'), '√');
  assert.equal(charOf('\\nope'), null);

  for (const [op, cp] of Object.entries(OPERATORS)) {
    assert.match(op, /^\\[A-Za-z]+$/);
    assert.ok(Number.isInteger(cp));
    const ch = String.fromCodePoint(cp);
    assert.equal([...ch].length, 1, `${op} 不是单字符`);
    assert.equal(ch.normalize('NFC'), ch, `${op} 不是 NFC 稳定字符`);
    assert.ok(!FORBIDDEN.includes(cp), `${op} 使用了禁用码位`);
  }
});

// ---------------------------------------------------------------------------
// 幂等（E4 预备）
// ---------------------------------------------------------------------------

test('连续 encode 两次结果相同', () => {
  for (const source of FIXTURE_SOURCES) {
    const first = encode(source);
    const second = encode(source);
    assert.deepEqual(second, first, source);
  }

  const lossy = '\\color{red}x';
  const first = encode(lossy, { profile: 'lossy' });
  const second = encode(lossy, { profile: 'lossy' });
  assert.deepEqual(second, first);
});
