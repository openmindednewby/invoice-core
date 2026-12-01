import { MONTHS_EL, MONTHS_EL_ACCUSATIVE, MONTHS_EN } from '../period';
import { Cadence } from './Cadence';

const MONTHS_IN_YEAR = 12;
const QUARTER_MONTHS = 3;
const YEAR_LENGTH = 4;
const MONTH_START = 5;
const DAY_START = 8;
const MONTH_TABLES = [MONTHS_EN, MONTHS_EL, MONTHS_EL_ACCUSATIVE];
const NAMES_LONGEST_FIRST = MONTH_TABLES.flat().sort((a, b) => b.length - a.length);
const PERIOD_TEXT = new RegExp(`(?<!\\p{L})(${NAMES_LONGEST_FIRST.join('|')})(\\s+)(\\d{4})(?!\\d)`, 'gu');
const CADENCE_MONTHS: Record<Cadence, number> = {
  [Cadence.Monthly]: 1,
  [Cadence.Quarterly]: QUARTER_MONTHS,
  [Cadence.Yearly]: MONTHS_IN_YEAR,
};

function monthIndex(period: string): number {
  return Number(period.slice(0, YEAR_LENGTH)) * MONTHS_IN_YEAR + Number(period.slice(MONTH_START, MONTH_START + 2)) - 1;
}

function periodOf(index: number): string {
  return `${String(Math.floor(index / MONTHS_IN_YEAR))}-${String((index % MONTHS_IN_YEAR) + 1).padStart(2, '0')}`;
}

/** How many months each period of a cadence moves. */
export function cadenceMonths(cadence: Cadence): number {
  return CADENCE_MONTHS[cadence];
}

/** Moves a YYYY-MM period by a number of months, across years. */
export function addMonthsToPeriod(period: string, months: number): string {
  return periodOf(monthIndex(period) + months);
}

/** The number of months from one YYYY-MM period to another. */
export function monthsBetween(from: string, to: string): number {
  return monthIndex(to) - monthIndex(from);
}

/** Moves a YYYY-MM-DD date by a number of months, clamping the day to the last day of the target month. */
export function addMonthsToDate(date: string, months: number): string {
  const period = addMonthsToPeriod(date.slice(0, DAY_START - 1), months);
  const index = monthIndex(period);
  const lastDay = new Date(Date.UTC(Math.floor(index / MONTHS_IN_YEAR), (index % MONTHS_IN_YEAR) + 1, 0)).getUTCDate();
  return `${period}-${String(Math.min(Number(date.slice(DAY_START)), lastDay)).padStart(2, '0')}`;
}

function shiftName(name: string, year: string, months: number): string {
  const table = MONTH_TABLES.find((names) => names.includes(name)) ?? MONTHS_EN;
  const shifted = addMonthsToPeriod(`${year}-${String(table.indexOf(name) + 1).padStart(2, '0')}`, months);
  return `${table[Number(shifted.slice(MONTH_START)) - 1] ?? name}\u0000${shifted.slice(0, YEAR_LENGTH)}`;
}

/** Moves every "Month YYYY" in a text (English, Greek nominative or accusative) forward, keeping its language and case. */
export function shiftPeriodText(text: string, months: number): string {
  return text.replace(PERIOD_TEXT, (_match, name: string, space: string, year: string) => shiftName(name, year, months).replace('\u0000', space));
}
