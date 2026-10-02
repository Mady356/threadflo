import { NextResponse, after } from "next/server";
import { captureActor } from "@/lib/server/smart-capture";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { withCaptureRequest } from "@/lib/server/capture-request";
import { startInvoiceCapture } from "@/lib/server/start-invoice-capture";
import { scheduleInvoiceRun } from "@/lib/server/invoice-dispatch";
import { instrumentRoute, perfSpan } from "@/lib/server/performance";
export const runtime = "nodejs";
export const maxDuration = 240;
export const POST = instrumentRoute(
  "invoice-save-start",
  async (request: Request) => {
    try {
      const actor = await perfSpan("authorize", () => captureActor(request));
      const body = await captureBody(request);
      const row = await withCaptureRequest(() =>
        startInvoiceCapture(actor, body),
      );
      // Schedule outside the authorization-reuse context: workers check access afresh.
      scheduleInvoiceRun(row, after);
      return NextResponse.json(row);
    } catch (error) {
      return captureError(error);
    }
  },
  { always: true },
);
