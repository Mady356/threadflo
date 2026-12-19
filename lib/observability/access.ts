import { isHostedHqDeployment } from "@/lib/observability/hosted-hq-config";
import { getCurrentUser } from "@/lib/server/auth";
import { isOperator } from "@/lib/observability/operators";

import { getHostedFounder } from "./engineering-access";

export async function requireOperatorUser() {
  if (isHostedHqDeployment()) return getHostedFounder();
  const user = await getCurrentUser();
  if (!user || !isOperator(user.id)) return null;
  return user;
}
