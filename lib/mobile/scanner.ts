/**
 * Mobile scan abstraction.
 * Camera barcode scanning can plug into handleScannedCode when available.
 * Today: manual entry + searchable fallback. Do not fake camera success.
 */

export type ScanSource = "manual" | "camera" | "search";

export type ScanResult = {
  code: string;
  source: ScanSource;
};

export type MobileScanner = {
  /** Resolve a raw code string into a ScanResult. */
  handleScannedCode: (code: string, source?: ScanSource) => ScanResult | null;
  /** Manual entry path — same as handleScannedCode with source=manual. */
  manualCodeEntry: (code: string) => ScanResult | null;
  /**
   * Camera scan entrypoint.
   * Returns null when camera scanning is not implemented in this environment.
   */
  scanCode: () => Promise<ScanResult | null>;
  cameraSupported: boolean;
};

export function createMobileScanner(): MobileScanner {
  const handleScannedCode = (code: string, source: ScanSource = "manual"): ScanResult | null => {
    const trimmed = code.trim();
    if (!trimmed) return null;
    return { code: trimmed, source };
  };

  return {
    handleScannedCode,
    manualCodeEntry: (code) => handleScannedCode(code, "manual"),
    scanCode: async () => null,
    cameraSupported: false,
  };
}
