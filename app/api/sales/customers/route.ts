import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
export async function GET() {
  try {
    const actor = await salesActor();
    const { data, error } = await salesDatabase()
      .from("customers")
      .select("id,name,phone")
      .eq("business_group_id", actor.businessGroupId)
      .order("name")
      .limit(1000);
    if (error) throw Error("Could not load customers");
    return NextResponse.json(
      { customers: data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Customer search unavailable" },
          { status: 503 },
        );
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    const actor = await salesActor(true),
      body = await (await boundedBody(request, 4096)).json();
    if (
      !UUID.test(body.id) ||
      typeof body.name !== "string" ||
      !body.name.trim() ||
      body.name.length > 150
    )
      throw new AuthError("Enter a customer name", 400);
    const phone = String(body.phone || "").replace(/\D/g, "");
    if (phone && phone.length < 10)
      throw new AuthError("Enter a valid mobile number", 400);
    const { data, error } = await salesDatabase().rpc("sales_customer_create", {
      p_group: actor.businessGroupId,
      p_id: body.id,
      p_name: body.name.trim(),
      p_phone: phone,
    });
    if (error || !data?.customer)
      throw new AuthError(
        "Customer could not be saved. Check migration 027 and retry.",
        503,
      );
    if (data.duplicate)
      return NextResponse.json(
        {
          error:
            "A customer with this mobile already exists. Select that customer.",
          customer: data.customer,
        },
        { status: 409 },
      );
    return NextResponse.json(data.customer);
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not save customer" },
          { status: 400 },
        );
  }
}
