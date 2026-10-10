import { commsRoute } from "@/lib/communications/http";
import { automations, updateRule } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute((actor) => automations(actor));
export const PATCH = commsRoute((actor, _r, _p, body) => updateRule(actor, String(body.ruleKey || ""), { enabled: body.enabled, templateName: body.templateName, templateLanguage: body.templateLanguage }));
