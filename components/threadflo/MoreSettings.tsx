"use client";
import { DirectoryRecord } from "./ui";
import { MoreSurface } from "./MoreSurface";
export function MoreSettings() {
  return (
    <MoreSurface title="Settings" node="2965:38559">
      <div className="tf-directory-list">
        <DirectoryRecord
          name="Business details"
          detail="Business information and defaults"
          href="/more/settings/business"
        />
        <DirectoryRecord
          name="Codes & names"
          detail="Item codes and retained aliases"
          href="/more/naming-logic"
        />
        <DirectoryRecord
          name="Install threadflo"
          detail="Add to your home screen or desktop"
          href="/more/settings/install"
        />
      </div>
    </MoreSurface>
  );
}
