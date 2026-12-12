// 由 tools/build-tables.mjs 生成，不要手改。
// 数据源：data/operators.json（命令 → Unicode 字符，取自 docs/04-可逆性契约.md §4.2）。
// 每个值是单个码位（Number）；charOf() 返回字符或 null。

export const OPERATORS = {
  "\\angle": 0x2220,
  "\\approx": 0x2248,
  "\\ast": 0x2217,
  "\\cap": 0x2229,
  "\\cdot": 0x00B7,
  "\\cdots": 0x22EF,
  "\\circ": 0x2218,
  "\\cong": 0x2245,
  "\\cup": 0x222A,
  "\\div": 0x00F7,
  "\\emptyset": 0x2205,
  "\\equiv": 0x2261,
  "\\exists": 0x2203,
  "\\forall": 0x2200,
  "\\frac": 0x2044,
  "\\ge": 0x2265,
  "\\iff": 0x27FA,
  "\\iint": 0x222C,
  "\\implies": 0x27F9,
  "\\in": 0x2208,
  "\\infty": 0x221E,
  "\\int": 0x222B,
  "\\land": 0x2227,
  "\\ldots": 0x2026,
  "\\le": 0x2264,
  "\\lor": 0x2228,
  "\\mapsto": 0x21A6,
  "\\mp": 0x2213,
  "\\nabla": 0x2207,
  "\\ne": 0x2260,
  "\\neg": 0x00AC,
  "\\ni": 0x220B,
  "\\notin": 0x2209,
  "\\oint": 0x222E,
  "\\parallel": 0x2225,
  "\\partial": 0x2202,
  "\\perp": 0x22A5,
  "\\pm": 0x00B1,
  "\\prod": 0x220F,
  "\\propto": 0x221D,
  "\\setminus": 0x2216,
  "\\sim": 0x223C,
  "\\simeq": 0x2243,
  "\\sqrt": 0x221A,
  "\\subset": 0x2282,
  "\\subseteq": 0x2286,
  "\\sum": 0x2211,
  "\\supset": 0x2283,
  "\\supseteq": 0x2287,
  "\\times": 0x00D7,
  "\\to": 0x2192,
};

// 命令名（带反斜杠）→ 单个字符；未知命令返回 null。
export function charOf(op) {
  if (!Object.hasOwn(OPERATORS, op)) return null;
  return String.fromCodePoint(OPERATORS[op]);
}
