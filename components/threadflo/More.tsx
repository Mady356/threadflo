"use client";
import { HomeHeader } from "./foundation";
import { Row } from "./ui";
import { useOSAccess } from "@/components/os/useOSAccess";
import { canReadMaster } from "@/lib/threadflo/access";

/** Masters and task pickers use the same operational records. */
export function More() {
  const access = useOSAccess();
  const groups = [
    {
      title: "Records",
      rows: [
        ["Sales invoices", "/sales/history"],
        ["Purchase records", "/more/purchases"],
        ["Production records", "/production?records=1"],
      ],
    },
    {
      title: "Masters",
      rows: [
        ["Items", "/more/products", "products"],
        ["Customers", "/more/customers", "customers"],
        ["Employees", "/more/staff", "staff"],
        ["Job workers", "/more/karigars", "karigars"],
        ["Suppliers", "/more/suppliers", "suppliers"],
      ],
    },
    {
      title: "Inventory & locations",
      rows: [
        ["Godowns", "/more/locations", "locations"],
        ["Stock movements", "/more/stock-movements", "products"],
      ],
    },
    {
      title: "Settings & connections",
      rows: [
        ["Connections", "/more/integrations"],
        ["Settings", "/more/settings"],
      ],
    },
    // Settings 2268:229 is intentionally minimal. Keep the existing authorised
    // administration destinations reachable from More instead of deleting them.
    ...(access.functionAccess.includes("manage_permissions")
      ? [
          {
            title: "Administration",
            rows: [
              ["Users and permissions", "/more/users"],
              ["Team invitations", "/more/team"],
              ["Audit log", "/more/audit"],
            ],
          },
        ]
      : []),
    {
      title: "Tools",
      rows: [
        ["Alteration services", "/sales/services"],
        ["Legacy contact records", "/more/customers/legacy"],
        ["Documents and numbering", "/more/settings/documents"],
        ["Intelligence", "/intelligence"],
        ...(["owner", "admin"].includes(access.role)
          ? [["Threadflo Bridge", "/more/settings/bridge"]]
          : []),
        ...(access.role === "owner"
          ? [["Return approvals", "/more/return-approvals"]]
          : []),
      ],
    },
    { title: "Account", rows: [["Log out", "/logout"]] },
  ];
  return (
    <section className="tf-more-home" data-figma-node="2487:10193">
      <HomeHeader title="More" />
      <div className="tf-more-groups">
        {groups.map((group) => (
          <section
            key={group.title}
            className="tf-more-group"
            aria-label={group.title}
          >
            <h2>{group.title}</h2>
            <div className="tf-list">
              {group.rows
                .filter((row) => !row[2] || canReadMaster(access, row[2]))
                .map(([title, href]) => (
                  <Row key={href} title={title} href={href} end={<span className="tf-more-row-chevron" aria-hidden="true">›</span>}/>
                ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
