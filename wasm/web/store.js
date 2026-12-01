// Tiny IndexedDB file store: the user's game data (GLB files) and saved games
// survive reloads without the page ever uploading anything.  Everything stays
// in this browser's storage.

const DB = 'raptor-wasm';
const STORE = 'files';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => { db.close(); resolve(out && 'result' in out ? out.result : undefined); };
    t.onerror = t.onabort = () => { db.close(); reject(t.error); };
  });
}

/** @returns {Promise<Map<string, Uint8Array>>} every stored file */
export async function loadAll() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const files = new Map();
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (c) { files.set(c.key, new Uint8Array(c.value)); c.continue(); }
      else { db.close(); resolve(files); }
    };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

export const put = (name, bytes) => tx('readwrite', (s) => s.put(bytes.slice().buffer, name));
export const remove = (name) => tx('readwrite', (s) => s.delete(name));
export const clear = () => tx('readwrite', (s) => s.clear());
