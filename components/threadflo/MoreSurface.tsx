"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import "./more.css";

export function MoreSurface({
  title,
  back = "/more",
  onBack,
  action,
  children,
  node,
}: {
  title: string;
  back?: string;
  onBack?: () => void;
  action?: ReactNode;
  children: ReactNode;
  node?: string;
}) {
  return (
    <section className="more-screen" data-figma-node={node}>
      <header className="more-task-header">
        {onBack ? (
          <button
            type="button"
            className="tf-back"
            aria-label="Back"
            onClick={onBack}
          >
            <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
          </button>
        ) : (
          <Link href={back} className="tf-back" aria-label="Back">
            <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
          </Link>
        )}
        <h1>{title}</h1>
        {action}
      </header>
      <div className="more-body">{children}</div>
    </section>
  );
}
export function MoreDisclosure({
  title,
  description,
  open,
  onToggle,
  children,
  disabled = false,
}: {
  title: string;
  description?: string;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <section className="more-disclosure">
      <button
        type="button"
        className="more-disclosure-toggle"
        aria-expanded={open}
        disabled={disabled}
        onClick={onToggle}
      >
        <span>
          <strong>{title}</strong>
          {description ? <small>{description}</small> : null}
        </span>
        <span aria-hidden="true">{open ? "⌃" : "⌄"}</span>
      </button>
      {open ? <div className="more-disclosure-content">{children}</div> : null}
    </section>
  );
}
