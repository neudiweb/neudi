/// <reference lib="webworker" />
// Service worker de Neudi (estrategia injectManifest de vite-plugin-pwa).
// Además del precache, maneja web push (evento `push`) y los clicks en las
// notificaciones. El envío lo hace la Edge Function send-push (ver plan.md).

import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import { ExpirationPlugin } from 'workbox-expiration'
import { NetworkFirst } from 'workbox-strategies'

declare let self: ServiceWorkerGlobalScope

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
clientsClaim()
self.skipWaiting()

interface PushPayload {
  title?: string
  body?: string
  url?: string
  tag?: string
}

self.addEventListener('push', (event) => {
  let data: PushPayload = {}
  try {
    data = event.data?.json() ?? {}
  } catch {
    // Payload sin JSON: mostramos la notificación genérica.
  }

  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Neudi', {
      body: data.body ?? '',
      icon: '/neudi/pwa-192x192.png',
      badge: '/neudi/pwa-192x192.png',
      tag: data.tag ?? 'neudi',
      data: { url: data.url ?? '/neudi/dashboard/agenda' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url =
    (event.notification.data as { url?: string } | undefined)?.url ??
    '/neudi/dashboard/agenda'

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      for (const client of allClients) {
        if ('focus' in client) {
          await client.focus()
          if ('navigate' in client) {
            await (client as WindowClient).navigate(url)
          }
          return
        }
      }
      await self.clients.openWindow(url)
    })(),
  )
})

// Cache de la API de Supabase: network-first con expiración (equivalente al
// runtimeCaching que usaba la estrategia generateSW).
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.hostname !== 'xqywzrdxqxawrpkwfpgw.supabase.co') return

  event.respondWith(
    new NetworkFirst({
      cacheName: 'supabase-cache',
      networkTimeoutSeconds: 3,
      plugins: [
        new ExpirationPlugin({
          maxEntries: 50,
          maxAgeSeconds: 60 * 60 * 24,
        }),
      ],
    }).handle(event),
  )
})