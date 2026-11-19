"use client";

import type { ReactNode } from "react";
import { Screen } from "./ui";
import "./masters.css";

export function MasterSurface({
  title,
  back = "/more",
  action,
  footer,
  children,
  directory = false,
}: {
  title: string;
  back?: string;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  directory?: boolean;
}) {
  return (
    <div className={`ms-surface ${directory ? "ms-directory-surface" : ""}`}>
      <Screen
        title={title}
        back={back}
        detail
        action={action}
        footer={footer}
        directory={directory}
      >
        {children}
      </Screen>
    </div>
  );
}
export function MasterPanel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ms-panel">
      <header>
        <h2>{title}</h2>
        {action}
      </header>
      <div className="ms-panel-content">{children}</div>
    </section>
  );
}
export function MasterFacts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="ms-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || "Not set"}</dd>
        </div>
      ))}
    </dl>
  );
}
export function MasterTabs({
  tabs,
  current,
  onChange,
}: {
  tabs: string[];
  current: string;
  onChange: (tab: string) => void;
}) {
  return (
    <nav className="ms-tabs" aria-label="Record sections">
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          aria-current={tab === current ? "page" : undefined}
          onClick={() => onChange(tab)}
        >
          {tab}
        </button>
      ))}
    </nav>
  );
}
export function MasterIdentity({
  name,
  type,
  icon,
  children,
}: {
  name: string;
  type: string;
  icon: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="ms-identity">
      <span className="ms-avatar" aria-hidden="true">
        {icon}
      </span>
      <div>
        <h2>{name}</h2>
        <span className="ms-type">{type}</span>
        {children}
      </div>
    </div>
  );
}
export function MasterSummary({
  items,
}: {
  items: { label: string; value: ReactNode }[];
}) {
  return (
    <div className="ms-summary">
      {items.map((item) => (
        <div key={item.label}>
          <strong>{item.value}</strong>
          <span>{item.label}</span>
        </div>
      ))}
    </div>
  );
}
