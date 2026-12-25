import { AuthError } from "@/lib/server/auth";

type Answer = PromiseLike<{ data: unknown; error: unknown }>;

/** Reads every matching row up to `most`, or null when there are more: a count of some rows is never shown as all. */
export async function everyRow<T>(read: (from: number, to: number) => Answer, most: number): Promise<T[] | null> {
  const rows: T[] = [], page = 500; // below the 1,000-row cap of the data API
  for (let from = 0; from <= most; from += page) {
    const { data, error } = await read(from, from + page - 1);
    if (error || !Array.isArray(data)) throw new AuthError("This check is unavailable.", 503);
    rows.push(...(data as T[]));
    if (data.length < page) return rows.length > most ? null : rows;
  }
  return null;
}

/** The same for a list of ids, asked for in short lists so the request stays small. */
export async function rowsForIds<T>(ids: string[], read: (ids: string[], from: number, to: number) => Answer, most: number): Promise<T[] | null> {
  const rows: T[] = [];
  for (let at = 0; at < ids.length; at += 100) {
    const part = await everyRow<T>((from, to) => read(ids.slice(at, at + 100), from, to), most);
    if (!part) return null;
    rows.push(...part);
    if (rows.length > most) return null;
  }
  return rows;
}
