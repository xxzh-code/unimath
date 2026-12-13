/**
 * M1 语法分析：token 序列 → Node[]（一个"行"）。
 *
 * 优先级（低 → 高，契约 §6.1）：
 *   关系 < 加减 < 乘除 < 隐式乘（并置） < 一元 < 上下标 < 原子
 *
 * 两条容易看错的硬规则（§5.3 / lead 确认）：
 *   - 隐式乘记作 binary op:'*'，显式 \cdot 记作 binary op:'\\cdot'，二者不合并；
 *   - \sum 与 \sin 的参数是"下一个 atom"，多项必须先用 {…} 包起来。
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
  setSpan,
  sqrt,
  style,
  sym,
  text,
  unary,
} from './ast.js';
import {
  CHAR_OPERATORS,
  COMMAND_KINDS,
  IMPLICIT_MUL_OP,
  MAX_NAMED_DEPTH,
  NAMED_ENVIRONMENTS,
  PRECEDENCE,
  getCommand,
  isAtomStartCommand,
  isUnaryCommand,
} from './commands.js';
import { fail } from './errors.js';
import { tokenize } from './tokenize.js';

/** 防 DoS 的嵌套深度上限。 */
export const MAX_DEPTH = 200;

/** 空花括号 / 空分组在表达式位置的占位符。 */
const EMPTY = Symbol('empty');

const CHAR = (value) => ({ type: 'char', value });
const CMD = (value) => ({ type: 'command', value });

const STOP_BRACE = Object.freeze([CHAR('}')]);
const STOP_ESCAPED_BRACE = Object.freeze([CMD('}')]);
const STOP_RPAREN = Object.freeze([CHAR(')')]);
const STOP_RBRACKET = Object.freeze([CHAR(']')]);

/** 环境单元格的终止符（04 §17.2）：列 `&`、行 `\\`、环境结束 `\end`。 */
const STOP_ENV_CELL = Object.freeze([CHAR('&'), CMD('\\'), CMD('end')]);

/**
 * 解析一行 LaTeX（不含 $ 定界）。
 *
 * @param {string} source 纯 ASCII 源文本
 * @returns {import('./ast.js').Node[]}
 */
export function parse(source) {
  if (typeof source !== 'string') {
    throw new TypeError('parse() 需要一个字符串');
  }
  const tokens = tokenize(source);
  return new Parser(source, tokens).parseAll();
}

class Parser {
  constructor(source, tokens) {
    this.source = source;
    this.tokens = tokens;
    this.index = 0;
    this.depth = 0;
    // 04 §17.5：命名结构（矩阵/cases/overbrace）另有独立的嵌套上限 2。
    this.namedDepth = 0;
  }

  parseAll() {
    return this.parseRow(null);
  }

  // ------------------------------------------------------------------
  // token 游标
  // ------------------------------------------------------------------

  peek(offset = 0) {
    const index = Math.min(this.index + offset, this.tokens.length - 1);
    return this.tokens[index];
  }

  consume() {
    const token = this.peek();
    if (token.type !== 'eof') this.index += 1;
    return token;
  }

  isChar(value) {
    const token = this.peek();
    return token.type === 'char' && token.value === value;
  }

  isCommand(value) {
    const token = this.peek();
    return token.type === 'command' && token.value === value;
  }

  range(token) {
    return [token.start, token.end];
  }

  /** 最近一个已消费 token 的结束位置；用于给复合节点取右边界。 */
  lastEnd() {
    return this.tokens[Math.max(0, this.index - 1)].end;
  }

  describe(token) {
    switch (token.type) {
      case 'eof':
        return '输入结束';
      case 'command':
        return `命令 '\\${token.value}'`;
      case 'num':
        return `数字 '${token.value}'`;
      case 'sym':
        return `字母 '${token.value}'`;
      case 'char':
        return `字符 '${token.value}'`;
      default:
        return `token '${String(token.value)}'`;
    }
  }

  atStop(stops) {
    const token = this.peek();
    if (token.type === 'eof') return true;
    if (stops === null) return false;
    for (const stop of stops) {
      if (token.type === stop.type && token.value === stop.value) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------
  // 优先级链
  // ------------------------------------------------------------------

  /** 最低层：关系（左结合）。 */
  parseRelation() {
    let left = this.parseAdditive();
    for (;;) {
      const token = this.peek();
      const op = this.binaryOp(token, PRECEDENCE.RELATION);
      if (op === null) break;
      this.consume();
      this.requireLeftOperand(left, token);
      const right = this.parseAdditive();
      left = this.makeBinary(op, left, right, token);
    }
    return left;
  }

  /** 加减（左结合）。 */
  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      const token = this.peek();
      const op = this.binaryOp(token, PRECEDENCE.ADDITIVE);
      if (op === null) break;
      this.consume();
      this.requireLeftOperand(left, token);
      const right = this.parseMultiplicative();
      left = this.makeBinary(op, left, right, token);
    }
    return left;
  }

  /** 乘除（左结合）。只认 \times \div \cdot \ast \circ \cap \land；不认字符 * 与 /。 */
  parseMultiplicative() {
    let left = this.parseImplicit();
    for (;;) {
      const token = this.peek();
      const op = this.binaryOp(token, PRECEDENCE.MULTIPLICATIVE);
      if (op === null) break;
      this.consume();
      this.requireLeftOperand(left, token);
      const right = this.parseImplicit();
      left = this.makeBinary(op, left, right, token);
    }
    return left;
  }

  /** 隐式乘：并置，优先级高于显式乘除，低于一元。 */
  parseImplicit() {
    let left = this.parseUnary();
    while (
      this.startsAtom(this.peek()) ||
      this.isPrefixCommand(this.peek())
    ) {
      const right = this.parseUnary();
      if (right === EMPTY) continue;
      if (left === EMPTY) {
        left = right;
        continue;
      }
      left = binary(IMPLICIT_MUL_OP, left, right);
    }
    return left;
  }

  /**
   * 一元运算：字符 + / -，以及前缀命令 \neg、\forall、\exists。
   * 前缀命令的参数规则与 \sin 一致，取下一个 atom；但为了 \neg\neg p
   * 能嵌套，这里用 parseUnary 递归，而不是 parseScript。
   */
  parseUnary() {
    const token = this.peek();

    if (token.type === 'char' && (token.value === '+' || token.value === '-')) {
      return this.withDepth(token, () => {
        this.consume();
        const next = this.peek();
        if (!this.canStartUnary(next)) {
          this.missingArgument(
            `一元运算符 '${token.value}' 后缺少表达式`,
            next,
          );
        }
        const arg = this.parseUnary();
        if (arg === EMPTY) {
          this.missingArgument(
            `一元运算符 '${token.value}' 后缺少表达式`,
            next,
          );
        }
        return unary(token.value, arg);
      });
    }

    if (token.type === 'command') {
      const info = getCommand(token.value);
      if (isUnaryCommand(info)) {
        return this.withDepth(token, () => {
          this.consume();
          const next = this.peek();
          if (!this.canStartUnary(next)) {
            this.missingArgument(`'\\${token.value}' 后缺少表达式`, next);
          }
          const arg = this.parseUnary();
          if (arg === EMPTY) {
            this.missingArgument(`'\\${token.value}' 后缺少表达式`, next);
          }
          return unary(info.op, arg);
        });
      }
    }

    return this.parseScript();
  }

  /** 上下标：底数 + 任意顺序的 ^ / _，各最多一次。 */
  parseScript() {
    const base = this.parsePrimary();
    if (base === EMPTY) return EMPTY;

    let sup = null;
    let sub = null;

    for (;;) {
      const token = this.peek();
      if (
        token.type !== 'char' ||
        (token.value !== '^' && token.value !== '_')
      ) {
        break;
      }
      this.consume();

      if (token.value === '^' && sup !== null) {
        fail(
          'DUPLICATE_SCRIPT',
          this.range(token),
          '同一个底数只能有一个上标；第二个 ^ 出现在这里',
        );
      }
      if (token.value === '_' && sub !== null) {
        fail(
          'DUPLICATE_SCRIPT',
          this.range(token),
          '同一个底数只能有一个下标；第二个 _ 出现在这里',
        );
      }

      const argument = this.parseScriptArgument(token);
      if (token.value === '^') sup = argument;
      else sub = argument;
    }

    if (sup === null && sub === null) return base;
    return script(base, sup, sub);
  }

  // ------------------------------------------------------------------
  // 原子
  // ------------------------------------------------------------------

  parsePrimary() {
    const token = this.peek();
    return this.withDepth(token, () => this.parsePrimaryInner(token));
  }

  parsePrimaryInner(token) {
    switch (token.type) {
      case 'num':
        this.consume();
        return num(token.value);

      case 'sym':
        this.consume();
        // 单字母标识符：span 就是该字符在源里的区间。
        return setSpan(sym(token.value), token.start, token.end);

      case 'char':
        if (token.value === '{') {
          const { body, open } = this.parseBracedGroup('花括号分组');
          if (body.length === 0) return EMPTY;
          if (body.length === 1) return body[0];
          fail(
            'UNEXPECTED_TOKEN',
            this.range(open),
            '花括号内出现多个表达式，但缺少把它们连接起来的运算符',
          );
        }
        if (token.value === '(') return this.parseDelimited('(', ')');
        if (token.value === '[') return this.parseDelimited('[', ']');
        if (token.value === '^' || token.value === '_') {
          fail(
            'UNEXPECTED_TOKEN',
            this.range(token),
            `'${token.value}' 前缺少底数`,
          );
        }
        fail(
          'UNEXPECTED_TOKEN',
          this.range(token),
          `意外的字符 '${token.value}'`,
        );

      case 'command':
        return this.parseCommand(token);

      case 'eof':
        fail('UNEXPECTED_TOKEN', this.range(token), '表达式意外结束');

      default:
        fail(
          'UNEXPECTED_TOKEN',
          this.range(token),
          `无法解析的记号 ${this.describe(token)}`,
        );
    }
  }

  parseDelimited(open, close) {
    const openToken = this.consume();
    const body = this.parseRow([CHAR(close)]);
    this.expectClose(CHAR(close), openToken, open, close);
    return group(open, close, body);
  }

  /** \frac{a}{b} 这类强制花括号参数。返回 { body, open }。 */
  parseBracedGroup(label) {
    const open = this.peek();
    if (open.type !== 'char' || open.value !== '{') {
      this.missingArgument(
        `${label} 缺少 {…} 参数，却在 ${this.describe(open)} 处中断`,
        open,
      );
    }
    this.consume();
    const body = this.parseRow(STOP_BRACE);
    this.expectClose(STOP_BRACE[0], open, '{', '}');
    return { body, open };
  }

  // ------------------------------------------------------------------
  // 命令
  // ------------------------------------------------------------------

  parseCommand(token) {
    const info = getCommand(token.value);
    if (info === null) {
      fail(
        'UNSUPPORTED_COMMAND',
        this.range(token),
        `不支持的命令 '\\${token.value}'；M1 只接受可逆契约 §4.2 的严格层命令`,
      );
    }

    this.consume();

    switch (info.kind) {
      case COMMAND_KINDS.SYM:
        // 希腊字母 / 常数命令：span 覆盖整个命令（如 `\pi`）。
        return setSpan(sym(info.name), token.start, token.end);

      case COMMAND_KINDS.GROUP_OPEN: {
        const body = this.parseRow(STOP_ESCAPED_BRACE);
        this.expectClose(STOP_ESCAPED_BRACE[0], token, '\\{', '\\}');
        return group(info.open, info.close, body);
      }

      case COMMAND_KINDS.GROUP_CLOSE:
        fail(
          'UNEXPECTED_TOKEN',
          this.range(token),
          "没有匹配的 '\\{' 的 '\\}'",
        );
        break;

      case COMMAND_KINDS.BINARY:
        fail(
          'UNEXPECTED_TOKEN',
          this.range(token),
          `二元运算符 '\\${token.value}' 缺少左操作数`,
        );
        break;

      case COMMAND_KINDS.UNARY:
        fail(
          'UNEXPECTED_TOKEN',
          this.range(token),
          `前缀运算符 '\\${token.value}' 不能出现在这里`,
        );
        break;

      case COMMAND_KINDS.FRAC:
        return this.parseFrac();

      case COMMAND_KINDS.SQRT:
        return this.parseSqrt(token);

      case COMMAND_KINDS.NARY:
        return this.parseNary(token, info);

      case COMMAND_KINDS.ACCENT:
        return this.parseAccent(token, info);

      case COMMAND_KINDS.STYLE:
        return this.parseStyle(token, info);

      case COMMAND_KINDS.FUNC:
        return this.parseFunc(token, info);

      case COMMAND_KINDS.TEXT:
        return this.parseText(token);

      case COMMAND_KINDS.ENV_BEGIN:
        return this.parseEnvironment(token);

      case COMMAND_KINDS.ENV_END:
        fail(
          'UNEXPECTED_TOKEN',
          this.range(token),
          "没有匹配的 '\\begin{…}' 的 '\\end{…}'",
        );
        break;

      case COMMAND_KINDS.OVERBRACE:
        return this.parseOverbrace();

      default:
        fail(
          'UNSUPPORTED_COMMAND',
          this.range(token),
          `命令 '\\${token.value}' 在 M1 中没有可用的构造规则`,
        );
    }
  }

  parseFrac() {
    const first = this.parseBracedGroup('\\frac 的第一个参数');
    if (first.body.length === 0) {
      fail(
        'MISSING_ARGUMENT',
        this.range(first.open),
        '\\frac 的分子不能为空',
      );
    }
    const second = this.parseBracedGroup('\\frac 的第二个参数');
    if (second.body.length === 0) {
      fail(
        'MISSING_ARGUMENT',
        this.range(second.open),
        '\\frac 的分母不能为空',
      );
    }
    return frac(first.body, second.body);
  }

  parseSqrt(commandToken) {
    let index = null;

    if (this.isChar('[')) {
      const open = this.consume();
      const body = this.parseRow(STOP_RBRACKET);
      this.expectClose(STOP_RBRACKET[0], open, '[', ']');
      if (body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(open),
          '\\sqrt 的根指数不能为空',
        );
      }
      index = body;
    }

    let body;
    if (this.isChar('{')) {
      const argument = this.parseBracedGroup('\\sqrt 的参数');
      if (argument.body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(argument.open),
          '\\sqrt 的根式内容不能为空',
        );
      }
      body = argument.body;
    } else {
      body = this.parseSingleAtomArgument('\\sqrt');
    }

    return sqrt(index, body);
  }

  parseNary(commandToken, info) {
    let sub = null;
    let sup = null;

    for (;;) {
      const token = this.peek();
      if (
        token.type !== 'char' ||
        (token.value !== '^' && token.value !== '_')
      ) {
        break;
      }
      this.consume();

      if (token.value === '^' && sup !== null) {
        fail(
          'DUPLICATE_SCRIPT',
          this.range(token),
          '\\sum 类运算符只能有一个上标；第二个 ^ 出现在这里',
        );
      }
      if (token.value === '_' && sub !== null) {
        fail(
          'DUPLICATE_SCRIPT',
          this.range(token),
          '\\sum 类运算符只能有一个下标；第二个 _ 出现在这里',
        );
      }

      const argument = this.parseScriptArgument(token);
      if (token.value === '^') sup = argument;
      else sub = argument;
    }

    let body;
    if (this.isChar('{')) {
      const argument = this.parseBracedGroup(`\\${commandToken.value} 的主体`);
      if (argument.body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(argument.open),
          `\\${commandToken.value} 的主体不能为空`,
        );
      }
      body = argument.body;
    } else {
      const next = this.peek();
      const message = `\\${commandToken.value} 缺少主体（下一个 atom）`;
      if (!this.startsAtom(next)) {
        this.missingArgument(message, next);
      }
      const node = this.parseScript();
      if (node === EMPTY) {
        this.missingArgument(message, next);
      }
      body = [node];
    }

    return nary(info.op, sub, sup, body);
  }

  parseAccent(commandToken, info) {
    let base;

    if (this.isChar('{')) {
      const argument = this.parseBracedGroup(`\\${commandToken.value} 的参数`);
      if (argument.body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(argument.open),
          `\\${commandToken.value} 的重音对象不能为空`,
        );
      }
      // 花括号只影响结合；组内多个节点已在 parseRow 里合成一个并置 product。
      if (argument.body.length !== 1) {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(argument.open),
          `\\${commandToken.value} 的重音对象必须是单个表达式`,
        );
      }
      base = argument.body[0];
    } else {
      const next = this.peek();
      const message = `\\${commandToken.value} 缺少重音对象（下一个 atom）`;
      if (!this.startsAtom(next)) {
        this.missingArgument(message, next);
      }
      base = this.parsePrimary();
      if (base === EMPTY) {
        this.missingArgument(message, next);
      }
    }

    return accent(info.mark, base);
  }

  parseStyle(commandToken, info) {
    let node;
    if (this.isChar('{')) {
      const argument = this.parseBracedGroup(`\\${commandToken.value} 的参数`);
      if (argument.body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(argument.open),
          `\\${commandToken.value} 的样式作用对象不能为空`,
        );
      }
      node = style(info.variant, argument.body);
    } else {
      node = style(
        info.variant,
        this.parseSingleAtomArgument(`\\${commandToken.value}`),
      );
    }
    // 整个 `\command{…}`（或单 atom 形式）在源里的范围。
    return setSpan(node, commandToken.start, this.lastEnd());
  }

  parseFunc(commandToken, info) {
    if (this.isChar('{')) {
      const argument = this.parseBracedGroup(`\\${commandToken.value} 的参数`);
      if (argument.body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(argument.open),
          `\\${commandToken.value} 的参数不能为空`,
        );
      }
      if (argument.body.length !== 1) {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(argument.open),
          `\\${commandToken.value} 的参数必须是单个表达式`,
        );
      }
      const node = func(info.name, argument.body[0]);
      // 契约 §6.4 末段：\sin{x}^2 的 script 底数仍是 group。
      // 这里把花括号参数包成可见圆括号，与 \sin^2{x} 的 script{base:func}
      // 保持不同 AST（数学等价，但后者才归函数上标）。
      if (this.isChar('^') || this.isChar('_')) {
        return group('(', ')', [node]);
      }
      return node;
    }

    // 契约 §6.4「函数上标」：紧邻函数名的 ^ / _ 落在函数名上，
    // 先吃掉它们，再读一个 atom 作为参数。
    const { sup, sub } = this.parseFuncScripts(commandToken);

    const next = this.peek();
    const message = `\\${commandToken.value} 缺少参数（下一个 atom）`;

    let argument;
    if (this.isChar('{')) {
      const braced = this.parseBracedGroup(`\\${commandToken.value} 的参数`);
      if (braced.body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(braced.open),
          `\\${commandToken.value} 的参数不能为空`,
        );
      }
      if (braced.body.length !== 1) {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(braced.open),
          `\\${commandToken.value} 的参数必须是单个表达式`,
        );
      }
      argument = braced.body[0];
    } else {
      if (!this.startsAtom(next)) {
        this.missingArgument(message, next);
      }
      argument = this.parseScript();
      if (argument === EMPTY) {
        this.missingArgument(message, next);
      }
    }

    const base = func(info.name, argument);
    if (sup === null && sub === null) return base;
    return script(base, sup, sub);
  }

  /**
   * 函数名后紧邻的 ^ / _（契约 §6.4「函数上标」）。
   * 与 \sum 的上下限一样：各最多一次，内容走 parseScriptArgument。
   */
  parseFuncScripts(commandToken) {
    let sup = null;
    let sub = null;

    for (;;) {
      const token = this.peek();
      if (
        token.type !== 'char' ||
        (token.value !== '^' && token.value !== '_')
      ) {
        break;
      }
      this.consume();

      if (token.value === '^' && sup !== null) {
        fail(
          'DUPLICATE_SCRIPT',
          this.range(token),
          `\\${commandToken.value} 的函数名只能有一个上标；第二个 ^ 出现在这里`,
        );
      }
      if (token.value === '_' && sub !== null) {
        fail(
          'DUPLICATE_SCRIPT',
          this.range(token),
          `\\${commandToken.value} 的函数名只能有一个下标；第二个 _ 出现在这里`,
        );
      }

      const argument = this.parseScriptArgument(token);
      if (token.value === '^') sup = argument;
      else sub = argument;
    }

    return { sup, sub };
  }

  parseText(commandToken) {
    const open = this.peek();
    if (open.type !== 'char' || open.value !== '{') {
      this.missingArgument('\\text 需要 {…} 参数', open);
    }
    this.consume();

    let nesting = 1;
    let cursor = this.index;
    const tokens = this.tokens;

    for (; cursor < tokens.length; cursor += 1) {
      const token = tokens[cursor];
      if (token.type === 'eof') break;
      if (token.type === 'char' && token.value === '{') nesting += 1;
      else if (token.type === 'char' && token.value === '}') {
        nesting -= 1;
        if (nesting === 0) break;
      }
      if (nesting > MAX_DEPTH) {
        fail(
          'DEPTH_LIMIT',
          this.range(open),
          `\\text 的花括号嵌套超过 ${MAX_DEPTH} 层`,
        );
      }
    }

    if (cursor >= tokens.length || tokens[cursor].type === 'eof') {
      fail(
        'UNEXPECTED_TOKEN',
        this.range(open),
        '未闭合的 \\text{…}：缺少 }',
      );
    }

    const close = tokens[cursor];
    const value = this.source.slice(open.end, close.start);
    this.index = cursor + 1;
    return text(value);
  }

  // ------------------------------------------------------------------
  // 命名结构（04 §17）
  // ------------------------------------------------------------------

  /**
   * `\begin{NAME}` … `\end{NAME}` → `named(NAME, 行数组)`。
   * args 的形状按 04 §17.3 的 `Node[][]`：每个元素是一行，行内每个元素是一个
   * 单元格节点。空单元格 / 空行在 04 §17.2 点名要 `NOT_ENCODABLE`，这里直接抛，
   * encode 捕获后原样返回（parse 的失败码会进入 `encode().error`）。
   */
  parseEnvironment(beginToken) {
    this.namedDepth += 1;
    if (this.namedDepth > MAX_NAMED_DEPTH) {
      this.namedDepth -= 1;
      fail(
        'DEPTH_LIMIT',
        this.range(beginToken),
        `命名结构嵌套超过 ${MAX_NAMED_DEPTH} 层`,
      );
    }

    try {
      const { name, at } = this.readEnvironmentName('begin');
      if (!NAMED_ENVIRONMENTS.includes(name)) {
        fail(
          'UNSUPPORTED_COMMAND',
          at,
          `不支持的环境名 '${name}'；04 §17.1 只接受 ${NAMED_ENVIRONMENTS.join(' / ')}`,
        );
      }
      const rows = this.parseEnvironmentBody(beginToken, name);
      return named(name, rows);
    } finally {
      this.namedDepth -= 1;
    }
  }

  /** 读取 `{NAME}`；返回环境名与名字在源里的区间。 */
  readEnvironmentName(label) {
    const open = this.peek();
    if (open.type !== 'char' || open.value !== '{') {
      this.missingArgument(`\\${label} 后缺少 {环境名}`, open);
    }
    this.consume();

    let name = '';
    let first = null;

    for (;;) {
      const token = this.peek();
      if (token.type === 'eof') {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(open),
          `未闭合的 {环境名}：\\${label}{…} 缺少 }`,
        );
      }
      if (token.type === 'char' && token.value === '}') {
        this.consume();
        if (first === null) {
          fail('UNEXPECTED_TOKEN', this.range(open), '环境名不能为空');
        }
        return { name, at: [first.start, token.end] };
      }
      if (token.type !== 'sym') {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(token),
          '环境名只能由 ASCII 字母组成',
        );
      }
      if (first === null) first = token;
      name += token.value;
      this.consume();
    }
  }

  /** 循环读取单元格，直到同名 `\end{NAME}`。 */
  parseEnvironmentBody(beginToken, name) {
    const rows = [];
    let cells = [];

    for (;;) {
      const cell = this.parseRow(STOP_ENV_CELL);
      if (cell.length === 0) {
        const token = this.peek();
        fail(
          'NOT_ENCODABLE',
          this.range(token),
          `${name} 里不能有空单元格或空行（04 §17.2）`,
        );
      }
      if (cell.length !== 1) {
        // parseRow 一次只返回一个完整表达式；这里防御的是未来语法改动。
        fail(
          'UNEXPECTED_TOKEN',
          this.range(this.peek()),
          `${name} 的一个单元格必须是单个表达式`,
        );
      }
      cells.push(cell[0]);
      const token = this.peek();

      if (token.type === 'char' && token.value === '&') {
        this.consume();
        continue;
      }

      if (token.type === 'command' && token.value === '\\') {
        this.consume();
        rows.push(cells);
        cells = [];
        continue;
      }

      if (token.type === 'command' && token.value === 'end') {
        this.consume();
        const end = this.readEnvironmentName('end');
        if (end.name !== name) {
          fail(
            'UNEXPECTED_TOKEN',
            end.at,
            `\\begin{${name}} 必须以 \\end{${name}} 结束，却遇到了 \\end{${end.name}}`,
          );
        }
        rows.push(cells);
        return rows;
      }

      if (token.type === 'eof') {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(beginToken),
          `未闭合的 \\begin{${name}}：缺少 \\end{${name}}`,
        );
      }

      fail(
        'UNEXPECTED_TOKEN',
        this.range(token),
        `此处应为 '&'、'\\\\' 或 \\end{${name}}，却遇到了 ${this.describe(token)}`,
      );
    }
  }

  /**
   * `\overbrace{body}` 或 `\overbrace{body}^{label}` → `named('overbrace', args)`。
   * 标签只允许一个槽；第二个 `^` 按 04 §17.5 视为重复上标。
   */
  parseOverbrace() {
    const argument = this.parseBracedGroup('\\overbrace 的主体');
    if (argument.body.length === 0) {
      fail(
        'MISSING_ARGUMENT',
        this.range(argument.open),
        '\\overbrace 的主体不能为空',
      );
    }

    const args = [argument.body];
    let label = null;

    for (;;) {
      const token = this.peek();
      if (token.type !== 'char' || token.value !== '^') break;
      this.consume();

      if (label !== null) {
        fail(
          'DUPLICATE_SCRIPT',
          this.range(token),
          '\\overbrace 只能有一个标签；第二个 ^ 出现在这里',
        );
      }
      label = this.parseScriptArgument(token);
    }

    if (label !== null) args.push(label);
    return named('overbrace', args);
  }

  // ------------------------------------------------------------------
  // 参数辅助
  // ------------------------------------------------------------------

  /** 一个不带上下标的 atom 参数，用于 \sqrt / \mathbf 这类允许单 atom 的命令。 */
  parseSingleAtomArgument(commandLabel) {
    const next = this.peek();
    const message = `${commandLabel} 缺少参数（下一个 atom）`;
    if (!this.startsAtom(next)) {
      this.missingArgument(message, next);
    }
    const node = this.parsePrimary();
    if (node === EMPTY) {
      this.missingArgument(message, next);
    }
    return [node];
  }

  /** ^ 或 _ 后面的参数：{…} 或下一个 atom（不带附加上下标，避免 x^y^z 被吞成嵌套）。 */
  parseScriptArgument(scriptToken) {
    if (this.isChar('{')) {
      const argument = this.parseBracedGroup('上下标');
      if (argument.body.length === 0) {
        fail(
          'MISSING_ARGUMENT',
          this.range(argument.open),
          '上下标的内容不能为空',
        );
      }
      if (argument.body.length !== 1) {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(argument.open),
          '上下标的内容必须是单个表达式',
        );
      }
      return argument.body;
    }

    const next = this.peek();
    const message = `'${scriptToken.value}' 后缺少上下标内容`;
    if (!this.startsAtom(next)) {
      this.missingArgument(message, next);
    }
    const node = this.parsePrimary();
    if (node === EMPTY) {
      this.missingArgument(message, next);
    }
    return [node];
  }

  // ------------------------------------------------------------------
  // 通用工具
  // ------------------------------------------------------------------

  /**
   * 参数缺失时优先报未知命令：契约第 8 条要求未知命令在任何位置都报
   * UNSUPPORTED_COMMAND，而不是被“缺参数”掩盖。
   */
  missingArgument(message, token) {
    if (token.type === 'command' && getCommand(token.value) === null) {
      fail(
        'UNSUPPORTED_COMMAND',
        this.range(token),
        `不支持的命令 '\\${token.value}'；M1 只接受可逆契约 §4.2 的严格层命令`,
      );
    }
    fail('MISSING_ARGUMENT', this.range(token), message);
  }

  binaryOp(token, precedence) {
    if (token.type === 'char') {
      const info = CHAR_OPERATORS[token.value];
      return info !== undefined && info.precedence === precedence
        ? info.op
        : null;
    }
    if (token.type === 'command') {
      const info = getCommand(token.value);
      return info !== null &&
        info.kind === COMMAND_KINDS.BINARY &&
        info.precedence === precedence
        ? info.op
        : null;
    }
    return null;
  }

  requireLeftOperand(left, operatorToken) {
    if (left === EMPTY) {
      fail(
        'UNEXPECTED_TOKEN',
        this.range(operatorToken),
        `运算符 ${this.describe(operatorToken)} 缺少左操作数`,
      );
    }
  }

  makeBinary(op, left, right, operatorToken) {
    if (right === EMPTY) {
      fail(
        'MISSING_ARGUMENT',
        this.range(operatorToken),
        `运算符 ${this.describe(operatorToken)} 缺少右操作数`,
      );
    }
    return binary(op, left, right);
  }

  startsAtom(token) {
    if (token.type === 'num' || token.type === 'sym') return true;
    if (token.type === 'char') {
      return token.value === '{' || token.value === '(' || token.value === '[';
    }
    if (token.type === 'command') {
      return isAtomStartCommand(getCommand(token.value));
    }
    return false;
  }

  /** 当前 token 是否是前缀一元命令（\neg / \forall / \exists）。 */
  isPrefixCommand(token) {
    if (token.type !== 'command') return false;
    return isUnaryCommand(getCommand(token.value));
  }

  /** 一元运算符后面能否接一个表达式。 */
  canStartUnary(token) {
    if (this.isPrefixCommand(token)) return true;
    if (token.type === 'char' && (token.value === '+' || token.value === '-')) {
      return true;
    }
    return this.startsAtom(token);
  }

  expectClose(stopToken, openToken, openText, closeText) {
    const token = this.peek();
    if (token.type === stopToken.type && token.value === stopToken.value) {
      this.consume();
      return;
    }
    if (token.type === 'eof') {
      fail(
        'UNEXPECTED_TOKEN',
        this.range(openToken),
        `未闭合的 '${openText}'：缺少 '${closeText}'`,
      );
    }
    fail(
      'UNEXPECTED_TOKEN',
      this.range(token),
      `此处应为 '${closeText}'，却遇到了 ${this.describe(token)}`,
    );
  }

  parseRow(stops) {
    const nodes = [];
    while (!this.atStop(stops)) {
      const before = this.index;
      const node = this.parseRelation();
      if (this.index === before) {
        fail(
          'UNEXPECTED_TOKEN',
          this.range(this.peek()),
          `无法解析 ${this.describe(this.peek())}`,
        );
      }
      if (node !== EMPTY) nodes.push(node);
    }
    return nodes;
  }

  withDepth(token, callback) {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) {
      this.depth -= 1;
      fail(
        'DEPTH_LIMIT',
        this.range(token),
        `表达式嵌套超过 ${MAX_DEPTH} 层`,
      );
    }
    try {
      return callback();
    } finally {
      this.depth -= 1;
    }
  }
}
