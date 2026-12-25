import type { ButtonHTMLAttributes, ReactNode } from "react";

export function BridgeAction({
  role = "secondary",
  className = "",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "role"> & {
  role?: "primary" | "secondary" | "contextual" | "destructive";
}) {
  return (
    <button
      type="button"
      {...props}
      className={`br-btn bd-action ${role} ${className}`}
    />
  );
}

export function ScreenTitle({
  title,
  back,
  action,
}: {
  title: string;
  back?: () => void;
  action?: ReactNode;
}) {
  return (
    <header className="bd-screen-title">
      {back && (
        <BridgeAction
          role="contextual"
          className="bd-back-action"
          onClick={back}
        >
          Back
        </BridgeAction>
      )}
      <h1>{title}</h1>
      {action}
    </header>
  );
}

export function BridgeRow({
  title,
  detail,
  status,
  onClick,
  disabled,
  pressed,
}: {
  title: ReactNode;
  detail?: ReactNode;
  status?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  const contents = (
    <>
      <span className="bd-row-copy">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
      {status && (
        <span className="bd-row-status">
          {status}
          {onClick && pressed === undefined && <span aria-hidden="true"> ›</span>}
        </span>
      )}
    </>
  );
  return onClick ? (
    <button
      type="button"
      className="bd-row"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
    >
      {contents}
    </button>
  ) : (
    <div className="bd-row">{contents}</div>
  );
}

export function BridgeNotice({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="bd-notice" role="status">
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}

export function BridgeBrand() {
  return (
    <div className="bd-brand" aria-label="Threadflo Bridge">
      <strong>threadflo</strong>
      <span>BRIDGE</span>
    </div>
  );
}
