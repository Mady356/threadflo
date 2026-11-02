"use client";
import {
  useEffect,
  useRef,
  type ReactNode,
  type InputHTMLAttributes,
} from "react";
import {
  ArrowLeft,
  ChevronRight,
  Minus,
  Plus,
  Search,
  X,
  ImageIcon,
  Upload,
  Store,
} from "lucide-react";
import { useReview, useMediaUrl } from "./store";
export function Button({
  children,
  onClick,
  primary = false,
  soft = false,
  small = false,
  disabled = false,
  className = "",
  label,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  primary?: boolean;
  soft?: boolean;
  small?: boolean;
  disabled?: boolean;
  className?: string;
  label?: string;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`rv-btn ${primary ? "primary" : ""} ${soft ? "soft" : ""} ${small ? "small" : ""} ${className}`}
    >
      {children}
    </button>
  );
}
export function LinkButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" className="rv-link" onClick={onClick}>
      {children}
    </button>
  );
}
export function Field({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="rv-field">
      <span>{label}</span>
      <input aria-label={label} {...props} />
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: (string | { value: string; label: string })[];
}) {
  return (
    <label className="rv-field">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) =>
          typeof o === "string" ? (
            <option key={o}>{o}</option>
          ) : (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ),
        )}
      </select>
    </label>
  );
}
export function Notes({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="rv-field">
      <span>{label}</span>
      <textarea
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
      />
    </label>
  );
}
export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <section className={`rv-card ${className}`}>{children}</section>;
}
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="rv-section">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </>
  );
}
export function Row({
  label,
  value,
  children,
}: {
  label: ReactNode;
  value?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="rv-row">
      <div>{label}</div>
      <div>{value ?? children}</div>
    </div>
  );
}
export function Tag({
  children,
  tone = "good",
}: {
  children: ReactNode;
  tone?: "good" | "warn" | "bad" | "muted";
}) {
  return <span className={`rv-tag ${tone}`}>{children}</span>;
}
export function Notice({
  children,
  danger = false,
}: {
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <div className={`rv-notice ${danger ? "danger" : ""}`}>{children}</div>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder = "Search",
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  children?: ReactNode;
}) {
  return (
    <div className="rv-search">
      <Search size={18} />
      <input
        aria-label={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {children}
    </div>
  );
}
export function Tabs({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="rv-tabs" role="tablist">
      {options.map((o) => (
        <button
          type="button"
          key={o}
          role="tab"
          aria-selected={value === o}
          className={value === o ? "active" : ""}
          onClick={() => onChange(o)}
        >
          {o}
        </button>
      ))}
    </div>
  );
}
export function Qty({
  value,
  onChange,
  min = 0,
  max = 9999,
  label = "Quantity",
  step = 1,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  label?: string;
  step?: number;
}) {
  return (
    <div className="rv-qty">
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, +(value - step).toFixed(3)))}
      >
        <Minus size={14} />
      </button>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, +(value + step).toFixed(3)))}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}
export function Photo({
  id = "",
  large = false,
}: {
  id?: string;
  large?: boolean;
}) {
  const url = useMediaUrl(id);
  const { state } = useReview(),
    media = state.media.find((m) => m.id === id);
  return (
    <div className={`rv-photo ${large ? "large" : ""}`}>
      {url && media?.type === "application/pdf" ? (
        large ? (
          <iframe
            title={media.name}
            src={url}
            style={{ width: "100%", height: "100%", border: 0 }}
          />
        ) : (
          <span className="rv-caption">PDF</span>
        )
      ) : url && media?.type.startsWith("video/") ? (
        large ? (
          <video
            src={url}
            controls
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
          />
        ) : (
          <span className="rv-caption">VIDEO</span>
        )
      ) : url && media?.type.startsWith("audio/") ? (
        large ? (
          <audio src={url} controls style={{ width: "100%" }} />
        ) : (
          <span className="rv-caption">AUDIO</span>
        )
      ) : url ? (
        <img src={url} alt="Product reference" />
      ) : (
        <ImageIcon size={22} />
      )}
    </div>
  );
}
export function ItemRow({
  name,
  code,
  photo,
  amount,
  children,
  onClick,
}: {
  name: string;
  code?: string;
  photo?: string;
  amount?: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <Photo id={photo} />
      <div className="rv-item-text">
        <strong>{name}</strong>
        {code && <small>{code}</small>}
        {children}
      </div>
      {amount && <strong className="rv-amount">{amount}</strong>}
      {onClick && <ChevronRight size={16} />}
    </>
  );
  return onClick ? (
    <button type="button" className="rv-item-row" onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className="rv-item-row">{inner}</div>
  );
}
export function FileInput({
  label = "Take / upload photo",
  onFiles,
  accept = "image/*",
  capture = false,
  multiple = true,
}: {
  label?: string;
  onFiles: (files: FileList) => void;
  accept?: string;
  capture?: boolean;
  multiple?: boolean;
}) {
  return (
    <label className="rv-upload">
      <Upload size={16} />
      <span>{label}</span>
      <input
        type="file"
        accept={accept}
        capture={capture ? "environment" : undefined}
        multiple={multiple}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </label>
  );
}
export function AttachmentPicker({
  ids,
  onChange,
  label = "Attachments",
}: {
  ids: string[];
  onChange: (ids: string[]) => void;
  label?: string;
}) {
  const { state, addMedia } = useReview();
  return (
    <div className="rv-attachments">
      <div className="rv-section">
        <h2>{label}</h2>
      </div>
      <FileInput
        accept="image/*,video/*,audio/*,application/pdf"
        label="Add photos, video, voice or measurements"
        onFiles={async (files) => {
          const m = await addMedia(files);
          onChange([...ids, ...m.map((m) => m.id)]);
        }}
      />
      {ids.map((id) => {
        const m = state.media.find((m) => m.id === id);
        return (
          <div className="rv-row" key={id}>
            <span>{m?.name ?? id}</span>
            <button
              type="button"
              aria-label={`Remove ${m?.name}`}
              className="rv-icon"
              onClick={() => onChange(ids.filter((i) => i !== id))}
            >
              <X size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
export function Sheet({
  title,
  subtitle,
  children,
  onClose,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const { error, clearError } = useReview();
  return (
    <dialog
      ref={ref}
      className="rv-sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="rv-sheet-handle" />
      <header>
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          type="button"
          aria-label="Close sheet"
          className="rv-icon"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="rv-sheet-body">
        {error && (
          <div className="rv-error" role="alert">
            {error}
            <button aria-label="Dismiss error" onClick={clearError}>
              <X size={14} />
            </button>
          </div>
        )}
        {children}
      </div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
export function Header({
  title,
  subtitle,
  root = false,
  children,
}: {
  title: string;
  subtitle?: string;
  root?: boolean;
  children?: ReactNode;
}) {
  const { back } = useReview();
  return (
    <header className="rv-header">
      {root ? (
        <>
          <span className="rv-brand">
            thread<span>flo</span>
          </span>
          <span className="rv-store">
            <Store size={13} />
            Palki · Main store
          </span>
        </>
      ) : (
        <>
          <button className="rv-back" aria-label="Go back" onClick={back}>
            <ArrowLeft size={18} />
          </button>
          <div className="rv-header-title">
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {children}
        </>
      )}
    </header>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="rv-empty">{children}</div>;
}
