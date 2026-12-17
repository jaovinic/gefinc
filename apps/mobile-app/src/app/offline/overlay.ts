import type {
  Account,
  Category,
  CategoryType,
  HolderType,
  RecurrenceFrequency,
  RecurrenceType,
  Tag,
  Transaction,
  TransactionPage,
  TransactionSplit,
  TransactionSplitInput,
  TransactionStatus,
} from '@gefinc/core-models';
import { holdsBalance } from '@gefinc/ui-shared';
import {
  distributeSplitsAcrossInstallments,
  invoiceDueDate,
  monthlyDueDate,
  primarySplitCategoryId,
  recurrenceDueDate,
  scheduleInstallments,
} from '@gefinc/utils';
import type { PendingOp } from './pending-queue';

export interface OverlayContext {
  accounts: Account[];
  categories: Category[];
  tags?: Tag[];
  /** Hoje em ISO (AAAA-MM-DD), para marcar o que já venceu. */
  today: string;
}

/** Filtros da consulta de lançamentos que está sendo mostrada. */
export interface OverlayQuery {
  month?: string;
  /** Vencimento a partir desta data (inclusiva). */
  dateFrom?: string;
  /** Vencimento até esta data (inclusiva). */
  dateTo?: string;
  accountId?: number;
  categoryId?: number;
  kind?: CategoryType;
  status?: TransactionStatus;
  recurrenceType?: RecurrenceType;
  tagIds?: number[];
  q?: string;
  holderType?: HolderType;
}

interface GroupBody {
  description: string;
  recurrenceType: RecurrenceType;
  totalAmount: string;
  totalInstallments?: number;
  accountId: number;
  categoryId: number;
  purchaseDate: string;
  firstDueDate?: string;
  /** "Dar baixa hoje" na criação: despesa avulsa fora de cartão, com vencimento até hoje. */
  payNow?: boolean;
  /** Só no fixo; ausente (operação antiga) é mensal. */
  recurrenceFrequency?: RecurrenceFrequency;
  notes?: string;
  tagIds?: number[];
  splits?: TransactionSplitInput[];
}

interface Row {
  number: number;
  total: number;
  amount: string;
  dueDate: string;
}

/** Ocorrências que o servidor aceita gerar de uma vez num lançamento fixo. */
const MAX_FIXED_ROWS = 1200;

/** Linhas criadas só no aparelho têm identificador negativo até o servidor confirmar. */
export function isPendingRow(tx: Transaction): boolean {
  return tx.id < 0;
}

type Marked = Transaction & { pendingChange?: true };

/** Linha do servidor (identificador real) com alteração feita sem conexão e ainda não enviada. */
export function isPendingChange(tx: Transaction): boolean {
  return (tx as Marked).pendingChange === true;
}

interface EditBody {
  amount?: string;
  dueDate?: string;
  description?: string;
  categoryId?: number;
  notes?: string;
  tagIds?: number[];
  splits?: TransactionSplitInput[];
}

/**
 * Mostra, por cima da lista de lançamentos, o efeito esperado das operações ainda não enviadas:
 * lançamentos novos (parcelas e vencimentos pelas mesmas regras do servidor, em `@gefinc/utils`),
 * pagamentos feitos ou desfeitos, valor e vencimento editados e grupos excluídos. O que mudou (e tem
 * identificador do servidor) sai marcado como alteração pendente; o excluído sai da lista. Operações
 * recusadas não entram. Não altera a página recebida.
 */
export function applyPending(page: TransactionPage, ops: PendingOp[], ctx: OverlayContext, query: OverlayQuery): TransactionPage {
  const live = ops.filter((o) => o.state !== 'REJECTED').sort((a, b) => a.createdAt - b.createdAt);
  if (live.length === 0) {
    return page;
  }
  let items: Transaction[] = page.content.map((t) => ({ ...t }));
  const initial = items.length;
  const rescheduled = new Set<number>();
  const mark = (item: Transaction): void => {
    (item as Marked).pendingChange = true;
  };

  for (const op of live) {
    if (op.kind === 'CREATE_GROUP') {
      continue;
    }
    if (op.kind === 'DELETE_GROUP') {
      const groupId = op.entity?.id;
      items = items.filter((t) => t.groupId !== groupId || !removedByDelete(t, ctx));
      continue;
    }
    if (op.kind === 'EDIT_GROUP') {
      const body = op.body as EditBody;
      for (const item of items.filter((t) => t.groupId === op.entity?.id)) {
        item.description = body.description ?? item.description;
        // O servidor não troca a categoria de lançamento dividido.
        item.categoryId = item.splits?.length ? item.categoryId : (body.categoryId ?? item.categoryId);
        applyGroupNotesAndTags(item, body, ctx);
        mark(item);
      }
      continue;
    }
    const id = op.entity?.id ?? Number(/\/transactions\/(\d+)/.exec(op.path)?.[1]);
    const item = items.find((t) => t.id === id);
    if (!item) {
      continue;
    }
    mark(item);
    if (op.kind === 'EDIT_TX') {
      const editBody = op.body as EditBody;
      const groupChanged =
        (editBody.description && editBody.description.trim().length > 0) ||
        editBody.notes !== undefined ||
        editBody.tagIds !== undefined;
      if (groupChanged) {
        const trimmed = editBody.description?.trim();
        for (const sibling of items.filter((t) => t.groupId === item.groupId)) {
          if (trimmed) {
            sibling.description = trimmed;
          }
          applyGroupNotesAndTags(sibling, editBody, ctx);
          mark(sibling);
        }
      }
      // A categoria vale só para esta ocorrência, e é sempre do mesmo tipo (receita ou despesa).
      if (editBody.splits !== undefined) {
        if (editBody.splits.length === 0) {
          delete item.splits;
          item.categoryId = editBody.categoryId ?? item.categoryId;
        } else {
          item.splits = toSyntheticSplits(editBody.splits);
          item.categoryId = primarySplitCategoryId(editBody.splits);
        }
      } else {
        item.categoryId = editBody.categoryId ?? item.categoryId;
      }
      if (editTransaction(item, editBody, ctx)) {
        rescheduled.add(item.id);
      }
    } else if (op.kind === 'PAY') {
      const payBody = op.body as { paymentDate?: string; paidFromAccountId?: number } | null;
      item.status = 'PAID';
      item.paymentDate = payBody?.paymentDate;
      if (payBody?.paidFromAccountId !== undefined) {
        item.paidFromAccountId = payBody.paidFromAccountId;
      }
      item.overdue = false;
    } else {
      item.status = 'PENDING';
      delete item.paymentDate;
      delete item.paidFromAccountId;
      // Receita nunca fica atrasada: só deixa de entrar no caixa até a data.
      item.overdue = !isIncome(item.categoryId, ctx) && item.dueDate < ctx.today;
    }
  }

  // Mudou de mês o que foi reagendado: deixa de combinar com o mês ou o período da tela e a ordem (vencimento
  // do mais recente ao mais antigo, empate pelo identificador maior primeiro, como no servidor) se refaz.
  if (rescheduled.size > 0) {
    items = items.filter((t) => !rescheduled.has(t.id) || inWindow(t.dueDate, query));
    items.sort((a, b) => (a.dueDate < b.dueDate ? 1 : a.dueDate > b.dueDate ? -1 : b.id - a.id));
  }
  // Quem trocou de categoria deixa de combinar com o filtro de categoria da tela.
  if (query.categoryId) {
    items = items.filter((t) => matchesCategory(t, query.categoryId as number));
  }
  // Itens que mudaram de status deixam de combinar com o filtro de status da tela.
  if (query.status) {
    items = items.filter((t) => t.status === query.status);
  }
  if (query.tagIds && query.tagIds.length > 0) {
    const wanted = new Set(query.tagIds);
    items = items.filter((t) => (t.tags ?? []).some((tag) => wanted.has(tag.id)));
  }
  const searchTerm = query.q?.trim().toLowerCase();
  if (searchTerm) {
    items = items.filter(
      (t) =>
        t.description.toLowerCase().includes(searchTerm) ||
        (t.notes ?? '').toLowerCase().includes(searchTerm),
    );
  }
  const dropped = initial - items.length;

  let sequence = 0;
  const created: Transaction[] = [];
  for (const op of live) {
    if (op.kind !== 'CREATE_GROUP') {
      continue;
    }
    const body = op.body as GroupBody;
    sequence++;
    const income = isIncome(body.categoryId, ctx);
    // Receita em cartão ou crediário o servidor recusa: não se fabrica o efeito dela na lista.
    const createAccount = ctx.accounts.find((a) => a.id === body.accountId);
    if (income && createAccount && !holdsBalance(createAccount)) {
      continue;
    }
    const rows = rowsFor(body, ctx);
    const distributedSplits = computeRowSplits(body.splits, rows);
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      const rowSplits = distributedSplits?.[rowIndex];
      const rowCategoryId = rowSplits && rowSplits.length > 0 ? primarySplitCategoryId(rowSplits) : body.categoryId;
      // Receita com data de hoje ou anterior já entra na conta; a futura fica a receber até a data. Despesa com
      // "dar baixa hoje" nasce paga na data do vencimento.
      const settled = (income && row.dueDate <= ctx.today) || paidOnCreate(body, row, income, ctx);
      const cleanNotes = body.notes?.trim();
      const resolvedTags = body.tagIds && body.tagIds.length > 0 ? resolveTags(body.tagIds, ctx) : [];
      const tx = {
        // Faixa maior que o teto de ocorrências por grupo: identificadores nunca se repetem.
        id: -(sequence * 10_000 + row.number),
        groupId: -sequence,
        accountId: body.accountId,
        categoryId: rowCategoryId,
        description: body.description,
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        tags: resolvedTags,
        ...(rowSplits && rowSplits.length > 0 ? { splits: rowSplits } : {}),
        recurrenceType: body.recurrenceType,
        ...(body.recurrenceType === 'FIXED' ? { recurrenceFrequency: body.recurrenceFrequency ?? 'MONTHLY' } : {}),
        installmentNumber: row.number,
        totalInstallments: row.total,
        amount: row.amount,
        dueDate: row.dueDate,
        status: settled ? 'PAID' : 'PENDING',
        ...(settled ? { paymentDate: row.dueDate } : {}),
        overdue: !income && !settled && row.dueDate < ctx.today,
        version: -1,
      } as Transaction;
      if (matches(tx, query, ctx)) {
        created.push(tx);
      }
    }
  }

  // Os criados no aparelho são os mais novos: no mesmo vencimento ficam antes dos que já estavam na lista.
  for (const tx of created) {
    const at = items.findIndex((t) => t.dueDate <= tx.dueDate);
    items.splice(at === -1 ? items.length : at, 0, tx);
  }
  return { ...page, content: items, totalElements: page.totalElements - dropped + created.length };
}

/**
 * Valor e vencimento editados, pelas regras do servidor: no cartão o vencimento vem da fatura; receita fora
 * de cartão reavalia o status só quando a data muda. Devolve se o vencimento mudou.
 */
function editTransaction(item: Transaction, body: EditBody, ctx: OverlayContext): boolean {
  const card = ctx.accounts.find((a) => a.id === item.accountId)?.type === 'CREDIT_CARD';
  if (body.amount) {
    item.amount = body.amount;
  }
  if (!body.dueDate || body.dueDate === item.dueDate || card) {
    return false;
  }
  item.dueDate = body.dueDate;
  if (isIncome(item.categoryId, ctx)) {
    item.overdue = false;
    if (item.dueDate > ctx.today) {
      item.status = 'PENDING';
      delete item.paymentDate;
    } else {
      item.status = 'PAID';
      item.paymentDate = item.dueDate;
    }
  } else {
    item.overdue = item.status !== 'PAID' && item.dueDate < ctx.today;
  }
  return true;
}

/** O que a exclusão do grupo remove: as pendentes; receita avulsa fora de cartão sai por inteiro, mesmo recebida. */
function removedByDelete(item: Transaction, ctx: OverlayContext): boolean {
  const card = ctx.accounts.find((a) => a.id === item.accountId)?.type === 'CREDIT_CARD';
  if (!card && item.recurrenceType === 'VARIABLE' && isIncome(item.categoryId, ctx)) {
    return true;
  }
  return item.status !== 'PAID';
}

function isIncome(categoryId: number, ctx: OverlayContext): boolean {
  return ctx.categories.find((c) => c.id === categoryId)?.type === 'INCOME';
}

/** O vencimento está no mês e no período da consulta (quando informados; os dois juntos valem como E). */
function inWindow(dueDate: string, query: OverlayQuery): boolean {
  if (query.month && dueDate.slice(0, 7) !== query.month) {
    return false;
  }
  if (query.dateFrom && dueDate < query.dateFrom) {
    return false;
  }
  return !query.dateTo || dueDate <= query.dateTo;
}

/** Mesmas condições do servidor para pagar na criação: despesa avulsa, fora de cartão, vencimento até hoje. */
function paidOnCreate(body: GroupBody, row: Row, income: boolean, ctx: OverlayContext): boolean {
  if (body.payNow !== true || income || row.dueDate > ctx.today) {
    return false;
  }
  const single = body.recurrenceType === 'VARIABLE' || (body.recurrenceType === 'INSTALLMENT' && (body.totalInstallments ?? 1) === 1);
  const account = ctx.accounts.find((a) => a.id === body.accountId);
  return single && !!account && holdsBalance(account);
}

function matches(tx: Transaction, query: OverlayQuery, ctx: OverlayContext): boolean {
  if (!inWindow(tx.dueDate, query)) {
    return false;
  }
  if (query.accountId && tx.accountId !== query.accountId) {
    return false;
  }
  // Titular efetivo, como no servidor: o cartão já vem com o do banco; ausente vale pessoa física.
  if (query.holderType && (ctx.accounts.find((a) => a.id === tx.accountId)?.holderType ?? 'PF') !== query.holderType) {
    return false;
  }
  if (query.categoryId && !matchesCategory(tx, query.categoryId)) {
    return false;
  }
  if (query.status && tx.status !== query.status) {
    return false;
  }
  if (query.recurrenceType && tx.recurrenceType !== query.recurrenceType) {
    return false;
  }
  if (query.kind && ctx.categories.find((c) => c.id === tx.categoryId)?.type !== query.kind) {
    return false;
  }
  if (query.tagIds && query.tagIds.length > 0) {
    const wanted = new Set(query.tagIds);
    if (!(tx.tags ?? []).some((tag) => wanted.has(tag.id))) {
      return false;
    }
  }
  const searchTerm = query.q?.trim().toLowerCase();
  if (
    searchTerm &&
    !tx.description.toLowerCase().includes(searchTerm) &&
    !(tx.notes ?? '').toLowerCase().includes(searchTerm)
  ) {
    return false;
  }
  return true;
}

function resolveTags(tagIds: number[], ctx: OverlayContext): Tag[] {
  const byId = new Map((ctx.tags ?? []).map((t) => [t.id, t]));
  const result: Tag[] = [];
  const seen = new Set<number>();
  for (const id of tagIds) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const tag = byId.get(id);
    if (tag) {
      result.push(tag);
    }
  }
  return result;
}

function applyGroupNotesAndTags(target: Transaction, body: EditBody, ctx: OverlayContext): void {
  if (body.notes !== undefined) {
    const trimmed = body.notes.trim();
    if (trimmed) {
      target.notes = trimmed;
    } else {
      delete target.notes;
    }
  }
  if (body.tagIds !== undefined) {
    target.tags = resolveTags(body.tagIds, ctx);
  }
}

function rowsFor(body: GroupBody, ctx: OverlayContext): Row[] {
  const account = ctx.accounts.find((a) => a.id === body.accountId);
  const card = account?.type === 'CREDIT_CARD' && account.closingDay !== undefined && account.dueDay !== undefined;
  const closingDay = card ? account.closingDay : undefined;
  const dueDay = card ? account.dueDay : undefined;

  if (body.recurrenceType === 'INSTALLMENT') {
    const count = body.totalInstallments ?? 1;
    // Total menor que um centavo por parcela: o servidor recusa e nenhuma linha local é fabricada.
    try {
      return scheduleInstallments({
        closingDay,
        dueDay,
        purchaseDate: body.purchaseDate,
        firstDueDate: body.firstDueDate,
        total: body.totalAmount,
        count,
      }).map((p) => ({ number: p.number, total: count, amount: p.amount, dueDate: p.dueDate }));
    } catch {
      return [];
    }
  }
  if (body.recurrenceType === 'FIXED') {
    const frequency = body.recurrenceFrequency ?? 'MONTHLY';
    const dueDateOf = (index: number): string =>
      card
        ? invoiceDueDate(recurrenceDueDate(body.purchaseDate, frequency, index), closingDay as number, dueDay as number)
        : recurrenceDueDate(body.firstDueDate ?? body.purchaseDate, frequency, index);
    // Mesmo horizonte do servidor: mês corrente mais 11, com ao menos uma ocorrência em mês futuro.
    const current = ctx.today.slice(0, 7);
    const horizon = monthlyDueDate(ctx.today, 11, 1).slice(0, 7);
    const rows: Row[] = [];
    for (let i = 0; i <= MAX_FIXED_ROWS; i++) {
      const dueDate = dueDateOf(i);
      if (i > 0 && dueDate.slice(0, 7) > horizon && dueDateOf(i - 1).slice(0, 7) > current) {
        return rows;
      }
      rows.push({ number: i + 1, total: 1, amount: body.totalAmount, dueDate });
    }
    // Acima do teto o servidor recusa: nada é fabricado.
    return [];
  }
  const dueDate = card ? invoiceDueDate(body.purchaseDate, closingDay as number, dueDay as number) : (body.firstDueDate ?? body.purchaseDate);
  return [{ number: 1, total: 1, amount: body.totalAmount, dueDate }];
}

function matchesCategory(tx: Transaction, categoryId: number): boolean {
  return tx.categoryId === categoryId || (tx.splits ?? []).some((s) => s.categoryId === categoryId);
}

function toSyntheticSplits(inputs: readonly TransactionSplitInput[]): TransactionSplit[] {
  return inputs.map((s, idx) => ({
    id: -(idx + 1),
    categoryId: s.categoryId,
    amount: s.amount,
    ...(s.note?.trim() ? { note: s.note.trim() } : {}),
  }));
}

function computeRowSplits(
  inputs: readonly TransactionSplitInput[] | undefined,
  rows: readonly Row[],
): TransactionSplit[][] | null {
  if (!inputs || inputs.length < 2 || rows.length === 0) {
    return null;
  }
  if (rows.length === 1) {
    return [toSyntheticSplits(inputs)];
  }
  try {
    const allocated = distributeSplitsAcrossInstallments(
      inputs.map((s) => s.amount),
      rows.map((r) => r.amount),
    );
    return allocated.map((amounts) =>
      inputs.map((s, idx) => ({
        id: -(idx + 1),
        categoryId: s.categoryId,
        amount: amounts[idx],
        ...(s.note?.trim() ? { note: s.note.trim() } : {}),
      })),
    );
  } catch {
    return null;
  }
}
