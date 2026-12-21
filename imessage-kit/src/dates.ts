// Messages' dates: time since 2001-01-01 UTC, in nanoseconds on current macOS and in seconds on
// old databases.

/** 2001-01-01T00:00:00Z as Unix milliseconds. */
export const APPLE_EPOCH_MS = 978_307_200_000;

// A count of seconds won't pass this until the year 33,689; a count of nanoseconds passed it
// seventeen minutes into 2001.
const NANOSECONDS_ABOVE = 1e12;

/**
 * A date column's value as Unix milliseconds; 0 for an unset one (NULL or 0). Takes a bigint as
 * readily as a number: nanosecond values are past what a JS number holds exactly, and node:sqlite
 * refuses to read them as one, which is why this package converts in SQL (`dateMs`) wherever it
 * reads a date itself.
 */
export function appleDate(v: number | bigint | null | undefined): number {
  if (v === null || v === undefined) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return 0;
  return Math.round(n > NANOSECONDS_ABOVE ? n / 1e6 : n * 1000) + APPLE_EPOCH_MS;
}

/** The SQL for `appleDate(column)`: Unix milliseconds, NULL for an unset date. */
export const dateMs = (column: string): string =>
  `(CASE WHEN ${column} IS NULL OR ${column} = 0 THEN NULL WHEN ${column} > 1000000000000 THEN ${column} / 1000000 + ${APPLE_EPOCH_MS} ELSE ${column} * 1000 + ${APPLE_EPOCH_MS} END)`;
