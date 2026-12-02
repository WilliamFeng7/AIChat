#!/usr/bin/env node
/**
 * 从 cc-switch 的 Codex 预设生成本项目的模型目录数据。
 *
 * 数据源：cc-switch（farion1231/cc-switch）`src/config/codexProviderPresets.ts`
 * 里的 85 条 Codex 中转预设，每条带 apiFormat、显式 codexChatReasoning、以及
 * modelCatalog（每个模型的 contextWindow / reasoningLevels / 默认档位 / 图片能力）。
 * 这些数据是人工照抄各家官方文档盘点出来的，比任何探测都准，所以直接拿来用。
 *
 * 用法（cc-switch 需要先克隆到本地）：
 *   git clone --depth 1 https://github.com/farion1231/cc-switch.git /tmp/cc-switch
 *   node scripts/ccswitch/gen-codex-catalog.mjs /tmp/cc-switch
 *
 * 产物：app/api/ccswitch/codex-catalog.ts（**生成文件，不要手改**）
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const repo = process.argv[2];
if (!repo || !fs.existsSync(path.join(repo, "src/config/codexProviderPresets.ts"))) {
  console.error("用法: node scripts/ccswitch/gen-codex-catalog.mjs <cc-switch 仓库路径>");
  process.exit(1);
}

const srcPath = path.join(repo, "src/config/codexProviderPresets.ts");
const outPath = path.resolve("app/api/ccswitch/codex-catalog.ts");

// 1) 剥掉 import（预设里用到的都是类型，运行时不需要），补一个 default 导出
let src = fs.readFileSync(srcPath, "utf8");
{
  const lines = src.split("\n");
  const kept = [];
  let inImport = false;
  for (const line of lines) {
    if (line.startsWith("import ")) {
      inImport = !line.trimEnd().endsWith(";");
      continue;
    }
    if (inImport) {
      if (line.trimEnd().endsWith(";")) inImport = false;
      continue;
    }
    kept.push(line);
  }
  src = kept.join("\n") + "\n\nexport default codexProviderPresets;\n";
}

// 2) esbuild 剥类型 → 可执行 ESM
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ccsw-"));
const tsFile = path.join(tmp, "presets.ts");
const jsFile = path.join(tmp, "presets.mjs");
fs.writeFileSync(tsFile, src);
execFileSync("npx", ["--yes", "esbuild@0.24.0", tsFile, "--format=esm", `--outfile=${jsFile}`], {
  stdio: ["ignore", "ignore", "inherit"],
});

const presets = (await import(`file://${jsFile}`)).default;

// 3) 压成本项目要用的形状
const baseFromConfig = (cfg = "") => (cfg.match(/base_url\s*=\s*"([^"]+)"/) || [])[1] || "";
const hostOf = (u) => {
  try {
    return new URL(u).host.toLowerCase();
  } catch {
    return "";
  }
};

const rows = [];
for (const p of presets) {
  const urls = [baseFromConfig(p.config), ...(p.endpointCandidates || [])].filter(Boolean);
  const hosts = [...new Set(urls.map(hostOf).filter(Boolean))];
  const models = (p.modelCatalog || [])
    .filter((x) => x.model)
    .map((x) => {
      const r = { m: x.model };
      const ctx = typeof x.contextWindow === "string" ? parseInt(x.contextWindow, 10) : x.contextWindow;
      if (Number.isFinite(ctx) && ctx > 0) r.ctx = ctx;
      if (x.reasoningLevels?.length) r.lv = x.reasoningLevels;
      if (x.defaultReasoningLevel) r.dl = x.defaultReasoningLevel;
      if (x.inputModalities?.length) r.mod = x.inputModalities;
      return r;
    });
  if (!hosts.length && !models.length) continue;
  const row = { name: p.name, hosts };
  if (p.apiFormat) row.fmt = p.apiFormat;
  if (p.codexChatReasoning) row.cr = p.codexChatReasoning;
  if (models.length) row.models = models;
  rows.push(row);
}

const modelCount = rows.reduce((n, r) => n + (r.models?.length || 0), 0);

const banner = `/**
 * Codex 中转供应商目录 —— 由 scripts/ccswitch/gen-codex-catalog.mjs 生成，请勿手改。
 *
 * 数据源：cc-switch（farion1231/cc-switch）src/config/codexProviderPresets.ts
 * 生成时间：${new Date().toISOString().slice(0, 10)}
 * 覆盖：${rows.length} 个中转预设 / ${modelCount} 个模型条目
 *
 * 字段：
 *   name   预设名
 *   hosts  该预设的接口主机名（匹配用户填的 baseURL 就靠它）
 *   fmt    接口格式：openai_responses（/v1/responses）或 openai_chat（/v1/chat/completions）
 *   cr     该预设显式声明的推理参数形态；**优先于按平台/模型名的推断**
 *   models 模型目录：m=模型名 ctx=上下文窗口 lv=合法 effort 档位 dl=默认档位 mod=输入模态
 */

export interface CodexCatalogModelRow {
  m: string;
  ctx?: number;
  lv?: string[];
  dl?: string;
  mod?: string[];
}

export interface CodexCatalogRow {
  name: string;
  hosts: string[];
  fmt?: "openai_responses" | "openai_chat" | "anthropic";
  cr?: {
    supportsThinking?: boolean;
    supportsEffort?: boolean;
    thinkingParam?: string;
    effortParam?: string;
    effortValueMode?: string;
    outputFormat?: string;
  };
  models?: CodexCatalogModelRow[];
}

export const CODEX_CATALOG: CodexCatalogRow[] = `;

fs.writeFileSync(outPath, banner + JSON.stringify(rows, null, 2) + ";\n");
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`已生成 ${outPath}：${rows.length} 个预设 / ${modelCount} 个模型条目`);
