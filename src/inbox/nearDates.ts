const MOST_DAYS_APART = 5;
const MS_PER_DAY = 86400000;

/** The whole days between two YYYY-MM-DD dates; endless when one is not known. */
export function daysBetween(a: string | null, b: string | null): number {
  return a === null || b === null ? Number.POSITIVE_INFINITY : Math.abs(Date.parse(a) - Date.parse(b)) / MS_PER_DAY;
}

/** Whether two known dates are close enough to be the same purchase. */
export function areNear(a: string | null, b: string | null): boolean {
  return daysBetween(a, b) <= MOST_DAYS_APART;
}
