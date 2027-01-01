import { feedback, reportSave } from '../Feedback';
import { Button } from '../Controls';
import {Controls} from './Security';
import { useCal } from "../calendar/data";
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { useApp } from "../context";
import { Card, Segmented } from "../components";
import { fmtPlainNumber } from "../format";
import { requestPersistence } from "../../../core/db/database";
import type { Lang } from "../i18n";
import type { UiPrefs } from "../prefs";
import { IconDatabase, IconGlobe, IconHash } from "../icons";

/**
 * Settings & user controls (spec #3/#5): language (RTL/LTR), numeral
 * system, storage persistence — every control writes through prefs (DB
 * settings KV) so choices survive backup/restore like any other row.
 */

interface StorageEstimate {
  usage?: number;
  quota?: number;
}

import { NotificationOptions } from "../shell/ReminderPanel";
export function SettingsView(): JSX.Element {
  const { pref, save, l } = useCal();
  const { prefs, updatePrefs, t, services } = useApp();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD || !navigator.serviceWorker) return;
    void navigator.serviceWorker.ready.then(() => setOffline(true));
  }, []);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);

  useEffect(() => {
    if(!navigator.storage?.persisted)setPersisted(false);
    void navigator.storage
      ?.persisted?.()
      .then(setPersisted)
      .catch(() => setPersisted(false));
    void navigator.storage
      ?.estimate?.()
      .then((e) => setEstimate(e as StorageEstimate))
      .catch(() => setEstimate(null));
  }, []);

  async function requestPersist(): Promise<void> {
    const granted = await requestPersistence();
    feedback(t(granted ? 'settings.persisted' : 'settings.notPersisted'), !granted);
    setPersisted(granted);
    void navigator.storage
      ?.estimate?.()
      .then((e) => setEstimate(e as StorageEstimate))
      .catch(() => undefined);
  }

  return (
    <div
      className="col settings-layout"
    >
      <h1 style={{ fontSize: "var(--text-xl)", fontWeight: 700 }}>
        {t("settings.title")}
      </h1>

      <Card className="col">
        <h2 className="widget-title">{t("settings.appearance")}</h2>

        <label className="field-label mt-4">{t("settings.language")}</label>
        <Segmented<Lang>
          ariaLabel={t("settings.language")}
          value={prefs.lang}
          onChange={(lang) => void updatePrefs({ lang }).then(() => feedback(lang === 'fa' ? 'ذخیره شد' : 'Saved'), () => feedback(t('common.error'), true))}
          options={[
            {
              value: "en",
              label: l("English", "انگلیسی"),
              icon: <IconGlobe size={14} />,
            },
            { value: "fa", label: "فارسی" },
          ]}
        />

        <label className="field-label mt-4">{t("settings.numerals")}</label>
        <Segmented<UiPrefs["numerals"]>
          ariaLabel={t("settings.numerals")}
          value={prefs.numerals}
          onChange={(numerals) => void reportSave(updatePrefs({ numerals }))}
          options={[
            {
              value: "latn",
              label: t("settings.numerals.latn"),
              icon: <IconHash size={14} />,
            },
            { value: "arabext", label: t("settings.numerals.arabext") },
          ]}
        />
        <p className="muted text-xs mt-4">
          {fmtPlainNumber(1234567, {
            lang: prefs.lang,
            numerals: prefs.numerals,
          })}
        </p>
        <label className="field-label mt-4">{t("nav.calendar")}</label>
        <Segmented
          ariaLabel={t("nav.calendar")}
          value={pref.j ? "j" : "g"}
          onChange={(v) => void save({ j: v === "j" })}
          options={[
            { value: "j", label: l("Jalali", "شمسی") },
            { value: "g", label: l("Gregorian", "میلادی") },
          ]}
        />
        <label className="field-label mt-4">
          {l("Time format", "نمایش ساعت")}
        </label>
        <Segmented
          ariaLabel={l("Time format", "نمایش ساعت")}
          value={pref.h12 ? "half" : "full"}
          onChange={(v) => void save({ h12: v === "half" })}
          options={[
            { value: "half", label: l("12 hour", "۱۲ ساعته") },
            { value: "full", label: l("24 hour", "۲۴ ساعته") },
          ]}
        />
      </Card>
      <Controls/><Card><NotificationOptions /></Card>

      <Card className="col">
        <h2 className="widget-title row">
          <IconDatabase size={16} /> {t("settings.storage")}
        </h2>
        <p className="text-sm" role="status">
          {offline ? l('Ready offline', 'آماده استفاده آفلاین') :
            !import.meta.env.PROD || !navigator.serviceWorker
              ? l('Offline launch requires the HTTPS production app.', 'برای اجرای آفلاین، نسخه نهایی را با HTTPS باز کنید.')
              : l('Offline launch not ready yet', 'اجرای آفلاین هنوز آماده نیست')}
        </p>
        <p className="text-sm" role="status">
          {persisted === null
            ? t("common.loading")
            : persisted
              ? t("settings.persisted")
              : t("settings.notPersisted")}
        </p>
        {estimate?.usage !== undefined ? (
          <p className="muted text-xs num">
            {fmtPlainNumber(estimate.usage / 1024 / 1024, prefs)}{" "}
            {l("MB", "مگابایت")}
            {estimate.quota
              ? ` / ${fmtPlainNumber(estimate.quota / 1024 / 1024 / 1024, prefs)} ${l("GB", "گیگابایت")}`
              : ""}
          </p>
        ) : null}
        {persisted === false ? (
          <Button
            type="button"
            className="btn btn-subtle btn-sm"
            onClick={() => void requestPersist()}
          >
            {t("settings.requestPersist")}
          </Button>
        ) : null}
        <p className="muted text-xs">{t("settings.privacy")}</p>
        <p className="muted text-xs num">
          {l("Database version", "نسخه پایگاه داده")}{" "}
          {fmtPlainNumber(services.db.verno, prefs)}
        </p>
      </Card>
    </div>
  );
}
