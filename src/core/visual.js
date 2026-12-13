/**
 * M4 视觉档案：保守单行序列化 + 二维堆叠分派。
 *
 * 规则见 internal/00-施工计划.md §15 / §16 与 docs/04-可逆性契约.md §15。
 *
 * 设计原则：
 *   1. **只重写规则表里钉死的节点**（accent / script / 带指数的 sqrt），
 *      其余节点一律用严格层输出。这样“保守视觉”就是“严格层 + 少量覆盖”，
 *      不会因为遍历器与 encode.js 的括号 / 保留字 / 样式规则不同而漂移。
 *   2. 覆盖失败（NFC 不安全、字符没有上标码位、结构过于复杂）就**整棵子树**
 *      退回严格层，绝不输出半个字符（04 §15.3）。
 *   3. visual 档跳过可逆字母表检查（堆叠件本来就在字母表外），
 *      但输出仍必须是 NFC 稳定串（施工计划 §16）。
 *
 * 严格层底稿由 encode.js 在分派时传进来的 `helpers` 提供（serializeRow /
 * finalize），本模块不直接 import encode.js 的序列化内部件 —— encode.js 只加
 * 分派，不新增导出、不改既有行为，也避免 encode → visual → latex → alphabets
 * 的模块环（alphabets.js 在顶层读 encode.js 的常量）。
 *
 * 堆叠（stacking: true）交给 layout.js；本模块只提供单行 `render` 回调。
 */

import {
  funcScriptBase,
  scriptBaseNeedsParens,
  unwrapStyle,
  COMBINING_MARK,
  EncodeError,
  ROOT_CHAR,
  SUPERSCRIPT,
  SUBSCRIPT,
} from './encode.js';
import { ParseError } from './errors.js';
import { layoutDocument } from './layout.js';
import { parse } from './parse.js';

// ---------------------------------------------------------------------------
// 默认值
// ---------------------------------------------------------------------------

/** 04 §15.8：visual 档唯一参数 stacking 默认 false。 */
export const VISUAL_DEFAULTS = Object.freeze({
  stacking: false,
});

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function invalidOption(message) {
  return { ok: false, error: 'INVALID_OPTION', at: null, message };
}

function isPlainOptions(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 严格层输出（视觉覆盖的底稿 / 回退）。
 * `helpers` 由 encode.js 注入，等价于 encode.js 内部的
 * `finalizeOutput(serializeRow(nodes, ctx))`，风格取默认数学斜体。
 */
function strictText(node, helpers) {
  return helpers.finalize(helpers.serializeRow([node], 'italic'));
}

/** 尝试一次视觉覆盖；失败返回 null，由调用方整棵子树回退严格层。 */
function attempt(callback) {
  try {
    return callback();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 单行保守视觉
// ---------------------------------------------------------------------------

/**
 * 一行节点 → 保守视觉单行文本。
 * 与 encode.js 的 serializeRow 对齐：逐节点拼接。
 */
export function visualRow(nodes, helpers) {
  let out = '';
  for (const node of nodes) out += visualText(node, helpers);
  return out;
}

/**
 * 一个节点 → 保守视觉单行文本。
 *
 * 规则表（04 §15.3 / 施工计划 §15.2）之外的类型都走严格层。
 */
export function visualText(node, helpers) {
  switch (node.type) {
    case 'accent':
      return visualAccent(node, helpers);
    case 'script':
      return visualScript(node, helpers);
    case 'sqrt':
      return visualSqrt(node, helpers);
    default:
      // 样式节点也在这里整体退回严格层：若它包住 accent / script / sqrt，
      // 逐字符重写会丢掉样式作用域（契约没有定义样式 × 视觉的组合）。
      return strictText(node, helpers);
  }
}

/**
 * 重音：组合符贴到最后一个字符上（04 §15.3）。
 * 单字符是严格层已有的行为；这里把多字符也按同一规则处理。
 * NFC 会被改动（如基字符 + 组合符能合成）时整棵子树回退。
 */
function visualAccent(node, helpers) {
  const mark = COMBINING_MARK[node.mark];
  if (mark !== undefined) {
    const base = attempt(() => visualText(node.base, helpers));
    if (base !== null && base.length > 0) {
      const candidate = base + String.fromCodePoint(mark);
      if (candidate.normalize('NFC') === candidate) return candidate;
    }
  }
  return strictText(node, helpers);
}

/**
 * 上下标：允许“逐字上标”穿过嵌套 script。
 * `x^{y^{z}}` → `𝑥ʸᶻ`；任何一段含无上标码位的字符（如 π）就整棵子树回退。
 */
function visualScript(node, helpers) {
  if (funcScriptBase(node.base) !== null) return strictText(node, helpers);

  const pieces = attempt(() => {
    const base = serializeScriptBaseVisual(node.base, helpers);
    const sub = node.sub === null ? '' : visualScriptRun(node.sub, 'sub', helpers);
    const sup = node.sup === null ? '' : visualScriptRun(node.sup, 'sup', helpers);
    return { base, sub, sup };
  });

  if (pieces === null || pieces.sub === null || pieces.sup === null) {
    return strictText(node, helpers);
  }
  return pieces.base + pieces.sub + pieces.sup;
}

/** 与 encode.js 的 serializeScriptBase 一致：需要括号的底数补括号。 */
function serializeScriptBaseVisual(base, helpers) {
  const text = visualText(base, helpers);
  return scriptBaseNeedsParens(base) ? `(${text})` : text;
}

/**
 * 一段上下标内容 → 逐字符映射文本；有一个码位落不了地就返回 null。
 */
function visualScriptRun(nodes, kind, helpers) {
  const table = kind === 'sup' ? SUPERSCRIPT : SUBSCRIPT;
  let out = '';
  for (const node of nodes) {
    const piece = visualScriptPiece(node, kind, table, helpers);
    if (piece === null) return null;
    out += piece;
  }
  return out;
}

/**
 * 上下标内容里的单个节点。
 *
 * 普通节点用“罗马体表面文本”逐字符映射（`helpers.serializeRow` 的 style:'roman'
 * 分支，与 encode.js 的 asciiFlatText 同一条路）。希腊字母 `\pi`、命令运算符
 * 等会因此自然落空（表面文本含反斜杠或字母表外字符），走严格层回退。
 * 嵌套 script 只在“同向”时展平：上标里的上标、下标里的下标。
 * 反向或同时带上下标的嵌套退回严格层 —— 契约只钉死了 `x^{y^{z}}`。
 */
function visualScriptPiece(node, kind, table, helpers) {
  if (node.type === 'script') {
    if (funcScriptBase(node.base) !== null) return null;
    if (kind === 'sup' && node.sub === null && node.sup !== null) {
      const base = visualScriptPiece(node.base, kind, table, helpers);
      const sup = visualScriptRun(node.sup, kind, helpers);
      return base === null || sup === null ? null : base + sup;
    }
    if (kind === 'sub' && node.sup === null && node.sub !== null) {
      const base = visualScriptPiece(node.base, kind, table, helpers);
      const sub = visualScriptRun(node.sub, kind, helpers);
      return base === null || sub === null ? null : base + sub;
    }
    return null;
  }

  const surface = attempt(() => helpers.serializeRow([node], 'roman'));
  if (surface === null) return null;
  return mapScriptSurface(surface, table);
}

/** ASCII 表面文本 → 上/下标字符；任一字符没有映射返回 null。 */
function mapScriptSurface(surface, table) {
  if (surface.length === 0) return null;
  let out = '';
  for (const ch of surface) {
    const mapped = table[ch];
    if (mapped === undefined) return null;
    out += mapped;
  }
  return out;
}

/**
 * 带指数的根式：`\sqrt[5]{x}` → `⁵√𝑥`（04 §15.3）。
 * 指数落不了地、或 index 属于严格层已有的 1/2/3/4 规则时，走严格层。
 */
function visualSqrt(node, helpers) {
  if (node.index === null || node.body.length === 0) return strictText(node, helpers);
  if (sqrtUsesCanonicalRoot(node.index)) return strictText(node, helpers);

  const mapped = attempt(() => {
    const index = visualScriptRun(node.index, 'sup', helpers);
    if (index === null) return null;
    return index + String.fromCodePoint(ROOT_CHAR[2]) + sqrtBodyVisual(node.body, helpers);
  });

  return mapped ?? strictText(node, helpers);
}

/** 与 encode.js serializeSqrt 一致：1 退化为自身，2/3/4 用现成根号字符。 */
function sqrtUsesCanonicalRoot(index) {
  if (index.length !== 1 || index[0].type !== 'num') return false;
  const value = index[0].value;
  if (value === '1') return true;
  if (value.includes('.')) return false;
  return ROOT_CHAR[Number.parseInt(value, 10)] !== undefined;
}

/** 与 encode.js sqrtBody 一致：单个原子参数不加括号，复合参数加括号。 */
function sqrtBodyVisual(nodes, helpers) {
  if (nodes.length === 1) {
    const inner = unwrapStyle(nodes[0]);
    if (
      inner.type === 'sym' ||
      inner.type === 'num' ||
      inner.type === 'text' ||
      inner.type === 'group'
    ) {
      return visualRow(nodes, helpers);
    }
  }
  return `(${visualRow(nodes, helpers)})`;
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

/**
 * visual 档案的入口（由 encode.js 分派）。
 *
 * @param {string} source 纯 ASCII LaTeX 子集
 * @param {object} options 已包含 profile: 'visual'
 * @param {{serializeRow:Function, finalize:Function}} helpers
 *        encode.js 注入的严格层序列化件：
 *        serializeRow(nodes, style) → 带内部标记的串；
 *        finalize(annotated) → 去掉标记并做保留字检查的最终串。
 * @returns {{ok:true, unicode:string, exact:boolean, warnings:Array}
 *          | {ok:false, error:string, at:[number,number]|null, message:string}}
 */
export function visualEncode(source, options, helpers) {
  if (!isPlainOptions(options)) {
    return invalidOption('options 必须是普通对象');
  }
  if (
    helpers === null ||
    typeof helpers !== 'object' ||
    typeof helpers.serializeRow !== 'function' ||
    typeof helpers.finalize !== 'function'
  ) {
    return {
      ok: false,
      error: 'AMBIGUOUS',
      at: [0, 0],
      message: '内部错误：visualEncode 缺少 encode.js 注入的序列化件',
    };
  }

  // 04 §15.2（v0.3）：visualLevel 已删除；传入时静默忽略，不报错。
  // 显式 undefined 视为未传，取默认值（04 §15.8）；null 不是布尔值，照常拒绝。
  const stacking =
    options.stacking === undefined ? VISUAL_DEFAULTS.stacking : options.stacking;

  if (typeof stacking !== 'boolean') {
    return invalidOption('stacking 必须是布尔值');
  }

  if (typeof source !== 'string') {
    return {
      ok: false,
      error: 'UNEXPECTED_TOKEN',
      at: [0, 0],
      message: 'encode() 的 source 必须是字符串',
    };
  }

  let ast;
  try {
    ast = parse(source);
  } catch (error) {
    if (error instanceof ParseError) {
      return {
        ok: false,
        error: error.code,
        at: [error.at[0], error.at[1]],
        message: error.message,
      };
    }
    return {
      ok: false,
      error: 'AMBIGUOUS',
      at: [0, source.length],
      message: `内部解析错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  let unicode;
  try {
    unicode = stacking
      ? layoutDocument(ast, (node) => visualText(node, helpers))
      : visualRow(ast, helpers);
  } catch (error) {
    if (error instanceof EncodeError) {
      // 与严格档一致：带 span 的错误（STYLE_UNAVAILABLE）保留精确位置；
      // 其余序列化错误仍用 [0,0] 哨兵，回退成整式范围。
      const hasSpan = error.at[0] !== 0 || error.at[1] !== 0;
      return {
        ok: false,
        error: error.code,
        at: hasSpan ? [error.at[0], error.at[1]] : [0, source.length],
        message: error.message,
      };
    }
    return {
      ok: false,
      error: 'AMBIGUOUS',
      at: [0, source.length],
      message: `内部视觉序列化错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  // visual 档跳过可逆字母表检查，但 NFC 断言必须保留（04 §15.6 / 施工计划 §16）。
  if (unicode.normalize('NFC') !== unicode) {
    return {
      ok: false,
      error: 'AMBIGUOUS',
      at: [0, source.length],
      message: `视觉输出不是 NFC 稳定串：${JSON.stringify(unicode)}`,
    };
  }

  return {
    ok: true,
    unicode,
    // 视觉档永远不可逆（04 §15.1），即使单行输出落在字母表内。
    exact: false,
    warnings: [],
  };
}
