import type { DayflowDB } from '../../../core/db/database';
import { createRepository, type Repository } from '../../../core/db/repository';
import { rwTransaction } from '../../../core/db/transaction';
import { DomainError } from '../../../core/domain/errors';
import { assertSafeMinor, sumMinor } from '../../../core/domain/money';
import type { CalendarSystem, CurrencyCode, DateKey, ID } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import {
  debtSchema, installmentSchema, transactionSchema,
  type Account, type Debt, type DebtInterest, type DebtLateFee, type DebtReminders,
  type Installment, type Transaction,
} from '../domain/schemas';
import {
  allocatePayment, computeLateFeeMinor, effectiveOwedMinor, generateSchedule,
  type ScheduleFrequency,
} from '../domain/debt-rules';

// ─── Input / result shapes ───────────────────────────────────────────────────

export interface ManualInstallmentInput {
  dueDate: DateKey;
  amountMinor: number;
}

export interface CreateDebtInput {
  type: Debt['type'];
  /** 'i_owe' = I pay others · 'owed_to_me' = others pay me. */
  direction: Debt['direction'];
  name: string;
  counterparty?: string;
  /** Original total (loan amount / purchase price / lent amount). */
  principalMinor: number;
  currency: CurrencyCode;
  accountId?: ID;
  startDate: DateKey;
  calendar: CalendarSystem;
  /** Auto-generated schedule. Mutually exclusive with `installments`. */
  schedule?: { count: number; frequency?: ScheduleFrequency; dueDayOfMonth?: number };
  /** Manual installments (irregular IOU repayments). */
  installments?: ManualInstallmentInput[];
  interest?: DebtInterest;
  lateFee?: Omit<DebtLateFee, 'graceDays'> & { graceDays?: number };
  reminders?: DebtReminders;
  /** Contract/receipt references (paths or IDs) — stored, never uploaded. */
  attachments?: string[];
}

export interface QuoteLine {
  installmentId: ID;
  idx: number;
  dueDate: DateKey;
  amountMinor: number;
  paidMinor: number;
  lateFeeMinor: number;
  owedMinor: number;
}

export interface PaymentQuote {
  debtId: ID;
  asOf: DateKey;
  lines: QuoteLine[];
  scheduledTotalMinor: number;
  paidTotalMinor: number;
  /** Σ owed across unpaid installments (incl. accrued late fees at `asOf`). */
  outstandingMinor: number;
  overdueCount: number;
}

export interface RecordPaymentInput {
  targetId?:string;
  debtId: ID;
  /** Account the money actually moves through — the ledger stays source of truth. */
  accountId: ID;
  /** Positive magnitude; sign is derived from the debt direction. */
  amountMinor: number;
  date: DateKey;
  /** Idempotency key: re-using one for the same debt is rejected, never double-stored. */
  clientRequestId?: string;
  note?: string;
}

export interface PaymentResult {
  /** One ledger transaction per allocated installment; Σ|delta| = amountMinor. */
  transactions: Transaction[];
  allocations: Array<{ installmentId: ID; appliedMinor: number }>;
  debt: Debt;
  fullySettled: boolean;
}

/** Explicit contract keeps TS resolution shallow (codebase convention). */
export interface DebtService {
  debts: Repository<Debt>;
  installments: Repository<Installment>;
  create(input: CreateDebtInput): Promise<{ debt: Debt; installments: Installment[] }>;
  update(
    id: ID,
    patch: Partial<Pick<Debt, 'name' | 'counterparty' | 'attachments' | 'reminders' | 'lateFee'>>,
  ): Promise<Debt>;
  addInstallments(debtId: ID, items: ManualInstallmentInput[]): Promise<Installment[]>;
  removeInstallment(installmentId: ID): Promise<void>;
  quote(debtId: ID, asOf?: DateKey): Promise<PaymentQuote>;
  recordPayment(input: RecordPaymentInput): Promise<PaymentResult>;
  /** Early payoff: quotes the exact outstanding total, then pays it in one batch. */
  settleEarly(input: Omit<RecordPaymentInput, 'amountMinor'>): Promise<PaymentResult>;
  archive(id: ID): Promise<Debt>;
  reopen(id: ID): Promise<Debt>;
}

// ─── Implementation ──────────────────────────────────────────────────────────

function todayKey(): DateKey {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function buildQuote(debt: Debt, insts: Installment[], paid: Map<ID, number>, asOf: DateKey): PaymentQuote {
    let scheduledTotal = 0;
    let paidTotal = 0;
    let outstanding = 0;
    let overdueCount = 0;
    const lines: QuoteLine[] = insts.map((inst) => {
      const paidMinor = inst.paidBeforeTracking ? inst.amountMinor : paid.get(inst.id) ?? 0;
      const lateFeeMinor = inst.fixedLate??inst.penaltyMinor??(inst.paidTransactionId?Math.max(0,paidMinor-inst.amountMinor):computeLateFeeMinor(debt.lateFee, inst.amountMinor, inst.dueDate, asOf));
      const owedMinor = effectiveOwedMinor(inst.amountMinor-(inst.discountMinor??0), lateFeeMinor, paidMinor);
      scheduledTotal += inst.amountMinor;
      paidTotal += paidMinor;
      outstanding += owedMinor;
      if (!debt.noDeadline && owedMinor > 0 && inst.dueDate < asOf) overdueCount += 1;
      return {
        installmentId: inst.id, idx: inst.idx, dueDate: inst.dueDate,
        amountMinor: inst.amountMinor, paidMinor, lateFeeMinor, owedMinor,
      };
    });
    return {
      debtId: debt.id, asOf, lines,
      scheduledTotalMinor: sumMinor([scheduledTotal]),
      paidTotalMinor: sumMinor([paidTotal]),
      outstandingMinor: sumMinor([outstanding]),
      overdueCount,
    };
  }

export function createDebtService(db: DayflowDB): DebtService {
  const debts = createRepository<Debt>(db, 'debts', debtSchema);
  const installments = createRepository<Installment>(db, 'installments', installmentSchema);
  const transactions = createRepository<Transaction>(db, 'transactions', transactionSchema);

  /** Live installments of a debt, ordered by due date then index. */
  async function orderedInstallments(debtId: ID): Promise<Installment[]> {
    const rows = await db.table<Installment, ID>('installments')
      .where('debtId').equals(debtId).filter(isLive).toArray();
    return rows.sort((a, b) =>
      a.dueDate === b.dueDate ? a.idx - b.idx : a.dueDate.localeCompare(b.dueDate),
    );
  }

  /** paidMinor per installment — DERIVED from linked transactions, never stored. */
  async function paidMap(debt: Debt): Promise<Map<ID, number>> {
    const txs = await db.table<Transaction, ID>('transactions')
      .where('debtId').equals(debt.id).filter(isLive).toArray();
    const map = new Map<ID, number>();
    for (const t of txs) {
      if (!t.installmentId) continue;
      map.set(t.installmentId, (map.get(t.installmentId) ?? 0) + Math.abs(t.amountMinor));
    }
    return map;
  }

  async function requireActiveDebt(id: ID): Promise<Debt> {
    const debt = await debts.get(id);
    if (!debt) throw new DomainError('NOT_FOUND', `Debt ${id} not found`);
    if (debt.status !== 'active') {
      throw new DomainError('DEBT_NOT_PAYABLE', `Debt "${debt.name}" is ${debt.status}; reopen it first`);
    }
    return debt;
  }

  async function requirePayableAccount(accountId: ID, debt: Debt): Promise<Account> {
    const account = await db.table<Account, ID>('accounts').get(accountId);
    if (!account || !isLive(account)) {
      throw new DomainError('NOT_FOUND', `Account ${accountId} not found`);
    }
    if (account.archivedAt !== null) {
      throw new DomainError('ACCOUNT_ARCHIVED', `Account "${account.name}" is archived`);
    }
    if (account.currency !== debt.currency) {
      throw new DomainError('CURRENCY_MISMATCH', `Account is ${account.currency}, debt is ${debt.currency}`);
    }
    return account;
  }

  async function currentQuote(debtId: ID, asOf: DateKey): Promise<PaymentQuote> {
    const debt = await debts.get(debtId);
    if (!debt) throw new DomainError('NOT_FOUND', `Debt ${debtId} not found`);
    return buildQuote(debt, await orderedInstallments(debtId), await paidMap(debt), asOf);
  }

  /** The single payment routine — settleEarly delegates to it with the exact quote. */
  async function recordPaymentImpl(input: RecordPaymentInput): Promise<PaymentResult> {
    assertSafeMinor(input.amountMinor);
    return rwTransaction(
      db, ['accounts', 'transactions', 'debts', 'installments'], async () => {
        const debt = await requireActiveDebt(input.debtId);
        await requirePayableAccount(input.accountId, debt);

        // Duplicate-payment guard: at most one ledger record per idempotency key.
        if (input.clientRequestId) {
          const dupes = await db.table<Transaction, ID>('transactions')
            .where('debtId').equals(debt.id)
            .filter((t) => isLive(t) && t.clientRequestId === input.clientRequestId)
            .toArray();
          if (dupes.length > 0) {
            throw new DomainError(
              'DUPLICATE_PAYMENT',
              `Payment with clientRequestId "${input.clientRequestId}" already recorded`,
              { existingTransactionId: dupes[0]!.id },
            );
          }
        }

        const insts = await orderedInstallments(debt.id);
        const quote = buildQuote(debt, insts, await paidMap(debt), input.date);
        if (quote.outstandingMinor === 0) {
          throw new DomainError('ALREADY_PAID', 'Nothing outstanding on this debt');
        }

        // Waterfall allocation — oldest due date first; overpayment rejected.
        const allocations = allocatePayment(
          quote.lines
            .filter((l) => l.owedMinor > 0&&(!input.targetId||l.installmentId===input.targetId))
            .map((l) => ({ id: l.installmentId, dueDate: l.dueDate, idx: l.idx, owedMinor: l.owedMinor })),
          input.amountMinor,
        ).map((a) => ({ installmentId: a.id, appliedMinor: a.appliedMinor }));

        // One LINKED ledger transaction per allocation. i_owe drains the
        // account (expense); owed_to_me fills it (income). Balances are never
        // written directly — they remain Σ of ledger deltas (ADR-002).
        const kind = debt.direction === 'i_owe' ? ('expense' as const) : ('income' as const);
        const sign = debt.direction === 'i_owe' ? -1 : 1;
        const written: Transaction[] = [];
        for (const alloc of allocations) {
          const tx = await transactions.create({
            accountId: input.accountId,
            kind,
            amountMinor: sign * alloc.appliedMinor,
            date: input.date,
            occurredAt: Date.now(),
            tags: [],
            note: input.note,
            debtId: debt.id,
            installmentId: alloc.installmentId,
            clientRequestId: input.clientRequestId,
          });
          written.push(tx);
        }

        // Refresh legacy display pointers + detect full settlement.
        const afterPaid = await paidMap(debt);
        let fullySettled = true;
        for (const inst of insts) {
          if (inst.paidBeforeTracking) continue;
          const fee=quote.lines.find(l=>l.installmentId===inst.id)!.lateFeeMinor;
          const owed = effectiveOwedMinor(inst.amountMinor-(inst.discountMinor??0), fee, afterPaid.get(inst.id) ?? 0);
          if (owed > 0) {
            fullySettled = false;
            continue;
          }
          if (inst.paidTransactionId === null) {
            const legs = await db.table<Transaction, ID>('transactions')
              .where('installmentId').equals(inst.id).filter(isLive).toArray();
            const covering = legs.sort((a, b) => a.occurredAt - b.occurredAt).at(-1);
            if (covering) {
              await installments.update(inst.id, { paidTransactionId: covering.id,fixedLate:fee });
            }
          }
        }

        let updatedDebt = debt;
        if (fullySettled && insts.length > 0) {
          updatedDebt = await debts.update(debt.id, { status: 'settled' });
        }
        return { transactions: written, allocations, debt: updatedDebt, fullySettled };
      },
    );
  }

  return {
    debts,
    installments,

    /**
     * Create the debt aggregate and materialize its child installments in ONE
     * atomic Dexie transaction. With neither `schedule` nor `installments`,
     * the principal becomes a single lump-sum installment due on `startDate`
     * (the informal-IOU case).
     */
    async create(input: CreateDebtInput): Promise<{ debt: Debt; installments: Installment[] }> {
      if (input.schedule && input.installments?.length) {
        throw new DomainError('VALIDATION', 'Provide either `schedule` or `installments`, not both');
      }
      if (input.accountId) {
        const acc = await db.table<Account, ID>('accounts').get(input.accountId);
        if (!acc || !isLive(acc)) {
          throw new DomainError('NOT_FOUND', `Account ${input.accountId} not found`);
        }
        if (acc.currency !== input.currency) {
          throw new DomainError('CURRENCY_MISMATCH', 'Linked account currency must match the debt currency');
        }
      }

      const scheduled = input.schedule
        ? generateSchedule({
            principalMinor: input.principalMinor,
            startDate: input.startDate,
            calendar: input.calendar,
            count: input.schedule.count,
            frequency: input.schedule.frequency,
            dueDayOfMonth: input.schedule.dueDayOfMonth,
            interest: input.interest,
          })
        : input.installments
          ? [...input.installments]
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
              .map((m, i) => ({
                idx: i, dueDate: m.dueDate, amountMinor: m.amountMinor,
                principalComponentMinor: m.amountMinor, interestComponentMinor: 0,
              }))
          : [{
              idx: 0, dueDate: input.startDate, amountMinor: input.principalMinor,
              principalComponentMinor: input.principalMinor, interestComponentMinor: 0,
            }];

      return rwTransaction(db, ['debts', 'installments'], async () => {
        const debt = await debts.create({
          type: input.type,
          direction: input.direction,
          name: input.name,
          counterparty: input.counterparty,
          principalMinor: input.principalMinor,
          currency: input.currency,
          accountId: input.accountId,
          startDate: input.startDate,
          calendar: input.calendar,
          status: 'active',
          schedule: input.schedule
            ? {
                count: input.schedule.count,
                frequency: input.schedule.frequency ?? 'monthly',
                dueDayOfMonth: input.schedule.dueDayOfMonth,
              }
            : undefined,
          interest: input.interest,
          lateFee: input.lateFee
            ? {
                graceDays: input.lateFee.graceDays ?? 0,
                flatMinor: input.lateFee.flatMinor,
                percentOfInstallmentBps: input.lateFee.percentOfInstallmentBps,
              }
            : undefined,
          reminders: input.reminders,
          attachments: input.attachments ?? [],
        });
        const rows: Installment[] = [];
        for (const s of scheduled) {
          rows.push(await installments.create({
            debtId: debt.id,
            idx: s.idx,
            dueDate: s.dueDate,
            amountMinor: s.amountMinor,
            principalComponentMinor: s.principalComponentMinor,
            interestComponentMinor: s.interestComponentMinor,
            paidTransactionId: null,
          }));
        }
        return { debt, installments: rows };
      });
    },

    /** Metadata-only edits. Interest/schedule/principal are immutable after creation. */
    async update(id, patch): Promise<Debt> {
      const existing = await debts.get(id);
      if (!existing) throw new DomainError('NOT_FOUND', `Debt ${id} not found`);
      return debts.update(id, patch);
    },

    /** Append installments to an existing plan (idx continues after the max). */
    async addInstallments(debtId, items): Promise<Installment[]> {
      if (items.length === 0) return [];
      const debt = await debts.get(debtId);
      if (!debt) throw new DomainError('NOT_FOUND', `Debt ${debtId} not found`);
      if (debt.status === 'archived') {
        throw new DomainError('DEBT_NOT_PAYABLE', 'Archived debts accept no new installments');
      }
      const existing = await orderedInstallments(debtId);
      let cursor = existing.reduce((max, i) => Math.max(max, i.idx), -1) + 1;
      return rwTransaction(db, ['installments'], async () => {
        const rows: Installment[] = [];
        for (const item of [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
          rows.push(await installments.create({
            debtId, idx: cursor++, dueDate: item.dueDate, amountMinor: item.amountMinor,
            principalComponentMinor: item.amountMinor, interestComponentMinor: 0,
            paidTransactionId: null,
          }));
        }
        return rows;
      });
    },

    /** Remove a planned installment — locked once ANY payment touches it. */
    async removeInstallment(installmentId): Promise<void> {
      const inst = await installments.get(installmentId);
      if (!inst) throw new DomainError('NOT_FOUND', `Installment ${installmentId} not found`);
      const linkedPayments = await db.table<Transaction, ID>('transactions')
        .where('installmentId').equals(installmentId).filter(isLive).count();
      if (linkedPayments > 0) {
        throw new DomainError(
          'INSTALLMENT_LOCKED',
          'Installment already has payment history; delete its payment transactions instead',
        );
      }
      await installments.softDelete(installmentId);
    },

    async quote(debtId, asOf = todayKey()): Promise<PaymentQuote> {
      return currentQuote(debtId, asOf);
    },

    recordPayment(input): Promise<PaymentResult> {
      return recordPaymentImpl(input);
    },

    /** Early repayment / payoff: pay the exact remaining total in one batch. */
    async settleEarly(input): Promise<PaymentResult> {
      const q = await currentQuote(input.debtId, input.date);
      if (q.outstandingMinor === 0) {
        throw new DomainError('ALREADY_PAID', 'Nothing outstanding on this debt');
      }
      return recordPaymentImpl({ ...input, amountMinor: q.outstandingMinor });
    },

    async archive(id): Promise<Debt> {
      const existing = await debts.get(id);
      if (!existing) throw new DomainError('NOT_FOUND', `Debt ${id} not found`);
      return debts.update(id, { status: 'archived' });
    },

    async reopen(id): Promise<Debt> {
      const existing = await debts.get(id);
      if (!existing) throw new DomainError('NOT_FOUND', `Debt ${id} not found`);
      if (existing.status === 'active') {
        throw new DomainError('VALIDATION', 'Debt is already active');
      }
      return debts.update(id, { status: 'active' });
    },
  };
}