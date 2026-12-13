/**
 * M1 命令表：命令名（不带反斜杠）→ 节点种类 / 操作符 / 优先级 / 层。
 *
 * 范围来自 docs/04-可逆性契约.md §4.2 的严格层，外加：
 *   - \overline：节点类型 accent 明确有 overline，§6.5 也把它当重音回退；
 *   - \text：§4.5 已把它升入严格层，节点类型 text 明确存在。
 *
 * 命名结构（04 §17）：\begin / \end 是环境定界控制字，\overbrace 是独立的
 * 命名结构命令；环境名本身只认 NAMED_ENVIRONMENTS 白名单。
 *
 * 优先级：契约 §6.1 只钉死了 关系 < 加减 < 乘除 < 隐式乘 < 一元 < 上下标 < 原子。
 * 逻辑与集合命令不在表里逐项出现，这里按通常数学惯例放：
 *   \land / \cap 归乘除，\lor / \cup / \setminus 归加减，
 *   \implies / \iff / \to / \mapsto 归关系。
 */

/** 二元优先级（低 → 高）。 */
export const PRECEDENCE = Object.freeze({
  RELATION: 'relation',
  ADDITIVE: 'additive',
  MULTIPLICATIVE: 'multiplicative',
});

/** 隐式乘（并置）在 AST 里的 op；显式 \cdot 保留为 '\\cdot'，二者不合并。 */
export const IMPLICIT_MUL_OP = '*';

/** 节点种类。 */
export const COMMAND_KINDS = Object.freeze({
  SYM: 'sym',
  BINARY: 'binary',
  UNARY: 'unary',
  FRAC: 'frac',
  SQRT: 'sqrt',
  NARY: 'nary',
  ACCENT: 'accent',
  STYLE: 'style',
  FUNC: 'func',
  TEXT: 'text',
  GROUP_OPEN: 'groupOpen',
  GROUP_CLOSE: 'groupClose',
  ENV_BEGIN: 'envBegin',
  ENV_END: 'envEnd',
  OVERBRACE: 'overbrace',
});

/**
 * 04 §17.1 的环境名白名单。
 * `\begin{NAME}` 只接受这五个；`\end{NAME}` 必须与 `\begin{NAME}` 同名。
 */
export const NAMED_ENVIRONMENTS = Object.freeze([
  'matrix',
  'pmatrix',
  'bmatrix',
  'vmatrix',
  'cases',
]);

/** 命名结构名（04 §17.3）：五个环境 + overbrace。也是 04 §17.4 的保留字。 */
export const NAMED_NAMES = Object.freeze([...NAMED_ENVIRONMENTS, 'overbrace']);

/** 04 §17.5：命名结构嵌套深度上限（矩阵套矩阵最多两层）。 */
export const MAX_NAMED_DEPTH = 2;

/** 小写希腊字母：\alpha … \omega。 */
export const GREEK_NAMES = Object.freeze([
  'alpha',
  'beta',
  'gamma',
  'delta',
  'epsilon',
  'zeta',
  'eta',
  'theta',
  'iota',
  'kappa',
  'lambda',
  'mu',
  'nu',
  'xi',
  'omicron',
  'pi',
  'rho',
  'sigma',
  'tau',
  'upsilon',
  'phi',
  'chi',
  'psi',
  'omega',
]);

/** 常数：按 sym 原子处理。 */
export const SYMBOL_NAMES = Object.freeze([
  'infty',
  'partial',
  'nabla',
  'angle',
  'cdots',
  'ldots',
  'emptyset',
]);

/**
 * 前缀一元逻辑运算符：\neg、\forall、\exists。
 * 它们的参数规则与 \sin 一样取“下一个 atom”，多项要写 {…}。
 */
export const UNARY_COMMANDS = Object.freeze({
  neg: '\\neg',
  forall: '\\forall',
  exists: '\\exists',
});

/** 函数保留字（§4.2 与 §6.4）。 */
export const FUNCTION_NAMES = Object.freeze([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'ln',
  'log',
  'lg',
  'exp',
  'lim',
  'max',
  'min',
  'det',
  'gcd',
]);

/** 大运算符。 */
export const NARY_OPS = Object.freeze({
  sum: 'sum',
  prod: 'prod',
  int: 'int',
  iint: 'iint',
  oint: 'oint',
});

/** 样式命令 → variant。 */
export const STYLE_VARIANTS = Object.freeze({
  mathbf: 'bold',
  mathit: 'italic',
  boldsymbol: 'boldItalic',
  mathrm: 'roman',
  mathcal: 'script',
  mathbb: 'doubleStruck',
  mathfrak: 'fraktur',
  mathsf: 'sans',
  mathtt: 'mono',
});

/** 重音命令 → mark。 */
export const ACCENT_MARKS = Object.freeze({
  vec: 'vec',
  hat: 'hat',
  bar: 'bar',
  tilde: 'tilde',
  dot: 'dot',
  overline: 'overline',
});

/** 关系符（最低优先级）。 */
const RELATION_COMMANDS = Object.freeze([
  'le',
  'ge',
  'ne',
  'approx',
  'equiv',
  'sim',
  'simeq',
  'cong',
  'propto',
  'in',
  'notin',
  'ni',
  'subset',
  'subseteq',
  'supset',
  'supseteq',
  'perp',
  'parallel',
  'implies',
  'iff',
  'to',
  'mapsto',
]);

/** 加减级二元命令（+ / - 是字符，另见 CHAR_OPERATORS）。 */
const ADDITIVE_COMMANDS = Object.freeze(['pm', 'mp', 'cup', 'setminus', 'lor']);

/** 乘除级二元命令。 */
const MULTIPLICATIVE_COMMANDS = Object.freeze([
  'times',
  'div',
  'cdot',
  'ast',
  'circ',
  'cap',
  'land',
]);

function makeCommandTable() {
  const table = Object.create(null);

  for (const name of GREEK_NAMES) {
    table[name] = { kind: COMMAND_KINDS.SYM, name };
  }
  for (const name of SYMBOL_NAMES) {
    table[name] = { kind: COMMAND_KINDS.SYM, name };
  }

  for (const [name, op] of Object.entries(UNARY_COMMANDS)) {
    table[name] = { kind: COMMAND_KINDS.UNARY, op };
  }

  for (const name of RELATION_COMMANDS) {
    table[name] = {
      kind: COMMAND_KINDS.BINARY,
      precedence: PRECEDENCE.RELATION,
      op: `\\${name}`,
    };
  }
  for (const name of ADDITIVE_COMMANDS) {
    table[name] = {
      kind: COMMAND_KINDS.BINARY,
      precedence: PRECEDENCE.ADDITIVE,
      op: `\\${name}`,
    };
  }
  for (const name of MULTIPLICATIVE_COMMANDS) {
    table[name] = {
      kind: COMMAND_KINDS.BINARY,
      precedence: PRECEDENCE.MULTIPLICATIVE,
      op: `\\${name}`,
    };
  }

  table.frac = { kind: COMMAND_KINDS.FRAC };
  table.sqrt = { kind: COMMAND_KINDS.SQRT };

  for (const [name, op] of Object.entries(NARY_OPS)) {
    table[name] = { kind: COMMAND_KINDS.NARY, op };
  }

  for (const [name, mark] of Object.entries(ACCENT_MARKS)) {
    table[name] = { kind: COMMAND_KINDS.ACCENT, mark };
  }

  for (const [name, variant] of Object.entries(STYLE_VARIANTS)) {
    table[name] = { kind: COMMAND_KINDS.STYLE, variant };
  }

  for (const name of FUNCTION_NAMES) {
    table[name] = { kind: COMMAND_KINDS.FUNC, name };
  }

  table.text = { kind: COMMAND_KINDS.TEXT };

  // 命名结构（04 §17）：\begin{…} / \end{…} / \overbrace{…}。
  table.begin = { kind: COMMAND_KINDS.ENV_BEGIN };
  table.end = { kind: COMMAND_KINDS.ENV_END };
  table.overbrace = { kind: COMMAND_KINDS.OVERBRACE };

  // 转义花括号是控制符号：\{ 与 \}。
  table['{'] = {
    kind: COMMAND_KINDS.GROUP_OPEN,
    open: '\\{',
    close: '\\}',
  };
  table['}'] = { kind: COMMAND_KINDS.GROUP_CLOSE };

  return table;
}

/**
 * 补齐接口约定里的“参数个数 / 层”字段（internal/00-施工计划.md §5.1）。
 * M1 只有严格层；args 是必需的语法参数个数，可选上下标 / 根指数不计入。
 */
function finalizeCommandTable(table) {
  for (const info of Object.values(table)) {
    info.layer = 'strict';
    switch (info.kind) {
      case COMMAND_KINDS.BINARY:
      case COMMAND_KINDS.FRAC:
        info.args = 2;
        break;
      case COMMAND_KINDS.UNARY:
      case COMMAND_KINDS.SQRT:
      case COMMAND_KINDS.NARY:
      case COMMAND_KINDS.ACCENT:
      case COMMAND_KINDS.STYLE:
      case COMMAND_KINDS.FUNC:
      case COMMAND_KINDS.TEXT:
        info.args = 1;
        break;
      case COMMAND_KINDS.OVERBRACE:
        // 主体必选，标签可选（04 §17.3）。
        info.args = 2;
        break;
      default:
        info.args = 0;
    }
  }
  return table;
}

/** 命令名（不带反斜杠）→ 命令信息。只放规范名，别名见 ALIASES。 */
export const COMMANDS = Object.freeze(finalizeCommandTable(makeCommandTable()));

/**
 * R1 别名归一（docs/04 §10）：别名（不带反斜杠）→ 规范命令名（不带反斜杠）。
 * lookup 时先解析别名，AST 的 op 始终使用规范名，保证与短形式完全同形。
 */
export const ALIASES = Object.freeze({
  leq: 'le',
  geq: 'ge',
  neq: 'ne',
  rightarrow: 'to',
  Rightarrow: 'implies',
  Leftrightarrow: 'iff',
});

/** 解析别名；不是别名就原样返回。 */
export function resolveCommandName(name) {
  return Object.prototype.hasOwnProperty.call(ALIASES, name)
    ? ALIASES[name]
    : name;
}

/** 单字符运算符。'*' 故意不在表里：它不是源语言命令。 */
export const CHAR_OPERATORS = Object.freeze({
  '=': { precedence: PRECEDENCE.RELATION, op: '=' },
  '<': { precedence: PRECEDENCE.RELATION, op: '<' },
  '>': { precedence: PRECEDENCE.RELATION, op: '>' },
  '+': { precedence: PRECEDENCE.ADDITIVE, op: '+' },
  '-': { precedence: PRECEDENCE.ADDITIVE, op: '-' },
});

/** 取命令信息；别名先归一，未知命令返回 null。 */
export function getCommand(name) {
  const canonical = resolveCommandName(name);
  return Object.prototype.hasOwnProperty.call(COMMANDS, canonical)
    ? COMMANDS[canonical]
    : null;
}

/** 是否是可解析命令名。 */
export function isCommand(name) {
  return getCommand(name) !== null;
}

/** 是否是前缀一元命令（\neg、\forall、\exists）。 */
export function isUnaryCommand(info) {
  return Boolean(info) && info.kind === COMMAND_KINDS.UNARY;
}

/** 该命令能否作为隐式乘右侧 atom 的起点。 */
export function isAtomStartCommand(info) {
  if (!info) return false;
  switch (info.kind) {
    case COMMAND_KINDS.SYM:
    case COMMAND_KINDS.FRAC:
    case COMMAND_KINDS.SQRT:
    case COMMAND_KINDS.NARY:
    case COMMAND_KINDS.ACCENT:
    case COMMAND_KINDS.STYLE:
    case COMMAND_KINDS.FUNC:
    case COMMAND_KINDS.TEXT:
    case COMMAND_KINDS.GROUP_OPEN:
    case COMMAND_KINDS.ENV_BEGIN:
    case COMMAND_KINDS.OVERBRACE:
      return true;
    default:
      return false;
  }
}
