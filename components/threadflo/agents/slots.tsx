"use client";
import type { ReactNode } from "react";
import { tellsHref } from "@/lib/connection-agents/lines";
import type { Connection, Slot } from "@/lib/connection-agents/registry";
import { useAgentLines, useTellsRow } from "@/lib/connection-agents/use-lines";
import { Heading, NavRow } from "../connections/parts";
import { AgentLines } from "./AgentLines";

/** The rows, notes and values the switched-on agents add at this place on a screen. Nothing at all while none is on. */
export function SlotLines({ slot, look, params, ready = true }: { slot: Slot; look: "sales" | "more" | "menu"; params?: Record<string, string>; ready?: boolean }) {
  return <AgentLines lines={useAgentLines(slot, params, ready)} look={look} />;
}

/** The one row a connection's own screen gains. `heading`: the screen has no "Next" heading of its own to put it under. */
export function TellsRow({ connection, heading = false }: { connection: Connection; heading?: boolean }) {
  const { show, status } = useTellsRow(connection);
  if (!show) return null;
  return <>{heading ? <Heading>Next</Heading> : null}<NavRow title="What Threadflo tells you" status={status} href={tellsHref(connection)} /></>;
}

/** On an invoice: the agents' rows, and then what was there before (the reminder), unless a row says it stands in its place. */
export function InvoiceLines({ entity, invoice, children }: { entity: string; invoice: string; children: ReactNode }) {
  const lines = useAgentLines("invoice", { entity, invoice }, Boolean(entity && invoice));
  const instead = lines.some(line => line.kind === "row" && line.instead === "payment-reminder");
  return <><AgentLines lines={lines} look="sales" />{instead ? null : children}</>;
}
