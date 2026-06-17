"use client";

import { AlertTriangle, ArrowRightLeft, Factory, PackageCheck, PackagePlus, Tags } from "lucide-react";
import { ModuleLandingPage } from "@/components/os/ModuleLandingPage";
import { useOSStore } from "@/lib/os-store";

export default function ProductionLandingPage() {
  const s = useOSStore();
  const activeJobs = s.jobs.filter((job) => !["completed", "cancelled"].includes(job.status));
  const transfers = s.movements.filter((movement) => movement.movement_type === "transfer");
  const qcPending = s.qcRecords.filter((record) => record.resolution_status === "open").length + s.jobs.filter((job) => job.stage === "qc" || job.status === "correction_needed").length;
  const today = new Date().toISOString().slice(0, 10);
  const overdue = activeJobs.filter((job) => job.due_date && job.due_date < today).length;

  return <ModuleLandingPage title="Production" subtabs={[
    { name: "Job Issue", href: "/production/job-issue", icon: Factory, count: s.jobIssueSlips.length, description: "Send to work" },
    { name: "WIP", href: "/production/wip", icon: PackagePlus, count: activeJobs.length, description: overdue ? `${overdue} overdue` : "Work in progress" },
    { name: "Job Receive", href: "/production/job-receive", icon: PackageCheck, count: s.jobReceiveRecords.length, description: "QC and rates" },
    { name: "Finished Goods Tagging", href: "/production/finished-goods-tagging", icon: Tags, count: s.finishedGoodsTags.length, description: "SKU, photo, price" },
    { name: "Godown Transfer", href: "/production/godown-transfer", icon: ArrowRightLeft, count: transfers.length, description: "Move to location" },
    { name: "QC / Correction", href: "/production/qc-correction", icon: AlertTriangle, count: qcPending, description: "Fix issues" },
  ]} />;
}
