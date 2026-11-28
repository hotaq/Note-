// Storage: IndexedDB (built into WKWebView, far larger than localStorage's ~5 MB, no plugin or Rust code).
// One key-value store: "subjects" → Subject[], "nb:<id>" → Notebook.
import { checkNotebook, checkSubjects, parseNotebook, type Notebook, type Subject } from "./ink";

const LEGACY = "cedt-notes:v1:sample"; // PR #1 saved one notebook here
const PENDING = "cedt-notes:pending"; // sync copy written when the page hides/unloads (IndexedDB writes are async)
export const nbKey = (id: string) => `nb:${id}`;

let dbp: Promise<IDBDatabase> | undefined;
const db = () =>
  (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("cedt-notes", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

// One transaction; resolves only once the data is committed
export async function write(puts: [string, unknown][], dels: string[] = []) {
  const tx = (await db()).transaction("kv", "readwrite"), store = tx.objectStore("kv");
  for (const [k, v] of puts) store.put(v, k);
  for (const k of dels) store.delete(k);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = tx.onabort = () => rej(tx.error ?? new Error("IndexedDB write aborted"));
  });
}

export async function saveNotebook(nb: Notebook) {
  // Drop the unload stash only if it is exactly what this save commits (a newer stash must survive)
  const snapshot = localStorage.getItem(PENDING) !== null ? JSON.stringify(nb) : null;
  await write([[nbKey(nb.id), nb]]);
  if (snapshot && localStorage.getItem(PENDING) === snapshot) localStorage.removeItem(PENDING);
}

export function stashPending(nb: Notebook) {
  try { localStorage.setItem(PENDING, JSON.stringify(nb)); } catch { /* full: the async save is still running */ }
}

let loading: Promise<{ subjects: Subject[]; notebooks: Notebook[] }> | undefined;
export const load = () => (loading ??= doLoad()); // once, even under StrictMode's double effects

async function doLoad() {
  try { navigator.storage?.persist?.().catch(() => {}); } catch { /* optional: ask the OS not to evict our data */ }
  const store = (await db()).transaction("kv").objectStore("kv");
  const [rawSubjects, rawNotebooks] = await Promise.all([
    req(store.get("subjects")),
    req(store.getAll(IDBKeyRange.bound("nb:", "nb:￿"))),
  ]);
  const subjects = checkSubjects(rawSubjects);
  const notebooks = rawNotebooks.map(checkNotebook).filter((n): n is Notebook => !!n);
  const puts: [string, unknown][] = [];

  // Migrate the PR #1 localStorage notebook (and its subject name); the old key is removed only after the write commits
  const legacyRaw = localStorage.getItem(LEGACY), legacy = parseNotebook(legacyRaw);
  const already = legacy && notebooks.find((n) => n.id === legacy.id);
  if (legacy && already && JSON.stringify(already.pages) !== JSON.stringify(legacy.pages)) {
    // The old key was written again (e.g. an older build) after migrating: import it as a separate notebook
    legacy.id = crypto.randomUUID();
    legacy.title = `${legacy.title} (นำเข้าอีกครั้ง)`.slice(0, 60);
  }
  if (legacy && !notebooks.some((n) => n.id === legacy.id)) {
    const name = String(JSON.parse(legacyRaw!).subject ?? "").trim();
    let subject = subjects.find((s) => s.name === name);
    if (name && !subject) subjects.push((subject = { id: crypto.randomUUID(), name: name.slice(0, 40), color: "blue" }));
    legacy.subjectId = subject?.id ?? null;
    legacy.updatedAt ||= Date.now();
    notebooks.push(legacy);
    puts.push([nbKey(legacy.id), legacy], ["subjects", subjects]);
  }

  // Recover edits that were stashed on unload but may not have reached IndexedDB
  const pendingRaw = localStorage.getItem(PENDING), pending = parseNotebook(pendingRaw);
  if (pending) {
    const i = notebooks.findIndex((n) => n.id === pending.id);
    if (i < 0 || pending.updatedAt >= notebooks[i].updatedAt) {
      if (i < 0) notebooks.push(pending);
      else notebooks[i] = pending;
      puts.push([nbKey(pending.id), pending]);
    }
  }

  if (puts.length) await write(puts);
  if (legacy) localStorage.removeItem(LEGACY); // unreadable legacy data is left untouched
  if (pending) localStorage.removeItem(PENDING);
  return { subjects, notebooks };
}
