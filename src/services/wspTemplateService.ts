import { supabase } from '@/lib/supabase';

/**
 * Plantillas de mensajes de WhatsApp por negocio (migración 046).
 * Cada plantilla vive en wsp_templates (business_id + template_key).
 * Si el negocio no tiene fila para una clave, se usa el DEFAULT de acá.
 * Las claves futuras (gracias, reseña, cancelación…) se agregan acá sin
 * tocar la DB: el check-free template_key acepta cualquier clave nueva.
 */

export interface WspTemplateDef {
  key: string;
  label: string;
  hint: string;
  /** Variables disponibles: se listan en la config y se interpolan al enviar. */
  vars: string[];
  defaultMessage: string;
}

export const WSP_TEMPLATE_DEFS: WspTemplateDef[] = [
  {
    key: 'birthday',
    label: 'Cumpleaños',
    hint: 'Saludo que abre el botón WhatsApp de la campanita de Agenda.',
    vars: ['{nombre}', '{negocio}'],
    defaultMessage: '¡Feliz cumpleaños, {nombre}! 🎉',
  },
  {
    key: 'appointment_reminder',
    label: 'Recordatorio de turno',
    hint: 'Mensaje que se envía al recordar/reconfirmar un turno.',
    vars: ['{nombre}', '{fecha}', '{hora}', '{servicios}', '{negocio}'],
    defaultMessage:
      'Hola {nombre}, recordá que el día {fecha} a las {hora} tenés turno para: {servicios}. ¡Te esperamos!',
  },
  {
    key: 'subscription_expiring',
    label: 'Suscripción por vencer',
    hint: 'Mensaje del botón de WhatsApp de una suscripción (avisar que se vence).',
    vars: ['{nombre}', '{servicio}', '{fecha}', '{negocio}'],
    defaultMessage:
      'Hola {nombre}! Te avisamos desde {negocio}: tu suscripción a {servicio} vence el {fecha}. Escribinos para renovar 🙌',
  },
];

export function wspTemplateDef(key: string): WspTemplateDef {
  return WSP_TEMPLATE_DEFS.find((d) => d.key === key) ?? WSP_TEMPLATE_DEFS[0];
}

/** Overrides del negocio en memoria (los carga AgendaPage al montar). */
let overrides: Map<string, string> | null = null;
let loadedFor: string | null = null;
/** Nombre del negocio para la variable {negocio} (lo setea AgendaPage). */
let bizName = '';

export function setWspBizName(name: string): void {
  bizName = name;
}

export async function loadWspOverrides(businessId: string): Promise<void> {
  if (loadedFor === businessId && overrides) return;
  try {
    const { data } = await (supabase as any)
      .from('wsp_templates')
      .select('template_key, message')
      .eq('business_id', businessId);
    const map = new Map<string, string>();
    for (const row of data ?? []) {
      const r = row as { template_key: string; message: string };
      map.set(r.template_key, r.message ?? '');
    }
    overrides = map;
    loadedFor = businessId;
  } catch (e) {
    console.error('Error cargando plantillas WhatsApp:', e);
    overrides = new Map();
    loadedFor = businessId;
  }
}

/** Invalida el override en memoria (tras guardar desde Configuración). */
export function invalidateWspOverrides(): void {
  overrides = null;
  loadedFor = null;
}

function renderTemplate(message: string, vars: Record<string, string>): string {
  return message.replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? `{${name}}`);
}

/** Mensaje final para un link wa.me (usa la plantilla del negocio o el default). */
export function wspMessage(key: string, vars: Record<string, string>): string {
  const custom = overrides?.get(key)?.trim();
  const template = custom || wspTemplateDef(key).defaultMessage;
  return renderTemplate(template, { negocio: bizName, ...vars });
}

/** Config: texto guardado del negocio (o el default si no tiene fila). */
export async function getWspTemplate(businessId: string, key: string): Promise<string> {
  const { data } = await (supabase as any)
    .from('wsp_templates')
    .select('message')
    .eq('business_id', businessId)
    .eq('template_key', key)
    .maybeSingle();
  const msg = (data as { message: string } | null)?.message;
  return msg != null ? msg : wspTemplateDef(key).defaultMessage;
}

/** Guarda una plantilla. Texto vacío → borra la fila (vuelve al default). */
export async function saveWspTemplate(businessId: string, key: string, message: string): Promise<void> {
  const trimmed = message.trim();
  if (!trimmed) {
    await (supabase as any)
      .from('wsp_templates')
      .delete()
      .eq('business_id', businessId)
      .eq('template_key', key);
    return;
  }
  await (supabase as any)
    .from('wsp_templates')
    .upsert({ business_id: businessId, template_key: key, message: trimmed }, { onConflict: 'business_id,template_key' });
}