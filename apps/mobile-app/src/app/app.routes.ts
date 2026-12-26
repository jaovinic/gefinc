import { inject } from '@angular/core';
import { Route, Router } from '@angular/router';
import { authGuard } from '@gefinc/ui-shared';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, SessionCheckPage } from './auth/auth-pages';
import { HomePage } from './home/home.page';
import { MobileShell } from './shell/mobile-shell';

/**
 * Rotas públicas (login, cadastro, recuperação de senha), o novo lançamento em tela cheia e a área
 * autenticada dentro da casca com barra de abas. O link de redefinição de senha aponta para o web, mas
 * a regra de redirect do Cloudflare leva o celular para cá: `reset-password` precisa existir fora do guard.
 */
export const appRoutes: Route[] = [
  { path: 'login', title: 'Entrar — GEFINC', component: LoginPage },
  { path: 'register', title: 'Criar conta — GEFINC', component: RegisterPage },
  { path: 'invitations/:token', title: 'Aceitar convite — GEFINC', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.InvitationAccept) },
  { path: 'convite/:token', redirectTo: 'invitations/:token' },
  { path: 'forgot-password', title: 'Recuperar senha — GEFINC', component: ForgotPasswordPage },
  { path: 'reset-password', title: 'Redefinir senha — GEFINC', component: ResetPasswordPage },
  { path: 'privacidade', title: 'Política de Privacidade — GEFINC', loadComponent: () => import('./auth/privacy.page').then((m) => m.PrivacyPage) },
  // Mostrada pelo `authGuard` quando a sessão não pôde ser verificada; vai no pacote inicial (abre sem rede).
  { path: 'session-check', title: 'Verificar sessão — GEFINC', component: SessionCheckPage },
  { path: 'novo', title: 'Novo lançamento — GEFINC', loadComponent: () => import('./new-entry/new-entry.page').then((m) => m.NewEntryPage), canActivate: [authGuard] },
  // Endereços antigos (atalhos e lembretes já gravados) levam ao novo lançamento na natureza certa.
  { path: 'quick-expense', redirectTo: () => inject(Router).parseUrl('/novo?tipo=despesa') },
  { path: 'quick-income', redirectTo: () => inject(Router).parseUrl('/novo?tipo=receita') },
  {
    path: '',
    title: 'GEFINC',
    component: MobileShell,
    canActivate: [authGuard],
    children: [
      { path: '', component: HomePage, pathMatch: 'full' },
      { path: 'mais', loadComponent: () => import('./more/more.page').then((m) => m.MorePage) },
      { path: 'lancamentos', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.TransactionsPage) },
      { path: 'faturas', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.InvoicesPage) },
      { path: 'fluxo-de-caixa', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.CashflowPage) },
      { path: 'minha-conta', loadComponent: () => import('./account/account.page').then((m) => m.AccountPage) },
      { path: 'configuracoes', loadComponent: () => import('./settings/settings.page').then((m) => m.SettingsPage) },
      { path: 'pendencias', loadComponent: () => import('./offline/pending-list.page').then((m) => m.PendingListPage) },
      { path: 'contas', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.AccountsPage) },
      { path: 'transferencias', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.TransfersPage) },
      { path: 'categorias', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.CategoriesPage) },
      { path: 'orcamentos', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.BudgetsPage) },
      { path: 'metas', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.GoalsPage) },
      { path: 'simulador', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.PurchaseSimulatorPage) },
      { path: 'alertas', loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.AlertsPage) },
      // As demais telas (lançamentos, faturas, contas, categorias, fluxo de caixa e minha conta)
      // entram aqui, como rotas filhas, nas histórias seguintes.
    ],
  },
  { path: '**', redirectTo: '' },
];
