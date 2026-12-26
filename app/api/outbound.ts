import { lookup } from "node:dns";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch as send, type RequestInit as OutboundInit } from "undici";

const operatorOrigins = new Set(
  [process.env.BASE_URL, process.env.ANTHROPIC_URL, process.env.GOOGLE_URL, process.env.AZURE_URL,
    ...(process.env.AICHAT_TRUSTED_PROVIDER_ORIGINS || "").split(",")]
    .flatMap(value => { try { return [new URL(value!.trim()).origin]; } catch { return []; } }),
);
function publicAddress(value: string): boolean {
  if (!ipaddr.isValid(value)) return false;
  const ip = ipaddr.process(value);
  return ip.range() === "unicast" && (ip.kind() === "ipv4" || (ip.toByteArray()[0] & 0xe0) === 0x20);
}

// Filter the resolver used by the socket itself. TLS still verifies the original hostname.
const publicAgent = new Agent({ connect: { lookup(host, options, cb) {
  lookup(host, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, "", 0);
    if (!addresses.length || addresses.some(record => !publicAddress(record.address))) {
      return cb(new Error("服务商必须使用公网地址"), "", 0);
    }
    if (options.all) return cb(null, addresses);
    return cb(null, addresses[0].address, addresses[0].family);
  });
} } });

export function allowedEndpoint(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) return false;
    if (operatorOrigins.has(url.origin)) return true;
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
    return url.protocol === "https:" && !host.includes("%") && host !== "localhost" &&
      !host.endsWith(".localhost") && !host.endsWith(".local") && (!isIP(host) || publicAddress(host));
  } catch { return false; }
}

export function providerFetch(raw: string, init: RequestInit = {}) {
  if (!allowedEndpoint(raw)) throw new Error("服务商地址必须是公网 HTTPS 或管理员配置的地址");
  const options = { ...init, redirect: "error" as const, cache: "no-store" as const,
    ...(operatorOrigins.has(new URL(raw).origin) ? {} : { dispatcher: publicAgent }) };
  return send(raw, options as OutboundInit) as unknown as Promise<Response>;
}
