/**
 * M1 AST 节点构造函数与遍历。
 *
 * 节点形状以 internal/00-施工计划.md §5.2 为准；这里不添加任何计划外字段。
 * `named` 类型对应 04 §17 的命名结构（matrix / cases / overbrace）。
 */

/** 所有节点类型。 */
export const NODE_TYPES = Object.freeze([
  'num',
  'sym',
  'binary',
  'unary',
  'group',
  'script',
  'frac',
  'sqrt',
  'nary',
  'accent',
  'style',
  'func',
  'text',
  'named',
]);

/** 数字串。 */
export function num(value) {
  return { type: 'num', value: String(value) };
}

/** 单字母变量、希腊字母或常数符号。name 不带反斜杠。 */
export function sym(name) {
  return { type: 'sym', name };
}

/** 二元运算。op 是源命令名（如 '\\le'）或单字符（'+'、'='）；隐式乘用 '*'。 */
export function binary(op, left, right) {
  return { type: 'binary', op, left, right };
}

/** 一元正负号。 */
export function unary(op, arg) {
  return { type: 'unary', op, arg };
}

/** 显式定界符分组。open / close 是 '(' ')' '[' ']' 或 '\\{' '\\}'。 */
export function group(open, close, body) {
  return { type: 'group', open, close, body };
}

/** 上下标。sup / sub 各最多一个，未出现者为 null。 */
export function script(base, sup, sub) {
  return { type: 'script', base, sup, sub };
}

/** 分式。num / den 是节点序列。 */
export function frac(num, den) {
  return { type: 'frac', num, den };
}

/** 根式。index 为 null 表示平方根。 */
export function sqrt(index, body) {
  return { type: 'sqrt', index, body };
}

/** 大运算符（sum / prod / int / iint / oint）。 */
export function nary(op, sub, sup, body) {
  return { type: 'nary', op, sub, sup, body };
}

/** 重音。mark ∈ vec | hat | bar | tilde | dot | overline。 */
export function accent(mark, base) {
  return { type: 'accent', mark, base };
}

/** 样式。variant ∈ bold | italic | roman | script | doubleStruck | fraktur | sans | mono。 */
export function style(variant, body) {
  return { type: 'style', variant, body };
}

/** 函数。name 不含反斜杠。 */
export function func(name, arg) {
  return { type: 'func', name, arg };
}

/** \text{...} 的字面内容。 */
export function text(value) {
  return { type: 'text', value };
}

/**
 * 命名结构（04 §17）。args 是槽数组：矩阵类每个槽是一行（行内元素是单元格
 * 节点），overbrace 是 [body, label]，无标签时只有 [body]。
 */
export function named(name, args) {
  return { type: 'named', name, args };
}

/**
 * 给节点记录源码区间 [start, end)（字符下标）。
 *
 * span 是**不可枚举**的自有属性：`deepStrictEqual`、`JSON.stringify` 与对象
 * 展开都看不到它，因此不会改变既有 AST 的对外形状。重复调用会覆盖旧值。
 *
 * @param {object} node AST 节点
 * @param {number} start 起始下标（含）
 * @param {number} end 结束下标（不含）
 * @returns {object} 同一个节点，便于链式调用
 */
export function setSpan(node, start, end) {
  Object.defineProperty(node, 'span', {
    value: [start, end],
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return node;
}

/**
 * 读取节点的源码区间。没有记录（或形状不对）时返回 null。
 * 返回值是副本，调用方改动它不会影响节点。
 *
 * @param {object} node AST 节点
 * @returns {[number, number] | null}
 */
export function getSpan(node) {
  if (node === null || typeof node !== 'object') return null;
  if (!Object.hasOwn(node, 'span')) return null;
  const span = node.span;
  if (!Array.isArray(span) || span.length !== 2) return null;
  return [span[0], span[1]];
}

/** 聚合对象，便于 `ast.binary(...)` 风格调用。 */
export const ast = Object.freeze({
  num,
  sym,
  binary,
  unary,
  group,
  script,
  frac,
  sqrt,
  nary,
  accent,
  style,
  func,
  text,
  named,
});

/** 判断一个值是否像 AST 节点。 */
export function isNode(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.type === 'string' &&
    NODE_TYPES.includes(value.type)
  );
}

/**
 * 返回节点的直接子节点（全部为 Node）。
 * 没有子节点的节点返回空数组。
 */
export function childrenOf(node) {
  switch (node.type) {
    case 'binary':
      return [node.left, node.right];
    case 'unary':
      return [node.arg];
    case 'group':
      return node.body;
    case 'script':
      return [
        node.base,
        ...(node.sup === null ? [] : node.sup),
        ...(node.sub === null ? [] : node.sub),
      ];
    case 'frac':
      return [...node.num, ...node.den];
    case 'sqrt':
      return [...(node.index === null ? [] : node.index), ...node.body];
    case 'nary':
      return [
        ...(node.sub === null ? [] : node.sub),
        ...(node.sup === null ? [] : node.sup),
        ...node.body,
      ];
    case 'accent':
      return [node.base];
    case 'style':
      return node.body;
    case 'func':
      return [node.arg];
    case 'text':
    case 'num':
    case 'sym':
      return [];
    case 'named':
      return node.args.flat();
    default:
      return [];
  }
}

/**
 * 先序遍历。接受单个 Node 或 Node[]。
 * visitor 的返回值不参与控制流，遍历始终走完。
 */
export function walk(nodeOrNodes, visitor) {
  if (Array.isArray(nodeOrNodes)) {
    for (const child of nodeOrNodes) walk(child, visitor);
    return;
  }
  if (!isNode(nodeOrNodes)) return;
  visitor(nodeOrNodes);
  for (const child of childrenOf(nodeOrNodes)) walk(child, visitor);
}
