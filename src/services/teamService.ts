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
    case 'CANNOT_INVITE_SELF':
      return 'No podés invitarte a vos mismo.';
    case 'NOT_INVITED':
      return 'Esa invitación no existe o no es tuya.';
    case 'INVITE_NOT_PENDING':
      return 'Esa invitación ya fue respondida o cancelada.';
    case 'NOT_AUTHENTICATED':
      return 'Tenés que iniciar sesión.';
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

// ---- Invitaciones (065): agregar = invitar, el invitado acepta/rechaza ----

export interface TeamInvitation {
  id: string;
  email: string;
  full_name: string;
  member_title: string;
  role: BusinessRole;
  created_at: string;
}

export interface MyTeamInvitation {
  id: string;
  business_id: string;
  business_name: string;
  product_code: string;
  inviter_name: string;
  member_title: string | null;
  role: BusinessRole;
  created_at: string;
}

/** Invita por email: crea invitación pendiente (NO da acceso al toque). */
export async function inviteTeamMember(
  businessId: string,
  opts: {
    email: string;
    fullName?: string;
    memberTitle?: string;
    memberPhone?: string;
    sectionAccess: SectionAccess;
  }
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('invite_team_member', {
    p_business_id: businessId,
    p_email: opts.email.trim(),
    p_full_name: opts.fullName?.trim() ?? '',
    p_member_title: opts.memberTitle?.trim() ?? '',
    p_member_phone: opts.memberPhone?.trim() ?? '',
    p_role: mirrorRole(opts.sectionAccess),
    p_section_access: opts.sectionAccess ?? {},
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

/** Pendientes del negocio (OWNER/ADMIN). */
export async function getTeamInvitations(
  businessId: string
): Promise<{ invitations: TeamInvitation[]; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_team_invitations', {
    p_business_id: businessId,
  });
  if (error) return { invitations: [], error: mapRpcError(error.message) };
  return { invitations: (data as TeamInvitation[]) ?? [] };
}

/** El dueño/admin cancela una invitación pendiente. */
export async function cancelTeamInvitation(
  invitationId: string
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('cancel_team_invitation', {
    p_invitation_id: invitationId,
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

/** Pendientes dirigidas al usuario logueado (banner). */
export async function getMyTeamInvitations(): Promise<{ invitations: MyTeamInvitation[]; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_my_team_invitations');
  if (error) return { invitations: [], error: mapRpcError(error.message) };
  return { invitations: (data as MyTeamInvitation[]) ?? [] };
}

/** Aceptar/rechazar una invitación propia. */
export async function respondTeamInvitation(
  invitationId: string,
  accept: boolean
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('respond_team_invitation', {
    p_invitation_id: invitationId,
    p_accept: accept,
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

/** Baja voluntaria: el miembro (no OWNER) se saca del negocio. */
export async function leaveBusiness(
  businessId: string
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('leave_business', {
    p_business_id: businessId,
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}