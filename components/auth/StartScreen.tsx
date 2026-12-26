import type { ReactNode } from "react";
import "./start.css";

/** Screens before the app opens: welcome, joining a business, waiting. Figma page 90, O1 and O4. */
export function StartScreen({ title, children, footer, node }: { title: string; children?: ReactNode; footer?: ReactNode; node?: string }) {
  return <section className="tf-start" data-figma-node={node}>
    <div className="tf-start-body">
      <p className="tf-start-mark">threadflo</p>
      <h1>{title}</h1>
      {children}
    </div>
    {footer ? <footer className="tf-start-footer">{footer}</footer> : null}
  </section>;
}

export function Facts({ rows }: { rows: [string, string][] }) {
  return <dl className="tf-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
