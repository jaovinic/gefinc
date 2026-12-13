import { Injectable, computed, inject, signal } from '@angular/core';
import type { HolderType } from '@gefinc/core-models';
import { ReferenceData } from './reference-data';

const STORAGE_KEY = 'gefinc.holderView';

function readStored(): HolderType | null {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return raw === 'PF' || raw === 'PJ' ? raw : null;
  } catch {
    return null;
  }
}

function writeStored(value: HolderType | null): void {
  try {
    if (value === null) {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(STORAGE_KEY, value);
    }
  } catch {
    // Sem localStorage (ex.: modo privado restrito): mantém apenas em memória.
  }
}

/**
 * Preferência global de visão por titular (`Todos` | `PF` | `PJ`), compartilhada entre Painel,
 * Saldos, Fluxo de Caixa e Lançamentos. Só ativa o filtro quando o usuário possui contas dos dois
 * titulares (PF e PJ), ocultando o seletor automaticamente para quem usa um único titular.
 */
@Injectable({ providedIn: 'root' })
export class HolderViewService {
  private readonly reference = inject(ReferenceData);

  readonly selected = signal<HolderType | null>(readStored());

  /** O usuário possui contas PF e PJ (considerando contas bancárias e cartões vinculados). */
  readonly hasMultipleHolders = computed(() => {
    const list = this.reference.accounts();
    let hasPf = false;
    let hasPj = false;
    for (const acc of list) {
      if (acc.holderType === 'PF') hasPf = true;
      if (acc.holderType === 'PJ') hasPj = true;
      if (hasPf && hasPj) return true;
    }
    return false;
  });

  /** Filtro efetivo enviado às APIs: `null` (`Todos`) quando o usuário não tem PF e PJ. */
  readonly effective = computed<HolderType | null>(() => (this.hasMultipleHolders() ? this.selected() : null));

  set(value: HolderType | null): void {
    this.selected.set(value);
    writeStored(value);
  }

  reset(): void {
    this.set(null);
  }
}
