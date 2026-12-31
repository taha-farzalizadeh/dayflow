/**
 * Ambient typings for the untyped CJS package `jalaali-js` (Persian
 * calendar conversion). Only the surface Dayflow actually uses is
 * declared here; keeping it in core/calendar makes the declaration
 * discoverable for every consumer (expander, debt schedules, …).
 */
declare module 'jalaali-js' {
  export interface JalaaliDate {
    jy: number;
    jm: number;
    jd: number;
  }
  export interface GregorianDate {
    gy: number;
    gm: number;
    gd: number;
  }

  export function toJalaali(gy: number, gm: number, gd: number): JalaaliDate;
  export function toGregorian(jy: number, jm: number, jd: number): GregorianDate;
  export function isValidJalaaliDate(jy: number, jm: number, jd: number): boolean;
  export function isLeapJalaaliYear(jy: number): boolean;
  /** Length of a Jalaali month (29–31 days depending on leap status). */
  export function jalaaliMonthLength(jy: number, jm: number): number;
}