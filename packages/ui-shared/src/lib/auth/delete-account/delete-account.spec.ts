import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SessionService } from '../../api';
import { API, configureAuthTesting, submit, type } from '../testing/auth-testing';
import { DeleteAccount } from './delete-account';

describe('DeleteAccount', () => {
  async function setup() {
    const ctx = configureAuthTesting();
    const fixture = TestBed.createComponent(DeleteAccount);
    fixture.detectChanges();
    await fixture.whenStable();
    return { ...ctx, fixture, el: fixture.nativeElement as HTMLElement };
  }

  const confirmButton = (el: HTMLElement) => el.querySelector('[data-testid="confirm-confirm"]') as HTMLButtonElement;

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('pede confirmação antes de excluir: cancelar não envia nada', async () => {
    const { el, http, fixture } = await setup();
    type(el, '#password', 'senha-forte-123');
    submit(el);
    fixture.detectChanges();

    expect(confirmButton(el).textContent).toContain('Agendar exclusão');
    (el.querySelector('[data-testid="confirm-cancel"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    http.expectNone(`${API}/auth/account-deletion`);
  });

  it('dentro de outra tela (embutida) usa subtítulo em vez de título da página', async () => {
    const ctx = configureAuthTesting();
    const fixture = TestBed.createComponent(DeleteAccount);
    fixture.componentRef.setInput('embedded', true);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('h1')).toBeNull();
    expect(el.querySelector('h2')?.textContent).toContain('Excluir minha conta');
    ctx.http.verify();
  });

  it('embutida vira cartão de perigo (mesma linguagem do encerramento global de sessões), com ícone e o formulário dentro', async () => {
    const ctx = configureAuthTesting();
    const fixture = TestBed.createComponent(DeleteAccount);
    fixture.componentRef.setInput('embedded', true);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    const section = el.querySelector('section') as HTMLElement;
    expect(section.classList.contains('gef-card')).toBe(true);
    expect(section.classList.contains('border-gefinc-danger/40')).toBe(true);
    expect(section.classList.contains('max-w-lg')).toBe(false);
    expect(section.getAttribute('aria-labelledby')).toBe('delete-title');
    expect(el.querySelector('section gef-icon[name="alert"] svg')).not.toBeNull();
    expect(section.contains(el.querySelector('#password'))).toBe(true);
    expect(section.contains(el.querySelector('button[type="submit"]'))).toBe(true);
    expect(el.textContent).toContain('apagados definitivamente após 30 dias');
    ctx.http.verify();
  });

  it('como página própria mantém o título h1 e a largura limitada', async () => {
    const { el } = await setup();
    expect(el.querySelector('h1')?.textContent).toContain('Excluir minha conta');
    const section = el.querySelector('section') as HTMLElement;
    expect(section.classList.contains('max-w-lg')).toBe(true);
    expect(section.classList.contains('gef-card')).toBe(false);
    expect(el.textContent).toContain('apagados definitivamente após 30 dias');
  });

  it('agenda a exclusão, mostra a data limite e encerra a sessão local', async () => {
    const { el, http, fixture } = await setup();
    const session = TestBed.inject(SessionService);
    session.authenticated.set(true);
    type(el, '#password', 'senha-forte-123');
    submit(el);
    fixture.detectChanges();
    confirmButton(el).click();

    http.expectOne(`${API}/auth/account-deletion`).flush({ deletionDate: '2026-12-10' }, { status: 202, statusText: 'Accepted' });
    fixture.detectChanges();

    expect(el.querySelector('[role="status"]')?.textContent).toContain('10/12/2026');
    expect(session.authenticated()).toBe(false);
  });

  it('senha incorreta mostra o erro e não encerra a sessão', async () => {
    const { el, http, fixture } = await setup();
    const session = TestBed.inject(SessionService);
    session.authenticated.set(true);
    type(el, '#password', 'errada');
    submit(el);
    fixture.detectChanges();
    confirmButton(el).click();
    http.expectOne(`${API}/auth/account-deletion`).flush({ code: 'INVALID_CREDENTIALS' }, { status: 401, statusText: 'Unauthorized' });
    fixture.detectChanges();

    expect(el.querySelector('[role="alert"]')?.textContent).toContain('E-mail ou senha incorretos.');
    expect(session.authenticated()).toBe(true);
  });
});
