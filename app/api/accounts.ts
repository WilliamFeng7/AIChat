import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { accessDenied, checkAccess, readCookie } from "./access";
import { uniqueTmp, withStoreLock } from "./storelock";

const ROOT = process.env.DATA_DIR || path.join(process.cwd(), "data");
const INDEX = path.join(ROOT, "accounts.json");
const COOKIE = "aichat_session";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
export type Account = { id: string; username: string };
type StoredAccount = Account & { salt: string; hash: string };
type Registry = {
  users: StoredAccount[];
  sessions: { digest: string; userId: string; expires: number }[];
};

async function readIndex(): Promise<Registry> {
  try {
    return JSON.parse(await fs.readFile(INDEX, "utf8"));
  } catch (error: any) {
    if (error.code === "ENOENT") return { users: [], sessions: [] };
    throw error;
  }
}

async function writeIndex(index: Registry) {
  await fs.mkdir(ROOT, { recursive: true });
  const tmp = uniqueTmp(INDEX);
  await fs.writeFile(tmp, JSON.stringify(index), { mode: 0o600 });
  await fs.rename(tmp, INDEX);
}

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function identity(req: Request): Promise<{ account: Account | null; expired: boolean }> {
  const token = readCookie(req, COOKIE);
  if (!token) return { account: null, expired: false };
  if (/^[a-f0-9]{64}$/.test(token)) {
    const index = await readIndex();
    const key = digest(token);
    const session = index.sessions.find((s) => s.digest === key && s.expires > Date.now());
    const user = session && index.users.find((u) => u.id === session.userId);
    if (user) return { account: { id: user.id, username: user.username }, expired: false };
  }
  return { account: null, expired: true };
}

export function accountResponse(req: Request, account: Account | null, token?: string) {
  const response = NextResponse.json({ account }, {
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
  if (token !== undefined) {
    response.cookies.set(COOKIE, token, {
      path: "/", httpOnly: true, sameSite: "lax",
      secure: new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https",
      maxAge: token ? SESSION_SECONDS : 0,
    });
  }
  return response;
}

export function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export function isSameSiteWrite(req: Request): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser client
  try {
    const host = new URL(origin).host;
    return host === (req.headers.get("host") || new URL(req.url).host);
  } catch {
    return false;
  }
}

function passwordHash(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 },
      (err, key) => err ? reject(err) : resolve(key));
  });
}

const limits = globalThis as typeof globalThis & {
  __accountLimits?: { pending: number; names: Map<string, { count: number; until: number }> };
};
const attempts = limits.__accountLimits ||= { pending: 0, names: new Map() };

export async function changeAccount(req: Request, body: any) {
  const action = body?.action;
  const expected = req.headers.get("x-aichat-scope") || "guest";
  const { account } = await identity(req);
  if (expected !== (account?.id || "guest")) return scopeChanged(false);
  const oldToken = readCookie(req, COOKIE);
  if (action === "logout") {
    if (oldToken) await withStoreLock(async () => {
      const index = await readIndex();
      const oldDigest = digest(oldToken);
      index.sessions = index.sessions.filter((s) => s.digest !== oldDigest && s.expires > Date.now());
      await writeIndex(index);
    }, INDEX);
    return accountResponse(req, null, "");
  }
  if (action !== "register" && action !== "login") return errorResponse("未知账号操作", 400);
  if (action === "register" && !checkAccess(req)) return accessDenied();
  const username = typeof body.username === "string" ? body.username.trim().normalize("NFKC") : "";
  const password = body.password;
  if (username.length < 2 || username.length > 40 || /[\u0000-\u001f\u007f]/u.test(username)) {
    return errorResponse("用户名需要 2 至 40 个字符", 400);
  }
  if (typeof password !== "string" || !password.length || password.length > 128 ||
      (action === "register" && password.length < 8)) {
    return errorResponse("密码需要 8 至 128 个字符", 400);
  }

  const nameKey = username.toLowerCase();
  const now = Date.now();
  for (const [key, attempt] of attempts.names) {
    if (attempt.until <= now) attempts.names.delete(key);
  }
  const attempt = attempts.names.get(nameKey) || { count: 0, until: now + 10 * 60 * 1000 };
  if (attempt.count >= 12 || attempts.pending >= 4) return errorResponse("尝试过于频繁，请稍后再试", 429);
  attempt.count++;
  attempts.names.set(nameKey, attempt);
  attempts.pending++;
  try {
    const index = await readIndex();
    const existing = index.users.find((user) => user.username.toLowerCase() === nameKey);
    const salt = (action === "login" && existing?.salt) || randomBytes(16).toString("hex");
    const hash = await passwordHash(password, salt);
    if (action === "login" && (!existing || !timingSafeEqual(hash, Buffer.from(existing.hash, "hex")))) {
      return errorResponse("用户名或密码错误", 401);
    }
    return await withStoreLock(async () => {
      const current = await readIndex();
      let user = existing;
      if (action === "register") {
        if (current.users.some((entry) => entry.username.toLowerCase() === nameKey)) {
          return errorResponse("用户名已被使用", 409);
        }
        user = { id: randomUUID(), username, salt, hash: hash.toString("hex") };
        current.users.push(user);
      }
      if (!user) return errorResponse("用户名或密码错误", 401);
      const token = randomBytes(32).toString("hex");
      const oldDigest = digest(oldToken);
      current.sessions = current.sessions.filter((s) => s.expires > Date.now() && s.digest !== oldDigest);
      current.sessions.push({ digest: digest(token), userId: user.id, expires: Date.now() + SESSION_SECONDS * 1000 });
      await writeIndex(current);
      attempts.names.delete(nameKey);
      return accountResponse(req, { id: user.id, username: user.username }, token);
    }, INDEX);
  } finally {
    attempts.pending--;
  }
}

export type Workspace = { scope: string; dir: string };

export async function requireAccount(req: Request): Promise<Account | NextResponse> {
  if (req.method !== "GET" && !isSameSiteWrite(req)) return errorResponse("请求来源无效", 403);
  const { account } = await identity(req);
  if (!account) return NextResponse.json({ error: "请先登录", loginRequired: true, scopeChanged: true }, {
    status: 401, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
  const expected = req.headers.get("x-aichat-scope") ?? new URL(req.url).searchParams.get("scope");
  if (expected && expected !== account.id) return scopeChanged(false);
  return account;
}

export async function resolveWorkspace(req: Request): Promise<Workspace | NextResponse> {
  const account = await requireAccount(req);
  if (account instanceof Response) return account;
  const expected = req.headers.get("x-aichat-scope") ?? new URL(req.url).searchParams.get("scope");
  if (expected !== account.id) return scopeChanged(false);
  return { scope: account.id, dir: path.join(ROOT, "users", account.id) };
}

function scopeChanged(expired: boolean) {
  return NextResponse.json({ error: "账号已切换，请刷新页面", scopeChanged: true }, {
    status: expired ? 401 : 409, headers: { "Cache-Control": "no-store" },
  });
}
