const BOM = '\uFEFF';
const NEWLINE = '\r\n';

/** A CSV file that Excel opens as UTF-8, from column names and finished rows. */
export function csvText(header: readonly string[], rows: readonly string[]): string {
  return `${BOM}${[header.join(','), ...rows].join(NEWLINE)}${NEWLINE}`;
}
