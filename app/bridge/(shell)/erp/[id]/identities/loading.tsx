export default function IdentityReviewLoading() {
  return <section aria-busy="true" aria-live="polite" role="status">
    <h1 className="br-title">Preview your existing records</h1>
    <p className="br-muted">Loading saved identity reviews…</p>
    <p className="br-subtle">This page does not wait for the local computer or Tally.</p>
  </section>;
}
