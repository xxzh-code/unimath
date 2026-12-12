/**
 * M4 二维排版：Box 模型与堆叠。
 *
 * 接口与规则以 internal/00-施工计划.md §15.3 / §15.4 为准，
 * 契约以 docs/04-可逆性契约.md §15.4 / §15.5 为准。
 *
 * Box = { lines: string[], width: number, baseline: number }
 *   - `width` 与 `baseline` 都按“码位”计：1 个码位 = 1 列，不做东亚宽度计算
 *     （04 §15.7）。因此这里不能用 String#length（代理对会算成 2）。
 *   - `baseline` 是 lines 里的行下标：该行的基线就是整个 Box 的基线。
 *     单行文本 baseline = 0；vbox 的 baseline 落在分隔行（04 §15.4 / §15.3）。
 *   - 本模块保证“Box 内所有行等宽”：hbox / vbox 在组合时就补齐，
 *     最终输出再 padRight 一次。
 *
 * 本模块不直接依赖 visual.js：只拿到一个 `render(node)` 回调，
 * 由调用方决定“单行保守视觉”怎么写（避免模块环）。
 */

import { CHAR_OUTPUT } from './encode.js';
import { charOf } from './tables/operators.js';

/** 分式最大嵌套深度（04 §15.4：分式里再套分式即停止堆叠）。 */
export const MAX_FRAC_DEPTH = 2;

/**
 * 参与堆叠的大运算符：只有 sum / int / iint 三个（04 §15.4 / 施工计划 §15.4）。
 * `\prod` / `\coprod` 没有 ⎲⎳ 这类半截字形，堆出来不含 U+23xx，decode 可能成功，
 * 会打破“堆叠输出必然失败”的保证 —— 它们退回单行保守输出。
 * `\oint` 也不堆叠：24 件里没有“带圈的半截”，拿 ∫ 的 ⌠/⌡ 硬拼会把 ∮ 变成
 * 普通积分，属于语义级失真；宁可让它单行保守输出。
 */
const NARY_HALVES = Object.freeze({
  sum: ['⎲', '⎳'],
  int: ['⌠', '⌡'],
  iint: ['⌠⌠', '⌡⌡'],
});

/** 按码位计算列宽。 */
export function textWidth(text) {
  let width = 0;
  for (const _ of text) width += 1;
  return width;
}

/** 右侧补空格到 `width` 列。 */
function padLine(line, width) {
  const current = textWidth(line);
  return current >= width ? line : line + ' '.repeat(width - current);
}

/**
 * 由若干行构造 Box；width 取最长行，所有行补齐。
 * baseline 默认为 0（单行文本）。
 */
export function makeBox(lines, baseline = 0) {
  let width = 0;
  for (const line of lines) width = Math.max(width, textWidth(line));
  return {
    lines: lines.map((line) => padLine(line, width)),
    width,
    baseline,
  };
}

/** 空 Box：没有行，宽度 0。用于“缺一个上限/下限”。 */
export function emptyBox() {
  return { lines: [], width: 0, baseline: 0 };
}

/** 单行文本 Box。 */
export function textBox(text) {
  return makeBox([text], 0);
}

/** 每行右侧补齐到 Box 宽度（返回新 Box）。 */
export function padRight(box) {
  let width = box.width;
  for (const line of box.lines) width = Math.max(width, textWidth(line));
  return {
    lines: box.lines.map((line) => padLine(line, width)),
    width,
    baseline: box.baseline,
  };
}

/**
 * 横向拼接：按 baseline 对齐，短的一侧补空行，宽度相加。
 * 结果 baseline = 两者 baseline 的较大者（对齐后的公共基线行）。
 */
export function hbox(a, b) {
  const baseline = Math.max(a.baseline, b.baseline);
  const topA = baseline - a.baseline;
  const topB = baseline - b.baseline;
  const height = Math.max(topA + a.lines.length, topB + b.lines.length);
  const width = a.width + b.width;
  const lines = [];

  for (let row = 0; row < height; row += 1) {
    const indexA = row - topA;
    const indexB = row - topB;
    const lineA = indexA >= 0 && indexA < a.lines.length ? a.lines[indexA] : '';
    const lineB = indexB >= 0 && indexB < b.lines.length ? b.lines[indexB] : '';
    lines.push(padLine(lineA, a.width) + padLine(lineB, b.width));
  }

  return { lines, width, baseline };
}

/**
 * 纵向堆叠 `a` / 分隔行 `sep` / `b`。
 * baseline 落在分隔行（a.lines.length 行）。所有行补齐到同一宽度。
 * 分隔行用字符串表示（如 `⎯` 串、单字符运算符）。
 */
export function vbox(a, separator, b) {
  const sepLine = typeof separator === 'string' ? separator : '';
  const width = Math.max(a.width, textWidth(sepLine), b.width);
  const lines = [
    ...a.lines.map((line) => padLine(line, width)),
    padLine(sepLine, width),
    ...b.lines.map((line) => padLine(line, width)),
  ];
  return { lines, width, baseline: a.lines.length };
}

/**
 * 把若干 Box 上下堆叠为一个 Box。
 * 用于“运算符本身占两行”的 nary（⎲/⎳、⌠/⌡）。
 *
 * @param {Array<{lines:string[],width:number,baseline:number}>} boxes
 * @param {number} baseline 结果基线在合并后 lines 里的下标
 */
export function stackBoxes(boxes, baseline) {
  const width = boxes.reduce((max, box) => Math.max(max, box.width), 0);
  const lines = [];
  for (const box of boxes) {
    for (const line of box.lines) lines.push(padLine(line, width));
  }
  return { lines, width, baseline };
}

// ---------------------------------------------------------------------------
// 转 ASCII 的运算符字形
// ---------------------------------------------------------------------------

/** 二元运算符的输出字符；隐式乘没有字符。未知返回 null。 */
function binaryOperatorText(op) {
  if (op === '*') return '';
  if (Object.hasOwn(CHAR_OUTPUT, op)) return CHAR_OUTPUT[op];
  return charOf(op);
}

/** 一元运算符的输出字符。 */
function unaryOperatorText(op) {
  if (Object.hasOwn(CHAR_OUTPUT, op)) return CHAR_OUTPUT[op];
  return charOf(op);
}

// ---------------------------------------------------------------------------
// 节点分派
// ---------------------------------------------------------------------------

/**
 * 一个节点 → Box。
 *
 * 只有“能保持结构的水平/垂直组合”才继续拆：
 *   - frac：分子 / `⎯` / 分母（深度 ≤ 2）；
 *   - nary 带上下限：上限 / 运算符 / 下限，再与 body 横向拼接；
 *   - binary / unary：左右/前缀运算符与操作数横向拼接。
 *
 * group / accent / script / sqrt / func / text / style 等一律退回单行
 * `render(node)`：契约没有定义它们内部的堆叠形状（04 §15.4 的“不做”清单），
 * 强行堆叠会自创规则，也会丢掉样式作用域。
 */
export function layoutNode(node, depth, render) {
  switch (node.type) {
    case 'frac':
      if (depth < MAX_FRAC_DEPTH) return fracBox(node, depth, render);
      return textBox(render(node));

    case 'nary':
      return naryBox(node, depth, render);

    case 'binary': {
      const op = binaryOperatorText(node.op);
      if (op === null) return textBox(render(node));
      return hbox(
        hbox(layoutNode(node.left, depth, render), textBox(op)),
        layoutNode(node.right, depth, render),
      );
    }

    case 'unary': {
      const op = unaryOperatorText(node.op);
      if (op === null) return textBox(render(node));
      return hbox(textBox(op), layoutNode(node.arg, depth, render));
    }

    default:
      return textBox(render(node));
  }
}

/** 一行节点 → 横向拼接的 Box。 */
export function layoutRow(nodes, depth, render) {
  let box = null;
  for (const node of nodes) {
    const next = layoutNode(node, depth, render);
    box = box === null ? next : hbox(box, next);
  }
  return box ?? emptyBox();
}

/** 分式：分子 / `⎯`×宽 / 分母。 */
function fracBox(node, depth, render) {
  const numerator = layoutRow(node.num, depth + 1, render);
  const denominator = layoutRow(node.den, depth + 1, render);
  const width = Math.max(numerator.width, denominator.width, 1);
  return vbox(numerator, '⎯'.repeat(width), denominator);
}

/**
 * 大运算符：上限 / 运算符 / 下限，再与 body 横向拼接。
 * 只有 NARY_HALVES 里的三个运算符参与堆叠；运算符由两个半截行拼成，
 * 这样输出一定含堆叠件、decode 天然失败（04 §15.6）。
 * 其余 nary（\prod / \oint 等）退回单行保守输出。
 */
function naryBox(node, depth, render) {
  if (node.sub === null && node.sup === null) return textBox(render(node));

  const halves = NARY_HALVES[node.op];
  if (halves === undefined) return textBox(render(node));

  const sup = node.sup === null ? emptyBox() : layoutRow(node.sup, depth, render);
  const sub = node.sub === null ? emptyBox() : layoutRow(node.sub, depth, render);
  const operator = makeBox(halves, 0);

  // 运算符占两行时，基线取上半截行（两行之间的分界），body 的基线落在
  // 这里，视觉上贴近整个运算符的垂直中心。
  const core = stackBoxes([sup, operator, sub], sup.lines.length + operator.baseline);
  return hbox(core, layoutRow(node.body, depth, render));
}

/**
 * 多行输出的入口：一行节点 → Box → 等宽多行字符串。
 * 空公式返回空串。
 */
export function layoutDocument(nodes, render) {
  const box = padRight(layoutRow(nodes, 0, render));
  return box.lines.join('\n');
}
