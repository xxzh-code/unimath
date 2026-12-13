/**
 * AST → 规范 ASCII LaTeX（decode 的最后一步）。
 *
 * 输出规范（internal/00-施工计划.md §14.6）：
 *   - 默认斜体不写 \mathit；正体写 \mathrm；
 *   - 别名一律短形式（AST 的 op 已经是规范名，这里只负责原样输出）；
 *   - 最小括号：只在会被读错的地方分组；分组优先用 TeX 的 `{…}`（透明分组），
 *     显式定界符（AST 的 group 节点）才输出 `(...)` / `[...]` / `\{...\}`；
 *   - 输出必须纯 ASCII。
 *
 * 关键性质：对 decode 产出的 AST，`parse(toLatex(ast))` 深度等于 ast。
 * 因此 `encode(parse(toLatex(ast)))` 与 `encode(ast)` 同串（E4）。
 *
 * 优先级/运算符分类复用 encode.js，避免两套表漂移。
 */

import {
  PREC,
  binaryPrecedence,
  funcScriptBase,
  isAtomicArgument,
  scriptBaseNeedsParens,
} from './encode.js';
import { STYLE_COMMANDS } from './alphabets.js';

const ASCII_ONLY = /^[\x20-\x7e]*$/;

const BINARY_CHAR_OPS = new Set(['+', '-', '=', '<', '>']);

/** 二元运算符的 LaTeX 写法；隐式乘没有符号。 */
function binaryOpText(op) {
  if (op === '*') return '';
  if (BINARY_CHAR_OPS.has(op)) return op;
  if (op.startsWith('\\')) return op;
  return `\\${op}`;
}

/** 一元运算符的 LaTeX 写法。 */
function unaryOpText(op) {
  if (BINARY_CHAR_OPS.has(op)) return op;
  if (op.startsWith('\\')) return op;
  return `\\${op}`;
}

/**
 * LaTeX 语法里的优先级。与 encode 的 nodePrecedence 不同：
 * \frac、\sqrt、\sum、\vec、\sin、\mathbf、\text 在 LaTeX 里都是“命令原子”，
 * parsePrimary 直接消费，所以不参与运算符结合。
 */
function latexPrecedence(node) {
  switch (node.type) {
    case 'binary':
      return binaryPrecedence(node.op) ?? PREC.RELATION;
    case 'unary':
      return PREC.UNARY;
    case 'script':
      return PREC.SCRIPT;
    default:
      return PREC.ATOM;
  }
}

/** 用 TeX 透明分组包起来：{a+b} 里的花括号不构成 AST 节点。 */
function braced(node) {
  return `{${serialize(node)}}`;
}

function serializeRow(nodes) {
  let out = '';
  for (const node of nodes) out += serialize(node);
  return out;
}

/** 二元运算的操作数：优先级不够就加透明分组。 */
function binaryOperand(node, parentPrecedence, side) {
  const limit = side === 'right' ? parentPrecedence + 1 : parentPrecedence;
  return latexPrecedence(node) < limit ? braced(node) : serialize(node);
}

/**
 * 上/下标的底数：group 用组自己的可见定界符（源里就有的括号必须保留）。
 * 其余需要括号的 base（func / nary / frac / sqrt / binary / unary / script）
 * 补可见括号，保证 `(\sin x)^2` 不会被读成 `\sin x^2`。
 */
function scriptBase(node) {
  if (node.type === 'group') return serialize(node);
  return scriptBaseNeedsParens(node) ? `(${serialize(node)})` : serialize(node);
}

/** 一元运算的参数。 */
function unaryArgument(node) {
  return latexPrecedence(node) < PREC.UNARY ? braced(node) : serialize(node);
}

function scriptContent(nodes, kind) {
  if (nodes === null) return '';
  return `${kind === 'sup' ? '^' : '_'}{${serializeRow(nodes)}}`;
}

/**
 * 函数上标（契约 §6.4）：上下标写在函数名后，随后一个空格 + 参数。
 * 参数的原子 / 花括号规则与普通 func 分支一致（§16.3）。
 */
function funcScriptLatex(node, sub, sup) {
  const arg = serialize(node.arg);
  const argument = isAtomicArgument(node.arg) ? ` ${arg}` : `{${arg}}`;
  return (
    `\\${node.name}` +
    scriptContent(sub, 'sub') +
    scriptContent(sup, 'sup') +
    argument
  );
}

/**
 * 一个节点 → ASCII LaTeX。
 * 未覆盖的节点类型（例如 named）直接抛错：静默输出错误公式比失败更糟。
 */
function serialize(node) {
  if (node === null || typeof node !== 'object' || typeof node.type !== 'string') {
    throw new TypeError('toLatex 需要 AST 节点');
  }

  switch (node.type) {
    case 'num':
      return node.value;

    case 'sym':
      return /^[A-Za-z]$/.test(node.name) ? node.name : `\\${node.name}`;

    case 'binary': {
      const precedence = latexPrecedence(node);
      const left = binaryOperand(node.left, precedence, 'left');
      let right = binaryOperand(node.right, precedence, 'right');
      // `+x` / `-x` 作为隐式乘的右操作数：parseImplicit 只对“命令前缀”放行，
      // 字符 +/- 会被外层读成加减运算，所以必须用透明分组隔开。
      if (
        node.op === '*' &&
        node.right.type === 'unary' &&
        (node.right.op === '+' || node.right.op === '-')
      ) {
        right = braced(node.right);
      }
      const op = binaryOpText(node.op);
      // 命令名只由字母组成：`a\timesb` 会被读成 \timesb，必须补一个空白。
      let gap = op.startsWith('\\') && /^[A-Za-z]/.test(right) ? ' ' : '';
      // 并置两个数字串会粘成一个数（`89`+`80` → `8980`），补空白保持两个 num。
      if (op === '' && /[0-9]$/.test(left) && /^[0-9]/.test(right)) gap = ' ';
      return left + op + gap + right;
    }

    case 'unary': {
      const op = unaryOpText(node.op);
      const arg = unaryArgument(node.arg);
      const gap = op.startsWith('\\') && /^[A-Za-z]/.test(arg) ? ' ' : '';
      return op + gap + arg;
    }

    case 'group':
      return `${node.open}${serializeRow(node.body)}${node.close}`;

    case 'script': {
      // 契约 §6.4「函数上标」：script 的底数是 func 时，上下标写在函数名后，
      // 产出规范形式 \sin^{2} x，而不是 (\sin x)^{2}。
      const funcBase = funcScriptBase(node.base);
      if (funcBase !== null) {
        if (funcBase.variant === null) {
          return funcScriptLatex(funcBase.funcNode, node.sub, node.sup);
        }
        // 样式只包住 func：样式节点自身写出来，上下标挂在它后面。
        return (
          serialize(node.base) +
          scriptContent(node.sub, 'sub') +
          scriptContent(node.sup, 'sup')
        );
      }
      return (
        scriptBase(node.base) +
        scriptContent(node.sub, 'sub') +
        scriptContent(node.sup, 'sup')
      );
    }

    case 'frac':
      return `\\frac{${serializeRow(node.num)}}{${serializeRow(node.den)}}`;

    case 'sqrt':
      if (node.index === null) {
        return `\\sqrt{${serializeRow(node.body)}}`;
      }
      return `\\sqrt[${serializeRow(node.index)}]{${serializeRow(node.body)}}`;

    case 'nary': {
      const body = node.body;
      const single = body.length === 1 ? body[0] : null;
      const bodyText =
        single !== null && isAtomicArgument(single)
          ? ` ${serialize(single)}`
          : `{${serializeRow(body)}}`;
      return (
        `\\${node.op}` +
        scriptContent(node.sub, 'sub') +
        scriptContent(node.sup, 'sup') +
        bodyText
      );
    }

    case 'accent':
      return `\\${node.mark}{${serialize(node.base)}}`;

    case 'style': {
      const command = STYLE_COMMANDS[node.variant];
      if (command === undefined) {
        throw new RangeError(`toLatex：未知样式变体 '${String(node.variant)}'`);
      }
      // 默认斜体不写 \mathit（04 §5.1 / §10 R5）。
      if (node.variant === 'italic') return serializeRow(node.body);
      return `${command}{${serializeRow(node.body)}}`;
    }

    case 'func': {
      const arg = serialize(node.arg);
      // 与 encode 一致：原子参数用空格分隔，复合参数用花括号。
      if (isAtomicArgument(node.arg)) return `\\${node.name} ${arg}`;
      return `\\${node.name}{${arg}}`;
    }

    case 'text':
      return `\\text{${node.value}}`;

    case 'named': {
      // 04 §17.2：矩阵类回到 `\begin{NAME}cell&cell\\row\end{NAME}`，
      // overbrace 回到 `\overbrace{body}^{label}`。
      if (node.name === 'overbrace') {
        if (node.args.length === 0 || node.args.length > 2) {
          throw new RangeError('toLatex：overbrace 节点需要 1 或 2 个槽');
        }
        const base = `\\overbrace{${serializeRow(node.args[0])}}`;
        if (node.args.length === 1) return base;
        return `${base}^{${serializeRow(node.args[1])}}`;
      }
      const body = node.args
        .map((row) => row.map((cell) => serialize(cell)).join('&'))
        .join('\\\\');
      return `\\begin{${node.name}}${body}\\end{${node.name}}`;
    }

    default:
      throw new RangeError(`toLatex：节点类型 '${node.type}' 没有 LaTeX 写法`);
  }
}

/**
 * AST → 规范 ASCII。
 *
 * @param {import('./ast.js').Node | import('./ast.js').Node[]} ast 单个节点或节点行
 * @returns {string} 纯 ASCII LaTeX（不含 $ 定界）
 */
export function toLatex(ast) {
  const text = Array.isArray(ast) ? serializeRow(ast) : serialize(ast);
  if (!ASCII_ONLY.test(text)) {
    throw new Error(`toLatex 输出必须是纯 ASCII，实际含非 ASCII：${JSON.stringify(text)}`);
  }
  return text;
}
