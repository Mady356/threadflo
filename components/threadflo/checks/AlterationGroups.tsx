"use client";
import { Fragment, type ReactNode } from "react";
import type { AlterationGroup, AlterationGroupsView } from "@/lib/app-checks/alterations";
import { useCheck } from "@/lib/app-checks/use-check";
import type { ServiceWorkRow } from "@/lib/threadflo/sales-service-worklist";
import "./alteration-groups.css";

const ORDER: AlterationGroup[] = ["Late", "Due today", "Later", "Work ready", "No date promised"];

/** The same rows in the same order, under headings by promised date. Without dates, the list is as it was. */
export function AlterationGroups({ entity, rows, more, row }: {
  entity: string; rows: ServiceWorkRow[]; more: boolean; row: (row: ServiceWorkRow, promised?: string) => ReactNode;
}) {
  const { data } = useCheck<AlterationGroupsView>("alterations", rows.length ? entity : undefined, { ids: rows.map((item) => item.id).join(",") });
  if (!data || rows.some((item) => !data[item.id])) return <>{rows.map((item) => row(item))}</>;
  return <>
    {ORDER.map((group) => {
      const found = rows.filter((item) => data[item.id].group === group);
      return found.length ? <Fragment key={group}>
        <h3 className="tf-alteration-group">{group}</h3>
        {found.map((item) => row(item, data[item.id].detail))}
      </Fragment> : null;
    })}
    {more ? <p className="tf-alteration-more">More orders are not shown yet. Load them to see every date.</p> : null}
  </>;
}
