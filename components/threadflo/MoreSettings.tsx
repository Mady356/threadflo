"use client";
import { Row } from "./ui";
import { MoreSurface } from "./MoreSurface";
export function MoreSettings() {
  return (
    <MoreSurface title="Settings" node="2698:7966">
      <div className="more-settings-rows">
        <Row
          title="Business details"
          meta="Business information and defaults"
          href="/more/settings/business"
        />
        <Row
          title="Codes & names"
          meta="Item codes and retained aliases"
          href="/more/naming-logic"
        />
      </div>
    </MoreSurface>
  );
}
