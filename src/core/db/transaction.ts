/**
 * Atomic read-write transaction over named tables.
 *
 * `db` is typed as `object` deliberately: this helper only needs to hand
 * the instance to Dexie's runtime `transaction(mode, tableNames, scope)`.
 * Typing it as the full Dexie interface drags Dexie's polymorphic-this
 * overloads (TXWithTables<this>) into structural type comparisons, which
 * exhausts TypeScript's instantiation depth (TS2589). Runtime behavior is
 * identical — Dexie accepts table-name strings as the scope.
 *
 * All multi-table writes MUST go through this helper so atomicity is
 * explicit and auditable.
 */
export function rwTransaction<R>(
  db: object,
  tables: readonly string[],
  scope: () => Promise<R>,
): Promise<R> {
  const scoped = db as unknown as {
    transaction: (mode: 'rw', tables: readonly string[], scope: () => Promise<R>) => Promise<R>;
  };
  return scoped.transaction('rw', tables, scope);
}
