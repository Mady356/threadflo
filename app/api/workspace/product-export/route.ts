import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { productExport } from "@/lib/server/master-csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return await productExport(request);
  } catch (error) {
    return authErrorResponse(error instanceof AuthError && error.status < 500 ? error : new AuthError(
      "The catalogue export could not be completed. Try again.", 503,
    ));
  }
}
