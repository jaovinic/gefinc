import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { AlertSeverity, FinancialAlert } from '@gefinc/core-models';
import { AlertsStore } from '../api/alerts-store.service';
import { Icon } from '../icons/icon';
import { APP_PATHS } from '../layout/app-paths';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { alertDestination } from './alert-navigation';

type AlertFilter = 'all' | 'unread';

/**
 * Central de alertas inteligentes: exibe avisos de orçamento, fechamento/limite de cartão,
 * fluxo de caixa negativo e gastos atípicos, com filtro de não lidos, navegação contextual,
 * marcação de leitura e dispensa.
 */
@Component({
  selector: 'gef-alerts-page',
  imports: [DatePipe, EmptyView, ErrorView, Icon, LoadingView],
  template: `
    <section class="mx-auto max-w-3xl space-y-5">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-title-lg font-bold">Alertas inteligentes</h1>
          <p class="text-body-base text-gefinc-muted">
            Acompanhe desvios de orçamento, fechamentos de fatura, saldo projetado e gastos fora do padrão.
          </p>
        </div>

        <div class="inline-flex rounded-lg border border-gefinc-border bg-gefinc-surface p-1" role="tablist" aria-label="Filtrar alertas">
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="filter() === 'all'"
            class="rounded-md px-3 py-1.5 text-caption font-medium transition-colors"
            [class.bg-gefinc-primary-fill]="filter() === 'all'"
            [class.text-gefinc-on-accent]="filter() === 'all'"
            [class.text-gefinc-muted]="filter() !== 'all'"
            (click)="setFilter('all')"
          >
            Todos
          </button>
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="filter() === 'unread'"
            class="rounded-md px-3 py-1.5 text-caption font-medium transition-colors"
            [class.bg-gefinc-primary-fill]="filter() === 'unread'"
            [class.text-gefinc-on-accent]="filter() === 'unread'"
            [class.text-gefinc-muted]="filter() !== 'unread'"
            (click)="setFilter('unread')"
          >
            Não lidos
            @if (store.unreadCount() > 0) {
              <span class="ml-1 rounded-full bg-gefinc-danger-fill px-1.5 py-0.5 text-micro font-bold text-gefinc-on-accent">
                {{ store.unreadCount() }}
              </span>
            }
          </button>
        </div>
      </header>

      @if (store.loading() && items().length === 0) {
        <gef-loading message="Carregando alertas…" variant="list" />
      } @else if (store.error(); as errorMsg) {
        <gef-error [message]="errorMsg" (retry)="reload()" />
      } @else if (items().length === 0) {
        <gef-empty
          icon="bell"
          [title]="filter() === 'unread' ? 'Nenhum alerta não lido' : 'Tudo tranquilo por aqui'"
          [hint]="
            filter() === 'unread'
              ? 'Você já revisou todos os alertas recentes.'
              : 'Quando houver algo importante no seu orçamento, cartões ou fluxo de caixa, avisaremos aqui.'
          "
        />
      } @else {
        <ul class="space-y-3" data-testid="alerts-list">
          @for (alert of items(); track alert.id) {
            <li
              class="gef-card p-4 transition-colors"
              [class.border-l-4]="!alert.readAt"
              [class.border-l-gefinc-danger]="!alert.readAt && alert.severity === 'CRITICAL'"
              [class.border-l-gefinc-warning]="!alert.readAt && alert.severity === 'WARNING'"
              [class.border-l-gefinc-primary]="!alert.readAt && alert.severity === 'INFO'"
              [attr.data-testid]="'alert-item-' + alert.id"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption font-semibold"
                      [class]="severityClasses(alert.severity)"
                    >
                      <gef-icon [name]="severityIcon(alert.severity)" [size]="14" />
                      {{ severityLabel(alert.severity) }}
                    </span>
                    @if (!alert.readAt) {
                      <span class="text-caption font-semibold text-gefinc-primary">Novo</span>
                    }
                    <time class="text-caption text-gefinc-muted" [attr.datetime]="alert.createdAt">
                      {{ alert.createdAt | date: 'dd/MM/yyyy HH:mm' }}
                    </time>
                  </div>
                  <h2 class="text-title-sm font-bold">{{ alert.title }}</h2>
                  <p class="text-body-base text-gefinc-muted">{{ alert.message }}</p>
                </div>
              </div>

              <div class="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-gefinc-border pt-3">
                @if (hasDestination(alert)) {
                  <button
                    type="button"
                    class="gef-btn-secondary text-caption"
                    [attr.data-testid]="'alert-open-' + alert.id"
                    (click)="open(alert)"
                  >
                    Ver detalhes
                  </button>
                }
                @if (!alert.readAt) {
                  <button
                    type="button"
                    class="gef-btn-secondary text-caption"
                    [attr.data-testid]="'alert-read-' + alert.id"
                    (click)="markRead(alert)"
                  >
                    <gef-icon name="check" [size]="14" />
                    Marcar como lido
                  </button>
                }
                <button
                  type="button"
                  class="gef-action text-caption text-gefinc-muted hover:text-gefinc-danger"
                  [attr.data-testid]="'alert-dismiss-' + alert.id"
                  (click)="dismiss(alert)"
                >
                  Dispensar
                </button>
              </div>
            </li>
          }
        </ul>
      }
    </section>
  `,
})
export class AlertsPage implements OnInit {
  protected readonly store = inject(AlertsStore);
  private readonly router = inject(Router);
  private readonly paths = inject(APP_PATHS);

  protected readonly filter = signal<AlertFilter>('all');
  protected readonly items = computed(() => {
    const all = this.store.alerts();
    return this.filter() === 'unread' ? all.filter((a) => !a.readAt) : all;
  });

  ngOnInit(): void {
    this.reload();
  }

  protected setFilter(next: AlertFilter): void {
    this.filter.set(next);
  }

  protected reload(): void {
    this.store.refresh({ includeRead: true, includeDismissed: false });
  }

  protected hasDestination(alert: FinancialAlert): boolean {
    return alertDestination(alert, this.paths) !== null;
  }

  protected open(alert: FinancialAlert): void {
    if (!alert.readAt) {
      this.store.markRead(alert.id);
    }
    const dest = alertDestination(alert, this.paths);
    if (dest) {
      void this.router.navigate(dest.commands, { queryParams: dest.queryParams });
    }
  }

  protected markRead(alert: FinancialAlert): void {
    this.store.markRead(alert.id);
  }

  protected dismiss(alert: FinancialAlert): void {
    this.store.dismiss(alert.id);
  }

  protected severityLabel(severity: AlertSeverity): string {
    switch (severity) {
      case 'CRITICAL':
        return 'Crítico';
      case 'WARNING':
        return 'Atenção';
      default:
        return 'Aviso';
    }
  }

  protected severityIcon(severity: AlertSeverity): string {
    return severity === 'INFO' ? 'info' : 'alert';
  }

  protected severityClasses(severity: AlertSeverity): string {
    switch (severity) {
      case 'CRITICAL':
        return 'border-gefinc-danger/30 bg-gefinc-danger/10 text-gefinc-danger';
      case 'WARNING':
        return 'border-gefinc-warning/30 bg-gefinc-warning/10 text-gefinc-warning';
      default:
        return 'border-gefinc-primary/30 bg-gefinc-primary/10 text-gefinc-primary';
    }
  }
}
