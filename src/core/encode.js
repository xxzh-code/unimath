/**
 * M2 编码器：LaTeX 子集 AST → Unicode 文本。
 *
 * 接口与节点分派以 internal/00-施工计划.md §12 为准；语义以
 * docs/04-可逆性契约.md §4.2、§5、§6、§9、§15 为准。
 *
 * 设计要点：
 *   - `encode()` 永远返回结果对象，不抛异常（parse 的 ParseError 在这里转成
 *     { ok:false, error, at, message }）。
 *   - 默认样式是数学斜体；样式栈只影响字母与数字。
 *   - 括号是序列化的一部分：同一张优先级表同时服务左右两侧，保证输出可回读。
 *   - 有损档（lossy）的命令在解析前按 04 §4.5 的表剥离并记 warning；
 *     strict 档不剥离，仍由 parse() 报 UNSUPPORTED_COMMAND。
 */

import { parse } from './parse.js';
import { getSpan } from './ast.js';
import { ParseError } from './errors.js';
import {
  CHAR_OPERATORS,
  COMMANDS,
  FUNCTION_NAMES,
  NAMED_ENVIRONMENTS,
  NAMED_NAMES,
  PRECEDENCE,
} from './commands.js';
import { charOf, OPERATORS } from './tables/operators.js';
import {
  DIGIT_STYLES,
  GREEK_STYLES,
  LETTERLIKE,
  STYLES,
  resolveStyle,
} from './tables/styles.js';
// M4：视觉档案的入口。visual.js 只读取本模块已导出的辅助件，不反向改行为。
import { visualEncode } from './visual.js';

// ---------------------------------------------------------------------------
// 配置与常量
// ---------------------------------------------------------------------------

/** 优先级（低 → 高）。与 04 §6.1 一致。 */
const PREC = Object.freeze({
  RELATION: 1,
  ADDITIVE: 2,
  MULTIPLICATIVE: 3,
  IMPLICIT: 4,
  UNARY: 5,
  SCRIPT: 6,
  ATOM: 7,
});

const PREC_BY_NAME = Object.freeze({
  [PRECEDENCE.RELATION]: PREC.RELATION,
  [PRECEDENCE.ADDITIVE]: PREC.ADDITIVE,
  [PRECEDENCE.MULTIPLICATIVE]: PREC.MULTIPLICATIVE,
});

/** 字符运算符的输出（04 §4.2 的映射列；它们不是命令，所以不在 operators.json）。 */
const CHAR_OUTPUT = Object.freeze({
  '+': '+',
  '-': '−',
  '=': '=',
  '<': '<',
  '>': '>',
});

/** 显式定界符：源命令 → 输出字符。 */
const DELIMITER_OUTPUT = Object.freeze({
  '(': '(',
  ')': ')',
  '[': '[',
  ']': ']',
  '\\{': '{',
  '\\}': '}',
});

/** 样式 variant → tables 里的风格键。 */
const VARIANT_TO_STYLE = Object.freeze({
  bold: 'bold',
  boldItalic: 'boldItalic',
  italic: 'italic',
  roman: 'roman',
  script: 'script',
  doubleStruck: 'doubleStruck',
  fraktur: 'fraktur',
  sans: 'sans',
  mono: 'monospace',
});

/** 组合重音（04 §6.5）。 */
const COMBINING_MARK = Object.freeze({
  vec: 0x20d7, // COMBINING RIGHT ARROW ABOVE
  hat: 0x0302, // COMBINING CIRCUMFLEX ACCENT
  bar: 0x0304, // COMBINING MACRON
  tilde: 0x0303, // COMBINING TILDE
  dot: 0x0307, // COMBINING DOT ABOVE
  overline: 0x0305, // COMBINING OVERLINE
});

/** 重音回退函数名（04 §6.4 / §12.4）。 */
const ACCENT_FALLBACK = Object.freeze({
  vec: 'vector',
  hat: 'hat',
  bar: 'bar',
  tilde: 'tilde',
  dot: 'dot',
  overline: 'overline',
});

/** 根式：index 为 2/3/4 时用现成字符，其余换幂。 */
const ROOT_CHAR = Object.freeze({
  2: 0x221a, // √
  3: 0x221b, // ∛
  4: 0x221c, // ∜
});

/** 上标字符表（04 §6.3：数字、+ − = ( ) 与有字形的小写字母）。 */
const SUPERSCRIPT = Object.freeze({
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '−': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  a: 'ᵃ',
  b: 'ᵇ',
  c: 'ᶜ',
  d: 'ᵈ',
  e: 'ᵉ',
  f: 'ᶠ',
  g: 'ᵍ',
  h: 'ʰ',
  i: 'ⁱ',
  j: 'ʲ',
  k: 'ᵏ',
  l: 'ˡ',
  m: 'ᵐ',
  n: 'ⁿ',
  o: 'ᵒ',
  p: 'ᵖ',
  r: 'ʳ',
  s: 'ˢ',
  t: 'ᵗ',
  u: 'ᵘ',
  v: 'ᵛ',
  w: 'ʷ',
  x: 'ˣ',
  y: 'ʸ',
  z: 'ᶻ',
});

/** 下标字符表。 */
const SUBSCRIPT = Object.freeze({
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '−': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  a: 'ₐ',
  e: 'ₑ',
  h: 'ₕ',
  i: 'ᵢ',
  j: 'ⱼ',
  k: 'ₖ',
  l: 'ₗ',
  m: 'ₘ',
  n: 'ₙ',
  o: 'ₒ',
  p: 'ₚ',
  r: 'ᵣ',
  s: 'ₛ',
  t: 'ₜ',
  u: 'ᵤ',
  v: 'ᵥ',
  x: 'ₓ',
});

/** 函数名、回退名与命名结构名都是保留字（04 §4.4 / §6.4 / §17.4）。 */
const RESERVED_WORDS = new Set([
  ...FUNCTION_NAMES,
  ...NAMED_NAMES,
  'vector',
  'overline',
  'underline',
  'hat',
  'bar',
  'tilde',
  'dot',
]);

const CONSTANT_SYMBOLS = new Set([
  'infty',
  'partial',
  'nabla',
  'angle',
  'cdots',
  'ldots',
  'emptyset',
]);

const FORBIDDEN_CODEPOINTS = new Set([0x2126, 0x212a, 0x212b]);

/** 序列化期间保护 ASCII 保留字的内部标记，最终输出会全部剥掉。 */
const MARK_FUNC_OPEN = '\uE000';
const MARK_FUNC_CLOSE = '\uE001';
const MARK_TEXT_OPEN = '\uE002';
const MARK_TEXT_CLOSE = '\uE003';

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------

class EncodeError extends Error {
  constructor(code, at, message) {
    super(message);
    this.name = 'EncodeError';
    this.code = code;
    this.at = [at[0], at[1]];
    this.message = message;
  }
}

// ---------------------------------------------------------------------------
// 有损档：按 04 §4.5 剥离命令
// ---------------------------------------------------------------------------

/**
 * 宽松层命令表。
 *   args: 需要吃掉的 {…} 参数个数；
 *   keep: 第几个参数是被着色/装饰的内容（要保留），null 表示整个命令连同参数丢弃；
 *   what: warning 里的“丢了什么”。
 */
const LOSSY_COMMANDS = new Map([
  ['color', { args: 1, keep: null, what: (args) => `颜色 ${args[0]}` }],
  ['textcolor', { args: 2, keep: 1, what: (args) => `颜色 ${args[0]}` }],
  ['tag', { args: 1, keep: null, what: (args) => `编号 ${args[0]}` }],
  ['label', { args: 1, keep: null, what: (args) => `锚点 ${args[0]}` }],
  ['phantom', { args: 1, keep: null, what: (args) => `占位 ${args[0]}` }],
  ['hphantom', { args: 1, keep: null, what: (args) => `占位 ${args[0]}` }],
  ['vphantom', { args: 1, keep: null, what: (args) => `占位 ${args[0]}` }],
  ['vspace', { args: 1, keep: null, what: (args) => `间距 ${args[0]}` }],
  ['hspace', { args: 1, keep: null, what: (args) => `间距 ${args[0]}` }],
  ['mspace', { args: 1, keep: null, what: (args) => `间距 ${args[0]}` }],
  ['displaystyle', { args: 0, keep: null, what: () => '版式 \\displaystyle' }],
  ['textstyle', { args: 0, keep: null, what: () => '版式 \\textstyle' }],
  ['big', { args: 0, keep: null, what: () => '括号尺寸 \\big' }],
  ['Big', { args: 0, keep: null, what: () => '括号尺寸 \\Big' }],
  ['bigg', { args: 0, keep: null, what: () => '括号尺寸 \\bigg' }],
  ['Bigg', { args: 0, keep: null, what: () => '括号尺寸 \\Bigg' }],
  ['bigl', { args: 0, keep: null, what: () => '括号尺寸 \\bigl' }],
  ['bigr', { args: 0, keep: null, what: () => '括号尺寸 \\bigr' }],
  ['Bigl', { args: 0, keep: null, what: () => '括号尺寸 \\Bigl' }],
  ['Bigr', { args: 0, keep: null, what: () => '括号尺寸 \\Bigr' }],
  ['biggl', { args: 0, keep: null, what: () => '括号尺寸 \\biggl' }],
  ['biggr', { args: 0, keep: null, what: () => '括号尺寸 \\biggr' }],
  ['Biggl', { args: 0, keep: null, what: () => '括号尺寸 \\Biggl' }],
  ['Biggr', { args: 0, keep: null, what: () => '括号尺寸 \\Biggr' }],
]);

const isAsciiLetter = (ch) => (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';

/**
 * 从 `start` 处的 `{` 读到配对的 `}`，返回结束下标（含 `}`）与内部文本；
 * 不配对返回 null。
 */
function readBracedGroup(source, start) {
  if (source[start] !== '{') return null;
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return { text: source.slice(start + 1, i), start: start + 1, end: i + 1 };
      }
    }
  }
  return null;
}

/**
 * 剥离宽松层命令。`baseOffset` 用于让递归处理保留参数时 warning 的位置仍指向原串。
 * `\text{…}` 的内容是字面量，原样跳过，不改写。
 */
function stripLossyRange(source, baseOffset, warnings, depth = 0) {
  const parts = [];
  const origins = [];

  // 每个保留字符都记下它在原串里的位置；origins 与输出串等长。
  const pushText = (text, originStart) => {
    for (let k = 0; k < text.length; k += 1) {
      parts.push(text[k]);
      origins.push(originStart + k);
    }
  };

  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    if (ch !== '\\') {
      pushText(ch, baseOffset + i);
      i += 1;
      continue;
    }

    const start = i;
    let j = i + 1;
    if (j >= source.length) {
      pushText(ch, baseOffset + i);
      i = j;
      break;
    }
    if (!isAsciiLetter(source[j])) {
      pushText(source.slice(i, j + 1), baseOffset + i);
      i = j + 1;
      continue;
    }
    while (j < source.length && isAsciiLetter(source[j])) j += 1;
    const name = source.slice(start + 1, j);

    if (name === 'text') {
      let k = j;
      while (k < source.length && isSpace(source[k])) k += 1;
      const group = readBracedGroup(source, k);
      if (group === null) {
        pushText(source.slice(start, j), baseOffset + start);
        i = j;
        continue;
      }
      pushText(source.slice(start, group.end), baseOffset + start);
      i = group.end;
      continue;
    }

    const spec = LOSSY_COMMANDS.get(name);
    if (spec === undefined) {
      pushText(source.slice(start, j), baseOffset + start);
      i = j;
      continue;
    }

    // 读取必需的 {…} 参数；读不全就放弃剥离，交给 parse 报错。
    let pos = j;
    const args = [];
    let complete = true;
    for (let a = 0; a < spec.args; a += 1) {
      let k = pos;
      while (k < source.length && isSpace(source[k])) k += 1;
      const group = readBracedGroup(source, k);
      if (group === null) {
        complete = false;
        break;
      }
      args.push(group);
      pos = group.end;
    }

    if (!complete) {
      pushText(source.slice(start, j), baseOffset + start);
      i = j;
      continue;
    }

    const texts = args.map((group) => group.text);
    const what = spec.what(texts);
    // 丢掉的内容在输出串里没有位置，warning 直接用原串坐标。
    warnings.push({
      kind: 'DROPPED',
      what,
      at: [baseOffset + start, baseOffset + pos],
      message: `宽松档丢弃了${what}；该信息在 Unicode 输出中无痕。`,
    });

    if (spec.keep !== null) {
      const kept = args[spec.keep];
      if (depth < 200) {
        const inner = stripLossyRange(kept.text, baseOffset + kept.start, warnings, depth + 1);
        parts.push(...inner.source);
        origins.push(...inner.origins);
      } else {
        pushText(kept.text, baseOffset + kept.start);
      }
    }

    i = pos;
  }

  return { source: parts.join(''), origins };
}

/**
 * 把剥离后串里的 [start,end) 映射回原串。
 * `origins[i]` 是剥离后第 i 个字符在原串里的下标。
 */
function mapParseRange(at, origins, originalLength) {
  const start = at[0] < origins.length ? origins[at[0]] : originalLength;
  if (at[1] <= at[0]) return [start, start];
  const end = at[1] >= origins.length ? originalLength : origins[at[1] - 1] + 1;
  return [start, Math.max(start, end)];
}

// ---------------------------------------------------------------------------
// 输出字母表
// ---------------------------------------------------------------------------

function buildAllowedCodepoints() {
  const allowed = new Set();

  const addTable = (table) => {
    for (const row of Object.values(table)) {
      for (const cp of Object.values(row)) {
        if (typeof cp === 'number') allowed.add(cp);
      }
    }
  };

  addTable(STYLES);
  addTable(GREEK_STYLES);
  addTable(DIGIT_STYLES);

  // 空洞回退码位。ℑ/ℜ 按 04 §5.5 归属具名算子，本库不编码 \Im/\Re，也不输出它们。
  for (const row of Object.values(LETTERLIKE)) {
    for (const cp of Object.values(row)) {
      if (cp !== 0x2111 && cp !== 0x211c) allowed.add(cp);
    }
  }

  for (const cp of Object.values(OPERATORS)) allowed.add(cp);

  // ASCII 字母数字、定界符、结构符，以及 \text{…} 的字面内容。
  for (let cp = 0x20; cp <= 0x7e; cp += 1) allowed.add(cp);

  for (const value of Object.values(SUPERSCRIPT)) {
    allowed.add(value.codePointAt(0));
  }
  for (const value of Object.values(SUBSCRIPT)) {
    allowed.add(value.codePointAt(0));
  }

  for (const cp of Object.values(COMBINING_MARK)) allowed.add(cp);
  for (const cp of Object.values(ROOT_CHAR)) allowed.add(cp);
  for (const value of Object.values(CHAR_OUTPUT)) {
    allowed.add(value.codePointAt(0));
  }

  return allowed;
}

const ALLOWED_CODEPOINTS = buildAllowedCodepoints();

/**
 * 输出自检（04 §6.8 / 施工计划 §12.7）。
 * 通过返回 true；失败返回 false。
 * 需要失败细节时用 `alphabetViolation()`。
 */
export function checkAlphabet(text) {
  return alphabetViolation(text) === null;
}

/**
 * 与 checkAlphabet 相同的检查，但返回第一处问题的细节：
 * { error, index, codepoint, message }，通过时返回 null。
 */
export function alphabetViolation(text) {
  if (typeof text !== 'string') {
    return { error: 'AMBIGUOUS', index: 0, codepoint: null, message: '输出必须是字符串' };
  }
  if (text.normalize('NFC') !== text) {
    const index = firstNfcUnstableIndex(text);
    return {
      error: 'AMBIGUOUS',
      index,
      codepoint: text.codePointAt(index) ?? null,
      message: `输出不是 NFC 稳定串，位置 ${index}`,
    };
  }

  let index = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (FORBIDDEN_CODEPOINTS.has(cp)) {
      return {
        error: 'AMBIGUOUS',
        index,
        codepoint: cp,
        message: `输出含禁用码位 U+${cp.toString(16).toUpperCase()}`,
      };
    }
    if (!ALLOWED_CODEPOINTS.has(cp)) {
      return {
        error: 'AMBIGUOUS',
        index,
        codepoint: cp,
        message: `输出含字母表外码位 U+${cp.toString(16).toUpperCase()}`,
      };
    }
    index += ch.length;
  }

  return null;
}

function firstNfcUnstableIndex(text) {
  for (let i = 0; i < text.length; i += 1) {
    const prefix = text.slice(0, i + 1);
    if (prefix.normalize('NFC') !== prefix) return i;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// 序列化辅助
// ---------------------------------------------------------------------------

function fail(code, at, message) {
  throw new EncodeError(code, at, message);
}

/**
 * 序列化期错误的 `at`：有 span 的节点用它，否则用 [0, 0] 哨兵，
 * 由 encode() 入口回退成整式范围 `[0, source.length]`。
 */
function nodeAt(node) {
  return getSpan(node) ?? [0, 0];
}

function operatorChar(op) {
  const direct = charOf(op);
  if (direct !== null) return direct;
  if (Object.hasOwn(CHAR_OUTPUT, op)) return CHAR_OUTPUT[op];
  return null;
}

function binaryPrecedence(op) {
  if (op === '*') return PREC.IMPLICIT;
  if (Object.hasOwn(CHAR_OPERATORS, op)) {
    return PREC_BY_NAME[CHAR_OPERATORS[op].precedence] ?? null;
  }
  const name = op.startsWith('\\') ? op.slice(1) : op;
  const info = COMMANDS[name];
  if (info !== undefined && info.kind === 'binary') {
    return PREC_BY_NAME[info.precedence] ?? null;
  }
  return null;
}

/** 去掉透明的 style 包装，便于判断“实际”节点种类。 */
function unwrapStyle(node) {
  let current = node;
  while (current.type === 'style' && current.body.length === 1) {
    current = current.body[0];
  }
  return current;
}

function rowPrecedence(body) {
  if (body.length === 0) return PREC.ATOM;
  if (body.length === 1) return nodePrecedence(body[0]);
  return PREC.IMPLICIT;
}

function nodePrecedence(node) {
  switch (node.type) {
    case 'num':
    case 'sym':
    case 'text':
    case 'group':
    case 'accent':
      return PREC.ATOM;
    case 'script':
      return PREC.SCRIPT;
    case 'unary':
    case 'sqrt':
    case 'nary':
    case 'func':
      return PREC.UNARY;
    case 'frac':
      return PREC.MULTIPLICATIVE;
    case 'binary':
      return binaryPrecedence(node.op) ?? PREC.RELATION;
    case 'style':
      return rowPrecedence(node.body);
    default:
      return PREC.ATOM;
  }
}

function withCtx(ctx, patch) {
  return { ...ctx, ...patch };
}

function serializeRow(nodes, ctx) {
  let out = '';
  for (const node of nodes) out += serialize(node, ctx);
  return out;
}

/**
 * 04 §6.2 规则 4 的“原子”：sym / num / group / sqrt / script。
 * script 的底数只可能是 func 或其它原子（parse 的 primary），所以 script 整类放行。
 * 其余（binary、unary、frac、nary、accent、style、func、text…）一律视为复合。
 */
function isAtomicArgument(node) {
  switch (node.type) {
    case 'sym':
    case 'num':
    case 'group':
    case 'sqrt':
    case 'script':
      return true;
    default:
      return false;
  }
}

/** 函数参数 / nary 体的输出：单个原子直接跟，复合加括号。 */
function argumentText(nodes, ctx, single = nodes.length === 1 ? nodes[0] : null) {
  const text = serializeRow(nodes, ctx);
  if (single !== null && nodes.length === 1 && isAtomicArgument(single)) return text;
  return `(${text})`;
}

function serializeOperand(node, parentPrec, side, ctx) {
  const text = serialize(node, ctx);
  const childPrec = nodePrecedence(node);
  const limit = side === 'right' ? parentPrec + 1 : parentPrec;
  return childPrec < limit ? `(${text})` : text;
}

/**
 * 剥掉内部标记，并在同一次扫描里检查 04 §6.4 / §4.4：
 * ASCII 连续字母段不能意外拼出函数名或回退保留字。
 *
 * 函数名、回退调用和 text(…) 的内容在序列化时被标记包住；这些位置的
 * 字母段允许与保留字同形（它们本来就是保留字/字面量）。其余位置只要
 * 出现保留字（包括被更长字母段包含）就报 AMBIGUOUS。
 */
function finalizeOutput(annotated) {
  // 统一按码位索引：数学字母是代理对，若这里用 UTF-16 下标，
  // shielded 与字母段扫描会错位。
  const chars = [];
  const shielded = [];
  let funcDepth = 0;
  let textDepth = 0;

  for (const ch of annotated) {
    if (ch === MARK_FUNC_OPEN) {
      funcDepth += 1;
      continue;
    }
    if (ch === MARK_FUNC_CLOSE) {
      funcDepth = Math.max(0, funcDepth - 1);
      continue;
    }
    if (ch === MARK_TEXT_OPEN) {
      textDepth += 1;
      continue;
    }
    if (ch === MARK_TEXT_CLOSE) {
      textDepth = Math.max(0, textDepth - 1);
      continue;
    }
    chars.push(ch);
    shielded.push(funcDepth > 0 || textDepth > 0);
  }

  for (let start = 0; start < chars.length; ) {
    if (!isAsciiLetter(chars[start])) {
      start += 1;
      continue;
    }
    let end = start;
    while (end < chars.length && isAsciiLetter(chars[end])) end += 1;
    const run = chars.slice(start, end).join('');

    let allShielded = true;
    for (let k = start; k < end; k += 1) {
      if (!shielded[k]) {
        allShielded = false;
        break;
      }
    }

    if (!allShielded) {
      const clash = RESERVED_WORDS.has(run)
        ? run
        : [...RESERVED_WORDS].find((word) => run.includes(word));
      if (clash !== undefined) {
        fail(
          'AMBIGUOUS',
          [0, 0],
          `ASCII 字母段 '${run}' 会拼出保留字 '${clash}'；请改写来源（例如拆开连续的 \\mathrm 字母）`,
        );
      }
    }

    start = end;
  }

  return chars.join('');
}

// ---------------------------------------------------------------------------
// 节点分派
// ---------------------------------------------------------------------------

function serialize(node, ctx) {
  switch (node.type) {
    case 'num':
      return serializeNum(node, ctx);
    case 'sym':
      return serializeSym(node, ctx);
    case 'binary':
      return serializeBinary(node, ctx);
    case 'unary':
      return serializeUnary(node, ctx);
    case 'group':
      return serializeGroup(node, ctx);
    case 'script':
      return serializeScript(node, ctx);
    case 'frac':
      return serializeFrac(node, ctx);
    case 'sqrt':
      return serializeSqrt(node, ctx);
    case 'nary':
      return serializeNary(node, ctx);
    case 'accent':
      return serializeAccent(node, ctx);
    case 'style':
      return serializeStyle(node, ctx);
    case 'func':
      return serializeFunc(node, ctx);
    case 'text':
      return serializeTextNode(node);
    case 'named':
      return serializeNamed(node, ctx);
    default:
      fail('UNSUPPORTED_COMMAND', [0, 0], `未知节点类型 '${String(node.type)}'`);
  }
  return '';
}

function serializeNum(node, ctx) {
  const table = DIGIT_STYLES[ctx.style];
  if (table === undefined) return node.value;
  let out = '';
  for (const ch of node.value) out += String.fromCodePoint(table[ch]);
  return out;
}

function serializeSym(node, ctx) {
  const { name } = node;

  if (Object.hasOwn(GREEK_STYLES.italic, name)) {
    const cp = resolveStyle(name, ctx.style);
    if (cp === null) {
      fail(
        'STYLE_UNAVAILABLE',
        nodeAt(node),
        `风格 ${ctx.style} 没有希腊字母 \\${name} 的码位；最接近的可得写法是默认斜体 \\${name}`,
      );
    }
    return String.fromCodePoint(cp);
  }

  if (name.length === 1 && /[A-Za-z]/.test(name)) {
    if (ctx.style === 'roman') return name;
    const cp = resolveStyle(name, ctx.style);
    if (cp === null) {
      fail(
        'STYLE_UNAVAILABLE',
        nodeAt(node),
        `风格 ${ctx.style} 没有字母 '${name}' 的码位（§5.5 的归属冲突或风格不适用）`,
      );
    }
    return String.fromCodePoint(cp);
  }

  if (CONSTANT_SYMBOLS.has(name)) {
    const ch = operatorChar(`\\${name}`);
    if (ch === null) {
      fail('UNSUPPORTED_COMMAND', [0, 0], `常数 \\${name} 没有字符映射`);
    }
    return ch;
  }

  fail('UNSUPPORTED_COMMAND', [0, 0], `未知符号 '${name}'`);
  return '';
}

function serializeBinary(node, ctx) {
  const prec = binaryPrecedence(node.op);
  if (prec === null) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `未知二元运算符 '${node.op}'`);
  }

  const left = serializeOperand(node.left, prec, 'left', ctx);
  const right = serializeOperand(node.right, prec, 'right', ctx);

  // 并置后左右两段若以数字相接，会被读回一个数字串（E3 必破），必须拒绝。
  if (node.op === '*' && /[0-9]$/.test(left) && /^[0-9]/.test(right)) {
    fail(
      'NOT_ENCODABLE',
      [0, 0],
      '相邻数字无法区分：并置后会被读回一个数字串（如 89·80 变成 8980）；请改用显式乘法或用括号分组',
    );
  }

  if (node.op === '*') return left + right;

  const ch = operatorChar(node.op);
  if (ch === null) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `二元运算符 '${node.op}' 没有字符映射`);
  }
  return left + ch + right;
}

function serializeUnary(node, ctx) {
  const ch = operatorChar(node.op);
  if (ch === null) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `未知一元运算符 '${node.op}'`);
  }
  const text = serialize(node.arg, ctx);
  const needs = nodePrecedence(node.arg) < PREC.UNARY;
  return ch + (needs ? `(${text})` : text);
}

function serializeGroup(node, ctx) {
  const open = DELIMITER_OUTPUT[node.open];
  const close = DELIMITER_OUTPUT[node.close];
  if (open === undefined || close === undefined) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `未知定界符 '${node.open}' / '${node.close}'`);
  }
  return open + serializeRow(node.body, ctx) + close;
}

function serializeScript(node, ctx) {
  // 契约 §6.4「函数上标」：script 的底数是 func 时，上下标属于函数名，
  // 输出 name + 上下标 + 一个空格 + 参数（§16.3）。
  const funcBase = funcScriptBase(node.base);
  if (funcBase !== null) {
    return serializeFunctionScript(funcBase, node.sub, node.sup, ctx);
  }

  const base = serializeScriptBase(node.base, ctx);
  const sub = node.sub === null ? '' : scriptContent(node.sub, 'sub', ctx);
  const sup = node.sup === null ? '' : scriptContent(node.sup, 'sup', ctx);
  return base + sub + sup;
}

/**
 * 剥掉只包住 func 的透明样式。样式归一可能把参数的样式上移到 func 上；
 * 函数名是 ASCII 正体，样式只对参数可见，所以这里仍然按函数上标输出。
 */
function funcScriptBase(node) {
  let current = node;
  let variant = null;
  while (current.type === 'style' && current.body.length === 1) {
    variant = current.variant;
    current = current.body[0];
  }
  return current.type === 'func' ? { funcNode: current, variant } : null;
}

/** 函数上标：标记只包住函数名，参数仍按 argumentText 的规则处理。 */
function serializeFunctionScript(funcBase, sub, sup, ctx) {
  const { funcNode, variant } = funcBase;
  const subText = sub === null ? '' : scriptContent(sub, 'sub', ctx);
  const supText = sup === null ? '' : scriptContent(sup, 'sup', ctx);
  const argCtx = variant === null
    ? ctx
    : withCtx(ctx, { style: VARIANT_TO_STYLE[variant] ?? ctx.style });
  const arg = argumentText([funcNode.arg], argCtx, funcNode.arg);
  return `${MARK_FUNC_OPEN}${funcNode.name}${MARK_FUNC_CLOSE}${subText}${supText} ${arg}`;
}

function serializeScriptBase(node, ctx) {
  const text = serialize(node, ctx);
  const needs = scriptBaseNeedsParens(node);
  return needs ? `(${text})` : text;
}

/**
 * 上标的底数是否需要括号。
 * 除了“优先级低于上标”的节点，script 本身也必须括起来：C6 规定
 * 连续上标字符合并，所以 {x^2}^3 若输出 𝑥²³ 会被读成 𝑥^{23}。
 */
function scriptBaseNeedsParens(node) {
  const inner = unwrapStyle(node);
  if (inner.type === 'script') return true;
  return nodePrecedence(node) < PREC.SCRIPT;
}

/** 内容是“扁平”的（数字、字母、关系/加减运算符、括号）才允许逐字符映射。 */
function isFlatScriptContent(node) {
  switch (node.type) {
    case 'num':
    case 'sym':
      return true;
    case 'binary':
      return isFlatScriptContent(node.left) && isFlatScriptContent(node.right);
    case 'unary':
      return isFlatScriptContent(node.arg);
    case 'group':
      return node.body.every(isFlatScriptContent);
    default:
      return false;
  }
}

function asciiFlatText(nodes, ctx) {
  if (!nodes.every(isFlatScriptContent)) return null;
  try {
    return serializeRow(nodes, withCtx(ctx, { style: 'roman' }));
  } catch {
    return null;
  }
}

function mapScriptChars(text, table) {
  if (text.length === 0) return null;
  let out = '';
  for (const ch of text) {
    const mapped = table[ch];
    if (mapped === undefined) return null;
    out += mapped;
  }
  return out;
}

function scriptContent(nodes, kind, ctx) {
  const ascii = asciiFlatText(nodes, ctx);
  if (ascii !== null) {
    const mapped = mapScriptChars(ascii, kind === 'sup' ? SUPERSCRIPT : SUBSCRIPT);
    if (mapped !== null) return mapped;
  }
  return structuralScript(nodes, kind, ctx);
}

/**
 * 结构回退。04 §15.3 钉死了 x^{y^{z}} → 𝑥^(𝑦^(𝑧))，
 * 所以一旦进入结构回退，内部的 script 也继续用结构形式，不再逐字符映射。
 */
function structuralScript(nodes, kind, ctx) {
  let inner = '';
  for (const node of nodes) {
    inner += node.type === 'script'
      ? structuralScriptNode(node, ctx)
      : serialize(node, ctx);
  }
  return `${kind === 'sup' ? '^' : '_'}(${inner})`;
}

function structuralScriptNode(node, ctx) {
  const base = serializeScriptBase(node.base, ctx);
  const sub = node.sub === null ? '' : structuralScript(node.sub, 'sub', ctx);
  const sup = node.sup === null ? '' : structuralScript(node.sup, 'sup', ctx);
  return base + sub + sup;
}

function fracOperand(nodes, side, ctx) {
  if (nodes.length === 0) return '';
  if (nodes.length > 1) return `(${serializeRow(nodes, ctx)})`;

  const node = nodes[0];
  const text = serialize(node, ctx);
  const inner = unwrapStyle(node);

  // 04 §6.2 明确要求分子里的并置产物加括号：(𝑎𝑏)⁄(𝑐𝑑)。
  if (inner.type === 'binary' && inner.op === '*') return `(${text})`;

  const childPrec = nodePrecedence(node);
  const limit = side === 'right' ? PREC.MULTIPLICATIVE + 1 : PREC.MULTIPLICATIVE;
  return childPrec < limit ? `(${text})` : text;
}

function serializeFrac(node, ctx) {
  const slash = operatorChar('\\frac') ?? '⁄';
  return fracOperand(node.num, 'left', ctx) + slash + fracOperand(node.den, 'right', ctx);
}

function sqrtBody(nodes, ctx) {
  if (nodes.length === 1) {
    const inner = unwrapStyle(nodes[0]);
    if (inner.type === 'sym' || inner.type === 'num' || inner.type === 'text' || inner.type === 'group') {
      return serializeRow(nodes, ctx);
    }
  }
  return `(${serializeRow(nodes, ctx)})`;
}

function powerBaseText(node, ctx) {
  const text = serialize(node, ctx);
  return scriptBaseNeedsParens(node) ? `(${text})` : text;
}

function powerIndexText(nodes, ctx) {
  if (nodes.length === 1) {
    const inner = unwrapStyle(nodes[0]);
    if (inner.type === 'num' || inner.type === 'sym' || inner.type === 'script') {
      return serializeRow(nodes, ctx);
    }
  }
  return `(${serializeRow(nodes, ctx)})`;
}

function serializeSqrt(node, ctx) {
  const root = ROOT_CHAR[2];

  if (node.index === null) {
    return String.fromCodePoint(root) + sqrtBody(node.body, ctx);
  }

  if (node.index.length === 1 && node.index[0].type === 'num') {
    const value = node.index[0].value;
    if (value === '1') return serializeRow(node.body, ctx);
    if (!value.includes('.')) {
      const n = Number.parseInt(value, 10);
      const cp = ROOT_CHAR[n];
      if (cp !== undefined) {
        return String.fromCodePoint(cp) + sqrtBody(node.body, ctx);
      }
    }
  }

  const base = node.body.length === 1
    ? powerBaseText(node.body[0], ctx)
    : `(${serializeRow(node.body, ctx)})`;
  const index = powerIndexText(node.index, ctx);
  return `${base}^(1/${index})`;
}

function serializeNary(node, ctx) {
  const ch = operatorChar(`\\${node.op}`);
  if (ch === null) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `大运算符 '${node.op}' 没有字符映射`);
  }
  const sub = node.sub === null ? '' : scriptContent(node.sub, 'sub', ctx);
  const sup = node.sup === null ? '' : scriptContent(node.sup, 'sup', ctx);
  return `${ch}${sub}${sup} ${argumentText(node.body, ctx)}`;
}

function serializeAccent(node, ctx) {
  const mark = COMBINING_MARK[node.mark];
  const fallbackName = ACCENT_FALLBACK[node.mark];
  if (mark === undefined || fallbackName === undefined) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `未知重音 '${node.mark}'`);
  }

  const baseText = serialize(node.base, ctx);
  const chars = [...baseText];

  if (chars.length === 1) {
    const combined = baseText + String.fromCodePoint(mark);
    if (combined.normalize('NFC') === combined) return combined;
  }

  // 函数回退的参数按 C10 是“名字串”，整段屏蔽保留字检查。
  return `${MARK_FUNC_OPEN}${fallbackName}(${baseText})${MARK_FUNC_CLOSE}`;
}

function serializeStyle(node, ctx) {
  const style = VARIANT_TO_STYLE[node.variant];
  if (style === undefined) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `未知样式 '${node.variant}'`);
  }
  return serializeRow(node.body, withCtx(ctx, { style }));
}

function serializeFunc(node, ctx) {
  // 空格是函数名的固定分隔符；参数是否带括号只由 argumentText 决定。
  const arg = argumentText([node.arg], ctx, node.arg);
  return `${MARK_FUNC_OPEN}${node.name}${MARK_FUNC_CLOSE} ${arg}`;
}

/**
 * 命名结构（04 §17）：矩阵类 `name(cell,cell;row…)`，overbrace `overbrace(body[,label])`。
 *
 * 名字本身是保留字（§17.4），所以和函数名一样用标记屏蔽，交给 finalizeOutput；
 * `,` / `;` 不设转义（§17.2）—— 表达式本身不产生它们，`text(…)` 是括号平衡结构。
 */
function serializeNamed(node, ctx) {
  if (node.name === 'overbrace') return serializeOverbraceNamed(node, ctx);
  if (!NAMED_ENVIRONMENTS.includes(node.name)) {
    fail('UNSUPPORTED_COMMAND', [0, 0], `未知命名结构 '${String(node.name)}'`);
  }

  if (node.args.length === 0) {
    fail('NOT_ENCODABLE', [0, 0], `${node.name} 至少需要一行`);
  }

  const rowTexts = [];
  for (const row of node.args) {
    if (row.length === 0) {
      fail('NOT_ENCODABLE', [0, 0], `${node.name} 里不能有空行（04 §17.2）`);
    }
    const cellTexts = [];
    for (const cell of row) {
      // 04 §17.3：矩阵的每个单元格是一个节点；空单元格在 parse 已被拒绝，
      // 这里再防一次手工构造的 AST。
      if (cell === null || typeof cell !== 'object' || cell.type === undefined) {
        fail('NOT_ENCODABLE', [0, 0], `${node.name} 里不能有空单元格（04 §17.2）`);
      }
      cellTexts.push(serialize(cell, ctx));
    }
    rowTexts.push(cellTexts.join(','));
  }

  return `${MARK_FUNC_OPEN}${node.name}${MARK_FUNC_CLOSE}(${rowTexts.join(';')})`;
}

function serializeOverbraceNamed(node, ctx) {
  if (node.args.length === 0 || node.args.length > 2) {
    fail('NOT_ENCODABLE', [0, 0], 'overbrace 只接受主体与一个可选标签（04 §17.3）');
  }

  const [body, label] = node.args;
  if (body.length === 0) {
    fail('NOT_ENCODABLE', [0, 0], 'overbrace 的主体不能为空');
  }

  let out = `${MARK_FUNC_OPEN}overbrace${MARK_FUNC_CLOSE}(${serializeRow(body, ctx)}`;
  if (label !== undefined) {
    if (label.length === 0) {
      fail('NOT_ENCODABLE', [0, 0], 'overbrace 的标签不能为空');
    }
    out += `,${serializeRow(label, ctx)}`;
  }
  return `${out})`;
}

function serializeTextNode(node) {
  const escaped = node.value.replace(/\\/g, '\\\\').replace(/\)/g, '\\)');
  return `${MARK_TEXT_OPEN}text(${escaped})${MARK_TEXT_CLOSE}`;
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

function invalidOption(message) {
  return { ok: false, error: 'INVALID_OPTION', at: null, message };
}

function isPlainOptions(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 编码一个公式。
 *
 * @param {string} source 纯 ASCII LaTeX 子集（不含 $ 定界）
 * @param {{profile?:'strict'|'lossy'|'visual', stacking?:boolean}} [options]
 * @returns {{ok:true, unicode:string, exact:boolean, warnings:Array}
 *          | {ok:false, error:string, at?:[number,number], message?:string}}
 */
export function encode(source, options) {
  if (options !== undefined && !isPlainOptions(options)) {
    return invalidOption('options 必须是普通对象');
  }
  const opts = options ?? {};
  const profile = opts.profile ?? 'strict';

  if (profile !== 'strict' && profile !== 'lossy' && profile !== 'visual') {
    return invalidOption(`未知 profile '${String(profile)}'；只支持 strict / lossy / visual`);
  }

  // 04 §15.2（v0.3）：visualLevel 已删除，传了也忽略；只有 stacking 受管。
  const hasStacking = Object.hasOwn(opts, 'stacking');
  if (profile !== 'visual' && hasStacking) {
    return invalidOption('stacking 只属于 visual 档案，不能传给 strict / lossy');
  }

  if (profile === 'visual') {
    // M4：visual 走 visual.js（单行）/ layout.js（堆叠），其余逻辑不变。
    // 这里只把严格层的序列化件作为回调传过去：不新增导出，避免模块环。
    return visualEncode(source, opts, {
      serializeRow: (nodes, style) =>
        serializeRow(nodes, { profile: 'strict', style, depth: 0, warnings: [] }),
      finalize: (annotated) => finalizeOutput(annotated),
    });
  }

  if (typeof source !== 'string') {
    return {
      ok: false,
      error: 'UNEXPECTED_TOKEN',
      at: [0, 0],
      message: 'encode() 的 source 必须是字符串',
    };
  }

  let parseSource = source;
  let warnings = [];
  let origins = null;
  if (profile === 'lossy') {
    warnings = [];
    const stripped = stripLossyRange(source, 0, warnings);
    parseSource = stripped.source;
    origins = stripped.origins;
  }

  let ast;
  try {
    ast = parse(parseSource);
  } catch (error) {
    if (error instanceof ParseError) {
      const at = origins === null
        ? [error.at[0], error.at[1]]
        : mapParseRange(error.at, origins, source.length);
      return { ok: false, error: error.code, at, message: error.message };
    }
    return {
      ok: false,
      error: 'AMBIGUOUS',
      at: [0, source.length],
      message: `内部解析错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const ctx = {
    profile,
    style: 'italic',
    depth: 0,
    warnings,
  };

  let annotated;
  let unicode;
  try {
    annotated = serializeRow(ast, ctx);
    unicode = finalizeOutput(annotated);
  } catch (error) {
    if (error instanceof EncodeError) {
      // STYLE_UNAVAILABLE 由失败节点带出 span；其余序列化错误仍用 [0,0] 哨兵，
      // 回退为整式范围。lossy 的 span 基于剥离后的串，因此还要映射回原串坐标。
      const hasSpan = error.at[0] !== 0 || error.at[1] !== 0;
      let at;
      if (!hasSpan) {
        at = [0, source.length];
      } else if (origins === null) {
        at = [error.at[0], error.at[1]];
      } else {
        at = mapParseRange(error.at, origins, source.length);
      }
      return {
        ok: false,
        error: error.code,
        at: [at[0], at[1]],
        message: error.message,
      };
    }
    return {
      ok: false,
      error: 'AMBIGUOUS',
      at: [0, source.length],
      message: `内部序列化错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const violation = alphabetViolation(unicode);
  if (violation !== null) {
    return {
      ok: false,
      error: violation.error,
      at: [0, source.length],
      message: violation.message,
    };
  }

  const exact = warnings.length === 0;
  return {
    ok: true,
    unicode,
    exact,
    warnings: exact ? [] : warnings,
  };
}

// decode / latex 复用的内部件：优先级、括号判断、上下标字符表、组合符表。
// 只加导出，不改任何既有行为（见 internal/00-施工计划.md §14.3 / 任务说明第 8 条）。
export {
  EncodeError,
  ALLOWED_CODEPOINTS,
  PREC,
  PREC_BY_NAME,
  CHAR_OUTPUT,
  COMBINING_MARK,
  ACCENT_FALLBACK,
  ROOT_CHAR,
  SUPERSCRIPT,
  SUBSCRIPT,
  binaryPrecedence,
  nodePrecedence,
  rowPrecedence,
  isAtomicArgument,
  unwrapStyle,
  scriptBaseNeedsParens,
  funcScriptBase,
};
