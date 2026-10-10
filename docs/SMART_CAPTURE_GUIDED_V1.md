# Smart Capture v1 (guided product photos)

This branch adds a **product-photo-only** reusable guided camera and local pixel-quality checks.

## Where it is wired
- Product Passport `ProductPhotoCapture`: **Guided camera** opens the shared camera.
- `GuidedProductCamera`: overview → review/retake → local retention → optional design close-up → continue.
- Existing `retainProductPhoto` and `uploadProductPhoto` remain the authority. Original File bytes are retained before asynchronous upload; preview measurements are never uploaded as the product photo.
- `lib/smart-capture/photo-quality.ts`: conservative low-light, clipped-highlights and detail-resolution messages.
- The existing **Choose file** path remains available unchanged.

## Not in scope yet
- Guided item capture in PurchaseCamera/ItemCapture/ClothingEnrichment: these still use their existing flows. The component is reusable but requires careful integration with Purchase's skip/next-line state machine and per-line outbox.
- Invoice capture and invoice OCR remain unchanged.
- No new fingerprint-worker capability, model or backend migration.
- No promise that a photo is perfectly sharp or color-calibrated: the checks are illustrative conservative measurements, not calibrated scores.
- Live on-device iOS/Android camera and optical stabilization checks are not verified.
- Photo quality does not block saving or posting.

## Developer verification to perform
1. `node --import tsx scripts/smart-capture-quality-tests.ts`
2. `npx tsc --noEmit`
3. `npm run build`
4. Mobile Safari and Android Chrome: camera permission/denial, front/back cameras, shutter, native device capture fallback, gallery, low-light and bright-white preview.
5. Open Passport → Add photo → Guided camera → Take → Review → Use photo → optional Detail → Done. Confirm two distinct assets and intended main-photo selection.
6. Disable network after capture. Confirm original bytes are retained and outbox can retry without duplicating the attachment.
7. Test replacement, existing role-specific photos, and no photo chosen.

This is a feature branch for review, not a deployed release.
