import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { importRequest } from "@/lib/server/master-csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    return await importRequest(request);
  } catch (error) {
    return authErrorResponse(error instanceof AuthError ? error : new AuthError(
      "Import status unavailable. Check the original import before retrying.", 503,
    ));
  }
}

export const GET = handle;
export const POST = handle;
