import { Lamp, LightingPlan, Workshop } from '../types';

const DB_NAME = 'plant-factory-lighting';
const DB_VER = 1;
const STORES = ['workshops', 'lamps', 'plans'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export async function dbPut<T extends { id: string }>(store: StoreName, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value));
}
export async function dbGet<T>(store: StoreName, id: string): Promise<T | undefined> {
  return tx(store, 'readonly', (s) => s.get(id) as IDBRequest<T>);
}
export async function dbGetAll<T>(store: StoreName): Promise<T[]> {
  return tx(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}
export async function dbDelete(store: StoreName, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
}

export const Store = {
  listWorkshops: () => dbGetAll<Workshop>('workshops'),
  listLamps: () => dbGetAll<Lamp>('lamps'),
  listPlans: () => dbGetAll<LightingPlan>('plans'),
  putWorkshop: (w: Workshop) => dbPut('workshops', w),
  putLamp: (l: Lamp) => dbPut('lamps', l),
  putPlan: (p: LightingPlan) => dbPut('plans', p),
  deleteWorkshop: (id: string) => dbDelete('workshops', id),
  deleteLamp: (id: string) => dbDelete('lamps', id),
  deletePlan: (id: string) => dbDelete('plans', id)
};

export function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
