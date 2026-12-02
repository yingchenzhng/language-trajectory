// Persistence. Conversations and their audio live in this browser (IndexedDB); nothing is uploaded.
// If IndexedDB is unavailable (private window, sandboxed page) it falls back to memory for this visit.

const mem = { conv: new Map(), audio: new Map() };
let db = null;

export async function initStore() {
  try {
    db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('language-trajectory', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('conv', { keyPath: 'id' });
        r.result.createObjectStore('audio');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('blocked'));
    });
  } catch (e) {
    db = null;
  }
}
export const storageMode = () => (db ? 'browser' : 'memory');

function run(store, mode, fn) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
    } catch (e) { reject(e); }
  });
}

export async function listConversations() {
  const rows = db ? (await run('conv', 'readonly', (s) => s.getAll())) || [] : [...mem.conv.values()];
  return rows.sort((a, b) => (b.updated || 0) - (a.updated || 0));
}
export async function getConversation(id) {
  return db ? (await run('conv', 'readonly', (s) => s.get(id))) || null : mem.conv.get(id) || null;
}
export async function saveConversation(c) {
  if (!db) { mem.conv.set(c.id, c); return; }
  await run('conv', 'readwrite', (s) => s.put(c));
}
export async function deleteConversation(id) {
  if (!db) { mem.conv.delete(id); mem.audio.delete(id); return; }
  await run('conv', 'readwrite', (s) => s.delete(id));
  await run('audio', 'readwrite', (s) => s.delete(id));
}
export async function saveAudio(id, blob) {
  if (!db) { mem.audio.set(id, blob); return; }
  await run('audio', 'readwrite', (s) => s.put(blob, id));
}
export async function getAudio(id) {
  return db ? (await run('audio', 'readonly', (s) => s.get(id))) || null : mem.audio.get(id) || null;
}

// small per-viewer settings (current conversation, mapping controls, panel state)
export const settings = {
  get(k, d) { try { const v = localStorage.getItem('lt-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('lt-' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};
