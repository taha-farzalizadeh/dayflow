import type { DayflowDB } from "../../core/db/database";
import type { Lang } from "./i18n";
import { dirForLang } from "./i18n";

/**
 * UI preferences persisted in the DB `settings` KV table — NOT localStorage.
 * Consequences (all intended): prefs are private to the encrypted-at-rest
 * browser store, survive backup/restore like any other row, and never touch
 * the "no sensitive data outside IndexedDB" policy surface.
 */

export interface UiPrefs {
  first?:number;
  jalali: boolean;
  h12: boolean;
  lang: Lang;
  numerals: "latn" | "arabext";
}

export const DEFAULT_PREFS: UiPrefs = {
  jalali: true,
  h12: false,
  lang: "fa",
  numerals: "arabext",
};

const PREFS_KEY = "ui.prefs";

interface SettingsRow {
  key: string;
  value: unknown;
}

function sanitize(value: unknown): UiPrefs {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_PREFS };
  const raw = value as Partial<Record<keyof UiPrefs, unknown>>;
  return {
    ...(typeof raw.first==='number' && raw.first>=0 && raw.first<=6?{first:raw.first}:{}),
    jalali: typeof raw.jalali === "boolean" ? raw.jalali : raw.lang !== "en",
    h12: raw.h12 === true,
    lang:
      raw.lang === "fa" || raw.lang === "en" ? raw.lang : DEFAULT_PREFS.lang,
    numerals:
      raw.numerals === "latn" || raw.numerals === "arabext"
        ? raw.numerals
        : DEFAULT_PREFS.numerals,
  };
}

/** Load + validate persisted prefs. Corrupt/missing rows fall back to defaults. */
export async function loadPrefs(db: DayflowDB): Promise<UiPrefs> {
  try {
    const row = await db.table<SettingsRow, string>("settings").get(PREFS_KEY);
    const prefs = sanitize(row?.value);
    const legacy = (await db.table("settings").get("calendar.preferences"))
      ?.value;
    if (typeof legacy?.j === "boolean") prefs.jalali = legacy.j;
    if (typeof legacy?.h12 === "boolean") prefs.h12 = legacy.h12;
    return prefs;
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export async function savePrefs(db: DayflowDB, prefs: UiPrefs): Promise<void> {
  await db.table("settings").put({ key: PREFS_KEY, value: prefs });
}

export function applyPrefsToDocument(prefs: UiPrefs): void {
  const root = document.documentElement;
  root.lang = prefs.lang;
  root.dir = dirForLang(prefs.lang);
}
