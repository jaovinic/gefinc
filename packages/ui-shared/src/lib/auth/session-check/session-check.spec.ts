import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SessionService } from '../../api';
import { API, configureAuthTesting } from '../testing/auth-testing';
import { SessionCheck } from './session-check';

const REFRESH = `${API}/auth/refresh`;

describe('SessionCheck', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  function setup(error: unknown, retorno?: string | string[]) {
    const ctx = configureAuthTesting();
    const session = TestBed.inject(SessionService);
    session.restoreError.set(error);
    const fixture = TestBed.createComponent(SessionCheck);
    fixture.componentRef.setInput('retorno', retorno);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const button = () => el.querySelector('gef-error button') as HTMLButtonElement;
    const settle = async () => {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    };
    return { ...ctx, session, fixture, el, button, settle };
  }

  const semRede = { status: 0 };
  const variante = (el: HTMLElement) => el.querySelector('gef-error [data-variant]')?.getAttribute('data-variant');

  it('sem rede: mostra o aviso "Sem conexão" e que a sessão foi mantida', () => {
    const { el } = setup(semRede);

    expect(variante(el)).toBe('offline');
    expect(el.textContent).toContain('Não foi possível verificar sua sessão');
    expect(el.textContent).toContain('Sem conexão');
    expect(el.textContent).toContain('Sua sessão foi mantida.');
  });

  it('erro do servidor: usa a variante de erro', () => {
    const { el } = setup({ status: 500 });

    expect(variante(el)).toBe('error');
    expect(el.textContent).toContain('O servidor não respondeu.');
  });

  it('não repete o título na mensagem do erro', () => {
    const { el } = setup({ status: 500 });

    expect(el.querySelector('gef-error')?.textContent).not.toContain('Não foi possível verificar sua sessão');
  });

  it('durante a nova tentativa mostra "Tentando…", mantém o foco e ignora cliques; depois volta ao normal', async () => {
    const { http, button, settle, fixture } = setup(semRede);
    button().focus();

    button().click();
    fixture.detectChanges();

    expect(button().textContent?.trim()).toBe('Tentando…');
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().getAttribute('aria-disabled')).toBe('true');
    // `disabled` tiraria o foco do botão no navegador.
    expect(button().disabled).toBe(false);
    expect(document.activeElement).toBe(button());

    button().click();
    http.expectOne(REFRESH).flush({}, { status: 502, statusText: 'Bad Gateway' });
    await settle();

    expect(button().textContent?.trim()).toBe('Tentar novamente');
    expect(button().getAttribute('aria-busy')).toBeNull();
    expect(button().getAttribute('aria-disabled')).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('manutenção: mostra a mensagem do servidor', () => {
    const { el } = setup({ status: 503, error: { code: 'MAINTENANCE', detail: 'Voltamos às 22h.' } });

    expect(variante(el)).toBe('error');
    expect(el.textContent).toContain('Voltamos às 22h.');
  });

  it('"Tentar novamente" renova a sessão e volta à tela pedida', async () => {
    const { http, button, settle, navigateByUrl } = setup(semRede, '/transactions?month=2026-11');

    button().click();
    http.expectOne(REFRESH).flush({ accessToken: 'novo', expiresIn: 900 });
    await settle();

    expect(navigateByUrl).toHaveBeenCalledWith('/transactions?month=2026-11', { replaceUrl: true });
  });

  it('com a navegação pendente o aviso não muda; se ela falhar, o botão volta a funcionar', async () => {
    const { http, button, settle, el, navigateByUrl, fixture } = setup(semRede, '/transactions');
    let falhar!: (erro: Error) => void;
    navigateByUrl.mockReturnValueOnce(new Promise<boolean>((_, reject) => (falhar = reject)));
    const aviso = () => el.querySelector('gef-error p.text-body-base')?.textContent?.trim();
    // Chamada direta, e não pelo clique, para o teste receber a rejeição da navegação.
    const tentativa = (fixture.componentInstance as unknown as { retry(): Promise<void> }).retry();
    const rejeitada = expect(tentativa).rejects.toThrow('falhou');

    http.expectOne(REFRESH).flush({ accessToken: 'novo', expiresIn: 900 });
    await settle();

    expect(navigateByUrl).toHaveBeenCalled();
    expect(variante(el)).toBe('offline');
    expect(aviso()).toBe('Verifique sua internet e tente de novo.');
    expect(button().textContent?.trim()).toBe('Tentando…');

    falhar(new Error('falhou'));
    await rejeitada;
    await settle();

    expect(button().textContent?.trim()).toBe('Tentar novamente');
    expect(button().getAttribute('aria-disabled')).toBeNull();
    // O token já foi obtido: o novo clique só repete a navegação, sem outra renovação.
    button().click();
    await settle();
    expect(navigateByUrl).toHaveBeenCalledTimes(2);
  });

  it('a volta da conexão tenta de novo sozinha', async () => {
    const { http, settle, navigateByUrl } = setup(semRede, '/transactions');

    window.dispatchEvent(new Event('online'));
    http.expectOne(REFRESH).flush({ accessToken: 'novo', expiresIn: 900 });
    await settle();

    expect(navigateByUrl).toHaveBeenCalledWith('/transactions', { replaceUrl: true });
  });

  it('sessão recusada na nova tentativa: segue ao destino, onde o guard leva ao login', async () => {
    const { http, button, settle, navigateByUrl, session } = setup(semRede, '/transactions');

    button().click();
    http.expectOne(REFRESH).flush({}, { status: 401, statusText: 'Unauthorized' });
    await settle();

    expect(session.authenticated()).toBe(false);
    expect(session.restoreError()).toBeNull();
    expect(navigateByUrl).toHaveBeenCalledWith('/transactions', { replaceUrl: true });
  });

  it('continua sem resposta: permanece no aviso', async () => {
    const { http, button, settle, navigateByUrl, el } = setup(semRede, '/transactions');

    button().click();
    http.expectOne(REFRESH).flush({}, { status: 502, statusText: 'Bad Gateway' });
    await settle();

    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(variante(el)).toBe('error');
  });

  it('cliques repetidos fazem uma só chamada', async () => {
    const { http, button, settle } = setup(semRede);

    button().click();
    button().click();
    window.dispatchEvent(new Event('online'));

    http.expectOne(REFRESH).flush({ accessToken: 'novo', expiresIn: 900 });
    await settle();
  });

  it.each(['https://exemplo.com/x', '//exemplo.com', '/session-check?retorno=%2F'])('retorno inválido (%s) vira "/"', async (retorno) => {
    const { http, button, settle, navigateByUrl } = setup(semRede, retorno);

    button().click();
    http.expectOne(REFRESH).flush({ accessToken: 'novo', expiresIn: 900 });
    await settle();

    expect(navigateByUrl).toHaveBeenCalledWith('/', { replaceUrl: true });
  });

  it('retorno repetido no endereço (lista) vira "/"', async () => {
    const { http, button, settle, navigateByUrl } = setup(semRede, ['/accounts', '/transactions']);

    button().click();
    http.expectOne(REFRESH).flush({ accessToken: 'novo', expiresIn: 900 });
    await settle();

    expect(navigateByUrl).toHaveBeenCalledWith('/', { replaceUrl: true });
  });

  it('aberta sem falha pendente, vai direto ao destino', () => {
    const { navigateByUrl } = setup(null, '/accounts');

    expect(navigateByUrl).toHaveBeenCalledWith('/accounts', { replaceUrl: true });
  });
});
