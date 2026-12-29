// SPDX-License-Identifier: MPL-2.0
import type { CachedRepository, SourceBundle } from "../shared/protocol";

type Entry = CachedRepository & { value: { bundle: SourceBundle } };
const stores = ["entries", "bodies"];
const maxBytes = 64 * 1024 * 1024;
const maxEntries = 128;

// Oldest writes leave first. Reads never rewrite metadata or copy unrelated bodies.
export function victims(rows: CachedRepository[], reserve = 0): string[] {
  let remaining = maxBytes - reserve;
  let slots = maxEntries - Number(reserve > 0);
  const evicted: string[] = [];
  for (const row of [...rows].sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key))) {
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || row.bytes > remaining || slots === 0) {
      evicted.push(row.key);
    } else {
      remaining -= row.bytes;
      slots--;
    }
  }
  return evicted;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("glyphibe", 3);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      const tx = request.transaction!;
      const bodies = db.createObjectStore("bodies", { keyPath: "key" });
      if (oldVersion < 2) {
        // v1 had no file/account binding. Preserve the existing v2 invalidation rule.
        if (db.objectStoreNames.contains("entries")) db.deleteObjectStore("entries");
        db.createObjectStore("entries", { keyPath: "key" });
        return;
      }
      // Split v2 one row at a time in the upgrade transaction. Failure rolls back
      // both stores. Never collect source text from the entire database at once.
      const entries = tx.objectStore("entries");
      const cursor = entries.openCursor();
      const rows: CachedRepository[] = [];
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) {
          for (const key of victims(rows)) { entries.delete(key); bodies.delete(key); }
          return;
        }
        const { value, ...meta } = item.value as Entry;
        if (meta.format !== 2 || !value?.bundle || (meta.visibility !== "private" && meta.visibility !== "public")) {
          item.delete();
        } else {
          meta.bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
          rows.push(meta);
          bodies.put({ key: meta.key, value });
          item.update(meta);
        }
        item.continue();
      };
    };
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Close older Glyphibe panels and retry the cache upgrade"));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(names: string[], mode: IDBTransactionMode, start: (tx: IDBTransaction, result: (value: T) => void) => void): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error ?? new Error("Cache operation aborted"));
      try { start(tx, (result) => { value = result; }); }
      catch (error) { tx.abort(); reject(error); }
    });
  } finally { db.close(); }
}

export function allEntries(): Promise<CachedRepository[]> {
  return transaction(["entries"], "readonly", (tx, done) => {
    const request = tx.objectStore("entries").getAll();
    request.onsuccess = () => done(request.result);
  });
}

// One commit covers both halves, including orphan bodies from damaged profiles.
// Only keys and metadata are read, never the complete source store.
export function purgePrivateCache(): Promise<void> {
  return transaction(stores, "readwrite", (tx) => {
    const entries = tx.objectStore("entries");
    const bodies = tx.objectStore("bodies");
    const metadata = entries.getAll();
    const keys = bodies.getAllKeys();
    keys.onsuccess = () => {
      try {
        const keep = new Set<IDBValidKey>();
        for (const row of metadata.result as CachedRepository[]) {
          if (row.visibility === "public" && !row.account) keep.add(row.key);
          else entries.delete(row.key);
        }
        for (const key of keys.result) if (!keep.has(key)) bodies.delete(key);
      } catch { tx.abort(); }
    };
  });
}

export function purgeCache(): Promise<void> {
  return transaction(stores, "readwrite", (tx) => {
    for (const name of stores) tx.objectStore(name).clear();
  });
}

export function cacheDelete(key: string): Promise<void> {
  return transaction(stores, "readwrite", (tx) => {
    for (const name of stores) tx.objectStore(name).delete(key);
  });
}

export function readEntry(key: string): Promise<Entry | null> {
  return transaction(stores, "readonly", (tx, done) => {
    const meta = tx.objectStore("entries").get(key);
    const body = tx.objectStore("bodies").get(key);
    body.onsuccess = () => done(meta.result && body.result ? { ...meta.result, value: body.result.value } : null);
  });
}

export async function writeEntry(entry: Entry, signal: AbortSignal): Promise<boolean> {
  const { value, ...meta } = entry;
  if (meta.bytes > maxBytes) return false;
  let pending: IDBTransaction | undefined;
  const abort = () => {
    try { pending?.abort(); } catch { /* A completed transaction precedes the queued purge. */ }
  };
  signal.addEventListener("abort", abort, { once: true });
  return transaction<boolean>(stores, "readwrite", (tx, done) => {
    pending = tx;
    const entries = tx.objectStore("entries");
    const bodies = tx.objectStore("bodies");
    const scan = entries.getAll();
    scan.onsuccess = () => {
      try {
        if (signal.aborted) return done(false);
        for (const key of victims(scan.result.filter(row => row.key !== meta.key), meta.bytes)) {
          entries.delete(key);
          bodies.delete(key);
        }
        entries.put(meta);
        bodies.put({ key: meta.key, value });
        done(true);
      } catch { tx.abort(); }
    };
  }).finally(() => signal.removeEventListener("abort", abort));
}
