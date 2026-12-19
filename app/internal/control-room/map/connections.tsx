"use client";

import Link from "next/link";
import { mapHref, mapRoute, type Component, type ComponentRegistry } from "@/lib/living-map/component-workspace";
import { label } from "../control-room-model";
import { areaName } from "./map-model";
import styles from "./workspace.module.css";

type Edge = ComponentRegistry["edges"][number];
type Step = Pick<Edge, "from" | "to" | "kind">;
const connectionPaths: readonly (readonly Step[])[] = [
  [{ from: "agent:order-operations", kind: "belongs_to", to: "module:sales" },
    { from: "agent:order-operations", kind: "depends_on", to: "capability:stock-reservations" }],
  [{ from: "model:visual-matching", kind: "belongs_to", to: "module:vision" }],
  [{ from: "entity:inventory-movement", kind: "belongs_to", to: "module:inventory" },
    { from: "workflow:production.job-issue", kind: "writes_to", to: "entity:inventory-movement" }],
];
const kinds: Record<string, string> = { model: "Technology", entity: "Record" };
export const connectionsHref = (id?: string) => id ? mapHref(id, "relationships") : mapRoute + "?area=relationships";

function NodeLink({ node, active }: { node: Component; active: boolean }) {
  return <Link className={styles.hqGraphNode} href={connectionsHref(node.id)} aria-current={active || undefined} prefetch={false}>
    <small>{kinds[node.kind] ?? label(node.kind)}</small><strong>{areaName(node)}</strong>
  </Link>;
}

export function Connections({ registry, selected }: { registry: ComponentRegistry; selected?: Component }) {
  const nodes = new Map(registry.components.map(node => [node.id, node]));
  const focus = selected ?? nodes.get("agent:order-operations");
  const direct = focus ? registry.edges.filter(edge => edge.from === focus.id || edge.to === focus.id) : [];
  const paths = selected ? direct.slice(0, 12).map(edge => [edge]) : connectionPaths;
  const directory = focus && ["module", "agent", "model"].includes(focus.kind);
  return <div className={styles.hqConnections}>
    <section className={styles.directoryCanvas} aria-labelledby="connections-heading">
      <div className={styles.directoryIntro}>
        <h2 id="connections-heading">Connections</h2>
        <p>Follow direct relationships between modules, agents, and technologies.</p>
      </div>
      {selected && <Link className={styles.backLink} href={connectionsHref()} prefetch={false}>← All connection paths</Link>}
      <div className={styles.hqGraph}>
        {paths.flatMap((path, index) => {
          const [first, second] = path;
          const center = nodes.get(first.from);
          const left = nodes.get(first.to);
          const last = second && nodes.get(second.from === first.from ? second.to : second.from);
          if (!center || !left || (second && !last) || !path.every(edge => registry.edges.some(actual =>
            actual.from === edge.from && actual.to === edge.to && actual.kind === edge.kind))) return [];
          return <div className={styles.hqGraphRow} key={index}>
            <NodeLink node={left} active={focus?.id === left.id} />
            <span className={styles.hqEdge}>{label(first.kind)}<b aria-hidden="true">←</b></span>
            <NodeLink node={center} active={focus?.id === center.id} />
            {last && <><span className={styles.hqEdge}>{label(second.kind)}<b aria-hidden="true">{second.from === center.id ? "→" : "←"}</b></span>
              <NodeLink node={last} active={focus?.id === last.id} /></>}
          </div>;
        })}
        {selected && !direct.length && <p>No direct relationships are registered for this item.</p>}
      </div>
      <p className={styles.meta}>{selected && direct.length > 12 ? "Showing 12 direct relationships. " : ""}Mapped relationships · Living Map registry</p>
    </section>
    {focus && <aside className={styles.directoryInspector} aria-label="Connection details">
      <h2>{areaName(focus)}</h2>
      <section className={styles.hqInspectorSection}>
        <h3>Why it connects</h3><p>{focus.summary}</p>
        <ul>{direct.slice(0, 8).map(edge => {
          const target = nodes.get(edge.from === focus.id ? edge.to : edge.from);
          return target && <li key={edge.from + edge.kind + edge.to}>
            {edge.from === focus.id ? label(edge.kind) : label(edge.kind) + " from"}{" "}
            <Link href={connectionsHref(target.id)} prefetch={false}>{areaName(target)}</Link>
          </li>;
        })}</ul>
      </section>
      <Link className={styles.hqPrimary} href={mapHref(focus.id, "map", directory ? "overview" : "evidence")} prefetch={false}>
        Open {areaName(focus)}
      </Link>
    </aside>}
  </div>;
}
