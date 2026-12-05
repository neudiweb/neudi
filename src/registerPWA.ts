export function registerPWA (): void {
  if (import.meta.env.DEV) return

  if ('serviceWorker' in navigator) {
    // Con la estrategia injectManifest el plugin ya no inyecta el registro
    // automático; lo hacemos a mano apuntando al sw.ts compilado.
    navigator.serviceWorker.register('/neudi/sw.js').then((registration) => {
      console.log('Neudi: Service Worker registrado', registration.scope)

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        console.log('Neudi: nueva versión activada — recargando...')
        window.location.reload()
      })
    }).catch((error) => {
      console.log('Neudi: Service Worker no registrado', error)
    })
  }
}