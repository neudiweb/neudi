/**
 * Validación y generación de slugs — fuente única de verdad.
 * (Antes duplicadas en AuthContext.tsx y RegisterPage.tsx)
 */

/** Valida un correo electrónico con una regex simple. */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Genera un slug URL-safe a partir del nombre de un negocio. */
export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/**
 * Slugs reservados: rutas top-level de la app (secciones del panel y
 * páginas públicas). Como viven en el mismo nivel que `/:slug`
 * (páginas de reserva), un negocio con un slug reservado quedaría
 * invisible en su propia URL. Se validan al crear el negocio.
 */
export const RESERVED_SLUGS = new Set([
  // Secciones del panel (antes /dashboard/*)
  'agenda', 'services', 'clients', 'hours', 'team', 'economy', 'settings',
  'dashboard', // legacy: sigue redirigiendo
  // Páginas públicas
  'login', 'register', 'onboarding', 'reset-password', 'privacidad',
  'not-found',
]);

/** True si el slug pisa una ruta de la app. */
export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}
