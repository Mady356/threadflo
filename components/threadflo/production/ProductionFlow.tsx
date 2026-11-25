"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./consolidated-production.css";

/** Full-screen prototype surface with native modal focus isolation, not a sheet. */
export function ProductionFlow({
  label,
  children,
  onClose,
  locked = false,
  consolidated = false,
  className = "",
}: {
  label: string;
  children: ReactNode;
  onClose: () => void;
  locked?: boolean;
  consolidated?: boolean;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (consolidated) setPortal(document.querySelector<HTMLElement>(".tf-app"));
  }, [consolidated]);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => {
      element?.close();
    };
  }, [portal, consolidated]);
  const content = (
    <dialog
      ref={dialog}
      className={`${consolidated ? "production-task" : "pr-flow-page"} ${className}`}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        if (!locked && !event.currentTarget.querySelector('[role="dialog"]'))
          onClose();
      }}
    >
      {children}
    </dialog>
  );
  return consolidated
    ? portal
      ? createPortal(content, portal)
      : null
    : content;
}
