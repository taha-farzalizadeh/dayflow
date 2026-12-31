/** Public API of the calendar module — the only door (dependency rule 1). */

export {
  eventSchema,
  eventOverrideSchema,
  type CalendarEvent,
  type EventOverride,
} from './domain/schemas';

export {
  createCalendarService,
  type CalendarService,
  type CreateEventInput,
  type InstancePatch,
  type ExpandedInstance,
  type ExpandOptions,
} from './services/calendar.service';