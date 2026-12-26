"use client";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PaymentReminderView } from "@/lib/app-checks/payment-reminder";
import { useCheck } from "@/lib/app-checks/use-check";
import { copyText } from "@/lib/share/native";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { Button } from "../ui";
import { CheckPage, CheckRow, CheckSection, CheckValue } from "./CheckViews";
import "./payment-reminder.css";

/** One row under Outstanding on an overdue invoice. Nothing at all in every other case. */
export function PaymentReminder({ record }: { record: VisitRecord }) {
  const h = record.document.document.h;
  const balance = invoiceBalance(record);
  return record.status === "confirmed" && balance > 0 && h.due_date
    ? <ReminderRow key={record.id} record={record} balance={balance} entity={String(h.company_entity_id || "")} />
    : null;
}

function ReminderRow({ record, balance, entity }: { record: VisitRecord; balance: number; entity: string }) {
  // The balance is part of the question, so a new payment asks again.
  const { data } = useCheck<PaymentReminderView>("payment-reminder", entity, { visit: record.id, balance: String(balance) });
  const [open, setOpen] = useState(false);
  // Never show another figure than the one on this screen.
  if (!data || data.balancePaise !== Math.round(balance * 100)) return null;
  const page = open ? <ReminderPage reminder={data} onClose={() => setOpen(false)} /> : null;
  const app = page ? document.querySelector(".tf-app") : null;
  return <>
    <CheckRow title="Payment reminder" detail={data.detail} value="Write" onOpen={() => setOpen(true)} />
    {/* Outside the invoice, so its own text styles do not reach this page. */}
    {app ? createPortal(page, app) : page}
  </>;
}

function ReminderPage({ reminder, onClose }: { reminder: PaymentReminderView; onClose: () => void }) {
  // Changed words live here only: closing the page forgets them.
  const [text, setText] = useState(reminder.message);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState<"yes" | "refused" | "">("");
  const box = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    if (await copyText(text)) return setCopied("yes");
    // The phone refused: select the message so the person can copy it by hand.
    if (area.current) { area.current.focus(); area.current.select(); }
    else if (box.current) window.getSelection()?.selectAllChildren(box.current);
    setCopied("refused");
  }
  return <CheckPage title="Payment reminder" context={reminder.context} onClose={onClose}
    footer={<>
      <Button variant="primary" disabled={!text.trim()} onClick={() => void copy()}>{copied === "yes" ? "Copied" : "Copy message"}</Button>
      <Button onClick={() => setEditing((on) => !on)}>{editing ? "Done" : "Change the words"}</Button>
    </>}>
    <dl className="tf-check-reminder-due"><CheckValue label="Overdue" value={reminder.overdue} /></dl>
    <CheckSection heading="Message">
      {editing
        ? <textarea ref={area} className="tf-check-message" aria-label="Message" rows={12} maxLength={2000} value={text}
            onChange={(event) => { setText(event.target.value); setCopied(""); }} />
        : <div ref={box} className="tf-check-message">{text}</div>}
    </CheckSection>
    <p role="status">{copied === "yes" ? "Copied. Paste it in your own chat with the customer."
      : copied === "refused" ? "This phone did not allow copying. The message is selected, so copy it by hand." : ""}</p>
    <p>Check for a payment that is not entered yet. Threadflo does not send this.</p>
  </CheckPage>;
}
