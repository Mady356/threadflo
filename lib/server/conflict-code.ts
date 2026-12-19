/**
 * A business conflict raised by a database command ("the job, stock or record changed; reload").
 *
 * The database raises these with SQLSTATE PT409, which PostgREST answers at once with HTTP 409.
 * They used to use 40001 (serialization_failure). PostgREST retries 40001 inside the same request
 * forever, so a deterministic conflict hung the request until the gateway's 60-second timeout and kept
 * a pooled database connection busy (20261213093000_business_conflicts_answer_immediately.sql).
 * A genuine 40001 from a direct connection is still treated as the same conflict.
 */
export const CONFLICT_CODES = ["PT409", "40001"] as const;
export const isConflictCode = (code: unknown) => code === "PT409" || code === "40001";
