import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase, salesLocalDB } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
import { listPage } from "@/lib/list-page";
import { optionalCustomerPhone, customerSearchPattern } from "@/lib/threadflo/customer-details";
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      page = listPage(new URL(request.url).searchParams),
      local = salesLocalDB();
    if (local) {
      const values: unknown[] = [actor.businessGroupId];
      let where = "business_group_id=$1";
      if (page.search) {
        values.push(`%${page.search.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
        where += ` and (lower(name) like $2 or lower(coalesce(phone,'')) like $2)`;
      }
      values.push(page.size, page.offset);
      const rows = (await local.query(
        `select id,name,phone from customers where ${where} order by name,id limit $${values.length - 1} offset $${values.length}`,
        values,
      )).rows;
      return NextResponse.json({ customers: rows, next: rows.length === page.size ? page.offset + page.size : null }, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    let query: any = salesDatabase().from("customers").select("id,name,phone")
      .eq("business_group_id", actor.businessGroupId);
    if (page.search)
      query = query.or(`name.ilike.${customerSearchPattern(page.search)},phone.ilike.${customerSearchPattern(page.search)}`);
    const { data, error } = await query.order("name").range(page.offset, page.offset + page.size - 1);
    if (error) throw Error("Could not load customers");
    return NextResponse.json(
      { customers: data, next: data?.length === page.size ? page.offset + page.size : null },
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
    let phone: string;
    try { phone = optionalCustomerPhone(body.phone); }
    catch (e) { throw new AuthError((e as Error).message, 400); }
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
