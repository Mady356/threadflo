import Link from "next/link";
import { Screen, Empty } from "@/components/threadflo/ui";

export default function Page() {
  return (
    <Screen title="Feature unavailable" back="/more" detail>
      <Empty title="This feature is not available yet">
        This workflow is still being updated for the new app.
      </Empty>
      <Link className="tf-button tf-primary" href="/">Go to home</Link>
      <Link className="tf-button" href="/more">Browse available features</Link>
    </Screen>
  );
}
