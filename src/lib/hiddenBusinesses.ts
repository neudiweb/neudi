// Cuentas "ocultadas" (borrado blando): el boton "Eliminar cuenta" del
// settings no borra datos — esconde el negocio de la lista. Vuelve solo si
// se crea un negocio del MISMO TIPO con el MISMO NOMBRE (mismo mail = misma
// cuenta). El borrado total y permanente es por contacto (mailto).

export interface BizLike {
  businessId: string;
  name: string;
  productCode?: string;
}

const keyOf = (b: BizLike) => `${(b.productCode ?? '').toLowerCase()}::${b.name.trim().toLowerCase()}`;

const storeKey = (userId: string) => `hiddenBusinesses:${userId}`;

export function hiddenKeys(userId: string): string[] {
  try {
    const raw = window.localStorage.getItem(storeKey(userId));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export function hideBusiness(userId: string, biz: BizLike): void {
  const keys = hiddenKeys(userId);
  const k = keyOf(biz);
  if (!keys.includes(k)) keys.push(k);
  window.localStorage.setItem(storeKey(userId), JSON.stringify(keys));
}

/** ¿La combinacion tipo+nombre esta oculta (borrado blando)? */
export function isComboHidden(userId: string | undefined, name: string, productCode: string): boolean {
  if (!userId) return false;
  return hiddenKeys(userId).includes(`${productCode.toLowerCase()}::${name.trim().toLowerCase()}`);
}

/** Recupera una cuenta oculta: quita la clave. true si estaba oculta. */
export function restoreCombo(userId: string | undefined, name: string, productCode: string): boolean {
  if (!userId) return false;
  const k = `${productCode.toLowerCase()}::${name.trim().toLowerCase()}`;
  const keys = hiddenKeys(userId);
  if (!keys.includes(k)) return false;
  window.localStorage.setItem(storeKey(userId), JSON.stringify(keys.filter((x) => x !== k)));
  return true;
}

/**
 * Lista visible de negocios: esconde los ocultos, PERO si apareció un negocio
 * nuevo con el mismo tipo + nombre (el usuario lo "recree"), la cuenta vuelve:
 * se limpia la clave oculta y se muestran de nuevo.
 */
export function visibleBusinesses<T extends BizLike>(userId: string | undefined, businesses: T[]): T[] {
  if (!userId || businesses.length === 0) return businesses;
  let keys = hiddenKeys(userId);
  if (keys.length === 0) return businesses;
  const counts = new Map<string, number>();
  for (const b of businesses) {
    const k = keyOf(b);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const recreated = keys.filter((k) => (counts.get(k) ?? 0) >= 2);
  if (recreated.length > 0) {
    keys = keys.filter((k) => !recreated.includes(k));
    window.localStorage.setItem(storeKey(userId), JSON.stringify(keys));
  }
  return businesses.filter((b) => !keys.includes(keyOf(b)));
}