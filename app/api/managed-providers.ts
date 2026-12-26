import { promises as fs } from "node:fs";
import path from "node:path";
type Provider = {
  id: string; name: string; baseURL: string; type: "openai"; apiKey: string; accounts: string[];
  balanceFormat?: "auto" | "sub2api";
  models?: { id: string; ctx?: number; enabled: boolean }[]; defaultModel?: string;
};
type Config = { providers: Provider[]; trial?: { providerId: string; model: string } };
async function configuration(): Promise<Config> {
  const root = process.env.DATA_DIR || path.join(process.cwd(), "data");
  try { return JSON.parse(await fs.readFile(path.join(root, "managed-providers.json"), "utf8")); }
  catch (error: any) { if (error.code === "ENOENT") return { providers: [] }; throw error; }
}
export function managedId(id: unknown): id is string { return typeof id === "string" && id.startsWith("managed-"); }
export async function accountProvider(accountId: string, id: string) {
  const config = await configuration();
  return config.providers.find(p => p.id === id && p.accounts.includes(accountId));
}
export async function withManagedProviders(store: any, accountId: string) {
  const configured = (await configuration()).providers.filter(p => p.accounts.includes(accountId));
  if (!configured.length) return store;
  const saved = Array.isArray(store?.providers) ? store.providers : [];
  const providers = saved.filter((p: any) => !configured.some(c => c.id === p.id));
  let settings = store?.settings;
  for (const p of configured) {
    const prior = saved.find((item: any) => item.id === p.id);
    // Explicitly select public fields. Credential and account grants remain server-side.
    providers.push({ id: p.id, type: p.type, name: p.name, baseURL: p.baseURL, apiKey: "", managed: true,
      models: prior?.models?.length ? prior.models : p.models || [] });
    if (!prior && p.defaultModel && !settings?.defaultModel && (!settings?.activeProviderId || settings.activeProviderId === "server")) {
      settings = { ...settings, activeProviderId: p.id, activeModel: p.defaultModel, defaultModel: p.id + "::" + p.defaultModel };
    }
  }
  return { ...store, updatedAt: store?.updatedAt || 1, providers, ...(settings ? { settings } : {}) };
}
export async function trialProvider() {
  const config = await configuration();
  if (!config.trial) return null;
  const provider = config.providers.find(p => p.id === config.trial!.providerId);
  if (!provider?.apiKey || !config.trial.model || provider.type !== "openai") throw new Error("试用服务商配置无效");
  return { baseURL: provider.baseURL, apiKey: provider.apiKey, model: config.trial.model };
}
