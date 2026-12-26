import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL, CLIENT_KIND, ClientKind, LOGIN_REDIRECT } from './api.tokens';
import { SessionService } from './session.service';
import { MemoryTokenStore, StoredTokens, TokenStore } from './token-store';

const REFRESH = '/api/v1/auth/refresh';

class MobileStore extends TokenStore {
  access: string | null = null;
  refresh: string | null = null;
  accessToken() {
    return this.access;
  }
  refreshToken() {
    return this.refresh;
  }
  save(tokens: StoredTokens) {
    this.access = tokens.accessToken;
    this.refresh = tokens.refreshToken ?? this.refresh;
  }
  clear() {
    this.access = null;
    this.refresh = null;
  }
}

function setup(kind: ClientKind, store: TokenStore = new MemoryTokenStore()) {
  const redirect = jest.fn();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: API_BASE_URL, useValue: '/api/v1' },
      { provide: CLIENT_KIND, useValue: kind },
      { provide: TokenStore, useValue: store },
      { provide: LOGIN_REDIRECT, useValue: redirect },
    ],
  });
  return { session: TestBed.inject(SessionService), ctrl: TestBed.inject(HttpTestingController), redirect };
}

describe('SessionService.restore', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  async function restaurar(ctx: ReturnType<typeof setup>, status: number, body: Record<string, unknown> = {}) {
    const done = ctx.session.restore();
    const request = ctx.ctrl.expectOne(REFRESH);
    if (status === 0) {
      request.error(new ProgressEvent('error'), { status: 0 });
    } else {
      request.flush(body, { status, statusText: 'Erro' });
    }
    await done;
  }

  it.each([0, 500])('web: com status %i guarda o motivo de não ter verificado a sessão', async (status) => {
    const ctx = setup('web');

    await restaurar(ctx, status);

    expect(ctx.session.authenticated()).toBe(false);
    expect(ctx.session.restoreError()).toMatchObject({ status });
    expect(ctx.redirect).not.toHaveBeenCalled();
  });

  it.each([
    [401, {}],
    [403, { code: 'ACCOUNT_SUSPENDED' }],
  ])('web: recusa com status %i não é erro de verificação', async (status, body) => {
    const ctx = setup('web');

    await restaurar(ctx, status, body);

    expect(ctx.session.authenticated()).toBe(false);
    expect(ctx.session.restoreError()).toBeNull();
    expect(ctx.redirect).not.toHaveBeenCalled();
  });

  it('uma nova tentativa com sucesso autentica e limpa o erro', async () => {
    const ctx = setup('web');
    await restaurar(ctx, 0);

    const done = ctx.session.restore();
    ctx.ctrl.expectOne(REFRESH).flush({ accessToken: 'novo', expiresIn: 900 });
    await done;

    expect(ctx.session.authenticated()).toBe(true);
    expect(ctx.session.restoreError()).toBeNull();
  });

  it('mobile sem tokens: não chama o servidor', async () => {
    const ctx = setup('mobile', new MobileStore());

    await ctx.session.restore();

    ctx.ctrl.expectNone(REFRESH);
    expect(ctx.session.authenticated()).toBe(false);
    expect(ctx.session.restoreError()).toBeNull();
  });

  it('mobile só com refresh token e sem rede: mantém o token', async () => {
    const store = new MobileStore();
    store.refresh = 'refresh-1';
    const ctx = setup('mobile', store);

    await restaurar(ctx, 0);

    expect(store.refresh).toBe('refresh-1');
    expect(ctx.session.restoreError()).toMatchObject({ status: 0 });
    expect(ctx.redirect).not.toHaveBeenCalled();
  });
});
