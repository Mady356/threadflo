"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { type VoucherLine } from "@/lib/threadflo/voucher-config";
import { Alert, Button, Field } from "./ui";
import { Choices } from "./OperationFlow";
import {
  DECORATION,
  FABRICS,
  NECKLINES,
} from "@/lib/threadflo/photo-review";
import { suggestItemBusinessCode } from "@/lib/worker-item-details";
import { ClothingEnrichment } from "@/components/vision/ClothingEnrichment";
import {
  retainProductPhoto,
  uploadProductPhoto,
} from "@/lib/passport/photo-upload";
import {
  purchasePhotos,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";
import { useAuth } from "@/lib/auth";
import { PhotoAnalysisState } from "./purchase-entry/PhotoAnalysisState";
import {GuidedProductCamera} from '@/components/vision/GuidedProductCamera';
import {captureRole,isDesignDetail} from '@/lib/smart-capture/photo-purpose';
import type {CapturePurpose,PhotoQuality} from '@/lib/smart-capture/photo-quality';

/** Shared photo-first editor, used in-place over a purchase and standalone. */
export function ItemCapture({
  line,
  supplierId,
  draftId,
  onSaved,
  beforeUpload,
  onPhotoSaved,
}: {
  line?: VoucherLine;
  draftId?: string;
  supplierId?: string;
  onSaved: (line: VoucherLine) => void;
  beforeUpload?: () => Promise<void>;
  onPhotoSaved?: (lineId: string, row: PurchasePhoto) => void;
}) {
  const s = useOSStore(),
    files = useRef<HTMLInputElement>(null);
  const auth = useAuth();
  const [pendingPhoto, setPendingPhoto] = useState<PurchasePhoto>();
  const [uploading, setUploading] = useState(false);
  const [captureOpen,setCaptureOpen]=useState(false),[hasDetail,setHasDetail]=useState(false),[detailRetry,setDetailRetry]=useState(false);
  const savedMaster = useRef(""),
    selectedPhoto = useRef<PurchasePhoto>(),
    previewUrl = useRef("");
  const storeRef = useRef(s);
  storeRef.current = s;
  function showRetained(row: PurchasePhoto) {
    selectedPhoto.current = row;
    setPendingPhoto(row);
    if (row.asset) setPhoto(row.asset.url);
    else if (row.file) {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = URL.createObjectURL(row.file);
      setPhoto(previewUrl.current);
    }
  }
  function attached(row: PurchasePhoto) {
    if (selectedPhoto.current?.id !== row.id) return;
    selectedPhoto.current = row;
    setPhoto(row.asset!.url);
    setImageId(row.asset!.id);
    setProfileId(row.productPhoto!.profileId!);
    setJobId(row.productPhoto!.runId!);
    setAnalysis("queued");
    setPendingPhoto(undefined);
    if (savedMaster.current) {
      const current = storeRef.current.itemMasters.find(
        (i) => i.id === savedMaster.current,
      );
      if (current) {
        let notes: Record<string, unknown> = {};
        try {
          notes = JSON.parse(current.notes || "{}");
        } catch {}
        storeRef.current.updateItemMaster(current.id, {
          notes: JSON.stringify({
            ...notes,
            photo: row.asset!.url,
            clothingProfileId: row.productPhoto!.profileId,
            photoUploadId: row.id,
            photoScope: row.scope,
          }),
        });
      }
    }
    onPhotoSaved?.(lineId, row);
  }
  const identityKey = `threadflo:item-capture:${auth.user?.id || s.activeUser.id}:${s.businessGroup.id}:${s.activeEntityId}`;
  const [lineId] = useState(() => {
    if (line?.id) return line.id;
    try {
      const saved = sessionStorage.getItem(identityKey);
      if (saved && /^[0-9a-f-]{36}$/i.test(saved)) return saved;
      const id = crypto.randomUUID();
      sessionStorage.setItem(identityKey, id);
      return id;
    } catch {
      return crypto.randomUUID();
    }
  });
  const [profileId, setProfileId] = useState(
    String(line?.clothingProfileId || ""),
  );
  const target = {
    entity: s.activeEntityId,
    mode: "product" as const,
    targetType: line?.pid ? ("product" as const) : ("draft" as const),
    targetId: line?.pid || draftId || `item:${lineId}`,
    lineId,
  };
  const photoScope = draftId
    ? `${s.businessGroup.id}:${auth.user?.id || s.activeUser.id}:${target.entity}:${draftId}`
    : `item-capture:${auth.user?.id}:${s.businessGroup.id}:${target.entity}:${target.targetId}:${lineId}`;
  const supplierCode = String(line?.supplierCode || line?.code || "");
  const [name, setName] = useState(line?.name || ""),
    [stage, setStage] = useState("Finished goods"),
    [rate, setRate] = useState(String(line?.rate || 0)),
    [photo, setPhoto] = useState(line?.photo || ""),
    [category, setCategory] = useState(
      String(line?.visualType || line?.category || ""),
    ),
    [colour, setColour] = useState(String(line?.visualColorName || "")),
    [neckline, setNeckline] = useState(String(line?.visualCollar || "")),
    [decoration, setDecoration] = useState(
      String(line?.visualDecoration || ""),
    ),
    [fabric, setFabric] = useState(String(line?.visualFabric || "")),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [imageId, setImageId] = useState(String(line?.visualImageId || "")),
    [jobId, setJobId] = useState(String(line?.visualJobId || "")),
    [analysis, setAnalysis] = useState(String(line?.visualStatus || ""));
  useEffect(() => {
    let active = true;
    void purchasePhotos(photoScope)
      .then(async (rows) => {
        const details=rows.filter(r=>r.lineId===lineId&&isDesignDetail(r));
        if(active){setHasDetail(details.length>0);setDetailRetry(details.some(r=>r.status==='failed'));}
        for(const detail of details.filter(r=>r.status==='pending'))void sendDetail(detail);
        let latest = rows
          .filter((r) => r.target.mode === "product" && r.lineId === lineId&&!isDesignDetail(r))
          .sort((a, b) => b.createdAt - a.createdAt)[0];
        if (!latest || !active) return;
        showRetained(latest);
        if (latest.status === "pending") {
          setUploading(true);
          try {
            await beforeUpload?.();
            latest = await uploadProductPhoto(latest);
          } catch (e) {
            if (active) {
              setPendingPhoto(latest);
              setError(
                e instanceof Error
                  ? e.message
                  : "Photo attachment needs attention.",
              );
            }
            return;
          } finally {
            if (active) setUploading(false);
          }
        }
        if (!active) return;
        if (latest.productPhoto?.attached && latest.asset) {
          attached(latest);
        } else {
          setPendingPhoto(latest);
          setError(latest.error || "Retry the retained photo.");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
    // The durable identity, not parent callback identity, controls recovery.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoScope]);
  async function sendDetail(row:PurchasePhoto){
    try{await beforeUpload?.();await uploadProductPhoto(row);setDetailRetry(false);}
    catch{setDetailRetry(true);setError('Overview retained. The design detail is saved on device and needs upload retry.');}
  }
  async function retainGuided(file:File,purpose:CapturePurpose,quality:PhotoQuality){
    const row=await retainProductPhoto(file,target,{category:category||'unknown',role:captureRole(purpose),makeMain:false,capturePurpose:purpose,captureQuality:quality,replaceId:purpose==='overview'&&imageId?imageId:undefined},photoScope);
    if(purpose==='design_detail'){setHasDetail(true);void sendDetail(row);return;}
    showRetained(row);setUploading(true);
    void (async()=>{try{await beforeUpload?.();attached(await uploadProductPhoto(row));}catch(e){setError(e instanceof Error?e.message:'Saved on device. Upload needs retry.');}finally{setUploading(false);}})();
  }
  async function upload(file?: File) {
    if (uploading) return;
    setBusy(true);
    setUploading(true);
    setError("");
    try {
      const retained = file
        ? await retainProductPhoto(
            file,
            target,
            {
              category: category || "unknown",
              role: "overview",
              makeMain: false,
            },
            photoScope,
          )
        : pendingPhoto;
      if (!retained) throw Error("Choose a photo first.");
      showRetained(retained);
      setBusy(false);
      await beforeUpload?.();
      const saved = await uploadProductPhoto(retained);
      attached(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save photo");
    } finally {
      setBusy(false);
      setUploading(false);
    }
  }
  function save() {
    if (savedMaster.current || busy) return;
    setBusy(true);
    setError("");
    try {
      if (!s.businessNamingRule) throw Error('Load the business naming rules before creating an item.');
      const item = s.createItemMaster({
        item_name: name,
        supplier_id: supplierId || null,
        supplier_item_code: supplierCode || null,
        supplier_item_description: line?.name || name,
        category: category || "Uncategorised",
        colour,
        fabric,
        neck: neckline,
        embroidery: decoration,
        default_rate: Number(rate) || 0,
        sale_rate: Number(rate) || 0,
        default_unit: String(line?.unit || "pcs"),
        notes: JSON.stringify({
          inventoryStage: stage,
          photo: photo.startsWith("blob:") ? "" : photo,
          neckline,
          decoration,
          clothingProfileId: profileId,
          photoUploadId: selectedPhoto.current?.id,
          photoScope: selectedPhoto.current?.scope,
        }),
        inventory_class:
          stage === "Raw material"
            ? "raw"
            : stage === "Work in progress"
              ? "semi_finished"
              : "finished",
      });
      if (!item) throw Error("Could not create the item.");
      savedMaster.current = item.id;
      const supplier = s.parties.find((party) => party.id === supplierId);
      const businessCode = suggestItemBusinessCode({
        namingRule: s.businessNamingRule,
        item,
        supplier,
        existingCodes: [
          ...s.itemMasters.flatMap((existing) => [
            existing.business_item_code,
            existing.barcode,
          ]),
          ...s.products.flatMap((product) => [
            product.business_product_code,
            product.barcode_value,
            product.barcode,
          ]),
        ],
      });
      if (businessCode)
        s.updateItemMaster(item.id, { business_item_code: businessCode });
      if (!line?.id) {
        try {
          sessionStorage.removeItem(identityKey);
        } catch {
          /* Saved item identity remains in its profile. */
        }
      }
      onSaved({
        ...line,
        id: lineId,
        clothingProfileId: profileId,
        pid: line?.pid || "",
        name,
        code: businessCode || item.business_item_code || "",
        supplierCode,
        photo,
        photoUploadId: selectedPhoto.current?.id || line?.photoUploadId,
        visualUploadStatus: pendingPhoto ? "uploading" : "stored",
        itemMasterId: item.id,
        category: category || "Uncategorised",
        visualType: category || "Not identified",
        visualColorName: colour || "Not identified",
        visualCollar: neckline || "Not identified",
        visualDecoration: decoration || "Not identified",
        visualFabric: fabric || "Not identified",
        visualImageId: imageId,
        visualJobId: jobId,
        visualStatus: analysis || "",
        visualReview: line?.visualReview || "skipped",
        needsSetup: false,
        matchStatus: "added",
        highlight: true,
        qty: line?.qty || 0,
        rate: Number(rate) || 0,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save item");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="tf-stack tf-item-capture">
      {captureOpen?<GuidedProductCamera context={name||'Item photo'} offerDetail={!hasDetail} onClose={()=>setCaptureOpen(false)} onDone={()=>setCaptureOpen(false)} onRetain={retainGuided}/>:null}
      {detailRetry?<button type="button" onClick={()=>void purchasePhotos(photoScope).then(rows=>Promise.all(rows.filter(r=>r.lineId===lineId&&isDesignDetail(r)&&r.status!=='stored').map(sendDetail)))}>Retry retained design detail</button>:null}
      {error ? <Alert title={error} tone="urgent" /> : null}
      {photo ? (
        <div className="tf-capture-photo">
          <img src={photo} alt={name || "Item photo"} />
          <button className="tf-button" disabled={uploading} onClick={() => setCaptureOpen(true)}>
            Change photo
          </button>
        </div>
      ) : (
        <div className="tf-photo-slot">
          <Camera />
          <h2>Main photo</h2>
          <p className="tf-cap">
            A clear photo helps identify this item next time.
          </p>
          <Button
            variant="primary"
            onClick={() => {
              setCaptureOpen(true);
            }}
          >
            <Camera />
            Take photo
          </Button>
          <button
            className="tf-link"
            onClick={() => {
              setCaptureOpen(true);
            }}
          >
            <ImagePlus />
            Add photo
          </button>
        </div>
      )}
      <input
        className="tf-file"
        type="file"
        accept="image/*"
        ref={files}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = "";
        }}
      />
      {pendingPhoto ? (
        <>
          <p role="status">
            {uploading
              ? "Photo saved on device · uploading in background"
              : "Photo saved on device · upload needs retry"}
            . You can save this item now. Keep this browser’s data until upload
            finishes.
          </p>
          {!uploading ? (
            <Button onClick={() => void upload()}>Retry retained photo</Button>
          ) : null}
        </>
      ) : null}
      {profileId ? (
        <PhotoAnalysisState profileId={profileId} photo={photo} />
      ) : null}
      <div className="tf-fields">
        <Field
          label="Item name"
          value={name}
          onChange={(v) => setName(String(v))}
        />
        {supplierCode ? (
          <Field label="Supplier code" value={supplierCode} readOnly />
        ) : null}
        <Field label="Your item code" value="Generated when saved" readOnly />
        <Field
          label="Rate"
          value={rate}
          type="number"
          onChange={(v) => setRate(String(v))}
        />
      </div>
      <Choices
        label="Inventory stage"
        value={stage}
        options={["Raw material", "Work in progress", "Finished goods"]}
        onChange={setStage}
      />
      {photo ? (
        <p className="tf-cap">
          You can enter details now. Model suggestions appear separately below
          for your review; your choices are not overwritten.
        </p>
      ) : null}
      <Choices
        label="Product type"
        value={category}
        options={Array.from(new Set([category,...Object.values(s.businessNamingRule?.productLabels || {})].filter(Boolean)))}
        onChange={setCategory}
      />
      <Choices
        label="Colour"
        value={colour}
        options={Array.from(new Set([colour,...Object.values(s.businessNamingRule?.colourLabels || {})].filter(Boolean)))}
        onChange={setColour}
      />
      {category.toLowerCase() !== "saree" &&
      category.toLowerCase() !== "dupatta" ? (
        <Choices
          label="Neckline"
          value={neckline}
          options={NECKLINES}
          onChange={setNeckline}
        />
      ) : null}
      <Choices
        label="Decoration"
        value={decoration}
        options={DECORATION}
        onChange={setDecoration}
      />
      <Choices
        label="Fabric / trade label (entered text, not verified fibre)"
        value={fabric}
        options={FABRICS}
        onChange={setFabric}
      />
      <ClothingEnrichment
        target={target}
        name={name}
        profileId={profileId}
        onProfile={setProfileId}
        onPhoto={setPhoto}
        beforeUpload={beforeUpload}
      />
      <Button variant="primary" disabled={busy || !name.trim()} onClick={save}>
        {busy ? "Saving item…" : line ? "Save item and continue" : "Save item"}
      </Button>
    </div>
  );
}
