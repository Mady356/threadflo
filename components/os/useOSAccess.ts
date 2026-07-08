"use client";

import { useMemo } from "react";
import { FUNCTION_KEYS, type FunctionGrant, type FunctionKey } from "@/lib/function-access";
import { appRoleForPerson, getFunctionAccessForPerson } from "@/lib/person-layout";
import { contextForRole, type ProductOSContext } from "@/lib/product-os-actions";
import { useOSStore } from "@/lib/os-store";
import type { AppRole } from "@/lib/auth-types";
import type { PersonProfile } from "@/lib/os-types";

export type OSAccess = {
  person: PersonProfile | null;
  role: AppRole;
  functionAccess: FunctionKey[];
  grants: FunctionGrant[];
  context: ProductOSContext;
};

/** Resolves the active worker's person profile, role, and function access for OS screens. */
export function useOSAccess(): OSAccess {
  const store = useOSStore();
  const person = store.personForUser(store.activeUser.id);
  const permissionRecord = store.entityAccess.find((entry) => entry.user_id === store.activeUser.id && entry.company_entity_id === store.activeEntityId);
  const functionAccess = useMemo(() => person ? getFunctionAccessForPerson(person, permissionRecord) : [], [permissionRecord, person]);
  const grants = useMemo(() => FUNCTION_KEYS.map((function_key) => ({ function_key, allowed: functionAccess.includes(function_key) })), [functionAccess]);
  const role: AppRole = person ? appRoleForPerson(person) : "viewer";
  return { person, role, functionAccess, grants, context: contextForRole(role) };
}
