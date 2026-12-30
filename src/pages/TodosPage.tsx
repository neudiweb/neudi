import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { getTeamMembers, type TeamMember } from '@/services/teamService';
import {
  type Todo,
  type TodoCadence,
  getTodos,
  createTodo,
  moveTodo,
  takeTodo,
  reviewTodo,
  completeRoutine,
  uncompleteRoutine,
  deleteTodo,
  cadenceLabel,
} from '@/services/todoService';

/** Columnas del tablero: cada una agrupa estados y tiene su destino al soltar. */
const COLUMNS: { id: string; label: string; statuses: string[]; target: 'pendiente' | 'en_progreso' | 'finalizada'; color: string }[] = [
  { id: 'pendientes', label: 'Pendientes', statuses: ['pendiente'], target: 'pendiente', color: '#d97706' },
  { id: 'progreso', label: 'En progreso · Revisión', statuses: ['en_progreso', 'revision'], target: 'en_progreso', color: '#2563eb' },
  { id: 'finalizadas', label: 'Finalizadas', statuses: ['finalizada'], target: 'finalizada', color: '#16a34a' },
];

/** Inicio del período actual según la cadencia (para el reset de rutinarias). */
function periodStart(d: Date, cadence: TodoCadence): Date {
  if (cadence === 'diaria') return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (cadence === 'semanal') {
    const day = (d.getDay() + 6) % 7; // lunes = 0
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
  }
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** Una rutinaria está "hecha" si se completó dentro del período actual. */
function routineDone(t: Todo): boolean {
  return (
    t.status === 'finalizada' &&
    !!t.last_completed_at &&
    new Date(t.last_completed_at) >= periodStart(new Date(), t.routine_cadence)
  );
}

/**
 * To-do por negocio (066): tablero de 3 columnas con arrastre de
 * tarjetas (kanban). Compartida entre Agenda (dentro del
 * DashboardLayout) y Almacenes (página propia con vuelta al POS).
 */
export function TodosPage() {
  const { user, businessId, role } = useAuth();
  const navigate = useNavigate();

  const biz = (user?.businesses ?? []).find((b) => b.businessId === businessId);
  const isAlm = biz?.productCode === 'almacenes';

  const [todos, setTodos] = React.useState<Todo[]>([]);
  const [members, setMembers] = React.useState<TeamMember[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const [formOpen, setFormOpen] = React.useState(false);
  const [formSubmitting, setFormSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [toDelete, setToDelete] = React.useState<Todo | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  // Arrastre
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [overCol, setOverCol] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    if (!businessId) return;
    const { todos: list, error } = await getTodos(businessId);
    setTodos(list);
    setLoadError(error ?? null);
    setLoading(false);
  }, [businessId]);

  React.useEffect(() => {
    void refresh();
    if (businessId) {
      void getTeamMembers(businessId).then(({ members: m }) => setMembers(m));
    }
  }, [refresh, businessId]);

  const isOwner = role === 'OWNER';
  const myId = user?.id ?? '';

  /** Una tarea asignada solo la mueven su creador y el dueño. */
  const canMove = (t: Todo) =>
    t.assignee_user_id === null || t.created_by === myId || isOwner;

  const byColumn = React.useMemo(() => {
    const map: Record<string, Todo[]> = { pendientes: [], progreso: [], finalizadas: [] };
    for (const t of todos) {
      if (t.is_routine) continue; // las rutinarias viven en su checklist
      if (t.status === 'pendiente') map.pendientes.push(t);
      else if (t.status === 'en_progreso' || t.status === 'revision') map.progreso.push(t);
      else map.finalizadas.push(t);
    }
    return map;
  }, [todos]);

  const routines = React.useMemo(() => todos.filter((t) => t.is_routine), [todos]);

  const handleReview = async (t: Todo, approve: boolean) => {
    setActionError(null);
    const { error } = await reviewTodo(t.id, approve);
    if (error) setActionError(error);
    else void refresh();
  };

  const handleTake = async (t: Todo) => {
    setActionError(null);
    const { error } = await takeTodo(t.id);
    if (error) setActionError(error);
    else void refresh();
  };

  /** Soltar una tarjeta en una columna: la mueve al destino de esa columna. */
  const handleDrop = async (col: (typeof COLUMNS)[number], todoId: string) => {
    setDragId(null);
    setOverCol(null);
    const t = todos.find((x) => x.id === todoId);
    if (!t) return;
    if (t.status === col.statuses[0] || (col.id === 'progreso' && t.status === 'en_progreso')) return;
    if (!canMove(t)) {
      setActionError('Esa tarea está asignada: solo la mueve quien la creó o el dueño.');
      return;
    }
    setActionError(null);
    const { error } = await moveTodo(t.id, col.target);
    if (error) setActionError(error);
    else void refresh();
  };

  /** Tachar/destachar una rutinaria del período actual. */
  const handleToggleRoutine = async (t: Todo) => {
    setActionError(null);
    const { error } = routineDone(t) ? await uncompleteRoutine(t.id) : await completeRoutine(t.id);
    if (error) setActionError(error);
    else void refresh();
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    const { error } = await deleteTodo(toDelete.id);
    setDeleting(false);
    if (error) setActionError(error);
    setToDelete(null);
    void refresh();
  };

  // ---- Formulario nueva tarea ----
  interface FormData {
    title: string;
    description: string;
    assigneeUserId: string | null;
    needsReview: boolean;
    reviewerUserId: string | null;
    isRoutine: boolean;
    cadence: TodoCadence;
  }

  const handleSubmit = async (d: FormData) => {
    if (!businessId) return;
    setFormSubmitting(true);
    setFormError('');
    const { error } = await createTodo(businessId, d);
    setFormSubmitting(false);
    if (error) {
      setFormError(error);
      return;
    }
    setFormOpen(false);
    void refresh();
  };

  const TodoForm = () => {
    const [title, setTitle] = React.useState('');
    const [description, setDescription] = React.useState('');
    const [assignee, setAssignee] = React.useState('');
    const [needsReview, setNeedsReview] = React.useState(false);
    const [reviewer, setReviewer] = React.useState('');
    const [isRoutine, setIsRoutine] = React.useState(false);
    const [cadence, setCadence] = React.useState<TodoCadence>('semanal');

    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit({
            title,
            description,
            assigneeUserId: assignee || null,
            needsReview,
            reviewerUserId: reviewer || null,
            isRoutine,
            cadence,
          });
        }}
        className="space-y-4"
      >
        <Input
          id="todoTitle"
          type="text"
          label="Título"
          placeholder="Ej: Limpiar la vidriera"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <Input
          id="todoDesc"
          type="text"
          label="Detalle (opcional)"
          placeholder="Alguna aclaración…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        <div>
          <label htmlFor="todoAssignee" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--ed-ink)' }}>
            Asignada a
          </label>
          <select
            id="todoAssignee"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            className="w-full rounded-lg px-3 py-2.5 text-sm"
            style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink)' }}
          >
            <option value="">Sin asignar (la toma quien sea)</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name || m.email}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--ed-ink)' }}>
          <input type="checkbox" checked={needsReview} onChange={(e) => setNeedsReview(e.target.checked)} />
          Requiere revisión
        </label>
        {needsReview && (
          <div>
            <label htmlFor="todoReviewer" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--ed-ink)' }}>
              Revisor
            </label>
            <select
              id="todoReviewer"
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
              className="w-full rounded-lg px-3 py-2.5 text-sm"
              style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink)' }}
            >
              <option value="">El jefe (quien la creó / dueño)</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name || m.email}
                </option>
              ))}
            </select>
          </div>
        )}

        <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--ed-ink)' }}>
          <input type="checkbox" checked={isRoutine} onChange={(e) => setIsRoutine(e.target.checked)} />
          Tarea rutinaria
        </label>
        {isRoutine && (
          <div>
            <label htmlFor="todoCadence" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--ed-ink)' }}>
              Frecuencia
            </label>
            <select
              id="todoCadence"
              value={cadence}
              onChange={(e) => setCadence(e.target.value as TodoCadence)}
              className="w-full rounded-lg px-3 py-2.5 text-sm"
              style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink)' }}
            >
              <option value="diaria">Diaria</option>
              <option value="semanal">Semanal</option>
              <option value="mensual">Mensual</option>
            </select>
          </div>
        )}

        {formError && (
          <p className="text-sm" style={{ color: 'var(--color-danger-600, #BE123C)' }}>{formError}</p>
        )}

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={() => setFormOpen(false)}
            className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-semibold transition-colors active:scale-[0.97]"
            style={{ color: 'var(--ed-ink-soft)', background: 'var(--ed-surface-hover)', border: '2px solid var(--ed-hairline)' }}
          >
            Cancelar
          </button>
          <Button type="submit" disabled={formSubmitting} className="flex-1">
            {formSubmitting ? <LoadingSpinner size="sm" /> : 'Crear tarea'}
          </Button>
        </div>
      </form>
    );
  };

  // ---- Tarjeta ----
  const card = (t: Todo, accent?: string) => {
    const movable = canMove(t);
    const isReviewer =
      t.status === 'revision' &&
      (t.reviewer_user_id === myId || t.created_by === myId || isOwner);
    const canDelete = t.created_by === myId || isOwner;
    return (
      <div
        key={t.id}
        draggable
        onDragStart={(e) => {
          setDragId(t.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', t.id);
        }}
        onDragEnd={() => { setDragId(null); setOverCol(null); }}
        className="px-3.5 py-3 rounded-2xl border mb-2 transition-all hover:shadow-md hover:-translate-y-px"
        style={{
          background: 'var(--ed-surface)',
          borderColor: dragId === t.id ? 'var(--color-accent-fill)' : 'var(--ed-hairline)',
          borderLeft: accent ? `3px solid ${accent}` : undefined,
          boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
          opacity: dragId === t.id ? 0.5 : 1,
          cursor: 'grab',
        }}
      >
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
              {t.title}
              {t.is_routine && (
                <span
                  className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide align-middle"
                  style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)' }}
                >
                  {cadenceLabel(t.routine_cadence)}
                </span>
              )}
            </p>
            {t.description && (
              <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>{t.description}</p>
            )}
            <div className="flex items-center gap-2 flex-wrap mt-1">
              {t.assignee_user_id ? (
                <span className="text-[11px] font-medium" style={{ color: 'var(--ed-ink-soft)' }}>
                  👤 {t.assignee_name}
                </span>
              ) : (
                <span className="text-[11px]" style={{ color: 'var(--ed-muted)' }}>Sin asignar</span>
              )}
              {t.status === 'revision' && (
                <span className="text-[11px] font-semibold" style={{ color: '#B45309' }}>
                  En revisión: {t.reviewer_name || 'jefe'}
                </span>
              )}
              {t.needs_review && t.status !== 'revision' && (
                <span className="text-[11px]" style={{ color: '#B45309' }}>
                  Pide revisión ({t.reviewer_name || 'jefe'})
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {t.status === 'revision' && isReviewer ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleReview(t, false)}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors"
                  style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }}
                >
                  Devolver
                </button>
                <button
                  type="button"
                  onClick={() => void handleReview(t, true)}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-white transition-colors"
                  style={{ background: 'var(--color-accent-fill)' }}
                >
                  Aprobar
                </button>
              </>
            ) : t.status === 'finalizada' ? null : (
              <>
                {t.assignee_user_id === null && t.status === 'pendiente' ? (
                  <button
                    type="button"
                    onClick={() => void handleTake(t)}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors"
                    style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink)', border: '1px solid var(--ed-hairline)' }}
                  >
                    Tomar
                  </button>
                ) : null}
              </>
            )}
            {canDelete && (
              <button
                type="button"
                aria-label="Borrar tarea"
                onClick={() => setToDelete(t)}
                className="flex items-center justify-center w-7 h-7 rounded-lg transition-colors"
                style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-muted)', border: '1px solid var(--ed-hairline)' }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ---- Tablero ----
  const board = (
    <div className="max-w-6xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--ed-ink)' }}>Tareas</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ed-muted)' }}>
            Arrastá las tarjetas de columna para moverlas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setFormError(''); setFormOpen(true); }}
          className="flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-semibold text-white transition-all active:scale-[0.97] shrink-0"
          style={{ background: 'var(--color-accent-fill)' }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Nueva tarea
        </button>
      </div>

      {actionError && (
        <div className="text-sm rounded-2xl px-4 py-3 mb-4 border" style={{ background: 'rgba(244,63,94,0.08)', borderColor: 'rgba(244,63,94,0.25)', color: 'var(--color-danger-600, #BE123C)' }}>
          {actionError}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
      ) : loadError ? (
        <div className="text-center py-16 text-sm" style={{ color: 'var(--ed-muted)' }}>{loadError}</div>
      ) : (
        <>
          {/* Rutinas: checklist que se tacha y se resetea por período (arriba) */}
          <div
            className="rounded-3xl border p-3 mb-4"
            style={{ background: 'color-mix(in srgb, var(--ed-surface-hover) 45%, transparent)', borderColor: 'var(--ed-hairline)' }}
          >
            <div className="flex items-center justify-between px-1.5 mb-3">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--ed-ink-soft)' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 2l4 4-4 4" />
                  <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                  <path d="M7 22l-4-4 4-4" />
                  <path d="M21 13v1a4 4 0 0 1-4 4H3" />
                </svg>
                Rutinas
              </p>
              <span
                className="inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full text-[11px] font-bold"
                style={{ background: 'var(--color-accent-fill, #f43f5e)1a', color: 'var(--color-accent-fill, #f43f5e)' }}
              >
                {routines.filter((t) => !routineDone(t)).length}
              </span>
            </div>
            {routines.length === 0 ? (
              <p className="px-1.5 py-6 text-center text-xs" style={{ color: 'var(--ed-muted)' }}>
                Creá una tarea rutinaria y aparece acá.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {routines.map((t) => {
                const done = routineDone(t);
                return (
                  <div
                    key={t.id}
                    className="flex items-center gap-2.5 px-2.5 py-2.5 rounded-2xl border transition-all hover:shadow-sm"
                    style={{ background: 'var(--ed-surface)', borderColor: 'var(--ed-hairline)' }}
                  >
                    <button
                      type="button"
                      onClick={() => void handleToggleRoutine(t)}
                      aria-label={done ? 'Reabrir rutina' : 'Completar rutina'}
                      className="flex items-center justify-center w-6 h-6 rounded-full border-2 shrink-0 transition-all hover:scale-110"
                      style={
                        done
                          ? { background: 'var(--color-accent-fill)', borderColor: 'var(--color-accent-fill)', color: '#fff' }
                          : { borderColor: 'var(--ed-hairline)', color: 'transparent' }
                      }
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                    </button>
                    <div className="flex-1 min-w-0">
                      <p
                        className="text-sm font-medium truncate"
                        style={{
                          color: done ? 'var(--ed-muted)' : 'var(--ed-ink)',
                          textDecoration: done ? 'line-through' : 'none',
                        }}
                      >
                        {t.title}
                      </p>
                      <span
                        className="inline-flex items-center mt-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
                        style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-muted)' }}
                      >
                        {cadenceLabel(t.routine_cadence)}
                      </span>
                    </div>
                    {(t.created_by === myId || isOwner) && (
                      <button
                        type="button"
                        aria-label="Borrar rutina"
                        onClick={() => setToDelete(t)}
                        className="flex items-center justify-center w-6 h-6 rounded-lg shrink-0 transition-colors hover:text-[#BE123C]"
                        style={{ color: 'var(--ed-muted)' }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" />
                        </svg>
                      </button>
                    )}
                  </div>
                );
              })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          {COLUMNS.map((col) => {
            const list = byColumn[col.id];
            return (
              <div
                key={col.id}
                onDragOver={(e) => { e.preventDefault(); setOverCol(col.id); }}
                onDragLeave={() => setOverCol((c) => (c === col.id ? null : c))}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/plain') || dragId;
                  if (id) void handleDrop(col, id);
                }}
                className="rounded-3xl border p-3 transition-colors"
                style={{
                  background: overCol === col.id ? 'var(--ed-surface-hover)' : 'color-mix(in srgb, var(--ed-surface-hover) 45%, transparent)',
                  borderColor: overCol === col.id ? 'var(--color-accent-fill)' : 'var(--ed-hairline)',
                  minHeight: 160,
                }}
              >
                <div className="flex items-center justify-between px-1.5 mb-3">
                  <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--ed-ink-soft)' }}>
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: col.color }} />
                    {col.label}
                  </p>
                  <span
                    className="inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full text-[11px] font-bold"
                    style={{ background: `${col.color}1a`, color: col.color }}
                  >
                    {list.length}
                  </span>
                </div>

                {list.length === 0 ? (
                  <p className="px-1.5 py-6 text-center text-xs" style={{ color: 'var(--ed-muted)' }}>
                    {col.id === 'finalizadas' ? 'Nada terminado todavía.' : 'Soltá una tarjeta acá.'}
                  </p>
                ) : (
                  list.map((t) => card(t, col.color))
                )}
              </div>
            );
          })}
          </div>
        </>
      )}

      {formOpen && (
        <Modal
          shellClassName="fixed inset-0 z-50 flex items-center justify-center px-4"
          backdropClassName="absolute inset-0 bg-black/40 backdrop-blur-sm"
          onBackdropClick={() => setFormOpen(false)}
          panelClassName="relative w-full max-w-lg rounded-3xl border shadow-2xl p-5 sm:p-6 max-h-[90dvh] overflow-y-auto overflow-x-hidden"
          panelStyle={{ background: 'var(--ed-surface)', borderColor: 'var(--ed-hairline)' }}
          testId="todo-form-modal"
          role="dialog"
          ariaModal
          ariaLabelledby="todo-form-title"
        >
          <h3 id="todo-form-title" className="text-lg font-bold mb-5" style={{ color: 'var(--ed-ink)' }}>
            Nueva tarea
          </h3>
          <TodoForm />
        </Modal>
      )}

      {toDelete && (
        <ConfirmDialog
          title="Borrar tarea"
          message={<>Se borra <strong>{toDelete.title}</strong> y no se puede deshacer.</>}
          confirmLabel={deleting ? 'Borrando…' : 'Borrar'}
          onConfirm={() => void handleDelete()}
          onCancel={() => setToDelete(null)}
        />
      )}
    </div>
  );

  if (isAlm) {
    return (
      <div className="min-h-screen p-4 sm:p-6" style={{ background: 'var(--ed-paper)' }}>
        <div className="max-w-6xl mx-auto">
          <button
            type="button"
            onClick={() => navigate('/almacenes')}
            className="flex items-center gap-1.5 text-sm font-medium mb-4"
            style={{ color: 'var(--ed-ink-soft)' }}
          >
            ← Volver al almacén
          </button>
          {board}
        </div>
      </div>
    );
  }

  return (
    <DashboardLayout currentTab="tareas">
      {board}
    </DashboardLayout>
  );
}