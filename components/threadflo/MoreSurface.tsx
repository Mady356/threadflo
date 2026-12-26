"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { TaskHeader } from "./ui";
import "./more.css";

export function MoreSurface({
  title,
  context,
  back = "/more",
  onBack,
  action,
  children,
  node,
  footer,
  operationalHeader = false,
  className = "",
}: {
  title: string;
  context?: string;
  back?: string;
  onBack?: () => void;
  action?: ReactNode;
  children: ReactNode;
  node?: string;
  footer?: ReactNode;
  operationalHeader?: boolean;
  className?: string;
}) {
  // Opened from the setup screen, or from GST on your items: go back there.
  const from = useSearchParams()?.get("from");
  if (from === "setup") back = "/more/setup";
  if (from === "gst") back = "/more/products/gst";
  return (
    <section className={`more-screen ${className}`.trim()} data-figma-node={node}>
      {operationalHeader ? (
        <TaskHeader title={title} context={context} back={back} onBack={onBack} action={action} />
      ) : (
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
        {context ? <div className="more-task-identity"><h1>{title}</h1><small>{shortRefs(context)}</small></div> : <h1>{title}</h1>}
        {action}
      </header>
      )}
      <div className="more-body">{children}</div>
      {footer ? <MoreFooter>{footer}</MoreFooter> : null}
    </section>
  );
}

/** Keeps approved bottom actions in the visual viewport when a keyboard opens. */
export function MoreFooter({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    const section = ref.current?.closest<HTMLElement>(".more-screen");
    const update = () =>
      section?.style.setProperty(
        "--more-keyboard-inset",
        `${viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0}px`,
      );
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      section?.style.removeProperty("--more-keyboard-inset");
    };
  }, []);
  return (
    <footer ref={ref} className={`more-footer ${className}`}>
      {children}
    </footer>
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

/** Inline chooser used where the approved screen expands in place. */
export function MoreSelect({
  label,
  fieldLabel,
  value,
  options,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  fieldLabel?: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId(),
    root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const focusOption = useCallback((index: number) => {
    const buttons =
      root.current?.querySelectorAll<HTMLButtonElement>('[role="option"]');
    if (buttons?.length)
      buttons[(index + buttons.length) % buttons.length]?.focus();
  }, []);
  const selectedIndex = options.findIndex((option) => option.value === value);
  useEffect(() => {
    if (open) focusOption(Math.max(0, selectedIndex));
  }, [open, selectedIndex, focusOption]);
  return (
    <div
      className="more-inline-select"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
          if (event.key === "Escape") setOpen(false);
        }}
      >
        <span>
          {fieldLabel && <small>{fieldLabel}</small>}
          {options.find((option) => option.value === value)?.label || "Not set"}
        </span>
        <span aria-hidden="true">{open ? "⌃" : "⌄"}</span>
      </button>
      {open ? (
        <>
          <div
            id={id}
            role="listbox"
            aria-label={label}
            onKeyDown={(event) => {
              const buttons = Array.from(
                  root.current?.querySelectorAll<HTMLElement>(
                    '[role="option"]',
                  ) || [],
                ),
                index = buttons.indexOf(document.activeElement as HTMLElement);
              if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                focusOption(
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? buttons.length - 1
                      : index + (event.key === "ArrowDown" ? 1 : -1),
                );
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setOpen(false);
                trigger.current?.focus();
              }
            }}
          >
            {options.map((option) => (
              <button
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={option.value === value}
                key={option.value}
                onClick={() => {
                  if (option.value !== value) onChange(option.value);
                  setOpen(false);
                  trigger.current?.focus();
                }}
              >
                <span>{option.label}</span>
                {option.value === value ? (
                  <span aria-hidden="true">✓</span>
                ) : null}
              </button>
            ))}
          </div>
          {children ? (
            <div className="more-select-secondary">{children}</div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
