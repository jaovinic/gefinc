import { PrivacyNoticePage } from '@gefinc/ui-shared/pages';
import { appRoutes } from './app.routes';

describe('appRoutes (web)', () => {
  it('o aviso de privacidade é público e carregado sob demanda: rota /privacidade fora da área autenticada', async () => {
    const route = appRoutes.find((r) => r.path === 'privacidade');

    expect(route?.component).toBeUndefined();
    expect(await route?.loadComponent?.()).toBe(PrivacyNoticePage);
    expect(route?.canActivate).toBeUndefined();
  });
});
