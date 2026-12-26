// Compatibility for explicit figure fences. Accept bounded arrays and scalar
// values, not arbitrary YAML, object constructors or executable expressions.
const fields = new Set([
  "kind",
  "type",
  "title",
  "caption",
  "subject",
  "nodes",
  "edges",
  "links",
  "parts",
  "items",
  "x",
  "y",
  "f",
  "a",
  "unit",
  "data",
  "media",
  "angle",
  "sides",
  "n",
  "root",
  "groups",
  "shares",
  "mode",
  "direction",
  "cause",
  "naturalRate",
  "expectedInflation",
  "newExpectedInflation",
]);
const plainKind =
  /^(?:flow|flowchart|tree|cycle|scene|plot|triangle|vectors|bars|org|refraction|phillips)$/i;
const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const bad = () => {
  throw new SyntaxError("Invalid figure data");
};

export function parseFigureData(input, allowShorthand = true) {
  if (input.length > 8200) bad();
  try {
    return JSON.parse(input);
  } catch (error) {
    if (!allowShorthand) throw error;
  }

  let source = input
    .trim()
    .replace(/^figure[ \t]*\r?\n/i, "")
    .trim();
  if (/^phillips$/i.test(source)) return { kind: "phillips" };
  if (source.startsWith("{")) {
    if (!source.endsWith("}")) bad();
    source = source.slice(1, -1);
  }
  const result = Object.create(null);
  const firstLine = source.split(/\r?\n/, 1)[0].trim();
  if (plainKind.test(firstLine) && source.includes("\n")) {
    result.kind = firstLine.toLowerCase();
    source = source.slice(source.indexOf("\n") + 1);
  }
  let pos = 0,
    remaining = 1400;
  function space() {
    while (pos < source.length && /\s/u.test(source[pos])) pos++;
  }
  function quoted() {
    const start = pos++;
    while (pos < source.length) {
      const c = source[pos++];
      if (c === "\\") {
        pos++;
        continue;
      }
      if (c === '"') return JSON.parse(source.slice(start, pos));
    }
    bad();
  }
  function value(depth) {
    if (depth > 6 || --remaining < 0) bad();
    space();
    if (source[pos] === '"') return quoted();
    if (source[pos] === "[") {
      pos++;
      const items = [];
      space();
      while (pos < source.length && source[pos] !== "]") {
        items.push(value(depth + 1));
        space();
        if (source[pos] === "]") break;
        if (source[pos++] !== ",") bad();
        space();
      }
      if (source[pos++] !== "]") bad();
      return items;
    }
    const start = pos;
    while (pos < source.length && !/[,\]\r\n]/.test(source[pos])) pos++;
    const raw = source.slice(start, pos).trim();
    if (!raw || raw.length > 300 || /[\[{}<>;"\\]/u.test(raw)) bad();
    if (number.test(raw)) {
      const n = Number(raw);
      if (!Number.isFinite(n)) bad();
      return n;
    }
    return raw;
  }
  space();
  while (pos < source.length) {
    const literal = source[pos] === '"';
    const key = literal ? quoted() : /^[A-Za-z]+/.exec(source.slice(pos))?.[0];
    if (!fields.has(key) || Object.hasOwn(result, key)) bad();
    if (!literal) pos += key.length;
    space();
    if (source[pos++] !== ":") bad();
    result[key] = value(0);
    const end = pos;
    space();
    if (pos === source.length) break;
    if (source[pos] === ",") {
      pos++;
      space();
    } else if (!source.slice(end, pos).includes("\n")) bad();
  }
  if (!plainKind.test(result.kind || result.type)) bad();
  return result;
}
