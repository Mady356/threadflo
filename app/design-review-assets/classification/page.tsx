import { notFound } from "next/navigation";
import { headers } from "next/headers";
import ClassificationFixture from "./preview";
export const metadata = {
  title: "Threadflo · local classification fixture",
  robots: { index: false, follow: false },
};
export default async function Page() {
  const host = (await headers()).get("host") ?? "";
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.THREADFLO_CLASSIFICATION_FIXTURE !== "1" ||
    !/^127\.0\.0\.1:\d+$/.test(host)
  )
    notFound();
  return <ClassificationFixture />;
}
