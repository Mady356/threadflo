"use client";
import { useOSAccess } from "@/components/os/useOSAccess";
import { googleSignInOn } from "@/lib/auth/google";
import { DirectoryRecord } from "./ui";
import { MoreSurface } from "./MoreSurface";
export function MoreSettings() {
  const access = useOSAccess(), canImport = access.functionAccess.includes("manage_permissions");
  return (
    <MoreSurface title="Settings" node="2965:38559">
      <div className="tf-directory-list">
        <DirectoryRecord
          name="Business details"
          detail="Business information and defaults"
          href="/more/settings/business"
        />
        {googleSignInOn() && ["owner", "admin"].includes(access.role) ? <DirectoryRecord name="Set up" detail="What a new business needs, in one place"
          href="/more/setup" /> : null}
        <DirectoryRecord
          name="Codes & names"
          detail="Item codes and retained aliases"
          href="/more/naming-logic"
        />
        {canImport ? <DirectoryRecord name="Import / export" detail="Import lists and download the product catalogue"
          href="/more/import-export" /> : null}
        <DirectoryRecord
          name="Install threadflo"
          detail="Add to your home screen or desktop"
          href="/more/settings/install"
        />
        <DirectoryRecord
          name="Offline notes"
          detail="Sales and receipts written down while offline"
          href="/more/settings/offline-notes"
        />
      </div>
    </MoreSurface>
  );
}
