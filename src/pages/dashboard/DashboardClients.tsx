import * as React from 'react';
import { supabase, type Customer, type Appointment } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { NoAccess } from '@/components/common/NoAccess';
import { useBusiness } from '@/hooks/useBusiness';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { FloatingActionButtons } from '@/components/common/FloatingActionButtons';
import { FloatingSearchBar } from '@/components/common/FloatingSearchBar';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { getLoyaltyProgram, getCompletedCountsByPhone, getRedeemedByPhone } from '@/services/loyaltyService';

interface Client {
  id: string;
  name: string;
  phone: string;
  email?: string;
  totalVisits: number;
  completedVisits: number;
  lastVisit: string;
  /** Cumpleaños opcional (sin año). */
  birthMonth: number | null;
  birthDay: number | null;
  /** Progreso de fidelidad (estampitas), por teléfono. */
  loyaltyProgress?: number;
  loyaltyRequired?: number;
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const avatarGradients = [
  'from-zinc-500 to-zinc-600',
  'from-blue-500 to-cyan-500',
  'from-accent-500 to-accent-600',
  'from-orange-500 to-amber-500',
  'from-pink-500 to-rose-500',
  'from-indigo-500 to-blue-500',
  'from-accent-500 to-accent-500',
  'from-fuchsia-500 to-pink-500',
];

function getAvatarGradient(name: string): string {
  const idx = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) % avatarGradients.length;
  return avatarGradients[idx];
}

/** Badges reflect REAL attended visits (COMPLETED only), not booked turns. */
function getVisitBadge(completedVisits: number) {
  if (completedVisits >= 10) return { label: '★ VIP', variant: 'warning' };
  if (completedVisits >= 5) return { label: 'Frecuente', variant: 'success' };
  if (completedVisits >= 2) return { label: `${completedVisits} visitas`, variant: 'default' };
  if (completedVisits === 1) return { label: '1 visita', variant: 'default' };
  return { label: 'Sin visitas', variant: 'default' };
}

export function DashboardClients() {
  const { businessSlug } = useAuth();
  const access = useAccess();
  // Solo lectura: pueden buscar clientes, no borrarlos.
  const canDelete = access.canEdit('clients');
  const { businessId } = useBusiness(businessSlug);
  const [clients, setClients] = React.useState<Client[]>([]);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [clientToDelete, setClientToDelete] = React.useState<Client | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  // Edición de datos del cliente (nombre/teléfono/email) — el lápiz al lado
  // de la basura; lo mismo que puede borrar puede editar (OWNER/ADMIN).
  const [clientToEdit, setClientToEdit] = React.useState<Client | null>(null);
  const [editName, setEditName] = React.useState('');
  const [editPhone, setEditPhone] = React.useState('');
  const [editEmail, setEditEmail] = React.useState('');
  const [editBirthMonth, setEditBirthMonth] = React.useState('');
  const [editBirthDay, setEditBirthDay] = React.useState('');
  const [editSaving, setEditSaving] = React.useState(false);
  const [editError, setEditError] = React.useState<string | null>(null);

  const openEditClient = React.useCallback((c: Client) => {
    setEditName(c.name || '');
    setEditPhone(c.phone || '');
    setEditEmail(c.email || '');
    setEditBirthMonth(c.birthMonth != null ? String(c.birthMonth) : '');
    setEditBirthDay(c.birthDay != null ? String(c.birthDay) : '');
    setEditError(null);
    setClientToEdit(c);
  }, []);

  const closeEditClient = React.useCallback(() => {
    setClientToEdit(null);
    setEditError(null);
  }, []);

  // El gesto "atrás" cierra primero el modal de edición (si está abierto).
  useModalBackGesture(!!clientToEdit, closeEditClient);

  const handleSaveClient = async () => {
    if (!clientToEdit || !businessId || !canDelete) return;
    const name = editName.trim();
    if (!name) {
      setEditError('El nombre no puede quedar vacío.');
      return;
    }
    setEditSaving(true);
    try {
      const birthMonth = editBirthMonth ? Number(editBirthMonth) : null;
      const birthDay = editBirthDay ? Number(editBirthDay) : null;
      const { error } = await ((supabase as any)
        .from('customers')
        .update({
          name,
          phone: editPhone.trim(),
          email: editEmail.trim() || null,
          birth_month: birthMonth,
          birth_day: birthDay,
          updated_at: new Date().toISOString(),
        })
        .eq('id', clientToEdit.id)
        .eq('business_id', businessId)) as { error: string | null };
      if (error) throw error;
      setClients((prev) =>
        prev.map((c) =>
          c.id === clientToEdit.id
            ? { ...c, name, phone: editPhone.trim(), email: editEmail.trim() || undefined, birthMonth, birthDay }
            : c,
        ),
      );
      closeEditClient();
    } catch (e) {
      console.error('Error editando cliente:', e);
      setEditError('No se pudo guardar. Intentá de nuevo.');
    } finally {
      setEditSaving(false);
    }
  };

  const fetchClients = React.useCallback(async (bizId: string) => {
    if (!bizId) return;

    try {
      const { data: apptData, error: apptsError } = await supabase
        .from('appointments')
        .select('customer_id, customer_name, start_at, status')
        .eq('business_id', bizId)
        .in('status', ['CONFIRMED', 'COMPLETED', 'PENDING', 'NO_SHOW'])
        .not('customer_id', 'is', 'null') as { data: Appointment[] | null; error: string | null };

      if (apptsError) throw apptsError;

      const statsMap = new Map<string, { totalVisits: number; completedVisits: number; lastVisit: string; name: string }>();

      for (const apt of (apptData || [])) {
        if (!apt.customer_id) continue;
        const existing = statsMap.get(apt.customer_id!) || { totalVisits: 0, completedVisits: 0, lastVisit: '', name: apt.customer_name || '' };
        existing.totalVisits += 1;
        if (apt.status === 'COMPLETED') existing.completedVisits += 1;
        if (!existing.lastVisit || (apt.start_at && apt.start_at > existing.lastVisit)) {
          existing.lastVisit = apt.start_at.split('T')[0];
        }
        if (apt.customer_name && !existing.name) {
          existing.name = apt.customer_name;
        }
        statsMap.set(apt.customer_id!, existing);
      }

      const { data: customersData, error: customersError } = await supabase
        .from('customers')
        .select('id, name, phone, email, business_id, created_at, archived_at, birth_month, birth_day')
        .eq('business_id', bizId)
        .order('name', { ascending: true }) as unknown as {
          data: (Customer & { birth_month: number | null; birth_day: number | null })[] | null;
          error: string | null;
        };

      if (customersError) throw customersError;

      // Clientes archivados no se listan (ni aparecen por el fallback de turnos).
      const archivedIds = new Set(
        (customersData || []).filter((r) => r.archived_at).map((r) => r.id),
      );

      const mapped: Client[] = (customersData || [])
        .filter((row: Customer & { birth_month: number | null; birth_day: number | null }) => !row.archived_at)
        .map((row: Customer & { birth_month: number | null; birth_day: number | null }) => {
        const stats = statsMap.get(row.id) || { totalVisits: 0, completedVisits: 0, lastVisit: '', name: '' };

        return {
          id: row.id,
          name: row.name,
          phone: row.phone,
          email: row.email ?? undefined,
          totalVisits: stats.totalVisits,
          completedVisits: stats.completedVisits,
          lastVisit: stats.lastVisit,
          birthMonth: row.birth_month ?? null,
          birthDay: row.birth_day ?? null,
        };
      });

      for (const [custId, stats] of statsMap.entries()) {
        if (archivedIds.has(custId)) continue;
        if (!mapped.find(c => c.id === custId)) {
          mapped.push({
            id: custId,
            name: stats.name || 'Cliente sin nombre',
            phone: '',
            email: undefined,
            totalVisits: stats.totalVisits,
            completedVisits: stats.completedVisits,
            lastVisit: stats.lastVisit,
            birthMonth: null,
            birthDay: null,
          });
        }
      }

      setClients(mapped);

      // Fidelidad: si el programa está activo, el badge "X/N ★" por teléfono
      // (misma cuenta que usa el modal de turno: turnos COMPLETados).
      try {
        const program = await getLoyaltyProgram(bizId);
        if (program?.enabled) {
          const [completed, redeemed] = await Promise.all([
            getCompletedCountsByPhone(bizId),
            getRedeemedByPhone(bizId),
          ]);
          setClients((prev) =>
            prev.map((c) => {
              const key = (c.phone || '').trim();
              if (!key) return c;
              const progress = Math.max(
                0,
                program.start_count + (completed.get(key) ?? 0) - (redeemed.get(key) ?? 0),
              );
              return { ...c, loyaltyProgress: progress, loyaltyRequired: program.visits_required };
            }),
          );
        }
      } catch (e) {
        console.error('Error cargando fidelidad:', e);
      }
    } catch (e) {
      console.error('Error fetching clients:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (businessId) fetchClients(businessId);
  }, [businessId, fetchClients]);

  // System back gesture closes the floating search bar.
  useModalBackGesture(searchOpen, () => setSearchOpen(false));

  // Archiva al cliente (soft delete). Si vuelve a agendar, la BD lo reactiva solo.
  const handleDeleteClient = async () => {
    if (!clientToDelete || !businessId || !canDelete) return;
    const { error } = await ((supabase as any)
      .from('customers')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', clientToDelete.id)
      .eq('business_id', businessId)) as { error: string | null };
    if (error) {
      console.error('Error archivando cliente:', error);
      setDeleteError('No se pudo borrar el cliente. Intentá de nuevo.');
      return;
    }
    setClients((prev) => prev.filter((c) => c.id !== clientToDelete.id));
    setClientToDelete(null);
    setDeleteError(null);
  };

  // Búsqueda insensible a tildes/mayúsculas: "peluqueria" encontra "Peluquería".
  const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const filtered = clients.filter((c) => {
    if (!searchQuery) return true;
    const q = normalize(searchQuery);
    return normalize(c.name).includes(q) || c.phone.includes(q) || (c.email && normalize(c.email).includes(q));
  });

  // Lista móvil agrupada por inicial (estilo agenda de contactos):
  // cada grupo lleva su propia letra de encabezado en vez del avatar.
  const letterGroups = React.useMemo(() => {
    const sorted = [...filtered].sort((a, b) => a.name.localeCompare(b.name, 'es'));
    const groups = new Map<string, Client[]>();
    for (const c of sorted) {
      const letter = (c.name.trim().charAt(0) || '#').toUpperCase();
      const arr = groups.get(letter);
      if (arr) arr.push(c);
      else groups.set(letter, [c]);
    }
    return Array.from(groups.entries());
  }, [filtered]);

  const totalVisits = clients.reduce((sum, c) => sum + c.totalVisits, 0);

  if (!access.canSee('clients')) {
    return <NoAccess sectionLabel="de Clientes" currentTab="clients" />;
  }

  return (
    <DashboardLayout currentTab="clients">
      <div className="ed-shell">
        <div className="ed-shell-inner ed-page-with-fabs">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 ed-fade-in">
            <div className="flex items-center gap-4">
              <div className="ed-hero-icon" style={{ width: 48, height: 48 }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </div>
              <div>
                <h1 className="ed-display" style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', color: 'var(--ed-ink)' }}>Clientes</h1>
                <p className="text-sm mt-0.5" style={{ color: 'var(--ed-muted)' }}>{clients.length} registrados · {totalVisits} visitas totales</p>
              </div>
            </div>
          </div>

          {/* Search */}
          <div className="relative max-w-lg mb-8 ed-fade-in-2">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--ed-muted)' }}>
              <circle cx="11" cy="11" r="8" />
              <path d="M21 21l-4.35-4.35" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              placeholder="Buscar por nombre, teléfono o email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="ed-search"
              style={{ paddingLeft: '3rem', paddingRight: '3rem', paddingTop: '0.9rem', paddingBottom: '0.9rem', fontSize: '15px' }}
              aria-label="Buscar clientes"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-xl flex items-center justify-center transition-colors"
                style={{ background: 'var(--ed-paper-deep)', color: 'var(--ed-muted)' }}
                aria-label="Limpiar búsqueda"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </div>

          {!canDelete && (
            <div
              className="flex items-center gap-2.5 rounded-2xl px-4 py-3 mb-6 text-sm ed-fade-in-2"
              style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Podés buscar clientes, pero solo el propietario o un administrador pueden borrarlos.
            </div>
          )}

          {/* Floating search — appears once the header/stats/toolbar scroll out of view */}
          <FloatingActionButtons
            onSearch={() => setSearchOpen(true)}
            searchLabel="Buscar cliente"
          />

          {loading ? (
            <div className="flex items-center justify-center py-20">
              <LoadingSpinner />
            </div>
          ) : filtered.length === 0 ? (
            <div className="ed-empty" style={{ borderRadius: '1.5rem', border: '1.5px dashed var(--ed-hairline)', padding: '3.5rem 1.5rem' }}>
              <div
                className="w-20 h-20 rounded-3xl flex items-center justify-center"
                style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)', color: 'var(--ed-muted)' }}
              >
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </div>
              <div className="text-center max-w-sm">
                <p className="ed-display text-xl mb-2" style={{ color: 'var(--ed-ink)' }}>
                  {searchQuery ? 'Sin resultados' : 'Sin clientes registrados'}
                </p>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
                  {searchQuery ? 'Probá con otros términos de búsqueda.' : 'Los clientes aparecerán aquí cuando agenden su primer turno.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="hidden sm:block space-y-6">
              {letterGroups.map(([letter, group]) => (
                <section key={letter}>
                  {/* Separador de letra: el ícono-avatar de siempre, un poco más chico */}
                  <div className="flex items-center gap-3 mb-3">
                    <div
                      className={`w-9 h-9 rounded-xl bg-gradient-to-br ${getAvatarGradient(group[0].name)} flex items-center justify-center text-white text-sm font-bold shrink-0`}
                      aria-hidden="true"
                    >
                      {letter}
                    </div>
                    <div className="flex-1 h-px" style={{ background: 'var(--ed-hairline)' }} />
                  </div>

                  <div className="space-y-3">
                    {group.map((client) => {
                      const badge = getVisitBadge(client.completedVisits);
                      return (
                        <div
                          key={client.id}
                          className="group flex items-center gap-4 p-4 sm:p-5 rounded-2xl transition-all duration-200"
                          style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', boxShadow: 'var(--ed-shadow-sm)' }}
                        >
                          {/* Info */}
                          <div className="flex-1 min-w-0">
                            <h3 className="text-base font-semibold tracking-tight truncate" style={{ color: 'var(--ed-ink)' }}>{client.name}</h3>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1">
                              {client.phone && (
                                <span className="inline-flex items-center gap-1.5 text-sm" style={{ color: 'var(--ed-muted)' }}>
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
                                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                                  </svg>
                                  {client.phone}
                                </span>
                              )}
                              {client.email && (
                                <span className="inline-flex items-center gap-1.5 text-sm" style={{ color: 'var(--ed-muted)' }}>
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
                                    <rect x="2" y="4" width="20" height="16" rx="2" />
                                    <path d="M22 7l-10 6L2 7" />
                                  </svg>
                                  {client.email}
                                </span>
                              )}
                              {!client.phone && !client.email && (
                                <span className="text-sm" style={{ color: 'var(--ed-muted)' }}>Sin contacto</span>
                              )}
                            </div>
                          </div>

                          {/* Stats & Last visit - Desktop */}
                          <div className="hidden md:flex items-center gap-5 shrink-0">
                            <div className="text-right">
                              <p className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: 'var(--ed-muted)', fontFamily: 'var(--ed-font-mono)' }}>Última visita</p>
                              <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>
                                {client.lastVisit
                                  ? new Date(client.lastVisit + 'T12:00:00').toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })
                                  : '-'}
                              </p>
                            </div>
                            <div className="w-px h-10" style={{ background: 'var(--ed-hairline)' }} />
                            {/* Badge de ancho fijo: todas las filas miden igual */}
                            <span
                              className={`ed-badge ed-badge--${badge.variant}`}
                              style={{ minWidth: '6.5rem', justifyContent: 'center' }}
                            >
                              {badge.label}
                            </span>
                            {/* Fidelidad "X/N ★" (solo si el programa está activo) */}
                            {client.loyaltyProgress != null && client.loyaltyRequired != null && (
                              <span
                                className="ed-badge ed-badge--warning"
                                style={{ minWidth: '4.5rem', justifyContent: 'center' }}
                                title="Estampitas de fidelidad"
                              >
                                {Math.min(client.loyaltyProgress, client.loyaltyRequired)}/{client.loyaltyRequired} ★
                              </span>
                            )}
                          </div>

                          {/* Mobile visit badge */}
                          <div className="md:hidden flex items-center">
                            <span className={`ed-badge ed-badge--${badge.variant}`}>
                              {badge.label}
                            </span>
                          </div>

                          {/* Editar (lápiz) + borrar (archivar) — al lado del badge,
                              en una posición fija para que la fila nunca "salte".
                              Solo OWNER y ADMIN. */}
                          {canDelete && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditClient(client)}
                                className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-colors hover:bg-[var(--ed-surface-hover)]"
                                style={{ color: 'var(--ed-muted)' }}
                                aria-label={`Editar cliente ${client.name}`}
                                title="Editar cliente"
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                onClick={() => { setDeleteError(null); setClientToDelete(client); }}
                                className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-colors hover:bg-red-50 dark:hover:bg-red-950/40 text-[var(--ed-muted)] hover:text-red-600"
                                aria-label={`Borrar cliente ${client.name}`}
                                title="Borrar cliente"
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" strokeLinecap="round" />
                                </svg>
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* Móvil: lista compacta agrupada por inicial (estilo contactos) —
              ícono de letra chiquito por grupo, teléfono/email con su ícono
              y basura al pie a la derecha. El desktop agrupa igual, con
              tarjetas completas (última visita + badge de ancho fijo). */}
          {!loading && filtered.length > 0 && (
            <div className="sm:hidden flex flex-col gap-3">
              {letterGroups.map(([letter, group]) => (
                <section key={letter}>
                  {/* Encabezado de letra: el ícono-avatar, mucho más chiquito */}
                  <div className="flex items-center gap-2 pt-1 pb-1.5">
                    <div
                      className={`w-6 h-6 rounded-lg bg-gradient-to-br ${getAvatarGradient(group[0].name)} flex items-center justify-center text-white font-bold shrink-0`}
                      style={{ fontSize: 10 }}
                      aria-hidden="true"
                    >
                      {letter}
                    </div>
                    <div className="flex-1 h-px" style={{ background: 'var(--ed-hairline)' }} />
                  </div>

                  <div className="flex flex-col gap-2">
                    {group.map((client) => {
                      const badge = getVisitBadge(client.completedVisits);
                      return (
                        <div
                          key={client.id}
                          className="rounded-2xl"
                          style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', boxShadow: 'var(--ed-shadow-sm)' }}
                        >
                          <div className="px-4 pt-2.5 pb-2">
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-sm font-semibold tracking-tight truncate" style={{ color: 'var(--ed-ink)' }}>
                                {client.name}
                              </h3>
                              <span className="flex items-center gap-1.5 shrink-0">
                                <span className={`ed-badge ed-badge--${badge.variant}`}>
                                  {badge.label}
                                </span>
                                {/* Fidelidad "X/N ★" (solo si el programa está activo) */}
                                {client.loyaltyProgress != null && client.loyaltyRequired != null && (
                                  <span className="ed-badge ed-badge--warning" title="Estampitas de fidelidad">
                                    {Math.min(client.loyaltyProgress, client.loyaltyRequired)}/{client.loyaltyRequired} ★
                                  </span>
                                )}
                              </span>
                            </div>

                            {/* Contacto + basura abajo a la derecha (sin franja extra) */}
                            <div className="flex items-end justify-between gap-2 mt-1">
                              <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                                {client.phone && (
                                  <span className="flex items-center gap-1.5 text-sm" style={{ color: 'var(--ed-muted)' }}>
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
                                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                                    </svg>
                                    <span className="leading-snug" style={{ wordBreak: 'break-word' }}>{client.phone}</span>
                                  </span>
                                )}
                                {client.email && (
                                  <span className="flex items-center gap-1.5 text-xs min-w-0" style={{ color: 'var(--ed-muted)' }}>
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
                                      <rect x="2" y="4" width="20" height="16" rx="2" />
                                      <path d="M22 7l-10 6L2 7" />
                                    </svg>
                                    <span className="truncate">{client.email}</span>
                                  </span>
                                )}
                                {!client.phone && !client.email && (
                                  <span className="text-xs" style={{ color: 'var(--ed-muted)' }}>Sin contacto</span>
                                )}
                              </div>

                              {/* Lápiz + basura (solo OWNER y ADMIN) al pie, a la
                                  derecha del contacto */}
                              {canDelete && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditClient(client)}
                                    className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-colors hover:bg-[var(--ed-surface-hover)]"
                                    style={{ color: 'var(--ed-muted)' }}
                                    aria-label={`Editar cliente ${client.name}`}
                                    title="Editar cliente"
                                  >
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                      <path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { setDeleteError(null); setClientToDelete(client); }}
                                    className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-colors hover:bg-red-50 dark:hover:bg-red-950/40"
                                    style={{ color: 'var(--ed-muted)' }}
                                    aria-label={`Borrar cliente ${client.name}`}
                                    title="Borrar cliente"
                                  >
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                      <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" strokeLinecap="round" />
                                    </svg>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Confirmación de borrado */}
        {clientToDelete && (
          <ConfirmDialog
            title={`¿Borrar a ${clientToDelete.name}?`}
            message={
              <>
                Dejará de aparecer en tu lista de clientes. Sus turnos se conservan en la agenda.
                <span style={{ display: 'block', marginTop: 8, fontSize: 12 }}>
                  Si el cliente vuelve a agendar un turno, reaparece automáticamente.
                </span>
                {deleteError && (
                  <span style={{ display: 'block', marginTop: 8, color: 'var(--ed-danger, #e11d48)' }}>
                    {deleteError}
                  </span>
                )}
              </>
            }
            confirmLabel="Sí, borrar"
            onConfirm={handleDeleteClient}
            onCancel={() => { setClientToDelete(null); setDeleteError(null); }}
          />
        )}

        {/* Edición de datos del cliente */}
        {clientToEdit && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cd-edit-title"
          >
            <div
              className="absolute inset-0"
              style={{ background: 'rgba(18, 12, 8, 0.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
              onClick={editSaving ? undefined : closeEditClient}
            />
            <div
              className="relative w-full"
              style={{
                maxWidth: 380, padding: '18px 20px 20px',
                background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)',
                borderRadius: 20, boxShadow: 'var(--ed-shadow-lg, 0 20px 50px rgba(0,0,0,0.25))',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
                <h3 id="cd-edit-title" className="ed-display" style={{ fontSize: 17, fontWeight: 700, color: 'var(--ed-ink)' }}>
                  Editar cliente
                </h3>
                <button
                  onClick={closeEditClient}
                  disabled={editSaving}
                  aria-label="Cerrar"
                  className="w-8 h-8 rounded-xl flex items-center justify-center"
                  style={{ color: 'var(--ed-muted)' }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <label htmlFor="cd-edit-name" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ed-muted)', marginBottom: 6 }}>
                Nombre *
              </label>
              <input
                id="cd-edit-name"
                type="text"
                value={editName}
                onChange={(e) => { setEditName(e.target.value); setEditError(null); }}
                placeholder="Nombre y apellido"
                autoComplete="off"
                style={{
                  width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 600,
                  color: 'var(--ed-ink)', background: 'transparent',
                  border: '1px solid var(--ed-hairline)', borderRadius: 12, outline: 'none',
                  marginBottom: 10,
                }}
              />

              <label htmlFor="cd-edit-phone" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ed-muted)', marginBottom: 6 }}>
                Teléfono
              </label>
              <input
                id="cd-edit-phone"
                type="tel"
                inputMode="tel"
                value={editPhone}
                onChange={(e) => { setEditPhone(e.target.value); setEditError(null); }}
                placeholder="Ej: 11 1234-5678"
                autoComplete="off"
                style={{
                  width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 600,
                  color: 'var(--ed-ink)', background: 'transparent',
                  border: '1px solid var(--ed-hairline)', borderRadius: 12, outline: 'none',
                  marginBottom: 10,
                }}
              />

              <label htmlFor="cd-edit-email" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ed-muted)', marginBottom: 6 }}>
                Email
              </label>
              <input
                id="cd-edit-email"
                type="email"
                value={editEmail}
                onChange={(e) => { setEditEmail(e.target.value); setEditError(null); }}
                placeholder="Ej: maria@email.com"
                autoComplete="off"
                style={{
                  width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 600,
                  color: 'var(--ed-ink)', background: 'transparent',
                  border: '1px solid var(--ed-hairline)', borderRadius: 12, outline: 'none',
                  marginBottom: 4,
                }}
              />

              {/* Cumpleaños opcional (sin año) — para la campanita de Agenda. */}
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ed-muted)', marginBottom: 6 }}>
                Cumpleaños (opcional)
              </label>
              <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                <select
                  aria-label="Mes de cumpleaños"
                  value={editBirthMonth}
                  onChange={(e) => { setEditBirthMonth(e.target.value); setEditError(null); }}
                  style={{
                    flex: 1, padding: '10px 12px', fontSize: 14, fontWeight: 600,
                    color: 'var(--ed-ink)', background: 'transparent',
                    border: '1px solid var(--ed-hairline)', borderRadius: 12, outline: 'none',
                  }}
                >
                  <option value="">Mes</option>
                  {MONTH_NAMES.map((m, i) => (
                    <option key={m} value={i + 1}>{m}</option>
                  ))}
                </select>
                <select
                  aria-label="Día de cumpleaños"
                  value={editBirthDay}
                  onChange={(e) => { setEditBirthDay(e.target.value); setEditError(null); }}
                  style={{
                    width: 90, padding: '10px 12px', fontSize: 14, fontWeight: 600,
                    color: 'var(--ed-ink)', background: 'transparent',
                    border: '1px solid var(--ed-hairline)', borderRadius: 12, outline: 'none',
                  }}
                >
                  <option value="">Día</option>
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>

              {editError && (
                <p style={{ fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{editError}</p>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <Button
                  variant="secondary"
                  onClick={closeEditClient}
                  disabled={editSaving}
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: editSaving ? 0.5 : 1 }}
                >
                  Cancelar
                </Button>
                <Button
                  variant="primary"
                  onClick={handleSaveClient}
                  disabled={editSaving || !editName.trim()}
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: editSaving || !editName.trim() ? 0.55 : 1 }}
                >
                  {editSaving ? 'Guardando…' : 'Guardar'}
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Floating search bar — only the input floats; the client list
            behind it filters live (same query as the toolbar input). */}
        <FloatingSearchBar
          open={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onClose={() => setSearchOpen(false)}
          placeholder="Buscar por nombre, teléfono o email..."
          ariaLabel="Buscar cliente (flotante)"
        />
      </div>
    </DashboardLayout>
  );
}
