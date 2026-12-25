"use client";

import type { ReactNode } from "react";
import type { ConnectionGuide, GuideStep } from "@/lib/living-map/hq-connection-guides";
import { Copy } from "./hq-chat";
import styles from "./connect.module.css";

export function Steps({ steps, start = 1, children }: { steps: GuideStep[]; start?: number; children?: ReactNode }) {
  return <ol className={styles.steps} start={start}>{steps.map((step, index) => <li key={step.text}>
    <span aria-hidden="true">{start + index}</span>
    <div><p>{step.text}</p>
      {step.code && <Copy value={step.code} label={"the text for step " + (start + index)} />}
      {step.link && <a href={step.link.href} {...(step.link.href.startsWith("https:") && { target: "_blank", rel: "noreferrer" })}>{step.link.label}{step.link.href.startsWith("https:") && " ↗"}</a>}
      {index === steps.length - 1 && children}</div>
  </li>)}</ol>;
}

/** "How to connect" under a row of Connections: who does it, every step, how to tell it worked and how to stop. */
export function Guide({ name, guide }: { name: string; guide: ConnectionGuide }) {
  let next = 1;
  return <details className={styles.guide}>
    <summary aria-label={"How to connect " + name}>How to connect</summary>
    <div>
      <p className={styles.who}><strong>{guide.who}</strong> · {guide.time}</p>
      {guide.need && <p><strong>You need:</strong> {guide.need}</p>}
      {guide.parts.map(part => { const start = next; next += part.steps.length;
        return <section key={part.title}><h3>{part.title}</h3><Steps steps={part.steps} start={start} /></section>; })}
      <h3>It worked when</h3><p>{guide.check}</p>
      {guide.stop && <><h3>To stop</h3><p>{guide.stop}</p></>}
      {guide.know && <><h3>Good to know</h3><ul className={styles.know}>{guide.know.map(item => <li key={item}>{item}</li>)}</ul></>}
    </div>
  </details>;
}
