"use client";
import type { ReactNode } from "react";
import { ProductionFlow } from "../production/ProductionFlow";
import { PrimaryActionBar } from "../foundation";
import { DirectoryRecord, TaskHeader } from "../ui";
import "./checks.css";

/** One amber note on a screen people already use. Figma page 22, "Review purchase". */
export function CheckNotice({ title, children, onOpen, tone = "attention" }: { title: string; children: ReactNode; onOpen?: () => void; tone?: "attention" | "info" }) {
  const words = <><strong>{title}</strong><span>{children}</span></>;
  return onOpen
    ? <button type="button" className="tf-check-notice" onClick={onOpen}>{words}</button>
    : <div className="tf-check-notice" data-tone={tone} role="status">{words}</div>;
}

export function CheckRow({ title, detail, value, onOpen, href }: { title: string; detail: string; value?: string; onOpen?: () => void; href?: string }) {
  return <DirectoryRecord name={title} detail={detail} value={value} onClick={onOpen} href={href} />;
}

export function CheckValue({ label, value }: { label: string; value: string }) {
  return <div className="tf-check-value"><dt>{label}</dt><dd>{value}</dd></div>;
}

export function CheckSection({ heading, children }: { heading?: string; children: ReactNode }) {
  return <section className="tf-check-section">{heading ? <h2>{heading}</h2> : null}{children}</section>;
}

/** The page that opens from a note or a row: what was counted, and nothing else. */
export function CheckPage({ title, context, onClose, children, footer }: {
  title: string; context?: string; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  return <ProductionFlow label={title} onClose={onClose} className="tf-check-page">
    <TaskHeader title={title} context={context} onBack={onClose} />
    <div className="tf-check-content">{children}</div>
    {footer ? <PrimaryActionBar flow>{footer}</PrimaryActionBar> : null}
  </ProductionFlow>;
}
