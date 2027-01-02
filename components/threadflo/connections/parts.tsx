"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button, Sheet } from "../ui";
import "./connections.css";

/** Figma Notice 370:203. Success shares the Information surface; Attention and Error share the warning surface. */
export function Notice({ tone = "information", title, children }: { tone?: "information" | "success" | "attention" | "error"; title: string; children: ReactNode }) {
  return (
    <div className={`cx-notice cx-${tone}`} role={tone === "error" ? "alert" : "status"} data-figma-component="370:203">
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  );
}
/** Figma Section heading V2.2 2939:397. */
export function Heading({ children }: { children: ReactNode }) {
  return <h2 className="cx-heading" data-figma-component="2939:397">{children}</h2>;
}
/** Figma Review value row V2.2 2939:377. */
export function Value({ label, value }: { label: string; value: ReactNode }) {
  return <div className="tf-review-value" data-figma-component="2939:377"><span>{label}</span><span>{value}</span></div>;
}
/** Figma Operational record row V2.2 2939:358. `more`: one further small line, inside the row. */
export function RecordRow({ title, detail, more, value, href, onClick, chevron = true, selected = false }: {
  title: string; detail: string; more?: string; value?: string; href?: string; onClick?: () => void; chevron?: boolean; selected?: boolean;
}) {
  const body = (
    <>
      <span className="tf-directory-identity"><strong>{title}</strong><small>{detail}</small>{more ? <small>{more}</small> : null}</span>
      {value ? <span className="tf-directory-value">{value}</span> : null}
      {chevron ? <img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" /> : null}
    </>
  );
  const cls = `tf-directory-row${selected ? " cx-selected" : ""}`;
  if (href?.startsWith("https://")) return <a href={href} target="_blank" rel="noreferrer" className={cls} data-figma-component="2939:358">{body}</a>;
  if (href) return <Link href={href} prefetch={false} className={cls} data-figma-component="2939:358">{body}</Link>;
  if (onClick) return <button type="button" className={cls} aria-pressed={selected} onClick={onClick} data-figma-component="2939:358">{body}</button>;
  return <div className={`${cls} cx-row-plain`} data-figma-component="2939:358">{body}</div>;
}
/** Figma Compact navigation row V2.4 2965:33105. */
export function NavRow({ title, status, href, onClick }: { title: string; status?: string } & ({ href: string; onClick?: never } | { href?: never; onClick: () => void })) {
  const body = (
    <>
      <strong>{title}</strong>
      {status ? <small>{status}</small> : null}
      <img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" />
    </>
  );
  if (href?.startsWith("https://")) return <a href={href} target="_blank" rel="noreferrer" className="cx-nav" data-figma-component="2965:33105">{body}</a>;
  return href
    ? <Link href={href} prefetch={false} className="cx-nav" data-figma-component="2965:33105">{body}</Link>
    : <button type="button" onClick={onClick} className="cx-nav" data-figma-component="2965:33105">{body}</button>;
}
/** Figma Field 370:137: label over value. The Error state adds one line under the value. */
export function ConnectField({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return <label className={`cx-field${error ? " cx-field-error" : ""}`} data-figma-component="370:137"><span>{label}</span>{children}{error ? <small role="alert">{error}</small> : null}</label>;
}
/** Figma 3051:529. Says what stops and what is kept before anything is removed. */
export function DisconnectSheet({ name, children, busy, onConfirm, onClose }: { name: string; children: ReactNode; busy: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet title={`Disconnect ${name}?`} onClose={onClose} paused={busy} compact className="cx-sheet">
      <div className="cx-sheet-body" data-figma-node="3051:529">
        <p>{children}</p>
        <Button variant="danger" loading={busy} onClick={onConfirm}>Disconnect</Button>
        <Button onClick={onClose} disabled={busy}>Keep connected</Button>
      </div>
    </Sheet>
  );
}
export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "Not yet";
export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
