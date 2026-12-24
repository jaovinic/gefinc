// Service worker do PWA: o `ngsw-worker.js` do Angular atrás de um filtro.
// O worker do Angular intercepta também o que não guarda e, quando a rede falha, devolve um 504 inventado. O app
// reconhece a falta de conexão pelo status 0, então a API e as outras origens precisam ficar fora do worker.
// Este ouvinte tem de ser registrado antes do `importScripts`, para rodar antes do ouvinte do Angular.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    event.stopImmediatePropagation(); // o navegador trata: falha de rede continua status 0 e nada vai ao cache
  }
});

importScripts('./ngsw-worker.js');
