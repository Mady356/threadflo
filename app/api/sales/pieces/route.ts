import { NextResponse } from "next/server";
import { salesActor } from "@/lib/server/sales-workspace";
import { retailStock } from "@/lib/server/retail-stock";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    return NextResponse.json(
      await retailStock(await salesActor(), {
        entity: q.get("entity") || "",
        location: q.get("location") || "",
        product: q.get("product") || undefined,
        barcode: q.get("barcode") || undefined,
        stock: q.get("stock") || undefined,
      }),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not check pieces." },
          { status: 503 },
        );
  }
}
