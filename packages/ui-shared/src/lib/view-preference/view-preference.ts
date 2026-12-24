const COOKIE_NAME = 'gefinc_view';
const COOKIE_VALUE = 'desktop';
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const PRODUCTION_ROOT_DOMAIN = 'gefinc.tech';

export interface ViewWindow {
  location: Pick<Location, 'href' | 'hostname' | 'protocol'>;
  history: Pick<History, 'replaceState'>;
}

function cookieAttributes(win: ViewWindow, maxAge: number): string {
  const parts = [`Path=/`, `Max-Age=${maxAge}`, 'SameSite=Lax'];
  const host = win.location.hostname;
  if (host === PRODUCTION_ROOT_DOMAIN || host.endsWith(`.${PRODUCTION_ROOT_DOMAIN}`)) {
    parts.push(`Domain=.${PRODUCTION_ROOT_DOMAIN}`);
  }
  if (win.location.protocol === 'https:') {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function stripViewParam(win: ViewWindow): void {
  const url = new URL(win.location.href);
  if (!url.searchParams.has('view')) {
    return;
  }
  url.searchParams.delete('view');
  const clean = `${url.pathname}${url.search}${url.hash}`;
  win.history.replaceState(null, '', clean);
}

/**
 * Lê o parâmetro `view` da URL no bootstrap do web-app:
 * - `view=desktop`: grava o cookie `gefinc_view=desktop` (30 dias) e limpa o parâmetro da URL.
 * - `view=mobile`: expira o cookie `gefinc_view` e limpa o parâmetro da URL.
 * - Outros valores: ignorados.
 */
export function applyViewPreference(doc: Pick<Document, 'cookie'> = document, win: ViewWindow = window): void {
  const view = new URL(win.location.href).searchParams.get('view');
  if (view === COOKIE_VALUE) {
    setDesktopViewPreference(doc, win);
    stripViewParam(win);
  } else if (view === 'mobile') {
    clearDesktopViewPreference(doc, win);
    stripViewParam(win);
  }
}

/**
 * Grava o cookie `gefinc_view=desktop` (30 dias). O app móvel o grava já no clique em "Versão Desktop", para a
 * borda não redirecionar de volta o que o web-app pede depois da primeira página.
 */
export function setDesktopViewPreference(doc: Pick<Document, 'cookie'> = document, win: ViewWindow = window): void {
  doc.cookie = `${COOKIE_NAME}=${COOKIE_VALUE}; ${cookieAttributes(win, COOKIE_MAX_AGE_SECONDS)}`;
}

/** Indica se a preferência explícita pela versão desktop (`gefinc_view=desktop`) está ativa nos cookies. */
export function hasDesktopViewPreference(doc: Pick<Document, 'cookie'> = document): boolean {
  if (!doc.cookie) {
    return false;
  }
  return doc.cookie.split(';').some((entry) => entry.trim() === `${COOKIE_NAME}=${COOKIE_VALUE}`);
}

/** Remove o cookie `gefinc_view`, permitindo retornar ao redirecionamento mobile automático. */
export function clearDesktopViewPreference(doc: Pick<Document, 'cookie'> = document, win: ViewWindow = window): void {
  doc.cookie = `${COOKIE_NAME}=; ${cookieAttributes(win, 0)}`;
}
