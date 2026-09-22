"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  OwnerEmpty,
  OwnerEntityButton,
  OwnerFreshness,
  OwnerPage,
  OwnerShareBars,
  OwnerTable,
} from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { getReportByKey } from "@/lib/owner/reports";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { getOverdueJobs, isPurchaseSupplier } from "@/lib/owner/analytics";

export function OwnerReportPage() {
  const params = useParams<{ key: string }>();
  const router = useRouter();
  const key = params.key || "";
  const report = getReportByKey(key);
  const { ageing, inventory, sales, suppliers, customers, production, generatedAt, demoOverlay, input } = useOwnerAnalytics(90);
  const { openProduct, openCustomer, openSupplier, openWorker, openJob } = useOwnerPanel();

  if (!report) {
    return (
      <OwnerPage title="Report">
        <OwnerEmpty title="Report not found" body="This report key is not defined." action={<Link href="/owner" className="text-sm font-semibold text-sageDark">← Overview</Link>} />
      </OwnerPage>
    );
  }

  return (
    <OwnerPage
      title={report.title}
      meta={report.description}
      actions={
        <button type="button" onClick={() => router.back()} className="text-sm font-semibold text-sageDark">
          ← Back
        </button>
      }
    >
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      {key === "inventory_ageing" || key === "supplier_ageing_stock" ? (
        <OwnerTable headers={["Product", "Category", "Supplier", "Qty", "Value", "Days"]}>
          {ageing.products.filter(row => key !== "supplier_ageing_stock" || row.supplierId).map((row) => (
            <tr key={row.productId} className="border-b border-[#e8dfd0]/60">
              <td className="py-3 pr-4"><OwnerEntityButton onClick={() => openProduct(row.productId)}>{row.title}</OwnerEntityButton></td>
              <td className="py-3 pr-4 text-muted">{row.category}</td>
              <td className="py-3 pr-4">
                {row.supplierId ? <OwnerEntityButton onClick={() => openSupplier(row.supplierId!)}>{row.supplierName}</OwnerEntityButton> : row.supplierName}
              </td>
              <td className="py-3 pr-4">{row.quantity}</td>
              <td className="py-3 pr-4">{formatOwnerInr(row.value)}</td>
              <td className="py-3">{row.daysAged}</td>
            </tr>
          ))}
        </OwnerTable>
      ) : null}

      {key === "inventory_by_category" ? <OwnerShareBars rows={inventory.byCategory} limit={20} /> : null}
      {key === "inventory_by_supplier" || key === "supplier_purchase_value" ? (
        <OwnerShareBars
          rows={key === "supplier_purchase_value" ? suppliers.purchaseValueBySupplier : ageing.bySupplier.filter((r) => {
            const p = input.parties.find((x) => x.id === r.id || x.name === r.name);
            return Boolean(p && isPurchaseSupplier(p));
          })}
          limit={20}
          onSelect={openSupplier}
        />
      ) : null}

      {key === "sales_by_category" ? <OwnerShareBars rows={sales.byCategory} limit={20} /> : null}
      {key === "sales_by_product" ? (
        <OwnerTable headers={["Product", "Qty", "Value"]}>
          {sales.topProducts.map((row) => (
            <tr key={row.productId} className="border-b border-[#e8dfd0]/60">
              <td className="py-3 pr-4"><OwnerEntityButton onClick={() => openProduct(row.productId)}>{row.title}</OwnerEntityButton></td>
              <td className="py-3 pr-4">{row.quantity}</td>
              <td className="py-3">{formatOwnerInr(row.value)}</td>
            </tr>
          ))}
        </OwnerTable>
      ) : null}
      {key === "sales_by_customer" || key === "customer_purchase_value" ? (
        <OwnerTable headers={["Customer", "Value"]}>
          {customers.topByValue.map((row) => (
            <tr key={row.id} className="border-b border-[#e8dfd0]/60">
              <td className="py-3 pr-4"><OwnerEntityButton onClick={() => openCustomer(row.id)}>{row.name}</OwnerEntityButton></td>
              <td className="py-3">{formatOwnerInr(row.value, { compact: false })}</td>
            </tr>
          ))}
        </OwnerTable>
      ) : null}

      {key === "production_ageing" ? (
        <OwnerTable headers={["Product", "Worker", "Days overdue"]}>
          {getOverdueJobs(input).map((job) => (
            <tr key={job.id} className="border-b border-[#e8dfd0]/60">
              <td className="py-3 pr-4"><OwnerEntityButton onClick={() => openProduct(job.product_id)}>{job.productTitle}</OwnerEntityButton></td>
              <td className="py-3 pr-4"><OwnerEntityButton onClick={() => openWorker(job.assigned_party_id)}>{job.partyName}</OwnerEntityButton></td>
              <td className="py-3">{job.daysOverdue}</td>
            </tr>
          ))}
        </OwnerTable>
      ) : null}

      {key === "production_by_worker" ? (
        <OwnerShareBars rows={production.byParty} limit={20} onSelect={openWorker} />
      ) : null}

      {report.exportable ? (
        <p className="text-xs text-muted">Export is available once server-side report export is wired. Rows above remain interactive.</p>
      ) : null}
    </OwnerPage>
  );
}
