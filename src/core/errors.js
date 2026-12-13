/**
 * M1 错误码与带位置的解析错误。
 *
 * 错误对象对外形状（见 internal/00-施工计划.md §5.4）：
 *   { code, at: [start, end], message }
 *
 * `ParseError` 继承 Error，所以 `throw` 之后既有 stack，也有 code / at / message；
 * `toJSON()` 给出契约要求的纯对象形状。
 */

/** M1 只使用这六个错误码；M3 增补命名结构的 §17.2 错误码。 */
export const ERROR_CODES = Object.freeze({
  UNSUPPORTED_COMMAND: 'UNSUPPORTED_COMMAND',
  NON_ASCII: 'NON_ASCII',
  UNEXPECTED_TOKEN: 'UNEXPECTED_TOKEN',
  MISSING_ARGUMENT: 'MISSING_ARGUMENT',
  DUPLICATE_SCRIPT: 'DUPLICATE_SCRIPT',
  DEPTH_LIMIT: 'DEPTH_LIMIT',
  // 04 §17.2：矩阵 / cases 的空单元格、空行。契约点名这个码，parse 直接抛出，
  // encode 捕获后原样返回，于是 isEncodable 与 encode().ok 仍严格一致。
  NOT_ENCODABLE: 'NOT_ENCODABLE',
});

const VALID_CODES = new Set(Object.values(ERROR_CODES));

/**
 * 解析错误。
 *
 * @param {string} code   ERROR_CODES 之一
 * @param {[number, number]} at 源文本中的 [start, end) 区间
 * @param {string} message 人话说明
 */
export class ParseError extends Error {
  constructor(code, at, message) {
    if (!VALID_CODES.has(code)) {
      throw new TypeError(`未知的解析错误码: ${code}`);
    }
    super(message);
    this.name = 'ParseError';
    this.code = code;
    this.at = [at[0], at[1]];
    this.message = message;
  }

  /** 契约要求的纯对象形状。 */
  toJSON() {
    return { code: this.code, at: [this.at[0], this.at[1]], message: this.message };
  }
}

/** 判断一个值是不是 ParseError。 */
export function isParseError(value) {
  return value instanceof ParseError;
}

/** 构造（不抛出）一个 ParseError，便于调用方选择处理方式。 */
export function parseError(code, at, message) {
  return new ParseError(code, at, message);
}

/** 抛出 ParseError 的短函数，解析器内部使用。 */
export function fail(code, at, message) {
  throw new ParseError(code, at, message);
}
