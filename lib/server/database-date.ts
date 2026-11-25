/** PostgreSQL DATE is a calendar value, not a UTC timestamp. node-postgres
 * parses it at local midnight, so toISOString() would change its date in
 * positive UTC offsets. JSON RPC date strings already retain their calendar. */
export function databaseCalendarDate(value: unknown) {
  if (!(value instanceof Date)) return String(value);
  if (!Number.isFinite(value.getTime()))
    throw Error("Invalid database calendar date");
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}
