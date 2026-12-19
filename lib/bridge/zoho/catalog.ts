import { CloudReview } from "./types";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
export const CLOUD_RESOURCES = {
  customers: {
    path: "/contacts",
    key: "contacts",
    query: { contact_type: "customer" },
  },
  suppliers: {
    path: "/contacts",
    key: "contacts",
    query: { contact_type: "vendor" },
  },
  items: { path: "/items", key: "items", query: {} },
  accounts: { path: "/chartofaccounts", key: "chartofaccounts", query: {} },
  taxes: { path: "/settings/taxes", key: "taxes", query: {} },
  taxgroups: { path: "/settings/taxgroups", key: "tax_groups", query: {} },
  invoices: { path: "/invoices", key: "invoices", query: {} },
  bills: { path: "/bills", key: "bills", query: {} },
  payments: { path: "/customerpayments", key: "customerpayments", query: {} },
} as const;
export function resource(value: string) {
  if (!Object.hasOwn(CLOUD_RESOURCES, value))
    throw new CloudReview("Unsupported Zoho read");
  return CLOUD_RESOURCES[value as keyof typeof CLOUD_RESOURCES];
}
export async function validateMapping(
  api: ZohoApi,
  kind: string,
  key: string,
  id: string,
  requireReturnedId = false,
) {
  if (!/^\d+$/.test(id)) throw new CloudReview("Choose an exact Zoho record");
  if (kind === "account") {
    const account = (await api.get(`/chartofaccounts/${id}`)).chart_of_account;
    const allowed =
      key === "sales"
        ? ["income", "other_income"]
        : key === "purchases"
          ? ["expense", "cost_of_goods_sold", "other_expense"]
          : key.startsWith("payment:")
            ? ["bank", "cash", "credit_card"]
            : [];
    if (
      !account ||
      (requireReturnedId && String(account.account_id) !== id) ||
      account.is_active === false ||
      !allowed.includes(account.account_type)
    )
      throw new CloudReview(
        "Choose an active Zoho account of the appropriate type",
      );
    return { label: account.account_name };
  }
  if (kind === "tax") {
    const match = /^gst_(\d+(?:\.\d+)?)_(intra|inter)$/.exec(key);
    if (!match)
      throw new CloudReview("Use a GST rate and intra/inter-state mapping");
    const rate = Number(match[1]);
    if (match[2] === "inter") {
      const tax = (await api.get(`/settings/taxes/${id}`)).tax;
      if (
        !tax ||
        (requireReturnedId && String(tax.tax_id) !== id) ||
        Number(tax.tax_percentage) !== rate ||
        tax.tax_specific_type !== "igst"
      )
        throw new CloudReview("Choose the exact IGST tax and percentage");
      return { label: tax.tax_name };
    }
    const group = (await api.get(`/settings/taxgroups/${id}`)).tax_group;
    if (
      !group ||
      (requireReturnedId && String(group.tax_group_id) !== id) ||
      !Array.isArray(group.taxes) ||
      group.taxes.length !== 2
    )
      throw new CloudReview(
        "Choose a GST group containing exactly CGST and SGST",
      );
    const taxes = [];
    for (const item of group.taxes) {
      const tax = (
        await api.get(
          `/settings/taxes/${typeof item === "string" ? item : item.tax_id}`,
        )
      ).tax;
      if (
        requireReturnedId &&
        String(tax?.tax_id) !==
          String(typeof item === "string" ? item : item.tax_id)
      )
        throw new CloudReview(
          "The GST component identity changed. Review the original tax group.",
        );
      taxes.push(tax);
    }
    if (
      !taxes.every((t) => t && Number(t.tax_percentage) === rate / 2) ||
      JSON.stringify(taxes.map((t) => t.tax_specific_type).sort()) !==
        JSON.stringify(["cgst", "sgst"])
    )
      throw new CloudReview(
        "The GST group does not match the saved rate and tax split",
      );
    return { label: group.tax_group_name };
  }
  throw new CloudReview("Unsupported mapping kind");
}
