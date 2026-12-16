// Local draft cache for ARCH. Drafts survive reloads and save conflicts; each entry records the rev it
// was based on so a stale draft is offered as a copy instead of silently overwriting newer work.
const DB = 'udon-architecture', STORE = 'drafts';
let opening;

function open() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise(resolve => {
    try {
      const request = indexedDB.open(DB,1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return opening;
}

async function run(mode,action) {
  const db = await open();
  if (!db) return undefined;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE,mode), request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

const key = (scope,diagramId) => `${scope}:${diagramId}`;
const range = prefix => IDBKeyRange.bound(prefix,`${prefix}\uffff`);
// Prefixes whose drafts were discarded (e.g. on sign-out); later writes, including the editor's
// beforeunload/destroy saves, are dropped so nothing survives the departure.
const sealed = new Set();
const isSealed = name => [...sealed].some(prefix => name.startsWith(prefix));
export const saveDraft = (scope,doc,baseRev) => run('readwrite',store => {
  const name = key(scope,doc.id);
  return isSealed(name) ? undefined : store.put({doc,baseRev,savedAt:Date.now()},name);
});
export const loadDraft = (scope,diagramId) => run('readonly',store => store.get(key(scope,diagramId)));
export const clearDraft = (scope,diagramId) => run('readwrite',store => store.delete(key(scope,diagramId)));
export async function listDrafts(scope) {
  const prefix = `${scope}:`;
  const entries = await run('readonly',store => store.getAll(range(prefix)));
  return entries ?? [];
}
export async function discardDrafts(prefix) {
  sealed.add(prefix);
  await run('readwrite',store => store.delete(range(prefix)));
}
export const resumeDrafts = prefix => { sealed.delete(prefix); };
