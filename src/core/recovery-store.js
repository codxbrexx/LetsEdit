/**
 * Crash / refresh recovery for the Studio (Sejda-style "restore your previous session").
 *
 * The open document and the editing session are kept in IndexedDB on this device only - nothing is
 * uploaded. The session is cleared after a successful download or when the user discards it.
 * Every function is safe to call where IndexedDB is unavailable (private windows, tests): it resolves quietly.
 */

const DB_NAME = 'letsedit-recovery';
const STORE = 'sessions';
const KEY = 'current';
export const RECOVERY_VERSION = 3;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** @param {{filename:string, pdfBytes:ArrayBuffer, session:object}} record */
export async function saveRecovery(record) {
  try {
    await run('readwrite', (s) => s.put({ ...record, version: RECOVERY_VERSION, timestamp: Date.now() }, KEY));
    return true;
  } catch {
    return false;
  }
}

export async function loadRecovery() {
  try {
    const rec = await run('readonly', (s) => s.get(KEY));
    return rec && rec.version === RECOVERY_VERSION && rec.pdfBytes ? rec : null;
  } catch {
    return null;
  }
}

export async function clearRecovery() {
  try {
    await run('readwrite', (s) => s.delete(KEY));
  } catch { /* nothing to clear */ }
  try { localStorage.removeItem('pdf_editor_recovery_v2'); } catch { /* legacy key */ }
}

export function countChanges(session) {
  const annots = Object.values(session.annotations || {}).reduce((n, l) => n + (l ? l.length : 0), 0);
  const pageOps = Object.keys(session.pageSources || {}).length +
    (session.deletedPages || []).length +
    Object.values(session.pageRotations || {}).filter(Boolean).length;
  return annots + pageOps;
}
