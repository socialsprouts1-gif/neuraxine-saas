// Reading a template when the database may be one migration behind.
//
// Catalog templates added a `cards` column, and every query that feeds a
// send has to ask for it — a carousel whose cards are never read is sent
// as a bare message with no cards at all, which is the quietest possible
// way to break it.
//
// But naming a column Postgres does not have fails the whole query, not
// just that column. So between a deploy and whoever runs the SQL, adding
// `cards` to those queries would stop *every* template from sending, not
// only catalogs. That trade is not worth making: the person who has not
// run the migration yet has no catalogs to send, and should notice
// nothing at all.
//
// So the query is tried with the column and, on exactly the error that
// means the column is missing, tried again without it. One extra round
// trip, once, only on a database that is behind.

/** Postgres: undefined_column. The only error this retries. */
const UNDEFINED_COLUMN = "42703";

export interface SelectOutcome<T> {
  data: T | null;
  error: { code?: string | null; message?: string } | null;
}

/**
 * Runs a select that asks for the carousel cards, falling back to one
 * that does not when the column is not there yet.
 *
 * `run` is called with the full field list and must do nothing else, so
 * it can be called twice. Anything other than a missing column — a
 * permissions refusal, a dropped connection — is returned as it came,
 * because retrying those would only produce the same answer more slowly.
 */
export async function selectWithCards<T>(
  fields: string,
  run: (fields: string) => PromiseLike<SelectOutcome<T>>
): Promise<SelectOutcome<T>> {
  const withCards = await run(`${fields}, cards`);
  if (!withCards.error || withCards.error.code !== UNDEFINED_COLUMN) return withCards;
  return run(fields);
}
