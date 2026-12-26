const unary = Object.fromEntries(
  "sin cos tan asin acos atan sinh cosh tanh sqrt cbrt abs exp sign floor ceil log2"
    .split(" ")
    .map((k) => [k, Math[k]]),
);
Object.assign(unary, { ln: Math.log, log: Math.log10, lg: Math.log10 });
const binary = { min: Math.min, max: Math.max, pow: Math.pow };

// A small arithmetic grammar. Never treats a model expression as JavaScript.
export function compileExpression(source) {
  if (typeof source !== "string" || source.length > 120) return null;
  const s = source.toLowerCase().replace(/π/g, "pi").trim();
  const lex = /\s*(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|[a-z][a-z0-9]*|\*\*|[+\-*/^(),])/gy;
  const tokens = [];
  for (let i = 0; i < s.length;) {
    lex.lastIndex = i;
    const m = lex.exec(s);
    if (!m || tokens.length >= 100) return null;
    tokens.push(m[1]);
    i = lex.lastIndex;
  }
  let pos = 0,
    depth = 0;
  const take = (t) => tokens[pos] === t && (++pos, true);
  function primary() {
    if (++depth > 28) throw Error();
    const t = tokens[pos++];
    let fn;
    if (t === "(") {
      fn = sum();
      if (!take(")")) throw Error();
    } else if (t === "x") fn = (x, a) => x;
    else if (t === "a") fn = (x, a) => a;
    else if (t === "e" || t === "pi") fn = () => (t === "e" ? Math.E : Math.PI);
    else if (t && Object.hasOwn(unary, t)) {
      if (!take("(")) throw Error();
      const v = sum();
      if (!take(")")) throw Error();
      fn = (x, a) => unary[t](v(x, a));
    } else if (t && Object.hasOwn(binary, t)) {
      if (!take("(")) throw Error();
      const l = sum();
      if (!take(",")) throw Error();
      const r = sum();
      if (!take(")")) throw Error();
      fn = (x, a) => binary[t](l(x, a), r(x, a));
    } else if (t && /^[.\d]/.test(t) && Number.isFinite(Number(t))) fn = () => Number(t);
    else throw Error();
    depth--;
    return fn;
  }
  function sign() {
    if (take("-")) {
      const v = sign();
      return (x, a) => -v(x, a);
    }
    if (take("+")) return sign();
    return power();
  }
  function power() {
    const l = primary();
    if (!take("^") && !take("**")) return l;
    const r = sign();
    return (x, a) => Math.pow(l(x, a), r(x, a));
  }
  function product() {
    let fn = sign();
    for (;;) {
      let op = tokens[pos];
      if (op === "*" || op === "/") pos++;
      else if (op === "(" || (op && /^[a-z]/.test(op))) op = "*";
      else return fn;
      const l = fn,
        r = sign();
      fn = (x, a) => (op === "*" ? l(x, a) * r(x, a) : l(x, a) / r(x, a));
    }
  }
  function sum() {
    let fn = product();
    while (tokens[pos] === "+" || tokens[pos] === "-") {
      const op = tokens[pos++],
        l = fn,
        r = product();
      fn = (x, a) => (op === "+" ? l(x, a) + r(x, a) : l(x, a) - r(x, a));
    }
    return fn;
  }
  try {
    const fn = sum();
    return pos === tokens.length ? fn : null;
  } catch {
    return null;
  }
}
