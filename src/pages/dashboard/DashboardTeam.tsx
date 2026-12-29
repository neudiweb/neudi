import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { HelpButton, HelpModal, HelpItem } from '@/components/common/HelpHint';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { useAccess } from '@/hooks/useAccess';
import { NoAccess } from '@/components/common/NoAccess';
import {
  MANAGEABLE_SECTIONS,
  RESTRICTED_SECTIONS,
  accessSummary,
  type SectionAccess,
  type SectionLevel,
} from '@/lib/permissions';
import {
  type TeamMember,
  type TeamInvitation,
  roleLabel,
  getTeamMembers,
  getTeamMembersV2,
  upsertTeamMember,
  removeTeamMember,
  inviteTeamMember,
  getTeamInvitations,
  cancelTeamInvitation,
  leaveBusiness,
} from '@/services/teamService';

const avatarGradients = [
  'from-zinc-500 to-zinc-600',
  'from-blue-500 to-cyan-500',
  'from-accent-500 to-accent-600',
  'from-orange-500 to-amber-500',
  'from-pink-500 to-rose-500',
  'from-indigo-500 to-blue-500',
];

function getAvatarGradient(name: string): string {
  const idx = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) % avatarGradients.length;
  return avatarGradients[idx];
}

/** Default sensato: agenda completa, secciones principales en lectura,
 *  Economía oculta. Equipo en lectura (nunca total). Configuración es
 *  solo del owner (no se elige acá). */
function defaultAccess(): SectionAccess {
  return {
    agenda: 'full',
    services: 'read',
    clients: 'read',
    hours: 'read',
    economy: 'hidden',
    team: 'read',
  };
}

const LEVEL_DOT: Record<SectionLevel, string> = {
  full: '#16a34a',
  read: '#d97706',
  hidden: 'var(--ed-muted)',
};

/** Pills segmentadas por nivel — más legible y táctil que un <select>. */
const LEVEL_PILL: Record<SectionLevel, { label: string; activeBg: string; activeInk: string }> = {
  full: { label: 'Total', activeBg: 'rgba(22,163,74,0.14)', activeInk: '#15803D' },
  read: { label: 'Lectura', activeBg: 'rgba(217,119,6,0.16)', activeInk: '#B45309' },
  hidden: { label: 'Oculto', activeBg: 'rgba(113,113,122,0.18)', activeInk: 'var(--ed-ink-soft)' },
};

function LevelPicker({
  value,
  onChange,
  allowFull,
  ariaLabel,
}: {
  value: SectionLevel;
  onChange: (v: SectionLevel) => void;
  allowFull: boolean;
  ariaLabel: string;
}) {
  const levels: SectionLevel[] = allowFull ? ['full', 'read', 'hidden'] : ['read', 'hidden'];
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex items-center gap-0.5 rounded-full p-1 shrink-0"
      style={{ background: 'var(--ed-surface-hover)', border: '1px solid var(--ed-hairline)' }}
    >
      {levels.map((lv) => {
        const active = value === lv;
        const conf = LEVEL_PILL[lv];
        return (
          <button
            key={lv}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(lv)}
            className="px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all active:scale-[0.95]"
            style={
              active
                ? { background: conf.activeBg, color: conf.activeInk, border: 'none' }
                : { background: 'transparent', color: 'var(--ed-muted)', border: 'none', cursor: 'pointer' }
            }
          >
            {conf.label}
          </button>
        );
      })}
    </div>
  );
}

function AccessSummaryChips({ access }: { access: SectionAccess | null }) {
  const s = accessSummary(access);
  return (
    <span className="inline-flex items-center gap-2 text-[11px] font-medium">
      <span style={{ color: '#16a34a' }}>{s.full} total</span>
      <span style={{ color: 'var(--ed-hairline)' }}>·</span>
      <span style={{ color: '#d97706' }}>{s.read} lectura</span>
      <span style={{ color: 'var(--ed-hairline)' }}>·</span>
      <span style={{ color: 'var(--ed-muted)' }}>{s.hidden} oculto</span>
    </span>
  );
}

/**
 * Formulario de alta/edición de miembro: email, nombre y teléfono
 * opcionales, título de rol libre (con sugerencias de los ya cargados)
 * y la tabla de secciones con el nivel de acceso por fila.
 */
function MemberForm({
  member,
  existingTitles,
  onSubmit,
  onCancel,
  submitting,
  error,
}: {
  member: TeamMember | null;
  existingTitles: string[];
  onSubmit: (data: {
    email: string;
    fullName: string;
    memberTitle: string;
    memberPhone: string;
    sectionAccess: SectionAccess;
  }) => void;
  onCancel: () => void;
  submitting: boolean;
  error: string;
}) {
  const isEdit = member !== null;
  const [email, setEmail] = React.useState(member?.email ?? '');
  const [fullName, setFullName] = React.useState(member?.full_name ?? '');
  const [memberTitle, setMemberTitle] = React.useState(member?.member_title ?? '');
  const [memberPhone, setMemberPhone] = React.useState(member?.member_phone ?? '');
  const [levels, setLevels] = React.useState<SectionAccess>(() => {
    if (member?.section_access && Object.keys(member.section_access).length > 0) {
      return { ...defaultAccess(), ...member.section_access };
    }
    return defaultAccess();
  });

  useModalBackGesture(true, onCancel);

  const setLevel = (section: string, v: SectionLevel) =>
    setLevels((prev) => ({ ...prev, [section]: v }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          email: email.trim(),
          fullName: fullName.trim(),
          memberTitle: memberTitle.trim(),
          memberPhone: memberPhone.trim(),
          sectionAccess: levels,
        });
      }}
      className="space-y-4"
    >
      {!isEdit && (
        <Input
          id="memberEmail"
          type="email"
          label="Email de la persona"
          placeholder="persona@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Input
          id="memberFullName"
          type="text"
          label="Nombre y apellido (opcional)"
          placeholder="Ej: Jorge Eneuendorf"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
        <Input
          id="memberPhone"
          type="tel"
          label="Teléfono (opcional)"
          placeholder="Ej: 11 2345 6789"
          value={memberPhone}
          onChange={(e) => setMemberPhone(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor="memberTitle" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--ed-ink)' }}>
          Nombre del rol <span className="font-normal" style={{ color: 'var(--ed-muted)' }}>(opcional)</span>
        </label>
        <input
          id="memberTitle"
          type="text"
          list="existing-roles"
          value={memberTitle}
          onChange={(e) => setMemberTitle(e.target.value)}
          placeholder="Ej: Recepción, Manicurista…"
          className="w-full rounded-lg px-3 py-2.5 text-sm"
          style={{
            background: 'var(--ed-surface)',
            border: '1px solid var(--ed-hairline)',
            color: 'var(--ed-ink)',
          }}
        />
        <datalist id="existing-roles">
          {existingTitles.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <p className="text-[11px] mt-1" style={{ color: 'var(--ed-muted)' }}>
          Es solo un título para reconocer a la persona. Elegí uno ya cargado o escribi uno nuevo.
        </p>
      </div>

      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2 mb-2">
          <p className="text-sm font-medium" style={{ color: 'var(--ed-ink)' }}>Acceso por sección</p>
          <AccessSummaryChips access={levels} />
        </div>
        <div
          className="rounded-2xl border overflow-hidden"
          style={{ borderColor: 'var(--ed-hairline)' }}
        >
          {MANAGEABLE_SECTIONS.map((section, idx) => {
            const level = levels[section.id] ?? 'full';
            return (
              <div
                key={section.id}
                className="px-3.5 py-3"
                style={{
                  borderTop: idx === 0 ? 'none' : '1px solid var(--ed-hairline)',
                  background: 'var(--ed-surface)',
                }}
              >
                {/* flex-wrap: en pantallas angostas el picker baja bajo el nombre
                    en vez de provocar scroll horizontal. */}
                <div className="flex items-center justify-between gap-x-3 gap-y-2 flex-wrap">
                  <span className="flex items-center gap-2 text-sm font-medium min-w-0" style={{ color: 'var(--ed-ink)' }}>
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: LEVEL_DOT[level] }} />
                    {section.label}
                  </span>
                  <LevelPicker
                    value={level}
                    onChange={(v) => setLevel(section.id, v)}
                    allowFull
                    ariaLabel={`Acceso a ${section.label}`}
                  />
                </div>
              </div>
            );
          })}
          {RESTRICTED_SECTIONS.map((section) => {
            const level = levels[section.id] ?? 'read';
            return (
              <div
                key={section.id}
                className="px-3.5 py-3"
                style={{ borderTop: '1px solid var(--ed-hairline)', background: 'var(--ed-surface-hover)' }}
              >
                <div className="flex items-center justify-between gap-x-3 gap-y-2 flex-wrap">
                  <span className="flex items-center gap-2 text-sm font-medium min-w-0" style={{ color: 'var(--ed-ink)' }}>
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: LEVEL_DOT[level] }} />
                    {section.label}
                    <span className="text-[10px] font-normal" style={{ color: 'var(--ed-muted)' }}>solo el propietario la modifica</span>
                  </span>
                  <LevelPicker
                    value={level}
                    onChange={(v) => setLevel(section.id, v)}
                    allowFull={false}
                    ariaLabel={`Acceso a ${section.label}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] mt-1.5 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
          <span style={{ color: '#15803D', fontWeight: 600 }}>Total</span>: entra y edita ·{' '}
          <span style={{ color: '#B45309', fontWeight: 600 }}>Lectura</span>: solo ve ·{' '}
          <span style={{ color: 'var(--ed-ink-soft)', fontWeight: 600 }}>Oculto</span>: no la ve.
        </p>
      </div>

      {error && (
        <p className="text-sm" style={{ color: 'var(--color-danger-600, #BE123C)' }}>{error}</p>
      )}

      <div className="flex gap-3 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-semibold transition-colors active:scale-[0.97]"
          style={{
            color: 'var(--ed-ink-soft)',
            background: 'var(--ed-surface-hover)',
            border: '2px solid var(--ed-hairline)',
          }}
        >
          Cancelar
        </button>
        <Button type="submit" disabled={submitting} className="flex-1">
          {submitting ? <LoadingSpinner size="sm" /> : isEdit ? 'Guardar cambios' : 'Enviar invitación'}
        </Button>
      </div>
    </form>
  );
}

export function DashboardTeam() {
  const { user, businessId, role, switchBusiness } = useAuth();
  const navigate = useNavigate();
  const access = useAccess();
  const isOwner = role === 'OWNER';

  const [members, setMembers] = React.useState<TeamMember[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const [formOpen, setFormOpen] = React.useState(false);
  const [editingMember, setEditingMember] = React.useState<TeamMember | null>(null);
  const [formSubmitting, setFormSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState('');

  const [memberToRemove, setMemberToRemove] = React.useState<TeamMember | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);

  // Invitaciones pendientes (OWNER) y baja voluntaria (no OWNER).
  const [invitations, setInvitations] = React.useState<TeamInvitation[]>([]);
  const [cancelingId, setCancelingId] = React.useState<string | null>(null);
  const [leaveOpen, setLeaveOpen] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);

  const fetchMembers = React.useCallback(async () => {
    if (!businessId) return;
    setLoading(true);
    // La lista enriquecida (título/teléfono/permisos) es solo del OWNER.
    const { members: list, error } = isOwner
      ? await getTeamMembersV2(businessId)
      : await getTeamMembers(businessId);
    setMembers(list);
    setLoadError(error ?? null);
    setLoading(false);
    if (isOwner) {
      const { invitations: inv } = await getTeamInvitations(businessId);
      setInvitations(inv);
    }
  }, [businessId, isOwner]);

  React.useEffect(() => {
    void fetchMembers();
  }, [fetchMembers]);

  // Se refresca cuando el invitado responde desde el banner.
  React.useEffect(() => {
    if (!isOwner || !businessId) return;
    const onChanged = () => {
      void getTeamInvitations(businessId).then(({ invitations: inv }) => setInvitations(inv));
    };
    window.addEventListener('neudi:invitations-changed', onChanged);
    return () => window.removeEventListener('neudi:invitations-changed', onChanged);
  }, [isOwner, businessId]);

  useModalBackGesture(formOpen, () => setFormOpen(false));

  const openAdd = () => {
    setEditingMember(null);
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = (member: TeamMember) => {
    setEditingMember(member);
    setFormError('');
    setFormOpen(true);
  };

  const handleSubmit = async (data: {
    email: string;
    fullName: string;
    memberTitle: string;
    memberPhone: string;
    sectionAccess: SectionAccess;
  }) => {
    if (!businessId) return;
    if (!editingMember && !data.email) {
      setFormError('Ingresá el email de la persona.');
      return;
    }
    setFormSubmitting(true);
    setFormError('');
    // Alta nueva = INVITACIÓN pendiente (el otro acepta/rechaza);
    // la edición de miembros existentes sigue con upsert (acceso inmediato).
    const { error } = editingMember
      ? await upsertTeamMember(businessId, {
          userId: editingMember.user_id,
          fullName: data.fullName,
          memberTitle: data.memberTitle,
          memberPhone: data.memberPhone,
          sectionAccess: data.sectionAccess,
        })
      : await inviteTeamMember(businessId, {
          email: data.email,
          fullName: data.fullName,
          memberTitle: data.memberTitle,
          memberPhone: data.memberPhone,
          sectionAccess: data.sectionAccess,
        });
    setFormSubmitting(false);
    if (error) {
      setFormError(error);
      return;
    }
    setFormOpen(false);
    setEditingMember(null);
    void fetchMembers();
  };

  const handleRemoveMember = async () => {
    if (!businessId || !memberToRemove) return;
    setRemoving(true);
    const { error } = await removeTeamMember(businessId, memberToRemove.user_id);
    setRemoving(false);
    if (error) {
      setActionError(error);
      setMemberToRemove(null);
      return;
    }
    setMemberToRemove(null);
    void fetchMembers();
  };

  const handleCancelInvitation = async (inv: TeamInvitation) => {
    setCancelingId(inv.id);
    const { error } = await cancelTeamInvitation(inv.id);
    setCancelingId(null);
    if (error) {
      setActionError(error);
      return;
    }
    setInvitations((prev) => prev.filter((x) => x.id !== inv.id));
    // El banner (si está montado) se entera para refrescarse.
    window.dispatchEvent(new Event('neudi:invitations-changed'));
  };

  // Baja voluntaria: el miembro (no OWNER) se saca del negocio y entra
  // a otro si existe; si no, a crear negocio (/onboarding).
  const handleLeaveTeam = async () => {
    if (!businessId) return;
    setLeaving(true);
    const { error } = await leaveBusiness(businessId);
    setLeaving(false);
    if (error) {
      setActionError(error);
      return;
    }
    const others = (user?.businesses ?? []).filter((b) => b.businessId !== businessId);
    if (others.length > 0) {
      await switchBusiness(others[0].businessId);
    } else {
      navigate('/onboarding');
    }
  };

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' });

  const existingTitles = React.useMemo(
    () => Array.from(new Set(members.map((m) => m.member_title).filter((t): t is string => !!t))),
    [members]
  );

  if (!access.canSee('team')) {
    return <NoAccess sectionLabel="de Equipo" currentTab="team" />;
  }

  return (
    <DashboardLayout currentTab="team">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold" style={{ color: 'var(--ed-ink)' }}>Equipo</h1>
              <HelpButton label="Permisos del equipo" onClick={() => setHelpOpen(true)} />
            </div>
            <p className="text-sm mt-1" style={{ color: 'var(--ed-muted)' }}>
              Personas que forman parte de tu negocio.
            </p>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={openAdd}
              className="flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-semibold text-white transition-all active:scale-[0.97] shrink-0"
              style={{ background: 'var(--color-accent-fill)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Agregar miembro
            </button>
          )}
        </div>

        {actionError && (
          <div className="flex items-center gap-2 text-sm rounded-2xl px-4 py-3 mb-4 border" style={{ background: 'rgba(244,63,94,0.08)', borderColor: 'rgba(244,63,94,0.25)', color: 'var(--color-danger-600, #BE123C)' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 8v4" strokeLinecap="round" />
              <path d="M12 16h.01" strokeLinecap="round" />
            </svg>
            {actionError}
          </div>
        )}

        {/* Invitaciones pendientes (solo OWNER) */}
        {isOwner && invitations.length > 0 && (
          <div className="rounded-3xl border overflow-hidden mb-4" style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}>
            <div className="px-4 sm:px-5 py-3" style={{ borderBottom: '1px solid var(--ed-hairline)' }}>
              <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                Invitaciones pendientes
              </p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                Esperan que la persona entre a Neudi y las acepte. Sin aceptar, no tiene acceso.
              </p>
            </div>
            {invitations.map((inv, idx) => (
              <div
                key={inv.id}
                className="px-4 sm:px-5 py-3 flex items-center gap-3"
                style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--ed-hairline)' }}
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate" style={{ color: 'var(--ed-ink)' }}>
                    {inv.full_name || inv.email}
                  </p>
                  <p className="text-xs truncate" style={{ color: 'var(--ed-muted)' }}>{inv.email}</p>
                </div>
                <span
                  className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide shrink-0"
                  style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)' }}
                >
                  Pendiente
                </span>
                <button
                  type="button"
                  disabled={cancelingId === inv.id}
                  onClick={() => void handleCancelInvitation(inv)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-colors"
                  style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }}
                >
                  {cancelingId === inv.id ? '…' : 'Cancelar'}
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Members list */}
        {loading ? (
          <div className="flex justify-center py-16">
            <LoadingSpinner size="lg" />
          </div>
        ) : loadError ? (
          <div className="text-center py-16 text-sm" style={{ color: 'var(--ed-muted)' }}>
            {loadError}
          </div>
        ) : (
          <div className="rounded-3xl border overflow-hidden" style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}>
            {members.map((member, idx) => {
              const isSelf = member.email.toLowerCase() === (user?.email ?? '').toLowerCase();
              const initials = member.full_name
                .split(' ')
                .map((w) => w.charAt(0))
                .slice(0, 2)
                .join('')
                .toUpperCase() || '?';
              return (
                <div
                  key={member.user_id}
                  className="px-4 sm:px-5 py-4"
                  style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--ed-hairline)' }}
                >
                  <div className="flex items-center gap-3 sm:gap-4">
                    <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-gradient-to-br ${getAvatarGradient(member.full_name)} flex items-center justify-center text-white text-sm font-bold shrink-0`}>
                      {initials}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold truncate" style={{ color: 'var(--ed-ink)' }}>
                          {member.full_name}
                          {isSelf && (
                            <span className="ml-1.5 text-[11px] font-medium" style={{ color: 'var(--ed-muted)' }}>(vos)</span>
                          )}
                        </p>
                        <span
                          className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide"
                          style={
                            member.role === 'OWNER'
                              ? { background: 'var(--ed-accent-tint)', color: 'var(--color-accent-ink)' }
                              : { background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)' }
                          }
                        >
                          {member.member_title || roleLabel(member.role)}
                        </span>
                      </div>
                      <p className="text-xs truncate mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                        {member.email}
                        {member.member_phone && <> · {member.member_phone}</>}
                      </p>
                      <div className="flex items-center gap-2 flex-wrap mt-0.5">
                        {isOwner && member.role !== 'OWNER' && member.section_access && (
                          <AccessSummaryChips access={member.section_access} />
                        )}
                        <span className="text-[11px]" style={{ color: 'var(--ed-muted)' }}>
                          Miembro desde {formatDate(member.created_at)}
                        </span>
                      </div>
                    </div>

                    {/* Acciones del OWNER — a la derecha desde `sm` en adelante */}
                    {isOwner && !isSelf && (
                      <div className="hidden sm:flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(member)}
                          className="flex items-center justify-center w-9 h-9 rounded-xl transition-colors"
                          style={{ background: 'var(--ed-surface-hover)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}
                          aria-label={`Editar a ${member.full_name}`}
                          title="Editar permisos"
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => setMemberToRemove(member)}
                          className="flex items-center justify-center w-9 h-9 rounded-xl transition-colors"
                          style={{ background: 'var(--ed-surface-hover)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-muted)' }}
                          aria-label={`Quitar a ${member.full_name} del negocio`}
                          title="Quitar del negocio"
                          onMouseEnter={(e) => { e.currentTarget.style.color = '#BE123C'; e.currentTarget.style.background = 'rgba(244,63,94,0.10)'; e.currentTarget.style.borderColor = 'rgba(244,63,94,0.32)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--ed-muted)'; e.currentTarget.style.background = 'var(--ed-surface-hover)'; e.currentTarget.style.borderColor = 'var(--ed-hairline)'; }}
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" />
                          </svg>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* En móvil los controles van en su propia fila para no apretar */}
                  {isOwner && !isSelf && (
                    <div className="flex sm:hidden items-center gap-2 mt-3 justify-end">
                      <button
                        type="button"
                        onClick={() => openEdit(member)}
                        className="flex items-center justify-center w-9 h-9 rounded-xl"
                        style={{ background: 'var(--ed-surface-hover)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}
                        aria-label={`Editar a ${member.full_name}`}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMemberToRemove(member)}
                        className="flex items-center justify-center w-9 h-9 rounded-xl"
                        style={{ background: 'var(--ed-surface-hover)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-muted)' }}
                        aria-label={`Quitar a ${member.full_name} del negocio`}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" />
                        </svg>
                      </button>
                    </div>
                  )}
                  {/* Baja voluntaria: cualquier miembro que no sea OWNER */}
                  {!isOwner && isSelf && member.role !== 'OWNER' && (
                    <div className="flex justify-end mt-3">
                      <button
                        type="button"
                        onClick={() => setLeaveOpen(true)}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors"
                        style={{ background: 'var(--ed-surface-hover)', color: 'var(--color-danger-600, #BE123C)', border: '1px solid var(--ed-hairline)' }}
                      >
                        Salir del equipo
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Owner-only hint */}
        {isOwner && (
          <p className="text-xs mt-4 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
            Para agregar a alguien, esa persona necesita tener una cuenta en Neudi creada con su email.
            Al agregarlo se le manda una invitación: entra y la acepta (o rechaza) desde su Neudi —
            recién ahí tiene acceso.
          </p>
        )}
      </div>

      {/* Add / edit member modal */}
      {formOpen && (
        <Modal
          shellClassName="fixed inset-0 z-50 flex items-center justify-center px-4"
          backdropClassName="absolute inset-0 bg-black/40 backdrop-blur-sm"
          onBackdropClick={() => setFormOpen(false)}
          panelClassName="relative w-full max-w-lg rounded-3xl border shadow-2xl p-5 sm:p-6 max-h-[90dvh] overflow-y-auto overflow-x-hidden"
          panelStyle={{ background: 'var(--ed-surface)', borderColor: 'var(--ed-hairline)' }}
          testId="member-form-modal"
          role="dialog"
          ariaModal
          ariaLabelledby="member-form-title"
        >
          <div className="flex items-center gap-3 mb-5 min-w-0">
            {editingMember ? (
              <>
                <div
                  className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${getAvatarGradient(editingMember.full_name)} flex items-center justify-center text-white text-sm font-bold shrink-0`}
                >
                  {editingMember.full_name
                    .split(' ')
                    .map((w) => w.charAt(0))
                    .slice(0, 2)
                    .join('')
                    .toUpperCase() || '?'}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 id="member-form-title" className="text-base font-bold truncate" style={{ color: 'var(--ed-ink)' }}>
                    {editingMember.full_name}
                  </h3>
                  <p className="text-xs truncate" style={{ color: 'var(--ed-muted)' }}>
                    {editingMember.member_title || roleLabel(editingMember.role)} · {editingMember.email}
                  </p>
                </div>
              </>
            ) : (
              <h3 id="member-form-title" className="text-lg font-bold flex-1 min-w-0" style={{ color: 'var(--ed-ink)' }}>
                Agregar miembro
              </h3>
            )}
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors shrink-0"
              style={{ color: 'var(--ed-muted)' }}
              aria-label="Cerrar"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <MemberForm
            member={editingMember}
            existingTitles={existingTitles}
            onSubmit={(data) => void handleSubmit(data)}
            onCancel={() => setFormOpen(false)}
            submitting={formSubmitting}
            error={formError}
          />

          {!editingMember && (
            <p className="text-xs leading-relaxed mt-4" style={{ color: 'var(--ed-muted)' }}>
              Se le manda una invitación: la persona entra a Neudi y la acepta o rechaza.
              Recién al aceptar tiene acceso, con los permisos que elegiste.
            </p>
          )}
        </Modal>
      )}

      {/* Remove confirmation */}
      {memberToRemove && (
        <ConfirmDialog
          title="Quitar del negocio"
          message={
            <>
              <strong>{memberToRemove.full_name}</strong> perderá el acceso a la agenda y
              datos del negocio. Sus turnos no se borran.
            </>
          }
          confirmLabel={removing ? 'Quitando…' : 'Quitar'}
          onConfirm={() => void handleRemoveMember()}
          onCancel={() => setMemberToRemove(null)}
        />
      )}

      {/* Baja voluntaria */}
      {leaveOpen && (
        <ConfirmDialog
          title="Salir del equipo"
          message="Vas a perder el acceso a este negocio. Si querés volver, el dueño tiene que invitarte de nuevo."
          confirmLabel={leaving ? 'Saliendo…' : 'Salir'}
          onConfirm={() => void handleLeaveTeam()}
          onCancel={() => setLeaveOpen(false)}
        />
      )}

      {/* Ayuda: niveles de acceso */}
      {helpOpen && (
        <HelpModal title="¿Cómo funcionan los accesos?" onClose={() => setHelpOpen(false)} wide>
          <ul className="space-y-3">
            <HelpItem term="Propietario (vos)">
              Acceso total a todo: administra el equipo, ve Economía y puede
              editar todo — servicios, horarios y clientes (incluida la
              eliminación).
            </HelpItem>
            <HelpItem term="Acceso total">
              La persona entra a esa sección y puede editar todo lo de ahí.
            </HelpItem>
            <HelpItem term="Solo lectura">
              Entra y ve la sección, pero no puede guardar, editar ni borrar nada.
            </HelpItem>
            <HelpItem term="Oculto / sin acceso">
              La sección no le aparece en el menú y no puede entrar.
            </HelpItem>
            <HelpItem term="Nombre del rol">
              Es un título libre para reconocer a la persona (ej. "Recepción",
              "Manicurista"). No define ningún permiso: los permisos se eligen
              sección por sección, persona por persona.
            </HelpItem>
            <HelpItem term="Equipo">
              Solo se les puede dar "solo lectura" u "oculto" — nunca acceso
              total. Las modificaciones las hace únicamente el propietario.
            </HelpItem>
            <HelpItem term="Configuración">
              Es solo del propietario: los datos del negocio (nombre, teléfono,
              link de reserva) los edita únicamente el dueño.
            </HelpItem>
          </ul>
        </HelpModal>
      )}
    </DashboardLayout>
  );
}