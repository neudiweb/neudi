import { supabase } from '@/lib/supabase';

/**
 * Web push del PWA: permiso, suscripción del dispositivo y limpieza.
 * La entrega la hace la Edge Function send-push; acá sólo administramos
 * la suscripción del navegador y su fila en push_subscriptions.
 */

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

/** Clave de localStorage que recuerda que este dispositivo optó por avisos. */
export const PUSH_ENABLED_KEY = 'neudi-push-enabled';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/**
 * En iOS el web push sólo funciona con la PWA instalada en la pantalla de
 * inicio (iOS >= 16.4). Detectamos iOS sin instalar para mostrar el hint.
 */
export function isIosNotInstalled(): boolean {
  const isIos =
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

export async function getPushPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

/**
 * Pide permiso (si falta), suscribe el dispositivo y guarda/actualiza la
 * fila en push_subscriptions con el negocio activo. Idempotente: si ya hay
 * suscripción, la reutiliza y sólo re-apunta el negocio.
 */
export async function enablePushOnDevice(
  businessId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isPushSupported()) return { ok: false, error: 'unsupported' };
  if (!VAPID_PUBLIC_KEY) return { ok: false, error: 'missing_key' };

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, error: permission === 'denied' ? 'denied' : 'not_granted' };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }

    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { ok: false, error: 'subscribe_failed' };
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) return { ok: false, error: 'not_authenticated' };

    const { error } = await (supabase.from('push_subscriptions') as any).upsert(
      {
        business_id: businessId,
        user_id: userData.user.id,
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        last_error_at: null,
      },
      { onConflict: 'endpoint' },
    );
    if (error) return { ok: false, error: error.message };

    localStorage.setItem(PUSH_ENABLED_KEY, 'true');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Desuscribe el dispositivo y borra su fila. No toca el permiso del navegador. */
export async function disablePushOnDevice(): Promise<void> {
  localStorage.removeItem(PUSH_ENABLED_KEY);
  if (!isPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      await (supabase.from('push_subscriptions') as any).delete().eq('endpoint', endpoint);
    }
  } catch (e) {
    console.error('Neudi: error desuscionando push', e);
  }
}

/**
 * Si el dispositivo ya había activado avisos, re-sincroniza la suscripción
 * con el negocio activo (los endpoints expiran y el negocio puede cambiar).
 * Se llama al entrar al dashboard; es un no-op si nunca se activó.
 */
export async function syncPushIfEnabled(businessId: string): Promise<void> {
  if (localStorage.getItem(PUSH_ENABLED_KEY) !== 'true') return;
  if (!isPushSupported()) return;
  if (Notification.permission !== 'granted') return;
  const result = await enablePushOnDevice(businessId);
  if (!result.ok) {
    console.log('Neudi: no se pudo re-sincronizar push', result.error);
  }
}