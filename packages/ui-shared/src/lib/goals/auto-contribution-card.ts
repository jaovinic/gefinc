import { Component, computed, inject, input, output } from '@angular/core';
import type { Goal } from '@gefinc/core-models';
import { formatBRL, isoToBR } from '@gefinc/utils';
import { ReferenceData } from '../api';
import { Icon } from '../icons/icon';
import { autoContributionNotice, frequencyLabel } from './auto-contribution';
import { serverTodayIso } from './server-today';

/** Resumo do aporte automático no cartão da meta, com os avisos e as ações de pausar, editar e remover. */
@Component({
  selector: 'gef-auto-contribution-card',
  host: { class: 'block' },
  imports: [Icon],
  template: `
    @if (goal().autoContribution; as auto) {
      <div
        class="space-y-2 border-t border-gefinc-border pt-3"
        role="group"
        [attr.aria-label]="'Aporte automático da meta ' + goal().name"
        [attr.data-testid]="'auto-card-' + goal().id"
      >
        <div class="flex items-start gap-2 text-caption text-gefinc-muted">
          <gef-icon class="mt-0.5 shrink-0" name="calendar" [size]="16" />
          <div class="min-w-0 space-y-0.5">
            <p class="break-words">
              <strong class="font-semibold text-gefinc-text">{{ state() }}</strong>
              · <span class="financial-value text-gefinc-text">{{ money(auto.amount) }}</span>
              · {{ frequency(auto.frequency) }}
            </p>
            @if (auto.status !== 'ACCOUNT_REMOVED') {
              <p class="break-words">Conta: {{ accountName() }}</p>
            }
            @if (auto.nextOccurrence; as next) {
              <p>Próximo aporte: {{ next === today() ? 'hoje' : formatDate(next) }}</p>
            }
          </div>
        </div>

        @if (notice(); as n) {
          <p class="gef-alert-warning flex items-start gap-2" role="note" [attr.data-notice]="n.kind">
            <gef-icon class="mt-0.5 shrink-0" [name]="n.icon" [size]="16" />
            <span class="min-w-0 text-caption">{{ n.text }}</span>
          </p>
        }

        <div class="flex flex-wrap items-center gap-2">
          @if (goal().status === 'ACTIVE') {
            @if (canToggle()) {
              <button
                type="button"
                class="gef-btn-sm shrink-0"
                [attr.data-testid]="'auto-toggle-' + goal().id"
                [attr.aria-label]="(auto.active ? 'Pausar' : 'Retomar') + ' aporte automático da meta ' + goal().name"
                [disabled]="busy()"
                (click)="toggled.emit()"
              >
                {{ auto.active ? 'Pausar' : 'Retomar' }}
              </button>
            }
            <button
              type="button"
              class="gef-btn-sm shrink-0"
              [attr.data-testid]="'auto-edit-' + goal().id"
              [attr.aria-label]="'Editar aporte automático da meta ' + goal().name"
              [disabled]="busy()"
              (click)="edit.emit()"
            >
              Editar
            </button>
          }
          <button
            type="button"
            class="gef-btn-sm gef-btn-sm-danger shrink-0"
            [attr.data-testid]="'auto-remove-' + goal().id"
            [attr.aria-label]="'Remover aporte automático da meta ' + goal().name"
            [disabled]="busy()"
            (click)="remove.emit()"
          >
            Remover
          </button>
        </div>
      </div>
    }
  `,
})
export class AutoContributionCard {
  private readonly refs = inject(ReferenceData);

  readonly goal = input.required<Goal>();
  readonly busy = input(false);
  /** Pausar ou retomar, conforme a situação atual. */
  readonly toggled = output<void>();
  readonly edit = output<void>();
  readonly remove = output<void>();

  protected readonly money = formatBRL;
  protected readonly formatDate = isoToBR;
  protected readonly frequency = frequencyLabel;
  protected readonly today = () => serverTodayIso();

  protected readonly accountName = computed(() => {
    const auto = this.goal().autoContribution;
    return auto?.accountName ?? this.refs.accounts().find((a) => a.id === auto?.accountId)?.name ?? 'do automático';
  });

  protected readonly notice = computed(() => autoContributionNotice(this.goal(), this.accountName()));

  /** Com a conta inativa dá para pausar, mas retomar só quando ela voltar a ser utilizável. */
  protected readonly canToggle = computed(() => {
    const auto = this.goal().autoContribution;
    return auto?.status === 'ACTIVE' || auto?.status === 'PAUSED' || (auto?.status === 'ACCOUNT_INACTIVE' && auto.active);
  });

  protected readonly state = computed(() => {
    const auto = this.goal().autoContribution;
    if (auto?.status === 'ACTIVE') {
      return 'Aporte automático ligado';
    }
    const paused = auto?.status === 'PAUSED' || (auto?.status === 'ACCOUNT_INACTIVE' && !auto.active);
    return paused ? 'Aporte automático pausado' : 'Aporte automático parado';
  });
}
