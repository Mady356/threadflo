"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Barcode, Camera, CameraOff, Loader2, X } from "lucide-react";
import { buildProductScanPath, getProductScanTab } from "@/lib/product-labels";
import type { useOSStore } from "@/lib/os-store";
import { OSStoreContext, requestStoreLoad, storeReady } from "@/lib/os-store-provider";
import { resolveProductByCode } from "@/lib/product-search";
import { buildMasterSearchIndex, resolveMasterRecordByCode, type MasterSearchData, type MasterSearchResult } from "@/lib/master-search";
import { FUNCTION_KEYS } from "@/lib/function-access";
import { appRoleForPerson, getFunctionAccessForPerson } from "@/lib/person-layout";

type DetectedBarcode = { rawValue: string };
type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
};

type WindowWithBarcodeDetector = Window & {
  BarcodeDetector?: BarcodeDetectorConstructor & {
    getSupportedFormats?: () => Promise<string[]>;
  };
};

const requestedFormats = ["qr_code", "code_128", "code_39", "code_93", "ean_13", "ean_8", "upc_a", "upc_e"];

export function ProductCodeScannerDialog({
  open,
  onClose,
  onResolved,
  onScanValue,
  keepScanning = false,
  title = "Scan product label",
  manualPlaceholder = "Type product, barcode, or supplier item code",
  reviewOnly = false,
  renderPresentation,
}: {
  open: boolean;
  onClose: () => void;
  onResolved?: (result: MasterSearchResult) => void;
  onScanValue?: (value: string) => Promise<boolean>;
  keepScanning?: boolean;
  title?: string;
  manualPlaceholder?: string;
  /** Purchase can review an authorised match before adding it to a return. */
  reviewOnly?: boolean;
  renderPresentation?: (controls: {
    cameraArea: ReactNode; cameraIdle: boolean; startCamera: () => Promise<void>;
    status: string; manualCode: string;
    setManualCode: (value: string) => void; lookup: () => Promise<boolean>;
  }) => ReactNode;
}) {
  const router = useRouter();
  const store = useContext(OSStoreContext) as ReturnType<typeof useOSStore> | null;
  // Custom scanners resolve exact authorised identities through their own API.
  // Loading the global catalogue here would suspend and reset the active receipt.
  if (!store && !onScanValue) {
    if (typeof window === "undefined") throw new Error("Product lookup is client-only");
    requestStoreLoad(); throw storeReady;
  }
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);
  const detectorRef = useRef<InstanceType<BarcodeDetectorConstructor> | null>(null);
  const scanningRef = useRef(false);
  const cameraGeneration = useRef(0);
  const handlingRef = useRef(false);
  const lastCameraCode = useRef("");
  const scanCallback = useRef(onScanValue);
  scanCallback.current = onScanValue;
  const [scanCount, setScanCount] = useState(0);
  const [manualCode, setManualCode] = useState("");
  const [status, setStatus] = useState("Point the camera at a QR code or barcode label.");
  const [cameraState, setCameraState] = useState<"idle" | "starting" | "active" | "unsupported" | "error">("idle");

  const data = useMemo(() => ({
    jobs: store?.jobs || [],
    qcRecords: store?.qcRecords || [],
    saleLines: store?.saleLines || [],
    saleEntries: store?.saleEntries || [],
    interactions: store?.interactions || [],
    purchases: store?.purchases || [],
    purchaseLines: store?.purchaseLines || [],
  }), [store]);
  const masterData: MasterSearchData = useMemo(() => ({ products: store?.products || [], itemMasters: store?.itemMasters || [], productVersions: store?.productVersions || [], inventoryUnits: store?.inventoryUnits || [], parties: store?.parties || [], customerPassports: store?.customerPassports || [], purchases: store?.purchases || [], purchaseLines: store?.purchaseLines || [], jobs: store?.jobs || [], jobIssueSlips: store?.jobIssueSlips || [], locations: store?.locations || [], personProfiles: store?.personProfiles || [] }), [store?.products, store?.itemMasters, store?.productVersions, store?.inventoryUnits, store?.parties, store?.customerPassports, store?.purchases, store?.purchaseLines, store?.jobs, store?.jobIssueSlips, store?.locations, store?.personProfiles]);
  const person = store?.personForUser(store.activeUser.id);
  const permissionRecord = store?.entityAccess.find((entry) => entry.user_id === store.activeUser.id && entry.company_entity_id === store.activeEntityId);
  const functionAccess = useMemo(() => person ? getFunctionAccessForPerson(person, permissionRecord) : [], [permissionRecord, person]);
  const grants = useMemo(() => FUNCTION_KEYS.map((function_key) => ({ function_key, allowed: functionAccess.includes(function_key) })), [functionAccess]);
  const role = person ? appRoleForPerson(person) : "viewer";

  const stopCamera = useCallback(() => {
    cameraGeneration.current++;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    scanningRef.current = false;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    detectorRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const scanDataForProduct = (productId: string) => ({
    currentVersion: store?.getCurrentProductVersion(productId),
    ...data,
  });

  const pathForScanValue = (rawValue: string) => {
    const value = rawValue.trim();
    if (!value) return null;
    try {
      const url = new URL(value, window.location.origin);
      const match = url.pathname.match(/^\/products\/([^/?#]+)/);
      if (match) {
        const productId = decodeURIComponent(match[1]);
        const product = store?.products.find((item) => item.id === productId);
        if (!product) return null;
        const params = new URLSearchParams(url.search);
        if (!params.get("source")) params.set("source", "scan");
        if (!params.get("tab")) params.set("tab", getProductScanTab(product, scanDataForProduct(product.id)));
        return `${url.pathname}?${params.toString()}`;
      }
    } catch {
      // Not a URL; treat the scan as a product code.
    }
    const product = resolveProductByCode(store?.products || [], value);
    if (product) return buildProductScanPath(product, scanDataForProduct(product.id));
    return resolveMasterRecordByCode(masterData, value, role, grants)?.href || null;
  };

  const openScannedValue = async (rawValue: string) => {
    const value = rawValue.trim();
    if (handlingRef.current || !value) return false;
    handlingRef.current = true;
    try {
      if (scanCallback.current) {
        const added = await scanCallback.current(value);
        if (!added) { setStatus(`No item added for “${value}”. Check stock or search the catalogue.`); return false; }
        if (reviewOnly) {
          setStatus("Match found. Review the item before continuing.");
        } else if (keepScanning) {
          setScanCount((count) => count + 1);
          setStatus(`Added ${value}. Move the label away before scanning it again.`);
          setManualCode("");
          navigator.vibrate?.(60);
        } else { stopCamera(); onClose(); }
        return true;
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The scanned value could not be looked up.");
      return false;
    } finally {
      handlingRef.current = false;
    }
    const path = pathForScanValue(rawValue);
    if (!path) {
      setStatus(`No Product Passport or Item Master found for "${rawValue}".`);
      return false;
    }
    stopCamera();
    onClose();
    if (onResolved) {
      const idMatch = path.match(/^\/(?:products|inventory\/items)\/([^/?#]+)/);
      const record = resolveMasterRecordByCode(masterData, rawValue, role, grants) || (idMatch ? buildMasterSearchIndex(masterData, role, grants).find((entry) => entry.id === decodeURIComponent(idMatch[1])) : null);
      if (record) {
        onResolved(record);
        return true;
      }
    }
    router.push(path);
    return true;
  };

  const scanFrame = async () => {
    if (!open || !detectorRef.current || !videoRef.current || scanningRef.current) return;
    const video = videoRef.current;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      scanningRef.current = true;
      try {
        const results = await detectorRef.current.detect(video);
        const found = results.find((item) => item.rawValue);
        if (!found) lastCameraCode.current = "";
        if (found && (!(keepScanning || reviewOnly) || lastCameraCode.current !== found.rawValue)) {
          lastCameraCode.current = found.rawValue;
          if (await openScannedValue(found.rawValue) && !keepScanning && !reviewOnly) return;
        }
      } catch {
        setStatus("Camera is active, but this frame could not be read. Keep the label steady.");
      } finally {
        scanningRef.current = false;
      }
    }
    frameRef.current = requestAnimationFrame(scanFrame);
  };

  const startCamera = async () => {
    const generation = ++cameraGeneration.current;
    const browserWindow = window as WindowWithBarcodeDetector;
    if (!browserWindow.BarcodeDetector) {
      setCameraState("unsupported");
      setStatus("Camera scanning is not supported in this browser. Enter the product code manually below.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("unsupported");
      setStatus("Camera access is not available in this browser. Enter the product code manually below.");
      return;
    }
    setCameraState("starting");
    try {
      const supportedFormats = browserWindow.BarcodeDetector.getSupportedFormats ? await browserWindow.BarcodeDetector.getSupportedFormats() : requestedFormats;
      if (generation !== cameraGeneration.current) return;
      const formats = requestedFormats.filter((format) => supportedFormats.includes(format));
      detectorRef.current = new browserWindow.BarcodeDetector({ formats: formats.length ? formats : undefined });
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (generation !== cameraGeneration.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      if (generation !== cameraGeneration.current) return;
      setCameraState("active");
      setStatus("Scanning for QR code or barcode...");
      frameRef.current = requestAnimationFrame(scanFrame);
    } catch (error) {
      if (generation !== cameraGeneration.current) return;
      stopCamera();
      setCameraState("error");
      setStatus(error instanceof Error ? error.message : "Camera could not be started. Enter the product code manually below.");
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setCameraState("idle");
      setStatus("Point the camera at a QR code or barcode label.");
      setManualCode("");
      setScanCount(0);
      lastCameraCode.current = "";
    }
    return () => {
      if (!open) return;
      stopCamera();
    };
  }, [open, stopCamera]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        stopCamera();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open, stopCamera]);

  const renderCameraArea = () => {
    if (cameraState === "idle") {
      return (
        <div className="flex min-h-56 flex-col items-center justify-center gap-3 p-6 text-center text-white">
          <Camera size={32} />
          <p className="max-w-sm text-sm font-medium">Use the device camera to scan a product QR code or barcode.</p>
          <button
            type="button"
            onClick={startCamera}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-card px-4 text-sm font-medium text-ink"
          >
            <Camera size={16} />
            Start camera
          </button>
        </div>
      );
    }
    if (cameraState === "unsupported" || cameraState === "error") {
      return (
        <div className="flex min-h-56 flex-col items-center justify-center gap-3 p-6 text-center text-white">
          <CameraOff size={32} />
          <p className="max-w-sm text-sm font-medium">{status}</p>
        </div>
      );
    }
    return (
      <div className="relative min-h-56">
        <video ref={videoRef} className="h-72 w-full bg-ink object-cover" playsInline muted />
        {cameraState === "starting" && (
          <div className="absolute inset-0 grid place-items-center bg-ink/70 text-white">
            <div className="flex items-center gap-2 text-sm font-medium"><Loader2 className="animate-spin" size={18} />Starting camera...</div>
          </div>
        )}
        <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-white/75" />
      </div>
    );
  };

  if (!open) return null;
  if (renderPresentation) return renderPresentation({
    cameraArea: renderCameraArea(), cameraIdle: cameraState === "idle", startCamera, status, manualCode, setManualCode,
    lookup: () => openScannedValue(manualCode),
  });

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/35 p-4 md:items-center">
      <section role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-xl rounded-2xl bg-card p-4 shadow-soft ring-1 ring-border">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Product lookup</p>
            <h2 className="mt-1 text-xl font-semibold text-ink">{title}</h2>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-xl bg-surface text-ink ring-1 ring-border/70" aria-label="Close scanner">
            <X size={17} />
          </button>
        </div>

        <div className="mt-4 overflow-hidden rounded-xl bg-ink ring-1 ring-border">
          {renderCameraArea()}
        </div>

        <p role="status" className="mt-3 rounded-xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink">{keepScanning ? `${scanCount} added · ` : ""}{status}</p>

        <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto]">
          <label className="flex min-h-10 items-center gap-3 rounded-xl bg-surface px-3.5">
            <Barcode size={16} className="text-muted" />
            <input
              value={manualCode}
              onChange={(event) => setManualCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void openScannedValue(manualCode);
              }}
              placeholder={manualPlaceholder}
              className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70"
            />
          </label>
          <button type="button" onClick={() => void openScannedValue(manualCode)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-medium text-white">
            <Camera size={16} />
            {keepScanning ? "Add item" : "Open"}
          </button>
        </div>
      </section>
    </div>
  );
}
