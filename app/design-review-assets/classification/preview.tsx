"use client";
import SharedPassport from "@/components/passport/SharedPassport";
import { AuthProvider } from "@/lib/auth";
export default function ClassificationFixture() {
  return (
    <AuthProvider>
      <p style={{ padding: 12, background: "#fff1c4" }}>
        Local engineering fixture · public cap photo · synthetic product
        identity · no merchant writes
      </p>
      <SharedPassport
        productId="synthetic-item-P002"
        dataEndpoint="/design-review-assets/classification/fixture"
      />
    </AuthProvider>
  );
}
