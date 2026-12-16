const MOST_DAYS_APART = 5;
const MOST_DAYS_EARLIER = 60;
const MS_PER_DAY = 86400000;

function daysFrom(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / MS_PER_DAY;
}

/** The whole days between two YYYY-MM-DD dates; endless when one is not known. */
export function daysBetween(a: string | null, b: string | null): number {
  return a === null || b === null ? Number.POSITIVE_INFINITY : Math.abs(daysFrom(a, b));
}

/** Whether two known dates are close enough to be the same purchase. */
export function areNear(a: string | null, b: string | null): boolean {
  return daysBetween(a, b) <= MOST_DAYS_APART;
}

/** Whether a cost dated up to 60 days before a purchase, or 5 days after it, may be that purchase entered earlier. */
export function mayBeEnteredFor(costDate: string | null, purchase: string | null): boolean {
  const after = costDate === null || purchase === null ? Number.NaN : daysFrom(purchase, costDate);
  return after >= -MOST_DAYS_EARLIER && after <= MOST_DAYS_APART;
}
