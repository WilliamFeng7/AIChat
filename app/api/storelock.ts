/** All read-modify-write operations on one workspace share its queue, including background generation. */
const shared = globalThis as typeof globalThis & { __storeLocks?: Map<string, Promise<unknown>> };
const locks = shared.__storeLocks ||= new Map();

export function withStoreLock<T>(fn: () => Promise<T>, key: string): Promise<T> {
  const previous = locks.get(key) || Promise.resolve();
  const run = previous.then(fn, fn);
  locks.set(key, run);
  const release = () => { if (locks.get(key) === run) locks.delete(key); };
  run.then(release, release);
  return run;
}

export function uniqueTmp(base: string): string {
  return `${base}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 10)}.tmp`;
}
