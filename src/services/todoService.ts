import { supabase } from '@/lib/supabase';

export type TodoStatus = 'pendiente' | 'en_progreso' | 'revision' | 'finalizada';
export type TodoCadence = 'diaria' | 'semanal' | 'mensual';

export interface Todo {
  id: string;
  title: string;
  description: string;
  assignee_user_id: string | null;
  assignee_name: string | null;
  needs_review: boolean;
  reviewer_user_id: string | null;
  reviewer_name: string | null;
  status: TodoStatus;
  is_routine: boolean;
  routine_cadence: TodoCadence;
  last_completed_at: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

const STATUS_LABELS: Record<TodoStatus, string> = {
  pendiente: 'Pendiente',
  en_progreso: 'En progreso',
  revision: 'En revisión',
  finalizada: 'Finalizada',
};

export function todoStatusLabel(s: TodoStatus): string {
  return STATUS_LABELS[s] ?? s;
}

const CADENCE_LABELS: Record<TodoCadence, string> = {
  diaria: 'Diaria',
  semanal: 'Semanal',
  mensual: 'Mensual',
};

export function cadenceLabel(c: TodoCadence): string {
  return CADENCE_LABELS[c] ?? c;
}

function mapRpcError(message: string | undefined): string {
  switch (message) {
    case 'NOT_MEMBER':
      return 'No sos miembro de este negocio.';
    case 'EMPTY_TITLE':
      return 'Escribí un título para la tarea.';
    case 'NOT_FOUND':
      return 'Esa tarea ya no existe.';
    case 'NOT_ALLOWED':
      return 'Esa tarea está asignada: solo la mueve quien la creó o el dueño.';
    case 'ALREADY_TAKEN':
      return 'Alguien ya tomó esa tarea.';
    case 'NOT_REVIEWER':
      return 'Solo el revisor puede aprobar o devolver.';
    case 'NOT_IN_REVIEW':
      return 'Esa tarea no está en revisión.';
    case 'NOT_ROUTINE':
      return 'Esa tarea no es rutinaria.';
    case 'ALREADY_DONE':
      return 'Esa tarea rutinaria ya está completa.';
    default:
      return 'No se pudo completar la operación. Intentá de nuevo.';
  }
}

export async function getTodos(businessId: string): Promise<{ todos: Todo[]; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_todos', { p_business_id: businessId });
  if (error) return { todos: [], error: mapRpcError(error.message) };
  return { todos: (data as Todo[]) ?? [] };
}

export async function createTodo(
  businessId: string,
  opts: {
    title: string;
    description?: string;
    assigneeUserId?: string | null;
    needsReview?: boolean;
    reviewerUserId?: string | null;
    isRoutine?: boolean;
    cadence?: TodoCadence;
  }
): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('create_todo', {
    p_business_id: businessId,
    p_title: opts.title.trim(),
    p_description: opts.description?.trim() ?? '',
    p_assignee_user_id: opts.assigneeUserId ?? null,
    p_needs_review: opts.needsReview ?? false,
    p_reviewer_user_id: opts.needsReview ? (opts.reviewerUserId ?? null) : null,
    p_is_routine: opts.isRoutine ?? false,
    p_cadence: opts.cadence ?? 'semanal',
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

export async function moveTodo(todoId: string, status: TodoStatus): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('move_todo', {
    p_todo_id: todoId,
    p_status: status,
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

/** Tomar una tarea abierta (sin asignar). */
export async function takeTodo(todoId: string): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('take_todo', { p_todo_id: todoId });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

/** Aprobar (→ finalizada) o devolver (→ en progreso) una tarea en revisión. */
export async function reviewTodo(todoId: string, approve: boolean): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('review_todo', {
    p_todo_id: todoId,
    p_approve: approve,
  });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

/** Completar una rutinaria del período actual (se tacha). */
export async function completeRoutine(todoId: string): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('complete_routine', { p_todo_id: todoId });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

/** Reabrir una rutinaria del período actual. */
export async function uncompleteRoutine(todoId: string): Promise<{ error?: string }> {
  const { error } = await (supabase as any).rpc('uncomplete_routine', { p_todo_id: todoId });
  if (error) return { error: mapRpcError(error.message) };
  return {};
}

export async function deleteTodo(todoId: string): Promise<{ error?: string }> {
  const { error } = await (supabase as any)
    .from('todos')
    .delete()
    .eq('id', todoId);
  if (error) return { error: mapRpcError(error.message) };
  return {};
}