import { useAuth } from '@/contexts/AuthContext';
import {
  canSeeSection,
  canEditSection,
  sectionLevel,
  type SectionLevel,
} from '@/lib/permissions';

/**
 * Acceso del usuario al negocio activo, sección por sección (042).
 * OWNER siempre tiene todo en 'full'.
 */
export function useAccess() {
  const { role, sectionAccess } = useAuth();

  return {
    role,
    sectionAccess,
    isOwner: role === 'OWNER',
    /** ¿Puede ver la sección? (menú y guardia de página). */
    canSee: (section: string) => canSeeSection(sectionAccess, role, section),
    /** ¿Puede editar? (botones de guardar/editar/borrar). */
    canEdit: (section: string) => canEditSection(sectionAccess, role, section),
    /** Nivel crudo de una sección ('full' | 'read' | 'hidden'). */
    level: (section: string): SectionLevel => sectionLevel(sectionAccess, section),
  };
}