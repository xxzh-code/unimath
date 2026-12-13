# unimath

> 把数学公式写成纯文本：ASCII LaTeX ⇄ Unicode，**可逆**。

聊天、邮件、issue、代码注释、终端里都没有公式渲染器。截图不可搜索，LaTeX 源码对非技术读者是天书。
unimath 把公式编译成一段**纯 Unicode 文本**，并且**能倒回来**。

```js
encode('\\frac{ab}{cd}')        // '(𝑎𝑏)⁄(𝑐𝑑)'
encode('\\sum_{i=1}^{n} i^2')   // '∑ᵢ₌₁ⁿ 𝑖²'
decode('∑ᵢ₌₁ⁿ 𝑖²')              // '\\sum_{i=1}^{n} i^{2}'
```

## 为什么强调"可逆"

绝大多数 LaTeX → Unicode 转换器是单向的：转过去就回不来，于是不能改、不能存、不能进版本控制。

unimath 把"能倒回来"当成**编码器的准入条件**：解码不唯一的构造，根本不进支持列表。
所以它宁可拒绝一个公式，也不输出一个看起来对、其实解不出来的字符串。

## 用法

零依赖、无构建，clone 下来直接 `import`：

```js
import { encode, decode, isEncodable } from './src/index.js';

encode('x^2');
// { ok: true, unicode: '𝑥²', exact: true, warnings: [] }

decode('𝑥²');
// { ok: true, latex: 'x^{2}' }

isEncodable('\\frac{a}{b}');   // true
isEncodable('\\begin{matrix}'); // false
```

出错时**不抛异常**，返回 `{ ok: false, error, at, message }`：

```js
encode('\\mathbb{\\pi}');
// { ok: false, error: 'STYLE_UNAVAILABLE', at: [8, 11], message: '双线体没有希腊字母码位…' }
```

`at` 是源文本里的码位区间（`[start, end)`），可以直接用来画错误下划线；
`STYLE_UNAVAILABLE` 指向失败的那个符号，其余编码期错误仍回退为整式范围。

## 三档输出

| profile | 可逆 | 用途 |
| --- | --- | --- |
| `strict`（默认） | ✅ | 契约本体：输入什么，就能还原成什么 |
| `lossy` | ❌ | 丢掉颜色、编号等排版属性，但结构正确 |
| `visual` | ❌ | 观感优先：`vector(𝐴𝐵)` → `𝐴𝐵⃗`，可选多行堆叠 |

```js
encode('\\vec{AB}');                                          // 'vector(𝐴𝐵)'
encode('\\vec{AB}', { profile: 'visual' });                   // '𝐴𝐵⃗'
encode('\\frac{a}{b}', { profile: 'visual', stacking: true }); // 三行
```

> `visual` 的输出**不要回灌 `decode`**。它可能解出错误结果、也可能直接失败——
> 这是"观感优先"的固有代价，文档里写死了这条边界。

## 能做什么

- 关系、集合、逻辑、箭头、微积分、线性代数（单行）
- 上下标、分式、根式、重音、函数、文本片段
- 矩阵、cases、overbrace（编码为 `matrix(…)` / `cases(…)` / `overbrace(…)`）
- 13 种拉丁字体风格、5 种希腊、5 种数字，含 Unicode 空洞回退

## 做不到什么

| 做不到 | 说明 |
| --- | --- |
| 真正的堆叠分式 | 只能 `𝑎⁄𝑏` |
| 多行对齐（`align`） | 多条公式请分开写 |
| 伸缩括号、根号横线 | Unicode 没有这种能力 |
| `∑` 的上下限上下排列 | 只能 `∑ᵢ₌₁ⁿ`（`visual` + `stacking` 可堆叠） |
| 正体希腊 `\mathrm{\alpha}` | 拒绝，避免与拉丁字母混淆 |

完整边界见 [04-可逆性契约](docs/04-可逆性契约.md)。

## 质量

```
428 条测试，全绿
  ├─ 随机往返 1000 次（固定种子，深度 ≤3）
  ├─ 手写公式清单 21 条（每条对应一次真实事故）
  └─ 七个单元测试套件：parse / encode / decode / tables / visual / named / span
```

数据表由 UCD 生成，构建脚本幂等；CI 在 Node 20/22/24 上跑测试并校验生成物。

## 文档

| 文档 | 内容 |
| --- | --- |
| [04-可逆性契约](docs/04-可逆性契约.md) | 可逆的精确含义、支持表、样式系统、验证方案 |
| [03-Unicode 能力与边界](docs/03-Unicode能力与边界.md) | 码位级事实：能用什么、哪里会坏 |
| [01-立项](docs/01-立项.md) | 为什么做、给谁做 |
| [DEVELOPING.md](DEVELOPING.md) | 开发者视角：架构、里程碑、设计取舍 |

## License

MIT
