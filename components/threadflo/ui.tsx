"use client";
import Image from "next/image";
import { shortRefs } from "@/lib/threadflo/short-reference";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
  type ComponentProps,
} from "react";
import { ImageIcon, Mic, Search } from "lucide-react";
import { PrimaryActionBar } from "./foundation";

/** Canonical controls: Figma Action V2 1736:234; see design-system/component-map.ts. */
export type ActionVariant =
  "primary" | "secondary" | "contextual" | "danger" | "navigation";
export function Button({
  variant = "secondary",
  loading = false,
  disabled,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ActionVariant;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || props["aria-busy"] || undefined}
      data-tf-action={variant}
      className={`tf-button tf-action-${variant} ${variant === "primary" ? "tf-primary" : variant === "danger" ? "tf-danger" : ""} ${className}`}
    />
  );
}
export function ActionLink({
  variant = "secondary",
  className = "",
  ...props
}: ComponentProps<typeof Link> & { variant?: ActionVariant }) {
  return (
    <Link
      {...props}
      data-tf-action={variant}
      className={`tf-button tf-action-${variant} ${variant === "primary" ? "tf-primary" : variant === "danger" ? "tf-danger" : ""} ${className}`}
    />
  );
}
/** Compact creation: V3 90 × 44 secondary header action (2965:34550, 2967:40806), not an icon button. */
export function NewAction(
  props: Omit<ComponentProps<typeof Button>, "variant" | "children">,
) {
  return (
    <Button
      {...props}
      variant="secondary"
      className={`tf-new-action ${props.className || ""}`}
      data-figma-node="2188:12375"
    >
      + New
    </Button>
  );
}
/** Native 1764:209: a 36px affordance inside a 44px hit target. It is not
 * another Action V2 colour/size variant; the Figma component is distinct. */
export function TertiaryAction({children,className='',...props}:ButtonHTMLAttributes<HTMLButtonElement>){
  return <button type="button" {...props} className={`tf-tertiary-action ${className}`} data-figma-node="1764:209"><span><img src="/approved/icons/tertiary-plus.svg" width="15" height="15" alt=""/>{children}</span></button>;
}
/** Figma 2335:18315: lightweight inline allocation mutation, not document navigation. */
export function InlineAddAction(
  props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    children: ReactNode;
  },
) {
  return (
    <button
      type="button"
      {...props}
      className={`tf-inline-add-action ${props.className || ""}`}
      data-figma-component="2335:18315"
    />
  );
}
export function IconButton({
  icon,
  label,
  surface = "solid",
  iconSrc,
  className = "",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  icon: "plus" | "minus" | "scan" | "return-close" | "customer-close" | "filter" | "sort";
  label: string;
  surface?: "solid" | "inset";
  iconSrc?: string;
}) {
  return (
    <button
      type="button"
      {...props}
      className={`tf-icon-action ${className}`}
      aria-label={label}
      data-figma-component="1736:271"
      data-tf-surface={surface}
    >
      <img src={iconSrc || `/approved/icons/${icon}.svg`} width={icon==='customer-close'?22:20} height={icon==='customer-close'?22:20} alt="" />
    </button>
  );
}
export function TaskHeader({
  title,
  back,
  backLabel = "Back",
  action,
  directory = false,
  onBack,
  context,
  disabled = false,
  backDisabled = false,
  backIcon = "people",
}: {
  title: string;
  back?: string;
  backLabel?: string;
  action?: ReactNode;
  directory?: boolean;
  onBack?: () => void;
  context?: string;
  disabled?: boolean;
  /** Purchase PR #21 name for `disabled`; both are honoured. */
  backDisabled?: boolean;
  backIcon?: "people" | "invoice" | "invoice-wholesale";
}) {
  const backAsset = `/approved/icons/${backIcon}-back.svg`,
    backSize = backIcon === "invoice" ? 21 : backIcon === "invoice-wholesale" ? 22 : 20;
  return (
    <header
      className={`tf-task-header ${directory ? "tf-directory-header" : ""}`}
      data-figma-component="554:166"
    >
      {onBack ? <button type="button" className="tf-back" aria-label={backLabel} disabled={disabled || backDisabled} onClick={onBack}><img src={backAsset} width={backSize} height={backSize} alt=""/></button> : back ? (
        <Link className="tf-back" href={back} aria-label={backLabel}>
          <img
            src={backAsset}
            width={backSize}
            height={backSize}
            alt=""
          />
        </Link>
      ) : null}
      {context ? (
        <div className="tf-task-context-title tf-task-identity">
          <h1>{title}</h1>
          <p>{shortRefs(context)}</p>
        </div>
      ) : (
        <h1>{title}</h1>
      )}
      {action}
    </header>
  );
}
/** Approved editable label/value field (Figma 8:10), shared by task forms. */
export function EditableField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="tf-editable-field" data-figma-component="8:10">
      <span>{label}</span>
      {children}
    </label>
  );
}
/** Same approved editable field, with its complete 62px area as the selector. */
export function EditableActionField({
  label,
  value,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "value"> & {
  label: string;
  value: string;
}) {
  return (
    <button
      type="button"
      {...props}
      className="tf-editable-field tf-editable-action"
      data-figma-component="8:10"
    >
      <small>{label}</small>
      <span>{value}</span>
    </button>
  );
}
/** Navigation row arrangement; appearance and hit area remain the shared variant. */
export function NavigationAction(
  props: Omit<ComponentProps<typeof Button>, "variant">,
) {
  return (
    <Button
      {...props}
      variant="navigation"
      className={`tf-action-row ${props.className || ""}`}
    />
  );
}
export function NavigationRow({
  title,
  detail,
  href,
  download,
}: {
  title: string;
  detail?: string;
  href: string;
  download?: boolean;
}) {
  const Anchor = download ? "a" : Link;
  return (
    <Anchor
      className="tf-navigation-row"
      href={href}
      download={download}
      data-figma-component="370:245"
    >
      <span>
        <strong>{title}</strong>
        {detail ? <small>{detail}</small> : null}
      </span>
      <img
        src="/approved/icons/filter-chevron.svg"
        width="16"
        height="16"
        alt=""
      />
    </Anchor>
  );
}

export function Screen({
  title,
  back,
  onBack,
  action,
  children,
  footer,
  tabs,
  detail = false,
  className = "",
  directory = false,
}: {
  title?: string;
  back?: string;
  onBack?: () => void;
  action?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  tabs?: ReactNode;
  detail?: boolean;
  className?: string;
  directory?: boolean;
}) {
  return (
    <section className={`tf-screen ${detail ? "tf-detail" : ""} ${className}`}>
      <div className="tf-safe-top" />
      {title ? (
        <TaskHeader
          title={title}
          back={back}
          onBack={onBack}
          action={action}
          directory={directory}
        />
      ) : null}
      {tabs}
      <div className="tf-body">{children}</div>
      {footer ? (
        <PrimaryActionBar className="tf-footer">{footer}</PrimaryActionBar>
      ) : null}
    </section>
  );
}
export function SearchEntry() {
  return (
    <Link
      href="/search"
      className="tf-search"
      aria-label="Search item code, invoice, phone"
    >
      <Search />
      Search item code, invoice, phone
    </Link>
  );
}
export function SearchInput({
  value,
  onChange,
  placeholder = "Search",
  autoFocus = false,
  label,
  maxLength,
  density = "standard",
  icon,
  iconSrc,
  onScan,
  scanLabel = "Scan invoice item",
  onSpeak,
  speakLabel = "Speak to record",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  maxLength?: number;
  autoFocus?: boolean;
  density?: "standard" | "directory" | "item";
  icon?: ReactNode;
  iconSrc?: string;
  onScan?: () => void;
  scanLabel?: string;
  /** Voice entry (docs/voice-entry.md). Shown only where the screen passes it, which it does only when voice is switched on. */
  onSpeak?: () => void;
  speakLabel?: string;
}) {
  return (
    <label className={`tf-search tf-search-${density}`}>
      {icon ?? (iconSrc ? <Image src={iconSrc} width={20} height={20} alt="" unoptimized/> : <img src="/approved/icons/search.svg" width="19" height="19" alt="" />)}
      <input
        aria-label={label || placeholder}
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus}
      />
      {onScan ? (
        <button
          type="button"
          className="tf-search-scan"
          aria-label={scanLabel}
          onClick={onScan}
        >
          <img src="/approved/icons/scan.svg" width="22" height="22" alt="" />
        </button>
      ) : null}
      {onSpeak ? (
        <button type="button" className="tf-search-speak" aria-label={speakLabel} onClick={(event) => { event.preventDefault(); onSpeak(); }}>
          <Mic size={21} strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}
    </label>
  );
}
/** Identity on customer and employee records and their full-screen forms. */
export function PeopleIdentity({name,detail,heading=false}: {name:string;detail:string;heading?:boolean}) {
  const title = name.trim() || "Name not added";
  return <div className="wf-people-identity">
    <span aria-hidden="true">{title.split(/\s+/).slice(0,2).map(part => part[0]).join("")}</span>
    <div>{heading ? <h2>{title}</h2> : <strong>{title}</strong>}<small>{shortRefs(detail)}</small></div>
  </div>;
}

export function RecordIdentity({ name, detail }: { name: string; detail: string }) {
  return (
    <span className="tf-directory-identity">
      <strong>{shortRefs(name)}</strong>
      <small>{shortRefs(detail)}</small>
    </span>
  );
}

/** V3 people row: operational record row 2939:358 (2965:34548, 2965:34797), no avatar. */
export function DirectoryRecord({
  name,
  detail,
  href,
  newTab = false,
  onClick,
  value,
  disabled,
  expanded,
  label,
  className,
}: {
  name: string;
  detail: string;
  href?: string;
  newTab?: boolean;
  onClick?: () => void;
  value?: string;
  disabled?: boolean;
  expanded?: boolean;
  label?: string;
  className?: string;
}) {
  const rowClass = ["tf-directory-row", className].filter(Boolean).join(" ");
  const content = (
    <>
      <RecordIdentity name={name} detail={detail} />
      {value && <span className="tf-directory-value">{value}</span>}
      <img
        src="/approved/icons/people-chevron.svg"
        width="16"
        height="16"
        alt=""
      />
    </>
  );
  return href ? (
    <Link href={href} prefetch={false} target={newTab ? "_blank" : undefined} rel={newTab ? "noreferrer" : undefined} className={rowClass} aria-label={label}>
      {content}
    </Link>
  ) : (
    <button type="button" className={rowClass} aria-label={label} aria-expanded={expanded} disabled={disabled} onClick={onClick}>
      {content}
    </button>
  );
}
export function thumbnailSrc(src: string) {
  return /^\/api\/capture\/assets\/[^/?]+$/.test(src)
    ? `${src}?view=thumbnail`
    : src;
}
export function Photo({
  src,
  icon,
  primary = false,
}: {
  src?: string | null;
  icon?: ReactNode;
  primary?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={`tf-photo ${primary ? "tf-primary" : ""}`}>
      {src && failed !== src ? (
        <img
          src={primary ? src : thumbnailSrc(src)}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src)}
        />
      ) : (
        icon || <ImageIcon />
      )}
    </span>
  );
}
export function Row({
  title,
  meta,
  photo,
  end,
  href,
  onClick,
  watch = false,
}: {
  title: string;
  meta?: ReactNode;
  photo?: ReactNode;
  end?: ReactNode;
  href?: string;
  onClick?: () => void;
  watch?: boolean;
}) {
  const content = (
    <>
      {photo}
      <span className="tf-grow">
        <span className="tf-name" style={{ display: "block" }}>
          {title}
        </span>
        {meta ? (
          <span className="tf-meta" style={{ display: "block" }}>
            {meta}
          </span>
        ) : null}
      </span>
      {end ||
        (href || onClick ? (
          <img
            src="/approved/icons/people-chevron.svg"
            width="20"
            height="20"
            alt=""
            className="tf-chevron"
          />
        ) : null)}
    </>
  );
  const className = `tf-row ${watch ? "tf-watch" : ""}`;
  return href ? (
    <Link href={href} prefetch={false} className={className}>
      {content}
    </Link>
  ) : onClick ? (
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "healthy" | "watch" | "urgent";
}) {
  return <span className={`tf-badge tf-${tone}`}>{children}</span>;
}
export function Alert({
  title,
  children,
  tone = "neutral",
}: {
  title: string;
  children?: ReactNode;
  tone?: "neutral" | "watch" | "urgent";
}) {
  return (
    <div
      className={`tf-alert tf-${tone}`}
      role={tone === "urgent" ? "alert" : "status"}
    >
      <strong>{title}</strong>
      {children}
    </div>
  );
}
export function Sheet({
  title,
  children,
  onClose,
  paused = false,
  compact = false,
  onBack,
  headerAction,
  closeIconSrc,
  closeIcon = "return-close",
  initialFocus = "first",
  className = "",
  closeLabel,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  paused?: boolean;
  compact?: boolean;
  onBack?: () => void;
  headerAction?: ReactNode;
  closeIconSrc?: string;
  closeIcon?: "return-close" | "customer-close";
  initialFocus?: "first" | "container";
  className?: string;
  closeLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const root = ref.current;
    const focusable = () =>
      Array.from(
        root?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
        ) || [],
      );
    if(initialFocus === "container")root?.focus();else focusable()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Consume Escape even while paused: otherwise the browser's native
        // <dialog> cancel can dismiss the parent after this sheet closes.
        e.preventDefault();
        e.stopPropagation();
        if (!pausedRef.current) closeRef.current();
      }
      if (e.key === "Tab") {
        const els = focusable(),
          first = els[0],
          last = els[els.length - 1];
        if (!els.length) {
          e.preventDefault();
          root?.focus();
        } else if (!root?.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", key);
      previous?.focus({ preventScroll: true });
    };
  }, [initialFocus]);
  useEffect(() => {
    const root = ref.current;
    if (root && !root.contains(document.activeElement)) {
      root
        .querySelector<HTMLElement>(
          "button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled)",
        )
        ?.focus();
    }
  }, [title]);
  return (
    <div
      className="tf-overlay"
      onMouseDown={(e) => {
        if (!pausedRef.current && e.target === e.currentTarget)
          closeRef.current();
      }}
    >
      <div
        className={`tf-sheet ${compact ? "tf-sheet-compact" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={titleId}
        ref={ref}
      >
        {!compact ? <div className="tf-grab" /> : null}
        <div className="tf-sheet-head">
          {onBack ? (
            <button
              type="button"
              className="tf-sheet-back"
              onClick={onBack}
              aria-label="Back to filters"
            >
              <img
                src="/approved/icons/filter-back.svg"
                width="18"
                height="18"
                alt=""
              />
            </button>
          ) : null}
          <h2 id={titleId}>{title}</h2>
          {headerAction || (
            <IconButton
              icon={closeIcon}
              iconSrc={closeIconSrc}
              label={closeLabel || (compact ? "Close filters" : "Close")}
              disabled={paused}
              onClick={onClose}
            />
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
export function Field({
  label,
  value,
  onChange,
  type = "text",
  options,
  readOnly = false,
  confidence,
}: {
  label: string;
  value?: string | number | boolean;
  onChange?: (value: string | boolean) => void;
  type?: string;
  options?: { value: string; label: string }[];
  readOnly?: boolean;
  confidence?: "h" | "w" | "u";
}) {
  const watch = confidence === "w";
  return (
    <label className={`tf-field ${watch ? "tf-watch" : ""}`}>
      <span>{label}</span>
      {readOnly ? (
        <span className="tf-value">{String(value ?? "") || "—"}</span>
      ) : type === "toggle" ? (
        <button
          type="button"
          className="tf-toggle"
          role="switch"
          aria-label={label}
          aria-checked={Boolean(value)}
          onClick={() => onChange?.(!value)}
        />
      ) : options ? (
        <select
          aria-label={label}
          value={String(value ?? "")}
          onChange={(e) => onChange?.(e.target.value)}
        >
          <option value="">Choose</option>
          {options.map((o) => (
            <option value={o.value} key={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          aria-label={label}
          type={type}
          step={type === "number" ? "any" : undefined}
          value={String(value ?? "")}
          placeholder="Add"
          onChange={(e) => onChange?.(e.target.value)}
        />
      )}
      {confidence && confidence !== "u" ? (
        <span
          className={`tf-dot ${watch ? "tf-watch" : ""}`}
          title={watch ? "Check this field" : "Read with confidence"}
        />
      ) : null}
    </label>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="tf-empty">
      <h2>{title}</h2>
      <div className="tf-sub">{children}</div>
    </div>
  );
}
export const money = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
export const taxMoney = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

// Semantic names for redesigned modules reuse the established implementations.
export {
  SearchInput as SearchField,
  Row as RecordCard,
  Field as FormField,
  Badge as StatusIndicator,
};
