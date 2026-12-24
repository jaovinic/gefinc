import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const HTML = readFileSync(join(__dirname, 'index.html'), 'utf8');
const TIMEOUT_MS = 15_000;

/** Monta o `index.html` real no documento do teste e executa os scripts embutidos, sem o Angular. */
function boot() {
  const parsed = new DOMParser().parseFromString(HTML, 'text/html');
  document.body.innerHTML = parsed.body.innerHTML;
  for (const script of Array.from(parsed.querySelectorAll('script:not([src])'))) {
    new Function(script.textContent ?? '')();
  }
}

const loading = () => document.querySelector<HTMLElement>('gef-root #gef-boot-loading');
const fallback = () => document.querySelector<HTMLElement>('gef-root #gef-boot-fallback');

/** Mensagens que a pessoa vê na orientação, com o papel ARIA e a cor de cada uma. */
const messages = () =>
  Array.from(fallback()?.querySelectorAll('p') ?? [])
    .filter((p) => !p.hidden)
    .map((p) => ({ text: p.textContent?.trim(), role: p.getAttribute('role'), danger: p.classList.contains('text-gefinc-danger') }));

const SLOW = { text: 'Está demorando mais que o normal.', role: 'status', danger: false };
const FAILED = { text: 'Não foi possível abrir o GEFINC.', role: 'alert', danger: true };

/** Simula a falha de carregamento de um recurso: o evento `error` do elemento não borbulha. */
function failResource(tag: 'script' | 'img', src: string) {
  const element = document.createElement(tag);
  element.setAttribute('src', src);
  document.body.appendChild(element);
  element.dispatchEvent(new Event('error'));
}

describe('index.html: carregamento e orientação antes do Angular', () => {
  const listeners: [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][] = [];

  beforeEach(() => {
    jest.useFakeTimers();
    const add = window.addEventListener.bind(window);
    jest.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      listeners.push([type, listener, options]);
      add(type, listener, options);
    });
  });

  afterEach(() => {
    for (const [type, listener, options] of listeners.splice(0)) {
      window.removeEventListener(type, listener, options);
    }
    jest.restoreAllMocks();
    jest.useRealTimers();
    document.body.innerHTML = '';
  });

  it('mostra o carregamento dentro de gef-root e mantém a orientação oculta', () => {
    boot();

    expect(loading()?.getAttribute('role')).toBe('status');
    expect(loading()?.textContent).toContain('Carregando…');
    expect(loading()?.hidden).toBe(false);
    expect(fallback()?.hidden).toBe(true);
  });

  it('a orientação oferece recarregar e abrir a versão para celular', () => {
    boot();

    expect(fallback()?.querySelector('button')?.textContent?.trim()).toBe('Recarregar');
    const link = fallback()?.querySelector('a');
    expect(link?.textContent?.trim()).toBe('Abrir versão para celular');
    expect(link?.getAttribute('href')).toBe('https://m.gefinc.tech');
  });

  it('erro em um script do app troca o carregamento pela orientação', () => {
    boot();

    failResource('script', '/main-ABC.js');

    expect(fallback()?.hidden).toBe(false);
    expect(loading()?.hidden).toBe(true);
  });

  it('erro em um script do app informa a falha como alerta', () => {
    boot();

    failResource('script', '/main-ABC.js');

    expect(messages()).toEqual([FAILED]);
  });

  it('passado o tempo limite informa a demora, sem tratar como erro', () => {
    boot();

    jest.advanceTimersByTime(TIMEOUT_MS);

    expect(messages()).toEqual([SLOW]);
  });

  it('erro depois do tempo limite troca a demora pela falha e esconde o carregamento', () => {
    boot();
    jest.advanceTimersByTime(TIMEOUT_MS);

    failResource('script', '/chunk-XYZ.js');

    expect(messages()).toEqual([FAILED]);
    expect(loading()?.hidden).toBe(true);
  });

  it('o tempo limite depois do erro mantém a mensagem de falha', () => {
    boot();
    failResource('script', '/main-ABC.js');

    jest.advanceTimersByTime(TIMEOUT_MS);

    expect(messages()).toEqual([FAILED]);
  });

  it('erro em script de terceiro (bloqueador de anúncios) não mostra a orientação', () => {
    boot();

    failResource('script', 'https://static.cloudflareinsights.com/beacon.min.js');

    expect(fallback()?.hidden).toBe(true);
  });

  it('erro de imagem não mostra a orientação', () => {
    boot();

    failResource('img', '/favicon.svg');

    expect(fallback()?.hidden).toBe(true);
  });

  it('passado o tempo limite mostra a orientação sem esconder o carregamento', () => {
    boot();

    jest.advanceTimersByTime(TIMEOUT_MS - 1);
    expect(fallback()?.hidden).toBe(true);
    jest.advanceTimersByTime(1);

    expect(fallback()?.hidden).toBe(false);
    expect(loading()?.hidden).toBe(false);
  });

  it('depois que o Angular substitui o conteúdo, o tempo limite não faz nada', () => {
    boot();
    (document.querySelector('gef-root') as HTMLElement).textContent = 'app';

    expect(() => jest.advanceTimersByTime(TIMEOUT_MS)).not.toThrow();
    expect(document.querySelector('gef-root')?.textContent).toBe('app');
  });
});
