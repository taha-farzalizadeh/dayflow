# Installment, Loan & Debt Management Module

## Overview

The debt subdomain lives inside the `finance` module (architecture doc 01:
"Installments, loans, debts → finance (debt subdomain)"). One `debts`
aggregate covers all three flavors — personal loans, installment purchases
and informal IOUs — with child `installments` rows materializing the payment
schedule (doc 03 data model).

```text
src/modules/finance/
├── domain/
│   ├── schemas.ts            # debtSchema / installmentSchema (+interest, lateFee, reminders, attachments)
│   └── debt-rules.ts         # PURE: schedule generation, interest math, late fees, allocation
├── services/
│   └── debt.service.ts       # createDebtService — all money movement goes through here
├── queries/
│   └── debts.ts              # derived read models (upcoming/overdue/paid/remaining/totals/reminders)
├── domain/debt-rules.test.ts       # 20 pure-calculation tests
├── services/debt-payments.test.ts  # 16 integration tests (ledger integrity!)
└── debts.queries.test.ts           # 10 read-model tests
```

## Feature map

| Feature | Where | Notes |
|---|---|---|
| Personal loans / installment purchases / IOUs | `debtSchema.type` = `loan` \| `installment` \| `personal` | one aggregate, one code path |
| Money owed to others / by others | `direction` = `i_owe` \| `owed_to_me` | drives ledger sign (expense vs income) |
| Total & remaining amounts | `principalMinor` (total) · `quote()` / `debtSummary()` (remaining, derived) | never stored as balance |
| Payment schedules | `generateSchedule()` → child `installments` | monthly / biweekly / weekly |
| Interest rates | `interest.mode` none/flat/declining, integer basis points | exact splits; remainder on last row |
| Due dates & calendar edge cases | `addMonthsKey` clamping (Jan 31 → Feb 28/29), Jalali via jalaali-js | leap years, month/year rollovers tested |
| Partial payments | multiple linked transactions per installment; paid state DERIVED | waterfall allocation, oldest first |
| Early repayments | `settleEarly()` quotes exact outstanding incl. accrued fees | pays everything in one batch |
| Late payment fees | `lateFee` {graceDays, flatMinor | percentOfInstallmentBps} | fee folds into effective owed |
| Payment history | linked `transactions` (debtId + installmentId + clientRequestId) | deleting a payment reverses state |
| Contract attachments | `debtSchema.attachments` (references only, never documents) | metadata-only updates allowed |
| Payment reminders | `reminders` {enabled, beforeDays} → `paymentReminders()` | concrete dates clipped to future |

## Hard invariants (enforced + tested)

1. **Every actual payment writes a finance-module transaction.** `recordPayment`
   creates one ledger transaction per allocated installment (`i_owe` → expense,
   `owed_to_me` → income), linked via `debtId` / `installmentId`.
2. **Balances are never modified directly.** Account balances stay
   `Σ transaction deltas`; tests assert `accountBalance()` moves exactly by
   the payment amounts, and that deleting a payment restores the balance.
3. **Duplicate payments are impossible.** An optional `clientRequestId`
   idempotency key rejects repeats with `DUPLICATE_PAYMENT` (details include
   the existing transaction); overpayments are rejected (`OVERPAYMENT_REJECTED`)
   instead of silently stored.
4. **Atomicity.** Payments and schedule creation run inside single Dexie
   `rw` transactions (`rwTransaction` helper) — every row lands or none does.
5. **Derived state only.** "Paid", "outstanding", "overdue", summaries and
   monthly figures are computed from transactions at query time (doc 03).

## Read models (`queries/debts.ts`)

- `upcomingPayments(db, from, to, opts?, asOf?)` — unpaid installments in window
- `overduePayments(db, asOf?, opts?)` — past-due items with `daysOverdue`
- `paidInstallments(db, opts?, asOf?)` / `remainingInstallments(db, opts?, asOf?)`
- `debtSummary(db, debtId, asOf?)` — scheduled / paid / outstanding / progress %
- `totalOutstandingDebts(db, opts?, asOf?)` — grouped by currency+direction
- `monthlyPaymentSummary(db, 'YYYY-MM')` — scheduled vs actually-paid per group
- `paymentReminders(db, asOf?, horizonDays?)` — reminder plan for enabled debts

All as-of parameters default to today but are injectable for determinism.

## Usage

```typescript
import { createData } from '@/app/data';

const data = createData();
const debts = createDebtService(data.db);

const { debt, installments } = await debts.create({
  type: 'loan', direction: 'i_owe', name: 'Car loan',
  principalMinor: 120_000_000, currency: 'IRR',
  startDate: '2026-01-15', calendar: 'gregorian',
  schedule: { count: 12 },
  interest: { mode: 'declining', annualRateBps: 1_800 }, // 18% p.a.
  lateFee: { graceDays: 5, percentOfInstallmentBps: 200 },
  attachments: ['files/car-contract.pdf'],
});

await debts.recordPayment({
  debtId: debt.id, accountId: walletAccountId,
  amountMinor: 12_000_000, date: '2026-02-10',
  clientRequestId: crypto.randomUUID(), // retry-safe
});

await debts.settleEarly({ debtId: debt.id, accountId: walletAccountId, date: '2026-06-01' });
```

## Schema notes

- All new fields are **additive optionals** — no DB migration needed, old
  backups restore cleanly, and existing `payInstallment` legacy flow keeps
  working (`paidTransactionId` remains a display-only pointer set once an
  installment is fully covered).
- New error codes: `DUPLICATE_PAYMENT`, `OVERPAYMENT_REJECTED`,
  `DEBT_NOT_PAYABLE`, `INSTALLMENT_LOCKED`, `INVALID_SCHEDULE`.