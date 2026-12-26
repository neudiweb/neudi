/**
 * Permisos por sección (migración 042).
 *
 * Cada miembro (excepto el OWNER) tiene un jsonb `section_access` con el
 * nivel de acceso por sección: 'full' (entra y edita), 'read' (solo ve) u
 * 'hidden' (no la ve ni entra). Clave ausente = 'full' (default seguro:
 * nadie pierde acceso al migrar).
 *
 * El enum viejo (OWNER/ADMIN/STAFF) sigue siendo el espejo de seguridad:
 * full en ALGUNA sección → ADMIN; todo read/hidden → STAFF.
 */

export type SectionLevel = 'full' | 'read' | 'hidden';

export type SectionAccess = Partial<Record<string, SectionLevel>>;

/** Secciones configurables por miembro (las del menú del dashboard). */
export const MANAGEABLE_SECTIONS = [
  { id: 'agenda', label: 'Agenda' },
  { id: 'services', label: 'Servicios' },
  { id: 'clients', label: 'Clientes' },
  { id: 'hours', label: 'Horarios' },
  { id: 'subscriptions', label: 'Subscripciones' },
  { id: 'economy', label: 'Economía' },
] as const;

export type ManageableSectionId = (typeof MANAGEABLE_SECTIONS)[number]['id'];

/** Equipo: el owner solo puede dar lectura u ocultar. */
export const RESTRICTED_SECTIONS = [
  { id: 'team', label: 'Equipo' },
] as const;

/**
 * Secciones exclusivas del propietario: Configuración edita el negocio
 * (nombre, teléfono, link de reserva) y la RLS solo lo permite al OWNER,
 * así que no tiene sentido elegirlo en Equipo — el no-owner ni la ve.
 */
export const OWNER_ONLY_SECTIONS = new Set(['settings']);

export type RestrictedSectionId = (typeof RESTRICTED_SECTIONS)[number]['id'];

/** Nivel de acceso de una sección; ausente = 'full'. */
export function sectionLevel(access: SectionAccess | null | undefined, section: string): SectionLevel {
  const v = access?.[section];
  return v === 'read' || v === 'hidden' ? v : 'full';
}

/** El propietario ve y edita todo, siempre. */
export function isOwnerRole(role: string | undefined): boolean {
  return role === 'OWNER';
}

/** ¿Puede ver la sección? (menú + guardia de página) */
export function canSeeSection(
  access: SectionAccess | null | undefined,
  role: string | undefined,
  section: string
): boolean {
  if (isOwnerRole(role)) return true;
  if (OWNER_ONLY_SECTIONS.has(section)) return false;
  return sectionLevel(access, section) !== 'hidden';
}

/** ¿Puede editar la sección? (botones de guardar/editar/borrar) */
export function canEditSection(
  access: SectionAccess | null | undefined,
  role: string | undefined,
  section: string
): boolean {
  if (isOwnerRole(role)) return true;
  if (OWNER_ONLY_SECTIONS.has(section)) return false;
  return sectionLevel(access, section) === 'full';
}

/**
 * Rol espejo para la BD: full en ALGUNA configurable → ADMIN;
 * todo read/hidden → STAFF. (El front nunca manda OWNER.)
 */
export function mirrorRole(access: SectionAccess): 'ADMIN' | 'STAFF' {
  const hasFull = MANAGEABLE_SECTIONS.some((s) => sectionLevel(access, s.id) === 'full');
  return hasFull ? 'ADMIN' : 'STAFF';
}

/** Resumen corto de accesos para mostrar en la lista de equipo. */
export function accessSummary(
  access: SectionAccess | null | undefined
): { full: number; read: number; hidden: number } {
  let full = 0;
  let read = 0;
  let hidden = 0;
  for (const s of MANAGEABLE_SECTIONS) {
    const lvl = sectionLevel(access, s.id);
    if (lvl === 'full') full++;
    else if (lvl === 'read') read++;
    else hidden++;
  }
  return { full, read, hidden };
}