import { redirect } from "next/navigation";

export default function VocabularyRedirect() {
  redirect("/settings?tab=categories");
}
