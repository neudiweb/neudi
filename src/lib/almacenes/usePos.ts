// ============================================================
// Neudi Almacenes — hook de la caja (offline-first)
// Cache local (IndexedDB) + outbox de ventas pendientes de sync.
// ============================================================
import * as React from 'react';
import { supabase } from '@/lib/supabase';
import { idb, type BPCacheRow, type OutboxRow } from './db';

export interface CartLine {
  product: BPCacheRow;
  cantidad: number;
}

export interface CheckoutPayment {
  method: string;
  pagado: number;
  descuento: number;
  customer_name?: string;
  notes?: string;
  till?: number;
}

export interface ReceiptInfo {
  saleId: string;
  total: number;
  offline: boolean;
  till?: number;
}

interface LookupResult {
  found: boolean;
  catalog: { id: string; codigo: string; nombre: string; marca: string; presentacion: string } | null;
  business_product: { id: string; precio: number | string; stock: number; stock_minimo: number; activo: boolean; codigo_interno: string } | null;
}

export function usePos(businessId: string | null) {
  const [products, setProducts] = React.useState<BPCacheRow[]>([]);
  const [cart, setCart] = React.useState<CartLine[]>([]);
  const [online, setOnline] = React.useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [pending, setPending] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ kind: 'ok' | 'err' | 'info' | 'warn'; text: string } | null>(null);

  const refreshPending = React.useCallback(async () => {
    try {
      const all = await idb.outboxList();
      setPending(all.filter((r) => r.status === 'pending').length);
    } catch {
      /* IndexedDB no disponible: seguimos en modo online */
    }
  }, []);

  /** Trae stock del negocio (join catálogo) y lo deja en cache. */
  const refresh = React.useCallback(async () => {
    if (!businessId) return;
    try {
      const cached = await idb.loadBp(businessId);
      if (cached.length) setProducts(cached);
    } catch { /* cache vacía */ }
    if (!navigator.onLine) {
      await refreshPending();
      return;
    }
    const { data, error } = await supabase
      .from('business_products')
      .select('id, business_id, catalog_id, precio, costo, stock, stock_minimo, activo, codigo_interno, catalog_global(codigo, nombre, marca, presentacion)')
      .eq('business_id', businessId);
    if (error) {
      setNotice({ kind: 'err', text: 'No se pudo sincronizar el stock: ' + error.message });
      return;
    }
    type Row = {
      id: string; business_id: string; catalog_id: string; precio: number | string; costo: number | string;
      stock: number; stock_minimo: number; activo: boolean; codigo_interno: string;
      catalog_global: { codigo: string; nombre: string; marca: string; presentacion: string } | null;
    };
    const rows: BPCacheRow[] = ((data ?? []) as unknown as Row[]).map((r) => ({
      id: r.id,
      business_id: r.business_id,
      catalog_id: r.catalog_id,
      codigo: r.catalog_global?.codigo ?? '',
      nombre: r.catalog_global?.nombre ?? '',
      marca: r.catalog_global?.marca ?? '',
      presentacion: r.catalog_global?.presentacion ?? '',
      precio: Number(r.precio),
      costo: Number(r.costo),
      stock: r.stock,
      stock_minimo: r.stock_minimo,
      activo: r.activo,
      codigo_interno: r.codigo_interno,
    }));
    try {
      await idb.saveBp(businessId, rows);
    } catch { /* seguimos con estado en memoria */ }
    setProducts(rows);
    await refreshPending();
  }, [businessId, refreshPending]);

  /** Manda el outbox al servidor cuando vuelve la conexión. */
  const syncOutbox = React.useCallback(async () => {
    if (!navigator.onLine) return;
    let all: OutboxRow[] = [];
    try {
      all = (await idb.outboxList()).filter((r) => r.status === 'pending');
    } catch {
      return;
    }
    for (const r of all) {
      const { error } = await supabase.rpc('alm_create_sale', {
        p_business_id: r.business_id,
        p_items: r.items.map((i) => ({ product_id: i.product_id, codigo: i.codigo, cantidad: i.cantidad })),
        p_payment: r.payment,
        p_customer_name: r.customer_name,
        p_notes: r.notes,
        p_till: r.till ?? 1,
      } as any);
      if (error) {
        try {
          await idb.outboxUpdate({ ...r, status: 'error', error: error.message });
        } catch { /* ignore */ }
      } else {
        try {
          await idb.outboxRemove(r.client_uuid);
        } catch { /* ignore */ }
      }
    }
    if (all.length) setNotice({ kind: 'info', text: `Se sincronizaron ${all.length} venta(s) offline.` });
    await refreshPending();
  }, [refreshPending]);

  React.useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void syncOutbox();
      void refresh();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncOutbox, refresh]);

  React.useEffect(() => {
    void refresh();
    void refreshPending();
  }, [refresh, refreshPending]);

  const addToCart = React.useCallback((product: BPCacheRow, cantidad = 1) => {
    setCart((c) => {
      const ex = c.find((l) => l.product.id === product.id);
      if (ex) return c.map((l) => (l.product.id === product.id ? { ...l, cantidad: l.cantidad + cantidad } : l));
      return [...c, { product, cantidad }];
    });
  }, []);

  const setQty = React.useCallback((id: string, cantidad: number) => {
    setCart((c) => c.map((l) => (l.product.id === id ? { ...l, cantidad: Math.max(1, cantidad) } : l)));
  }, []);

  const removeLine = React.useCallback((id: string) => {
    setCart((c) => c.filter((l) => l.product.id !== id));
  }, []);

  const clearCart = React.useCallback(() => setCart([]), []);
  const setCartLines = React.useCallback((lines: CartLine[]) => setCart(lines), []);

  /**
   * Procesa un código escaneado/teclado: cache local → RPC catálogo.
   * onMiss(codigo, catalog?) abre el alta de producto cuando no existe.
   */
  const addByCode = React.useCallback(
    async (raw: string, onMiss?: (codigo: string, catalog?: { nombre?: string; marca?: string }) => void) => {
      const code = raw.trim();
      if (!code || !businessId) return;
      const local = products.find((p) => p.codigo === code || p.codigo_interno === code);
      if (local) {
        addToCart(local);
        return;
      }
      if (!navigator.onLine) {
        setNotice({ kind: 'err', text: 'Sin conexión: ese código no está en la cache local.' });
        return;
      }
      const { data, error } = await supabase.rpc('alm_lookup_codigo', { p_business_id: businessId, p_codigo: code } as any);
      if (error) {
        setNotice({ kind: 'err', text: 'Error al buscar el código: ' + error.message });
        return;
      }
      const d = data as unknown as LookupResult;
      if (!d.found) {
        onMiss?.(code);
        return;
      }
      if (!d.business_product) {
        onMiss?.(code, d.catalog ?? undefined);
        return;
      }
      const row: BPCacheRow = {
        id: d.business_product.id,
        business_id: businessId,
        catalog_id: d.catalog?.id ?? '',
        codigo: d.catalog?.codigo ?? code,
        nombre: d.catalog?.nombre ?? '',
        marca: d.catalog?.marca ?? '',
        presentacion: d.catalog?.presentacion ?? '',
        precio: Number(d.business_product.precio),
        costo: 0,
        stock: d.business_product.stock,
        stock_minimo: d.business_product.stock_minimo,
        activo: d.business_product.activo,
        codigo_interno: d.business_product.codigo_interno,
      };
      addToCart(row);
      void refresh();
    },
    [businessId, products, addToCart, refresh]
  );

  /** Cobra: online RPC; offline encola en outbox. Devuelve info del ticket. */
  const checkout = React.useCallback(
    async (p: CheckoutPayment): Promise<ReceiptInfo | null> => {
      if (!cart.length || !businessId) return null;
      const subtotal = cart.reduce((s, l) => s + l.product.precio * l.cantidad, 0);
      const total = Math.max(0, subtotal - p.descuento);
      if (navigator.onLine) {
        setBusy(true);
        const { data, error } = await supabase.rpc('alm_create_sale', {
          p_business_id: businessId,
          p_items: cart.map((l) => ({ product_id: l.product.id, codigo: l.product.codigo, cantidad: l.cantidad })),
          p_payment: { method: p.method, pagado: p.pagado, descuento: p.descuento },
          p_customer_name: p.customer_name ?? '',
          p_notes: p.notes ?? '',
          p_till: p.till ?? 1,
        } as any);
        setBusy(false);
        if (error) {
          setNotice({ kind: 'err', text: 'No se pudo cobrar: ' + error.message });
          return null;
        }
        const low = ((data as unknown as { low_stock?: string[] }).low_stock ?? []) as string[];
        if (low.length) {
          setNotice({ kind: 'warn', text: `Stock insuficiente (${low.join(', ')}): la venta se registró igual y el stock quedó en negativo.` });
        }
        setCart([]);
        void refresh();
        return { saleId: (data as unknown as { sale_id: string }).sale_id, total, offline: false, till: p.till };
      }
      const row: OutboxRow = {
        client_uuid: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        business_id: businessId,
        items: cart.map((l) => ({ product_id: l.product.id, codigo: l.product.codigo, nombre: l.product.nombre, cantidad: l.cantidad, precio_unit: l.product.precio })),
        payment: { method: p.method, pagado: p.pagado, descuento: p.descuento },
        total,
        subtotal,
        customer_name: p.customer_name ?? '',
        notes: p.notes ?? '',
        till: p.till ?? 1,
        created_at: new Date().toISOString(),
        status: 'pending',
      };
      try {
        await idb.outboxAdd(row);
      } catch {
        setNotice({ kind: 'err', text: 'No se pudo guardar la venta offline.' });
        return null;
      }
      setCart([]);
      void refreshPending();
      return { saleId: row.client_uuid, total, offline: true };
    },
    [cart, businessId, refresh, refreshPending]
  );

  return {
    products,
    cart,
    online,
    pending,
    busy,
    notice,
    setNotice,
    refresh,
    syncOutbox,
    addToCart,
    setQty,
    removeLine,
    clearCart,
    setCartLines,
    addByCode,
    checkout,
  };
}