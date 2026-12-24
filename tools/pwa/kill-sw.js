// Desativação do service worker do PWA (fica fora do build). Uso: copiar sobre
// `apps/mobile-app/public/gefinc-sw.js`, pôr `serviceWorker: false` em `environment.prod.ts` e publicar.
// Só remove o registro e os caches de arquivos; não toca em localStorage nem IndexedDB (sessão, cópia e fila).
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('ngsw:')) {
          await caches.delete(key);
        }
      }
      await self.registration.unregister();
    })(),
  ),
);
