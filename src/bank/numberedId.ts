/** The next id of the form <prefix><n>, one past the highest number among the ids. */
export function nextNumberedId(ids: string[], prefix: string): string {
  const numbers = ids.map((id) => Number(id.slice(prefix.length))).filter(Number.isFinite);
  return `${prefix}${String(Math.max(0, ...numbers) + 1)}`;
}
