/**
 * Catálogo de productos Neudi — espejo local de la tabla `products`
 * (supabase/migrations/023). El onboarding lo usa para el selector de
 * tipo de negocio; los productos "próximamente" se ven deshabilitados.
 */
export interface ProductInfo {
  code: string;
  name: string;
  /** Nombre corto para mensajes (ej. "Agenda"). */
  shortName: string;
  description: string;
  priceArs: number;
  /** false = todavía no lanzado (se muestra gris "próximamente"). */
  isAvailable: boolean;
}

export const PRODUCTS: ProductInfo[] = [
  {
    code: 'agenda',
    name: 'Neudi Agenda',
    shortName: 'Agenda',
    description: 'Gestión de turnos y reservas',
    priceArs: 29273,
    isAvailable: true,
  },
  {
    code: 'almacenes',
    name: 'Neudi Almacenes',
    shortName: 'Almacenes',
    description: 'Punto de venta con escáner de código de barras/QR, stock y caja',
    priceArs: 49000,
    isAvailable: true,
  },
  {
    code: 'restaurantes',
    name: 'Neudi Restaurantes',
    shortName: 'Restaurantes',
    description: 'Gestión de mesas y reservas',
    priceArs: 0,
    isAvailable: false,
  },
  {
    code: 'suscripciones',
    name: 'Neudi Suscripciones',
    shortName: 'Suscripciones',
    description: 'Gestión de membresías y planes',
    priceArs: 0,
    isAvailable: false,
  },
];

export function getProduct(code: string): ProductInfo | undefined {
  return PRODUCTS.find((p) => p.code === code);
}