import type { AppRole } from "@/lib/auth-types";
import { canAccessFunction, type FunctionGrant } from "@/lib/function-access";
import { getOperationalForm, type OperationalFormKey } from "@/lib/operational-form-registry";
import type { OperationalLinkedRecords } from "@/lib/operational-events-types";

export type OperationalFormActor = { id: string; role: AppRole; businessId: string; grants?: FunctionGrant[] };
export type OperationalFormSubmissionInput = { formKey: OperationalFormKey; payload: Record<string, unknown>; actor: OperationalFormActor };
export type OperationalFormExecutionResult<T = unknown> = { primaryRecord: T; linkedRecords?: Record<string, unknown>; linkedIds?: OperationalLinkedRecords; nextAction?: { label: string; href: string } | null };
export type OperationalFormSubmissionResult<T = unknown> = OperationalFormExecutionResult<T> & { formKey: OperationalFormKey; eventType: string; submittedAt: string };

export function validateOperationalForm(input: OperationalFormSubmissionInput) {
  const definition = getOperationalForm(input.formKey);
  const errors: string[] = [];
  if (!definition) errors.push("Unknown operational form.");
  if (definition && !definition.allowed_functions.some((key) => canAccessFunction(input.actor.role, key, input.actor.grants))) errors.push("You do not have access to submit this form.");
  definition?.required_payload_fields?.forEach((field) => {
    const value = input.payload[field];
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) errors.push(`${field.replaceAll("_", " ")} is required.`);
  });
  return errors;
}

export async function submitOperationalForm<T>(
  input: OperationalFormSubmissionInput,
  execute: (handler: string, payload: Record<string, unknown>) => Promise<OperationalFormExecutionResult<T>> | OperationalFormExecutionResult<T>,
): Promise<OperationalFormSubmissionResult<T>> {
  const definition = getOperationalForm(input.formKey);
  const errors = validateOperationalForm(input);
  if (errors.length) throw new Error(errors.join(" "));
  const execution = await execute(definition.submit_handler, input.payload);
  return { ...execution, formKey: input.formKey, eventType: definition.creates_operational_event_type, submittedAt: new Date().toISOString() };
}

export function mapFormSubmissionToAnalytics(input: {
  formKey: OperationalFormKey;
  primaryRecord: unknown;
  linkedRecords?: Record<string, unknown>;
  linkedIds?: OperationalLinkedRecords;
  currentUserId: string;
}) {
  const definition = getOperationalForm(input.formKey);
  return {
    analyticsTargets: definition.analytics_mapping,
    linkedRecords: input.linkedIds || {},
    eventMetadata: {
      form_key: input.formKey,
      primary_record_type: definition.primary_record_type,
      linked_record_types: definition.linked_record_types,
      submitted_by: input.currentUserId,
    },
    nextWorkflowRule: definition.next_workflow_rule || null,
  };
}

