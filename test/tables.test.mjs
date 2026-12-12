// 样式表与符号清单的验收测试。
// 运行：node --test test/tables.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  DIGIT_STYLES,
  GREEK_STYLES,
  LETTERLIKE,
  MATH_OPERATORS,
  MISC_MATH_A,
  MISC_MATH_B,
  MISC_TECHNICAL,
  NUMBER_FORMS,
  STYLES,
  resolveStyle,
} from '../src/core/tables/index.js';

const LATIN_KEYS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'];
const DIGIT_KEYS = [...'0123456789'];

const LATIN_STYLE_ORDER = [
  'bold',
  'italic',
  'boldItalic',
  'script',
  'boldScript',
  'fraktur',
  'boldFraktur',
  'doubleStruck',
  'sans',
  'sansBold',
  'sansItalic',
  'sansBoldItalic',
  'monospace',
];

const GREEK_STYLE_ORDER = ['bold', 'italic', 'boldItalic', 'sansBold', 'sansBoldItalic'];
const DIGIT_STYLE_ORDER = ['bold', 'doubleStruck', 'sans', 'sansBold', 'monospace'];

// 契约 §5.2 / §5.4：13 种拉丁风格里仅这四种有洞。
const EXPECTED_HOLES = {
  italic: 'h',
  script: 'BEFHILMRego',
  fraktur: 'CHIRZ',
  doubleStruck: 'CHNPQRZ',
};

// 契约 §5.4 + §5.5：洞的回退码位。ℑ/ℜ 归属具名算子，不能作为回退。
const EXPECTED_FALLBACKS = {
  italic: { h: 0x210e },
  script: {
    B: 0x212c,
    E: 0x2130,
    F: 0x2131,
    H: 0x210b,
    I: 0x2110,
    L: 0x2112,
    M: 0x2133,
    R: 0x211b,
    e: 0x212f,
    g: 0x210a,
    o: 0x2134,
  },
  fraktur: {
    C: 0x212d,
    H: 0x210c,
    I: null,
    R: null,
    Z: 0x2128,
  },
  doubleStruck: {
    C: 0x2102,
    H: 0x210d,
    N: 0x2115,
    P: 0x2119,
    Q: 0x211a,
    R: 0x211d,
    Z: 0x2124,
  },
};

const FORBIDDEN_CODEPOINTS = new Set([0x2126, 0x212a, 0x212b]);
const OPERATOR_CODEPOINTS = new Set([0x2111, 0x211c, 0x2118, 0x2113]);

const SYMBOL_BLOCKS = [
  ['MISC_MATH_A', MISC_MATH_A, 0x27c0, 0x27ef],
  ['MISC_MATH_B', MISC_MATH_B, 0x2980, 0x29ff],
  ['MISC_TECHNICAL', MISC_TECHNICAL, 0x2300, 0x23ff],
  ['NUMBER_FORMS', NUMBER_FORMS, 0x2150, 0x218f],
  ['MATH_OPERATORS', MATH_OPERATORS, 0x2200, 0x22ff],
];

// 直接读输入切片，作为“UCD 里有名字”的独立依据。
const UCD_NAMES = new Map();
for (const line of readFileSync(new URL('../data/ucd-math-subset.txt', import.meta.url), 'utf8').split(/\r?\n/)) {
  if (line === '') continue;
  const fields = line.split(';');
  assert.ok(fields.length >= 6, `UCD 行字段不足：${line}`);
  UCD_NAMES.set(Number.parseInt(fields[0], 16), fields[1]);
}

function assertStyleCodepoint(cp, where) {
  assert.equal(typeof cp, 'number', `${where} 必须是码位或 null`);
  assert.ok(Number.isInteger(cp), `${where} 必须是整数码位`);
  assert.ok(cp >= 0 && cp <= 0x10ffff, `${where} 码位越界`);
  assert.ok(UCD_NAMES.has(cp), `${where} 的 U+${cp.toString(16).toUpperCase()} 在 UCD 切片中没有名字`);

  const ch = String.fromCodePoint(cp);
  assert.equal(ch.normalize('NFC'), ch, `${where} 的 U+${cp.toString(16).toUpperCase()} 不是 NFC 稳定字符`);
  assert.ok(!FORBIDDEN_CODEPOINTS.has(cp), `${where} 使用了禁用码位 U+${cp.toString(16).toUpperCase()}`);
}

function forEachStyleCell(callback) {
  for (const style of LATIN_STYLE_ORDER) {
    for (const ch of LATIN_KEYS) {
      callback(STYLES[style][ch], `STYLES.${style}.${ch}`);
    }
  }
  for (const style of GREEK_STYLE_ORDER) {
    for (const key of Object.keys(GREEK_STYLES[style])) {
      callback(GREEK_STYLES[style][key], `GREEK_STYLES.${style}.${key}`);
    }
  }
  for (const style of DIGIT_STYLE_ORDER) {
    for (const key of DIGIT_KEYS) {
      callback(DIGIT_STYLES[style][key], `DIGIT_STYLES.${style}.${key}`);
    }
  }
  for (const [style, table] of Object.entries(LETTERLIKE)) {
    for (const [ch, cp] of Object.entries(table)) {
      callback(cp, `LETTERLIKE.${style}.${ch}`);
    }
  }
}

test('STYLES：13 种风格 × 52 个字母全格，值为码位或 null', () => {
  assert.deepEqual(Object.keys(STYLES), LATIN_STYLE_ORDER);

  for (const style of LATIN_STYLE_ORDER) {
    const table = STYLES[style];
    assert.deepEqual(Object.keys(table), LATIN_KEYS, `${style} 的字母键不完整`);

    for (const ch of LATIN_KEYS) {
      assert.ok(Object.hasOwn(table, ch), `${style}.${ch} 缺失`);
      const cp = table[ch];
      assert.ok(cp === null || Number.isInteger(cp), `${style}.${ch} 既不是码位也不是 null`);
    }
  }
});

test('空洞与契约完全一致：斜体 h；手写 B E F H I L M R e g o；哥特 C H I R Z；双线 C H N P Q R Z', () => {
  for (const style of LATIN_STYLE_ORDER) {
    const expected = EXPECTED_HOLES[style] ?? '';
    const actual = LATIN_KEYS.filter((ch) => STYLES[style][ch] === null).join('');
    assert.equal(actual, expected, `${style} 的空洞不符`);

    for (const ch of LATIN_KEYS) {
      assert.equal(
        STYLES[style][ch] === null,
        expected.includes(ch),
        `${style}.${ch} 的空洞状态不符`,
      );
    }
  }

  // 手写 P/l 在数学字母块里有独立码位，不属于空洞；
  // 与具名算子 ℘/ℓ 的归属无关。
  assert.equal(STYLES.script.P, 0x1d4ab);
  assert.equal(STYLES.script.l, 0x1d4c1);
});

test('GREEK_STYLES：5 种风格全格，无 null 或 undefined', () => {
  assert.deepEqual(Object.keys(GREEK_STYLES), GREEK_STYLE_ORDER);

  const keys = Object.keys(GREEK_STYLES.bold);
  assert.equal(keys.length, 56, '希腊表应为 24 大写 + 24 小写 + finalSigma + 7 个变体符号');
  assert.equal(new Set(keys).size, keys.length, '希腊表键重复');

  for (const style of GREEK_STYLE_ORDER) {
    assert.deepEqual(Object.keys(GREEK_STYLES[style]), keys, `${style} 的希腊键与其他风格不一致`);
    for (const key of keys) {
      const cp = GREEK_STYLES[style][key];
      assert.ok(Number.isInteger(cp), `${style}.${key} 不是码位`);
    }
  }

  // 抽样核对，防止整行错位。
  assert.equal(GREEK_STYLES.bold.Alpha, 0x1d6a8);
  assert.equal(GREEK_STYLES.bold.omega, 0x1d6da);
  assert.equal(GREEK_STYLES.italic.alpha, 0x1d6fc);
  assert.equal(GREEK_STYLES.boldItalic.thetaSymbol, 0x1d751);
  assert.equal(GREEK_STYLES.sansBold.capitalThetaSymbol, 0x1d767);
  assert.equal(GREEK_STYLES.sansBoldItalic.finalSigma, 0x1d7bb);
  assert.equal(GREEK_STYLES.sansBoldItalic.piSymbol, 0x1d7c9);
});

test('DIGIT_STYLES：5 种风格 × 10 个数字全格，无 null 或 undefined', () => {
  assert.deepEqual(Object.keys(DIGIT_STYLES), DIGIT_STYLE_ORDER);

  for (const style of DIGIT_STYLE_ORDER) {
    assert.deepEqual(Object.keys(DIGIT_STYLES[style]), DIGIT_KEYS, `${style} 的数字键不完整`);
    for (const key of DIGIT_KEYS) {
      assert.ok(Number.isInteger(DIGIT_STYLES[style][key]), `${style}.${key} 不是码位`);
    }
  }

  assert.equal(DIGIT_STYLES.bold['0'], 0x1d7ce);
  assert.equal(DIGIT_STYLES.doubleStruck['7'], 0x1d7df);
  assert.equal(DIGIT_STYLES.sans['9'], 0x1d7eb);
  assert.equal(DIGIT_STYLES.sansBold['4'], 0x1d7f0);
  assert.equal(DIGIT_STYLES.monospace['9'], 0x1d7ff);
});

test('LETTERLIKE：空洞回退表与契约 §5.4 逐项一致', () => {
  assert.deepEqual(LETTERLIKE, {
    italic: { h: 0x210e },
    script: {
      B: 0x212c,
      E: 0x2130,
      F: 0x2131,
      H: 0x210b,
      I: 0x2110,
      L: 0x2112,
      M: 0x2133,
      R: 0x211b,
      e: 0x212f,
      g: 0x210a,
      o: 0x2134,
    },
    fraktur: {
      C: 0x212d,
      H: 0x210c,
      I: 0x2111,
      R: 0x211c,
      Z: 0x2128,
    },
    doubleStruck: {
      C: 0x2102,
      H: 0x210d,
      N: 0x2115,
      P: 0x2119,
      Q: 0x211a,
      R: 0x211d,
      Z: 0x2124,
    },
  });

  // ℘ U+2118 与 ℓ U+2113 也没被塞进回退表。
  assert.ok(!Object.values(LETTERLIKE).some((table) => Object.values(table).includes(0x2118)));
  assert.ok(!Object.values(LETTERLIKE).some((table) => Object.values(table).includes(0x2113)));
});

test('所有样式码位：在 UCD 中有名字、NFC 稳定、不含 U+2126/212A/212B', () => {
  forEachStyleCell((cp, where) => {
    if (cp !== null) assertStyleCodepoint(cp, where);
  });
});

test('resolveStyle：13 种风格逐格查表，洞走回退表或返回 null', () => {
  for (const style of LATIN_STYLE_ORDER) {
    const holes = EXPECTED_HOLES[style] ?? '';

    for (const ch of LATIN_KEYS) {
      const expected = holes.includes(ch)
        ? (EXPECTED_FALLBACKS[style]?.[ch] ?? null)
        : STYLES[style][ch];
      assert.equal(resolveStyle(ch, style), expected, `resolveStyle(${ch}, ${style}) 不符`);
    }
  }

  // 其他回退抽样。
  assert.equal(resolveStyle('C', 'fraktur'), 0x212d);
  assert.equal(resolveStyle('h', 'italic'), 0x210e);
  assert.equal(resolveStyle('B', 'script'), 0x212c);
  assert.equal(resolveStyle('Z', 'doubleStruck'), 0x2124);
});

test('归属：script P/l 使用数学字母区的独立码位，fraktur I/R 因具名算子冲突拒绝', () => {
  assert.equal(resolveStyle('P', 'script'), 0x1d4ab);
  assert.equal(resolveStyle('l', 'script'), 0x1d4c1);
  assert.equal(resolveStyle('I', 'fraktur'), null);
  assert.equal(resolveStyle('R', 'fraktur'), null);
});

test('resolveStyle：希腊、数字与不适用风格', () => {
  assert.equal(resolveStyle('alpha', 'bold'), 0x1d6c2);
  assert.equal(resolveStyle('Alpha', 'italic'), 0x1d6e2);
  assert.equal(resolveStyle('thetaSymbol', 'boldItalic'), 0x1d751);
  assert.equal(resolveStyle('finalSigma', 'sansBoldItalic'), 0x1d7bb);

  assert.equal(resolveStyle('0', 'bold'), 0x1d7ce);
  assert.equal(resolveStyle('9', 'monospace'), 0x1d7ff);

  // 数字风格不可用时应返回 null；no-op 由编码层决定。
  assert.equal(resolveStyle('0', 'italic'), null);
  assert.equal(resolveStyle('0', 'sansItalic'), null);
  // 普通无衬线没有希腊字母。
  assert.equal(resolveStyle('alpha', 'sans'), null);
  // 未知风格 / 未知键。
  assert.equal(resolveStyle('A', 'not-a-style'), null);
  assert.equal(resolveStyle('not-a-key', 'bold'), null);

  // resolveStyle 永远不能把具名算子的码位当字形回退返回。
  forEachStyleCell((_, where) => {
    const [kind, style, key] = where.split('.');
    const cp = kind === 'STYLES'
      ? resolveStyle(key, style)
      : kind === 'GREEK_STYLES'
        ? resolveStyle(key, style)
        : kind === 'DIGIT_STYLES'
          ? resolveStyle(key, style)
          : null;
    if (cp !== null) {
      assert.ok(!OPERATOR_CODEPOINTS.has(cp), `${where} 返回了具名算子码位`);
    }
  });
});

test('符号区块：覆盖 subset 中该区块的全部码位，按码位升序', () => {
  for (const [name, entries, start, end] of SYMBOL_BLOCKS) {
    assert.ok(Array.isArray(entries), `${name} 不是数组`);
    assert.ok(entries.length > 0, `${name} 为空`);

    const expected = [...UCD_NAMES.keys()]
      .filter((cp) => cp >= start && cp <= end)
      .sort((a, b) => a - b);
    assert.deepEqual(entries.map((entry) => entry.cp), expected, `${name} 没有覆盖整个区块`);

    for (const entry of entries) {
      assert.deepEqual(Object.keys(entry), ['cp', 'name'], `${name} 条目形状不符`);
      assert.ok(entry.cp >= start && entry.cp <= end, `${name} 有越界码位`);
      assert.equal(entry.name, UCD_NAMES.get(entry.cp), `${name} 的名称与 UCD 不符`);
      assert.ok(!FORBIDDEN_CODEPOINTS.has(entry.cp), `${name} 含禁用码位 U+${entry.cp.toString(16).toUpperCase()}`);
    }
  }
});

test('符号清单中的 NFC 例外仅为废弃的 U+2329/U+232A', () => {
  // 这两个字符是 Unicode 的 canonical singleton，NFC 会改成 U+3008/U+3009。
  // 它们仍在 MISC_TECHNICAL 的 UCD 区块里，所以清单原样收录；编码层不得输出。
  const unstable = SYMBOL_BLOCKS.flatMap(([, entries]) => entries)
    .map((entry) => entry.cp)
    .filter((cp) => String.fromCodePoint(cp).normalize('NFC') !== String.fromCodePoint(cp));

  assert.deepEqual(unstable, [0x2329, 0x232a]);
});

test('生成物顶部带“不要手改”提示', () => {
  for (const file of ['styles.js', 'symbols.js']) {
    const source = readFileSync(new URL(`../src/core/tables/${file}`, import.meta.url), 'utf8');
    assert.ok(
      source.startsWith('// 由 tools/build-tables.mjs 生成，不要手改。'),
      `${file} 缺少生成物头注释`,
    );
  }
});
