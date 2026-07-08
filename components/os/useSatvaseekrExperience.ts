"use client";

import { useMemo } from "react";
import { FUNCTION_KEYS, type FunctionGrant, type FunctionKey } from "@/lib/function-access";
import {
  appRoleForPerson,
  getExperienceForPerson,
  getFunctionAccessForPerson,
  getLandingRouteForPerson,
  type SatvaseekrExperience,
} from "@/lib/person-layout";
import { useOSStore } from "@/lib/os-store";

/** Resolves whether the signed-in person uses Analytics or OS, plus landing route. */
export function useSatvaseekrExperience() {
  const store = useOSStore();
  const person = store.personForUser(store.activeUser.id);
  const permissionRecord = store.entityAccess.find((entry) => entry.user_id === store.activeUser.id && entry.company_entity_id === store.activeEntityId);

  const functionAccess = useMemo(
    () => (person ? getFunctionAccessForPerson(person, permissionRecord) : []),
    [permissionRecord, person],
  );
  const grants = useMemo(
    () => FUNCTION_KEYS.map((function_key) => ({ function_key, allowed: functionAccess.includes(function_key) })),
    [functionAccess],
  );

  const experience: SatvaseekrExperience = person ? getExperienceForPerson(person, functionAccess) : "os";
  const landingRoute = person ? getLandingRouteForPerson(person, functionAccess) : "/my-work";
  const role = person ? appRoleForPerson(person) : "viewer";

  return { person, role, functionAccess, grants, experience, landingRoute };
}
