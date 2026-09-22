"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { allowedOSForms, OS_MASTER_SECTIONS } from "@/lib/os-platform";
import {
  canAccessOwnerWorkspace,
  getExperienceForPerson,
  getFunctionAccessForPerson,
  getProductExperienceForPerson,
} from "@/lib/person-layout";

/**
 * Route access under the three product experiences:
 * - Owner: Owner Workspace (/owner) plus operational routes when needed.
 * - Salesperson: Sales workspace only.
 * - Worker: My Work, Master, and ordinary operational form routes.
 */
export function RoleRouteGuard({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const { activeUser, activeEntityId, entityAccess, personForUser } = useOSStore();
  const person = personForUser(activeUser.id);
  const permissionRecord = entityAccess.find((entry) => entry.user_id === activeUser.id && entry.company_entity_id === activeEntityId);
  const functions = person ? getFunctionAccessForPerson(person, permissionRecord) : [];
  const experience = person ? getExperienceForPerson(person, functions) : null;
  const productExperience = person ? getProductExperienceForPerson(person) : null;
  const isOwnerPath = pathname === "/owner" || pathname.startsWith("/owner/");

  let allowed = false;
  const first = `/${pathname.split("/").filter(Boolean)[0] || ""}`;

  if (isOwnerPath) {
    allowed = canAccessOwnerWorkspace(person);
  } else if (person && productExperience === "owner") {
    allowed = ["/", "/owner", "/purchase", "/production", "/sales", "/master", "/inventory", "/profiles", "/products", "/settings", "/scan", "/print", "/transfer", "/customers", "/my-work"].some((prefix) => first === prefix || pathname.startsWith(`${prefix}/`));
  } else if (person && productExperience === "salesperson") {
    allowed = ["/", "/sales", "/products", "/customers", "/scan", "/print"].some((prefix) => first === prefix || pathname.startsWith(`${prefix}/`));
  } else if (person) {
    const prefixes = new Set<string>(["/my-work", "/master", "/"]);
    allowedOSForms(functions)
      .filter((form) => form.status === "available")
      .forEach((form) => prefixes.add(`/${form.href.split("?")[0].split("/").filter(Boolean)[0]}`));
    OS_MASTER_SECTIONS
      .filter((section) => section.status === "available" && section.requiredFunctions.some((key) => functions.includes(key)))
      .forEach((section) => prefixes.add(`/${section.href.split("?")[0].split("/").filter(Boolean)[0]}`));
    const ownProfile = pathname === `/profiles/${person.id}`;
    allowed = prefixes.has(first)
      || (first === "/products" && functions.includes("view_product_passport"))
      || (first === "/scan" && (person.search_enabled !== false || functions.includes("scan_product")))
      || (first === "/print" && functions.some((key) => ["print_barcode", "barcode_printing", "print_issue_slip"].includes(key)))
      || (first === "/profiles" && (ownProfile || functions.includes("view_person_passport") || functions.includes("view_external_worker_ledger")))
      || first === "/settings";
  }

  if (allowed) return <>{children}</>;

  const home = productExperience === "owner" || experience === "analytics"
    ? "/owner"
    : productExperience === "salesperson"
      ? "/sales"
      : "/my-work";

  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="font-display text-2xl text-ink">Not in your workspace</p>
      <p className="mt-2 text-sm text-ink/55">
        {isOwnerPath
          ? "Owner Workspace is limited to Owner and Admin roles."
          : "This area is not part of your role view."}
      </p>
      <Link
        href={home}
        className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-full bg-sage px-5 text-sm font-black text-white"
      >
        <ArrowLeft size={16} /> Back to work
      </Link>
    </div>
  );
}
