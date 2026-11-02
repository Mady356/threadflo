import { notFound } from "next/navigation";
import { DesignReview } from "@/components/design-review/app";
export const metadata = {
  title: "Threadflo · Complete local design review",
  robots: { index: false, follow: false },
};
export default function Page() {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.THREADFLO_DESIGN_REVIEW !== "1"
  )
    notFound();
  return <DesignReview />;
}
