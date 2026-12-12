/**
 * 手写公式清单 —— 对随机测试的补充。
 *
 * 这里是三轮评审里"测试全绿之后才抓到 bug"的那些形状，每一条都对应一次真实事故：
 *   (a+b)^2 / (sin x)^2      → 解码丢掉可见括号（P0，语义从 (sin x)² 变成 sin(x²)）
 *   x+\sin{y}               → finalizeOutput 的 UTF-16 / 码位混用（假 AMBIGUOUS）
 *   \iint (\iint{x})^{...}  → 大运算符主体的上下标被贴到外层
 *
 * 断言只用 E4（字符串不动点），因为规范形式允许 decode 输出与源不同形：
 *   encode(decode(encode(s))) === encode(s)
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { encode } from '../src/core/encode.js';
import { decode } from '../src/core/decode.js';

const CASES = [
  ['(a+b)^2', '括号作上标底数'],
  ['(ab)^2', '括号内并置'],
  ['(\\sin x)^2', '括号内函数 —— 历史 P0'],
  ['(\\frac{a}{b})^2', '括号内分式'],
  ['(-x)^2', '一元负号作底数'],
  ['x+\\sin{y}', '保留字前的非 BMP 字符 —— 历史 P0'],
  ['\\sin x', '函数单原子参数'],
  ['\\sin{2x}', '函数复合参数'],
  ['\\frac{a}{\\frac{b}{c}}', '嵌套分式'],
  ['\\frac{\\frac{a}{b}}{c}', '嵌套分式（另一侧）'],
  ['\\sum_{i=1}^{n} i^2', '求和与限界'],
  ['\\iint (\\iint{x})^{\\log C}', '大运算符主体的上下标归属'],
  ['\\vec{AB}', '跨字符重音回退'],
  ['\\sqrt[5]{x}', '根指数换幂'],
  ['\\mathcal{F}', '手写体（空洞回退）'],
  ['\\text{if } x>0', '文本节点与转义'],
  ['\\int_0^1 x^2 \\mathrm{d}x', '积分与正体 d'],
  ['2x', '隐式乘'],
  ['2\\cdot x', '显式乘'],
  ['\\forall x P(x)', '量词（作用域不表达）'],
];

for (const [source, why] of CASES) {
  test(`手写清单：${why} — ${source}`, () => {
    const first = encode(source);
    assert.equal(first.ok, true, `encode 应成功：${source}，实际 ${first.error}`);

    const back = decode(first.unicode);
    assert.equal(back.ok, true, `decode 应成功：${JSON.stringify(first.unicode)}，实际 ${back.error}`);

    // decode 的输出必须是纯 ASCII 可打印字符
    assert.match(back.latex, /^[\x20-\x7e]*$/, 'decode 输出必须纯 ASCII');

    // E4：字符串不动点
    const second = encode(back.latex);
    assert.equal(second.ok, true, `再编码应成功：${back.latex}`);
    assert.equal(second.unicode, first.unicode, 'E4 失败：字符串不是不动点');

    // 解码自身幂等
    const again = decode(first.unicode);
    assert.equal(again.latex, back.latex, '解码应当幂等');
  });
}

test('手写清单：空公式往返平凡成立', () => {
  const r = encode('');
  assert.equal(r.ok, true);
  assert.equal(r.unicode, '');
  const d = decode('');
  assert.equal(d.ok, true);
  assert.equal(d.latex, '');
});
