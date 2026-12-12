// 由 UCD 切片生成 src/core/tables/styles.js 与 src/core/tables/symbols.js，
// 并由 data/operators.json 生成 src/core/tables/operators.js。
// 运行：node tools/build-tables.mjs
//
// 输入 data/ucd-math-subset.txt 是 UnicodeData.txt 的切片，只使用前两个字段：
//   码位;名称;…
// 生成物中的每一格都是码位（Number）或 null，不允许 undefined。

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UCD_PATH = resolve(ROOT, 'data/ucd-math-subset.txt');
const OPERATORS_PATH = resolve(ROOT, 'data/operators.json');
const TABLES_DIR = resolve(ROOT, 'src/core/tables');
const STYLES_PATH = resolve(TABLES_DIR, 'styles.js');
const SYMBOLS_PATH = resolve(TABLES_DIR, 'symbols.js');
const OPERATORS_OUT_PATH = resolve(TABLES_DIR, 'operators.js');

const GENERATED_HEADER = '// 由 tools/build-tables.mjs 生成，不要手改。';

const LATIN_KEYS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'];
const DIGIT_KEYS = [...'0123456789'];

// ---------------------------------------------------------------------------
// 表形状
// ---------------------------------------------------------------------------

const STYLE_ORDER = [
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

const GREEK_STYLE_ORDER = [
  'bold',
  'italic',
  'boldItalic',
  'sansBold',
  'sansBoldItalic',
];

const DIGIT_STYLE_ORDER = [
  'bold',
  'doubleStruck',
  'sans',
  'sansBold',
  'monospace',
];

const GREEK_CAPITAL_NAMES = [
  'ALPHA',
  'BETA',
  'GAMMA',
  'DELTA',
  'EPSILON',
  'ZETA',
  'ETA',
  'THETA',
  'IOTA',
  'KAPPA',
  'LAMDA',
  'MU',
  'NU',
  'XI',
  'OMICRON',
  'PI',
  'RHO',
  'SIGMA',
  'TAU',
  'UPSILON',
  'PHI',
  'CHI',
  'PSI',
  'OMEGA',
];

const GREEK_SMALL_NAMES = [
  ...GREEK_CAPITAL_NAMES,
  'FINAL SIGMA',
];

const GREEK_VARIANT_NAMES = ['EPSILON', 'THETA', 'KAPPA', 'PHI', 'RHO', 'PI'];

const GREEK_KEYS = [
  // 大写字母
  ...GREEK_CAPITAL_NAMES.map(greekCapitalKey),
  // 小写字母（含词尾 sigma）
  ...GREEK_SMALL_NAMES.map(greekSmallKey),
  // 变体符号
  'capitalThetaSymbol',
  ...GREEK_VARIANT_NAMES.map((name) => `${name.toLowerCase()}Symbol`),
];

// 契约 §5.2 / §5.4：这些字母在数学字母块里没有码位，单元格为 null。
// 手写 P/l 不在空洞里：数学字母块已有独立码位 U+1D4AB / U+1D4C1，
// 与具名算子 ℘ U+2118 / ℓ U+2113 的归属无关。
const EXPECTED_HOLES = {
  italic: 'h',
  script: 'BEFHILMRego',
  fraktur: 'CHIRZ',
  doubleStruck: 'CHNPQRZ',
};

// 契约 §5.4：空洞回退表（Letterlike Symbols）。
// 键是 [风格, 字母, UCD 名称]，按表内顺序输出。
const LETTERLIKE_SPEC = [
  ['italic', 'h', 'PLANCK CONSTANT'],
  ['script', 'B', 'SCRIPT CAPITAL B'],
  ['script', 'E', 'SCRIPT CAPITAL E'],
  ['script', 'F', 'SCRIPT CAPITAL F'],
  ['script', 'H', 'SCRIPT CAPITAL H'],
  ['script', 'I', 'SCRIPT CAPITAL I'],
  ['script', 'L', 'SCRIPT CAPITAL L'],
  ['script', 'M', 'SCRIPT CAPITAL M'],
  ['script', 'R', 'SCRIPT CAPITAL R'],
  ['script', 'e', 'SCRIPT SMALL E'],
  ['script', 'g', 'SCRIPT SMALL G'],
  ['script', 'o', 'SCRIPT SMALL O'],
  ['fraktur', 'C', 'BLACK-LETTER CAPITAL C'],
  ['fraktur', 'H', 'BLACK-LETTER CAPITAL H'],
  ['fraktur', 'I', 'BLACK-LETTER CAPITAL I'],
  ['fraktur', 'R', 'BLACK-LETTER CAPITAL R'],
  ['fraktur', 'Z', 'BLACK-LETTER CAPITAL Z'],
  ['doubleStruck', 'C', 'DOUBLE-STRUCK CAPITAL C'],
  ['doubleStruck', 'H', 'DOUBLE-STRUCK CAPITAL H'],
  ['doubleStruck', 'N', 'DOUBLE-STRUCK CAPITAL N'],
  ['doubleStruck', 'P', 'DOUBLE-STRUCK CAPITAL P'],
  ['doubleStruck', 'Q', 'DOUBLE-STRUCK CAPITAL Q'],
  ['doubleStruck', 'R', 'DOUBLE-STRUCK CAPITAL R'],
  ['doubleStruck', 'Z', 'DOUBLE-STRUCK CAPITAL Z'],
];

// 用显式列表保持契约要求的导出顺序。
const SYMBOL_BLOCK_ORDER = [
  ['MISC_MATH_A', 0x27c0, 0x27ef],
  ['MISC_MATH_B', 0x2980, 0x29ff],
  ['MISC_TECHNICAL', 0x2300, 0x23ff],
  ['NUMBER_FORMS', 0x2150, 0x218f],
  ['MATH_OPERATORS', 0x2200, 0x22ff],
];

const FORBIDDEN_CODEPOINTS = new Set([0x2126, 0x212a, 0x212b]);

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function greekCapitalKey(name) {
  if (name === 'LAMDA') return 'Lambda';
  return name[0] + name.slice(1).toLowerCase();
}

function greekSmallKey(name) {
  if (name === 'FINAL SIGMA') return 'finalSigma';
  if (name === 'LAMDA') return 'lambda';
  return name.toLowerCase();
}

function hex(cp) {
  return `0x${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

function keySource(key) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function assertUsable(byCp, cp, where, { nfc = true } = {}) {
  const name = byCp.get(cp);
  if (name === undefined) {
    throw new Error(`${where}: 码位 U+${hex(cp).slice(2)} 不在 UCD 切片中`);
  }
  const ch = String.fromCodePoint(cp);
  if (nfc && ch.normalize('NFC') !== ch) {
    throw new Error(`${where}: U+${hex(cp).slice(2)} NFC 不稳定`);
  }
  if (FORBIDDEN_CODEPOINTS.has(cp)) {
    throw new Error(`${where}: 使用了禁用码位 U+${hex(cp).slice(2)}`);
  }
  return name;
}

// ---------------------------------------------------------------------------
// 读取 UCD 切片
// ---------------------------------------------------------------------------

function parseUcd(text) {
  const rows = [];
  const byCp = new Map();
  const byName = new Map();
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === '') continue;

    const fields = line.split(';');
    // UnicodeData.txt 有 15 个字段；切片可能省略尾部空字段，至少要有前 6 个。
    if (fields.length < 6) {
      throw new Error(`第 ${i + 1} 行字段不足：${line}`);
    }

    const cpText = fields[0];
    if (!/^[0-9A-F]{4,6}$/.test(cpText)) {
      throw new Error(`第 ${i + 1} 行码位非法：${cpText}`);
    }

    const cp = Number.parseInt(cpText, 16);
    const name = fields[1];
    if (name === '') {
      throw new Error(`第 ${i + 1} 行缺少名称`);
    }
    if (byCp.has(cp)) {
      throw new Error(`码位重复：${cpText}`);
    }
    if (byName.has(name)) {
      throw new Error(`名称重复：${name}`);
    }

    byCp.set(cp, name);
    byName.set(name, cp);
    rows.push({ cp, name });
  }

  return { rows, byCp, byName };
}

function splitMathematicalName(name) {
  // 长的风格名先匹配，避免 BOLD 抢先匹配 BOLD SCRIPT / BOLD ITALIC。
  const prefixes = [
    ['SANS-SERIF BOLD ITALIC', 'sansBoldItalic'],
    ['SANS-SERIF BOLD', 'sansBold'],
    ['SANS-SERIF ITALIC', 'sansItalic'],
    ['SANS-SERIF', 'sans'],
    ['BOLD SCRIPT', 'boldScript'],
    ['BOLD FRAKTUR', 'boldFraktur'],
    ['BOLD ITALIC', 'boldItalic'],
    ['DOUBLE-STRUCK', 'doubleStruck'],
    ['BOLD', 'bold'],
    ['ITALIC', 'italic'],
    ['SCRIPT', 'script'],
    ['FRAKTUR', 'fraktur'],
    ['MONOSPACE', 'monospace'],
  ];

  for (const [label, style] of prefixes) {
    const prefix = `MATHEMATICAL ${label} `;
    if (name.startsWith(prefix)) {
      return { style, tail: name.slice(prefix.length) };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 建表
// ---------------------------------------------------------------------------

const { rows, byCp, byName } = parseUcd(readFileSync(UCD_PATH, 'utf8'));

const STYLES = {};
for (const style of STYLE_ORDER) {
  STYLES[style] = Object.fromEntries(LATIN_KEYS.map((ch) => [ch, null]));
}

const GREEK_STYLES = {};
for (const style of GREEK_STYLE_ORDER) {
  GREEK_STYLES[style] = Object.fromEntries(GREEK_KEYS.map((key) => [key, null]));
}

const DIGIT_STYLES = {};
for (const style of DIGIT_STYLE_ORDER) {
  DIGIT_STYLES[style] = Object.fromEntries(DIGIT_KEYS.map((digit) => [digit, null]));
}

const LETTERLIKE = {};
for (const [style, ch, name] of LETTERLIKE_SPEC) {
  const cp = byName.get(name);
  if (cp === undefined) {
    throw new Error(`UCD 切片缺少回退字符：${name}`);
  }
  LETTERLIKE[style] ??= {};
  LETTERLIKE[style][ch] = cp;
}

const DIGIT_NAME_TO_KEY = new Map([
  ['ZERO', '0'],
  ['ONE', '1'],
  ['TWO', '2'],
  ['THREE', '3'],
  ['FOUR', '4'],
  ['FIVE', '5'],
  ['SIX', '6'],
  ['SEVEN', '7'],
  ['EIGHT', '8'],
  ['NINE', '9'],
]);

const GREEK_NAME_TO_KEY = new Map();
for (const name of GREEK_CAPITAL_NAMES) {
  GREEK_NAME_TO_KEY.set(`CAPITAL ${name}`, greekCapitalKey(name));
}
GREEK_NAME_TO_KEY.set('CAPITAL THETA SYMBOL', 'capitalThetaSymbol');
for (const name of GREEK_SMALL_NAMES) {
  GREEK_NAME_TO_KEY.set(`SMALL ${name}`, greekSmallKey(name));
}
for (const name of GREEK_VARIANT_NAMES) {
  GREEK_NAME_TO_KEY.set(`${name} SYMBOL`, `${name.toLowerCase()}Symbol`);
}

function setCell(table, style, key, cp, where) {
  const row = table[style];
  if (row === undefined || !Object.hasOwn(row, key)) {
    // 该风格不提供这一类字符（例如无衬线斜体没有希腊字母），或该名称不在表形状内。
    return false;
  }
  if (row[key] !== null) {
    throw new Error(`${where}: 单元格重复赋值（${style}.${key}）`);
  }
  row[key] = cp;
  return true;
}

for (const { cp, name } of rows) {
  const split = splitMathematicalName(name);
  if (split === null) continue;

  const { style, tail } = split;
  const where = `${name} (U+${hex(cp).slice(2)})`;

  const latinCapital = /^CAPITAL ([A-Z])$/.exec(tail);
  if (latinCapital !== null) {
    if (setCell(STYLES, style, latinCapital[1], cp, where)) continue;
  }

  const latinSmall = /^SMALL ([A-Z])$/.exec(tail);
  if (latinSmall !== null) {
    if (setCell(STYLES, style, latinSmall[1].toLowerCase(), cp, where)) continue;
  }

  const digit = /^DIGIT ([A-Z]+)$/.exec(tail);
  if (digit !== null) {
    const key = DIGIT_NAME_TO_KEY.get(digit[1]);
    if (key !== undefined && setCell(DIGIT_STYLES, style, key, cp, where)) continue;
  }

  const greekKey = GREEK_NAME_TO_KEY.get(tail);
  if (greekKey !== undefined && setCell(GREEK_STYLES, style, greekKey, cp, where)) {
    continue;
  }

  // 其余数学字母（斜体点无 i/j、digamma、nabla、偏导等）不在本表范围内。
}

// ---------------------------------------------------------------------------
// 校验：形状、空洞、码位
// ---------------------------------------------------------------------------

for (const style of STYLE_ORDER) {
  const holes = new Set(EXPECTED_HOLES[style] ?? '');
  for (const ch of LATIN_KEYS) {
    const cp = STYLES[style][ch];
    if (holes.has(ch)) {
      if (cp !== null) {
        throw new Error(`${style}.${ch} 应为空洞，但 UCD 中找到了码位`);
      }
    } else if (cp === null) {
      throw new Error(`${style}.${ch} 在 UCD 切片的数学字母块中缺少码位`);
    }
  }
  for (const ch of holes) {
    if (!LATIN_KEYS.includes(ch)) {
      throw new Error(`空洞表含非法字母：${style}.${ch}`);
    }
    if (LETTERLIKE[style]?.[ch] === undefined) {
      throw new Error(`空洞缺少回退码位：${style}.${ch}`);
    }
  }
  for (const ch of Object.keys(LETTERLIKE[style] ?? {})) {
    if (!holes.has(ch)) {
      throw new Error(`回退表多出非空洞字符：${style}.${ch}`);
    }
  }
}

for (const style of GREEK_STYLE_ORDER) {
  for (const key of GREEK_KEYS) {
    if (GREEK_STYLES[style][key] === null) {
      throw new Error(`希腊表缺少码位：${style}.${key}`);
    }
  }
}

for (const style of DIGIT_STYLE_ORDER) {
  for (const key of DIGIT_KEYS) {
    if (DIGIT_STYLES[style][key] === null) {
      throw new Error(`数字表缺少码位：${style}.${key}`);
    }
  }
}

// 所有非 null 单元格都必须能在 UCD 里找到名字，并且 NFC 稳定、不含禁用码位。
for (const style of STYLE_ORDER) {
  for (const ch of LATIN_KEYS) {
    const cp = STYLES[style][ch];
    if (cp !== null) assertUsable(byCp, cp, `STYLES.${style}.${ch}`);
  }
}
for (const style of GREEK_STYLE_ORDER) {
  for (const key of GREEK_KEYS) {
    assertUsable(byCp, GREEK_STYLES[style][key], `GREEK_STYLES.${style}.${key}`);
  }
}
for (const style of DIGIT_STYLE_ORDER) {
  for (const key of DIGIT_KEYS) {
    assertUsable(byCp, DIGIT_STYLES[style][key], `DIGIT_STYLES.${style}.${key}`);
  }
}
for (const [style, table] of Object.entries(LETTERLIKE)) {
  for (const [ch, cp] of Object.entries(table)) {
    assertUsable(byCp, cp, `LETTERLIKE.${style}.${ch}`);
  }
}

// ---------------------------------------------------------------------------
// 渲染 styles.js
// ---------------------------------------------------------------------------

function renderCellTable(table, indent) {
  return Object.entries(table)
    .map(([key, cp]) => {
      const value = cp === null ? 'null' : hex(cp);
      return `${indent}${keySource(key)}: ${value},`;
    })
    .join('\n');
}

function renderStyleTables(name, order, tables) {
  const chunks = order.map((style) => {
    return `  ${keySource(style)}: {\n${renderCellTable(tables[style], '    ')}\n  },`;
  });
  return `export const ${name} = {\n${chunks.join('\n')}\n};`;
}

function renderStylesFile() {
  const parts = [
    GENERATED_HEADER,
    '// 数据源：data/ucd-math-subset.txt（UnicodeData.txt 切片）。',
    '// 每格是码位（Number）或 null（该风格在 UCD 中的空洞）；不存在 undefined。',
    '',
    renderStyleTables('STYLES', STYLE_ORDER, STYLES),
    '',
    '// 希腊字母与变体符号：大写/小写字母名即键，变体用 *Symbol 键。',
    renderStyleTables('GREEK_STYLES', GREEK_STYLE_ORDER, GREEK_STYLES),
    '',
    '// 数字样式：键为 ASCII 数字字符。',
    renderStyleTables('DIGIT_STYLES', DIGIT_STYLE_ORDER, DIGIT_STYLES),
    '',
    '// 空洞回退表（Letterlike Symbols，契约 §5.4）。',
    '// ℑ U+2111、ℜ U+211C 虽记录在此，但按契约 §5.5 归属具名算子，',
    '// resolveStyle 不会返回它们。',
    'export const LETTERLIKE = {',
  ];

  const letterlikeChunks = Object.entries(LETTERLIKE).map(([style, table]) => {
    return `  ${style}: {\n${renderCellTable(table, '    ')}\n  },`;
  });
  parts.push(letterlikeChunks.join('\n'));
  parts.push('};');
  parts.push('');
  parts.push('// 契约 §5.5：这两个码位归属具名算子，不能当作字形回退。');
  parts.push('const OPERATOR_CODEPOINTS = new Set([0x2111, 0x211C]);');
  parts.push('');
  parts.push('function letterlikeFallback(style, ch) {');
  parts.push('  const table = LETTERLIKE[style];');
  parts.push('  if (table === undefined || !Object.hasOwn(table, ch)) return null;');
  parts.push('  const cp = table[ch];');
  parts.push('  return OPERATOR_CODEPOINTS.has(cp) ? null : cp;');
  parts.push('}');
  parts.push('');
  parts.push('// 查一个字符在指定风格下的码位；没有码位或风格不适用时返回 null。');
  parts.push('// 数字风格不可用时的 no-op 由编码层处理，本函数只报告码位。');
  parts.push('export function resolveStyle(ch, style) {');
  parts.push('  const latin = STYLES[style];');
  parts.push('  if (latin !== undefined && Object.hasOwn(latin, ch)) {');
  parts.push('    const cp = latin[ch];');
  parts.push('    return cp === null ? letterlikeFallback(style, ch) : cp;');
  parts.push('  }');
  parts.push('  const greek = GREEK_STYLES[style];');
  parts.push('  if (greek !== undefined && Object.hasOwn(greek, ch)) return greek[ch];');
  parts.push('  const digit = DIGIT_STYLES[style];');
  parts.push('  if (digit !== undefined && Object.hasOwn(digit, ch)) return digit[ch];');
  parts.push('  return null;');
  parts.push('}');
  parts.push('');

  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// 渲染 symbols.js
// ---------------------------------------------------------------------------

function renderSymbolsFile() {
  const parts = [
    GENERATED_HEADER,
    '// 数据源：data/ucd-math-subset.txt（UnicodeData.txt 切片）。',
    '// 每个条目是 { cp, name }，按码位升序；区块内只收录切片中存在的字符。',
    '// 本文件是符号清单，不是编码输出字母表。MISC_TECHNICAL 按 UCD 区块完整收录，',
    '// 其中 U+2329/U+232A 是 NFC 不稳定的弃用字符（canonical singleton），',
    '// 保留在清单里只作资料，编码层不得输出。',
    '',
  ];

  for (const [exportName, start, end] of SYMBOL_BLOCK_ORDER) {
    const entries = rows
      .filter(({ cp }) => cp >= start && cp <= end)
      .sort((a, b) => a.cp - b.cp);

    if (entries.length === 0) {
      throw new Error(`符号区块为空：${exportName}`);
    }

    parts.push(`// U+${hex(start).slice(2)}–U+${hex(end).slice(2)}`);
    parts.push(`export const ${exportName} = [`);
    for (const { cp, name } of entries) {
      // 符号清单按区块原样收录。U+2329/U+232A 是 NFC 不稳定的废弃字符，
      // 仍属于 UnicodeData 的该区块；编码层不应把它们放进输出。
      assertUsable(byCp, cp, `${exportName}.${name}`, { nfc: false });
      parts.push(`  { cp: ${hex(cp)}, name: ${JSON.stringify(name)} },`);
    }
    parts.push('];');
    parts.push('');
  }

  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// 读取并校验 data/operators.json
// ---------------------------------------------------------------------------

function loadOperators(byCp) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(OPERATORS_PATH, 'utf8'));
  } catch (error) {
    throw new Error(`读取 data/operators.json 失败：${error.message}`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('data/operators.json 的顶层必须是对象');
  }

  const operators = {};
  const entries = Object.entries(parsed);
  if (entries.length === 0) {
    throw new Error('data/operators.json 为空');
  }

  for (const [op, value] of entries) {
    if (!/^\\[A-Za-z]+$/.test(op)) {
      throw new Error(`operators.json 的键必须是带反斜杠的命令名：${JSON.stringify(op)}`);
    }
    if (typeof value !== 'string') {
      throw new Error(`operators.json 的 ${op} 值必须是字符串`);
    }
    const chars = [...value];
    if (chars.length !== 1) {
      throw new Error(`operators.json 的 ${op} 必须映射到单个 Unicode 字符，实际是 ${JSON.stringify(value)}`);
    }

    const ch = chars[0];
    const cp = ch.codePointAt(0);
    const name = byCp.get(cp);
    if (name === undefined) {
      throw new Error(`operators.json 的 ${op} 使用了 UCD 切片中没有名字的码位 U+${hex(cp).slice(2)}`);
    }
    if (FORBIDDEN_CODEPOINTS.has(cp)) {
      throw new Error(`operators.json 的 ${op} 使用了禁用码位 U+${hex(cp).slice(2)}`);
    }
    if (ch.normalize('NFC') !== ch) {
      throw new Error(`operators.json 的 ${op} 使用了非 NFC 稳定码位 U+${hex(cp).slice(2)}`);
    }

    operators[op] = cp;
  }

  return operators;
}

function renderOperatorsFile(operators) {
  const parts = [
    GENERATED_HEADER,
    '// 数据源：data/operators.json（命令 → Unicode 字符，取自 docs/04-可逆性契约.md §4.2）。',
    '// 每个值是单个码位（Number）；charOf() 返回字符或 null。',
    '',
    'export const OPERATORS = {',
  ];

  for (const op of Object.keys(operators).sort()) {
    parts.push(`  ${JSON.stringify(op)}: ${hex(operators[op])},`);
  }
  parts.push('};');
  parts.push('');
  parts.push('// 命令名（带反斜杠）→ 单个字符；未知命令返回 null。');
  parts.push('export function charOf(op) {');
  parts.push('  if (!Object.hasOwn(OPERATORS, op)) return null;');
  parts.push('  return String.fromCodePoint(OPERATORS[op]);');
  parts.push('}');
  parts.push('');

  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// 写出
// ---------------------------------------------------------------------------

const OPERATORS = loadOperators(byCp);

mkdirSync(TABLES_DIR, { recursive: true });
writeFileSync(STYLES_PATH, renderStylesFile(), 'utf8');
writeFileSync(SYMBOLS_PATH, renderSymbolsFile(), 'utf8');
writeFileSync(OPERATORS_OUT_PATH, renderOperatorsFile(OPERATORS), 'utf8');

console.log(`已生成 ${STYLES_PATH}`);
console.log(`已生成 ${SYMBOLS_PATH}`);
console.log(`已生成 ${OPERATORS_OUT_PATH}`);
