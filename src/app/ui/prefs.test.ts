import { describe, expect, it } from "vitest";
import { freshDb } from "../../test/factories";
import { DEFAULT_PREFS, loadPrefs, savePrefs } from "./prefs";

describe("ui prefs · persistence (settings KV, never localStorage)", () => {
  it("round-trips valid prefs through the database", async () => {
    const db = freshDb();
    await savePrefs(db, { ...DEFAULT_PREFS, lang: "en", numerals: "latn" });
    expect(await loadPrefs(db)).toEqual({
      ...DEFAULT_PREFS,
      lang: "en",
      numerals: "latn",
    });
  });

  it("missing row → defaults; corrupt value → defaults (never throws)", async () => {
    const db = freshDb();
    expect(await loadPrefs(db)).toEqual(DEFAULT_PREFS);

    await db
      .table("settings")
      .put({ key: "ui.prefs", value: { theme: "neon", lang: 42 } });
    expect(await loadPrefs(db)).toEqual(DEFAULT_PREFS);

    await db
      .table("settings")
      .put({ key: "ui.prefs", value: "garbage-string" });
    expect(await loadPrefs(db)).toEqual(DEFAULT_PREFS);
  });

  it("partial garbage keeps only the valid fields", async () => {
    const db = freshDb();
    await db.table("settings").put({
      key: "ui.prefs",
      value: { theme: "light", lang: "fa", numerals: "klingon" },
    });
    expect(await loadPrefs(db)).toEqual(DEFAULT_PREFS);
  });

  it("keeps existing calendar settings independent from language and digits", async () => {
    const db = freshDb();
    await db
      .table("settings")
      .put({ key: "calendar.preferences", value: { j: false, h12: true } });
    await savePrefs(db, { ...DEFAULT_PREFS, lang: "fa", numerals: "latn" });
    expect(await loadPrefs(db)).toMatchObject({
      lang: "fa",
      numerals: "latn",
      jalali: false,
      h12: true,
    });
  });

  it("uses Persian and Jalali on first launch and keeps legacy English preferences", async () => {
    const db = freshDb();
    expect(await loadPrefs(db)).toMatchObject({
      lang: "fa",
      jalali: true,
      numerals: "arabext",
    });
    await db
      .table("settings")
      .put({
        key: "ui.prefs",
        value: { lang: "en", theme: "light", numerals: "latn" },
      });
    expect(await loadPrefs(db)).toEqual({
      lang: "en",
      jalali: false,
      numerals: "latn",
      h12: false,
    });
  });
});
