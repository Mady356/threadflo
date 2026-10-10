import { redirect } from "next/navigation";

/**
 * Communications is no longer part of the app's navigation; sharing happens
 * from each record. Old links land safely on More. History and the dormant
 * Communications services are kept (lib/communications, migration 055).
 */
export default function Page() {
  redirect("/more");
}
