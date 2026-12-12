/**
 * 解码反向表：Unicode 码位 → 解码器需要的原子 / 上下标 / 运算符 / 重音。
 *
 * 权威来源：internal/00-施工计划.md §14.3。
 *   - 表在**模块加载时**从 tables 构建，构建即自检。
 *   - 同一个码位被两个来源认领 → 立刻抛错（库 bug），不允许后写覆盖前写。
 *   - 只收录 encode() 真能产出的格：9 个可达样式变体（roman 用 ASCII，不在表里）、
 *     可达的希腊与数字风格、Letterlike 空洞回退。
 *
 * 这张表不负责“什么码位可以出现在 text(…) 里”——那是解码器扫描阶段的事。
 */

import {
  CHAR_OUTPUT,
  COMBINING_MARK,
  ROOT_CHAR,
  SUBSCRIPT,
  SUPERSCRIPT,
} from './encode.js';
import { COMMANDS, FUNCTION_NAMES, GREEK_NAMES, getCommand } from './commands.js';
import {
  DIGIT_STYLES,
  GREEK_STYLES,
  STYLES,
  resolveStyle,
} from './tables/styles.js';
import { OPERATORS } from './tables/operators.js';

// ---------------------------------------------------------------------------
// 样式变体
// ---------------------------------------------------------------------------

/**
 * tables 里的风格键 → AST 的 style.variant。
 * 表里还有 boldScript / boldFraktur / sansItalic / sansBoldItalic 四种风格，
 * 但 encode 没有任何命令能选中它们，所以它们不在可达集合里。
 */
const TABLE_STYLE_TO_VARIANT = Object.freeze({
  bold: 'bold',
  italic: 'italic',
  boldItalic: 'boldItalic',
  script: 'script',
  doubleStruck: 'doubleStruck',
  fraktur: 'fraktur',
  sans: 'sans',
  monospace: 'mono',
});

/** 可达风格（source 键）。 */
const REACHABLE_LATIN_STYLES = Object.freeze(Object.keys(TABLE_STYLE_TO_VARIANT));

/** 希腊可达风格：encode 的变体映射只到 bold / italic / boldItalic。 */
const REACHABLE_GREEK_STYLES = Object.freeze(['bold', 'italic', 'boldItalic']);

/** 数字可达风格：italic/roman 等无表，等于 no-op。 */
const REACHABLE_DIGIT_STYLES = Object.freeze(['bold', 'doubleStruck', 'sans', 'monospace']);

/** AST style.variant → LaTeX 命令（toLatex 与自检共用）。 */
export const STYLE_COMMANDS = Object.freeze({
  bold: '\\mathbf',
  boldItalic: '\\boldsymbol',
  italic: '\\mathit',
  roman: '\\mathrm',
  script: '\\mathcal',
  doubleStruck: '\\mathbb',
  fraktur: '\\mathfrak',
  sans: '\\mathsf',
  mono: '\\mathtt',
});

/**
 * 重音回退函数名 → mark。与 encode.js 的 ACCENT_FALLBACK 互逆；
 * 值本身在模块尾部的 checkAccentFallbacks 里自检。
 */
const FALLBACK_NAME_TO_MARK = Object.freeze({
  vector: 'vec',
  hat: 'hat',
  bar: 'bar',
  tilde: 'tilde',
  dot: 'dot',
  overline: 'overline',
});

/** `text(…)` 的保留字。 */
export const TEXT_FUNC = 'text';

/** 解码器在 ASCII 字母串里认的保留字：函数 + 重音回退 + text。 */
export const FUNC_NAMES = Object.freeze(
  new Set([...FUNCTION_NAMES, ...Object.keys(FALLBACK_NAME_TO_MARK), TEXT_FUNC]),
);

// ---------------------------------------------------------------------------
// 构建期自检的基础设施
// ---------------------------------------------------------------------------

/** 一份反向表在构建期的“认领记录”，用于冲突报错。 */
class Claims {
  constructor(label) {
    this.label = label;
    this.byCp = new Map();
  }

  claim(cp, group, detail) {
    const previous = this.byCp.get(cp);
    if (previous !== undefined) {
      throw new Error(
        `反向表冲突（${this.label}）：U+${cp.toString(16).toUpperCase().padStart(4, '0')} ` +
          `被 “${previous.group}: ${previous.detail}” 与 “${group}: ${detail}” 同时认领；` +
          '同一码位只能有一个来源（§14.3）。',
      );
    }
    this.byCp.set(cp, { group, detail });
  }
}

const FORBIDDEN_CODEPOINTS = new Set([0x2126, 0x212a, 0x212b]);

function checkCodepoint(cp, label) {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) {
    throw new Error(`反向表自检：${label} 不是合法码位（${String(cp)}）`);
  }
  const ch = String.fromCodePoint(cp);
  if (ch.normalize('NFC') !== ch) {
    throw new Error(`反向表自检：${label} U+${cp.toString(16).toUpperCase()} 不是 NFC 稳定字符`);
  }
  if (FORBIDDEN_CODEPOINTS.has(cp)) {
    throw new Error(`反向表自检：${label} 使用了禁用码位 U+${cp.toString(16).toUpperCase()}`);
  }
}

// ---------------------------------------------------------------------------
// ATOM_BY_CP：数学字母 / 希腊 / 数字
// ---------------------------------------------------------------------------

/**
 * cp → { kind: 'letter'|'greek'|'digit', value, style }
 *   letter：value 是 ASCII 字母（用于构造 sym）
 *   greek ：value 是希腊名字（不带反斜杠）
 *   digit ：value 是 ASCII 数字字符
 */
function buildAtoms() {
  const table = new Map();
  const claims = new Claims('ATOM_BY_CP');

  const add = (cp, entry, source) => {
    checkCodepoint(cp, source);
    claims.claim(cp, 'ATOM_BY_CP', `${source} → ${entry.kind}:${entry.value} (${entry.style})`);
    table.set(cp, entry);
  };

  for (const styleKey of REACHABLE_LATIN_STYLES) {
    const variant = TABLE_STYLE_TO_VARIANT[styleKey];
    for (const ch of Object.keys(STYLES[styleKey])) {
      // resolveStyle 已包含 §5.5 的归属排除（fraktur I/R）与 Letterlike 回退。
      const effective = resolveStyle(ch, styleKey);
      if (effective === null) continue;
      add(effective, { kind: 'letter', value: ch, style: variant }, `STYLES.${styleKey}`);
    }
  }

  for (const styleKey of REACHABLE_GREEK_STYLES) {
    const variant = TABLE_STYLE_TO_VARIANT[styleKey];
    const row = GREEK_STYLES[styleKey];
    for (const name of GREEK_NAMES) {
      const cp = row[name];
      if (cp === undefined) continue;
      add(cp, { kind: 'greek', value: name, style: variant }, `GREEK_STYLES.${styleKey}`);
    }
  }

  for (const styleKey of REACHABLE_DIGIT_STYLES) {
    const variant = TABLE_STYLE_TO_VARIANT[styleKey];
    const row = DIGIT_STYLES[styleKey];
    for (const [ch, cp] of Object.entries(row)) {
      add(cp, { kind: 'digit', value: ch, style: variant }, `DIGIT_STYLES.${styleKey}`);
    }
  }

  return table;
}

// ---------------------------------------------------------------------------
// SUP_BY_CP / SUB_BY_CP
// ---------------------------------------------------------------------------

/** 上标字符表里 '-' 与 '−' 同值；反向时统一成 ASCII '-'。 */
const ASCII_ALIAS = Object.freeze({ '−': '-', '＋': '+' });

function buildScriptTable(source, label) {
  const table = new Map();
  const pending = new Map();

  for (const [key, ch] of Object.entries(source)) {
    const cp = ch.codePointAt(0);
    const decoded = ASCII_ALIAS[key] ?? key;
    const previous = pending.get(cp);
    if (previous !== undefined) {
      if (previous !== decoded) {
        throw new Error(
          `反向表冲突（${label}）：U+${cp.toString(16).toUpperCase()} 同时解成 ` +
            `'${previous}' 与 '${decoded}'`,
        );
      }
      continue;
    }
    pending.set(cp, decoded);
  }

  for (const [cp, decoded] of pending) {
    checkCodepoint(cp, label);
    table.set(cp, decoded);
  }
  return table;
}

// ---------------------------------------------------------------------------
// OP_BY_CP / CHAR_OP_BY_CP / ROOT_BY_CP / ACCENT_BY_CP
// ---------------------------------------------------------------------------

function buildOperators() {
  const table = new Map();
  const claims = new Claims('OP_BY_CP');
  for (const [command, cp] of Object.entries(OPERATORS)) {
    checkCodepoint(cp, `OPERATORS.${command}`);
    const info = getCommand(command.slice(1));
    if (info === null) {
      throw new Error(`反向表自检：${command} 不在 commands.js 的命令表里`);
    }
    claims.claim(cp, 'OP_BY_CP', command);
    table.set(cp, command);
  }
  return table;
}

function buildCharOperators() {
  // CHAR_OUTPUT: '-' → '−'，其余同形；反向统一回 AST 的字符 op。
  const table = new Map();
  for (const [, ch] of Object.entries(CHAR_OUTPUT)) {
    const cp = ch.codePointAt(0);
    if (cp === 0x2212) {
      table.set(cp, '-');
      continue;
    }
    if (ch.length === 1 && '+-=<>'.includes(ch)) {
      table.set(cp, ch);
    }
  }
  return table;
}

function buildRoots() {
  const table = new Map();
  for (const [index, cp] of Object.entries(ROOT_CHAR)) {
    table.set(cp, index === '2' ? null : Number(index));
  }
  return table;
}

function buildAccents() {
  const table = new Map();
  for (const [mark, cp] of Object.entries(COMBINING_MARK)) {
    checkCodepoint(cp, `COMBINING_MARK.${mark}`);
    table.set(cp, mark);
  }
  return table;
}

// ---------------------------------------------------------------------------
// 模块加载时构建 + 自检
// ---------------------------------------------------------------------------

export const ATOM_BY_CP = buildAtoms();
export const SUP_BY_CP = buildScriptTable(SUPERSCRIPT, 'SUP_BY_CP');
export const SUB_BY_CP = buildScriptTable(SUBSCRIPT, 'SUB_BY_CP');
export const OP_BY_CP = buildOperators();
export const CHAR_OP_BY_CP = buildCharOperators();
export const ROOT_BY_CP = buildRoots();
export const ACCENT_BY_CP = buildAccents();

/** 反向表来源名（供冲突报错与测试核对）。 */
export const TABLE_NAMES = Object.freeze([
  'ATOM_BY_CP',
  'SUP_BY_CP',
  'SUB_BY_CP',
  'OP_BY_CP',
  'CHAR_OP_BY_CP',
  'ROOT_BY_CP',
  'ACCENT_BY_CP',
]);

// 跨表冲突检查：同一个码位不能既当字母又当运算符……（0x221A 为 ROOT 与 OP
// 的同一语义，单独放行）。
function checkCrossTableConflicts() {
  const owner = new Map();
  const claim = (cp, name) => {
    const previous = owner.get(cp);
    if (previous !== undefined) {
      const sameSqrt = (previous === 'OP_BY_CP' || previous === 'ROOT_BY_CP') &&
        (name === 'OP_BY_CP' || name === 'ROOT_BY_CP') &&
        cp === 0x221a;
      if (sameSqrt) return;
      throw new Error(
        `反向表冲突：U+${cp.toString(16).toUpperCase()} 同时出现在 ${previous} 与 ${name}`,
      );
    }
    owner.set(cp, name);
  };

  const sources = [
    [ATOM_BY_CP, 'ATOM_BY_CP'],
    [SUP_BY_CP, 'SUP_BY_CP'],
    [SUB_BY_CP, 'SUB_BY_CP'],
    [OP_BY_CP, 'OP_BY_CP'],
    [CHAR_OP_BY_CP, 'CHAR_OP_BY_CP'],
    [ROOT_BY_CP, 'ROOT_BY_CP'],
    [ACCENT_BY_CP, 'ACCENT_BY_CP'],
  ];
  for (const [table, name] of sources) {
    for (const cp of table.keys()) claim(cp, name);
  }
}

// 重音回退名 ↔ mark 自检：与 encode 的 COMBINING_MARK 一一对应。
function checkAccentFallbacks() {
  for (const [name, mark] of Object.entries(FALLBACK_NAME_TO_MARK)) {
    if (!Object.hasOwn(COMBINING_MARK, mark)) {
      throw new Error(`反向表自检：重音回退 ${name} 的 mark '${mark}' 不在 COMBINING_MARK 里`);
    }
  }
  if (Object.keys(FALLBACK_NAME_TO_MARK).length !== Object.keys(COMBINING_MARK).length) {
    throw new Error('反向表自检：重音回退名与 COMBINING_MARK 数量不一致');
  }
  for (const variant of Object.keys(STYLE_COMMANDS)) {
    if (variant !== 'italic' && !Object.hasOwn(COMMANDS, STYLE_COMMANDS[variant].slice(1))) {
      throw new Error(`反向表自检：样式变体 '${variant}' 没有对应命令`);
    }
  }
}

checkCrossTableConflicts();
checkAccentFallbacks();

/** 已构建表的规模，测试用来钉住字母表没有被意外缩水。 */
export const TABLE_SIZES = Object.freeze({
  atoms: ATOM_BY_CP.size,
  sup: SUP_BY_CP.size,
  sub: SUB_BY_CP.size,
  operators: OP_BY_CP.size,
  charOperators: CHAR_OP_BY_CP.size,
  roots: ROOT_BY_CP.size,
  accents: ACCENT_BY_CP.size,
});

/** 重音回退名 → mark（扫描器识别 `vector(…)` 等）。 */
export function accentMarkOfName(name) {
  return Object.hasOwn(FALLBACK_NAME_TO_MARK, name) ? FALLBACK_NAME_TO_MARK[name] : null;
}
