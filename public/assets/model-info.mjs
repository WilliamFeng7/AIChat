// Existing conversations and saved providers may only have an API model ID.
const deepSeekNames = new Map([
  ["deepseek-flash", "DEEPSEEK V4.1 FLASH"],
  ["deepseek-v4-pro", "DEEPSEEK V4 PRO"],
  ["deepseek-v4-flash", "DEEPSEEK V4 FLASH"],
]);

export function modelDisplayName(id, advertisedName) {
  const name = typeof advertisedName === "string" ? advertisedName.trim() : "";
  if (name && name !== id) {
    return /^deepseek(?:[-\s]|$)/i.test(name) ? name.replace(/-/g, " ").toUpperCase() : name;
  }
  return deepSeekNames.get(id) || (typeof id === "string" ? id : "");
}

export const deepSeekLevels = ["low", "high", "max"];

export function isOfficialDeepSeekModel(baseUrl, id) {
  if (id !== "deepseek-flash" && id !== "deepseek-v4-pro") return false;
  try {
    return new URL(baseUrl).origin === "https://api.deepseek.com";
  } catch {
    return false;
  }
}

// DeepSeek's native effort aliases. This also resolves preferences saved under older menus.
export function deepSeekEffort(value) {
  switch (value) {
    case "off": case "disabled": case "none": return "none";
    case "minimal": case "low": return "low";
    case "medium": case "xhigh": case "high": return "high";
    case "ultra": case "max": return "max";
    default: return "default";
  }
}
