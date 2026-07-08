import type { OperationalEventType } from "@/lib/os-foundation-types";

export type OperationalLinkedRecords = {
  linked_item_master_id?: string | null;
  linked_product_passport_id?: string | null;
  linked_product_version_id?: string | null;
  linked_person_profile_id?: string | null;
  linked_customer_passport_id?: string | null;
  linked_supplier_id?: string | null;
  linked_invoice_id?: string | null;
  linked_invoice_line_id?: string | null;
  linked_job_issue_id?: string | null;
  linked_job_issue_line_id?: string | null;
  linked_inventory_movement_id?: string | null;
  linked_cart_id?: string | null;
  linked_sale_id?: string | null;
  linked_task_id?: string | null;
};

export type OperationalEvent = {
  id: string;
  business_id: string;
  event_type: OperationalEventType;
  linked_item_master_id?: string | null;
  title: string;
  description?: string | null;
  linked_product_passport_id?: string | null;
  linked_product_version_id?: string | null;
  linked_person_profile_id?: string | null;
  linked_customer_passport_id?: string | null;
  linked_supplier_id?: string | null;
  linked_invoice_id?: string | null;
  linked_invoice_line_id?: string | null;
  linked_job_issue_id?: string | null;
  linked_job_issue_line_id?: string | null;
  linked_inventory_movement_id?: string | null;
  linked_cart_id?: string | null;
  linked_sale_id?: string | null;
  linked_task_id?: string | null;
  created_by_user_id?: string | null;
  assigned_user_id?: string | null;
  assigned_role?: string | null;
  before_state?: Record<string, unknown> | null;
  after_state?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  source?: string | null;
};

export type CreateOperationalEventInput = {
  id?: string;
  businessId: string;
  eventType: OperationalEventType;
  title: string;
  description?: string | null;
  linkedRecords?: OperationalLinkedRecords;
  createdByUserId?: string | null;
  assignedUserId?: string | null;
  assignedRole?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  createdAt?: string;
  source?: string | null;
};
