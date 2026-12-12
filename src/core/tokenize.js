/**
 * 词法分析：纯 ASCII LaTeX 子集 → token 序列。
 *
 * 词法层只做两件契约规定的事：
 *   1. 非 ASCII 立即报 NON_ASCII（位置是第一个越界字符）；
 *   2. 把命令、数字串、单字母、标点切开，空白全部丢弃。
 *
 * 命令名不在这里校验：未知命令由 parser 报 UNSUPPORTED_COMMAND，
 * 这样 tokenizer 不依赖命令表。
 */

import { fail } from './errors.js';

/** token 类型。 */
export const TOKEN_TYPES = Object.freeze({
  NUM: 'num',
  SYM: 'sym',
  COMMAND: 'command',
  CHAR: 'char',
  EOF: 'eof',
});

const isLetter = (ch) =>
  (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');

const isDigit = (ch) => ch >= '0' && ch <= '9';

// LaTeX 里空白不承载语义；\text 的字面内容由 parse.js 直接切源串保存。
const isWhitespace = (ch) =>
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';

/**
 * 把源文本切成 token。
 * token: { type, value, start, end }；末尾总有一个 eof token。
 *
 * @param {string} source
 * @returns {Array<{type:string, value:string, start:number, end:number}>}
 */
export function tokenize(source) {
  if (typeof source !== 'string') {
    throw new TypeError('tokenize() 需要一个字符串');
  }

  // 契约第 9 条：输入必须纯 ASCII。先整体检查，保证错误位置稳定。
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) > 0x7f) {
      const codePoint = source.codePointAt(i);
      const end = i + (codePoint > 0xffff ? 2 : 1);
      fail(
        'NON_ASCII',
        [i, end],
        `输入必须是纯 ASCII，却在位置 ${i} 遇到了非 ASCII 字符 ${JSON.stringify(
          source.slice(i, end),
        )}`,
      );
    }
  }

  const tokens = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];

    if (isWhitespace(ch)) {
      i += 1;
      continue;
    }

    const start = i;

    if (ch === '\\') {
      i += 1;
      if (i < source.length && isLetter(source[i])) {
        while (i < source.length && isLetter(source[i])) i += 1;
        tokens.push({
          type: TOKEN_TYPES.COMMAND,
          value: source.slice(start + 1, i),
          start,
          end: i,
        });
      } else {
        // 控制符号：\,  \{  \}  \\  等，值就是反斜杠后的那一个字符。
        if (i < source.length) i += 1;
        tokens.push({
          type: TOKEN_TYPES.COMMAND,
          value: source.slice(start + 1, i),
          start,
          end: i,
        });
      }
      continue;
    }

    if (isDigit(ch)) {
      while (i < source.length && isDigit(source[i])) i += 1;
      tokens.push({
        type: TOKEN_TYPES.NUM,
        value: source.slice(start, i),
        start,
        end: i,
      });
      continue;
    }

    if (isLetter(ch)) {
      i += 1;
      tokens.push({
        type: TOKEN_TYPES.SYM,
        value: ch,
        start,
        end: i,
      });
      continue;
    }

    i += 1;
    tokens.push({
      type: TOKEN_TYPES.CHAR,
      value: ch,
      start,
      end: i,
    });
  }

  tokens.push({
    type: TOKEN_TYPES.EOF,
    value: '',
    start: source.length,
    end: source.length,
  });

  return tokens;
}
