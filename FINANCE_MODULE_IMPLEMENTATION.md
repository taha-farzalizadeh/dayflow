# Personal Finance Module Implementation

## Overview

A comprehensive personal finance management module for Dayflow built following fintech best practices. Provides complete CRUD operations for accounts, cards, transactions, categories, and budgets with strict ledger integrity rules.

## Core Features

### 1. Account Management
- **Account Types**: checking, savings, credit, cash, investment, loan
- **Multi-currency Support**: Each account has a single currency (IRR, USD, EUR, etc.)
- **Opening Balances**: Recorded as special transactions, automatically excluded from reports
- **Credit Accounts**: Require `creditLimitMinor` and display available credit
- **Sorting**: Customizable sort order via `sortOrder` field
- **Archiving**: Soft delete via `isArchived` flag
- **Balance Tracking**: Derived from opening balance + all transactions (never stored)

### 2. Card Management
- **Bank Cards**: Link multiple cards to a single account
- **Security**: Only stores last 4 digits, expiry date, nickname, status
- **Never Stored**: Full card numbers, CVVs, PINs
- **Card Status**: active, expired, frozen, lost, cancelled
- **Expiry Validation**: Prevents creating/updating cards with past expiry dates

### 3. Transaction Management

#### Transaction Types
- `income`: Money coming in
- `expense`: Money going out
- `transfer`: Between accounts (creates two linked legs)
- `adjustment`: Balance corrections
- `refund`: Returns/refunds of previous expenses
- `opening_balance`: Initial account balance (special type)

#### Quick Entry (Minimum Fields)
```typescript
recordTransaction({
  accountId: 'acc_123',
  kind: 'expense',
  amountMinor: 50_000  // 500.00 in minor units
})
```

#### Full Entry (All Optional Fields)
```typescript
recordTransaction({
  accountId: 'acc_123',
  kind: 'expense',
  amountMinor: 50_000,
  categoryId: 'cat_456',
  payee: 'Coffee Shop',
  notes: 'Morning coffee',
  date: '2024-01-15',
  cardId: 'card_789',
  tags: ['coffee', 'morning'],
  attachments: [{
    type: 'receipt',
    url: 'https://...',
    filename: 'receipt.jpg'
  }]
})
```

#### Transfer Handling
- **Atomic Operations**: Both legs created in single transaction
- **Linked Legs**: Via `transferPairId`
- **Currency Validation**: Must be same currency
- **Ledger Integrity**: Outgoing leg = expense, incoming leg = income
- **Report Exclusion**: Transfers not counted in income/expense totals
- **Atomic Deletion**: Deleting one leg automatically deletes the other

#### Refund Tracking
- **Linked to Original**: Via `refundOfTransactionId`
- **Validation**: Cannot exceed original transaction amount
- **Multi-refund Support**: Track multiple partial refunds
- **Status Tracking**: Original transaction marked as refunded

#### Duplicate Detection
- **Smart Detection**: Same account, amount, and payee within 5-minute window
- **Warning Only**: Doesn't prevent, just warns user
- **Configurable**: Can be bypassed when needed

### 4. Category Management
- **Hierarchical**: Support for parent/child categories
- **Icons & Colors**: Visual customization
- **Budget Tracking**: Link budgets to categories
- **Usage Tracking**: Track spending by category

### 5. Budget Management
- **Period Types**: monthly, quarterly, yearly, custom
- **Category-based**: One budget per category per period
- **Rollover**: Optional carryover of unspent amounts
- **Alerts**: Warning and exceeded thresholds
- **Progress Tracking**: Real-time spending vs. budget

### 6. Reports & Analytics

#### Period Summary
```typescript
{
  period: { start, end },
  currency: 'IRR',
  totalIncome: 10_000_000,
  totalExpenses: 7_500_000,
  netCashFlow: 2_500_000,
  transactionCount: 42
}
```

#### Category Breakdown
- Spending by category for a period
- Percentage of total expenses
- Transaction counts
- Sorted by amount (descending)

#### Budget Progress
- Current spending vs. budget limit
- Percentage used
- Amount remaining
- Status (ok, warning, exceeded)

#### Cash Flow Analysis
- Income vs. expenses over time
- Net cash flow trends
- Customizable time periods

#### Net Worth History
- Total assets across all accounts
- Historical tracking
- Multi-currency support

#### Top Payees
- Spending by payee/merchant
- Transaction counts
- Time period filtering

## Technical Architecture

### Money Handling
- **Integer Minor Units**: All amounts stored as integers (cents, fils, etc.)
- **No Floating Point**: Prevents rounding errors
- **Display Formatting**: Convert to major units only for display
- **Example**: $50.00 stored as `5000` (cents)

### Ledger Integrity Rules
1. Account balances = opening balance + sum of transactions
2. Transfers don't affect income/expense totals
3. Every financial operation preserves the ledger equation
4. Atomic operations ensure consistency
5. No direct balance modifications

### Database Schema

#### Accounts Table
```sql
- id (primary key)
- userId (foreign key)
- name
- kind (checking, savings, credit, etc.)
- currency
- creditLimitMinor (nullable)
- isArchived
- sortOrder (default 0)
- openingBalanceTransactionId (nullable)
- createdAt
- updatedAt
```

#### Cards Table
```sql
- id (primary key)
- accountId (foreign key)
- nickname
- last4
- expiryMonth
- expiryYear
- network (visa, mastercard, etc.)
- status (active, expired, etc.)
- createdAt
- updatedAt
```

#### Transactions Table
```sql
- id (primary key)
- accountId (foreign key)
- userId (foreign key)
- kind
- amountMinor
- categoryId (nullable)
- payee (nullable)
- notes (nullable)
- date
- cardId (nullable)
- transferPairId (nullable)
- refundOfTransactionId (nullable)
- isRecurring
- recurrenceRule (nullable)
- tags (json array)
- attachments (json array)
- createdAt
- updatedAt
```

#### Categories Table
```sql
- id (primary key)
- userId (foreign key)
- name
- parentId (nullable, foreign key)
- icon (nullable)
- color (nullable)
- createdAt
- updatedAt
```

#### Budgets Table
```sql
- id (primary key)
- userId (foreign key)
- categoryId (foreign key)
- amountMinor
- currency
- period (monthly, quarterly, yearly, custom)
- startDate
- endDate (nullable)
- rollover
- warningThreshold (nullable)
- createdAt
- updatedAt
```

### Module Structure

```
src/modules/finance/
├── domain/
│   ├── schemas.ts         # Zod schemas and TypeScript types
│   └── rules.ts          # Pure business logic and validation
├── repositories/
│   ├── account.repository.ts
│   ├── card.repository.ts
│   ├── transaction.repository.ts
│   ├── category.repository.ts
│   └── budget.repository.ts
├── queries/
│   ├── balances.ts       # Balance calculations
│   └── reports.ts        # Analytics and reports
├── services/
│   ├── finance.service.ts         # Original service (legacy)
│   └── finance-enhanced.service.ts # Complete implementation
├── enhanced.test.ts      # 23 comprehensive tests
├── integrity.test.ts     # 5 ledger integrity tests
├── lifecycle.test.ts     # 4 lifecycle tests
└── index.ts             # Public API exports
```

## API Usage Examples

### Creating an Account with Opening Balance
```typescript
const account = await service.createAccount({
  name: 'Checking Account',
  kind: 'checking',
  currency: 'USD',
  openingBalanceMinor: 100_000  // $1,000.00
});
```

### Adding a Card
```typescript
const card = await service.createCard({
  accountId: account.id,
  nickname: 'Primary Visa',
  last4: '1234',
  expiryMonth: 12,
  expiryYear: 2025,
  network: 'visa'
});
```

### Recording a Transaction
```typescript
// Quick entry
const tx = await service.recordTransaction({
  accountId: account.id,
  kind: 'expense',
  amountMinor: 5_000  // $50.00
});

// Full entry
const tx = await service.recordTransaction({
  accountId: account.id,
  kind: 'expense',
  amountMinor: 5_000,
  categoryId: 'cat_groceries',
  payee: 'Whole Foods',
  notes: 'Weekly groceries',
  date: '2024-01-15',
  cardId: card.id,
  tags: ['groceries', 'food']
});
```

### Creating a Transfer
```typescript
const { outgoing, incoming } = await service.createTransfer({
  fromAccountId: checking.id,
  toAccountId: savings.id,
  amountMinor: 50_000  // $500.00
});
```

### Recording a Refund
```typescript
const refund = await service.recordTransaction({
  accountId: account.id,
  kind: 'refund',
  amountMinor: 2_500,  // $25.00 partial refund
  refundOfTransactionId: original.id
});
```

### Creating a Budget
```typescript
const budget = await service.createBudget({
  categoryId: 'cat_groceries',
  amountMinor: 50_000,  // $500.00/month
  currency: 'USD',
  period: 'monthly',
  startDate: '2024-01-01',
  rollover: true,
  warningThreshold: 80  // Alert at 80%
});
```

### Getting Budget Progress
```typescript
const progress = await service.getBudgetProgress('budget_123');
// {
//   spentMinor: 35_000,
//   limitMinor: 50_000,
//   remainingMinor: 15_000,
//   percentUsed: 70,
//   status: 'ok' | 'warning' | 'exceeded'
// }
```

### Generating Reports
```typescript
// Period summary
const summary = await service.getPeriodSummary({
  userId: 'user_123',
  currency: 'USD',
  startDate: '2024-01-01',
  endDate: '2024-01-31'
});

// Category breakdown
const breakdown = await service.getCategoryBreakdown({
  userId: 'user_123',
  startDate: '2024-01-01',
  endDate: '2024-01-31'
});

// Cash flow
const cashFlow = await service.getCashFlow({
  userId: 'user_123',
  currency: 'USD',
  startDate: '2024-01-01',
  endDate: '2024-12-31',
  groupBy: 'month'
});
```

## Validation & Error Handling

### Domain Errors
All validation errors are thrown as `DomainError` with specific error codes:

- `CREDIT_LIMIT_REQUIRED`: Credit account without limit
- `OPENING_BALANCE_CURRENCY_MISMATCH`: Opening balance in wrong currency
- `CARD_EXPIRED`: Card expiry date in the past
- `INVALID_CARD_LAST4`: Last 4 digits not exactly 4 digits
- `CURRENCY_MISMATCH`: Transfer between different currencies
- `INVALID_TRANSFER_PAIR`: Transfer operation missing required IDs
- `CANNOT_EDIT_TRANSFER`: Attempt to modify transfer transaction
- `REFUND_EXCEEDS_ORIGINAL`: Refund amount > original transaction
- `CANNOT_DELETE_ACCOUNT_WITH_TRANSACTIONS`: Protected deletion

### Input Validation
All inputs validated using Zod schemas before reaching business logic:

```typescript
// Automatically validated
const tx = await service.recordTransaction({
  accountId: 'acc_123',
  kind: 'invalid_kind',  // ❌ Throws validation error
  amountMinor: -100      // ❌ Must be positive
});
```

## Testing

### Test Coverage
- **32 Total Tests**: All passing ✓
  - 23 enhanced functionality tests
  - 5 ledger integrity tests
  - 4 lifecycle tests

### Test Categories
1. **Account Management**: Creation, archiving, credit limits
2. **Card Management**: Creation, expiry validation, format validation
3. **Transaction Management**: Quick/full entry, transfers, refunds, duplicates
4. **Budget Management**: Creation, progress tracking, alerts
5. **Reports & Analytics**: Period summaries, category breakdown, transfer exclusion
6. **Ledger Integrity**: Balance calculations, transfer atomicity
7. **Lifecycle**: Entity relationships, cascading operations

## Security Considerations

### PCI Compliance
- ✅ Never store full card numbers
- ✅ Never store CVV/PIN
- ✅ Only last 4 digits retained
- ✅ Expiry dates encrypted at rest (application level)

### Data Integrity
- ✅ All financial operations in database transactions
- ✅ Atomic transfer creation/deletion
- ✅ Ledger equation always preserved
- ✅ No direct balance modifications
- ✅ All amounts validated > 0

### Access Control
- ✅ All operations require `userId`
- ✅ Row-level security in queries
- ✅ No cross-user data access
- ✅ Soft deletes for audit trail

## Performance Considerations

### Indexes
- `accounts(userId, sortOrder)` - Fast sorted listing
- `transactions(accountId, date)` - Balance calculations
- `transactions(userId, date)` - Report generation
- `cards(accountId)` - Card lookups
- `budgets(categoryId, startDate, endDate)` - Budget queries

### Query Optimization
- Balance calculations use indexed date ranges
- Reports pre-filter by userId and date
- Category breakdown uses aggregation
- Net worth calculated per currency

### Caching Opportunities
- Account balances (invalidate on transaction)
- Budget progress (invalidate on new transaction)
- Category totals (invalidate on transaction)
- Net worth snapshots (daily cache)

## Future Enhancements

### Planned Features
1. **Recurring Transactions**: Auto-create based on rules
2. **Budget Rollover**: Carry forward unused amounts
3. **Multi-currency Reports**: Exchange rate support
4. **Jalali Calendar**: Support for Persian dates in reports
5. **Investment Tracking**: Portfolio management
6. **Loan Amortization**: Payment schedules
7. **Receipt OCR**: Extract amount/payee from images
8. **Smart Categorization**: ML-based category suggestions
9. **Spending Insights**: Anomaly detection, trends
10. **Export/Import**: CSV, OFX, QFX formats

### Technical Debt
- None currently identified
- All tests passing
- Full validation coverage
- Complete documentation

## Migration Notes

### From Legacy Service
The original `finance.service.ts` remains intact. New code should use `FinanceEnhancedService`:

```typescript
// Old (still works)
import { createFinanceService } from '@/modules/finance';
const service = createFinanceService(db, userId);

// New (recommended)
import { FinanceEnhancedService } from '@/modules/finance';
const service = new FinanceEnhancedService(db, userId);
```

### Database Migrations
Run migrations to add new tables and columns:

```typescript
import { runMigrations } from '@/core/db/migrations';
await runMigrations(db);
```

New migrations:
- Add `cards` table
- Add `sortOrder` to accounts
- Add `cardId`, `transferPairId`, `refundOfTransactionId` to transactions
- Add indexes for performance

## Support & Troubleshooting

### Common Issues

**Q: Balance doesn't match expectations**
A: Balances are calculated from opening balance + all transactions. Check for:
- Opening balance transaction
- Deleted transactions
- Transfer transactions (count as income/expense for the account)

**Q: Transfer not showing in reports**
A: Transfers are intentionally excluded from income/expense totals to avoid double-counting.

**Q: Can't edit a transaction**
A: Transfer transactions can't be edited. Delete and recreate instead. This preserves ledger integrity.

**Q: Refund validation failing**
A: Total refunds (including this one) cannot exceed original transaction amount. Check existing refunds.

**Q: Duplicate transaction warning**
A: Same account, amount, and payee within 5 minutes. Can be bypassed if intentional.

### Debug Helpers

```typescript
// Check account balance
const balance = await accountRepo.getBalance('acc_123');

// Get all transactions
const txs = await txRepo.findByAccount('acc_123');

// Verify transfer pair
const pair = await txRepo.findTransferPair('pair_123');

// Check budget status
const progress = await service.getBudgetProgress('budget_123');
```

## License & Credits

Part of the Dayflow personal productivity suite.
Implemented following fintech best practices and PCI-DSS guidelines.
