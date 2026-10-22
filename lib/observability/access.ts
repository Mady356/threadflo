import { getCurrentUser } from "@/lib/server/auth";
import { isOperator } from "@/lib/observability/operators";

export async function requireOperatorUser() {
  const user = await getCurrentUser();
  if (!user || !isOperator(user.id)) return null;
  return user;
}
