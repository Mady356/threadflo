"use client";
import Image from "next/image";
import type { ReactNode } from "react";
import { Mic } from "lucide-react";
import { ApprovedIcon } from "../ApprovedIcon";
/** Native 1764:209 instance: a 36px affordance inside its 44px tap target. */
export function ProductionAddAction({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="production-add-action"
      disabled={disabled}
      onClick={onClick}
      data-figma-component="1764:209"
    >
      <span>
        <Image
          src="/approved/icons/production-add.svg"
          width={15}
          height={15}
          alt=""
        />
        {children}
      </span>
    </button>
  );
}
/** Approved 1026:209 search/scan composition, never two arbitrary square
 * buttons. Opening a selector and editing a query are separate use cases. */
export function ProductionSearchScan({
  label,
  placeholder,
  value = "",
  onChange,
  onOpen,
  onScan,
  scanLabel,
  onSpeak,
  speakLabel = "Speak to record",
  disabled = false,
}: {
  label: string;
  placeholder: string;
  value?: string;
  onChange?: (value: string) => void;
  onOpen?: () => void;
  onScan: () => void;
  scanLabel?: string;
  /** Voice entry (docs/voice-entry.md). Not wired to a Production screen yet. */
  onSpeak?: () => void;
  speakLabel?: string;
  disabled?: boolean;
}) {
  return (
    <div className="tf-approved-context-search" data-figma-component="1026:209">
      <ApprovedIcon name="search" />
      <input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        readOnly={!onChange}
        maxLength={200}
        onChange={(event) => onChange?.(event.target.value)}
        onClick={onOpen}
        disabled={disabled}
      />
      <span className="production-search-divider" />
      <button
        type="button"
        aria-label={scanLabel || `Scan ${label.toLowerCase()}`}
        disabled={disabled}
        onClick={onScan}
      >
        <ApprovedIcon name="scan" />
      </button>
      {onSpeak ? (
        <button type="button" className="tf-search-speak" aria-label={speakLabel} disabled={disabled} onClick={onSpeak}>
          <Mic size={21} strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
