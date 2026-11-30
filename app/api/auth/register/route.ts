import { NextResponse } from "next/server";

/** Public signup is the browser Supabase Auth call. This route must not confirm an email or create an organization. */
export const PUBLIC_ROUTE_EXCEPTION = "closed signup stub; does not create an organization";
export async function POST() {
  return NextResponse.json({
    error: "Create the organization from the signup page. Email verification finishes the organization.",
  }, { status: 400 });
}
