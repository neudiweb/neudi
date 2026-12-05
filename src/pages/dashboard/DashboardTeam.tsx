import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { HelpButton, HelpModal, HelpItem, HelpShot } from '@/components/common/HelpHint';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import {
  type TeamMember,
  type BusinessRole,
  roleLabel,
  getTeamMembers,
  addTeamMemberByEmail,
  updateTeamMemberRole,
  removeTeamMember,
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

function RoleBadge({ role }: { role: BusinessRole }) {
  const styles: Record<BusinessRole, React.CSSProperties> = {
    OWNER: { background: 'var(--ed-accent-tint)', color: 'var(--color-accent-ink)' },
    ADMIN: { background: 'rgba(59,130,246,0.12)', color: 'rgb(37,99,235)' },
    STAFF: { background: 'var(--ed-surface-hover)', color: 'var(--ed-muted)' },
  };
  return (
    <span
      className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide"
      style={styles[role]}
    >
      {roleLabel(role)}
    </span>
  );
}

/**
 * Controles de gestión de miembro (cambio de rol + quitar), solo para el
 * OWNER. Se renderiza dos veces: a la derecha de la fila desde `sm`, y en
 * una fila propia abajo en móvil, para no apretar nada a 360px.
 */
function MemberActions({
  member,
  onRoleChange,
  onRemove,
  className,
}: {
  member: TeamMember;
  onRoleChange: (member: TeamMember, newRole: 'ADMIN' | 'STAFF') => void;
  onRemove: (member: TeamMember) => void;
  className?: string;
}) {
  return (
    <div className={className}>
      <select
        value={member.role === 'OWNER' ? 'ADMIN' : member.role}
        onChange={(e) => onRoleChange(member, e.target.value as 'ADMIN' | 'STAFF')}
        className="flex-1 sm:flex-none min-w-0 text-xs font-medium rounded-xl px-2.5 py-2 cursor-pointer transition-colors"
        style={{
          background: 'var(--ed-surface-hover)',
          border: '1px solid var(--ed-hairline)',
          color: 'var(--ed-ink-soft)',
        }}
        aria-label={`Cambiar rol de ${member.full_name}`}
      >
        <option value="ADMIN">Administrador</option>
        <option value="STAFF">Empleado</option>
      </select>
      <button
        type="button"
        onClick={() => onRemove(member)}
        className="flex items-center justify-center w-9 h-9 rounded-xl transition-colors shrink-0"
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
  );
}

export function DashboardTeam() {
  const { user, businessId, role } = useAuth();
  const isOwner = role === 'OWNER';

  const [members, setMembers] = React.useState<TeamMember[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const [showAddModal, setShowAddModal] = React.useState(false);
  const [addEmail, setAddEmail] = React.useState('');
  const [addRole, setAddRole] = React.useState<'ADMIN' | 'STAFF'>('STAFF');
  const [addSubmitting, setAddSubmitting] = React.useState(false);
  const [addError, setAddError] = React.useState('');

  const [memberToRemove, setMemberToRemove] = React.useState<TeamMember | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);

  const fetchMembers = React.useCallback(async () => {
    if (!businessId) return;
    setLoading(true);
    const { members: list, error } = await getTeamMembers(businessId);
    setMembers(list);
    setLoadError(error ?? null);
    setLoading(false);
  }, [businessId]);

  React.useEffect(() => {
    void fetchMembers();
  }, [fetchMembers]);

  useModalBackGesture(showAddModal, () => setShowAddModal(false));

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessId) return;
    if (!addEmail.trim()) {
      setAddError('Ingresá el email de la persona.');
      return;
    }
    setAddSubmitting(true);
    setAddError('');
    const { error } = await addTeamMemberByEmail(businessId, addEmail, addRole);
    setAddSubmitting(false);
    if (error) {
      setAddError(error);
      return;
    }
    setShowAddModal(false);
    setAddEmail('');
    setAddRole('STAFF');
    void fetchMembers();
  };

  const handleRoleChange = async (member: TeamMember, newRole: 'ADMIN' | 'STAFF') => {
    if (!businessId) return;
    setActionError(null);
    const { error } = await updateTeamMemberRole(businessId, member.user_id, newRole);
    if (error) {
      setActionError(error);
      return;
    }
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

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' });

  return (
    <DashboardLayout currentTab="team">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold" style={{ color: 'var(--ed-ink)' }}>Equipo</h1>
              <HelpButton label="Roles del equipo" onClick={() => setHelpOpen(true)} />
            </div>
            <p className="text-sm mt-1" style={{ color: 'var(--ed-muted)' }}>
              Personas que forman parte de tu negocio.
            </p>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={() => { setShowAddModal(true); setAddError(''); }}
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
                        <RoleBadge role={member.role} />
                      </div>
                      <p className="text-xs truncate mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                        {member.email}
                      </p>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                        Miembro desde {formatDate(member.created_at)}
                      </p>
                    </div>

                    {/* Owner-only actions — a la derecha desde `sm` en adelante */}
                    {isOwner && !isSelf && (
                      <MemberActions
                        member={member}
                        onRoleChange={handleRoleChange}
                        onRemove={setMemberToRemove}
                        className="hidden sm:flex items-center gap-2 shrink-0"
                      />
                    )}
                  </div>

                  {/* En móvil los controles van en su propia fila para no apretar */}
                  {isOwner && !isSelf && (
                    <MemberActions
                      member={member}
                      onRoleChange={handleRoleChange}
                      onRemove={setMemberToRemove}
                      className="flex sm:hidden items-center gap-2 mt-3"
                    />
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
            Si todavía no se registró, pedile que entre a neudiweb.github.io/neudi/register y cree su cuenta.
          </p>
        )}
      </div>

      {/* Add member modal */}
      {showAddModal && (
        <Modal
          shellClassName="fixed inset-0 z-50 flex items-center justify-center px-4"
          backdropClassName="absolute inset-0 bg-black/40 backdrop-blur-sm"
          onBackdropClick={() => setShowAddModal(false)}
          panelClassName="relative w-full max-w-md rounded-3xl border shadow-2xl p-6"
          panelStyle={{ background: 'var(--ed-surface)', borderColor: 'var(--ed-hairline)' }}
          testId="add-member-modal"
          role="dialog"
          ariaModal
          ariaLabelledby="add-member-title"
        >
          <div className="flex items-center justify-between mb-5">
            <h3 id="add-member-title" className="text-lg font-bold" style={{ color: 'var(--ed-ink)' }}>
              Agregar miembro
            </h3>
            <button
              type="button"
              onClick={() => setShowAddModal(false)}
              className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors"
              style={{ color: 'var(--ed-muted)' }}
              aria-label="Cerrar"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <form onSubmit={handleAddMember} className="space-y-4">
            <Input
              id="memberEmail"
              type="email"
              label="Email de la persona"
              placeholder="empleado@email.com"
              value={addEmail}
              onChange={(e) => { setAddEmail(e.target.value); setAddError(''); }}
              autoComplete="email"
              error={addError || undefined}
            />

            <div>
              <label htmlFor="memberRole" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--ed-ink)' }}>
                Rol
              </label>
              <select
                id="memberRole"
                value={addRole}
                onChange={(e) => setAddRole(e.target.value as 'ADMIN' | 'STAFF')}
                className="w-full rounded-lg px-3 py-2.5 text-sm cursor-pointer"
                style={{
                  background: 'var(--ed-surface)',
                  border: '1px solid var(--ed-hairline)',
                  color: 'var(--ed-ink)',
                }}
              >
                <option value="STAFF">Empleado — gestiona su agenda</option>
                <option value="ADMIN">Administrador — además ve Economía</option>
              </select>
            </div>

            <p className="text-xs leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
              La persona debe tener cuenta en Neudi con ese email. Si todavía no se registró,
              va a aparecer el aviso y podrás reintentar cuando cree su cuenta.
            </p>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-semibold transition-colors active:scale-[0.97]"
                style={{
                  color: 'var(--ed-ink-soft)',
                  background: 'var(--ed-surface-hover)',
                  border: '2px solid var(--ed-hairline)',
                }}
              >
                Cancelar
              </button>
              <Button type="submit" disabled={addSubmitting} className="flex-1">
                {addSubmitting ? <LoadingSpinner size="sm" /> : 'Agregar'}
              </Button>
            </div>
          </form>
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

      {/* Ayuda: qué puede hacer cada rol */}
      {helpOpen && (
        <HelpModal title="¿Qué puede hacer cada rol?" onClose={() => setHelpOpen(false)} wide>
          <ul className="space-y-3">
            <HelpItem term="Propietario (vos)">
              Acceso total: administra el equipo (agrega, quita y cambia roles), ve
              Economía y puede editar todo — servicios, horarios y clientes
              (incluida la eliminación).
            </HelpItem>
            <HelpItem term="Administrador">
              Gestiona la agenda, los servicios y los horarios, ve y borra
              clientes, y ve Economía. No administra el equipo.
            </HelpItem>
            <HelpItem term="Empleado">
              Gestiona la agenda y los turnos. Servicios y horarios son de solo
              lectura; clientes se buscan pero no se borran. No ve Economía.
            </HelpItem>
          </ul>
          <HelpShot
            src="equipo-roles.jpg"
            alt="Modal para agregar un miembro, con el selector de rol: Empleado o Administrador"
            caption="Al agregar a alguien, acá se elige su rol. El propietario no se asigna: es quien creó el negocio."
          />
        </HelpModal>
      )}
    </DashboardLayout>
  );
}