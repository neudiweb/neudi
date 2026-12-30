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
  type TodoStatus,
  type TodoCadence,
  getTodos,
  createTodo,
  moveTodo,
  takeTodo,
  reviewTodo,
  completeRoutine,
  deleteTodo,
  cadenceLabel,
} from '@/services/todoService';

const TABS: { id: 'pendientes' | 'progreso' | 'finalizadas'; label: string }[] = [
  { id: 'pendientes', label: 'Pendientes' },
  { id: 'progreso', label: 'En progreso · Revisión' },
  { id: 'finalizadas', label: 'Finalizadas' },
];

const ORDER: TodoStatus[] = ['pendiente', 'en_progreso', 'finalizada'];

function initialsOf(name: string): string {
  return (
    name
      .split(' ')
      .map((w) => w.charAt(0))
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?'
  );
}

/**
 * To-do por negocio (066). Compartida entre Agenda (dentro del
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
  const [tab, setTab] = React.useState<'pendientes' | 'progreso' | 'finalizadas'>('pendientes');

  const [formOpen, setFormOpen] = React.useState(false);
  const [formSubmitting, setFormSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [toDelete, setToDelete] = React.useState<Todo | null>(null);
  const [deleting, setDeleting] = React.useState(false);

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

  const visible = React.useMemo(() => {
    if (tab === 'pendientes') return todos.filter((t) => t.status === 'pendiente');
    if (tab === 'progreso')
      return todos.filter((t) => t.status === 'en_progreso' || t.status === 'revision');
    return todos.filter((t) => t.status === 'finalizada');
  }, [todos, tab]);

  const routines = visible.filter((t) => t.is_routine);
  const normal = visible.filter((t) => !t.is_routine);

  const handleMove = async (t: Todo, dir: 1 | -1) => {
    const idx = ORDER.indexOf(t.status === 'revision' ? 'en_progreso' : t.status);
    const next = ORDER[Math.min(Math.max(idx + dir, 0), ORDER.length - 1)];
    if (next === t.status) return;
    setActionError(null);
    const { error } = await moveTodo(t.id, next);
    if (error) setActionError(error);
    else void refresh();
  };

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

  const handleCompleteRoutine = async (t: Todo) => {
    setActionError(null);
    const { error } = await completeRoutine(t.id);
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
  const TodoForm = ({ onSubmit }: { onSubmit: (d: FormData) => void }) => {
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
          onSubmit({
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
          <input
            type="checkbox"
            checked={needsReview}
            onChange={(e) => setNeedsReview(e.target.checked)}
          />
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

  // ---- Tarjeta ----
  const card = (t: Todo) => {
    const movable = canMove(t);
    const isReviewer =
      t.status === 'revision' &&
      (t.reviewer_user_id === myId || t.created_by === myId || isOwner);
    const canDelete = t.created_by === myId || isOwner;
    return (
      <div
        key={t.id}
        className="px-4 py-3"
        style={{ borderTop: '1px solid var(--ed-hairline)' }}
      >
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
              {t.title}
              {t.is_routine && (
                <span
                  className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide align-middle"
                  style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)' }}
                >
                  Rutinaria · {cadenceLabel(t.routine_cadence)}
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
              {t.needs_review && (
                <span className="text-[11px]" style={{ color: '#B45309' }}>
                  Revisión: {t.reviewer_name || 'jefe'}
                </span>
              )}
              <span className="text-[11px]" style={{ color: 'var(--ed-muted)' }}>
                por {t.created_by_name}
              </span>
            </div>
          </div>

          {/* Acciones */}
          <div className="flex items-center gap-1.5 shrink-0">
            {t.status === 'revision' && isReviewer ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleReview(t, false)}
                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition-colors"
                  style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }}
                >
                  Devolver
                </button>
                <button
                  type="button"
                  onClick={() => void handleReview(t, true)}
                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-white transition-colors"
                  style={{ background: 'var(--color-accent-fill)' }}
                >
                  Aprobar
                </button>
              </>
            ) : t.status === 'finalizada' ? null : (
              <>
                {t.is_routine ? (
                  <button
                    type="button"
                    onClick={() => void handleCompleteRoutine(t)}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-white transition-colors"
                    style={{ background: 'var(--color-accent-fill)' }}
                  >
                    Completar
                  </button>
                ) : t.assignee_user_id === null && t.status === 'pendiente' ? (
                  <button
                    type="button"
                    onClick={() => void handleTake(t)}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition-colors"
                    style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink)', border: '1px solid var(--ed-hairline)' }}
                  >
                    Tomar
                  </button>
                ) : null}
                {movable && (
                  <>
                    <button
                      type="button"
                      aria-label="Mover antes"
                      title={movable ? undefined : 'Solo quien la creó o el dueño'}
                      onClick={() => void handleMove(t, -1)}
                      className="flex items-center justify-center w-8 h-8 rounded-xl transition-colors"
                      style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }}
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      aria-label="Mover después"
                      onClick={() => void handleMove(t, 1)}
                      className="flex items-center justify-center w-8 h-8 rounded-xl transition-colors"
                      style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }}
                    >
                      →
                    </button>
                  </>
                )}
              </>
            )}
            {canDelete && (
              <button
                type="button"
                aria-label="Borrar tarea"
                onClick={() => setToDelete(t)}
                className="flex items-center justify-center w-8 h-8 rounded-xl transition-colors"
                style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-muted)', border: '1px solid var(--ed-hairline)' }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const content = (
    <div className="max-w-3xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--ed-ink)' }}>Tareas</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ed-muted)' }}>
            Lo pendiente del negocio, en tres pasos.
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

      {/* Solapas */}
      <div className="flex items-center gap-1.5 mb-5 overflow-x-auto">
        {TABS.map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setTab(tb.id)}
            className="px-3.5 py-2 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors"
            style={
              tab === tb.id
                ? { background: 'var(--color-accent-fill)', color: '#fff' }
                : { background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }
            }
          >
            {tb.label}
          </button>
        ))}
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
        <div className="space-y-5">
          {tab === 'pendientes' && routines.length > 0 && (
            <div>
              <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--ed-muted)' }}>
                Tareas rutinarias
              </p>
              <div className="rounded-3xl border overflow-hidden" style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}>
                {routines.map(card)}
              </div>
            </div>
          )}
          <div>
            {tab === 'pendientes' && routines.length > 0 && (
              <p className="text-xs font-bold uppercase tracking-wider mb-2 mt-4" style={{ color: 'var(--ed-muted)' }}>
                Pendientes
              </p>
            )}
            <div className="rounded-3xl border overflow-hidden" style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}>
              {normal.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm" style={{ color: 'var(--ed-muted)' }}>
                  Nada por acá. 🎉
                </p>
              ) : (
                normal.map(card)
              )}
            </div>
          </div>
        </div>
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
          <TodoForm onSubmit={(d) => void handleSubmit(d)} />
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
    // Almacenes: página propia con vuelta al POS.
    return (
      <div className="min-h-screen p-4 sm:p-6" style={{ background: 'var(--ed-paper)' }}>
        <div className="max-w-3xl mx-auto">
          <button
            type="button"
            onClick={() => navigate('/almacenes')}
            className="flex items-center gap-1.5 text-sm font-medium mb-4"
            style={{ color: 'var(--ed-ink-soft)' }}
          >
            ← Volver al almacén
          </button>
          {content}
        </div>
      </div>
    );
  }

  return (
    <DashboardLayout currentTab="tareas">
      {content}
    </DashboardLayout>
  );
}