import { Route } from '@angular/router';
import {
  ProfilePage,
  ForgotPassword,
  InvitationAccept,
  Login,
  Register,
  ResetPassword,
  SessionCheck,
  DashboardPage,
  authGuard,
} from '@gefinc/ui-shared';
import { adminGuard } from './admin/admin.guard';
import { Shell } from './layout/shell';

/**
 * Rotas públicas (login, cadastro, recuperação de senha) e a área autenticada dentro do {@link Shell}.
 * Cada história acrescenta as suas rotas, carregadas sob demanda.
 */
export const appRoutes: Route[] = [
  { path: 'login', title: 'Entrar — GEFINC', component: Login },
  { path: 'register', title: 'Criar conta — GEFINC', component: Register },
  { path: 'invitations/:token', title: 'Aceitar convite — GEFINC', component: InvitationAccept },
  { path: 'convite/:token', redirectTo: 'invitations/:token' },
  {
    path: 'forgot-password',
    title: 'Recuperar senha — GEFINC',
    component: ForgotPassword,
  },
  {
    path: 'reset-password',
    title: 'Redefinir senha — GEFINC',
    component: ResetPassword,
  },
  {
    path: 'privacidade',
    title: 'Política de Privacidade — GEFINC',
    loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.PrivacyNoticePage),
  },
  // Mostrada pelo `authGuard` quando a sessão não pôde ser verificada; vai no pacote inicial (abre sem rede).
  { path: 'session-check', title: 'Verificar sessão — GEFINC', component: SessionCheck },
  {
    path: '',
    title: 'GEFINC',
    component: Shell,
    canActivate: [authGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        component: DashboardPage,
      },
      {
        path: 'transactions',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.TransactionsPage),
      },
      {
        path: 'invoices',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.InvoicesPage),
      },
      {
        path: 'cashflow',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.CashflowPage),
      },
      {
        path: 'categories',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.CategoriesPage),
      },
      {
        path: 'budgets',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.BudgetsPage),
      },
      {
        path: 'goals',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.GoalsPage),
      },
      {
        path: 'simulator',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.PurchaseSimulatorPage),
      },
      {
        path: 'alerts',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.AlertsPage),
      },
      {
        path: 'accounts',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.AccountsPage),
      },
      {
        path: 'transfers',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.TransfersPage),
      },
      {
        path: 'settings',
        component: ProfilePage,
      },
      {
        path: 'admin',
        canActivate: [adminGuard],
        loadChildren: () => import('./admin/admin.routes').then((m) => m.adminRoutes),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
