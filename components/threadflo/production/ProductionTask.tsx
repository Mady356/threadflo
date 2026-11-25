"use client";
import type { ReactNode } from "react";
import { TaskHeader } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "./ProductionFlow";
import "./consolidated-production.css";

/** Canonical consolidated task shell: 2435:4745 and shared header 554:166.
 * Native modal isolation is retained; legacy prototype CSS is not inherited. */
export function ProductionTask({
  title,
  context,
  onBack,
  locked = false,
  children,
  footer,
  node,
  className = "",
  header,
}: {
  title: string;
  context?: string;
  onBack: () => void;
  locked?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  node: string;
  className?: string;
  header?: ReactNode;
}) {
  return (
    <ProductionFlow
      consolidated
      className={className}
      label={title}
      onClose={onBack}
      locked={locked}
    >
      {header || (
        <TaskHeader
          title={title}
          context={context}
          onBack={onBack}
          disabled={locked}
        />
      )}
      <div className="production-task-content" data-figma-node={node}>
        {children}
      </div>
      {footer ? (
        <PrimaryActionBar className="production-task-dock">
          {footer}
        </PrimaryActionBar>
      ) : null}
    </ProductionFlow>
  );
}
