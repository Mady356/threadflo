"use client";
import Link from "next/link";
import type { AgentLine } from "@/lib/connection-agents/lines";
import { Heading, Notice, RecordRow, Value } from "../connections/parts";
import { Alert, DirectoryRecord } from "../ui";
import "../sales/online-orders.css";

type Kind = AgentLine["kind"];
/**
 * What the switched-on agents add to a screen, drawn with the parts of the screen they sit on: `sales` for Sales screens,
 * `more` for the screens under More, `menu` for the rows of an item's page. By itself it draws rows, notes and labelled values. Flags, groups, line notes, reasons
 * and footer buttons are placed by the screen that asked, because only it knows where they belong.
 * With no lines it draws nothing at all.
 */
export function AgentLines({ lines, look, only = ["notice", "row", "values"] }: { lines: AgentLine[]; look: "sales" | "more" | "menu"; only?: Kind[] }) {
  const shown = lines.filter(line => only.includes(line.kind));
  if (!shown.length) return null;
  return <>{shown.map((line, index) => {
    const key = `${line.agent}-${line.kind}-${index}`;
    if (line.kind === "notice") return look !== "more"
      ? <Alert key={key} tone={line.tone === "attention" ? "watch" : "neutral"} title={line.title}><p>{line.text}</p></Alert>
      : <Notice key={key} tone={line.tone === "attention" ? "attention" : "information"} title={line.title}>{line.text}</Notice>;
    if (line.kind === "row" && look === "menu") {
      const body = <><span><strong>{line.title}</strong><small>{line.detail}</small></span><span aria-hidden="true">{line.value || (line.href ? "›" : "")}</span></>;
      if (line.href?.startsWith("https://")) return <a key={key} href={line.href} target="_blank" rel="noreferrer" className="more-menu-row">{body}</a>;
      return line.href ? <Link key={key} href={line.href} prefetch={false} className="more-menu-row">{body}</Link> : <div key={key} className="more-menu-row">{body}</div>;
    }
    if (line.kind === "row") {
      if (look === "more") return <RecordRow key={key} title={line.title} detail={line.detail} value={line.value} href={line.href} chevron={Boolean(line.href)} />;
      return line.href
        ? <DirectoryRecord key={key} name={line.title} detail={line.detail} value={line.value} href={line.href} />
        : <div key={key} className="tf-directory-row online-order-line"><span className="tf-directory-identity"><strong>{line.title}</strong><small>{line.detail}</small></span>{line.value ? <span className="tf-directory-value">{line.value}</span> : null}</div>;
    }
    if (line.kind === "values") return look !== "more"
      ? <div key={key} className="agent-values"><h2>{line.heading}</h2><dl className="online-order-payment">{line.values.map(([label, value], at) => <div key={label + at}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>{line.note ? <p className="online-orders-note">{line.note}</p> : null}</div>
      : <div key={key} className="agent-values"><Heading>{line.heading}</Heading>{line.values.map(([label, value], at) => <Value key={label + at} label={label} value={value} />)}{line.note ? <p className="cx-support">{line.note}</p> : null}</div>;
    return null;
  })}</>;
}
