import { NextRequest, NextResponse } from "next/server";
import type { Pool } from "pg";
import { engineeringResponseHeaders as headers, readEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { hostedDatabase } from "./hosted-ledger";
import { authenticateWorker, WorkerError, type WorkerDevice } from "./hq-worker";

export const workerReply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

export function workerFailure(error: unknown) {
  if (error instanceof WorkerError) return workerReply({ error: error.code }, error.status);
  // Log the failure class only. Request bodies and credentials never reach the log.
  console.error("[hq-worker] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  return workerReply({ error: "workspace_unavailable" }, 503);
}

/** The worker API exists only on the hosted HQ. The reader deployment has no write login. */
export function workerDatabase(req: NextRequest) {
  const config = hostedHqConfig();
  return config && process.env.THREADFLO_HQ_CHATGPT_READER !== "1" && req.headers.get("host") === new URL(config.origin).host
    ? hostedDatabase() : null;
}

type Handler<D> = (db: Pool, device: D, body: Record<string, unknown>, req: NextRequest) => Promise<unknown>;

function route<D>(identify: (db: Pool, req: NextRequest) => Promise<D>, handler: Handler<D>, maximumBytes: number) {
  return async (req: NextRequest) => {
    try {
      const db = workerDatabase(req);
      if (!db) return workerReply({ error: "not_found" }, 404);
      const device = await identify(db, req);
      const body = await readEngineeringCommand(req, maximumBytes).catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new WorkerError("invalid_command", 400);
      return workerReply(await handler(db, device, body, req));
    } catch (error) { return workerFailure(error); }
  };
}

/** An enrolled Mac, authenticated on every call by its short-lived device token. */
export const workerRoute = (handler: Handler<WorkerDevice>, maximumBytes = 8192) =>
  route((db, req) => authenticateWorker(db, req.headers.get("authorization")), handler, maximumBytes);

/** Enrolment and token exchange carry their own proof in the body. */
export const pairingRoute = (handler: Handler<null>) => route(async () => null, handler, 1024);
