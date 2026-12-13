/**
 * M3 解码器：Unicode 文本 → 规范 ASCII LaTeX。
 *
 * 流水线（internal/00-施工计划.md §14.2）：
 *   1. NFC 断言（失败 → NORMALIZED_INPUT，不自动修复）
 *   2. 反向表（alphabets.js 在模块加载时构建并自检）
 *   3. 扫描 Unicode → token
 *   4. 递归下降 token → AST
 *   5. toLatex(ast) → 规范 ASCII
 *
 * 硬规则（04 §8 / §14.4）：
 *   - 字母表外码位立即失败，绝不跳过、绝不猜；
 *   - `⁄` 左结合；`∑` 先吃上下限再取 body；`√` 取下一个 atom 或整组；
 *   - 同一底数重复上/下标 → DUPLICATE_SCRIPT。
 *
 * 括号：encode 为消歧补的括号在解码时按“最小括号”规则去掉（04 §7 C3），
 * 必要时 toLatex 再用 TeX 的 `{…}` 透明分组补回。唯一的例外是函数参数：
 * encode 统一输出 `name + ' ' + arg`，以 `(` 开头的参数按 group 参数回读，
 * 所以复合参数与 group 参数共享同一个规范形式（契约裁决）。
 *
 * 空公式是合法输入：parse('') → []、encode('') → ''、decode('') → ''。
 *
 * 契约未覆盖、本实现按 04 §6.3 / §10 R2 补齐的一处：
 *   `\sqrt[n]{x}`（n ∉ {2,3,4}）的编码是 `x^(1/n)`，其中 ASCII `/` 不在 §14.4
 *   的扫描表里。若不认识该形式，decode 会拒绝 encode 自己产出的严格层串。
 *   这里只在结构回退 `^(1/…)` 内部接受 `/`，并还原成 sqrt；其余位置的 `/`
 *   仍按 UNKNOWN_CODEPOINT 处理。详见交付报告。
 */

import {
  accent,
  binary,
  frac,
  func,
  group,
  named,
  nary,
  num,
  script,
  sqrt,
  style,
  sym,
  text,
  unary,
  walk,
} from './ast.js';
import { ParseError } from './errors.js';
import { MAX_DEPTH, parse } from './parse.js';
import {
  ACCENT_BY_CP,
  ATOM_BY_CP,
  CHAR_OP_BY_CP,
  FUNC_NAMES,
  OP_BY_CP,
  ROOT_BY_CP,
  SUB_BY_CP,
  SUP_BY_CP,
  TEXT_FUNC,
  accentMarkOfName,
} from './alphabets.js';
import { CHAR_OPERATORS, MAX_NAMED_DEPTH, NAMED_NAMES, PRECEDENCE, getCommand } from './commands.js';
import {
  PREC,
  isAtomicArgument,
  nodePrecedence,
  unwrapStyle,
} from './encode.js';
import { toLatex } from './latex.js';

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------

/** 解码错误码（04 §9 的码表 + parse 已有的两个语法码）。 */
export const DECODE_ERROR_CODES = Object.freeze([
  'UNKNOWN_CODEPOINT',
  'NORMALIZED_INPUT',
  'DUPLICATE_SCRIPT',
  'UNEXPECTED_TOKEN',
  'MISSING_ARGUMENT',
  'DEPTH_LIMIT',
  'AMBIGUOUS',
]);

class DecodeError extends Error {
  constructor(code, at, message) {
    super(message);
    this.name = 'DecodeError';
    this.code = code;
    this.at = [at[0], at[1]];
    this.message = message;
  }
}

function fail(code, at, message) {
  throw new DecodeError(code, at, message);
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const isAsciiLetter = (cp) => (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a);
const isAsciiDigit = (cp) => cp >= 0x30 && cp <= 0x39;
const isSpace = (cp) => cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0c;

function cpLabel(cp) {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

function groupInner(node) {
  // 只有 encode 会补的圆括号才是“可去掉的最小括号”；
  // `[...]` 与 `\{...\}` 永远是源里的显式定界符，解码不得吞掉。
  if (node.type !== 'group' || node.body.length !== 1) return null;
  return node.open === '(' && node.close === ')' ? node.body[0] : null;
}

/** 默认斜体是“没有样式”，判断原子性时先剥掉它。 */
function unwrapDefaultStyle(node) {
  let current = node;
  while (current.type === 'style' && current.variant === 'italic' && current.body.length === 1) {
    current = current.body[0];
  }
  return current;
}

function isAtomicDecoded(node) {
  return isAtomicArgument(unwrapDefaultStyle(node));
}

function isSingleCharAtom(node) {
  const inner = unwrapStyle(node);
  if (inner.type === 'sym') return true;
  if (inner.type === 'num') return inner.value.length === 1;
  return false;
}

// ---------------------------------------------------------------------------
// 1. NFC 断言
// ---------------------------------------------------------------------------

function nfcViolation(unicode) {
  if (unicode.normalize('NFC') === unicode) return null;
  const cpLength = Array.from(unicode).length;
  for (let i = 0; i < unicode.length; i += 1) {
    const prefix = unicode.slice(0, i + 1);
    if (prefix.normalize('NFC') !== prefix) {
      const start = Array.from(unicode.slice(0, i)).length;
      return {
        at: [start, Math.min(start + 1, cpLength)],
        message:
          `输入不是 NFC 稳定串（位置 ${start}）：'${unicode}' 已被 NFC/NFKC 改动。` +
          'decode 不自动修复，请传原始输出串（04 §3 / §6.8）。',
      };
    }
  }
  return { at: [0, cpLength], message: '输入不是 NFC 稳定串' };
}

// ---------------------------------------------------------------------------
// 2. 扫描：Unicode → token
// ---------------------------------------------------------------------------

/**
 * token 形状（at 一律是**码位下标**区间 [start, end)）：
 *   sym{name,style} const{name} num{value,style} func{name} text{value}
 *   sup{run} sub{run} accent{mark}
 *   lpar{open,close} rpar{close} scriptmark{value} slash
 *   charop{value} binop{op} unaryop{op} nary{op} sqrt{index} frac eof
 */
function atomToken(atom, at) {
  if (atom.kind === 'digit') {
    return { type: 'num', value: atom.value, style: atom.style, at };
  }
  return { type: 'sym', name: atom.value, style: atom.style, at };
}

function operatorToken(command, at) {
  const info = getCommand(command.slice(1));
  if (info === null) {
    fail('AMBIGUOUS', at, `内部错误：反向表里的运算符 '${command}' 不在命令表中`);
  }
  switch (info.kind) {
    case 'sym':
      return { type: 'const', name: info.name, at };
    case 'unary':
      return { type: 'unaryop', op: info.op, at };
    case 'binary':
      return { type: 'binop', op: info.op, at };
    case 'nary':
      return { type: 'nary', op: info.op, at };
    case 'frac':
      return { type: 'frac', at };
    case 'sqrt':
      return { type: 'sqrt', index: null, at };
    default:
      fail('AMBIGUOUS', at, `内部错误：运算符 '${command}' 的种类 '${info.kind}' 无法解码`);
  }
  return null;
}

/**
 * 读取 text(…) 的字面内容：只认 `\\` 与 `\)` 两种转义；其余码位必须是
 * ASCII 可打印字符。花括号必须配对，否则 toLatex 无法还原。
 */
function scanTextLiteral(cps, openIndex) {
  const cpLength = cps.length;
  let value = '';
  let i = openIndex + 1;

  while (i < cpLength) {
    const ch = cps[i];
    if (ch === '\\') {
      const next = cps[i + 1];
      if (next === '\\' || next === ')') {
        value += next;
        i += 2;
        continue;
      }
      fail(
        'UNEXPECTED_TOKEN',
        [i, Math.min(i + 2, cpLength)],
        "text(...) 内出现非法转义：只允许 `\\\\)` 与 `\\\\)`（04 §6.4）",
      );
    }
    if (ch === ')') {
      let depth = 0;
      for (const inner of value) {
        if (inner === '{') depth += 1;
        else if (inner === '}') {
          depth -= 1;
          if (depth < 0) {
            fail('UNEXPECTED_TOKEN', [openIndex, openIndex + 1], 'text(...) 内花括号不配对');
          }
        }
      }
      if (depth !== 0) {
        fail('UNEXPECTED_TOKEN', [openIndex, openIndex + 1], 'text(...) 内花括号不配对');
      }
      return { value, endAt: i + 1 };
    }
    const cp = ch.codePointAt(0);
    if (cp < 0x20 || cp > 0x7e) {
      fail(
        'UNKNOWN_CODEPOINT',
        [i, i + 1],
        `text(...) 内出现非 ASCII 可打印字符 ${cpLabel(cp)}；encode 只可能输出 ASCII`,
      );
    }
    value += ch;
    i += 1;
  }

  fail(
    'UNEXPECTED_TOKEN',
    [openIndex, cpLength],
    '未闭合的 text(...)：缺少 `)`',
  );
  return null;
}

export function scan(unicode) {
  const cps = Array.from(unicode);
  const cpLength = cps.length;
  const tokens = [];
  let i = 0;

  while (i < cpLength) {
    const ch = cps[i];
    const cp = ch.codePointAt(0);

    if (isSpace(cp)) {
      i += 1;
      continue;
    }

    if (isAsciiLetter(cp)) {
      let j = i + 1;
      while (j < cpLength && isAsciiLetter(cps[j].codePointAt(0))) j += 1;
      const run = cps.slice(i, j).join('');

      if (run === TEXT_FUNC && cps[j] === '(') {
        const literal = scanTextLiteral(cps, j);
        tokens.push({ type: 'text', value: literal.value, at: [i, literal.endAt] });
        i = literal.endAt;
        continue;
      }
      // 命名结构（04 §17）：`matrix(` / `overbrace(` …。只有紧跟 '(' 时才是
      // 命名函数形式；否则按普通 ASCII 字母流拆成单字母。
      if (NAMED_NAMES.includes(run) && cps[j] === '(') {
        tokens.push({ type: 'named', name: run, at: [i, j] });
        i = j;
        continue;
      }
      if (run !== TEXT_FUNC && FUNC_NAMES.has(run)) {
        tokens.push({ type: 'func', name: run, at: [i, j] });
        i = j;
        continue;
      }
      // “否则单字母 → atom{ch, style:'roman'}”。encode 会保证函数名与
      // 罗马字母不会拼成更长的 ASCII 字母串，所以这里不做最长匹配猜测。
      for (let k = i; k < j; k += 1) {
        tokens.push({ type: 'sym', name: cps[k], style: 'roman', at: [k, k + 1] });
      }
      i = j;
      continue;
    }

    if (isAsciiDigit(cp)) {
      let j = i + 1;
      while (j < cpLength && isAsciiDigit(cps[j].codePointAt(0))) j += 1;
      tokens.push({
        type: 'num',
        value: cps.slice(i, j).join(''),
        style: 'italic', // 默认上下文；数字的 italic/roman 都是 no-op
        at: [i, j],
      });
      i = j;
      continue;
    }

    const atom = ATOM_BY_CP.get(cp);
    if (atom !== undefined) {
      if (atom.kind === 'digit') {
        // 连续的同一样式数字属于同一个 num（encode 的 \mathbf{12} → 𝟏𝟐）。
        let j = i;
        let value = '';
        while (j < cpLength) {
          const next = ATOM_BY_CP.get(cps[j].codePointAt(0));
          if (next === undefined || next.kind !== 'digit' || next.style !== atom.style) break;
          value += next.value;
          j += 1;
        }
        tokens.push({ type: 'num', value, style: atom.style, at: [i, j] });
        i = j;
        continue;
      }
      tokens.push(atomToken(atom, [i, i + 1]));
      i += 1;
      continue;
    }

    const sup = SUP_BY_CP.get(cp);
    if (sup !== undefined) {
      let j = i;
      let run = '';
      while (j < cpLength) {
        const mapped = SUP_BY_CP.get(cps[j].codePointAt(0));
        if (mapped === undefined) break;
        run += mapped;
        j += 1;
      }
      tokens.push({ type: 'sup', run, at: [i, j] });
      i = j;
      continue;
    }

    const sub = SUB_BY_CP.get(cp);
    if (sub !== undefined) {
      let j = i;
      let run = '';
      while (j < cpLength) {
        const mapped = SUB_BY_CP.get(cps[j].codePointAt(0));
        if (mapped === undefined) break;
        run += mapped;
        j += 1;
      }
      tokens.push({ type: 'sub', run, at: [i, j] });
      i = j;
      continue;
    }

    const mark = ACCENT_BY_CP.get(cp);
    if (mark !== undefined) {
      tokens.push({ type: 'accent', mark, at: [i, i + 1] });
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lpar', open: '(', close: ')', at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rpar', close: ')', at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'lpar', open: '[', close: ']', at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'rpar', close: ']', at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === '{') {
      // encode 把 \{…\} 输出成 ASCII 花括号。
      tokens.push({ type: 'lpar', open: '\\{', close: '\\}', at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === '}') {
      tokens.push({ type: 'rpar', close: '\\}', at: [i, i + 1] });
      i += 1;
      continue;
    }
    // 04 §17.2：`,` / `;` 只作命名结构的分隔符；扫描阶段先记 token，
    // 出现位置是否合法由解析器判断（与 '/' 只允许出现在 ^(1/n) 同一策略）。
    if (ch === ',') {
      tokens.push({ type: 'comma', at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === ';') {
      tokens.push({ type: 'semicolon', at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === '^' || ch === '_') {
      tokens.push({ type: 'scriptmark', value: ch, at: [i, i + 1] });
      i += 1;
      continue;
    }
    if (ch === '/') {
      // 只在结构回退 ^(1/n) / _(1/n) 内部由 parser 接受；见文件头说明。
      tokens.push({ type: 'slash', at: [i, i + 1] });
      i += 1;
      continue;
    }

    const charOp = CHAR_OP_BY_CP.get(cp);
    if (charOp !== undefined) {
      tokens.push({ type: 'charop', value: charOp, at: [i, i + 1] });
      i += 1;
      continue;
    }

    const rootIndex = ROOT_BY_CP.get(cp);
    if (rootIndex !== undefined) {
      tokens.push({ type: 'sqrt', index: rootIndex, at: [i, i + 1] });
      i += 1;
      continue;
    }

    const command = OP_BY_CP.get(cp);
    if (command !== undefined) {
      tokens.push(operatorToken(command, [i, i + 1]));
      i += 1;
      continue;
    }

    fail(
      'UNKNOWN_CODEPOINT',
      [i, i + 1],
      `码位 ${cpLabel(cp)}（'${ch}'）不在解码字母表内；` +
        'decode 只接受 encode 在 strict/lossy 档产生的串，宁可失败也不猜',
    );
  }

  tokens.push({ type: 'eof', at: [cpLength, cpLength] });
  return tokens;
}

// ---------------------------------------------------------------------------
// 3. 递归下降：token → AST
// ---------------------------------------------------------------------------

function describe(token) {
  switch (token.type) {
    case 'eof':
      return '输入结束';
    case 'sym':
      return `字母 '${token.name}'`;
    case 'const':
      return `常数 '${token.name}'`;
    case 'num':
      return `数字 '${token.value}'`;
    case 'func':
      return `函数 '${token.name}'`;
    case 'text':
      return 'text(...)';
    case 'named':
      return `命名结构 '${token.name}(…)'`;
    case 'comma':
      return "','";
    case 'semicolon':
      return "';'";
    case 'sup':
      return `上标 '${token.run}'`;
    case 'sub':
      return `下标 '${token.run}'`;
    case 'accent':
      return `组合重音 '${token.mark}'`;
    case 'lpar':
      return `'${token.open}'`;
    case 'rpar':
      return `'${token.close}'`;
    case 'scriptmark':
      return `'${token.value}'`;
    case 'charop':
      return `运算符 '${token.value}'`;
    case 'binop':
      return `运算符 '${token.op}'`;
    case 'unaryop':
      return `前缀运算符 '${token.op}'`;
    case 'nary':
      return `大运算符 '${token.op}'`;
    case 'sqrt':
      return '根号';
    case 'frac':
      return '分式符号 ⁄';
    case 'slash':
      return "字符 '/'";
    default:
      return `token '${String(token.type)}'`;
  }
}

class DecoderParser {
  constructor(tokens) {
    this.tokens = tokens;
    this.index = 0;
    this.depth = 0;
    this.namedDepth = 0;
    this.slashDepth = 0;
    this.firstSlashAt = null;
    // encode 为“非原子参数”补的括号、以及结构回退 (…) 里的样式节点，
    // 是编码形状的一部分，样式上移时不能把它们剥掉（见 fuseStyles）。
    this.lockDepth = 0;
    this.locked = new WeakSet();
  }

  withLock(callback) {
    this.lockDepth += 1;
    try {
      return callback();
    } finally {
      this.lockDepth -= 1;
    }
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  take() {
    const token = this.peek();
    if (token.type !== 'eof') this.index += 1;
    return token;
  }

  withDepth(token, callback) {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) {
      this.depth -= 1;
      fail('DEPTH_LIMIT', token.at, `表达式嵌套超过 ${MAX_DEPTH} 层`);
    }
    try {
      return callback();
    } finally {
      this.depth -= 1;
    }
  }

  // ------------------------------------------------------------------
  // 入口
  // ------------------------------------------------------------------

  parseAll() {
    if (this.peek().type === 'eof') return null; // 空公式 / 只有空白：合法输入
    const node = this.parseRelation();
    const token = this.peek();
    if (token.type !== 'eof') {
      // 04 §17.2：`,` / `;` 只作命名结构的分隔符，不能出现在普通公式里。
      if (token.type === 'comma' || token.type === 'semicolon') {
        fail(
          'UNKNOWN_CODEPOINT',
          token.at,
          `'${token.type === 'comma' ? ',' : ';'}' 只能作为命名结构的参数分隔符`,
        );
      }
      fail('UNEXPECTED_TOKEN', token.at, `无法解析 ${describe(token)}`);
    }
    // 只允许出现在根指数换幂里的 '/'；没被 sqrt 吸收掉就是非法输入。
    let stray = null;
    walk(node, (child) => {
      if (stray === null && child.type === 'binary' && child.op === '/') stray = child;
    });
    if (stray !== null) {
      fail(
        'UNKNOWN_CODEPOINT',
        this.firstSlashAt ?? [0, 0],
        "字符 '/' 只允许出现在根指数换幂形式 x^(1/n) 中；此处的除法没有对应的 decode 规则",
      );
    }
    return node;
  }

  // ------------------------------------------------------------------
  // 优先级链（与 parse.js 同一张表，左结合）
  // ------------------------------------------------------------------

  parseRelation() {
    let left = this.parseAdditive();
    for (;;) {
      const token = this.peek();
      if (this.precedenceOf(token) !== PRECEDENCE.RELATION) break;
      this.take();
      const right = this.parseAdditive();
      left = binary(
        this.binaryOpOf(token),
        this.unwrapBinaryOperand(left, PREC.RELATION, 'left'),
        this.unwrapBinaryOperand(right, PREC.RELATION, 'right'),
      );
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      const token = this.peek();
      if (this.precedenceOf(token) !== PRECEDENCE.ADDITIVE) break;
      this.take();
      const right = this.parseMultiplicative();
      left = binary(
        this.binaryOpOf(token),
        this.unwrapBinaryOperand(left, PREC.ADDITIVE, 'left'),
        this.unwrapBinaryOperand(right, PREC.ADDITIVE, 'right'),
      );
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseImplicit();
    for (;;) {
      const token = this.peek();

      if (token.type === 'frac') {
        this.take();
        const right = this.parseImplicit();
        left = frac(
          [this.fracOperand(left, 'left')],
          [this.fracOperand(right, 'right')],
        );
        continue;
      }

      if (token.type === 'slash') {
        if (this.slashDepth === 0) {
          fail(
            'UNKNOWN_CODEPOINT',
            token.at,
            "字符 '/' 只允许出现在根指数换幂形式 x^(1/n) 中",
          );
        }
        if (this.firstSlashAt === null) this.firstSlashAt = token.at;
        this.take();
        const right = this.parseImplicit();
        left = binary(
          '/',
          this.unwrapBinaryOperand(left, PREC.MULTIPLICATIVE, 'left'),
          this.unwrapSlashDenominator(right),
        );
        continue;
      }

      if (this.precedenceOf(token) !== PRECEDENCE.MULTIPLICATIVE) break;
      this.take();
      const right = this.parseImplicit();
      left = binary(
        this.binaryOpOf(token),
        this.unwrapBinaryOperand(left, PREC.MULTIPLICATIVE, 'left'),
        this.unwrapBinaryOperand(right, PREC.MULTIPLICATIVE, 'right'),
      );
    }
    return left;
  }

  /** 隐式乘（并置），优先级高于显式乘除、低于一元。 */
  parseImplicit() {
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (!this.startsAtom(token) && token.type !== 'unaryop') break;
      const right = this.parseUnary();
      left = binary(
        '*',
        this.unwrapBinaryOperand(left, PREC.IMPLICIT, 'left'),
        this.unwrapBinaryOperand(right, PREC.IMPLICIT, 'right'),
      );
    }
    return left;
  }

  parseUnary() {
    const token = this.peek();

    if (token.type === 'charop' && (token.value === '+' || token.value === '-')) {
      return this.withDepth(token, () => {
        this.take();
        const next = this.peek();
        if (!this.canStartUnary(next)) {
          fail('MISSING_ARGUMENT', next.at, `一元运算符 '${token.value}' 后缺少表达式`);
        }
        const arg = this.parseUnary();
        return unary(token.value, this.unwrapUnaryArgument(arg));
      });
    }

    if (token.type === 'unaryop') {
      return this.withDepth(token, () => {
        this.take();
        const next = this.peek();
        if (!this.canStartUnary(next)) {
          fail('MISSING_ARGUMENT', next.at, `前缀运算符 '${token.op}' 后缺少表达式`);
        }
        const arg = this.parseUnary();
        return unary(token.op, this.unwrapUnaryArgument(arg));
      });
    }

    return this.parseScript();
  }

  /** 上下标：底数 + 任意顺序的 ^ / _（各最多一次），可来自字符或结构回退。 */
  parseScript() {
    let base = this.parsePrimary();

    // 组合符“贴前一个 atom”（04 §6.5）；encode 只在单字符 base 上输出组合符。
    while (this.peek().type === 'accent') {
      const token = this.take();
      if (!isSingleCharAtom(base)) {
        fail(
          'UNEXPECTED_TOKEN',
          token.at,
          '组合重音前必须是单个字符的 atom（encode 只在单字符 base 上输出组合符）',
        );
      }
      base = accent(token.mark, base);
    }

    const { sup, sub } = this.collectScripts('底数');
    if (sup === null && sub === null) return base;

    // 根指数换幂：x^(1/n) → sqrt([n], [x])（04 §6.3 / §10 R2）。
    if (sub === null && sup !== null) {
      const index = reciprocalPower(sup);
      if (index !== null) return sqrt([index], [base]);
    }

    return script(base, sup, sub);
  }

  parsePrimary() {
    const token = this.peek();
    return this.withDepth(token, () => this.parsePrimaryInner(token));
  }

  parsePrimaryInner(token) {
    switch (token.type) {
      case 'num':
        this.take();
        return this.wrapLeaf(token.style, num(token.value));

      case 'sym':
        this.take();
        return this.wrapLeaf(token.style, sym(token.name));

      case 'const':
        this.take();
        return sym(token.name);

      case 'func':
        this.take();
        return this.parseFuncLike(token);

      case 'text':
        this.take();
        return text(token.value);

      case 'named':
        this.take();
        return this.parseNamed(token);

      case 'comma':
      case 'semicolon':
        fail(
          'UNKNOWN_CODEPOINT',
          token.at,
          `'${token.type === 'comma' ? ',' : ';'}' 只能作为命名结构的参数分隔符`,
        );

      case 'sqrt':
        this.take();
        return this.parseSqrt(token);

      case 'nary':
        this.take();
        return this.parseNary(token);

      case 'lpar':
        return this.parseGroup(token);

      case 'charop':
        if (token.value === '+' || token.value === '-') {
          fail('UNEXPECTED_TOKEN', token.at, `一元运算符 '${token.value}' 位置不对`);
        }
        fail('UNEXPECTED_TOKEN', token.at, `运算符 '${token.value}' 缺少左操作数`);

      case 'frac':
        fail('UNEXPECTED_TOKEN', token.at, '分式符号 ⁄ 缺少左操作数');

      case 'slash':
        fail('UNKNOWN_CODEPOINT', token.at, "字符 '/' 只允许出现在根指数换幂形式中");

      case 'scriptmark':
        fail('UNEXPECTED_TOKEN', token.at, `'${token.value}' 前缺少底数`);

      case 'accent':
        fail('UNEXPECTED_TOKEN', token.at, '组合重音前缺少 atom');

      case 'eof':
        fail('UNEXPECTED_TOKEN', token.at, '表达式意外结束');

      default:
        fail('UNEXPECTED_TOKEN', token.at, `无法解析的记号 ${describe(token)}`);
    }
    return null;
  }

  // ------------------------------------------------------------------
  // 原子构造
  // ------------------------------------------------------------------

  /** 叶子一律先套 style 节点（italic 也会被 fusion 剥掉），便于样式推断。 */
  wrapLeaf(variant, node) {
    const wrapped = style(this.wrapVariant(variant), [node]);
    if (this.lockDepth > 0) this.locked.add(wrapped);
    return wrapped;
  }

  /** 叶子样式变体：ASCII 数字的 italic/roman 都是 no-op，取默认上下文。 */
  wrapVariant(variant) {
    return variant ?? 'italic';
  }

  parseGroup(openToken) {
    const { open, close } = openToken;
    this.take(); // 消费 lpar
    const body = [];

    for (;;) {
      const token = this.peek();
      if (token.type === 'rpar') {
        if (token.close !== close) {
          fail(
            'UNEXPECTED_TOKEN',
            token.at,
            `此处应为 '${close}'，却遇到了 '${token.close}'`,
          );
        }
        this.take();
        return group(open, close, body);
      }
      if (token.type === 'eof') {
        fail(
          'UNEXPECTED_TOKEN',
          openToken.at,
          `未闭合的 '${open}'：缺少 '${close}'`,
        );
      }
      body.push(this.parseRelation());
    }
  }

  /** 读取 (…) 内部的一个表达式并消费右括号。 */
  parseParenExpression(openToken, label) {
    // 调用方已把 lpar 留在 token 流里，这里负责消费。
    this.take();
    const next = this.peek();
    if (next.type === 'rpar') {
      fail('MISSING_ARGUMENT', next.at, `${label} 的括号内容不能为空`);
    }
    if (next.type === 'eof') {
      fail('UNEXPECTED_TOKEN', openToken.at, `未闭合的 '${openToken.open}'：缺少 '${openToken.close}'`);
    }
    const node = this.parseRelation();
    const close = this.peek();
    if (close.type !== 'rpar' || close.close !== openToken.close) {
      const at = close.type === 'eof' ? openToken.at : close.at;
      fail(
        'UNEXPECTED_TOKEN',
        at,
        `此处应为 '${openToken.close}'，却遇到了 ${describe(close)}`,
      );
    }
    this.take();
    return node;
  }

  parseFuncLike(token) {
    const mark = accentMarkOfName(token.name);

    if (mark !== null) {
      const next = this.peek();
      if (!(next.type === 'lpar' && next.open === '(')) {
        fail(
          'MISSING_ARGUMENT',
          next.at,
          `重音回退必须写成 ${token.name}(…)：缺少 '('`,
        );
      }
      return accent(mark, this.parseParenExpression(next, `${token.name}(…)`));
    }

    // 契约 §6.4「函数上标」：紧跟函数名的上/下标字符或 ^(…) 属于函数名，
    // 先读它们，再读参数。编码顺序 name + 上下标 + 空格 + 参数 与之对称。
    const { sup, sub } = this.collectScripts(`\\${token.name}`);

    // 新编码器统一输出 `name + ' ' + arg`：arg 以 '(' 开头就是 group 参数，
    // 否则是单个 atom（可带上下标）。直接按 parseScript 读一个 atom：
    // 读到 group 就保留 group，读到 script/sqrt 等就是单个参数。
    const base = func(token.name, this.parseScript());
    if (sup === null && sub === null) return base;
    return script(base, sup, sub);
  }

  parseSqrt(token) {
    const next = this.peek();
    let body;
    if (next.type === 'lpar' && next.open === '(') {
      const content = this.withLock(() =>
        this.parseParenExpression(next, '√(…)'),
      );
      const effective = unwrapStyle(content);
      body = ['sym', 'num', 'text', 'group'].includes(effective.type)
        ? [group('(', ')', [content])]
        : [content];
    } else {
      body = [this.parseScript()];
    }
    return sqrt(token.index === null ? null : [num(String(token.index))], body);
  }

  parseNary(token) {
    const { sup, sub } = this.collectScripts(`\\${token.op}`);
    const next = this.peek();
    let bodyNode;

    if (next.type === 'lpar' && next.open === '(') {
      // 大运算符主体是一个“atom + 上下标”：括号后的 ^/_ 属于主体，
      // 不能再贴到 nary 自己身上（例如 ∬ (∬ x)^(log C)）。
      bodyNode = this.withLock(() => this.parseScript());
      const inner = groupInner(bodyNode);
      if (inner !== null && !isAtomicDecoded(inner)) bodyNode = inner;
    } else {
      bodyNode = this.parseScript();
    }
    return nary(token.op, sub, sup, [bodyNode]);
  }

  // ------------------------------------------------------------------
  // 命名结构（04 §17）
  // ------------------------------------------------------------------

  /**
   * `name(…)` → `named(name, 槽数组)`。
   *
   * `,` / `;` 的分层靠递归下降完成：每个槽是完整表达式（parseRelation），
   * 子结构（括号、嵌套命名结构、text(…)）在到达分隔符前已经被整体消费，
   * 等价于契约要求的“按括号嵌套层数判断顶层、text(…) 整段跳过”。
   */
  parseNamed(nameToken) {
    this.namedDepth += 1;
    if (this.namedDepth > MAX_NAMED_DEPTH) {
      this.namedDepth -= 1;
      fail(
        'DEPTH_LIMIT',
        nameToken.at,
        `命名结构嵌套超过 ${MAX_NAMED_DEPTH} 层`,
      );
    }

    try {
      const open = this.peek();
      if (!(open.type === 'lpar' && open.open === '(')) {
        fail('UNEXPECTED_TOKEN', nameToken.at, `${nameToken.name} 后必须是 '('`);
      }
      this.take();

      const next = this.peek();
      if (next.type === 'rpar') {
        fail('MISSING_ARGUMENT', next.at, `${nameToken.name}(…) 不能为空`);
      }
      if (next.type === 'comma' || next.type === 'semicolon') {
        fail(
          'MISSING_ARGUMENT',
          next.at,
          `${nameToken.name}(…) 的第一个参数不能为空`,
        );
      }
      if (next.type === 'eof') {
        fail('UNEXPECTED_TOKEN', nameToken.at, `未闭合的 ${nameToken.name}(…)`);
      }

      return nameToken.name === 'overbrace'
        ? this.parseOverbraceArguments(nameToken)
        : this.parseMatrixArguments(nameToken);
    } finally {
      this.namedDepth -= 1;
    }
  }

  /** 矩阵类：行用 `;`、列用 `,`（04 §17.2）。 */
  parseMatrixArguments(nameToken) {
    const rows = [];
    let cells = [];

    for (;;) {
      const token = this.peek();
      if (token.type === 'comma' || token.type === 'semicolon' || token.type === 'rpar') {
        fail(
          'UNEXPECTED_TOKEN',
          token.at,
          `${nameToken.name}(…) 里不能有空单元格（04 §17.2）`,
        );
      }
      if (token.type === 'eof') {
        fail('UNEXPECTED_TOKEN', nameToken.at, `未闭合的 ${nameToken.name}(…)`);
      }

      cells.push(this.parseRelation());
      const separator = this.peek();
      if (separator.type === 'comma') {
        this.take();
        continue;
      }

      if (separator.type === 'semicolon') {
        this.take();
        rows.push(cells);
        cells = [];
        const after = this.peek();
        if (after.type === 'rpar' || after.type === 'semicolon') {
          fail(
            'UNEXPECTED_TOKEN',
            after.at,
            `${nameToken.name}(…) 里不能有空行（04 §17.2）`,
          );
        }
        if (after.type === 'eof') {
          fail('UNEXPECTED_TOKEN', nameToken.at, `未闭合的 ${nameToken.name}(…)`);
        }
        continue;
      }

      if (separator.type === 'rpar' && separator.close === ')') {
        this.take();
        rows.push(cells);
        return named(nameToken.name, rows);
      }

      fail(
        'UNEXPECTED_TOKEN',
        separator.at,
        `此处应为 ','、';' 或 ')'，却遇到了 ${describe(separator)}`,
      );
    }
  }

  /** overbrace：`overbrace(body)` 或 `overbrace(body,label)`。 */
  parseOverbraceArguments(nameToken) {
    const args = [[this.parseRelation()]];
    let separator = this.peek();

    if (separator.type === 'comma') {
      this.take();
      const next = this.peek();
      if (next.type === 'rpar' || next.type === 'comma' || next.type === 'semicolon') {
        fail('UNEXPECTED_TOKEN', next.at, 'overbrace(…) 的标签不能为空');
      }
      if (next.type === 'eof') {
        fail('UNEXPECTED_TOKEN', nameToken.at, '未闭合的 overbrace(…)');
      }
      args.push([this.parseRelation()]);
      separator = this.peek();
      if (separator.type === 'comma' || separator.type === 'semicolon') {
        fail(
          'UNEXPECTED_TOKEN',
          separator.at,
          'overbrace(…) 最多接受主体与标签两个参数（04 §17.3）',
        );
      }
    } else if (separator.type === 'semicolon') {
      fail(
        'UNEXPECTED_TOKEN',
        separator.at,
        'overbrace(…) 的参数用 , 分隔，不使用 ;',
      );
    }

    if (!(separator.type === 'rpar' && separator.close === ')')) {
      fail(
        'UNEXPECTED_TOKEN',
        separator.at,
        `此处应为 ')'，却遇到了 ${describe(separator)}`,
      );
    }
    this.take();
    return named('overbrace', args);
  }

  // ------------------------------------------------------------------
  // 上下标内容
  // ------------------------------------------------------------------

  collectScripts(label) {
    let sup = null;
    let sub = null;

    for (;;) {
      const token = this.peek();

      if (token.type === 'sup' || token.type === 'sub') {
        const isSup = token.type === 'sup';
        if (isSup && sup !== null) {
          fail('DUPLICATE_SCRIPT', token.at, `${label}只能有一个上标；第二个上标出现在这里`);
        }
        if (!isSup && sub !== null) {
          fail('DUPLICATE_SCRIPT', token.at, `${label}只能有一个下标；第二个下标出现在这里`);
        }
        this.take();
        const content = this.parseScriptRun(token.run, token.at);
        if (isSup) sup = content;
        else sub = content;
        continue;
      }

      if (token.type === 'scriptmark') {
        const isSup = token.value === '^';
        if (isSup && sup !== null) {
          fail('DUPLICATE_SCRIPT', token.at, `${label}只能有一个上标；第二个 ^ 出现在这里`);
        }
        if (!isSup && sub !== null) {
          fail('DUPLICATE_SCRIPT', token.at, `${label}只能有一个下标；第二个 _ 出现在这里`);
        }
        this.take();
        const content = this.parseStructuralScriptContent(token);
        if (isSup) sup = content;
        else sub = content;
        continue;
      }

      break;
    }

    return { sup, sub };
  }

  /**
   * 上标字符段：先映射回 ASCII，再交给 parse()。
   * 每个字母都写成 `{x}`，避免把 `𝑠𝑖𝑛` 的字符段误读成函数名。
   */
  parseScriptRun(run, at) {
    let mini = '';
    for (const ch of run) {
      mini += isAsciiLetter(ch.codePointAt(0)) ? `{${ch}}` : ch;
    }

    let nodes;
    try {
      nodes = parse(mini);
    } catch (error) {
      if (error instanceof ParseError) {
        fail(
          error.code,
          at,
          `上/下标内容 '${run}' 无法解析：${error.message}`,
        );
      }
      throw error;
    }
    if (nodes.length !== 1) {
      fail('UNEXPECTED_TOKEN', at, `上/下标内容 '${run}' 不是单个表达式`);
    }
    return nodes;
  }

  /** 结构回退：^ ( … ) / _ ( … )，内部是完整 Unicode 表达式。 */
  parseStructuralScriptContent(markToken) {
    const next = this.peek();
    if (!(next.type === 'lpar' && next.open === '(')) {
      fail(
        'MISSING_ARGUMENT',
        next.at,
        `'${markToken.value}' 后必须是结构回退 (…)：缺少 '('`,
      );
    }
    this.take();
    const inner = this.peek();
    if (inner.type === 'rpar') {
      fail('MISSING_ARGUMENT', inner.at, '结构回退的上下标内容不能为空');
    }
    if (inner.type === 'eof') {
      fail('UNEXPECTED_TOKEN', markToken.at, "未闭合的 '('：结构回退缺少 ')'");
    }

    this.slashDepth += 1;
    let node;
    try {
      // 结构回退的内容若含样式 node，encode 的“字符段 / 结构回退”判定依赖它，
      // 所以这里产生的样式节点锁定，不允许被祖先的样式上移剥掉。
      node = this.withLock(() => this.parseRelation());
    } finally {
      this.slashDepth -= 1;
    }

    const close = this.peek();
    if (close.type !== 'rpar' || close.close !== ')') {
      fail(
        'UNEXPECTED_TOKEN',
        close.type === 'eof' ? markToken.at : close.at,
        `结构回退缺少 ')'，却遇到了 ${describe(close)}`,
      );
    }
    this.take();
    return [node];
  }

  // ------------------------------------------------------------------
  // 括号规则（encode 补的括号按最小括号去掉）
  // ------------------------------------------------------------------

  unwrapBinaryOperand(node, precedence, side) {
    const inner = groupInner(node);
    if (inner === null) return node;
    const limit = side === 'right' ? precedence + 1 : precedence;
    return nodePrecedence(inner) < limit ? inner : node;
  }

  unwrapUnaryArgument(node) {
    const inner = groupInner(node);
    if (inner === null) return node;
    return nodePrecedence(inner) < PREC.UNARY ? inner : node;
  }

  /** 分式操作数：encode 的 fracOperand 规则（含并置产物特例）。 */
  fracOperand(node, side) {
    const inner = groupInner(node);
    if (inner === null) return node;
    const unwrapped = unwrapStyle(inner);
    if (unwrapped.type === 'binary' && unwrapped.op === '*') return inner;
    const limit = side === 'right' ? PREC.MULTIPLICATIVE + 1 : PREC.MULTIPLICATIVE;
    return nodePrecedence(inner) < limit ? inner : node;
  }

  /** `^(1/n)` 的 n：powerIndexText 只在 num/sym/script 时不加括号。 */
  unwrapSlashDenominator(node) {
    const inner = groupInner(node);
    if (inner === null) return node;
    const effective = unwrapStyle(inner);
    return ['num', 'sym', 'script'].includes(effective.type) ? node : inner;
  }

  // ------------------------------------------------------------------
  // 语法辅助
  // ------------------------------------------------------------------

  precedenceOf(token) {
    if (token.type === 'charop') {
      const info = CHAR_OPERATORS[token.value];
      return info === undefined ? null : info.precedence;
    }
    if (token.type === 'binop') {
      const info = getCommand(token.op.slice(1));
      return info !== null && info.kind === 'binary' ? info.precedence : null;
    }
    return null;
  }

  binaryOpOf(token) {
    if (token.type === 'charop') return CHAR_OPERATORS[token.value].op;
    return token.op;
  }

  startsAtom(token) {
    switch (token.type) {
      case 'num':
      case 'sym':
      case 'const':
      case 'func':
      case 'text':
      case 'sqrt':
      case 'nary':
      case 'lpar':
      case 'named':
        return true;
      default:
        return false;
    }
  }

  canStartUnary(token) {
    if (token.type === 'unaryop') return true;
    if (token.type === 'charop' && (token.value === '+' || token.value === '-')) return true;
    return this.startsAtom(token);
  }
}

/** x^(1/n) 的 sup 内容是否正好是 1/den。 */
function reciprocalPower(nodes) {
  if (nodes.length !== 1) return null;
  const node = nodes[0];
  if (node.type !== 'binary' || node.op !== '/') return null;
  const left = unwrapDefaultStyle(node.left);
  if (left.type !== 'num' || left.value !== '1') return null;
  return node.right;
}

// ---------------------------------------------------------------------------
// 4. 样式归一：把“逐字符样式”收拢成最小的 style 节点
// ---------------------------------------------------------------------------

/**
 * 样式可以上移的节点：结构节点 + 函数 / 大运算符 / 上下标本身。
 * group / sqrt 不做上移目标：如果把 style 套在它们外面，encode 的
 * isAtomicArgument / sqrtBody 会把它们当成复合参数，多出一层括号，破坏 E4。
 * accent 也不上移：样式留在 base 上（`\hat{\mathrm{a}}` 是更自然的形式）。
 *
 * 被 lock 的样式叶子代表编码形状所必需的显式 style 节点（函数参数/大运算符主体
 * 的括号、上下标结构回退），上移时保留它们，只剥掉普通上下文的样式标记。
 */
const LIFT_TYPES = new Set(['binary', 'unary', 'frac', 'func', 'nary', 'script']);

function isLeafStyleWrapper(node) {
  return (
    node.type === 'style' &&
    node.body.length === 1 &&
    (node.body[0].type === 'sym' || node.body[0].type === 'num')
  );
}

/**
 * 收集叶子样式，供“最大同一样式子式”归一使用。
 * 锁定叶子（locked）也计入：它们代表编码形状所需的显式样式，上移时保留即可。
 */
function collectLeafStyles(node, out) {
  if (isLeafStyleWrapper(node)) {
    out.add(node.variant);
    return;
  }
  switch (node.type) {
    case 'sym':
    case 'num':
    case 'text':
      return;
    case 'binary':
      collectLeafStyles(node.left, out);
      collectLeafStyles(node.right, out);
      return;
    case 'unary':
      collectLeafStyles(node.arg, out);
      return;
    case 'group':
      for (const child of node.body) collectLeafStyles(child, out);
      return;
    case 'frac':
      for (const child of node.num) collectLeafStyles(child, out);
      for (const child of node.den) collectLeafStyles(child, out);
      return;
    case 'sqrt':
      for (const child of node.index ?? []) collectLeafStyles(child, out);
      for (const child of node.body) collectLeafStyles(child, out);
      return;
    case 'script':
      collectLeafStyles(node.base, out);
      for (const child of node.sup ?? []) collectLeafStyles(child, out);
      for (const child of node.sub ?? []) collectLeafStyles(child, out);
      return;
    case 'nary':
      for (const child of node.sub ?? []) collectLeafStyles(child, out);
      for (const child of node.sup ?? []) collectLeafStyles(child, out);
      for (const child of node.body) collectLeafStyles(child, out);
      return;
    case 'accent':
      collectLeafStyles(node.base, out);
      return;
    case 'style':
      for (const child of node.body) collectLeafStyles(child, out);
      return;
    case 'func':
      collectLeafStyles(node.arg, out);
      return;
    default:
  }
}

function mapChildren(node, fn) {
  switch (node.type) {
    case 'binary':
      return binary(node.op, fn(node.left), fn(node.right));
    case 'unary':
      return unary(node.op, fn(node.arg));
    case 'group':
      return group(node.open, node.close, node.body.map(fn));
    case 'script':
      return script(
        fn(node.base),
        node.sup === null ? null : node.sup.map(fn),
        node.sub === null ? null : node.sub.map(fn),
      );
    case 'frac':
      return frac(node.num.map(fn), node.den.map(fn));
    case 'sqrt':
      return sqrt(node.index === null ? null : node.index.map(fn), node.body.map(fn));
    case 'nary':
      return nary(
        node.op,
        node.sub === null ? null : node.sub.map(fn),
        node.sup === null ? null : node.sup.map(fn),
        node.body.map(fn),
      );
    case 'accent':
      return accent(node.mark, fn(node.base));
    case 'style':
      return style(node.variant, node.body.map(fn));
    case 'func':
      return func(node.name, fn(node.arg));
    default:
      return node;
  }
}

function stripStyles(node, locked) {
  if (isLeafStyleWrapper(node)) {
    if (locked.has(node)) return node;
    return stripStyles(node.body[0], locked);
  }
  return mapChildren(node, (child) => stripStyles(child, locked));
}

function fuseStyles(node, locked) {
  if (isLeafStyleWrapper(node)) {
    if (locked.has(node)) return node;
    return node.variant === 'italic' ? node.body[0] : node;
  }
  if (node.type === 'sym' || node.type === 'num' || node.type === 'text') return node;

  if (LIFT_TYPES.has(node.type)) {
    const styles = new Set();
    collectLeafStyles(node, styles);
    if (styles.size === 1) {
      const [variant] = styles;
      if (variant === 'italic') return stripStyles(node, locked);
      return style(variant, [stripStyles(node, locked)]);
    }
    return mapChildren(node, (child) => fuseStyles(child, locked));
  }

  // 其余节点（accent / group / sqrt）是样式屏障：样式留在内部。
  return mapChildren(node, (child) => fuseStyles(child, locked));
}

// ---------------------------------------------------------------------------
// 5. 入口
// ---------------------------------------------------------------------------

/**
 * 把一段 Unicode 公式解回规范 ASCII LaTeX。
 *
 * @param {string} unicode encode 在 strict / lossy 档产出的串
 * @returns {{ok:true, latex:string}
 *          | {ok:false, error:string, at:[number,number], message:string}}
 *          `at` 是**码位下标**区间（不是 UTF-16 下标）。
 */
export function decode(unicode) {
  if (typeof unicode !== 'string') {
    return {
      ok: false,
      error: 'UNEXPECTED_TOKEN',
      at: [0, 0],
      message: 'decode() 的输入必须是字符串',
    };
  }

  const nfc = nfcViolation(unicode);
  if (nfc !== null) {
    return { ok: false, error: 'NORMALIZED_INPUT', at: nfc.at, message: nfc.message };
  }

  try {
    const tokens = scan(unicode);
    const parser = new DecoderParser(tokens);
    const parsed = parser.parseAll();
    // 空公式是合法输入：parse('') → []、encode('') → ''，往返是 '' → '' → ''。
    const latex = parsed === null ? '' : toLatex(fuseStyles(parsed, parser.locked));
    return { ok: true, latex };
  } catch (error) {
    if (error instanceof DecodeError) {
      return {
        ok: false,
        error: error.code,
        at: [error.at[0], error.at[1]],
        message: error.message,
      };
    }
    if (error instanceof ParseError) {
      return {
        ok: false,
        error: error.code,
        at: [error.at[0], error.at[1]],
        message: error.message,
      };
    }
    const cpLength = Array.from(unicode).length;
    return {
      ok: false,
      error: 'AMBIGUOUS',
      at: [0, cpLength],
      message: `内部解码错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
