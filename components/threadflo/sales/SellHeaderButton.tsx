"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { sellHeaderName, sellHeaderRows, type SellHeaderDo } from "@/lib/threadflo/sell-header";

/**
 * Who the sale is for, at the top right of Sell, with the short list it opens (Figma, page 90, SH2).
 * It decides nothing itself: each row calls what Sell already does for it.
 */
export function SellHeaderButton({ customer, drafts, off, onDo }: {
  /** The name on the sale, empty for a walk-in. */
  customer: string; drafts: number | null;
  /** Rows that cannot be used just now, such as while a sale is being saved. */
  off: Partial<Record<SellHeaderDo, boolean>>;
  onDo: (what: SellHeaderDo) => void;
}) {
  const [open, setOpen] = useState(false), id = useId(), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const name = sellHeaderName(customer), rows = sellHeaderRows(customer, drafts);
  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [open]);
  const close = (back = true) => { setOpen(false); if (back) button.current?.focus(); };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    const all = [...(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])], at = all.indexOf(document.activeElement as HTMLButtonElement); if (!all.length) return;
    event.preventDefault();
    (event.key === "Home" ? all[0] : event.key === "End" ? all[all.length - 1] : all[(at + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]).focus();
  };
  return <div className="sell-who">
    <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`This sale is for ${name}. Change, or start a new sale`} onClick={() => setOpen(!open)}>
      <img src="/approved/icons/sales-customer.svg" width="17" height="17" alt="" /><strong>{name}</strong><img src="/approved/icons/sales-customer-chevron.svg" width="16" height="16" alt="" />
    </button>
    {open ? <div className="sell-who-away" aria-hidden="true" onClick={() => close(false)} /> : null}
    {open ? <div ref={list} id={id} className="sell-who-list" role="menu" aria-label="Who the sale is for" onKeyDown={keys}>
      {rows.map((row, i) => row === "line" ? <hr key={`line-${i}`} /> : <button key={row.do} type="button" role="menuitem" aria-current={row.do === "current" ? "true" : undefined} disabled={Boolean(off[row.do])} onClick={() => { close(row.do === "current"); if (row.do !== "current") onDo(row.do); }}>
        <span>{row.label}{row.note ? <small>{row.note}</small> : null}</span><i aria-hidden="true">{row.mark}</i>
      </button>)}
    </div> : null}
  </div>;
}
