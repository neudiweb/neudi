// ============================================================
// Neudi Almacenes — IndexedDB (offline-first)
// Cache del stock del negocio + outbox de ventas pendientes.
// Wrapper de promesas sin dependencias.
// ============================================================

export interface BPCacheRow {
  id: string;
  business_id: string;
  catalog_id: string;
  codigo: string;
  nombre: string;
  marca: string;
  presentacion: string;
  precio: number;
  costo: number;
  stock: number;
  stock_minimo: number;
  activo: boolean;
  codigo_interno: string;
}

export interface OutboxItem {
  product_id: string;
  codigo: string;
  nombre: string;
  cantidad: number;
  precio_unit: number;
}

export interface OutboxRow {
  client_uuid: string;
  business_id: string;
  items: OutboxItem[];
  payment: { method: string; pagado: number; descuento: number };
  total: number;
  subtotal: number;
  customer_name: string;
  notes: string;
  till?: number;
  created_at: string;
  status: 'pending' | 'error';
  error?: string;
}

const DB_NAME = 'neudi-almacenes';
const DB_VERSION = 1;

let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('bp')) d.createObjectStore('bp', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'client_uuid' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => resolve(req && 'result' in req ? (req.result as T) : undefined);
        t.onerror = () => reject(t.error);
      })
  );
}

export const idb = {
  async loadBp(businessId: string): Promise<BPCacheRow[]> {
    const all = await run<BPCacheRow[]>('bp', 'readonly', (s) => s.getAll() as IDBRequest<BPCacheRow[]>);
    return (all ?? []).filter((r) => r.business_id === businessId);
  },

  async saveBp(businessId: string, rows: BPCacheRow[]): Promise<void> {
    // borra solo las filas de ESTE negocio y reescribe (una transaccion).
    // OJO: capturar la request una vez; leer .result dentro de su propio
    // onsuccess con otra llamada synchronous lanza InvalidStateError.
    await run<undefined>('bp', 'readwrite', (s) => {
      const req = s.getAll();
      req.onsuccess = () => {
        for (const r of (req.result ?? []) as BPCacheRow[]) {
          if (r.business_id === businessId) s.delete(r.id);
        }
        for (const r of rows) s.put(r);
      };
    });
  },

  async outboxList(): Promise<OutboxRow[]> {
    const all = await run<OutboxRow[]>('outbox', 'readonly', (s) => s.getAll() as IDBRequest<OutboxRow[]>);
    return all ?? [];
  },

  async outboxAdd(row: OutboxRow): Promise<void> {
    await run<undefined>('outbox', 'readwrite', (s) => { s.put(row); });
  },

  async outboxUpdate(row: OutboxRow): Promise<void> {
    await run<undefined>('outbox', 'readwrite', (s) => { s.put(row); });
  },

  async outboxRemove(clientUuid: string): Promise<void> {
    await run<undefined>('outbox', 'readwrite', (s) => { s.delete(clientUuid); });
  },
};