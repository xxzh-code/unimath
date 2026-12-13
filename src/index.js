/**
 * unimath 公开入口。
 *
 * 只导出这五样：解析、编码、解码、可编码判定、格式版本。
 * 其余模块（tables / alphabets / layout）都是内部实现，不做承诺。
 */

import { encode } from './core/encode.js';
import { decode } from './core/decode.js';

export { encode, checkAlphabet, alphabetViolation } from './core/encode.js';
export { decode } from './core/decode.js';
export { parse } from './core/parse.js';

/** 编码格式版本。词汇的任何扩展都递增，不只删减——新增保留字会改变旧解码器的理解。 */
export const FORMAT_VERSION = 4;

/**
 * 判断一段源文本能否被编码，等价于 `encode(source, options).ok`。
 *
 * 这是契约 04 §4.1 承诺的接口：调用方在编码前就能知道会不会被拒，
 * 不需要 try/catch 或先转一次看结果。
 *
 * @param {string} source 纯 ASCII 的 LaTeX 子集
 * @param {object} [options] 与 encode 相同的选项
 * @returns {boolean}
 */
export function isEncodable(source, options) {
  return encode(source, options).ok;
}
