import Link from "next/link";
export function AskThreadfloLink({
  id,
  kind,
}: {
  id: string;
  kind: "purchase" | "product" | "job" | "sale";
}) {
  return (
    <Link
      className="tf-button"
      href={`/intelligence?record=${encodeURIComponent(id)}&kind=${kind}`}
    >
      Ask Threadflo
    </Link>
  );
}
