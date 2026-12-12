/**
 * 公开 API 的契约断言。
 *
 * 这些条目来自 internal/01-契约覆盖率.md：契约里承诺了、但此前没有任何测试守着的东西。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { encode, decode, isEncodable, FORMAT_VERSION } from '../src/index.js';

test('API：FORMAT_VERSION 是正整数', () => {
  assert.equal(typeof FORMAT_VERSION, 'number');
  assert.ok(Number.isInteger(FORMAT_VERSION) && FORMAT_VERSION > 0);
});

test('API：isEncodable 与 encode().ok 严格一致', () => {
  for (const source of ['x^2', '\\sin^2 x', '\\frac{a}{b}', '\\color{red}x', '\\begin{matrix}']) {
    const result = encode(source);
    assert.equal(isEncodable(source), result.ok, `不一致：${source}`);
  }
});

test('API：isEncodable 接受 options', () => {
  assert.equal(isEncodable('\\color{red}x'), false);
  assert.equal(isEncodable('\\color{red}x', { profile: 'lossy' }), true);
  assert.equal(isEncodable('\\frac{a}{b}', { profile: 'visual' }), true);
});

test('不变量：任何档案的输出都不含不可见控制字符', () => {
  // 04 §6.6：v0.2 起不使用 U+2061–2064，也不使用任何 Cf 类字符。
  const invisible = /[\u2060-\u2064\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u;
  const sources = [
    '\\sin x', '\\frac{a}{b}', '\\sum_{i=1}^{n} i^2', '\\vec{AB}',
    '\\text{if } x>0', '\\int_0^1 x^2 \\mathrm{d}x',
  ];
  for (const profile of ['strict', 'lossy', 'visual']) {
    for (const source of sources) {
      const result = encode(source, { profile });
      if (!result.ok) continue;
      assert.doesNotMatch(result.unicode, invisible, `${profile} 档输出含不可见字符：${source}`);
    }
  }
});

test('不变量：严格层输出可被 decode 接受', () => {
  for (const source of ['x^2', '\\frac{a}{b}', '\\sum_{i=1}^{n} i^2', '\\vec{AB}', '\\sin^2 x']) {
    const encoded = encode(source);
    assert.equal(encoded.ok, true, source);
    const decoded = decode(encoded.unicode);
    assert.equal(decoded.ok, true, `${source} → ${encoded.unicode}`);
  }
});

test('不变量：样式不作用于运算符（\u005cmathbf{+} 不产生粗体加号）', () => {
  const result = encode('\\mathbf{a+b}');
  assert.equal(result.ok, true);
  // 字母变粗，运算符保持原样
  assert.match(result.unicode, /[\u{1D400}-\u{1D7FF}]/u, '应有数学字母');
  assert.ok(result.unicode.includes('+'), '加号应保持 ASCII');
});

test('已知不一致：上下标字符只有正体一套（应保持，不要"修好"）', () => {
  const result = encode('x_i');
  assert.equal(result.ok, true);
  // 基字符是数学斜体 𝑥，下标是正体 ᵢ —— 有意为之（04 §5.7）
  assert.equal(result.unicode, '\u{1D465}\u1D62');
});
