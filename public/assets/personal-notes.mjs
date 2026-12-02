/** @typedef {{ id: string, text: string, updatedAt?: number }} Note */
/** @typedef {{ personal?: Note[], personalDeleted?: Record<string, number>, personalClearedAt?: number }} Notes */

function timestamp(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Merge the manual-note fields of two memory snapshots without changing automatic extractions.
 * @param {Notes} previous
 * @param {Notes} incoming
 * @returns {Notes}
 */
export function mergePersonalNotes(previous = {}, incoming = {}) {
  const snapshots = [previous, incoming];
  if (!snapshots.some((s) => s.personal || s.personalDeleted || s.personalClearedAt != null)) return {};

  const cleared = Math.max(...snapshots.map((s) => timestamp(s.personalClearedAt, -1)));
  /** @type {Record<string, number>} */
  const deleted = Object.create(null);
  /** @type {Map<string, Note>} */
  const notes = new Map();
  for (const snapshot of snapshots) {
    for (const [id, value] of Object.entries(snapshot.personalDeleted || {})) {
      const ts = timestamp(value, -1);
      // A global clear already covers older individual deletions.
      if (ts > cleared) deleted[id] = Math.max(deleted[id] ?? -1, ts);
    }
    for (const note of Array.isArray(snapshot.personal) ? snapshot.personal : []) {
      if (!note || typeof note.id !== "string" || typeof note.text !== "string") continue;
      const current = notes.get(note.id);
      const ts = timestamp(note.updatedAt, 0);
      const currentTs = timestamp(current?.updatedAt, 0);
      if (!current || ts > currentTs || (ts === currentTs && note.text > current.text)) notes.set(note.id, note);
    }
  }
  /** @type {Notes} */
  const result = {};
  result.personal = [...notes.values()].filter((n) => timestamp(n.updatedAt, 0) > Math.max(cleared, deleted[n.id] ?? -1));
  result.personalDeleted = deleted;
  if (cleared >= 0) result.personalClearedAt = cleared;
  return result;
}
