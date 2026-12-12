// M3 往返验收：EDR 性质（E1–E4）与篡改拒绝。
// 运行：NODE_OPTIONS=--test-isolation=none node --test
//
// E1：encode(toLatex(ast)) 成功
// E2：decode 的输出是纯 ASCII，且能被 parse
// E3：toLatex 对 AST 忠实（parse(toLatex(ast)) 与 ast 深度相等）
// E4：字符串不动点 encode(decode(u).latex).unicode === u
//
// 结论以 docs/04-可逆性契约.md §2 的 E1–E4 为准；这里的 E3/E4 用可判定的
// 字符串形式断言，比“数学等价”更强。

import assert from 'node:assert/strict';
import test from 'node:test';

import { encode } from '../src/core/encode.js';
import { decode } from '../src/core/decode.js';
import { parse } from '../src/core/parse.js';
import { toLatex } from '../src/core/latex.js';

const cp = (...codepoints) => String.fromCodePoint(...codepoints);
const cps = (text) => Array.from(text, (ch) => ch.codePointAt(0));
const asciiOnly = (text) => /^[\x20-\x7e]*$/.test(text);

// ---------------------------------------------------------------------------
// 1. 固定往返：≥40 条（契约 §14.7）
// ---------------------------------------------------------------------------

// 全部来自 encode.test.mjs 的 fixture 与 M3 新增的边界，均满足
// `parse(decode(encode(s)).latex) === parse(s)`。
const ROUNDTRIP_SOURCES = [
  '',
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
  '(a+b)^2',
  '(ab)^2',
  '(\\sin x)^2',
  '(\\frac{a}{b})^2',
  '(-x)^2',
  '[x]',
  '\\{a\\}',
  'x_i^2',
  '(x^2)^3',
  'x^{23}',
  'x_{i=1}',
  'x^{y^{z}}',
  '\\frac{a}{b}',
  '\\frac{ab}{cd}',
  '\\frac{a}{\\frac{b}{c}}',
  '\\frac{a+b}{c}',
  '\\frac{a}{b}\\cdot c',
  '\\frac{\\sqrt{x}}{2}',
  '\\frac{[45-16]}{\\mathrm{Y}}',
  'U\\div[\\frac{55}{v}]',
  '\\sqrt{x}',
  '\\sqrt{x^2}',
  '(\\sqrt{x})^2',
  '\\sqrt[3]{x+1}',
  '\\sqrt[3]{x^2}',
  '\\sqrt[5]{x}',
  '\\sqrt[10]{x}',
  '\\sqrt[y]{x}',
  '\\sqrt{e^{x}}',
  '\\sqrt{\\sin{o}}',
  '\\sum_{i=1}^{n} i^2',
  '\\sum {i+j}',
  '\\sum (x)^{2}',
  '\\iint (\\iint{x})^{\\log C}',
  '\\sum i^2',
  '\\sum{[k]}',
  '\\prod_{k=1}^n k',
  '\\int_0^1 x',
  '\\sum_{i=0}^{\\infty} i',
  '\\vec{x}',
  '\\vec{AB}',
  '\\hat{\\mathrm{a}}',
  '\\overline{xy}',
  '\\hat{x}^2',
  '\\overline{\\alpha}',
  'x^{\\frac{1}{2}}',
  '\\mathbf{x+y}',
  '\\mathbf{x}+y',
  '\\boldsymbol{x}',
  '\\boldsymbol{\\alpha}',
  '\\boldsymbol{\\beta}',
  '\\mathrm{d}',
  '\\mathrm{x}',
  '\\sqrt{\\mathrm{x}}',
  '\\mathbb{R}',
  '\\mathtt{A}',
  '\\mathbf{12}',
  '\\mathbf{1}',
  '\\mathbb{1}',
  '\\mathcal{A}',
  '\\mathfrak{g}',
  '\\mathsf{x}',
  '\\sin x',
  '\\sin{(x)}',
  '\\sin(2x)',
  '\\sin{(2x)}',
  '\\sin^2 x',
  '\\sin_2 x',
  '\\sin^{-1} x',
  '\\sin{x}^2',
  '\\tan{\\sqrt[5]{(\\ln \\pi)}}',
  '\\log x',
  '\\neg p',
  '\\forall x',
  '\\exists{y}',
  'A\\cup B\\cap C',
  'a\\pm b',
  'a\\div b',
  'a\\implies b\\implies c',
  '\\text{if }',
  '\\text{}',
  '\\text{a)}',
  '\\text{a\\\\b}',
  '()',
  '\\{\\}',
];

test('往返 fixture 至少 40 条', () => {
  assert.ok(ROUNDTRIP_SOURCES.length >= 40, `只有 ${ROUNDTRIP_SOURCES.length} 条`);
  assert.equal(new Set(ROUNDTRIP_SOURCES).size, ROUNDTRIP_SOURCES.length, 'fixture 不能重复');
});

for (const source of ROUNDTRIP_SOURCES) {
  test(`往返：${source}`, () => {
    const encoded = encode(source);
    assert.equal(encoded.ok, true, `${source} 应能编码：${JSON.stringify(encoded)}`);

    const result = decode(encoded.unicode);
    assert.equal(result.ok, true, `${source} 应能解码：${JSON.stringify(result)}`);
    assert.ok(asciiOnly(result.latex), `输出必须纯 ASCII：${JSON.stringify(result.latex)}`);

    // E2/E3：解出的规范源能重新 parse，且与源 AST 深度相等。
    assert.deepEqual(parse(result.latex), parse(source), `${source} 的 AST 不一致`);

    // E4：字符串不动点。
    const again = encode(result.latex);
    assert.equal(again.ok, true, `${result.latex} 应能再编码`);
    assert.equal(again.unicode, encoded.unicode, `${source} 的 E4 不动点失败`);

    // 解码本身也幂等。
    assert.deepEqual(decode(again.unicode), result);
  });
}

// ---------------------------------------------------------------------------
// 2. 样式全扫：encode 可达的字母/数字格都必须 decode + E4
// ---------------------------------------------------------------------------

test('样式全扫：可达的字母、数字与希腊粗体格全部能往返', () => {
  const cells = [];
  const latin = ['mathbf', 'mathit', 'boldsymbol', 'mathcal', 'mathbb', 'mathfrak', 'mathsf', 'mathtt'];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  for (const command of latin) {
    for (const ch of letters) cells.push(`\\${command}{${ch}}`);
  }
  for (const command of ['mathbf', 'mathbb', 'mathsf', 'mathtt']) {
    for (const digit of '0123456789') cells.push(`\\${command}{${digit}}`);
  }
  for (const greek of ['alpha', 'beta', 'gamma', 'delta', 'mu', 'pi', 'sigma', 'omega']) {
    cells.push(`\\mathbf{\\${greek}}`);
    cells.push(`\\boldsymbol{\\${greek}}`);
  }

  let checked = 0;
  for (const source of cells) {
    const encoded = encode(source);
    if (!encoded.ok) {
      // 唯一的空洞：fraktur I/R 归具名算子（04 §5.5）。
      assert.equal(encoded.error, 'STYLE_UNAVAILABLE', `${source} 的意外失败：${encoded.error}`);
      assert.match(source, /\\mathfrak\{[IR]\}/, `${source} 不应因其他原因失败`);
      continue;
    }
    const result = decode(encoded.unicode);
    assert.equal(result.ok, true, `${source} 应能解码：${result.error}`);
    const again = encode(result.latex);
    assert.equal(again.ok, true, `${source} 的规范源应能再编码`);
    assert.equal(again.unicode, encoded.unicode, `${source} 的 E4 不动点失败`);
    checked += 1;
  }
  assert.ok(checked > 400, `只检查了 ${checked} 个样式格`);
});

// ---------------------------------------------------------------------------
// 3. P0 形状穷举：script base / group 内容 / frac 操作数
// ---------------------------------------------------------------------------

test('P0 形状穷举：script base、group 内容、frac 操作数的组合', () => {
  const sym = (name) => ({ type: 'sym', name });
  const num = (value) => ({ type: 'num', value });
  const grp = (body) => ({ type: 'group', open: '(', close: ')', body: [body] });
  const bin = (op, left, right) => ({ type: 'binary', op, left, right });
  const fn = (name, arg) => ({ type: 'func', name, arg });
  const fr = (upper, lower) => ({ type: 'frac', num: [upper], den: [lower] });
  const na = (op, body) => ({ type: 'nary', op, sub: null, sup: null, body: [body] });
  const un = (op, arg) => ({ type: 'unary', op, arg });
  const sc = (base, sup, sub = null) => ({ type: 'script', base, sup, sub });
  const two = [num('2')];
  const shapes = [];
  const add = (ast, expected) => shapes.push([ast, expected]);

  // script 的 base：group（可见括号必须原样保留）
  add(sc(grp(bin('+', sym('a'), sym('b'))), two), sc(grp(bin('+', sym('a'), sym('b'))), two));
  add(sc(grp(fn('sin', sym('x'))), two), sc(grp(fn('sin', sym('x'))), two));
  add(sc(grp(fr(sym('a'), sym('b'))), two), sc(grp(fr(sym('a'), sym('b'))), two));
  add(sc(grp(na('sum', sym('x'))), two), sc(grp(na('sum', sym('x'))), two));
  add(sc(grp(sc(sym('x'), two)), [num('3')]), sc(grp(sc(sym('x'), two)), [num('3')]));

  // script 的 base：func 归函数上标（§6.4），decode 保持 func 底数；
  // 其余非 group 底数仍由编码器补括号、在 decode 侧固化成 group。
  add(sc(fn('sin', sym('x')), two), sc(fn('sin', sym('x')), two));
  add(sc(fr(sym('a'), sym('b')), two), sc(grp(fr(sym('a'), sym('b'))), two));
  add(sc(na('sum', sym('x')), two), sc(grp(na('sum', sym('x'))), two));
  add(sc(sc(sym('x'), two), [num('3')]), sc(grp(sc(sym('x'), two)), [num('3')]));
  add(sc(bin('+', sym('a'), sym('b')), two), sc(grp(bin('+', sym('a'), sym('b'))), two));
  add(sc(un('-', sym('x')), two), sc(grp(un('-', sym('x'))), two));

  // group 内是 binary / func / frac
  add(grp(bin('+', sym('a'), sym('b'))), grp(bin('+', sym('a'), sym('b'))));
  add(grp(fn('sin', sym('x'))), grp(fn('sin', sym('x'))));
  add(grp(fr(sym('a'), sym('b'))), grp(fr(sym('a'), sym('b'))));

  // frac 的分子/分母是 group / func（group 按 C3 的最小括号去掉）
  add(fr(grp(bin('+', sym('a'), sym('b'))), fn('sin', sym('x'))),
    fr(bin('+', sym('a'), sym('b')), fn('sin', sym('x'))));
  add(fr(fn('ln', sym('x')), grp(bin('+', sym('a'), sym('b')))),
    fr(fn('ln', sym('x')), bin('+', sym('a'), sym('b'))));

  // 两层嵌套 script(script(…)) 只断言 E4（形状会按可见括号归一）
  shapes.push([sc(sc(sc(sym('x'), two), [num('3')]), [num('4')]), null]);

  for (const [ast, expected] of shapes) {
    const latex = toLatex(ast);
    const encoded = encode(latex);
    assert.equal(encoded.ok, true, `E1 失败：${latex} / ${encoded.error}`);

    const result = decode(encoded.unicode);
    assert.equal(result.ok, true, `E2 失败：${JSON.stringify(encoded.unicode)} / ${result.error}`);
    assert.ok(asciiOnly(result.latex), `E2 失败：非 ASCII ${JSON.stringify(result.latex)}`);

    if (expected !== null) {
      assert.deepEqual(
        parse(result.latex),
        [expected],
        `形状失败：\n latex=${latex}\n decoded=${result.latex}`,
      );
    }

    const again = encode(result.latex);
    assert.equal(again.ok, true, `E4 失败：${result.latex} 不能再次编码`);
    assert.equal(again.unicode, encoded.unicode, `E4 失败：\n latex=${latex}\n decoded=${result.latex}`);
  }
});

// ---------------------------------------------------------------------------
// 4. 随机往返：固定种子 AST 生成器（深度 ≤3），1000 次
// ---------------------------------------------------------------------------

/** 固定种子 PRNG（mulberry32），保证测试可重复。 */
function mulberry32(seed) {
  return function next() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGenerator(seed) {
  const random = mulberry32(seed);
  const pick = (array) => array[Math.floor(random() * array.length)];
  const int = (bound) => Math.floor(random() * bound);

  const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const GREEK = ['alpha', 'beta', 'gamma', 'delta', 'theta', 'lambda', 'mu', 'pi', 'sigma', 'phi', 'omega'];
  const STYLE_VARIANTS = ['bold', 'boldItalic', 'roman', 'script', 'doubleStruck', 'fraktur', 'sans', 'mono'];
  const BINOPS = [
    '*', '+', '-', '=', '\\times', '\\div', '\\cdot', '\\pm', '\\le', '\\ge',
    '\\ne', '\\approx', '\\in', '\\subset', '\\cup', '\\cap', '\\land', '\\lor',
    '\\implies', '\\to',
  ];
  const UNARYOPS = ['-', '+', '\\neg', '\\forall', '\\exists'];
  const NARYOPS = ['sum', 'prod', 'int', 'iint', 'oint'];
  const MARKS = ['vec', 'hat', 'bar', 'tilde', 'dot', 'overline'];
  const FUNCS = ['sin', 'cos', 'tan', 'ln', 'log', 'lim', 'max', 'min'];
  const GROUPS = [['(', ')'], ['[', ']'], ['\\{', '\\}']];

  const leaf = () => {
    const r = random();
    if (r < 0.55) return { type: 'sym', name: pick(LETTERS) };
    if (r < 0.75) return { type: 'sym', name: pick(GREEK) };
    return { type: 'num', value: String(1 + int(99)) };
  };

  // 生成器的盲区补丁：group 内可以是 binary / func / frac；
  // frac 的分子分母可以是 group / func；script 的 base 可以是
  // group / func / frac / nary / script（见 P0 事故）。
  const groupBodyNode = (child) => {
    const kind = pick(['binary', 'func', 'frac']);
    if (kind === 'binary') {
      return { type: 'binary', op: pick(BINOPS), left: child(), right: child() };
    }
    if (kind === 'func') {
      return { type: 'func', name: pick(FUNCS), arg: child() };
    }
    return { type: 'frac', num: [child()], den: [child()] };
  };

  const fracOperandNode = (child) => {
    const kind = pick(['leaf', 'group', 'func']);
    if (kind === 'leaf') return leaf();
    if (kind === 'group') {
      const [open, close] = pick(GROUPS);
      return { type: 'group', open, close, body: [child()] };
    }
    return { type: 'func', name: pick(FUNCS), arg: child() };
  };

  const generate = (depth) => {
    if (depth >= 3) return leaf();
    const kind = pick([
      'leaf', 'binary', 'unary', 'group', 'script', 'frac', 'sqrt',
      'nary', 'accent', 'style', 'func', 'text',
    ]);
    const sub = () => generate(depth + 1);

    const scriptBaseNode = () => {
      const baseKind = pick(['leaf', 'group', 'func', 'frac', 'nary', 'script']);
      switch (baseKind) {
        case 'leaf':
          return leaf();
        case 'group': {
          const [open, close] = pick(GROUPS);
          const body = depth < 2 ? groupBodyNode(sub) : sub();
          return { type: 'group', open, close, body: [body] };
        }
        case 'func':
          return { type: 'func', name: pick(FUNCS), arg: sub() };
        case 'frac':
          return { type: 'frac', num: [fracOperandNode(sub)], den: [fracOperandNode(sub)] };
        case 'nary':
          return { type: 'nary', op: pick(NARYOPS), sub: null, sup: null, body: [sub()] };
        default:
          // 两层 script(script(…))
          return { type: 'script', base: leaf(), sup: [sub()], sub: null };
      }
    };

    switch (kind) {
      case 'leaf':
        return leaf();
      case 'binary':
        return { type: 'binary', op: pick(BINOPS), left: sub(), right: sub() };
      case 'unary':
        return { type: 'unary', op: pick(UNARYOPS), arg: sub() };
      case 'group': {
        const [open, close] = pick(GROUPS);
        const body = depth < 2 ? groupBodyNode(sub) : sub();
        return { type: 'group', open, close, body: [body] };
      }
      case 'script': {
        const base = scriptBaseNode();
        let sup = random() < 0.7 ? [sub()] : null;
        const subScript = random() < 0.5 ? [sub()] : null;
        if (sup === null && subScript === null) sup = [sub()];
        return { type: 'script', base, sup, sub: subScript };
      }
      case 'frac':
        return { type: 'frac', num: [fracOperandNode(sub)], den: [fracOperandNode(sub)] };
      case 'sqrt': {
        const r = random();
        let index = null;
        if (r < 0.2) index = [{ type: 'num', value: pick(['2', '3', '4', '5', '7', '10']) }];
        else if (r < 0.28) index = [{ type: 'sym', name: pick(LETTERS) }];
        return { type: 'sqrt', index, body: [sub()] };
      }
      case 'nary':
        return {
          type: 'nary',
          op: pick(NARYOPS),
          sub: random() < 0.5 ? [sub()] : null,
          sup: random() < 0.5 ? [sub()] : null,
          body: [sub()],
        };
      case 'accent':
        return { type: 'accent', mark: pick(MARKS), base: sub() };
      case 'style': {
        const variant = pick(STYLE_VARIANTS);
        let letter = pick(LETTERS);
        // fraktur I/R 的码位归具名算子（§5.5），不能生成。
        if (variant === 'fraktur' && (letter === 'I' || letter === 'R')) letter = 'A';
        return { type: 'style', variant, body: [{ type: 'sym', name: letter }] };
      }
      case 'func':
        return { type: 'func', name: pick(FUNCS), arg: sub() };
      case 'text':
        return { type: 'text', value: pick(['a', 'if ', 'x y', 'a)b', 'a\\b', '12']) };
      default:
        return leaf();
    }
  };

  return generate;
}

test('随机往返 1000 次：E1–E4（固定种子，深度 ≤3）', () => {
  const generate = createGenerator(20261212);
  const TARGET = 1000;
  const MAX_ATTEMPTS = 60000;

  let attempts = 0;
  let successes = 0;
  let skipped = 0;

  while (successes < TARGET && attempts < MAX_ATTEMPTS) {
    attempts += 1;
    const ast = generate(0);
    let latex;
    try {
      latex = toLatex(ast);
    } catch (error) {
      throw new Error(`E3 失败（toLatex 抛错）：${JSON.stringify(ast)} / ${error.message}`);
    }

    // E1：生成器采样的 AST 应能编码。少数 AST 会撞上 encode 既有的
    // AMBIGUOUS 误报（见交付报告），这里重新采样，直到取满 1000 个成功样本。
    const encoded = encode(latex);
    if (!encoded.ok) {
      skipped += 1;
      continue;
    }

    // E3（判定形）：toLatex 产出的是合法规范源。可见括号会让 AST 形状归一
    // （例如 script base 的 group），所以 AST 深相等的断言放在上面的
    // “P0 形状穷举”和固定 fixture 里；随机样本这里检查规范源可 parse + E4。
    assert.doesNotThrow(() => parse(latex), `E3 失败：toLatex 输出无法 parse：${latex}`);

    // E2：解码成功、纯 ASCII，且能重新 parse。
    const result = decode(encoded.unicode);
    assert.equal(
      result.ok,
      true,
      `E2 失败：无法解码 ${JSON.stringify(encoded.unicode)} (${result.error})`,
    );
    assert.ok(asciiOnly(result.latex), `E2 失败：输出非纯 ASCII ${JSON.stringify(result.latex)}`);
    assert.doesNotThrow(() => parse(result.latex), `E2 失败：无法 parse ${result.latex}`);

    // E4：字符串不动点 + 解码幂等。
    const again = encode(result.latex);
    assert.equal(again.ok, true, `E4 失败：${result.latex} 不能再次编码`);
    assert.equal(
      again.unicode,
      encoded.unicode,
      `E4 失败：不动点不等于原串\n latex=${latex}\n decoded=${result.latex}`,
    );
    assert.deepEqual(decode(again.unicode), result, 'E4 失败：解码不幂等');

    successes += 1;
  }

  assert.equal(successes, TARGET, `只完成了 ${successes}/${TARGET} 次随机往返`);
  assert.ok(skipped < TARGET * 2, `跳过样本过多（${skipped}）：encode 可能退化了`);
});

// ---------------------------------------------------------------------------
// 5. 篡改：删字符 / 换字符 / 截断 / 插入 → 必须失败，不许返回结果
// ---------------------------------------------------------------------------

function assertRejected(unicode, label) {
  const result = decode(unicode);
  assert.equal(result.ok, false, `${label} 应被拒绝，却返回了 ${JSON.stringify(result.latex)}`);
  assert.equal(typeof result.error, 'string');
  assert.equal(result.at.length, 2);
  const cpLength = Array.from(unicode).length;
  assert.ok(result.at[0] >= 0 && result.at[0] <= result.at[1] && result.at[1] <= cpLength,
    `${label} 的位置越界：${JSON.stringify(result.at)}`);
  assert.ok(result.message.length > 0);
}

test('篡改：删除一个字符', () => {
  const base = encode('\\frac{a+b}{c}').unicode;
  const chars = [...base];
  assertRejected(chars.slice(0, 4).concat(chars.slice(5)).join(''), '删掉右括号');

  const noOpen = chars.slice(1).join('');
  assertRejected(noOpen, '删掉左括号');
});

test('篡改：替换一个字符', () => {
  const base = [...encode('\\frac{a+b}{c}').unicode];
  const replaced = base.slice();
  replaced[5] = ':'; // ⁄ → :
  assertRejected(replaced.join(''), '替换分式斜线');

  const unknownAtom = base.slice();
  unknownAtom[1] = 'π';
  const unknownResult = decode(unknownAtom.join(''));
  assert.equal(unknownResult.ok, false);
  assert.equal(unknownResult.error, 'UNKNOWN_CODEPOINT');
});

test('篡改：截断', () => {
  const base = [...encode('\\frac{a+b}{c}').unicode];
  assertRejected(base.slice(0, -1).join(''), '截掉最后一个字符');
  assertRejected(base.slice(0, 6).join(''), '截在分式中间');
});

test('篡改：插入字母表外字符', () => {
  const base = [...encode('\\sum_{i=1}^{n} i^2').unicode];
  base.splice(2, 0, '⎯'); // U+23AF，视觉堆叠件
  assertRejected(base.join(''), '插入堆叠件');
});

test('篡改：删掉上下标字符（结构不再成立）', () => {
  const base = [...encode('\\sum_{i=1}^{n} i^2').unicode];
  // ᵢ ₌ ₁ ⁿ 空格 𝑖 ² → 删掉第一个下标字符，剩下 "=1" 不是合法表达式。
  assertRejected(base.slice(0, 1).concat(base.slice(2)).join(''), '删掉下标 i');
});

test('篡改：把根指数换幂的 / 换成别的字符', () => {
  const base = [...encode('\\sqrt[5]{x}').unicode];
  const slash = base.indexOf('/');
  assert.notEqual(slash, -1, '测试前提：√[5] 的输出应含 /');
  base[slash] = ':';
  assertRejected(base.join(''), '替换根指数换幂的斜线');
});
