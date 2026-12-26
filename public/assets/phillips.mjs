// The economic model describes relationships. Positions and line segments
// are owned by the renderer; no slope trick or invented series is needed.
const topic =
  /\b(?:srpc|lrpc)\b|phill?ips['’]?\s*(?:curve|曲线)|(?:菲|飞|费)利(?:普|浦|润)(?:斯|士)?\s*曲线|失业(?:率)?.{0,12}(?:通胀|通货膨胀).{0,10}(?:关系|权衡|曲线)|(?:通胀|通货膨胀).{0,12}失业(?:率)?.{0,10}(?:关系|权衡|曲线)/iu;
const followUp =
  /不是数学|不要(?:数学|公式|函数)|宏观经济|AP\s*宏观|图呢|图示.*(?:错误|有误|不完整|读取)|再画|重[新做]?画|重新生成|看不懂|这张图|刚才|前面|沿曲线|通胀预期|预期通胀|长期均衡|供给冲击|总需求|再解释|redraw|same curve/iu;
const mathTask =
  /(?:求|算)(?:解|出)?(?:导数|斜率|方程)|按(?:以下|这个)?函数|(?:只|请|用)(?:绘制|画)?(?:数学|函数)|\by\s*=\s*[-+\d(]|plot\s+the\s+function/iu;
export function asksForPhillips(messages) {
  const last = String(messages.at(-1)?.content || "")
    .split("【附件：", 1)[0]
    .slice(0, 1200);
  if (mathTask.test(last) && !/不是数学|不要数学|不用公式|不要公式/u.test(last)) return false;
  if (topic.test(last)) return true;
  if (
    !followUp.test(last) ||
    /组织|职位|部门|函数图像|供需曲线|拉弗曲线|IS[-– ]LM|货币市场|AD[-– ]AS/iu.test(last)
  )
    return false;
  for (const m of messages.slice(-9, -1).reverse()) {
    const t = String(m.content || "")
      .split("【附件：", 1)[0]
      .slice(0, 1200);
    if (topic.test(t)) return true;
    if (m.role === "user" && /画|曲线|图|部门|组织|chart|diagram/iu.test(t) && !followUp.test(t)) break;
  }
  return false;
}

export function phillipsGuide(question) {
  const supply = /供给冲击|供应冲击|supply shock/iu.test(question);
  const shift = supply || /通胀预期|预期通胀|曲线(?:上移|下移|平移)|expected inflation/iu.test(question);
  const demand = /总需求|紧缩|扩张政策|aggregate demand/iu.test(question);
  const diagram = { kind: "phillips" };
  if (shift && !demand) diagram.mode = "shift";
  else if (demand && !shift) diagram.mode = "demand";
  else if (!shift && !demand && /长期均衡|long.run equilibrium/iu.test(question))
    diagram.mode = "longrun";
  if (supply) diagram.cause = "supply";
  if (
    /下降|下移|紧缩|减少|需求收缩|正向供给|正面供给|有利供给|decreas|contractionary|positive supply/iu.test(
      question,
    ) &&
    !/上升|上移|扩张|需求增加|不利供给|负向供给|adverse/iu.test(question)
  )
    diagram.direction = "down";
  return [
    "Use the user's language. For an AP Phillips diagram start with this figure block:",
    "\x60\x60\x60figure\n" + JSON.stringify(diagram) + "\n\x60\x60\x60",
    "The app labels unemployment on x, inflation on y, downward SRPC and vertical LRPC at u*. A=lower unemployment, B=higher, E=intersection. Demand moves along SRPC. Shocks to supply or expected inflation shift it. At E actual inflation equals expected inflation, unemployment equals u*. No formulas or coordinates. Explain briefly unless only a diagram is requested.",
    /[%％]/.test(question) &&
      "Use naturalRate, expectedInflation or newExpectedInflation in percentage points only for values explicitly supplied.",
  ]
    .filter(Boolean)
    .join("\n");
}

function percent(value, min = -100) {
  const n =
    typeof value === "string" && /^-?\d+(?:\.\d+)?%?$/.test(value)
      ? Number(value.replace(/%$/, ""))
      : value;
  return Number.isFinite(n) && n >= min && n <= 100 ? n : null;
}

export function phillipsSpec(raw = {}) {
  const mode = ["overview", "demand", "shift", "longrun"].includes(raw.mode) ? raw.mode : "overview";
  const cause = raw.cause === "supply" ? "supply" : "expectations";
  const naturalRate = percent(raw.naturalRate, 0);
  const expectedInflation = percent(raw.expectedInflation);
  const next = percent(raw.newExpectedInflation);
  const newExpectedInflation = expectedInflation !== null && next !== expectedInflation ? next : null;
  const down =
    newExpectedInflation !== null ? newExpectedInflation < expectedInflation : raw.direction === "down";
  return {
    kind: "phillips",
    title: "菲利普斯曲线",
    caption: "",
    mode,
    cause,
    naturalRate,
    expectedInflation,
    newExpectedInflation,
    direction: down ? "down" : "up",
  };
}

export function describePhillips(s) {
  const at = s.naturalRate !== null ? " " + s.naturalRate + "%" : "";
  const shift = s.direction === "down" ? "下移" : "上移";
  const change =
    s.newExpectedInflation !== null
      ? "（" + s.expectedInflation + "% → " + s.newExpectedInflation + "%）"
      : "";
  return (
    "菲利普斯曲线；横轴失业率，纵轴通胀率；LRPC 在自然失业率 u*" +
    at +
    " 处垂直；A、E、B 位于向下倾斜的 SRPC₁ 上，E 为长期均衡；SRPC₂ " +
    shift +
    change
  );
}

// Use economic labels as well as geometry. A plain math problem with the same
// coefficients must remain a math graph.
export function phillipsFromScene(s) {
  const tags = s.parts.map((p) => (typeof p.at(-1) === "string" ? p.at(-1) : "")).join(" ");
  if (
    !/SRPC/i.test(tags) ||
    !/LRPC/i.test(tags) ||
    !/(?:失业率|通胀率|unemployment|inflation)/iu.test(tags)
  )
    return null;
  if (!s.parts.some((p) => ["line", "dash", "path"].includes(p[0]))) return null;
  return phillipsSpec({ direction: /预期(?:通胀)?(?:下降|降低|↓)/u.test(tags) ? "down" : "up" });
}

export function phillipsFromPlot(s, context, hasPhillipsPrompt = false) {
  if (s.f.length !== 3 || s.a || (!hasPhillipsPrompt && !topic.test(context))) return null;
  const formulas = s.f.map((t) => t.replace(/\s+/g, "").replace(/−/g, "-"));
  const vertical = formulas
    .map((t) => /^(-?\d+(?:\.\d+)?)\*\(x-(\d+(?:\.\d+)?)\)(?:[+-]\d+(?:\.\d+)?)?$/.exec(t))
    .find((m) => m && Math.abs(Number(m[1])) >= 100);
  if (!vertical) return null;
  const naturalRate = Number(vertical[2]);
  const short = formulas
    .map((t) => /^(-?\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\*\(x-(\d+(?:\.\d+)?)\)$/.exec(t))
    .filter((m) => m && Number(m[2]) > 0 && Number(m[3]) === naturalRate);
  if (short.length !== 2 || Number(short[0][2]) !== Number(short[1][2])) return null;
  return phillipsSpec({
    naturalRate,
    expectedInflation: Number(short[0][1]),
    newExpectedInflation: Number(short[1][1]),
  });
}
