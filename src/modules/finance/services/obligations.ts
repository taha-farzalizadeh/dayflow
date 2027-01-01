import { storeReceipts } from '../../../core/db/receipts';
import type { DayflowDB } from '../../../core/db/database';
import { rwTransaction } from '../../../core/db/transaction';
import { sumMinor, assertSafeMinor } from '../../../core/domain/money';
import { isLive } from '../../../core/sync/meta';
import type { Debt, Installment, Transaction, Card } from '../domain/schemas';
import { createDebtService, type CreateDebtInput, type RecordPaymentInput } from './debt.service';
import { createFinanceService } from './finance.service';
import { addMonthsKey, generateSchedule, type ScheduleSpec } from '../domain/debt-rules';
import { accountBalance } from '../queries/balances';

export type Terms = Pick<
  Debt,
  | 'name'
  | 'counterparty'
  | 'partyId'
  | 'notes'
  | 'description'
  | 'cardId'
  | 'accountId'
  | 'attachments'
  | 'reminders'
  | 'reminderTime'
>;
export type Part = {
  dueDate: string;
  amountMinor: number;
  principalComponentMinor: number;
  interestComponentMinor: number;
  financingMinor: number;
};
export function monthlyLoanParts(
  amountMinor: number,
  count: number,
  firstDate: string,
  calendar: ScheduleSpec['calendar'],
): Part[] {
  assertSafeMinor(amountMinor);
  if (!firstDate || !Number.isInteger(count) || count < 1 || count > 1200 || amountMinor <= 0)
    throw Error('schedule');
  return Array.from({ length: count }, (_, i) => ({
    dueDate: addMonthsKey(firstDate, i, { calendar }),
    amountMinor,
    principalComponentMinor: amountMinor,
    interestComponentMinor: 0,
    financingMinor: 0,
  }));
}
export function repaymentPlan(spec: ScheduleSpec, fee: number, custom?: Part[]): Part[] {
  assertSafeMinor(fee);
  if (fee < 0 || (spec.firstDate && spec.firstDate < spec.startDate)) throw Error('schedule');
  const parts =
    custom ??
    generateSchedule(spec).map((row, i) => {
      const financingMinor = i === 0 ? fee : 0;
      return { ...row, financingMinor, amountMinor: sumMinor([row.amountMinor, financingMinor]) };
    });
  if (
    !parts.length ||
    parts.length > 1200 ||
    sumMinor(parts.map((p) => p.principalComponentMinor)) !== spec.principalMinor ||
    sumMinor(parts.map((p) => p.financingMinor)) !== fee
  )
    throw Error('schedule');
  for (const p of parts) {
    if (
      !p.dueDate ||
      p.dueDate < spec.startDate ||
      p.amountMinor <= 0 ||
      Math.min(p.principalComponentMinor, p.interestComponentMinor, p.financingMinor) < 0 ||
      p.amountMinor !== sumMinor([p.principalComponentMinor, p.interestComponentMinor, p.financingMinor])
    )
      throw Error('schedule');
  }
  return parts.slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
export type Contract = CreateDebtInput &
  Terms &
  { priorCount?: number } & Pick<Debt, 'manualInstallments' | 'downMinor' | 'noDeadline' | 'feeMinor'> & {
    parts: Part[];
    fund?: boolean;
    request: string;
  };
export type Payment = RecordPaymentInput & {
  clientRequestId: string;
  occurredAt: number;
  cardId?: string;
  fee: number;
  discount: number;
  receipt?: string;
  balance: number;
  expected: number;
};
export function obligations(db: DayflowDB) {
  const debt = createDebtService(db),
    finance = createFinanceService(db);
  const atomic = <T>(fn: () => Promise<T>) =>
    rwTransaction(db, ['receipts','accounts', 'cards', 'transactions', 'installments', 'debts', 'settings'], fn);
  async function check(accountId: string, currency: string, cardId?: string) {
    const a = await finance.accounts.get(accountId);
    if (!a || a.archivedAt || a.currency !== currency) throw Error('account');
    if (cardId) {
      const c = await db.table<Card>('cards').get(cardId);
      if (
        !c ||
        !isLive(c) ||
        c.accountId !== a.id ||
        c.archivedAt ||
        c.status !== 'active' ||
        (c.expiryYear && c.expiryMonth && new Date(c.expiryYear, c.expiryMonth, 1).getTime() <= Date.now())
      )
        throw Error('card');
    }
  }
  async function linked(id: string) {
    return db.table<Transaction>('transactions').where('debtId').equals(id).filter(isLive).toArray();
  }
  async function children(id: string) {
    return db.table<Installment>('installments').where('debtId').equals(id).filter(isLive).toArray();
  }
  return {
    create: (input: Contract, split?: Pick<Transaction, "splitId" | "occurredAt" | "note" | "attachments" | "tags">) =>
      atomic(async () => {
        const {
          parts,
          request, priorCount = 0,
          manualInstallments,
          downMinor,
          feeMinor,
          noDeadline,
          partyId,
          cardId,
          notes,
          description,
          reminderTime,
          fund,
          schedule,
          ...base
        } = input;
        if (
          manualInstallments &&
          (input.type !== 'loan' ||
            fund ||
            feeMinor ||
            input.lateFee ||
            parts.some((p) => p.interestComponentMinor))
        )
          throw Error('schedule');
        if (!Number.isInteger(priorCount) || priorCount < 0 || priorCount >= parts.length || (priorCount && !manualInstallments)) throw Error('schedule');
        const key = 'contract.' + request;
        if (await db.table('settings').get(key)) throw Error('duplicate');
        if (input.accountId) await check(input.accountId, input.currency, cardId);
        const rows = repaymentPlan({ ...base, count: parts.length }, feeMinor ?? 0, parts);
        const result = await debt.create({ ...base, attachments:await storeReceipts(db,base.attachments), installments: rows });
        const id = result.debt.id;
        await debt.debts.update(id, {
          schedule,
          manualInstallments,
          partyId,
          cardId,
          notes,
          description,
          reminderTime,
          downMinor,
          feeMinor,
          noDeadline,
        });
        for (const [i, row] of rows.entries())
          await debt.installments.update(result.installments[i]!.id, {...row, paidBeforeTracking: i < priorCount || undefined});
        if (fund) {
          if (!input.accountId) throw Error('account');
          const purchase = input.type === 'installment';
          await finance.transactions.create({
            accountId: input.accountId,
            kind: purchase ? 'expense' : 'adjustment',
            paymentPart: purchase ? 'down' : 'funding',
            date: input.startDate,
            occurredAt: new Date(input.startDate + 'T12:00').getTime(),
            amountMinor: purchase
              ? -(downMinor ?? 0)
              : input.direction === 'i_owe'
                ? input.principalMinor
                : -input.principalMinor,
            debtId: id,
            payee: input.name,
            tags: [],
            ...split,
            cardId,
          });
        }
        await db.table('settings').put({ key, value: id });
        return id;
      }),
    removeLoan: (d: Debt) => atomic(async () => {
      const current = await debt.debts.get(d.id);
      if (!current || current.type !== 'loan' || current.rev !== d.rev) throw Error('changed');
      for (const part of await children(d.id)) await debt.installments.softDelete(part.id);
      await debt.debts.softDelete(d.id);
    }),
    revise: (d: Debt, changes: Terms) =>
      atomic(async () => {
        if (changes.accountId && (changes.accountId !== d.accountId || changes.cardId !== d.cardId))
          await check(changes.accountId, d.currency, changes.cardId);
        return debt.debts.update(d.id, {...changes,...(changes.attachments ? {attachments:await storeReceipts(db,changes.attachments)}:{})});
      }),
    schedule: (d: Debt, parts: (Part & { id?: string; penaltyMinor?: number })[], today: string) =>
      atomic(async () => {
        const current = await debt.debts.get(d.id);
        if (!current || current.rev !== d.rev || current.status !== 'active') throw Error('changed');
        const old = await children(d.id),
          tx = await linked(d.id);
        const paid = new Set(tx.map((t) => t.installmentId));
        const flexible = current.type === 'loan' && current.manualInstallments;
        if (flexible && parts.some((p) => p.interestComponentMinor || p.financingMinor || p.penaltyMinor))
          throw Error('schedule');
        const principalMinor = flexible ? sumMinor(parts.map((p) => p.amountMinor)) : current.principalMinor;
        const checkRows = repaymentPlan(
          { ...current, principalMinor, count: parts.length },
          d.feeMinor ?? 0,
          parts,
        );
        if (
          !flexible &&
          sumMinor(old.map((x) => x.amountMinor)) !== sumMinor(checkRows.map((x) => x.amountMinor))
        )
          throw Error('schedule');
        const known = new Set(old.map((i) => i.id));
        const ids = parts.flatMap((p) => (p.id ? [p.id] : []));
        if (new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) throw Error('schedule');
        for (const i of old) {
          const part = parts.find((p) => p.id === i.id);
          if (i.paidBeforeTracking || paid.has(i.id) || i.paidTransactionId || i.discountMinor) {
            if (
              !part ||
              part.amountMinor !== i.amountMinor ||
              part.interestComponentMinor !== (i.interestComponentMinor ?? 0) ||
              part.financingMinor !== (i.financingMinor ?? 0) ||
              part.penaltyMinor !== i.penaltyMinor
            )
              throw Error('changed');
            if (part.dueDate !== i.dueDate) {
              if (i.paidBeforeTracking || i.paidTransactionId || i.discountMinor || part.dueDate < i.dueDate || part.dueDate < today)
                throw Error('schedule');
              await debt.installments.update(i.id, { dueDate: part.dueDate });
            }
            continue;
          }
          if (part && i.penaltyMinor !== part.penaltyMinor) {
            if (part.penaltyMinor !== undefined && (part.penaltyMinor < 0 || part.dueDate > today))
              throw Error('schedule');
            await debt.installments.update(i.id, { penaltyMinor: part.penaltyMinor });
          }
          if (!part) await debt.installments.softDelete(i.id);
          else if (
            part.amountMinor !== i.amountMinor ||
            part.dueDate !== i.dueDate ||
            part.interestComponentMinor !== (i.interestComponentMinor ?? 0)
          ) {
            if (part.dueDate < today && !(flexible && part.dueDate === i.dueDate)) throw Error('schedule');
            const { id, ...patch } = part;
            await debt.installments.update(i.id, patch);
          }
        }
        let idx = Math.max(...old.map((o) => o.idx)) + 1;
        for (const { id, ...p } of parts)
          if (!id) {
            if (p.dueDate < today) throw Error('schedule');
            await debt.installments.create({ ...p, idx: idx++, debtId: d.id, paidTransactionId: null });
          }
        await debt.debts.update(d.id, { principalMinor, noDeadline: false, schedule: undefined });
      }),
    pay: (input: Payment) =>
      atomic(async () => {
        const d = await debt.debts.get(input.debtId);
        if (!d || d.status !== 'active' || input.date < d.startDate) throw Error('date');
        await check(input.accountId, d.currency, input.cardId);
        if (input.balance !== (await accountBalance(db, input.accountId))) throw Error('changed');
        const quote = await debt.quote(d.id, input.date);
        if (quote.outstandingMinor !== input.expected) throw Error('changed');
        const insts = new Map((await children(d.id)).map((i) => [i.id, i]));
        const prior = await linked(d.id);
        if (prior.some((t) => t.installmentId && t.date > input.date)) throw Error('date');
        assertSafeMinor(input.discount);
        assertSafeMinor(input.fee);
        if (input.fee < 0 || input.discount < 0 || input.amountMinor <= 0) throw Error('amount');
        if (input.discount) {
          if (input.targetId || sumMinor([input.amountMinor, input.discount]) !== quote.outstandingMinor)
            throw Error('discount');
          let left = input.discount;
          for (const line of [...quote.lines].reverse()) {
            if (!left || !line.owedMinor) continue;
            const amount = Math.min(left, line.owedMinor);
            await debt.installments.update(line.installmentId, {
              discountMinor: amount,
              discountFor: input.clientRequestId,
              fixedLate: line.lateFeeMinor,
            });
            left -= amount;
          }
        }
        const result = await debt.recordPayment(input);
        const remaining = quote.outstandingMinor - input.discount - input.amountMinor;
        const common = {
          accountId: input.accountId,
          date: input.date,
          occurredAt: input.occurredAt,
          debtId: d.id,
          clientRequestId: input.clientRequestId,
          note: input.note,
          cardId: input.cardId,
          payee: d.name,
          paymentBalance: remaining,
          tags: [],
        };
        // Preserve the allocation ID used by the installment pointer. Components are
        // paid in order of late charge, financing fee, interest, then principal.
        for (const tx of result.transactions) {
          const inst = insts.get(tx.installmentId!)!,
            line = quote.lines.find((a) => a.installmentId === inst.id)!;
          let paid = line.paidMinor,
            left = Math.abs(tx.amountMinor),
            first = true;
          const sign = d.direction === 'i_owe' ? -1 : 1;
          for (const [paymentPart, total] of [
            ['late', line.lateFeeMinor],
            ['advance', inst.financingMinor ?? 0],
            ['interest', inst.interestComponentMinor ?? 0],
            ['principal', inst.principalComponentMinor ?? inst.amountMinor],
          ] as const) {
            const take = Math.min(left, Math.max(0, total - paid));
            paid = Math.max(0, paid - total);
            if (!take) continue;
            const kind: Transaction['kind'] =
              paymentPart === 'principal' && d.type !== 'installment'
                ? 'adjustment'
                : sign < 0
                  ? 'expense'
                  : 'income';
            const row = { ...common, kind, paymentPart, amountMinor: take * sign, installmentId: inst.id };
            if (first)
              await finance.transactions.update(tx.id, {
                ...row,
                attachments: input.receipt ? await storeReceipts(db,[input.receipt]) : [],
              });
            else await finance.transactions.create(row);
            left -= take;
            first = false;
          }
          if (left) throw Error('schedule');
          if (line.lateFeeMinor) await debt.installments.update(inst.id, { fixedLate: line.lateFeeMinor });
        }
        if (input.fee)
          await finance.transactions.create({
            ...common,
            kind: 'expense',
            amountMinor: -input.fee,
            paymentPart: 'fee',
          });
        return result;
      }),
    reverse: (d: Debt, request: string) =>
      atomic(async () => {
        const rows = (await linked(d.id)).filter((t) => t.clientRequestId && t.paymentPart);
        const group = rows.filter((t) => t.clientRequestId === request);
        if (
          !group.length ||
          rows.some(
            (t) => t.clientRequestId !== request && t.createdAt > Math.max(...group.map((g) => g.createdAt)),
          )
        )
          throw Error('latest');
        const touched = new Set(group.map((t) => t.installmentId));
        for (const t of group) await finance.transactions.softDelete(t.id);
        for (const i of await children(d.id))
          if (touched.has(i.id) || i.discountFor === request) {
            const earlier = rows.some(
              (t) => t.clientRequestId !== request && t.installmentId === i.id && t.paymentPart === 'late',
            );
            await debt.installments.update(i.id, {
              paidTransactionId: null,
              discountMinor: undefined,
              discountFor: undefined,
              fixedLate: earlier ? i.fixedLate : undefined,
            });
          }
        await debt.debts.update(d.id, { status: 'active' });
      }),
    note: (id: string, request: string, note: string) =>
      atomic(async () => {
        for (const t of await linked(id))
          if (t.clientRequestId === request) await finance.transactions.update(t.id, { note });
      }),
  };
}
