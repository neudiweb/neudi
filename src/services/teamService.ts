import { supabase } from '@/lib/supabase';
import type { SectionAccess } from '@/lib/permissions';
import { mirrorRole } from '@/lib/permissions';

export type BusinessRole = 'OWNER' | 'ADMIN' | 'STAFF';

export interface TeamMember {
  user_id: string;
  full_name: string;
  email: string;
  role: BusinessRole;
  member_title: string | null;
  member_phone: string | null;
  section_access: SectionAccess | null;
  created_at: string;
}

const ROLE_LABELS: Record<BusinessRole, string> = {
  OWNER: 'Propietario',
  ADMIN: 'Administrador',
  STAFF: 'Empleado',
};

export function roleLabel(role: BusinessRole): string {
  return ROLE_LABELS[role] ?? role;
}

/** Mapea los códigos que lanzan las RPCs de la migración 022 a mensajes amigables. */
function mapRpcError(message: string | undefined): string {
  switch (message) {
    case 'NO_ACCOUNT':
      return 'Esa persona no tiene cuenta en Neudi. Pedile que se registre con ese email y volvé a intentar.';
    case 'ALREADY_MEMBER':
      return 'Esa persona ya es miembro del negocio.';
    case 'NOT_OWNER':
      return 'Solo el propietario puede gestionar el equipo.';
    case 'INVALID_EMAIL':
      return 'Ingresá un email válido.';
    case 'INVALID_ROLE':
      return 'Rol no válido.';
    case 'CANNOT_CHANGE_SELF':
      return 'No podés cambiar tu propio rol.';
    case 'CANNOT_REMOVE_SELF':
      return 'No podés eliminarte a vos mismo.';
    case 'LAST_OWNER':
      return 'No se puede quitar el acceso al único propietario.';
    case 'NOT_MEMBER':
      return 'Esa persona ya no es miembro.';
    case 'INVALID_SECTION':
      return 'Hay una sección con un nivel de acceso inválido.';
    case 'CANNOT_MODIFY_OWNER':
      return 'No se puede modificar al propietario.';
    default:
      return 'No se pudo completar la operación. Intentá de nuevo.';
  }
}

/** Lista de equipo enriquecida (título, teléfono y permisos). Solo OWNER. */
export async function getTeamMembersV2(
  businessId: string
): Promise<{ members: TeamMember[]; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_team_members_v2', {
    p_business_id: businessId,
  });
  if (error) return { members: [], error: mapRpcError(error.message) };
  return { members: (data as TeamMember[]) ?? [] };
}

/**
 * Crea o actualiza un miembro (solo OWNER): nombre/título/teléfono/
 * permisos por sección. El rol espejo (ADMIN/STAFF) se calcula de los
 * permisos: full en alguna sección → ADMIN, todo read/hidden → STAFF.
 */
export async function upsertTeamMember(
  businessId: string,
  opts: {
    email?: string;
    userId?: string;
    fullName?: string;
    memberTitle?: string;
    memberPhone?: string;
    sectionAccess: SectionAccess;
  }
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('upsert_team_member', {
    p_business_id: businessId,
    p_email: opts.email?.trim() ?? '',
    p_user_id: opts.userId ?? null,
    p_full_name: opts.fullName?.trim() ?? '',
    p_member_title: opts.memberTitle?.trim() ?? '',
    p_member_phone: opts.memberPhone?.trim() ?? '',
    p_section_access: opts.sectionAccess ?? {},
    p_role: mirrorRole(opts.sectionAccess),
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

export async function getTeamMembers(
  businessId: string
): Promise<{ members: TeamMember[]; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_business_members', {
    p_business_id: businessId,
  });
  if (error) return { members: [], error: mapRpcError(error.message) };
  return { members: (data as TeamMember[]) ?? [] };
}

export async function addTeamMemberByEmail(
  businessId: string,
  email: string,
  role: 'ADMIN' | 'STAFF'
): Promise<{ member?: TeamMember; error?: string }> {
  const { data, error } = await (supabase as any).rpc('add_business_member_by_email', {
    p_business_id: businessId,
    p_email: email.trim(),
    p_role: role,
  });
  if (error) return { error: mapRpcError(error.message) };
  return { member: data as TeamMember };
}

export async function updateTeamMemberRole(
  businessId: string,
  userId: string,
  newRole: 'ADMIN' | 'STAFF'
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('update_business_member_role', {
    p_business_id: businessId,
    p_member_user_id: userId,
    p_new_role: newRole,
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

export async function removeTeamMember(
  businessId: string,
  userId: string
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('remove_business_member', {
    p_business_id: businessId,
    p_member_user_id: userId,
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}