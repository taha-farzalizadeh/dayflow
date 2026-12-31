import {Nightscape} from './Nightscape';
import {IconPlus} from '../icons';
import { Button } from '../Controls';
import { CategoryMark, NavigationArrow } from '../icons';
import { BudgetPreview } from "../finance/budgets/shared";
import { useLabels } from "../finance/labels";
import { useMemo, useState } from "react";
import type { JSX } from "react";
import { liveQuery } from "dexie";
import { useApp } from "../context";
import { useLiveData, type LiveObservable, type LiveDataState } from "../hooks";
import { Badge, MoneyText, Widget } from "../components";
import { fmtDualDate, fmtPlainNumber, fmtToman } from "../format";
import {
  IconCalendar,
  IconCheckCircle,
  IconClock,
  IconNote,
  IconPill,
  IconWallet,
} from "../icons";
import {
  createDashboardSections,
  type ExpensesSection,
  type TasksSection,
} from "./viewmodel";
import type { InstallmentView } from "../../../modules/finance";
import type { DayScheduleEntry } from "../../../modules/medications";
import type { Task } from "../../../modules/planning";
import type { Note } from "../../../modules/notes";

/**
 * Dashboard screen (spec #6): bento grid of widgets — EVERY number loaded
 * from module services through the view-model aggregator. Each widget owns
 * its loading / error / empty state and re-subscribes on retry.
 */

/** Bridge a promise factory into a retryable reactive subscription. */
function useSection<T>(
  make: () => Promise<T>,
  deps: readonly unknown[] = [],
): LiveDataState<T> & { retry: () => void } {
  const [nonce, setNonce] = useState(0);
  const observable = useMemo(
    () => liveQuery(make) as unknown as LiveObservable<T>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nonce, ...deps],
  );
  const state = useLiveData(() => observable, [observable]);
  return { ...state, retry: () => setNonce((n) => n + 1) };
}

interface SectionWidgetBase<T> {
  title: string;
  icon: JSX.Element;
  className?: string;
  emptyText: string;
  render: (data: T) => JSX.Element;
  load: () => Promise<T>;
  deps?: readonly unknown[];
}

/** Generic states-wrapper so every tile behaves identically (spec #8). */
function SectionWidget<T>({
  title,
  icon,
  className,
  emptyText,
  render,
  load,
  deps,
}: SectionWidgetBase<T>): JSX.Element {
  const { t } = useApp();
  const state = useSection(load, deps);
  const data = state.data;
  const isEmpty = Array.isArray(data)
    ? data.length === 0
    : !!data &&
      typeof data === "object" &&
      "overdue" in data &&
      Object.values(data).every((v) => Array.isArray(v) && !v.length);
  return (
    <Widget
      title={title}
      icon={icon}
      className={className}
      loading={state.loading}
      error={state.error ? `${t("common.error")}: ${state.error}` : undefined}
      empty={isEmpty}
      emptyText={emptyText}
      action={
        state.error ? (
          <Button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={state.retry}
          >
            {t("common.retry")}
          </Button>
        ) : undefined
      }
    >
      {data !== undefined && !isEmpty ? render(data) : null}
    </Widget>
  );
}

function taskRow(task: Task, label: string, dueLabel?: string): JSX.Element {
  return (
    <li key={task.id} className="list-row" style={{ listStyle: "none" }}>
      <IconCheckCircle size={16} />
      <span className="grow">{task.title}</span>
      {dueLabel ? <span className="sub num">{dueLabel}</span> : null}
      {label ? <Badge>{label}</Badge> : null}
    </li>
  );
}

function DoseBadge({
  status,
}: {
  status: "taken" | "skipped" | "missed" | "pending";
}): JSX.Element | null {
  const { t } = useApp();
  // Pending rows carry meaning via their upcoming time label — no badge noise.
  if (status === "pending") return null;
  const tone =
    status === "taken" ? "ok" : status === "skipped" ? "warn" : "over";
  const label =
    status === "taken"
      ? t("common.taken")
      : status === "skipped"
        ? t("common.skipped")
        : "!";
  return <Badge tone={tone}>{label}</Badge>;
}

export function DashboardView({
  shopping,agenda,showNote,
  debts,
  tasks,
  quick,
  budgets,
}: {
  shopping:()=>void;agenda: JSX.Element;showNote:(id:string)=>void;
  debts: (id?: string) => void;
  tasks: () => void;
  budgets: () => void;
  quick: () => void;
}): JSX.Element {
  const labels = useLabels();
  const { services, t, fctx, todayKey } = useApp();
  const dateLabel = (key?: string | null) =>
    key ? fmtDualDate(key, fctx)[fctx.jalali ? "jalali" : "gregorian"] : "";
  const clock = new Intl.DateTimeFormat(fctx.lang, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: fctx.h12,
    numberingSystem: fctx.numerals,
    timeZone: "UTC",
  });
  const sections = useMemo(
    () =>
      createDashboardSections(
        { db: services.db, tasks: services.tasks, notes: services.notes },
        { todayKey,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone },
      ),
    [services, todayKey],
  );

  return (
    <div className="col overview">
      <header className="day-intro">
        <div>
          <span>{t("dash.today")}</span>
          <strong>{new Intl.DateTimeFormat(fctx.lang,{weekday:"long",timeZone:"UTC"}).format(new Date(todayKey))}</strong>
          <h1>
            {new Intl.DateTimeFormat(fctx.lang, {
              year: "numeric",
              day: "numeric",
              month: fctx.lang === "en" ? "short" : "long",
              calendar: fctx.jalali ? "persian" : "gregory",
              numberingSystem: fctx.numerals,
              timeZone: "UTC",
            }).format(new Date(todayKey))}
          </h1>
        </div>
        <Nightscape/>
        <div className="day-actions">
          <Button className="btn btn-primary" onClick={tasks}>
            <IconPlus size={17}/> {t("quickadd.mode.task")}
          </Button>
          <Button className="btn btn-subtle" onClick={quick}>
            <IconWallet size={17}/> {labels("addExpense")}
          </Button>
        </div>
      </header>
      {agenda}
      <div className="bento">
        <SectionWidget<TasksSection>
          title={t("widget.tasks")}
          icon={<IconCheckCircle size={18} />}
          emptyText={t("tasks.none")}
          load={() => sections.tasks()}
          render={(data) => (
            <ul className="list" style={{ margin: 0, padding: 0 }}>
              {data.overdue
                .slice(0, 3)
                .map((task) =>
                  taskRow(task, t("widget.overdue"), dateLabel(task.dueDate)),
                )}
              {data.today
                .slice(0, 5)
                .map((task) =>
                  taskRow(
                    task,
                    task.planDate === todayKey
                      ? t("tasks.plannedToday")
                      : t("tasks.dueToday"),
                  ),
                )}
              {data.upcoming
                .slice(0, 3)
                .map((task) => taskRow(task, "", dateLabel(task.dueDate)))}
            </ul>
          )}
        />

        <SectionWidget<ExpensesSection>
          title={t("widget.expensesToday")}
          icon={<IconWallet size={18} />}
          emptyText={t("expenses.none")}
          load={() => sections.expensesToday()}
          render={(data) =>
            data.currency ? (
              <p
                style={{
                  fontSize: "var(--text-2xl)",
                  fontWeight: 700,
                  marginBlock: 0,
                }}
              >
                {data.totals.map((row) => (
                  <span style={{ display: "block" }} key={row.currency}>
                    {data.private ? (
                      "••••"
                    ) : data.toman && row.currency === "IRR" ? (
                      fmtToman(row.spentMinor, fctx) + " " + labels("toman")
                    ) : (
                      <MoneyText
                        amountMinor={row.spentMinor}
                        currency={row.currency}
                        ctx={fctx}
                        kind="neutral"
                      />
                    )}
                  </span>
                ))}
              </p>
            ) : (
              <p className="muted text-sm" style={{ marginBlock: 0 }}>
                {t("expenses.none")}
              </p>
            )
          }
        />

        <div className="overview-budget">
          <BudgetPreview open={budgets} />
        </div>

        <SectionWidget<InstallmentView[]>
          title={t("widget.installments")}
          icon={<IconCalendar size={18} />}
          emptyText={t("installments.none")}
          load={() => sections.installments()}
          render={(rows) => (
            <ul className="list" style={{ margin: 0, padding: 0 }}>
              {rows.slice(0, 5).map((row) => (
                <li
                  key={row.installment.id}
                  className="list-row"
                  style={{ listStyle: "none" }}
                >
                  <span className="grow">
                    <Button
                      className="btn btn-ghost"
                      onClick={() => debts(row.installment.id)}
                    >
                      {row.debt.name} ↗
                    </Button>
                    <span className="sub" style={{ display: "block" }}>
                      {t("installments.dueOn", {
                        date: dateLabel(row.installment.dueDate),
                      })}
                    </span>
                  </span>
                  <MoneyText
                    amountMinor={row.owedMinor}
                    currency={row.debt.currency}
                    ctx={fctx}
                    kind="out"
                  />
                </li>
              ))}
            </ul>
          )}
        />

        <SectionWidget<DayScheduleEntry[]>
          title={t("widget.meds")}
          icon={<IconPill size={18} />}
          emptyText={t("meds.none")}
          load={() => sections.medications()}
          render={(entries) => (
            <ul className="list" style={{ margin: 0, padding: 0 }}>
              {entries.flatMap((entry) =>
                entry.occurrences.map((occurrence) => (
                  <li
                    key={`${entry.medication.id}-${occurrence.key}`}
                    className="list-row"
                    style={{ listStyle: "none" }}
                  >
                    <IconClock size={15} />
                    <span className="grow">
                      {entry.medication.name}
                      <span className="sub" style={{ display: "block" }}>
                        {entry.medication.amounts?.[occurrence.timeLabel]||entry.medication.dose} {entry.medication.unit}
                      </span>
                    </span>
                    <span className="num sub">
                      {/^\d{2}:\d{2}$/.test(occurrence.timeLabel)
                        ? clock.format(
                            new Date(
                              "2000-01-01T" + occurrence.timeLabel + ":00Z",
                            ),
                          )
                        : occurrence.timeLabel}
                    </span>
                    <DoseBadge status={occurrence.status} />
                  </li>
                )),
              )}
            </ul>
          )}
        />

        <SectionWidget<Note[]>
          title={t("widget.notes")}
          icon={<IconNote size={18} />}
          emptyText={t("notes.none")}
          load={() => sections.notes()}
          render={(rows) => (
            <ul className="list" style={{ margin: 0, padding: 0 }}>
              {rows.map((note) => (
                <li
                  key={note.id}
                  className="list-row"
                  style={{ listStyle: "none" }}
                >
                  <Button className="btn btn-ghost grow" onClick={()=>showNote(note.id)}>
                    {note.title ??
                      note.body.split("\n")[0]?.slice(0, 60) ??
                      t("common.empty")}
                  </Button>
                  {note.pinned ? <Badge>{t("notes.pinned")}</Badge> : null}
                  {note.tags.slice(0, 2).map((tag) => (
                    <Badge key={tag}>{tag}</Badge>
                  ))}
                </li>
              ))}
            </ul>
          )}
        />
        <Button className="card shopping-link" onClick={shopping}>
          <span className="widget-icon"><CategoryMark name="Groceries" /></span>
          <span className="widget-title">{t('nav.shopping')}</span>
          <NavigationArrow next />
        </Button>
      </div>
    </div>
  );
}
