import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL, NoticeService } from '@gefinc/ui-shared';
import type { AdminInvitationView } from '../admin.api';
import { InvitationsPage } from './invitations-page';

const LIST_URL = '/api/v1/admin/invitations';

const mockInvitations: AdminInvitationView[] = [
  {
    id: 1,
    status: 'PENDING',
    email: 'convidado@teste.com',
    invitedBy: { id: 2, label: 'Admin Carlos' },
    createdAt: '2026-11-14T10:00:00Z',
    expiresAt: '2026-11-21T10:00:00Z',
  },
  {
    id: 2,
    status: 'ACCEPTED',
    email: null,
    invitedBy: { id: 2, label: 'Admin Carlos' },
    createdAt: '2026-11-10T10:00:00Z',
    expiresAt: '2026-11-17T10:00:00Z',
    resolvedAt: '2026-11-11T12:00:00Z',
    acceptedUserId: 99,
  },
  {
    id: 3,
    status: 'CANCELED',
    email: null,
    invitedBy: { id: 2, label: 'Admin Carlos' },
    createdAt: '2026-11-01T10:00:00Z',
    expiresAt: '2026-11-08T10:00:00Z',
    resolvedAt: '2026-11-02T15:00:00Z',
  },
];

describe('InvitationsPage', () => {
  let http: HttpTestingController;
  let toast: jest.Mock;

  beforeEach(() => {
    toast = jest.fn();
    TestBed.configureTestingModule({
      imports: [InvitationsPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api/v1' },
        { provide: NoticeService, useValue: { toast } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  function setup() {
    const fixture = TestBed.createComponent(InvitationsPage);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  function openActionMenu(fixture: { detectChanges(): void }, el: HTMLElement, label: string): HTMLElement {
    const expected = `Ações para ${label}`;
    const trigger = Array.from(el.querySelectorAll<HTMLButtonElement>('gef-action-menu button[aria-label]')).find(
      (b) => b.getAttribute('aria-label') === expected,
    );
    if (!trigger) throw new Error(`Menu de ações para "${label}" não encontrado`);
    trigger.click();
    fixture.detectChanges();
    return el.querySelector('[role="menu"]') as HTMLElement;
  }

  function chooseAction(fixture: { detectChanges(): void }, el: HTMLElement, label: string, action: string): void {
    const menu = openActionMenu(fixture, el, label);
    const item = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (b) => b.textContent?.trim() === action,
    );
    if (!item) throw new Error(`Ação "${action}" não encontrada para "${label}"`);
    item.click();
    fixture.detectChanges();
  }

  it('carrega a lista inicial de convites e exibe na tabela', () => {
    const { fixture, el } = setup();

    const req = http.expectOne(LIST_URL);
    expect(req.request.method).toBe('GET');
    req.flush(mockInvitations);
    fixture.detectChanges();

    const rows = el.querySelectorAll('[data-testid="invitation-row"]');
    expect(rows.length).toBe(3);

    // Linha 1 (PENDING)
    const emailCell = rows[0].querySelector('[data-testid="inv-email"]');
    expect(emailCell?.textContent).toContain('convidado@teste.com');
    const statusCell = rows[0].querySelector('[data-testid="inv-status"]');
    expect(statusCell?.textContent).toContain('Pendente');
    expect(rows[0].querySelector('gef-action-menu button[aria-label="Ações para convidado@teste.com"]')).not.toBeNull();
    const menu = openActionMenu(fixture, el, 'convidado@teste.com');
    expect(Array.from(menu.querySelectorAll('[role="menuitem"]')).map((b) => b.textContent?.trim())).toEqual(['Reenviar', 'Cancelar']);

    // Linha 2 (ACCEPTED - email anonimizado/nulo)
    expect(rows[1].querySelector('[data-testid="inv-email"]')?.textContent).toContain('—');
    expect(rows[1].querySelector('[data-testid="inv-status"]')?.textContent).toContain('Aceito');
    expect(rows[1].querySelector('gef-action-menu')).toBeNull();
  });

  it('filtra convites por situação ao selecionar', () => {
    const { fixture, el } = setup();

    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    // Altera o filtro
    fixture.componentInstance.onStatusChange('PENDING');
    fixture.detectChanges();

    const req = http.expectOne(`${LIST_URL}?status=PENDING`);
    expect(req.request.method).toBe('GET');
    req.flush([mockInvitations[0]]);
    fixture.detectChanges();

    const rows = el.querySelectorAll('[data-testid="invitation-row"]');
    expect(rows.length).toBe(1);
    expect(rows[0].querySelector('[data-testid="inv-email"]')?.textContent).toContain('convidado@teste.com');
  });

  it('abre o modal, valida envio e cria convite com sucesso', () => {
    const { fixture, el } = setup();

    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    // Abre o modal
    const openBtn = el.querySelector('[data-testid="invite-open-btn"]') as HTMLButtonElement;
    openBtn.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="invite-modal"]')).not.toBeNull();

    // Digita e-mail
    const emailInput = el.querySelector('[data-testid="invite-email-input"]') as HTMLInputElement;
    emailInput.value = 'novo.convidado@teste.com';
    emailInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Submete
    const submitBtn = el.querySelector('[data-testid="invite-submit-btn"]') as HTMLButtonElement;
    submitBtn.click();
    fixture.detectChanges();

    const createReq = http.expectOne(LIST_URL);
    expect(createReq.request.method).toBe('POST');
    expect(createReq.request.body).toEqual({ email: 'novo.convidado@teste.com' });
    createReq.flush(mockInvitations[0], { status: 201, statusText: 'Created' });

    // Recarregamento da lista
    const reloadReq = http.expectOne(LIST_URL);
    reloadReq.flush(mockInvitations);
    fixture.detectChanges();

    expect(toast).toHaveBeenCalledWith('Convite enviado com sucesso.');
    expect(el.querySelector('[data-testid="invite-modal"]')).toBeNull();
  });

  it('o modal é um painel opaco acessível (gef-sheet): diálogo modal, fecha com o toque no fundo e com Escape', () => {
    const { fixture, el } = setup();

    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    (el.querySelector('[data-testid="invite-open-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const dialog = el.querySelector('.gef-sheet[role="dialog"]') as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBe('Convidar usuário');
    expect(dialog.contains(el.querySelector('[data-testid="invite-modal"]'))).toBe(true);

    (el.querySelector('.gef-sheet-backdrop') as HTMLElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="invite-modal"]')).toBeNull();

    (el.querySelector('[data-testid="invite-open-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    el.querySelector('.gef-sheet-backdrop')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="invite-modal"]')).toBeNull();
  });

  it('os selos de situação usam só tokens do tema, sem cores cruas', () => {
    const { fixture } = setup();
    http.expectOne(LIST_URL).flush(mockInvitations);
    const page = fixture.componentInstance as unknown as { statusBadge(status: string): { tone: string } };
    for (const status of ['PENDING', 'ACCEPTED', 'CANCELED', 'EXPIRED', 'OTHER']) {
      expect(page.statusBadge(status).tone).not.toMatch(/amber|emerald|rose|red-\d/);
      expect(page.statusBadge(status).tone).toContain('gefinc');
    }
  });

  it('exibe erro de e-mail já cadastrado no modal sem fechar', () => {
    const { fixture, el } = setup();

    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    (el.querySelector('[data-testid="invite-open-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const emailInput = el.querySelector('[data-testid="invite-email-input"]') as HTMLInputElement;
    emailInput.value = 'existente@teste.com';
    emailInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (el.querySelector('[data-testid="invite-submit-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const createReq = http.expectOne(LIST_URL);
    createReq.flush(
      { code: 'EMAIL_ALREADY_REGISTERED', detail: 'Este e-mail já está cadastrado.' },
      { status: 409, statusText: 'Conflict' }
    );
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="invite-modal"]')).not.toBeNull();
    const errorEl = el.querySelector('[data-testid="invite-error"]');
    expect(errorEl?.textContent).toContain('Este e-mail já está cadastrado.');
  });

  it('permite reenviar convite pendente após confirmação', () => {
    const { fixture, el } = setup();

    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    chooseAction(fixture, el, 'convidado@teste.com', 'Reenviar');

    http.expectNone(`${LIST_URL}/1/resend`);
    const resendDialog = el.querySelector('[data-testid="resend-dialog"]') as HTMLElement;
    expect(resendDialog.querySelector('[role="alertdialog"]')?.textContent).toContain('convidado@teste.com');
    expect(resendDialog.querySelector('[role="alertdialog"]')?.textContent).toContain('7 dias');

    (resendDialog.querySelector('[data-testid="confirm-confirm"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const resendReq = http.expectOne(`${LIST_URL}/1/resend`);
    expect(resendReq.request.method).toBe('POST');
    resendReq.flush(mockInvitations[0]);

    // Recarrega
    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    expect(toast).toHaveBeenCalledWith('Convite reenviado com sucesso.');
    expect(resendDialog.querySelector('[role="alertdialog"]')).toBeNull();
  });

  const dialog = () => document.querySelector('[role="alertdialog"]') as HTMLElement | null;
  const press = (testId: string) => (document.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();

  function openCancel() {
    const ctx = setup();
    http.expectOne(LIST_URL).flush(mockInvitations);
    ctx.fixture.detectChanges();
    chooseAction(ctx.fixture, ctx.el, 'convidado@teste.com', 'Cancelar');
    return ctx;
  }

  it('"Cancelar" na linha só abre a confirmação (alertdialog) citando o e-mail; nada é cancelado ainda', () => {
    openCancel();

    http.expectNone(`${LIST_URL}/1`);
    const box = dialog();
    expect(box).not.toBeNull();
    expect(box?.getAttribute('aria-label')).toBe('Cancelar convite');
    expect(box?.textContent).toContain('convidado@teste.com');
    expect(box?.textContent).toContain('deixa de funcionar');
    expect(box?.querySelector('[data-testid="confirm-cancel"]')?.textContent?.trim()).toBe('Voltar');
    expect(box?.querySelector('[data-testid="confirm-confirm"]')?.textContent?.trim()).toBe('Cancelar convite');
  });

  it('confirmar cancela o convite (DELETE), recarrega a lista e exibe o toast', () => {
    const { fixture } = openCancel();

    press('confirm-confirm');
    fixture.detectChanges();

    const cancelReq = http.expectOne(`${LIST_URL}/1`);
    expect(cancelReq.request.method).toBe('DELETE');
    cancelReq.flush(null, { status: 204, statusText: 'No Content' });

    // Recarrega
    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    expect(toast).toHaveBeenCalledWith('Convite cancelado com sucesso.');
    expect(dialog()).toBeNull();
  });

  it('"Voltar" fecha a confirmação sem chamar a API', () => {
    const { fixture } = openCancel();

    press('confirm-cancel');
    fixture.detectChanges();

    http.expectNone(`${LIST_URL}/1`);
    expect(dialog()).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it('falha ao cancelar mantém o diálogo aberto com o erro dentro dele (sem toast)', () => {
    const { fixture } = openCancel();

    press('confirm-confirm');
    fixture.detectChanges();
    http.expectOne(`${LIST_URL}/1`).flush({ code: 'INTERNAL_ERROR' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(dialog()).not.toBeNull();
    expect(dialog()?.querySelector('[data-testid="confirm-error"]')?.textContent?.trim()).not.toBe('');
    expect(toast).not.toHaveBeenCalled();
  });

  it('convite sem e-mail usa o texto "este convite" na confirmação', () => {
    const { fixture, el } = setup();
    http.expectOne(LIST_URL).flush([{ ...mockInvitations[0], email: null }]);
    fixture.detectChanges();

    chooseAction(fixture, el, 'convite #1', 'Cancelar');

    expect(dialog()?.textContent).toContain('este convite');
  });

  it('falha ao reenviar mantém diálogo aberto com erro interno sem toast e Voltar cancela sem chamar API', () => {
    const { fixture, el } = setup();
    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    chooseAction(fixture, el, 'convidado@teste.com', 'Reenviar');
    const resendDialog = el.querySelector('[data-testid="resend-dialog"]') as HTMLElement;

    (resendDialog.querySelector('[data-testid="confirm-confirm"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne(`${LIST_URL}/1/resend`).flush({ code: 'INTERNAL_ERROR' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(resendDialog.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(resendDialog.querySelector('[data-testid="confirm-error"]')?.textContent?.trim()).not.toBe('');
    expect(toast).not.toHaveBeenCalled();

    (resendDialog.querySelector('[data-testid="confirm-cancel"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(resendDialog.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('avisa no modal de convite quando já existe convite PENDING para o e-mail digitado', () => {
    const { fixture, el } = setup();
    http.expectOne(LIST_URL).flush(mockInvitations);
    fixture.detectChanges();

    (el.querySelector('[data-testid="invite-open-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const input = el.querySelector('[data-testid="invite-email-input"]') as HTMLInputElement;
    expect(el.querySelector('[data-testid="invite-pending-warning"]')).toBeNull();

    input.value = '  CONVIDADO@TESTE.COM  ';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const warning = el.querySelector('[data-testid="invite-pending-warning"]') as HTMLElement;
    expect(warning).not.toBeNull();
    expect(warning.getAttribute('role')).toBe('status');
    expect(warning.textContent).toContain('7 dias');

    input.value = 'novo@teste.com';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="invite-pending-warning"]')).toBeNull();
  });
});
