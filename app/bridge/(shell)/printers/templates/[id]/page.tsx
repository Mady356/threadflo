import { notFound, redirect } from "next/navigation";
import { TemplateEditorView } from "@/components/bridge/views/TemplateEditorView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { getTemplate, listPrinters } from "@/lib/bridge/service";

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireBridgeContext();
  if (!ctx.canManage) redirect("/printers");
  const template = id === "new" ? null : await getTemplate(ctx, id);
  if (id !== "new" && !template) notFound();
  const { printers } = await listPrinters(ctx);
  const labelPrinters = printers.filter((p) => p.purpose === "labels" || p.purpose === "shipping");
  return <TemplateEditorView key={template?.id ?? "new"} template={template} labelPrinters={labelPrinters} businessName={ctx.businessName} />;
}
