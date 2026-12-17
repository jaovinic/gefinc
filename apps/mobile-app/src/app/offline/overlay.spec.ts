import type { Account, Category, Transaction, TransactionPage } from '@gefinc/core-models';
import { OverlayContext, applyPending, isPendingChange, isPendingRow } from './overlay';
import type { PendingOp } from './pending-queue';

const accounts: Account[] = [
  { id: 1, name: 'Itaú', type: 'CHECKING', active: true, version: 0, openingBalance: '0.00' },
  { id: 2, name: 'Nubank', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, active: true, version: 0, openingBalance: '0.00' },
  { id: 3, name: 'Casas Bahia', type: 'STORE_CREDIT', active: true, version: 0, openingBalance: '0.00' },
];
const categories: Category[] = [
  { id: 10, name: 'Alimentação', type: 'EXPENSE', colorHex: '#F97316' },
  { id: 20, name: 'Salário', type: 'INCOME', colorHex: '#00E599' },
];
const ctx: OverlayContext = { accounts, categories, today: '2026-11-10' };

const empty = (): TransactionPage => ({ content: [], page: 0, size: 25, totalElements: 0 });
const item = (over: Partial<Transaction>): Transaction =>
  ({
    id: 5, groupId: 50, accountId: 1, categoryId: 10, description: 'Luz', recurrenceType: 'VARIABLE',
    installmentNumber: 1, totalInstallments: 1, amount: '90.50', dueDate: '2026-11-15', status: 'PENDING',
    overdue: false, version: 0, ...over,
  }) as Transaction;
const create = (body: object, state: PendingOp['state'] = 'PENDING'): PendingOp => ({
  id: 'op-' + Math.random(), kind: 'CREATE_GROUP', method: 'POST', schema: 2, path: '/transaction-groups', body, createdAt: 1, state, label: 'novo',
});
const editTx = (id: number, body: object, createdAt = 2, state: PendingOp['state'] = 'PENDING'): PendingOp => ({
  id: 'e' + id + createdAt, kind: 'EDIT_TX', method: 'PATCH', schema: 2, path: `/transactions/${id}`, body: { version: 0, ...body }, createdAt, state, label: 'editar',
  entity: { type: 'TRANSACTION', id },
});
const editGroup = (id: number, body: object, createdAt = 2): PendingOp => ({
  id: 'g' + id, kind: 'EDIT_GROUP', method: 'PUT', schema: 2, path: `/transaction-groups/${id}`, body: { version: 0, ...body }, createdAt, state: 'PENDING', label: 'editar grupo',
  entity: { type: 'GROUP', id },
});
const deleteGroup = (id: number, createdAt = 3, state: PendingOp['state'] = 'PENDING'): PendingOp => ({
  id: 'd' + id, kind: 'DELETE_GROUP', method: 'DELETE', schema: 2, path: `/transaction-groups/${id}?confirm=true`, body: null, createdAt, state, label: 'excluir',
  entity: { type: 'GROUP', id },
});
const pageOf = (...content: Transaction[]): TransactionPage => ({ content, page: 0, size: 25, totalElements: content.length });
const base = { description: 'Mercado', accountId: 1, categoryId: 10, purchaseDate: '2026-11-08' };

describe('applyPending (lista de lançamentos com as operações ainda não enviadas)', () => {
  it('lançamento avulso novo aparece na lista do mês, marcado como pendente de envio', () => {
    const op = create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '150.00', firstDueDate: '2026-11-12' });

    const result = applyPending(empty(), [op], ctx, { month: '2026-11' });

    expect(result.totalElements).toBe(1);
    const row = result.content[0];
    expect(isPendingRow(row)).toBe(true);
    expect(row).toMatchObject({
      description: 'Mercado', amount: '150.00', dueDate: '2026-11-12', status: 'PENDING', accountId: 1, categoryId: 10,
      recurrenceType: 'VARIABLE', installmentNumber: 1, totalInstallments: 1, overdue: false,
    });
    expect(applyPending(empty(), [op], ctx, { month: '2026-12' }).content).toHaveLength(0);
  });

  it('parcelado gera as parcelas pelas regras do pacote utils (resto de centavos na primeira)', () => {
    const op = create({ ...base, recurrenceType: 'INSTALLMENT', totalAmount: '100.00', totalInstallments: 3, firstDueDate: '2026-11-12' });

    const nov = applyPending(empty(), [op], ctx, { month: '2026-11' }).content;
    const dec = applyPending(empty(), [op], ctx, { month: '2026-12' }).content;
    const jan = applyPending(empty(), [op], ctx, { month: '2027-01' }).content;

    expect([nov[0].amount, dec[0].amount, jan[0].amount]).toEqual(['33.34', '33.33', '33.33']);
    expect([nov[0].installmentNumber, dec[0].installmentNumber, jan[0].installmentNumber]).toEqual([1, 2, 3]);
    expect(jan[0]).toMatchObject({ totalInstallments: 3, dueDate: '2027-01-12' });
  });

  it('cartão com 10 parcelas atravessa a virada de ano: uma linha por mês, com número e total', () => {
    const op = create({
      ...base, accountId: 2, recurrenceType: 'INSTALLMENT', totalAmount: '1000.00', totalInstallments: 10, purchaseDate: '2026-11-12',
    });

    const all = applyPending(empty(), [op], ctx, {}).content;
    expect(all).toHaveLength(10);
    // Do vencimento mais recente ao mais antigo, como a lista do servidor.
    expect(all.map((r) => r.dueDate)).toEqual([
      '2027-09-17', '2027-08-17', '2027-07-17', '2027-06-17', '2027-05-17',
      '2027-04-17', '2027-03-17', '2027-02-17', '2027-01-17', '2026-12-17',
    ]);
    expect(all.map((r) => r.installmentNumber)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(all.every((r) => r.totalInstallments === 10 && r.amount === '100.00')).toBe(true);
    expect(applyPending(empty(), [op], ctx, { month: '2027-01' }).content).toMatchObject([{ installmentNumber: 2, dueDate: '2027-01-17' }]);
  });

  it('parcelado com total menor que um centavo por parcela não quebra a lista nem fabrica linhas', () => {
    const invalid = create({ ...base, accountId: 2, recurrenceType: 'INSTALLMENT', totalAmount: '0.05', totalInstallments: 10 });
    const existing = item({ id: 7 });
    const page = { ...empty(), content: [existing], totalElements: 1 };

    const result = applyPending(page, [invalid], ctx, { month: '2026-11' });

    expect(result.content).toEqual([existing]);
    expect(result.totalElements).toBe(1);
  });

  it('no cartão o vencimento vem da fatura, ignorando a data informada', () => {
    const op = create({ ...base, accountId: 2, recurrenceType: 'VARIABLE', totalAmount: '60.00', purchaseDate: '2026-11-12' });

    const result = applyPending(empty(), [op], ctx, { month: '2026-12' });

    expect(result.content[0].dueDate).toBe('2026-12-17');
  });

  it('lançamento fixo aparece nos 12 meses a partir do primeiro vencimento', () => {
    const op = create({ ...base, recurrenceType: 'FIXED', totalAmount: '99.90', firstDueDate: '2026-11-12' });

    expect(applyPending(empty(), [op], ctx, { month: '2027-10' }).content).toHaveLength(1);
    expect(applyPending(empty(), [op], ctx, { month: '2027-11' }).content).toHaveLength(0);
    expect(applyPending(empty(), [op], ctx, { month: '2026-10' }).content).toHaveLength(0);
    expect(applyPending(empty(), [op], ctx, { month: '2027-03' }).content[0]).toMatchObject({ recurrenceType: 'FIXED', dueDate: '2027-03-12' });
  });

  describe('lançamento fixo criado sem conexão, com repetição', () => {
    const fixed = (over: object) =>
      create({ ...base, recurrenceType: 'FIXED', totalAmount: '50.00', firstDueDate: '2026-11-12', ...over });
    const dates = (rows: Transaction[]) => rows.map((t) => t.dueDate).reverse();

    it('semanal: várias no mesmo mês, até o horizonte do servidor, com número e identificador únicos', () => {
      const rows = applyPending(empty(), [fixed({ recurrenceFrequency: 'WEEKLY' })], ctx, {}).content;

      expect(rows).toHaveLength(51);
      expect(dates(rows).slice(0, 4)).toEqual(['2026-11-12', '2026-11-19', '2026-11-26', '2026-12-03']);
      expect(rows[0]).toMatchObject({ dueDate: '2027-10-28', installmentNumber: 51, totalInstallments: 1, recurrenceFrequency: 'WEEKLY' });
      expect(new Set(rows.map((t) => t.id)).size).toBe(51);
      expect(new Set(rows.map((t) => t.installmentNumber)).size).toBe(51);
    });

    it('cada repetição segue o calendário e garante uma ocorrência futura', () => {
      const of = (frequency: string, firstDueDate: string) =>
        dates(applyPending(empty(), [fixed({ recurrenceFrequency: frequency, firstDueDate })], ctx, {}).content);

      expect(of('BIWEEKLY', '2026-11-12')).toHaveLength(26);
      expect(of('QUARTERLY', '2026-11-30')).toEqual(['2026-11-30', '2027-02-28', '2027-05-30', '2027-08-30']);
      expect(of('SEMIANNUAL', '2026-11-05')).toEqual(['2026-11-05', '2027-05-05']);
      expect(of('ANNUAL', '2026-11-05')).toEqual(['2026-11-05', '2027-11-05']);
      expect(of('ANNUAL', '2027-03-05')).toEqual(['2027-03-05']);
    });

    it('sem o campo é mensal, e o horizonte conta a partir de hoje', () => {
      const rows = applyPending(empty(), [fixed({ firstDueDate: '2026-09-12' })], ctx, {}).content;

      expect(rows).toHaveLength(14);
      expect(rows[0]).toMatchObject({ dueDate: '2027-10-12', recurrenceFrequency: 'MONTHLY' });
    });

    it('semanal no cartão: o vencimento da fatura se repete e a ocorrência mais nova vem primeiro', () => {
      const rows = applyPending(empty(), [fixed({ accountId: 2, recurrenceFrequency: 'WEEKLY', purchaseDate: '2026-11-12', firstDueDate: undefined })], ctx, {
        month: '2026-12',
      }).content;

      expect(rows.map((t) => t.dueDate)).toEqual(Array(5).fill('2026-12-17'));
      expect(rows.map((t) => t.installmentNumber)).toEqual([5, 4, 3, 2, 1]);
    });

    it('não fabrica linhas quando a data é antiga demais para o servidor aceitar', () => {
      expect(applyPending(empty(), [fixed({ recurrenceFrequency: 'WEEKLY', firstDueDate: '1990-01-01' })], ctx, {}).content).toHaveLength(0);
    });
  });

  it('marca como atrasado o que já venceu', () => {
    const op = create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-05' });

    expect(applyPending(empty(), [op], ctx, { month: '2026-11' }).content[0].overdue).toBe(true);
  });

  it('mantém a ordem por vencimento (do mais recente ao mais antigo) junto com os itens do servidor', () => {
    const op = create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-12' });
    const page = { content: [item({ id: 2, dueDate: '2026-11-20' }), item({ id: 1, dueDate: '2026-11-05' })], page: 0, size: 25, totalElements: 2 };

    const result = applyPending(page, [op], ctx, { month: '2026-11' });

    expect(result.content.map((t) => t.dueDate)).toEqual(['2026-11-20', '2026-11-12', '2026-11-05']);
    expect(result.totalElements).toBe(3);
  });

  it('o criado no aparelho vem antes dos do servidor com o mesmo vencimento (identificador maior primeiro)', () => {
    const op = create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-12', description: 'Novo' });
    const other = create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-12', description: 'Mais novo' });
    other.createdAt = 2;
    const page = pageOf(item({ id: 1, dueDate: '2026-11-12', description: 'Servidor' }));

    const result = applyPending(page, [op, other], ctx, { month: '2026-11' });

    expect(result.content.map((t) => t.description)).toEqual(['Mais novo', 'Novo', 'Servidor']);
  });

  it('pagar marca o item como pago e desfazer volta a pendente', () => {
    const pay: PendingOp = { id: 'p', kind: 'PAY', method: 'POST', schema: 2, path: '/transactions/5/pay', body: { paymentDate: '2026-11-10' }, createdAt: 2, state: 'PENDING', label: 'pagar' };
    const unpay: PendingOp = { id: 'u', kind: 'UNPAY', method: 'POST', schema: 2, path: '/transactions/6/unpay', body: null, createdAt: 3, state: 'PENDING', label: 'desfazer' };
    const page = { content: [item({ id: 5 }), item({ id: 6, status: 'PAID', paymentDate: '2026-11-01' })], page: 0, size: 25, totalElements: 2 };

    const [paid, undone] = applyPending(page, [pay, unpay], ctx, { month: '2026-11' }).content;

    expect(paid).toMatchObject({ id: 5, status: 'PAID', paymentDate: '2026-11-10', overdue: false });
    expect(undone.status).toBe('PENDING');
    expect(undone.paymentDate).toBeUndefined();
  });

  it('aplica os filtros da consulta também sobre o que mudou localmente', () => {
    const pay: PendingOp = { id: 'p', kind: 'PAY', method: 'POST', schema: 2, path: '/transactions/5/pay', body: { paymentDate: '2026-11-10' }, createdAt: 2, state: 'PENDING', label: 'pagar' };
    const page = { content: [item({ id: 5 }), item({ id: 7, description: 'Água' })], page: 0, size: 25, totalElements: 2 };
    const newIncome = create({ ...base, categoryId: 20, recurrenceType: 'VARIABLE', totalAmount: '5000.00', firstDueDate: '2026-11-12' });
    const newOnCard = create({ ...base, accountId: 2, recurrenceType: 'VARIABLE', totalAmount: '10.00', purchaseDate: '2026-11-01' });

    const pending = applyPending(page, [pay, newIncome], ctx, { month: '2026-11', status: 'PENDING' });
    expect(pending.content.map((t) => t.id).filter((id) => id > 0)).toEqual([7]);
    expect(pending.content.some((t) => isPendingRow(t) && t.categoryId === 20)).toBe(true);
    expect(pending.totalElements).toBe(2);

    expect(applyPending(empty(), [newIncome], ctx, { month: '2026-11', kind: 'EXPENSE' }).content).toHaveLength(0);
    expect(applyPending(empty(), [newIncome], ctx, { month: '2026-11', kind: 'INCOME' }).content).toHaveLength(1);
    expect(applyPending(empty(), [newOnCard], ctx, { month: '2026-11', accountId: 1 }).content).toHaveLength(0);
    expect(applyPending(empty(), [newOnCard], ctx, { month: '2026-11', categoryId: 20 }).content).toHaveLength(0);
    expect(applyPending(empty(), [newIncome], ctx, { month: '2026-11', status: 'PAID' }).content).toHaveLength(0);
  });

  describe('filtro por titular', () => {
    const holders: Account[] = [
      { id: 1, name: 'Itaú', type: 'CHECKING', holderType: 'PF', active: true, version: 0, openingBalance: '0.00' },
      { id: 4, name: 'Caixa da loja', type: 'CASH', holderType: 'PJ', active: true, version: 0, openingBalance: '0.00' },
      { id: 5, name: 'Cartão PJ', type: 'CREDIT_CARD', holderType: 'PJ', closingDay: 10, dueDay: 17, active: true, version: 0, openingBalance: '0.00' },
      // Cópia local antiga: sem o campo.
      { id: 6, name: 'Carteira', type: 'CASH', active: true, version: 0, openingBalance: '0.00' },
    ];
    const ops = [1, 4, 5, 6].map((accountId) =>
      create({ ...base, accountId, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-12' }),
    );
    const accountsOf = (holderType?: 'PF' | 'PJ') =>
      applyPending(empty(), ops, { ...ctx, accounts: holders }, { holderType })
        .content.map((t) => t.accountId)
        .sort();

    it('mostra o lançamento local só no titular da conta, e sem o campo vale pessoa física', () => {
      expect(accountsOf('PF')).toEqual([1, 6]);
      expect(accountsOf('PJ')).toEqual([4, 5]);
      expect(accountsOf()).toEqual([1, 4, 5, 6]);
    });
  });

  describe('receita criada sem conexão', () => {
    const incomeBody = { description: 'Salário', accountId: 1, categoryId: 20, recurrenceType: 'VARIABLE', totalAmount: '5000.00' };

    it('com data de hoje ou anterior já entra como recebida, com a data do recebimento', () => {
      const today = create({ ...incomeBody, purchaseDate: '2026-11-10', firstDueDate: '2026-11-10' });
      const past = create({ ...incomeBody, purchaseDate: '2026-11-05', firstDueDate: '2026-11-05' });

      const [now] = applyPending(empty(), [today], ctx, { month: '2026-11' }).content;
      const [before] = applyPending(empty(), [past], ctx, { month: '2026-11' }).content;

      expect(now).toMatchObject({ status: 'PAID', paymentDate: '2026-11-10', overdue: false });
      expect(before).toMatchObject({ status: 'PAID', paymentDate: '2026-11-05', overdue: false });
    });

    it('com data futura fica a receber, sem atraso', () => {
      const future = create({ ...incomeBody, purchaseDate: '2026-11-20', firstDueDate: '2026-11-20' });
      const [row] = applyPending(empty(), [future], ctx, { month: '2026-11' }).content;
      expect(row).toMatchObject({ status: 'PENDING', overdue: false });
      expect(row.paymentDate).toBeUndefined();
    });

    it('não depende de settled (ignorado se vier numa operação antiga)', () => {
      const old = create({ ...incomeBody, settled: false, purchaseDate: '2026-11-08', firstDueDate: '2026-11-08' });
      const [row] = applyPending(empty(), [old], ctx, { month: '2026-11' }).content;
      expect(row.status).toBe('PAID');
    });

    it('fixa entra recebida nos meses até hoje e a receber nos futuros', () => {
      const fixed = create({ ...incomeBody, recurrenceType: 'FIXED', purchaseDate: '2026-10-05', firstDueDate: '2026-10-05' });
      const oct = applyPending(empty(), [fixed], ctx, { month: '2026-10' }).content[0];
      const dec = applyPending(empty(), [fixed], ctx, { month: '2026-12' }).content[0];
      expect(oct.status).toBe('PAID');
      expect(dec.status).toBe('PENDING');
    });

    it('em cartão não é fabricada na lista (o servidor a recusa)', () => {
      const onCard = create({ ...incomeBody, accountId: 2, purchaseDate: '2026-11-08' });
      expect(applyPending(empty(), [onCard], ctx, { month: '2026-11' }).content).toHaveLength(0);
    });

    it('despesa vencida continua atrasada e despesa nunca nasce paga', () => {
      const expense = create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-05' });
      const [row] = applyPending(empty(), [expense], ctx, { month: '2026-11' }).content;
      expect(row).toMatchObject({ status: 'PENDING', overdue: true });
    });

    it('desfazer o recebimento de uma receita futura não a deixa atrasada', () => {
      const unpay: PendingOp = { id: 'u', kind: 'UNPAY', method: 'POST', schema: 2, path: '/transactions/5/unpay', body: null, createdAt: 2, state: 'PENDING', label: 'desfazer' };
      const page = { content: [item({ id: 5, categoryId: 20, status: 'PAID', dueDate: '2026-11-05', paymentDate: '2026-11-01' })], page: 0, size: 25, totalElements: 1 };
      const [row] = applyPending(page, [unpay], ctx, { month: '2026-11' }).content;
      expect(row).toMatchObject({ status: 'PENDING', overdue: false });
    });
  });

  it('ignora operações recusadas e não altera a página original', () => {
    const rejected = create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-12' }, 'REJECTED');
    const original = empty();

    const result = applyPending(original, [rejected], ctx, { month: '2026-11' });

    expect(result.content).toHaveLength(0);
    expect(original.content).toHaveLength(0);
  });

  describe('edição e exclusão sem conexão (fase B)', () => {
    it('editar valor e vencimento altera o item da lista e o marca como pendente de envio, sem mexer na página original', () => {
      const original = pageOf(item({ id: 5 }), item({ id: 6, description: 'Água' }));

      const result = applyPending(original, [editTx(5, { amount: '99.00', dueDate: '2026-11-20' })], ctx, { month: '2026-11' });

      const edited = result.content.find((t) => t.id === 5) as Transaction;
      const untouched = result.content.find((t) => t.id === 6) as Transaction;
      expect(edited).toMatchObject({ id: 5, amount: '99.00', dueDate: '2026-11-20', status: 'PENDING', overdue: false });
      expect(isPendingChange(edited)).toBe(true);
      expect(isPendingRow(edited)).toBe(false);
      expect(isPendingChange(untouched)).toBe(false);
      expect(original.content[0]).toMatchObject({ amount: '90.50', dueDate: '2026-11-15' });
      expect(isPendingChange(original.content[0])).toBe(false);
      expect(result.totalElements).toBe(2);
    });

    it('editar o grupo troca a categoria dos itens, menos a dos divididos entre categorias', () => {
      const splits = [
        { id: 1, categoryId: 10, amount: '60.00' },
        { id: 2, categoryId: 11, amount: '30.50' },
      ];
      const page = pageOf(item({ id: 5, splits }), item({ id: 6 }));

      const result = applyPending(page, [editGroup(50, { description: 'Energia', categoryId: 11 })], ctx, { month: '2026-11' });

      const divided = result.content.find((t) => t.id === 5) as Transaction;
      const single = result.content.find((t) => t.id === 6) as Transaction;
      expect(divided).toMatchObject({ description: 'Energia', categoryId: 10, splits });
      expect(single).toMatchObject({ description: 'Energia', categoryId: 11 });
      expect(isPendingChange(divided)).toBe(true);
    });

    it('editar só o valor mantém o vencimento; só o vencimento mantém o valor', () => {
      const page = pageOf(item({ id: 5 }));

      const [amountOnly] = applyPending(page, [editTx(5, { amount: '10.00' })], ctx, { month: '2026-11' }).content;
      const [dueOnly] = applyPending(page, [editTx(5, { dueDate: '2026-11-25' })], ctx, { month: '2026-11' }).content;

      expect(amountOnly).toMatchObject({ amount: '10.00', dueDate: '2026-11-15' });
      expect(dueOnly).toMatchObject({ amount: '90.50', dueDate: '2026-11-25' });
    });

    it('novo vencimento no passado deixa a despesa atrasada; no futuro, não', () => {
      const page = pageOf(item({ id: 5, dueDate: '2026-11-15' }));

      expect(applyPending(page, [editTx(5, { dueDate: '2026-11-02' })], ctx, { month: '2026-11' }).content[0].overdue).toBe(true);
      expect(applyPending(pageOf(item({ id: 5, dueDate: '2026-11-02', overdue: true })), [editTx(5, { dueDate: '2026-11-30' })], ctx, { month: '2026-11' }).content[0].overdue).toBe(false);
    });

    it('receita fora de cartão reavalia o status pela data nova (como o servidor): até hoje recebida; futura, a receber', () => {
      const income = pageOf(item({ id: 5, categoryId: 20, dueDate: '2026-11-25' }));
      const received = pageOf(item({ id: 5, categoryId: 20, status: 'PAID', dueDate: '2026-11-05', paymentDate: '2026-11-05' }));

      const [now] = applyPending(income, [editTx(5, { dueDate: '2026-11-08' })], ctx, { month: '2026-11' }).content;
      const [later] = applyPending(received, [editTx(5, { dueDate: '2026-11-28' })], ctx, { month: '2026-11' }).content;
      const [sameDate] = applyPending(received, [editTx(5, { amount: '1.00' })], ctx, { month: '2026-11' }).content;

      expect(now).toMatchObject({ status: 'PAID', paymentDate: '2026-11-08', overdue: false });
      expect(later).toMatchObject({ status: 'PENDING', overdue: false });
      expect(later.paymentDate).toBeUndefined();
      expect(sameDate).toMatchObject({ status: 'PAID', paymentDate: '2026-11-05' });
    });

    it('mudar o vencimento para outro mês tira o item da lista do mês consultado', () => {
      const page = pageOf(item({ id: 5 }), item({ id: 6, description: 'Água' }));

      const result = applyPending(page, [editTx(5, { dueDate: '2026-12-02' })], ctx, { month: '2026-11' });

      expect(result.content.map((t) => t.id)).toEqual([6]);
      expect(result.totalElements).toBe(1);
      expect(applyPending(page, [editTx(5, { dueDate: '2026-12-02' })], ctx, {}).content.find((t) => t.id === 5)?.dueDate).toBe('2026-12-02');
    });

    it('reordena por vencimento depois da edição', () => {
      const page = pageOf(item({ id: 5, dueDate: '2026-11-05' }), item({ id: 6, dueDate: '2026-11-10' }));

      const result = applyPending(page, [editTx(5, { dueDate: '2026-11-20' })], ctx, { month: '2026-11' });

      expect(result.content.map((t) => t.id)).toEqual([5, 6]);
    });

    it('edições encadeadas valem na ordem em que foram feitas; recusadas não entram', () => {
      const page = pageOf(item({ id: 5 }));

      const [row] = applyPending(page, [editTx(5, { amount: '20.00' }, 2), editTx(5, { amount: '30.00' }, 3), editTx(5, { amount: '40.00' }, 4, 'REJECTED')], ctx, { month: '2026-11' }).content;

      expect(row.amount).toBe('30.00');
    });

    it('editar o grupo muda descrição e categoria das ocorrências do grupo e as marca', () => {
      const page = pageOf(item({ id: 5, groupId: 50 }), item({ id: 6, groupId: 51 }));

      const [edited, other] = applyPending(page, [editGroup(50, { description: 'Supermercado', categoryId: 20 })], ctx, { month: '2026-11' }).content;

      expect(edited).toMatchObject({ description: 'Supermercado', categoryId: 20 });
      expect(isPendingChange(edited)).toBe(true);
      expect(other.description).toBe('Luz');
    });

    it('excluir o grupo tira da lista as ocorrências pendentes e mantém as já pagas (como o servidor)', () => {
      const page = pageOf(
        item({ id: 5, groupId: 50, recurrenceType: 'FIXED' }),
        item({ id: 6, groupId: 50, recurrenceType: 'FIXED', status: 'PAID', paymentDate: '2026-11-01' }),
        item({ id: 7, groupId: 51, description: 'Água' }),
      );

      const result = applyPending(page, [deleteGroup(50)], ctx, { month: '2026-11' });

      expect(result.content.map((t) => t.id)).toEqual([6, 7]);
      expect(result.totalElements).toBe(2);
    });

    it('receita avulsa fora de cartão é excluída por inteiro, mesmo recebida', () => {
      const page = pageOf(item({ id: 5, groupId: 50, categoryId: 20, status: 'PAID', paymentDate: '2026-11-01' }));

      expect(applyPending(page, [deleteGroup(50)], ctx, { month: '2026-11' }).content).toEqual([]);
    });

    it('excluir depois de pagar na fila: o pagamento (já aplicado na lista) preserva a ocorrência de despesa', () => {
      const pay: PendingOp = { id: 'p', kind: 'PAY', method: 'POST', schema: 2, path: '/transactions/5/pay', body: { paymentDate: '2026-11-10' }, createdAt: 2, state: 'PENDING', label: 'pagar' };
      const page = pageOf(item({ id: 5, groupId: 50 }));

      const result = applyPending(page, [pay, deleteGroup(50, 3)], ctx, { month: '2026-11' });

      expect(result.content.map((t) => [t.id, t.status])).toEqual([[5, 'PAID']]);
    });

    it('exclusão recusada não some com nada', () => {
      const page = pageOf(item({ id: 5, groupId: 50 }));

      expect(applyPending(page, [deleteGroup(50, 3, 'REJECTED')], ctx, { month: '2026-11' }).content).toHaveLength(1);
    });

    it('pagar ou desfazer também marcam o item como pendente de envio', () => {
      const pay: PendingOp = { id: 'p', kind: 'PAY', method: 'POST', schema: 2, path: '/transactions/5/pay', body: { paymentDate: '2026-11-10' }, createdAt: 2, state: 'PENDING', label: 'pagar' };

      const [row] = applyPending(pageOf(item({ id: 5 })), [pay], ctx, { month: '2026-11' }).content;

      expect(isPendingChange(row)).toBe(true);
    });

    it('item criado sem conexão não é marcado como alteração (já é pendente por inteiro)', () => {
      const [row] = applyPending(empty(), [create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-12' })], ctx, { month: '2026-11' }).content;

      expect(isPendingRow(row)).toBe(true);
      expect(isPendingChange(row)).toBe(false);
    });
  });

  it('só linhas criadas localmente têm identificador negativo', () => {
    expect(isPendingRow(item({ id: 5 }))).toBe(false);
    expect(isPendingRow(item({ id: -1 }))).toBe(true);
  });
});

describe('applyPending - período de vencimento', () => {
  const novo = (due: string, description: string) =>
    create({ ...base, description, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: due });

  it('o criado só aparece dentro do período, com limites inclusivos e podendo ter só um deles', () => {
    const ops = [novo('2026-11-04', 'Antes'), novo('2026-11-05', 'Inicio'), novo('2026-11-15', 'Fim'), novo('2026-11-16', 'Depois')];

    const both = applyPending(empty(), ops, ctx, { dateFrom: '2026-11-05', dateTo: '2026-11-15' }).content.map((t) => t.description);
    expect(both).toEqual(['Fim', 'Inicio']);
    expect(applyPending(empty(), ops, ctx, { dateFrom: '2026-11-15' }).content.map((t) => t.description)).toEqual(['Depois', 'Fim']);
    expect(applyPending(empty(), ops, ctx, { dateTo: '2026-11-05' }).content.map((t) => t.description)).toEqual(['Inicio', 'Antes']);
  });

  it('mês e período juntos valem como E', () => {
    const ops = [novo('2026-10-20', 'Outubro'), novo('2026-11-20', 'Novembro')];

    expect(applyPending(empty(), ops, ctx, { month: '2026-11', dateFrom: '2026-10-01' }).content.map((t) => t.description)).toEqual(['Novembro']);
    expect(applyPending(empty(), ops, ctx, { month: '2026-11', dateFrom: '2026-12-01' }).content).toHaveLength(0);
  });

  it('o item reagendado para fora do período sai da lista', () => {
    const page = pageOf(item({ id: 5, dueDate: '2026-11-05' }), item({ id: 6, dueDate: '2026-11-10' }));

    const result = applyPending(page, [editTx(5, { dueDate: '2026-12-20' })], ctx, { dateFrom: '2026-11-01', dateTo: '2026-11-30' });

    expect(result.content.map((t) => t.id)).toEqual([6]);
    expect(result.totalElements).toBe(1);
  });
});

describe('applyPending - dar baixa hoje na criação (payNow)', () => {
  const despesa = (over: object) => create({ ...base, recurrenceType: 'VARIABLE', totalAmount: '10.00', firstDueDate: '2026-11-10', payNow: true, ...over });

  it('despesa avulsa em conta com vencimento hoje aparece paga, com a data de pagamento e sem atraso', () => {
    const [row] = applyPending(empty(), [despesa({})], ctx, { month: '2026-11' }).content;

    expect(row).toMatchObject({ status: 'PAID', paymentDate: '2026-11-10', overdue: false, dueDate: '2026-11-10' });
  });

  it('vencimento passado também vale (pago na data do vencimento) e não fica atrasado', () => {
    const [row] = applyPending(empty(), [despesa({ firstDueDate: '2026-11-05' })], ctx, { month: '2026-11' }).content;

    expect(row).toMatchObject({ status: 'PAID', paymentDate: '2026-11-05', overdue: false });
  });

  it('parcelado em uma parcela conta como avulso', () => {
    const [row] = applyPending(empty(), [despesa({ recurrenceType: 'INSTALLMENT', totalInstallments: 1 })], ctx, { month: '2026-11' }).content;

    expect(row.status).toBe('PAID');
  });

  it('sem payNow, ou com payNow falso, continua pendente', () => {
    const rows = [
      ...applyPending(empty(), [despesa({ payNow: undefined })], ctx, { month: '2026-11' }).content,
      ...applyPending(empty(), [despesa({ payNow: false })], ctx, { month: '2026-11' }).content,
    ];

    expect(rows.map((r) => r.status)).toEqual(['PENDING', 'PENDING']);
    expect(rows.every((r) => r.paymentDate === undefined)).toBe(true);
  });

  it('cartão, receita, fixo, parcelado 2+ e vencimento futuro não são pagos (o servidor recusa)', () => {
    const cases = [
      despesa({ accountId: 2, purchaseDate: '2026-11-12' }),
      despesa({ categoryId: 20 }),
      despesa({ recurrenceType: 'FIXED' }),
      despesa({ recurrenceType: 'INSTALLMENT', totalInstallments: 3 }),
      despesa({ firstDueDate: '2026-11-11' }),
    ];
    for (const op of cases) {
      const paidRows = applyPending(empty(), [op], ctx, {}).content.filter((r) => r.status === 'PAID' && r.categoryId !== 20);
      expect(paidRows).toHaveLength(0);
    }
  });

  it('só entra na lista paga se combinar com o filtro de status', () => {
    expect(applyPending(empty(), [despesa({})], ctx, { month: '2026-11', status: 'PENDING' }).content).toHaveLength(0);
    expect(applyPending(empty(), [despesa({})], ctx, { month: '2026-11', status: 'PAID' }).content).toHaveLength(1);
  });

  it('crediário (STORE_CREDIT): PAY aplica paidFromAccountId, UNPAY limpa, receita e payNow são ignorados', () => {
    const payOp: PendingOp = {
      id: 'p-cred', kind: 'PAY', method: 'POST', schema: 2, path: '/transactions/5/pay',
      body: { paymentDate: '2026-11-10', paidFromAccountId: 1 }, createdAt: 2, state: 'PENDING', label: 'pagar',
      entity: { type: 'TRANSACTION', id: 5 },
    };
    const unpayOp: PendingOp = {
      id: 'u-cred', kind: 'UNPAY', method: 'POST', schema: 2, path: '/transactions/5/unpay',
      body: null, createdAt: 3, state: 'PENDING', label: 'desfazer',
      entity: { type: 'TRANSACTION', id: 5 },
    };
    const credItem = item({ id: 5, accountId: 3 });

    const paid = applyPending(pageOf(credItem), [payOp], ctx, { month: '2026-11' }).content[0];
    expect(paid.status).toBe('PAID');
    expect(paid.paidFromAccountId).toBe(1);

    const unpaid = applyPending(pageOf(credItem), [payOp, unpayOp], ctx, { month: '2026-11' }).content[0];
    expect(unpaid.status).toBe('PENDING');
    expect(unpaid.paidFromAccountId).toBeUndefined();

    const incomeInCred = create({ ...base, accountId: 3, categoryId: 20, recurrenceType: 'VARIABLE', totalAmount: '100.00', firstDueDate: '2026-11-10' });
    expect(applyPending(empty(), [incomeInCred], ctx, { month: '2026-11' }).content).toHaveLength(0);

    const payNowInCred = create({ ...base, accountId: 3, recurrenceType: 'VARIABLE', totalAmount: '100.00', firstDueDate: '2026-11-10', payNow: true });
    expect(applyPending(empty(), [payNowInCred], ctx, { month: '2026-11' }).content[0].status).toBe('PENDING');
  });

  it('editar descrição via EDIT_TX atualiza todas as ocorrências do mesmo grupo e filtra por q', () => {
    const page = pageOf(
      item({ id: 5, groupId: 50, description: 'Internet', recurrenceType: 'FIXED', dueDate: '2026-11-10' }),
      item({ id: 6, groupId: 50, description: 'Internet', recurrenceType: 'FIXED', dueDate: '2026-12-10' }),
      item({ id: 7, groupId: 51, description: 'Água', dueDate: '2026-11-15' }),
    );
    const edited = applyPending(page, [editTx(5, { description: 'Internet Fibra' })], ctx, {});
    expect(edited.content.filter((t) => t.groupId === 50).map((t) => t.description)).toEqual(['Internet Fibra', 'Internet Fibra']);
    expect(edited.content.filter((t) => t.groupId === 50).every((t) => isPendingChange(t))).toBe(true);

    const filteredOut = applyPending(page, [editTx(5, { description: 'Fibra Óptica' })], ctx, { q: 'internet' });
    expect(filteredOut.content).toHaveLength(0);

    const created = create({ ...base, description: 'Supermercado Local', recurrenceType: 'VARIABLE', totalAmount: '50.00', firstDueDate: '2026-11-12' });
    expect(applyPending(empty(), [created], ctx, { month: '2026-11', q: 'MERCADO' }).content).toHaveLength(1);
    expect(applyPending(empty(), [created], ctx, { month: '2026-11', q: 'padaria' }).content).toHaveLength(0);
  });

  it('trocar a categoria via EDIT_TX vale só para a ocorrência, marcada como pendente', () => {
    const page = pageOf(
      item({ id: 5, groupId: 50, recurrenceType: 'FIXED', dueDate: '2026-11-10' }),
      item({ id: 6, groupId: 50, recurrenceType: 'FIXED', dueDate: '2026-12-10' }),
    );
    const edited = applyPending(page, [editTx(5, { categoryId: 11 })], ctx, {});
    expect(edited.content.map((t) => [t.id, t.categoryId])).toEqual([[5, 11], [6, 10]]);
    expect(edited.content.map((t) => isPendingChange(t))).toEqual([true, false]);
  });

  it('o item que troca de categoria sai da lista filtrada pela anterior', () => {
    const page = pageOf(item({ id: 5 }), item({ id: 6, groupId: 51 }));
    const edited = applyPending(page, [editTx(5, { categoryId: 11 })], ctx, { categoryId: 10 });
    expect(edited.content.map((t) => t.id)).toEqual([6]);
    expect(edited.totalElements).toBe(1);
  });

  it('propaga notes e tags por groupId em EDIT_TX, cria grupo com tags/notes e filtra por tagIds e notes', () => {
    const ctxWithTags = {
      ...ctx,
      tags: [
        { id: 7, name: 'Viagem', colorHex: '#3B82F6' },
        { id: 8, name: 'Reembolsável', colorHex: '#10B981' },
      ],
    };
    const page = pageOf(
      item({ id: 5, groupId: 50, description: 'Hotel', recurrenceType: 'INSTALLMENT', dueDate: '2026-11-10' }),
      item({ id: 6, groupId: 50, description: 'Hotel', recurrenceType: 'INSTALLMENT', dueDate: '2026-12-10' }),
    );
    const edited = applyPending(
      page,
      [editTx(5, { notes: 'Congresso anual', tagIds: [7] })],
      ctxWithTags,
      { tagIds: [7] },
    );
    expect(edited.content).toHaveLength(2);
    expect(edited.content.every((t) => t.notes === 'Congresso anual')).toBe(true);
    expect(edited.content.every((t) => t.tags?.map((tg) => tg.id).join(',') === '7')).toBe(true);

    const byNotes = applyPending(page, [editTx(5, { notes: 'Congresso anual' })], ctxWithTags, { q: 'congresso' });
    expect(byNotes.content).toHaveLength(2);

    const created = create({
      ...base,
      description: 'Passagem',
      recurrenceType: 'VARIABLE',
      totalAmount: '300.00',
      firstDueDate: '2026-11-12',
      notes: 'Voo ida e volta',
      tagIds: [7, 8],
    });
    const matched = applyPending(empty(), [created], ctxWithTags, { month: '2026-11', tagIds: [8] });
    expect(matched.content).toHaveLength(1);
    expect(matched.content[0].notes).toBe('Voo ida e volta');
    expect(matched.content[0].tags?.map((t) => t.id)).toEqual([7, 8]);
  });

  it('preserva splits em CREATE_GROUP (inclusive rateio parcelado), aplica em EDIT_TX e filtra por categoria de fatia', () => {
    const createdInstallment = create({
      ...base,
      description: 'Compra Split',
      recurrenceType: 'INSTALLMENT',
      totalAmount: '100.00',
      totalInstallments: 3,
      firstDueDate: '2026-11-10',
      splits: [
        { categoryId: 10, amount: '60.00', note: 'Mercado' },
        { categoryId: 11, amount: '40.00' },
      ],
    });
    // Filtra pela categoria secundária 11 no mês da 1ª parcela (2026-11)
    const nov = applyPending(empty(), [createdInstallment], ctx, { month: '2026-11', categoryId: 11 });
    expect(nov.content).toHaveLength(1);
    expect(nov.content[0].amount).toBe('33.34');
    expect(nov.content[0].splits?.map((s) => [s.categoryId, s.amount])).toEqual([
      [10, '20.01'],
      [11, '13.33'],
    ]);

    // EDIT_TX atualizando splits e filtrando pela categoria secundária 11
    const page = pageOf(item({ id: 5, categoryId: 10, amount: '100.00' }));
    const edited = applyPending(
      page,
      [
        editTx(5, {
          splits: [
            { categoryId: 10, amount: '40.00' },
            { categoryId: 11, amount: '60.00', note: 'Limpeza' },
          ],
        }),
      ],
      ctx,
      { categoryId: 10 },
    );
    expect(edited.content).toHaveLength(1);
    expect(edited.content[0].categoryId).toBe(11);
    expect(edited.content[0].splits).toHaveLength(2);

    // EDIT_TX removendo splits com lista vazia
    const cleared = applyPending(
      pageOf(
        item({
          id: 5,
          categoryId: 11,
          amount: '100.00',
          splits: [
            { id: 1, categoryId: 10, amount: '40.00' },
            { id: 2, categoryId: 11, amount: '60.00' },
          ],
        }),
      ),
      [editTx(5, { splits: [], categoryId: 10 })],
      ctx,
      { categoryId: 10 },
    );
    expect(cleared.content).toHaveLength(1);
    expect(cleared.content[0].splits).toBeUndefined();
  });
});
