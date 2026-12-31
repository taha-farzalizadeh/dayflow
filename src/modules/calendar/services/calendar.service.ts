import type { DayflowDB } from '../../../core/db/database';
import { createRepository, type Repository } from '../../../core/db/repository';
import { DomainError } from '../../../core/domain/errors';
import type { DateKey, ID } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import { expandRecurrence } from '../../../core/calendar/expander';
import { deviceTimeZone, epochToZonedParts, wallTimeToEpoch } from '../../../core/calendar/timezone';
import type { RecurrenceRule } from '../../../core/calendar/recurrence';
import { eventOverrideSchema, eventSchema, type CalendarEvent, type EventOverride } from '../domain/schemas';

/**
 * Calendar service — the module's write door (doc 02: `createEvent()`,
 * range expansion, agenda queries). Recurring events expand through the
 * shared core engine (Gregorian rrule + REAL Jalali conversion), honoring
 * exdates and per-instance overrides. `taskId` is an optional interop FK
 * (doc 02) — never validated against the planning module's tables.
 */

export interface CreateEventInput {
  kind?: CalendarEvent['kind'];
  place?: string;
  category?: string;
  projectId?: ID;
  title: string;
  /** Absolute instants (epoch ms). Wall time is interpreted in `tz`. */
  start: number;
  end: number;
  allDay?: boolean;
  /** IANA zone; defaults to the device zone at creation time. */
  tz?: string;
  recurrence?: RecurrenceRule;
  exdates?: DateKey[];
  reminders?: number[];
  taskId?: ID;
  notes?: string;
  color?: string;
}

export interface InstancePatch {
  title?: string;
  start?: number;
  end?: number;
  reminders?: number[];
  notes?: string;
}

/** One materialized occurrence of an event inside a query window. */
export interface ExpandedInstance {
  event: CalendarEvent;
  instanceKey: DateKey;
  start: number;
  end: number;
  cancelled: boolean;
  patch?: InstancePatch;
}

export interface ExpandOptions {
  /** Safety cap so pathological rules can't blow up a render pass. */
  maxInstances?: number;
  remindersOnly?: boolean;
}

/** Explicit contract keeps TS resolution shallow (codebase convention). */
export interface CalendarService {
  events: Repository<CalendarEvent>;
  overrides: Repository<EventOverride>;
  createEvent(input: CreateEventInput): Promise<CalendarEvent>;
  cancelInstance(eventId: ID, instanceKey: DateKey): Promise<EventOverride>;
  patchInstance(eventId: ID, instanceKey: DateKey, patch: InstancePatch): Promise<EventOverride>;
  expandRange(fromKey: DateKey, toKey: DateKey, options?: ExpandOptions): Promise<ExpandedInstance[]>;
  agendaForDay(dayKey: DateKey): Promise<ExpandedInstance[]>;
}

const overrideKey = (eventId: ID, instanceKey: DateKey): string => `${eventId}|${instanceKey}`;

export function createCalendarService(db: DayflowDB): CalendarService {
  const events = createRepository<CalendarEvent>(db, 'events', eventSchema);
  const overrides = createRepository<EventOverride>(db, 'eventOverrides', eventOverrideSchema);

  async function requireEvent(id: ID): Promise<CalendarEvent> {
    const event = await events.get(id);
    if (!event) throw new DomainError('NOT_FOUND', `Event ${id} not found`);
    return event;
  }

  async function upsertOverride(
    eventId: ID,
    instanceKey: DateKey,
    patch: InstancePatch | undefined,
    cancelled: boolean,
  ): Promise<EventOverride> {
    const existing = await db
      .table<EventOverride, ID>('eventOverrides')
      .filter((o) => isLive(o) && o.eventId === eventId && o.instanceKey === instanceKey)
      .first();
    if (existing) {
      return overrides.update(existing.id, {
        ...(patch ? { patch } : {}),
        cancelled: cancelled || existing.cancelled,
      });
    }
    return overrides.create({
      eventId,
      instanceKey,
      cancelled,
      ...(patch ? { patch } : {}),
    });
  }

  return {
    events,
    overrides,

    async createEvent(input): Promise<CalendarEvent> {
      if (input.end < input.start) {
        throw new DomainError('VALIDATION', 'Event end cannot precede its start');
      }
      const tz = input.tz ?? deviceTimeZone();
      // Proves the zone is usable NOW (wallTimeToEpoch throws on bad zones).
      wallTimeToEpoch(epochToZonedParts(input.start, tz).dateKey, '00:00', tz);
      return events.create({
        kind: input.kind,
        place: input.place,
        category: input.category,
        projectId: input.projectId,
        title: input.title,
        start: input.start,
        end: input.end,
        allDay: input.allDay ?? false,
        tz,
        recurrence: input.recurrence,
        exdates: input.exdates ?? [],
        reminders: input.reminders ?? [],
        taskId: input.taskId,
        notes: input.notes,
        color: input.color,
      });
    },

    async cancelInstance(eventId, instanceKey): Promise<EventOverride> {
      await requireEvent(eventId);
      return upsertOverride(eventId, instanceKey, undefined, true);
    },

    async patchInstance(eventId, instanceKey, patch): Promise<EventOverride> {
      await requireEvent(eventId);
      return upsertOverride(eventId, instanceKey, patch, false);
    },

    async expandRange(fromKey, toKey, options = {}): Promise<ExpandedInstance[]> {
      const localZone = deviceTimeZone();
      const max = options.maxInstances ?? 500;
      const floor = Date.parse(fromKey) - 86400000,
        ceiling = Date.parse(toKey) + 172800000;
      const allEvents = (
        await db.table<CalendarEvent>('events').where('start').below(ceiling).toArray()
      ).filter((e) => isLive(e) && !e.paused && (e.recurrence || e.end >= floor));
      const overrideRows = await db.table<EventOverride, ID>('eventOverrides').filter(isLive).toArray();
      const byInstance = new Map(overrideRows.map((o) => [overrideKey(o.eventId, o.instanceKey), o]));

      const moved = new Map<string, EventOverride[]>();
      for (const o of overrideRows)
        if (o.patch?.start && o.patch.start >= floor && o.patch.start < ceiling) {
          const list = moved.get(o.eventId) ?? [];
          list.push(o);
          moved.set(o.eventId, list);
        }
      const withOverrides = new Set(overrideRows.map((o) => o.eventId));
      const instances: ExpandedInstance[] = [];
      for (const event of allEvents) {
        const hasOverride = withOverrides.has(event.id);
        if (options.remindersOnly && !event.reminders.length && !hasOverride) continue;
        const tz = event.tz;
        if (!event.recurrence && !event.allDay && tz === localZone && !hasOverride) {
          const local = (ms: number) => {
            const d = new Date(ms);
            return [
              d.getFullYear(),
              String(d.getMonth() + 1).padStart(2, '0'),
              String(d.getDate()).padStart(2, '0'),
            ].join('-');
          };
          const instanceKey = local(event.start);
          if (
            instanceKey <= toKey &&
            local(Math.max(event.start, event.end - 1)) >= fromKey &&
            instances.length < max
          )
            instances.push({ event, instanceKey, start: event.start, end: event.end, cancelled: false });
          continue;
        }
        const anchorParts = epochToZonedParts(event.start, tz);
        const anchorKey = anchorParts.dateKey;
        const wallTime = `${String(anchorParts.hour).padStart(2, '0')}:${String(anchorParts.minute).padStart(2, '0')}`;
        const duration = Math.max(0, event.end - event.start);

        const first = new Date(Date.parse(fromKey) - Math.ceil(duration / 86400000) * 86400000)
          .toISOString()
          .slice(0, 10);
        const rule = event.recurrence;
        const dayKeys = rule
          ? expandRecurrence(
              rule.freq === 'weekly' || rule.freq === 'daily' ? { ...rule, calendar: 'gregorian' } : rule,
              anchorKey,
              { startKey: first > anchorKey ? first : anchorKey, endKey: toKey },
              event.exdates,
            )
          : anchorKey >= first && anchorKey <= toKey
            ? [anchorKey]
            : [];

        for (const o of moved.get(event.id) ?? [])
          if (!dayKeys.includes(o.instanceKey)) dayKeys.push(o.instanceKey);
        for (const instanceKey of dayKeys) {
          if (instances.length >= max) return instances.sort((a, b) => a.start - b.start);
          const override = byInstance.get(overrideKey(event.id, instanceKey));
          if (override?.cancelled) continue;
          const baseStart =
            !rule && !event.allDay
              ? event.start
              : event.allDay
                ? wallTimeToEpoch(instanceKey, '00:00', tz)
                : wallTimeToEpoch(instanceKey, wallTime, tz);
          const patched = override?.patch;
          const actual = patched?.start ?? baseStart,
            finish = patched?.end ?? baseStart + duration;
          if (
            epochToZonedParts(actual, tz).dateKey > toKey ||
            epochToZonedParts(Math.max(actual, finish - 1), tz).dateKey < fromKey
          )
            continue;
          instances.push({
            event,
            instanceKey,
            start: patched?.start ?? baseStart,
            end: patched?.end ?? baseStart + duration,
            cancelled: false,
            ...(patched ? { patch: patched as InstancePatch } : {}),
          });
        }
      }
      return instances.sort((a, b) => a.start - b.start || a.event.title.localeCompare(b.event.title));
    },

    async agendaForDay(dayKey): Promise<ExpandedInstance[]> {
      return this.expandRange(dayKey, dayKey);
    },
  };
}
