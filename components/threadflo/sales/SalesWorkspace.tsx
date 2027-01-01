"use client";
import {safeMoreReturn} from "@/lib/threadflo/more-stock";
import { SalesTransportEvidence } from "./SalesTransportEvidence";
import { EwayRow } from "../eway/EwayRow";
import {SalesCartSheet} from './SalesCartSheet';
import './sales-v2.css';
import {invoiceBalance} from '@/lib/threadflo/sales-finance';
import {checkoutStockDisplayKey} from '@/lib/threadflo/sales-checkout-stock-recovery';
import { gstStates } from "@/lib/tax/states";
import { saleTax } from "@/lib/tax/sales";
import { HomeHeader } from "../foundation";
import {accountingToday} from "@/lib/threadflo/accounting-date";
import {TallyFinancialStatus} from "./TallyFinancialStatus";
import {PiecePicker} from '../retail/PiecePicker';
import {type RetailCustomer} from '../retail/CustomerSignIn';
import {CustomerAccountPeek} from './CustomerAccountPeek';
import {salesAccountReturn} from '@/lib/threadflo/sales-account-navigation';
import {ContactPermission} from '../retail/ContactPermission';
import {SavedItems} from '../retail/SavedItems';
import {SavedVisits} from '../retail/SavedVisits';
import {stagePiece,type RetailPiece} from '@/lib/threadflo/retail-workflow';
import {sameSaleVariant, variantLabel} from '@/lib/threadflo/sales-variant';
import {bindReceiptPrice} from '@/lib/threadflo/sales-pricing';
import {loadSalePieces,loadSelectedSalePiece} from '@/lib/threadflo/sales-piece-source';
import {savedAutomaticPriceReview,savedExactPieceChanged} from '@/lib/threadflo/sales-resume-review';
import {customerSaleTarget,customerContinuationNeedsParking,customerContinuationContact,salesVisitRoute} from '@/lib/threadflo/sales-customer-continuation';
import {ShoppingBag,ChevronRight} from 'lucide-react';
import { SalesProductDetails } from './SalesProductDetails';
import { SaleGstHelp } from '../gst/SaleGstHelp';
import {useCatalogueProfiles} from '@/lib/smart-capture/use-catalogue-profiles';
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { orderCheckoutSourceId } from "@/lib/threadflo/order-checkout-presentation";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronLeft,
  ChevronDown,
  MoreHorizontal,
  ScanLine,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useAuth } from "@/lib/auth";
import { newSaleDocument } from '@/lib/threadflo/sales-new-document';
import { number, type VoucherLine } from "@/lib/threadflo/voucher-config";
import {
  retailVisitEvent,
  VISIT_OPTIONS,
  visitTotals,
  paymentAllocation,
  addSaleLine,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { Button, Sheet, Photo, Empty, TaskHeader, money } from "../ui";
import { SalesPieceScanner } from "./SalesPieceScanner";
import { SalesCatalogue } from "./SalesCatalogue";
import {SalesNavigator} from './SalesNavigator';
import {SalesSaleGuard, SalesNewAction} from './SalesSaleGuard';
import {localParkedDrafts,unconfirmedParkedDrafts} from '@/lib/threadflo/sales-drafts';
import { VoiceEntry } from "../voice/VoiceEntry";
import { HeardList } from "../voice/HeardList";
import { heardRows, quantityFor, type HeardRow } from "@/lib/voice/heard-list";
import { catalogueLine, channelItem, useSalesCatalogue, useSalesWorkspace, type CatalogueItem } from "./useSalesCatalogue";
import { LinkedSalesInvoiceDocument } from "./LinkedSalesInvoiceDocument";
import { useStoreCreditSource } from "./StoreCreditSource";
import { verifiedStoreCreditSettlement } from "@/lib/threadflo/sales-store-credit";
import { replacementExchangeFor } from "@/lib/threadflo/sales-exchange-display";
import { CheckoutInvoiceDocument, isStandardIssuedInvoice } from "./CheckoutInvoiceDocument";
import { OrderInvoiceDocument } from "./OrderInvoiceDocument";
import { orderInvoiceDocumentValues } from "@/lib/threadflo/sales-issued-display";
import { isMixedPieceInvoice } from "@/lib/threadflo/sales-issued-display";
import { InvoiceDetails, InvoiceDetailsFooter } from "./InvoiceDetails";
import { InvoicePreview, InvoicePreviewFooter, retailInvoicePreview } from "./InvoicePreview";
import { issuedOrderId, useIssuedOrderInvoice, IssuedOrderInvoiceFooter } from "./IssuedOrderInvoice";
import { InvoiceShare } from "./InvoiceShare";
import { IssuedServiceDocument, ServiceInvoiceRecord, serviceIssueDocument } from "./ServiceInvoiceRecord";
import { VisitContextEditor } from "./VisitContextEditor";
import { SalesCollection } from "./SalesCollection";
import { useSalesVisit } from "./useSalesVisit";
import "./sales.css";
import "../workflows.css";

// Screens after the catalogue load when they are first needed, so the first
// Sales open does not download them (docs/performance/v4-20261213/slow-4g-plan.md).
const SalesCheckout = dynamic(() => import("./SalesCheckout").then((m) => m.SalesCheckout));
const InvoiceReview = dynamic(() => import("./InvoiceReview").then((m) => m.InvoiceReview));
const InvoiceRegisterRecord = dynamic(() => import("./InvoiceRegisterRecord").then((m) => m.InvoiceRegisterRecord));
const IssuedInvoiceRecord = dynamic(() => import("./IssuedInvoiceRecord").then((m) => m.IssuedInvoiceRecord));
const InvoiceCollectionFooter = dynamic(() => import("./IssuedInvoiceRecord").then((m) => m.InvoiceCollectionFooter));
const RecordInvoicePayment = dynamic(() => import("./RecordInvoicePayment").then((m) => m.RecordInvoicePayment));
const PaymentReceipt = dynamic(() => import("./PaymentReceipt").then((m) => m.PaymentReceipt));
const SendPicks = dynamic(() => import("./Picks").then((m) => m.SendPicks));
const SalesCustomer = dynamic(() => import("./SalesCustomer").then((m) => m.SalesCustomer));
const CustomerProfile = dynamic(() => import("./CustomerProfile").then((m) => m.CustomerProfile));
/** Choosing a customer is often the first tap: fetch its code as soon as the catalogue is idle. */
const preloadCustomer = () => {
  void import("./SalesCustomer");
  void import("./CustomerProfile");
};
/** Fetch the checkout code once the cart has an item, so opening it does not wait. */
const preloadCheckout = () => {
  void import("./SalesCheckout");
  void import("./InvoiceReview");
};
// Both depend on the operational store; Record Sale itself does not.
const ProductCodeScannerDialog = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then((m) => m.ProductCodeScannerDialog),
);

export function SalesWorkspace({ ewayBill = false, voice = false }: { ewayBill?: boolean; voice?: boolean } = {}) {
  const workspace = useSalesWorkspace(),
    auth = useAuth(),
    query = useSearchParams(),
    [initial, setInitial] = useState<SalesVisit | null>(null);
  const navigation=useRouter(),entityContext=useRef(''),pendingRoute=useRef(''),initialCurrent=useRef<SalesVisit|null>(null);
  const wanted = query.get("visit"),
    exchange = query.get("exchange"),
    newId = useRef<string>();
  if (!newId.current) newId.current = crypto.randomUUID();
  useEffect(() => {
    if (!workspace.data || !auth.user)
      return;
    const data = workspace.data, userId = auth.user.id;
    if(pendingRoute.current&&wanted!==pendingRoute.current)return;
    pendingRoute.current='';
    const context=`${auth.user.businessId}:${userId}:${data.activeEntityId}`;
    const switched=Boolean(entityContext.current&&entityContext.current!==context);
    entityContext.current=context;
    const fresh=switched?crypto.randomUUID():null;
    if(fresh){pendingRoute.current=fresh;navigation.replace(`/sales?visit=${fresh}`);}
    const old=initialCurrent.current;
      if (!fresh && old && old.document.h.company_entity_id===data.activeEntityId && (!wanted || old.id === wanted)) return;
      const document = newSaleDocument(data, userId);
      document.id = fresh || wanted || newId.current!;
      document.h.draft_state='active';
      if(!fresh&&!wanted)try{const active=localStorage.getItem(`threadflo:sales:active:v1:${context}`);if(active&&/^[0-9a-f-]{36}$/i.test(active))document.id=active;}catch{/* An unavailable pointer never replaces an explicit route. */}
      document.h.tax_inclusive = true;
      if (exchange) document.h.return_source_visit_id = exchange;
      try{const key=`threadflo:retail:attach:${auth.user?.businessId}:${userId}:${document.id}`,raw=sessionStorage.getItem(key);if(raw){const pending=JSON.parse(raw);if(pending.entity===data.activeEntityId&&Date.now()-pending.at<300000){Object.assign(document.h,{party:pending.customer.id,customer_name:pending.customer.name,mobile:pending.customer.phone,customer_context:pending.customer.context,customer_verification_id:pending.customer.verificationId||'',customer_contact_permission:JSON.stringify(pending.customer.consent||{allowed:false,scope:'saved_items_and_visits',at:new Date().toISOString()})});}sessionStorage.removeItem(key);}}catch{/* The operator may select the customer again. */}
      const visit: SalesVisit = {
        id: document.id,
        revision: 0,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        operator: auth.user?.name || auth.user?.email || "Staff",
        document,
        context: { buyingFor: "", age: "", occasion: "", budget: "" },
        reactions: {},
        requests: [],
        filters: {
          query: "",
          category: "",
          occasion: "",
          liked: false,
          maxPrice: "",
        },
        view: "items",
        scroll: 0,
        payments: [],
        noPurchaseReason: "",
      };
      initialCurrent.current=visit;setInitial(visit);
  }, [workspace.data, wanted, auth.user, exchange, query, navigation]);
  useEffect(() => {
    if (initial && !wanted)
      window.history.replaceState(
        null,
        "",
        salesVisitRoute(initial.id, query.toString()),
      );
  }, [initial, wanted, query]);

  if (workspace.error)
    return (
      <Empty title="Could not load Sales">
        <p>{workspace.error}</p>
        <Button onClick={workspace.retry}>Retry</Button>
      </Empty>
    );
  if (!initial || !auth.user)
    return <Empty title="Loading your sales workspace…" />;
  return (
    <Workspace
      key={`${auth.user.businessId}:${auth.user.id}:${initial.document.h.company_entity_id}:${initial.id}`}
      initial={initial} ewayBill={ewayBill} voice={voice}
      scope={`${auth.user.businessId}:${auth.user.id}:${initial.document.h.company_entity_id}`}
    />
  );
}
function Workspace({ initial, scope, ewayBill, voice }: { initial: SalesVisit; scope: string; ewayBill: boolean; voice: boolean }) {
  const params = useSearchParams(),
    openedAction = useRef(false),
    handoverSent = useRef(false),
    returnToCollection = useRef(false),pieceScanIntent=useRef<string|null>(null);
  const [collection, setCollection] = useState<Record<string, number>>({});
  const [receiptId,setReceiptId]=useState<string|null>(params.get('receipt'));
  const workspace = useSalesWorkspace(),
    auth = useAuth(),
    router = useRouter(),
    state = useSalesVisit(initial, scope),
    { visit, record, update } = state;
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const activeClaimed=useRef('');
  const [saleGuard, setSaleGuard] = useState<{id?:string;name?:string;customer?:string;entity?:string}|null>(null),[guardBusy,setGuardBusy]=useState(false),[guardError,setGuardError]=useState('');
  const draftEntity = String(visit.document.h.company_entity_id || '');
  useEffect(()=>{
    if(!state.ready||state.accessDenied)return;
    const pointer=`threadflo:sales:active:v1:${scope}`;
    try{if(visit.status==='active')localStorage.setItem(pointer,visit.id);else if(localStorage.getItem(pointer)===visit.id)localStorage.removeItem(pointer);}catch{/* The server record and exact route remain available. */}
    if(visit.status==='active'&&!state.busy&&activeClaimed.current!==visit.id){activeClaimed.current=visit.id;if(visit.document.h.draft_state!=='active')update(v=>{v.document.h.draft_state='active';});}
  },[scope,state.ready,state.accessDenied,state.busy,visit.id,visit.status,visit.document.h.draft_state,update]);
  useEffect(() => {
    const controller = new AbortController();
    setDraftCount(null);
    const local=localParkedDrafts(scope,draftEntity,visit.id);
    void fetch(`/api/sales/drafts?${new URLSearchParams({entity:draftEntity,exists:'1',exclude:visit.id,retained:local.map(row=>row.id).join(',')})}`, {cache:'no-store',signal:controller.signal})
      .then(async response => {if(!response.ok)throw Error();return response.json();})
      .then(body => {if(!controller.signal.aborted)setDraftCount((Number.isSafeInteger(body.count)?body.count:body.hasDrafts?1:0)+unconfirmedParkedDrafts(local,body.retained||[]).length);})
      .catch(() => {/* Draft sales remains accessible through More if the lightweight lookup fails. */});
    return () => controller.abort();
  }, [draftEntity, visit.id,scope]);
  const resumeTarget=params.get('resumeDraft'),resumeName=params.get('resumeName')||'this customer',startNew=params.get('startNew')==='1';
  useEffect(()=>{
    if(state.ready&&!state.accessDenied&&resumeTarget&&/^[0-9a-f-]{36}$/i.test(resumeTarget)&&resumeTarget!==visit.id&&visit.status==='active'){
      if(visit.document.lines.length)setSaleGuard({id:resumeTarget,name:resumeName});else router.replace(`/sales?visit=${resumeTarget}`);
    }
    else if(state.ready&&!state.accessDenied&&startNew&&visit.status==='active'&&customerContinuationNeedsParking(visit)){
      try{setSaleGuard(customerSaleTarget(params.get('customer'),params.get('entity'),draftEntity)||{});}
      catch(error){setMessage((error as Error).message);}
    }
  },[state.ready,state.accessDenied,resumeTarget,resumeName,startNew,visit,params,draftEntity,router]);
  async function leaveForSale(target?:{id?:string;name?:string;customer?:string;entity?:string}) {
    if(state.busy||guardBusy)return;
    if(visit.document.lines.length&&!target){setSaleGuard({});setGuardError('');return;}
    setGuardBusy(true);setGuardError('');
    try {
      if(visit.status==='active')update(v=>{v.document.h.draft_state='parked';});
      if(!await state.resumeLater()){setGuardError('Your current sale could not be retained. Keep this screen open and retry.');return;}
      const next=new URLSearchParams({visit:target?.id||crypto.randomUUID()});
      if(target?.customer&&target.entity){next.set('customer',target.customer);next.set('entity',target.entity);}
      router.push(`/sales?${next}`);
    } finally {setGuardBusy(false);}
  }
  function closeSaleGuard(){if(!guardBusy){setSaleGuard(null);setGuardError('');if(resumeTarget||startNew)router.replace(`/sales?visit=${visit.id}`);}}
  const [cartOpen,setCartOpen]=useState(false),[checkoutOpen,setCheckoutOpen]=useState(false),[addedMessage,setAddedMessage]=useState('');
  const hasCartLines=visit.document.lines.length>0;
  useEffect(()=>{if(hasCartLines)preloadCheckout();},[hasCartLines]);
  useEffect(()=>{
    const idle=typeof window.requestIdleCallback==='function';
    const id=idle?window.requestIdleCallback(preloadCustomer,{timeout:4000}):window.setTimeout(preloadCustomer,1500);
    return()=>{if(idle)window.cancelIdleCallback(id);else window.clearTimeout(id);};
  },[]);
  const [quantityUpdated,setQuantityUpdated]=useState(false);
  const restoredCheckout=useRef(false);
  useEffect(()=>{if(!state.ready||visit.status!=='active'||restoredCheckout.current)return;restoredCheckout.current=true;if(params.get('checkout')==='1')setCheckoutOpen(true);else if(visit.view==='bill')setCartOpen(true);if(visit.view==='bill')update(v=>{v.view='items';});},[state.ready,visit.status,visit.view,params,update]);
  useEffect(()=>{if(!addedMessage)return;const timer=setTimeout(()=>setAddedMessage(''),2200);return()=>clearTimeout(timer);},[addedMessage]);
  const [reviewPayment,setReviewPayment]=useState(false);
  const [stockRecoveryDisplay,setStockRecoveryDisplay]=useState('');
  const [customerProfile,setCustomerProfile]=useState(false);
  // Picks (docs/integrations/picks-link.md): what she liked, sent as a page. A walk-in needs a name first.
  const wantPicks=useRef(false),[picksOpen,setPicksOpen]=useState(false),picksOn=workspace.data?.picks===true,liked=picksOn?Object.keys(visit.reactions).filter(id=>visit.reactions[id]==='like'):[];
  // Voice entry (docs/voice-entry.md): the speaking screen, then the list of what was heard with matching stock to tap.
  const [speaking, setSpeaking] = useState(''), [heard, setHeard] = useState<{ party: string | null; rows: HeardRow[] } | null>(null);
  const [sheet, setSheet] = useState<string | null>(null),
    [scan, setScan] = useState(false),
    [product, setProduct] = useState<CatalogueItem | null>(null),
    [variants, setVariants] = useState<{ master: string; items: CatalogueItem[] }>({ master: "", items: [] }),
    [message, setMessage] = useState(""),
    [handNow, setHandNow] = useState(true),
    [request, setRequest] = useState(""),
    [split, setSplit] = useState(false),
    [lineDraft, setLineDraft] = useState<VoucherLine | null>(null);
  const [pieceLineId,setPieceLineId]=useState<string|null>(null),[scannedPiece,setScannedPiece]=useState<RetailPiece>(),[resumeChanges,setResumeChanges]=useState<{id:string;changes:string[]}|null>(null);
  const [variantError,setVariantError]=useState(''),[variantLoading,setVariantLoading]=useState(false),[variantAttempt,setVariantAttempt]=useState(0);
  useEffect(()=>setReviewPayment(false),[sheet]);
  const sheetHistory = useRef(false);
  const productProfiles=useCatalogueProfiles(String(visit.document.h.company_entity_id),product?[product.product.id]:[]);
  const close = useCallback(() => setSheet(null), []),
    root = useRef<HTMLElement>(null),
    catalogue = useRef<HTMLDivElement>(null),
    [height, setHeight] = useState<number>();
  const [uploading, setUploading] = useState(false),
    [olderDue, setOlderDue] = useState<number | null>(null),
    [returnCredit, setReturnCredit] = useState(0);
  const totals = visitTotals(visit),
    issued = visit.status === "confirmed",
    readOnly = visit.status !== "active",
    loc = String(visit.document.h.godown),
    canOverride = ["owner", "admin", "manager"].includes(auth.user?.role || "");
  const previewTax = issued ? null : saleTax(visit.document);
  const recordedDue=record?invoiceBalance(record):0;
  const custodyId=String(visit.document.lines.find(line=>line.serviceOnly)?.sourceCustodyId||'');
  const issuedService = issued && Boolean(record) && visit.document.lines.length === 1 && Boolean(visit.document.lines[0].serviceOnly);
  const [invoicePanel, setInvoicePanel] = useState<{id: string; view: "invoice" | "history" | "details" | "preview"}>({id: "", view: "invoice"}),
    [sharedInvoiceId, setSharedInvoiceId] = useState<string | null>(null);
  const storeCredit = useStoreCreditSource(issued ? record : null, issued && !visit.exchange &&
    !visit.document.h.apply_return_credit && Boolean(visit.credits?.some(c => c.amount > 0)));
  const issuedOrderSource = useIssuedOrderInvoice(issued ? record : null);
  const invoiceHistory = invoicePanel.id === visit.id && invoicePanel.view === "history",
    invoiceDetails = invoicePanel.id === visit.id && invoicePanel.view === "details",
    invoicePreview = invoicePanel.id === visit.id && invoicePanel.view === "preview",
    retailPreview = Boolean(invoicePreview && record && retailInvoicePreview(record)),
    newlyIssued = issued && (params.get('issued')==='1'||['confirm','exchange'].includes(state.completedOperation?.action||'')),
    wholesaleRecord = issued && !issuedService && !newlyIssued && String(visit.document.h.sale_type).toLowerCase() === "wholesale";
  function leaveCheckout(){if(custodyId)router.push(`/sales/services?id=${custodyId}`);else{setCheckoutOpen(false);setCartOpen(true);}}
  const needsTaxReview = Boolean(previewTax?.issues.length && visit.document.lines.length);
  const checkoutBackgroundHidden = (checkoutOpen && !readOnly && !sheet && !pieceLineId && !scan && !customerProfile) || sheet==='product';
  const catalogueData = useSalesCatalogue(scope, String(visit.document.h.company_entity_id), loc, visit);
  const editLine = sheet?.startsWith("line:")
    ? lineDraft?.id === sheet.slice(5)
      ? lineDraft
      : null
    : null;
  // Variants share an Item Master; load them only when a sheet needs them.
  const lookupVariants = catalogueData.lookup;
  // A design and its colourways are one family; colourways are sold as themselves.
  const familyId = sheet === "product" ? (product?.line.colourways ? product.product.id : product?.line.designId) : undefined;
  const variantMaster = String(
    (sheet === "product" ? product?.line.itemMasterId : editLine?.itemMasterId) || (familyId ? `family:${familyId}` : ""),
  );
  useEffect(() => {
    if (!variantMaster) return;
    let live = true;
    setVariantLoading(true);setVariantError('');
    void lookupVariants(variantMaster.startsWith("family:") ? { family: variantMaster.slice(7) } : { master: variantMaster })
      .then((items) => { if (live) setVariants({ master: variantMaster, items }); })
      .catch(() => {if(live)setVariantError('Could not check other variants. The current selection is retained.');})
      .finally(()=>{if(live)setVariantLoading(false);});
    return () => { live = false; };
  }, [variantMaster, lookupVariants,variantAttempt]);
  const variantItems = variants.master === variantMaster ? variants.items : [];
  useEffect(() => {
    setLineDraft(
      sheet?.startsWith("line:")
        ? structuredClone(
            visit.document.lines.find((l) => l.id === sheet.slice(5)) || null,
          )
        : null,
    );
    // Stage one editor session; autosave updates must not overwrite unsaved typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet]);
  const creditApplied = visit.exchange
    ? Math.min(visit.exchange.value, totals.net)
    : visit.document.h.apply_return_credit
      ? Math.min(returnCredit, totals.net)
      : Math.min(totals.net,(visit.credits||[]).reduce((n,c)=>n+c.amount,0)+(visit.advanceAllocations||[]).reduce((n,a)=>n+a.amount,0));
  useEffect(() => {
    if (!state.ready || !visit.document.h.return_source_visit_id) return;
    let live = true;
    void fetch(
      `/api/sales/visits?id=${visit.document.h.return_source_visit_id}`,
    )
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error);
        if (!live) return;
        setReturnCredit(
          (b.credits || []).reduce(
            (n: number, c: { credit_remaining: number }) =>
              n + Number(c.credit_remaining),
            0,
          ),
        );
        if (!visit.document.h.party)
          update((v) => {
            v.document.h.party = b.customer_id || "";
            v.document.h.customer_name =
              b.document.document.h.customer_name || "";
            v.document.h.mobile = b.document.document.h.mobile || "";
          });
      })
      .catch((e) => {
        if (live) setMessage(e.message);
      });
    return () => {
      live = false;
    };
  }, [
    state.ready,
    visit.document.h.return_source_visit_id,
    visit.document.h.party,
    update,
  ]);
  const lineUpdate = (fn: (l: VoucherLine) => void) =>
    setLineDraft((old) => {
      if (!old) return old;
      const next = structuredClone(old);
      fn(next);
      return next;
    });
  const setH = (key: string, value: string | number | boolean) =>
    update((v) => {
      v.document.h[key] = value;
    });
  useEffect(() => {
    const measure = () =>
      setHeight(
        Math.max(
          250,
          (window.visualViewport?.height || window.innerHeight) -
            (root.current?.getBoundingClientRect().top || 0) -
            (document.querySelector('.tf-tabbar')?.getBoundingClientRect().height || 76),
        ),
      );
    measure();
    window.visualViewport?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    return () => {
      window.visualViewport?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);
  useEffect(() => {
    if (sheet && !sheetHistory.current) {
      window.history.pushState(
        { ...window.history.state, salesSheet: visit.id },
        "",
        window.location.href,
      );
      sheetHistory.current = true;
    } else if (!sheet && sheetHistory.current) {
      sheetHistory.current = false;
      window.history.back();
    }
  }, [sheet, visit.id]);
  useEffect(() => {
    const pop = () => {
      if (sheetHistory.current) {
        sheetHistory.current = false;
        setSheet(null);
      }
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const initialScroll = useRef(visit.scroll);
  if (!state.ready) initialScroll.current = visit.scroll;
  useEffect(() => {
    if (!state.ready) return;
    const top = initialScroll.current;
    requestAnimationFrame(() => {
      if (catalogue.current) catalogue.current.scrollTop = top;
    });
  }, [state.ready]);
  useEffect(() => {
    if (!visit.document.h.party) {
      setOlderDue(null);
      return;
    }
    let live = true;
    void fetch(`/api/sales/customer-balance?entity=${encodeURIComponent(String(visit.document.h.company_entity_id))}&customer=${encodeURIComponent(String(visit.document.h.party))}&exclude=${encodeURIComponent(visit.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (live && body)
          setOlderDue(Number(body.balance || 0));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [visit.document.h.party, visit.document.h.company_entity_id, visit.id]);
  function add(item: CatalogueItem, quantity = 1) {
    // The visit is still loading from the server; that load would replace this edit.
    if (!state.ready) {
      setMessage("Opening this visit… try again in a moment.");
      return;
    }
    try {
      if (item.line.priceKnown === false && !canOverride)
        throw Error("A manager must review the missing selling price. No item was added.");
      if (visit.document.h.sale_type === "Wholesale" && item.line.wholesaleRate == null && !canOverride)
        throw Error("Wholesale price is not set. A manager must approve the retail fallback.");
      if (new Set((item.variants||[]).map(v=>JSON.stringify([v.colour,v.size]))).size>1) {
        setProduct(item);setSheet('product');return;
      }
      const draft = structuredClone(visit);
      const p = item.product,
        line = catalogueLine(item),
        stock = item.stock,
        unique = Boolean(p.piece_serial || p.metadata?.piece_serial);
      if (
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        (unique && quantity > 1)
      )
        throw Error("Enter a valid quantity for this item.");
      if (
        draft.document.lines
          .filter((l) => sameSaleVariant(l,line))
          .reduce((n, l) => n + number(l.qty), 0) +
          quantity >
        stock.here
      )
        throw Error("No more available stock at this location.");
      const existingLineIds = new Set(draft.document.lines.map(existing => existing.id));
      const added = addSaleLine(draft, line, unique);
      added.qty = number(added.qty) + quantity - 1;
      update((v) => {
        v.document.lines = draft.document.lines;retailVisitEvent(v,'cart_added',p.id);
      });
      setMessage("");
      // Browsing stays interactive. Exact identity is selected explicitly in
      // the cart/checkout; adding merchandise is not a reservation or a sale.
      const selectedQuantity=number(added.qty);
      setQuantityUpdated(existingLineIds.has(added.id));
      setAddedMessage(`${line.name} · ${selectedQuantity} ${selectedQuantity===1?'piece':'pieces'}`);setSheet(null);
      return added.id;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not add item");
    }
  }
  async function changeChannel(channel: string) {
    if (channel === visit.document.h.sale_type) return;
    if (visit.document.lines.length && !window.confirm("Use the selected channel's presets for catalogue-priced items? Agreed invoice prices, Sales Order totals and line discounts will be retained.")) return;
    const fingerprint = JSON.stringify(visit.document.lines);
    try {
      const ids = Array.from(new Set(visit.document.lines.map((l) => l.pid).filter(Boolean))) as string[];
      const items: CatalogueItem[] = [];
      for (let i = 0; i < ids.length; i += 40) items.push(...await catalogueData.lookup({ ids: ids.slice(i, i + 40) }));
      if (ids.some((id) => !items.some((item) => item.product.id === id))) throw Error("Some items are unavailable. Reload the bill before repricing.");
      if (channel === "Wholesale" && !canOverride && items.some((item) => item.line.wholesaleRate == null)) throw Error("A wholesale price is missing. A manager must approve the retail fallback.");
      update((v) => {
        if (JSON.stringify(v.document.lines) !== fingerprint) return;
        v.document.h.sale_type = channel;
        if (channel === "Wholesale") v.context.occasion = "Wholesale stock";
        v.document.lines.forEach((line) => {
          const item = items.find((i) => i.product.id === line.pid);
          if (item && line.priceBinding==='catalogue' && !line.priceOverridden && !line.sourceSalesOrderId) {
            const priced = channelItem(item, channel);
            if(line.stockId)Object.assign(line,bindReceiptPrice({...line,pricingChannel:channel},{retailPreset:typeof line.presetRate==='number'?line.presetRate:null,wholesalePreset:priced.line.wholesaleRate}));
            else {line.rate=priced.line.rate;line.priceKnown=priced.line.priceKnown;line.priceOrigin=priced.line.priceOrigin;line.pricingChannel=channel;delete line.presetRate;}
          }
        });
      });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not reprice this bill. No channel change was saved."); }
  }
  async function refreshTaxProfiles() {
    try {
      const ids = [...new Set(visit.document.lines.map(line => line.pid).filter(Boolean))];
      const matches: CatalogueItem[] = [];
      for (let i = 0; i < ids.length; i += 40) matches.push(...await catalogueData.lookup({ ids: ids.slice(i, i + 40), taxDate: String(visit.document.h.date || "") }));
      const byId = new Map(matches.map(item => [item.product.id, item.line]));
      update(draft => {
        draft.document.h.gst_reviewed = true;
        draft.document.h.seller_gstin = workspace.data?.entities.find(e => e.id === draft.document.h.company_entity_id)?.gstin || "";
        for (const line of draft.document.lines) {
          const match = byId.get(line.pid);
          if (!match) continue;
          line.tax_profile = match.tax_profile;
          line.hsn = match.hsn;
          delete line.gst;
        }
      });
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not refresh tax profiles."); }
  }
  function showPayment() {
    setMessage("");
    if (issued) {
      state.clearCompletedOperation();
      setSheet("collect-payment");
    } else {
      // Entering checkout is not evidence of payment. Cash/UPI/etc. are
      // explicit staff choices, reviewed before the actual receipt is posted.
      setCartOpen(false);setSheet(null);setCheckoutOpen(true);
    }
  }
  async function selectCustomer(c:RetailCustomer){
    if(visit.document.h.party&&visit.document.h.party!==c.id){
      if(!(await state.resumeLater()))return;
      const next=crypto.randomUUID();
      try{sessionStorage.setItem(`threadflo:retail:attach:${auth.user?.businessId}:${auth.user?.id}:${next}`,JSON.stringify({entity:visit.document.h.company_entity_id,at:Date.now(),customer:c}));}
      catch{setMessage('Could not retain the new customer context. The previous visit is saved.');return;}
      router.push(`/sales?visit=${next}`);return;
    }
    update(v=>{Object.assign(v.document.h,{party:c.id,customer_name:c.name,mobile:c.phone,customer_context:c.context,customer_verification_id:c.verificationId||''});v.document.h.customer_contact_permission=JSON.stringify(c.consent||{allowed:false,scope:'saved_items_and_visits',at:new Date().toISOString()});});
    close();
    if(wantPicks.current){wantPicks.current=false;setPicksOpen(true);}
  }
  const attachedCustomer=useRef(''),customerContinuationVisit=useRef(visit);
  customerContinuationVisit.current=visit;
  useEffect(()=>{
    if(!state.ready||state.accessDenied||state.busy||state.uncertain||visit.status!=='active'||customerContinuationNeedsParking(visit)||!params.get('customer'))return;
    const controller=new AbortController();
    let target:ReturnType<typeof customerSaleTarget>;
    try{target=customerSaleTarget(params.get('customer'),params.get('entity'),draftEntity);}
    catch(error){setMessage((error as Error).message);return;}
    if(!target)return;
    const key=`${visit.id}:${target.entity}:${target.customer}`;
    if(attachedCustomer.current===key)return;
    void fetch(`/api/sales/customer-profile?${new URLSearchParams({entity:target.entity,customer:target.customer})}`,{cache:'no-store',signal:controller.signal})
      .then(async response=>{if(!response.ok)throw Error('The selected customer could not be opened. Select the customer before continuing.');return response.json();})
      .then(body=>{
        if(controller.signal.aborted)return;
        const contact=customerContinuationContact(body,target!.customer);
        if(customerContinuationVisit.current.id!==visit.id||customerContinuationNeedsParking(customerContinuationVisit.current))throw Error('The current sale changed. Select the customer explicitly; its items and receipts are unchanged.');
        attachedCustomer.current=key;
        update(v=>{if(customerContinuationNeedsParking(v))return;Object.assign(v.document.h,{party:contact.id,customer_name:contact.name,mobile:contact.phone,customer_context:'staff',customer_verification_id:'',customer_contact_permission:JSON.stringify({allowed:false,scope:'saved_items_and_visits',at:new Date().toISOString()})});});
        router.replace(`/sales?visit=${visit.id}`);
      }).catch(error=>{if(!controller.signal.aborted)setMessage((error as Error).message);});
    return()=>controller.abort();
  },[state.ready,state.accessDenied,state.busy,state.uncertain,visit,params,draftEntity,update,router]);
  async function resumeVisit(id:string){
    if(!(await state.resumeLater()))return;
    try{
      const r=await fetch(`/api/sales/visits?id=${id}`,{cache:'no-store'}),b=await r.json();if(!r.ok)throw Error(b.error||'Could not open visit.');
      if(b.customer_id!==visit.document.h.party||b.company_entity_id!==visit.document.h.company_entity_id)throw Error('This visit is outside the selected customer/store.');
      const changes:string[]=[];
      const snapshot=b.document as SalesVisit;
      if(String(snapshot.document.h.godown)!==loc)throw Error('This visit belongs to another stock location. Open it from that authorised location.');
      const products=new Map<string,CatalogueItem>(),ids=[...new Set(snapshot.document.lines.map(line=>line.pid).filter(Boolean))];
      for(let start=0;start<ids.length;start+=40){const fresh=await catalogueData.lookup({ids:ids.slice(start,start+40),taxDate:String(snapshot.document.h.date||'')});for(const item of fresh)products.set(item.product.id,item);}
      for(const l of snapshot.document.lines){
        const item=products.get(l.pid);
        // Exact own-order holds are intentionally absent from general free
        // stock. Validate their original identity instead of that preview.
        if(!l.stockId&&!l.sourceSalesOrderId&&!l.serviceOnly&&(!item||item.stock.here<number(l.qty)))changes.push(`${l.name}: availability changed.`);
        if(l.service&&(!l.readyDate||String(l.readyDate)<accountingToday()))changes.push(`${l.name}: review alteration readiness and collection date.`);
        let actual:RetailPiece|null=null;
        if(l.stockId){
          actual=await loadSelectedSalePiece(l,String(snapshot.document.h.company_entity_id),String(snapshot.document.h.godown));
          const other=snapshot.document.lines.filter(line=>line.id!==l.id&&line.stockId===l.stockId).reduce((sum,line)=>sum+number(line.qty),0);
          if(savedExactPieceChanged(l,actual,other))changes.push(`${l.name}: selected piece is unavailable or changed.`);
        }
        const price=savedAutomaticPriceReview(l,{piece:actual,catalogue:item?channelItem(item,l.pricingChannel||snapshot.document.h.sale_type).line:undefined});
        if(price.kind==='changed')changes.push(`${l.name}: current price is ${money(price.rate)}; saved price ${money(number(l.rate))}.`);
        else if(price.kind==='unverified')changes.push(`${l.name}: current selling preset needs review; the saved price has not been changed.`);
      }
      if(changes.length){setResumeChanges({id,changes});setSheet('resume');}else router.push(`/sales?visit=${id}`);
    }catch(e){setMessage(e instanceof Error?e.message:'Could not resume visit.');}
  }
  function resolvePiece(resolved:VoucherLine,target=pieceLineId){
    const original=visit.document.lines.find(l=>l.id===target);if(!original)return;
    update(v=>{const index=v.document.lines.findIndex(l=>l.id===original.id);if(index<0)return;v.document.lines[index]=resolved;if(resolved.pieceSerialized&&number(original.qty)>1){const rest:VoucherLine={...original,id:crypto.randomUUID(),qty:number(original.qty)-1};delete rest.stockId;delete rest.stockBarcode;delete rest.stockRevision;delete rest.pieceColour;delete rest.pieceSerialized;v.document.lines.splice(index+1,0,rest);}});
    setPieceLineId(null);setScannedPiece(undefined);
  }
  async function addScannedStock(productId:string,piece:RetailPiece,colour:string,signal:AbortSignal) {
    if(readOnly || !state.ready || state.uncertain)throw Error("Check the active draft before adding stock.");
    const [found]=await catalogueData.lookup({ids:[productId]});
    signal.throwIfAborted();
    if(!found)throw Error("This item is unavailable in the current catalogue.");
    const item=channelItem(found,visit.document.h.sale_type);
    if(item.line.priceKnown===false && !canOverride || visit.document.h.sale_type==="Wholesale" && item.line.wholesaleRate==null && !canOverride)
      throw Error("A manager must review the selling price.");
    await state.saveScannerChange(draft=>{
      const targetId=pieceScanIntent.current;
      const pending=targetId ? draft.document.lines.find(l=>l.id===targetId) :
        draft.document.lines.find(l=>l.pid===productId && !l.stockId && !l.sourceSalesOrderId && !l.reference && !l.service);
      if(targetId && (!pending || pending.pid!==productId))throw Error("The selected cart line changed.");
      const original=pending || catalogueLine(item);
      const resolved=stagePiece(original,piece,draft.document.lines.filter(l=>l.id!==original.id),colour);
      if(pending) {
        const index=draft.document.lines.indexOf(pending);
        draft.document.lines.splice(index,1,resolved);
        if(piece.serialized && number(original.qty)>1)draft.document.lines.splice(index+1,0,{...original,id:crypto.randomUUID(),qty:number(original.qty)-1,stockId:undefined,stockRevision:undefined,stockBarcode:undefined,pieceSerialized:undefined,pieceColour:undefined});
      } else addSaleLine(draft,resolved);
      retailVisitEvent(draft,"cart_added",productId);
    });
    pieceScanIntent.current=null;
  }
  // The pieces were chosen on the order. Changing them drops this unissued
  // draft and reopens the order's own piece list; nothing has been invoiced.
  async function chooseOrderPieces() {
    const order = orderCheckoutSourceId(visit);
    if (!order || state.busy || state.uncertain) return;
    if (await state.command("discard"))
      router.replace(`/sales/orders/fulfilment?id=${order}&entity=${String(visit.document.h.company_entity_id)}&choose=1`);
  }
  // Counter sale from an order: the customer is taking the pieces, so the
  // handover is recorded straight after the invoice. If it cannot be saved the
  // invoice stays "waiting for collection" and staff hand over from there.
  useEffect(() => {
    if (params.get("handover") !== "now" || !state.ready || !issued || !record || state.busy || state.uncertain || handoverSent.current) return;
    handoverSent.current = true;
    const order = issuedOrderId(record),
      lines = (record.lines || []).filter((l) => Number(l.quantity) - Number(l.handed) > 0).map((l) => ({ id: l.id, quantity: Number((Number(l.quantity) - Number(l.handed)).toFixed(3)) })),
      recipient = String(record.document.document.h.customer_name || "").trim();
    const done = () => router.replace(`/sales?visit=${visit.id}&issued=1`);
    if (!order || !lines.length || !recipient) return done();
    void state.command("handover", { lines, handover: { version: 1, method: "Collected at counter", recipient, orderId: order } }).then((saved) => {
      if (!saved) setMessage("The invoice is issued, but the handover was not saved. Record it from Hand over.");
      done();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, state.ready, issued, record, state.busy, state.uncertain]);
  async function action(kind: string, payload: Record<string, unknown> = {}) {
    if (await state.command(kind, payload)) {
      if(kind==='confirm'||kind==='exchange'){setCheckoutOpen(false);setCartOpen(false);router.replace(`/sales?visit=${visit.id}&issued=1${kind==='confirm'&&handNow&&orderCheckoutSourceId(visit)?'&handover=now':''}`);}
      setSheet(
        kind === "alteration_status" || (kind === "payment" && returnToCollection.current) ? "handover" : null,
      );
      returnToCollection.current = false;
      // Stock changed; refresh availability on the items shown.
      catalogueData.retry();
    }
  }
  useEffect(() => {
    if (!state.ready || !issued || openedAction.current) return;
    const requested = params.get("action");
    if (requested === "collection") {
      openedAction.current = true;
      if(custodyId)router.replace(`/sales/services?id=${custodyId}`);
      else setSheet("handover");
    } else if (requested === "payment") {
      openedAction.current = true;
      setSheet("collect-payment");
    }
  }, [params, state.ready, issued, record, recordedDue, custodyId, router]);
  const field = (
    label: string,
    value: string | number,
    change: (value: string) => void,
    type = "text",
    disabled = false,
  ) => (
    <label className="sv-field">
      {label}
      <input
        type={type}
        step={type === "number" ? "any" : undefined}
        disabled={disabled}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
  const gstStateField = (label: string, key: string) => <label className="sv-field">{label}
    <select value={String(visit.document.h[key] || "")} onChange={event => setH(key, event.target.value)}>
      <option value="">Select state</option>
      {Object.entries(gstStates).sort(([a], [b]) => a.localeCompare(b)).map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}
    </select>
  </label>;
  const chips = (
    label: string,
    values: readonly string[],
    value: string,
    change: (value: string) => void,
  ) => (
    <div className="sv-choice">
      <label>{label}</label>
      <div>
        {values.map((v) => (
          <button
            key={v}
            aria-pressed={v === value}
            disabled={readOnly}
            onClick={() => change(v)}
          >
            {v}
          </button>
        ))}
      </div>
    </div>
  );
  async function reference(file: File) {
    if (!editLine || uploading) return;
    const id = editLine.id;
    setUploading(true);
    try {
      if (!(await state.resumeLater()))
        throw Error("Save the draft before attaching a private reference");
      const data = new FormData();
      data.append("file", file);
      const r = await fetch(`/api/sales/media?visit=${visit.id}`, {
          method: "POST",
          body: data,
        }),
        b = await r.json();
      if (!r.ok || !b.url) throw Error(b.error || "Upload failed");
      setLineDraft((old) =>
        old?.id === id ? { ...old, reference: b.url } : old,
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }
  if (!state.ready) return <Empty title="Opening visit…" />;
  if(state.accessDenied)return <section className="sales-v2 sales-v2-drafts"><TaskHeader title="Sale unavailable" back="/sales"/><div className="sales-v2-drafts-body"><p role="alert">{state.error}</p><Button onClick={()=>router.push('/sales?visit='+crypto.randomUUID())}>Back to Sales</Button></div></section>;
  const receipt=record?.collections?.find(c=>c.event_id===receiptId);
  const accountReturn=salesAccountReturn(params.get('accountReturn'),String(record?.customer_id||visit.document.h.party||''),String(visit.document.h.company_entity_id),visit.id);
  // More record navigation (PR #33) opens invoices with ?return=; only More or invoice-index targets are honoured.
  const sourceReturn=params.get('return')||'', recordReturn=/^\/sales\/history(?:\?[^#]*)?$/.test(sourceReturn)?sourceReturn:safeMoreReturn(sourceReturn,'');
  if(receipt&&record)return <PaymentReceipt collection={receipt} visitId={record.id} source={record} onBack={()=>{
    if(accountReturn && params.get("receipt") === receiptId) router.push(accountReturn);
    else setReceiptId(null);
  }} onInvoice={()=>{
    setReceiptId(null);
    if(params.get("view") === "record") router.push("/sales/record-sale?visit=" + visit.id);
    else setInvoicePanel({id:visit.id,view:"invoice"});
  }}/>;
  if(issued&&record&&sheet==='collect-payment')return <RecordInvoicePayment
    key={`${scope}:${visit.id}`} record={record} scope={scope}
    location={workspace.data?.locations.find(location=>location.id===loc)?.name||''}
    canBackdate={['owner','admin'].includes(auth.user?.role||'')} busy={state.busy} error={state.error} uncertain={state.uncertain}
    permissionDenied={state.lastRejection?.action==='payment'&&[401,403].includes(state.lastRejection.status)} checkedAbsent={state.reconciliation==='not_found'}
    completedOperation={state.completedOperation}
    accountContext={Boolean(accountReturn)}
    onBack={()=>{if(accountReturn)router.push(accountReturn);else setSheet(returnToCollection.current?'handover':null);}}
    onInvoice={()=>{setSheet(null);setInvoicePanel({id:visit.id,view:'invoice'});}}
    onHistory={()=>{setSheet(null);setInvoicePanel({id:visit.id,view:'history'});}}
    onConfirm={payload=>state.command('payment',payload)} onReconcile={state.reconcile} onRetry={state.retry}/>;
  if (issued && record && issuedOrderSource.data && params.get("fromOrder") === issuedOrderSource.orderId &&
      !sheet && !state.uncertain && !state.error && !params.get("context")) {
    const values = orderInvoiceDocumentValues(record, issuedOrderSource.data);
    if (values) return <OrderInvoiceDocument key={record.id} record={record} values={values}
      onBack={() => router.push(`/sales/orders/fulfilment?id=${issuedOrderSource.orderId}&entity=${issuedOrderSource.entity}&view=progress`)} />;
  }
  if (issued && record && !accountReturn && !sheet && !params.get("view") && !invoiceDetails && !invoiceHistory && !invoicePreview &&
      !state.error && !state.uncertain && !record.returned && !record.adjusted && !record.amountCorrections?.length && !issuedOrderId(record)) {
    const exchange = params.get("context") === "exchange" ? replacementExchangeFor(record) : undefined;
    const credit = newlyIssued && !params.get("context") ? verifiedStoreCreditSettlement(record, storeCredit.history) : null;
    const exchangeBalances = exchange?.returnDocument && recordedDue === 0 &&
      Math.round(exchange.returnDocument.amount * 100) + exchange.payments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) === Math.round(record.total * 100);
    if ((exchangeBalances && record.exchangeLinksNext == null && record.exchangeLinks?.length === 1) || credit) {
      return <LinkedSalesInvoiceDocument record={record} exchange={exchange} credit={credit} source={storeCredit}
        issuer={workspace.data?.entities.find(entity => entity.id === visit.document.h.company_entity_id)?.name || "Issuer not recorded"}
        onPreview={() => setInvoicePanel({id:visit.id,view:"preview"})}
        onBack={() => router.push(exchange ? "/sales?visit=" + exchange.originalVisitId + "&context=exchange" : recordReturn || "/sales/history")}/>;
    }
  }
  if (newlyIssued && issuedService && record && !accountReturn && !sheet && !params.get("context") && !params.get("view") &&
      !invoiceDetails && !invoiceHistory && !invoicePreview && !state.error && !state.uncertain) {
    const values = serviceIssueDocument(record);
    if (values) return <IssuedServiceDocument record={record} values={values}
      issuer={workspace.data?.entities.find(entity => entity.id === visit.document.h.company_entity_id)?.name || "Issuer not recorded"}
      onPreview={() => setInvoicePanel({id:visit.id,view:"preview"})}
      onDone={() => router.replace("/sales?visit=" + visit.id + "&view=service-record")} />;
  }
  if (newlyIssued && record && !accountReturn && !sheet && !params.get("context") && !params.get("view") &&
      !invoiceDetails && !invoiceHistory && !invoicePreview && !state.error && !state.uncertain &&
      !stockRecoveryDisplay && !issuedOrderId(record) && isStandardIssuedInvoice(record)) {
    return <CheckoutInvoiceDocument key={record.id} record={record}
      issuer={workspace.data?.entities.find(entity => entity.id === visit.document.h.company_entity_id)?.name || ""}
      location={workspace.data?.locations.find(place => place.id === loc)?.name || ""}
      onPreview={() => setInvoicePanel({id:visit.id,view:"preview"})}
      onBack={() => router.push(recordReturn || "/sales/history")} />;
  }
  if (issued && record && params.get("context") === "correction" && !accountReturn &&
      !params.get("view") && !sheet && !invoiceHistory && !invoiceDetails && !invoicePreview &&
      !state.error && !state.uncertain && !stockRecoveryDisplay && !issuedOrderId(record) &&
      !record.amountCorrections?.length && visit.document.h.sale_type === "Retail" &&
      recordedDue === 0 && isStandardIssuedInvoice(record)) {
    return <InvoiceRegisterRecord record={record} correctionEntry
      onBack={() => router.push(recordReturn || "/sales/history")} onCollect={showPayment}
      onReceipt={setReceiptId} onInvoice={() => setInvoicePanel({id:visit.id,view:"details"})}/>;
  }
  const mixedAccountRecord = accountReturn && issued && record && isMixedPieceInvoice(record) &&
    !params.get("context") && !params.get("view") && !params.get("receipt") && !sheet && !invoiceDetails && !invoiceHistory &&
    !state.uncertain && !state.error;
  if (mixedAccountRecord && record && accountReturn) {
    return <InvoiceRegisterRecord record={record} accountReturn={accountReturn} originalDocument={invoicePreview}
      onBack={() => invoicePreview ? setInvoicePanel({id:visit.id,view:"invoice"}) : router.push(accountReturn)}
      onReceipt={setReceiptId} onCollect={showPayment} onInvoice={() => setInvoicePanel({id:visit.id,view:"preview"})}
      onActions={() => router.push("/sales?" + new URLSearchParams({visit:visit.id,accountReturn,view:"actions"}))}/>;
  }
  if (issued && record && params.get("view") === "record" && !sheet && !invoiceHistory && !state.uncertain && !state.error) {
    const register = "/sales/history?issued=1&from=more";
    return <InvoiceRegisterRecord record={record} onBack={() => router.push(register)} onReceipt={setReceiptId}
      onCollect={showPayment} onInvoice={() => router.push("/sales/record-sale?visit=" + visit.id + "&return=" + encodeURIComponent(register))}/>;
  }
  const customerControl=<div className="sv-context wf-sales-context"><button className="sv-customer" disabled={readOnly} onClick={()=>{if(visit.document.h.party)setCustomerProfile(true);else setSheet('customer');}}><img src="/approved/icons/sales-customer.svg" width="17" height="17" alt=""/><strong>{String(visit.document.h.customer_name||'Walk-in')}</strong><img src="/approved/icons/sales-customer-chevron.svg" width="16" height="16" alt=""/></button>{!issued&&draftCount!==null&&draftCount>0?<Button variant="contextual" className="sales-v2-drafts-button" disabled={state.busy} onClick={async()=>{if(await state.resumeLater())router.push(`/sales/drafts?fromVisit=${visit.id}`);}}>Draft Sales ({draftCount})</Button>:null}</div>;
  return (
    <section className={`sv-workspace sales-v2${issuedService ? " sales-v2-issued-service" : issued ? " sales-v2-issued-record" : ""}${invoiceDetails ? " sales-v2-invoice-detail-view" : ""}${invoicePreview ? " sales-v2-invoice-preview-view" : ""}${retailPreview ? " sales-v2-retail-preview-view" : ""}`} ref={root} style={issued ? undefined : { height }} inert={checkoutBackgroundHidden ? true : undefined}>
      {issued ? <TaskHeader title={invoicePreview && !retailPreview ? "Invoice preview" : invoiceDetails ? "Invoice details" : invoiceHistory ? "Payment history" : "Invoice"} back={accountReturn || recordReturn || "/sales/history"} onBack={invoiceHistory || invoiceDetails || invoicePreview ? () => setInvoicePanel({id: visit.id, view: "invoice"}) : undefined} backLabel={invoiceHistory || invoiceDetails || invoicePreview ? "Back to invoice" : "Back"} backIcon={invoicePreview && !retailPreview || invoiceDetails || wholesaleRecord ? "invoice-wholesale" : issuedService ? "people" : "invoice"}/> : visit.view==='items'?<><HomeHeader title="Sales" action={<SalesNewAction busy={state.busy||guardBusy} onClick={()=>void leaveForSale()}/>}/><SalesNavigator active="sell" sellHref={`/sales?visit=${visit.id}`} onOrders={async()=>{if(await state.resumeLater())router.push(`/sales/orders?fromVisit=${visit.id}`);}}/></>:<header className="sv-header"><button className="sv-icon" aria-label="Back to inventory" onClick={()=>update(v=>{v.view='items';})}><ChevronLeft/></button><h1>Cart</h1><button className="sv-icon" aria-label="Visit options" onClick={()=>setSheet('options')}><MoreHorizontal/></button></header>}
      {!issued&&visit.view==='bill'?customerControl:null}
      {!issued && visit.document.h.irp_reason && <p role="status" className="sv-notice">{String(visit.document.h.irp_reason)} Draft retained for Accounts. <SaleGstHelp sale={visit.id} turnover={visit.document.h.irp_status === "review"} keep={state.resumeLater}/></p>}
      {(state.error || message) && (
        <div className="sv-notice" role="status">
          {state.error || message}
          {message && <button onClick={() => setMessage("")}>Dismiss</button>}
          {state.uncertain && (
            <>
              <Button onClick={() => void state.reconcile()}>
                Check saved result
              </Button>
              <Button onClick={() => void state.retry()}>
                Retry same operation
              </Button>
            </>
          )}
          {state.error && !state.uncertain && (
            <Button onClick={() => window.location.reload()}>
              Reload saved visit
            </Button>
          )}
        </div>
      )}
      <div
        className={`sv-columns ${issued ? "sv-issued" : ""}`}
        data-view={readOnly ? "bill" : "items"}
      >
        {!readOnly && (
          <div
            className="sv-catalog-scroll"
            ref={catalogue}
            onScroll={(e) => {
              const top = e.currentTarget.scrollTop;
              if (Math.abs(top - visit.scroll) > 80)
                update((v) => {
                  v.scroll = top;
                });
            }}
          >
            <SalesCatalogue
              catalogue={catalogueData}
              ready={state.ready}
              entity={String(visit.document.h.company_entity_id)}
              locationName={workspace.data?.locations.find((l) => l.id === loc)?.name || ""}
              visit={visit}
              update={update}
              add={add}
              hearts={picksOn}
              details={(p) => {
                update(v=>retailVisitEvent(v,'viewed',p.product.id));
                setProduct(p);
                setSheet("product");
              }}
              customerControl={<>{customerControl}{!issued&&state.ready&&visit.document.h.party?<CustomerAccountPeek key={`${scope}:${visit.document.h.party}`} entity={String(visit.document.h.company_entity_id)} customer={String(visit.document.h.party)} disabled={state.busy||state.uncertain||guardBusy} onOpen={()=>void (async()=>{if(await state.resumeLater())router.push(`/more/customers/${visit.document.h.party}/account?${new URLSearchParams({entity:String(visit.document.h.company_entity_id),sale:visit.id,entry:visit.document.lines.length?'sale':'empty-sale'})}`);})()}/>:null}</>}
              filters={() => setSheet("filters")}
              scan={()=>{pieceScanIntent.current=null;setScan(true);}}
              speak={voice&&!readOnly&&state.ready?()=>setSpeaking(crypto.randomUUID()):undefined}
              request={() => {
                setRequest(
                  [
                    visit.filters.query,
                    visit.filters.category,
                    visit.filters.occasion,
                    visit.filters.maxPrice
                      ? `Under ₹${visit.filters.maxPrice}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                );
                setSheet("request");
              }}
            />
          </div>
        )}
        <div className="sv-bill-scroll">
          {invoicePreview && record ? <InvoicePreview record={record} issuer={workspace.data?.entities.find(entity=>entity.id===visit.document.h.company_entity_id)?.name||''} location={workspace.data?.locations.find(location=>location.id===loc)?.name||''}/> : invoiceDetails && record ? <InvoiceDetails record={record} location={workspace.data?.locations.find(location=>location.id===loc)?.name||''} onPreview={()=>setInvoicePanel({id:visit.id,view:'preview'})}/> : issuedService && record ? <ServiceInvoiceRecord record={record} issuer={workspace.data?.entities.find(entity=>entity.id===visit.document.h.company_entity_id)?.name||''} location={workspace.data?.locations.find(location=>location.id===loc)?.name||''} collect={showPayment} tax={()=>setSheet('tax')}/> : issued && record ? <IssuedInvoiceRecord
            storeCredit={storeCredit}
            orderSource={issuedOrderSource}
            postIssue={newlyIssued}
            stockRecoveryContext={Boolean(stockRecoveryDisplay)&&stockRecoveryDisplay===checkoutStockDisplayKey(record.document)}
            actionContext={['return','exchange','correction'].includes(params.get('context')||'')?params.get('context') as 'return'|'exchange'|'correction':undefined}
            onReceipt={setReceiptId}
            record={record}
            issuer={workspace.data?.entities.find(entity=>entity.id===visit.document.h.company_entity_id)?.name||''}
            location={workspace.data?.locations.find(location=>location.id===loc)?.name||''}
            history={invoiceHistory}
            showHistory={() => setInvoicePanel({id: visit.id, view: "history"})}
            details={() => setInvoicePanel({id: visit.id, view: "details"})}
            share={() => setSharedInvoiceId(visit.id)}
          />:null}
          {ewayBill && issued && !issuedService && !invoiceHistory && !invoiceDetails && !invoicePreview && !params.get('context') && visit.document.h.supply_mode === 'delivery' && <EwayRow id={visit.id} status={visit.document.h.eway_status}/>}
          {issued && !newlyIssued && !issuedService && !invoiceHistory && !invoiceDetails && !invoicePreview && !['return','exchange','correction'].includes(params.get('context')||'') && (
            <details className="sales-v2-invoice-actions"><summary>Invoice actions</summary><div className="sv-issued-actions">
              {custodyId?<Link className="wf-text-action" href={`/sales/services?id=${custodyId}`}>Customer garment ›</Link>:<><Link className="wf-text-action" href={params.get('context')==='return'?`/sales/sales-returns?visit=${visit.id}`:`/sales?visit=${visit.id}&context=return`}>Return goods ›</Link>
              <Link className="wf-text-action" href={params.get('context')==='exchange'?`/sales/sales-returns?visit=${visit.id}&mode=exchange`:`/sales?visit=${visit.id}&context=exchange`}>Exchange item ›</Link></>}
              <Link className="wf-text-action" href={params.get('context')==='correction'?`/sales/corrections?visit=${visit.id}`:`/sales?visit=${visit.id}&context=correction`}>Correct amount ›</Link>
              {record&&['owner','admin'].includes(auth.user?.role||'')?<TallyFinancialStatus visitId={record.id} revision={record.revision}/>:null}
              <details className="wf-invoice-other"><summary>Other: Record payment · Collection · Details ›</summary>
              <Button onClick={()=>setInvoicePanel({id:visit.id,view:"details"})}>Details</Button>
              {recordedDue > 0 && (
                <Button
                  disabled={
                    state.busy ||
                    recordedDue <= 0
                  }
                  onClick={showPayment}
                >
                  Collect remaining payment
                </Button>
              )}
              {!record?.fulfilled && (
                <Button onClick={() => custodyId?router.push(`/sales/services?id=${custodyId}`):setSheet("handover")}>
                  Record collection
                </Button>
              )}
              <Link
                className="tf-button"
                href={`/print/sales-visit/${visit.id}`}
              >
                View / print invoice
              </Link>
              <PrintDocumentButton source="sale" id={visit.id} />
              <Link
                className="tf-button"
                href={`/sales/sales-returns?visit=${visit.id}`}
              >
                Return
              </Link>
              <Button
                onClick={() =>
                  router.push(`/sales/record-sale?visit=${crypto.randomUUID()}`)
                }
              >
                New sale
              </Button>
              <details>
                <summary>Receipts & activity</summary>
                {record?.receipts?.map((p) => (
                  <p key={p.id}>
                    {p.mode} · {money(p.amount)} ·{" "}
                    {p.status.replaceAll("_", " ")}
                  </p>
                ))}
                {record?.events
                  ?.filter((e) => e.kind !== "save")
                  .map((e, i) => (
                    <p key={i}>
                      {e.kind.replaceAll("_", " ")} ·{" "}
                      {new Date(e.created_at).toLocaleString()}
                    </p>
                  ))}
              </details>
              </details>
            </div></details>
          )}
        </div>
      </div>
      {invoicePreview && record ? <InvoicePreviewFooter record={record} share={()=>setSharedInvoiceId(visit.id)}/> : invoiceDetails && record ? <InvoiceDetailsFooter record={record}/> : issued && record && issuedOrderId(record) ? <IssuedOrderInvoiceFooter record={record} source={issuedOrderSource} share={()=>setSharedInvoiceId(visit.id)}/> : wholesaleRecord && record ? <InvoiceCollectionFooter record={record} history={invoiceHistory} collect={showPayment} share={()=>setSharedInvoiceId(visit.id)} invoice={()=>setInvoicePanel({id:visit.id,view:'invoice'})} receipt={setReceiptId} busy={state.busy}/>:null}
      {issued&&record?<InvoiceShare record={record} accountContext={Boolean(accountReturn)} onDone={setMessage} serviceOnly={issuedService} hideFooter={wholesaleRecord || invoiceDetails || invoicePreview || Boolean(issuedOrderId(record))} onPreview={()=>setInvoicePanel({id:visit.id,view:'preview'})} open={issuedService ? undefined : sharedInvoiceId === visit.id} onOpenChange={issuedService ? undefined : open => setSharedInvoiceId(open ? visit.id : null)}/>:null}
      {saleGuard?<SalesSaleGuard visit={visit} location={workspace.data?.locations.find(place=>place.id===loc)?.name||''} resumeName={saleGuard.name} busy={guardBusy} error={guardError} close={closeSaleGuard} confirm={()=>void leaveForSale(saleGuard)}/>:null}
      {customerProfile&&visit.document.h.party?<CustomerProfile entity={String(visit.document.h.company_entity_id)} customer={String(visit.document.h.party)} onClose={()=>setCustomerProfile(false)} onUpdated={contact=>{if(!issued)update(visit=>{visit.document.h.customer_name=contact.name;visit.document.h.mobile=contact.phone;});}}/>:null}
      {addedMessage?<div className="sales-v2-added" role="status" aria-live="polite" data-figma-node="2459:8349"><span className="sales-v2-added-check"><img src="/approved/icons/sales-cart-check.svg" width="20" height="20" alt=""/></span><div><strong>{quantityUpdated?'Quantity updated':'Added to cart'}</strong><small>{addedMessage}</small><button type="button" onClick={()=>setAddedMessage('')}>Keep browsing</button></div><Button disabled={state.busy} onClick={()=>{setAddedMessage('');setCartOpen(true);}}>View cart ›</Button></div>:null}
      {!readOnly&&visit.document.lines.length?<footer className="sv-footer"><Button variant="primary" disabled={state.busy} onClick={()=>setCartOpen(true)}>{visit.document.lines.reduce((sum,line)=>sum+number(line.qty),0)} pcs · View cart · {money(totals.net)}</Button></footer>:!readOnly&&liked.length?<footer className="sv-footer"><Button variant="primary" disabled={state.busy||!state.ready} onClick={()=>{if(visit.document.h.party)setPicksOpen(true);else{wantPicks.current=true;setSheet('customer');}}}>{liked.length} liked · Send picks</Button></footer>:null}
      {picksOpen&&!readOnly&&visit.document.h.party?<SendPicks entity={String(visit.document.h.company_entity_id)} location={loc} customer={{id:String(visit.document.h.party),name:String(visit.document.h.customer_name||'Customer'),phone:String(visit.document.h.mobile||'')}} liked={liked} onClose={()=>setPicksOpen(false)} onRemove={id=>update(v=>{delete v.reactions[id];retailVisitEvent(v,'unsaved',id);})} onSent={()=>update(v=>{for(const id of Object.keys(v.reactions))if(v.reactions[id]==='like')delete v.reactions[id];})}/>:null}
      {cartOpen&&!readOnly?<SalesCartSheet visit={visit} busy={state.busy} update={update} onClose={()=>{setCartOpen(false);if(visit.view==='bill')update(v=>{v.view='items';});}} onCheckout={showPayment} onPiece={id=>{setCartOpen(false);setScannedPiece(undefined);setPieceLineId(id);}} onOrder={async()=>{if(await state.resumeLater())router.push(`/sales/orders?new=1&fromVisit=${visit.id}`);}} onCustom={async()=>{if(await state.resumeLater())router.push(`/sales/orders?new=1&fromVisit=${visit.id}&custom=1`);}}/>:null}
      {checkoutOpen&&!readOnly?<SalesCheckout onStockReviewed={setStockRecoveryDisplay} visit={visit} busy={state.busy} location={workspace.data?.locations.find(location=>location.id===loc)?.name||''} locations={(workspace.data?.locations||[]).filter(l=>l.company_entity_id===visit.document.h.company_entity_id).map(l=>({id:l.id,name:l.name}))} credit={creditApplied} needsTaxReview={needsTaxReview} error={state.error||message} uncertain={state.uncertain} pendingAction={state.pendingAction} reconciliation={state.reconciliation} confirmationRejected={state.lastAttemptRejected} update={update} onBack={leaveCheckout} onKeepDraft={async()=>{if(state.busy||state.uncertain)return false;update(v=>{v.document.h.draft_state='parked';});const retained=await state.resumeLater();if(retained){setCheckoutOpen(false);setCartOpen(false);router.push(`/sales?visit=${crypto.randomUUID()}`);}return retained;}} onCart={()=>{setCheckoutOpen(false);setCartOpen(true);}} onCustomer={()=>setSheet('customer')} onLocation={()=>setSheet('location')} onCharges={()=>setSheet('charges')} onTax={()=>setSheet('tax')} onPiece={id=>{setScannedPiece(undefined);setPieceLineId(id);}} onChannel={channel=>void changeChannel(channel)} onConfirm={()=>void action(visit.exchange?'exchange':'confirm',{})} handNow={handNow} setHandNow={setHandNow} onChoosePieces={()=>void chooseOrderPieces()} onReconcile={()=>state.reconcile()} onAcknowledgeKnownFailure={state.acknowledgeKnownFailure} onRetry={()=>state.retry()}/>:null}
      {sheet==='customer'?<SalesCustomer key={`${auth.user?.businessId}:${auth.user?.id}:${visit.document.h.company_entity_id}`} appearance={checkoutOpen ? 'checkout' : 'sell'} hasItems={visit.document.lines.length > 0} entity={String(visit.document.h.company_entity_id)} current={String(visit.document.h.party||'')} close={()=>{wantPicks.current=false;close();}} select={c=>void selectCustomer({...c,context:'staff'})}/>:null}
      {sheet && sheet!=='product' && sheet!=='customer' && (
        <Sheet
          title={
            reviewPayment ? `Review ${String(visit.document.h.sale_type||'retail').toLowerCase()} invoice` : editLine
              ? "Item details"
              : (
                  {
                    product: "Item details",
                    customer: "Choose customer",
                    "customer-context": "Customer",
                    "saved-items": "Saved items",
                    "contact-permission": "Contact permission",
                    "saved-visits": "Saved visits",
                    resume: "Review changes",

                    context: "This visit",
                    location: "Handover & location",
                    filters: "Find items",
                    charges: "Discounts & charges",
                    tax: "Tax details",
                    payment: "Checkout",
                    "collect-payment": "Record payment",
                    handover: "Record collection",
                    request: "Save customer request",
                    options: "This visit",
                    "no-purchase": "No purchase today",
                    discard: "Discard draft",
                  } as Record<string, string>
                )[sheet] || "Details"
          }
          onClose={state.busy && !state.uncertain ? () => {} : reviewPayment?()=>setReviewPayment(false):close}
        >
          <div className="sv-sheet-content">
            {(state.error || message) && (
              <p className="sv-notice" role="alert">
                {state.error || message}
              </p>
            )}
            {state.uncertain && (
              <div className="sv-actions">
                <Button onClick={() => void state.reconcile()}>
                  Check saved result
                </Button>
                <Button onClick={() => void state.retry()}>
                  Retry same operation
                </Button>
              </div>
            )}
            {sheet==='customer-context'&&<div className="retail-form"><strong>{String(visit.document.h.customer_name||'Customer')}</strong><p className="retail-muted">{String(visit.document.h.mobile||'')} · {visit.document.h.customer_context==='verified'?'Customer verified':'Selected by authorised staff'}</p><button className="retail-row" onClick={()=>setSheet('saved-items')}><span>Saved items</span><ChevronRight/></button><button className="retail-row" onClick={()=>setSheet('saved-visits')}><span>Saved visits</span><ChevronRight/></button><button className="retail-row" onClick={()=>setSheet('context')}><span>Visit details</span><ChevronRight/></button><button className="retail-row" onClick={()=>setSheet('contact-permission')}><span>Contact permission</span><ChevronRight/></button><Button onClick={()=>setSheet('customer')}>Switch customer</Button><Button onClick={()=>{void state.resumeLater().then(ok=>{if(ok)router.push(`/sales?visit=${crypto.randomUUID()}`);});}}>Continue as a walk-in</Button></div>}
            {sheet==='saved-items'&&visit.document.h.party?<SavedItems customer={String(visit.document.h.party)} entity={String(visit.document.h.company_entity_id)} lookup={catalogueData.lookup} resume={id=>{if(id===visit.id)close();else void resumeVisit(id);}}/>:null}
            {sheet==='contact-permission'&&<ContactPermission entity={String(visit.document.h.company_entity_id)} customer={String(visit.document.h.party)} withdraw={()=>{update(v=>{let prior={};try{prior=JSON.parse(String(v.document.h.customer_contact_permission||'{}'));}catch{}v.document.h.customer_contact_permission=JSON.stringify({...prior,commandId:crypto.randomUUID(),allowed:false,scope:'saved_items_and_visits',withdrawnAt:new Date().toISOString()});});void state.resumeLater().then(ok=>{if(ok)close();});}}/>}
            {sheet==='saved-visits'&&visit.document.h.party?<SavedVisits customer={String(visit.document.h.party)} entity={String(visit.document.h.company_entity_id)} current={visit.id} onResume={id=>void resumeVisit(id)}/>:null}
            {sheet==='resume'&&resumeChanges?<div className="retail-form"><ul>{resumeChanges.changes.map(c=><li key={c}>{c}</li>)}</ul><p className="retail-muted">Saved selections and prices are retained for review.</p><Button variant="primary" onClick={()=>router.push(`/sales?visit=${resumeChanges.id}`)}>Open cart to review</Button></div>:null}
            {sheet === "context" && (
              <VisitContextEditor
                visit={visit}
                disabled={readOnly}
                save={(context, reason) => {
                  update((v) => {
                    v.context = context;
                    v.noPurchaseReason = reason;
                  });
                  close();
                }}
                closeVisit={(context, reason) => {
                  update((v) => {
                    v.context = context;
                    v.noPurchaseReason = reason;
                  });
                  setSheet("no-purchase");
                }}
              />
            )}
            {sheet === "location" && (
              <>
                <label>
                  Selling location
                  <select
                    disabled={readOnly}
                    value={loc}
                    onChange={(e) => {
                      setH("godown", e.target.value);
                      setMessage(
                        "Location changed. Review availability and each handover plan before confirming.",
                      );
                    }}
                  >
                    {(workspace.data?.locations || [])
                      .filter(
                        (l) =>
                          l.company_entity_id ===
                          visit.document.h.company_entity_id,
                      )
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                  </select>
                </label>
                <p>
                  Changing this visit does not change your app-wide location.
                </p>
                {chips(
                  "Default for ready items",
                  ["Take now", "Collect later", "Deliver"],
                  String(visit.document.h.defaultHandover || "Take now"),
                  (value) =>
                    update((v) => {
                      v.document.h.defaultHandover = value;
                      v.document.lines.forEach((l) => {
                        if (!l.handoverExplicit && !l.service)
                          l.handover = value;
                      });
                    }),
                )}
                {visit.document.lines.map((l) => (
                  <button
                    className="sv-disclosure"
                    key={l.id}
                    onClick={() => setSheet(`line:${l.id}`)}
                  >
                    {l.name}
                    <span>{String(l.handover || "Take now")}</span>
                  </button>
                ))}
                <Button variant="primary" onClick={close}>
                  Save handover details
                </Button>
              </>
            )}
            {sheet === "filters" && (
              <>
                <label>
                  Category
                  <select
                    value={visit.filters.category}
                    onChange={(e) =>
                      update((v) => {
                        v.filters.category = e.target.value;
                      })
                    }
                  >
                    <option value="">All categories</option>
                    {catalogueData.categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                {field(
                  "Maximum selling price",
                  visit.filters.maxPrice,
                  (value) =>
                    update((v) => {
                      v.filters.maxPrice = value;
                    }),
                  "number",
                )}
                <Button variant="primary" onClick={close}>
                  Show items
                </Button>
              </>
            )}
            {editLine && (
              <>
                <div className="sv-line-heading">
                  <Photo src={editLine.photo} />
                  <div>
                    <h2>{editLine.name}</h2>
                    <small>
                      {String(
                        editLine.priceOrigin || "Saved transaction price",
                      )}
                    </small>
                  </div>
                </div>
                {field(
                  "Quantity",
                  number(editLine.qty),
                  (value) =>
                    lineUpdate((l) => {
                      l.qty = value;
                    }),
                  "number",
                  readOnly||Boolean(editLine.pieceSerialized),
                )}
                {field(
                  "Selling price",
                  number(editLine.rate),
                  (value) =>
                    lineUpdate((l) => {
                      l.rate = value;
                    }),
                  "number",
                  readOnly || !canOverride,
                )}
                {field(
                  "Discount %",
                  number(editLine.disc),
                  (value) =>
                    lineUpdate((l) => {
                      l.disc = value;
                    }),
                  "number",
                  readOnly || !canOverride,
                )}
                {chips(
                  "Unit",
                  ["pcs", "set", "mtr", "kg"],
                  String(editLine.unit || "pcs"),
                  (value) =>
                    lineUpdate((l) => {
                      l.unit = value;
                    }),
                )}
                {!readOnly && (
                  <label>
                    Variant
                    <select
                      value={editLine.pid}
                      onChange={(e) => {
                        const next = variantItems.find(
                          (item) => item.product.id === e.target.value,
                        );
                        if (next)
                          lineUpdate((l) => {
                            const originalId = l.id;
                            for(const key of ['stockId','stockBarcode','stockRevision','pieceSerialized','pieceColour','colourWasKnown'])delete l[key];
                            Object.assign(l, catalogueLine(next), {
                              id: originalId,
                            });
                          });
                      }}
                    >
                      <option value={editLine.pid}>
                        {editLine.name} ·{" "}
                        {variantLabel(editLine.variant) || "Current variant"}
                      </option>
                      {variantItems
                        .filter((item) => item.product.id !== editLine.pid)
                        .map((item) => (
                          <option key={item.product.id} value={item.product.id}>
                            {item.product.title} · {item.product.color_note}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {editLine.custom &&
                  field(
                    "Custom item description",
                    editLine.name,
                    (value) =>
                      lineUpdate((l) => {
                        l.name = value;
                      }),
                    "text",
                    readOnly,
                  )}
                {field(
                  "Line notes",
                  String(editLine.note || ""),
                  (value) =>
                    lineUpdate((l) => {
                      l.note = value;
                    }),
                  "text",
                  readOnly,
                )}
                {chips(
                  "Handover",
                  ["Take now", "Collect later", "Deliver"],
                  String(editLine.handover || "Take now"),
                  (value) =>
                    lineUpdate((l) => {
                      l.handover = value;
                      l.handoverExplicit = true;
                    }),
                )}
                {editLine.handover === "Deliver" &&
                  field(
                    "Delivery address / instructions",
                    String(editLine.deliveryAddress || ""),
                    (value) =>
                      lineUpdate((l) => {
                        l.deliveryAddress = value;
                      }),
                    "text",
                    readOnly,
                  )}
                <label>
                  Alteration / service
                  <select
                    disabled={readOnly}
                    value={String(editLine.service || "")}
                    onChange={(e) =>
                      lineUpdate((l) => {
                        l.service = e.target.value;
                        if (e.target.value) {
                          if (l.handover !== "Deliver")
                            l.handover = "Collect later";
                          l.handoverExplicit = true;
                        } else l.serviceCharge = 0;
                      })
                    }
                  >
                    <option value="">None</option>
                    {[
                      "Add tassels",
                      "Fall / pico",
                      "Fitting",
                      "Stitching",
                      "Other",
                    ].map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
                {editLine.service && (
                  <>
                    <label>
                      Instructions
                      <textarea
                        disabled={readOnly}
                        value={String(editLine.instructions || "")}
                        onChange={(e) =>
                          lineUpdate((l) => {
                            l.instructions = e.target.value;
                          })
                        }
                      />
                    </label>
                    {field(
                      "Measurements",
                      String(editLine.measurements || ""),
                      (value) =>
                        lineUpdate((l) => {
                          l.measurements = value;
                        }),
                      "text",
                      readOnly,
                    )}
                    {field(
                      "Ready / collection date",
                      String(editLine.readyDate || ""),
                      (value) =>
                        lineUpdate((l) => {
                          l.readyDate = value;
                        }),
                      "date",
                      readOnly,
                    )}
                    {field(
                      "Additional service charge (0 = included)",
                      number(editLine.serviceCharge),
                      (value) =>
                        lineUpdate((l) => {
                          l.serviceCharge = value;
                        }),
                      "number",
                      readOnly || !canOverride,
                    )}
                    {editLine.reference && (
                      <a
                        href={String(editLine.reference)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View alteration reference
                      </a>
                    )}
                    {!readOnly && (
                      <label>
                        Reference photo
                        <input
                          type="file"
                          accept="image/*"
                          disabled={uploading}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void reference(f);
                          }}
                        />
                      </label>
                    )}
                    <small>
                      {issued
                        ? "Instructions saved with the alteration task."
                        : "Instructions are saved in this draft. Checkout creates an alteration task, not a Production job."}
                    </small>
                  </>
                )}
                {!readOnly && (
                  <Button
                    variant="danger"
                    onClick={() => {
                      update((v) => {
                        v.document.lines = v.document.lines.filter(
                          (l) => l.id !== editLine.id,
                        );
                      });
                      close();
                    }}
                  >
                    Remove from bill
                  </Button>
                )}
                <Button
                  variant="primary"
                  disabled={uploading}
                  onClick={() => {
                    if (!readOnly && editLine)
                      update((v) => {
                        v.document.lines = v.document.lines.map((l) =>
                          l.id === editLine.id ? structuredClone(editLine) : l,
                        );
                      });
                    close();
                  }}
                >
                  Done
                </Button>
              </>
            )}
            {sheet === "charges" && (
              <>
                <label>
                  Sale channel
                  <select
                    disabled={readOnly}
                    value={String(visit.document.h.sale_type || "Retail")}
                    onChange={(e) => void changeChannel(e.target.value)}
                  >
                    <option>Retail</option>
                    <option>Wholesale</option>
                    <option>Custom order</option>
                  </select>
                </label>
                <p>
                  Changing channel reprices bill items after confirmation. Missing wholesale prices use retail only with manager approval.
                </p>
                {["discount_ch", "freight", "packing", "other_ch"].map(
                  (k, i) => (
                    <div key={k}>
                      {field(
                        [
                          "Overall discount",
                          "Delivery charge",
                          "Packing",
                          "Other charges",
                        ][i],
                        number(visit.document.h[k]),
                        (value) => setH(k, value),
                        "number",
                        readOnly || !canOverride,
                      )}
                    </div>
                  ),
                )}
                <p>
                  Amounts follow this sale’s{" "}
                  {visit.document.h.tax_inclusive
                    ? "tax-inclusive"
                    : "tax-exclusive"}{" "}
                  price basis.
                </p>
                <button type="button" className="sv-disclosure" onClick={() => setSheet("tax")}>
                  <span>GST details</span><b>{needsTaxReview ? "Review needed" : money(totals.cgst + totals.sgst + totals.igst)}</b>
                </button>
                <Button variant="primary" onClick={close}>
                  Done
                </Button>
              </>
            )}
            {sheet === "tax" && (
              <>
                {!readOnly && <>
                  <label>Supply
                    <select value={String(visit.document.h.supply_mode || "")} onChange={event => setH("supply_mode", event.target.value)}>
                      <option value="">Select supply</option>
                      <option value="pickup">Customer collection at this branch</option>
                      <option value="delivery">Deliver to customer</option>
                    </select>
                  </label>
                  {visit.document.h.supply_mode === "delivery" && <>
                    {gstStateField("Delivery state", "supply_state")}
                    {field("Delivery address", String(visit.document.h.supply_address || ""), value => setH("supply_address", value))}
                    <details><summary>Transport details</summary>
                      {field("Transporter", String(visit.document.h.transporter || ""), value => setH("transporter", value))}
                      {field("Transport receipt number", String(visit.document.h.lr_no || ""), value => setH("lr_no", value))}
                      {field("Vehicle number", String(visit.document.h.vehicle || ""), value => setH("vehicle", value))}
                    </details>
                  </>}
                  {field("Recipient GSTIN (registered customers)", String(visit.document.h.recipient_gstin || ""), value => setH("recipient_gstin", value))}
                  {field("Billing address", String(visit.document.h.recipient_address || ""), value => setH("recipient_address", value))}
                  {gstStateField("Billing state", "recipient_state")}
                </>}
                {!readOnly && canOverride && <label>Entered price basis
                  <select value={visit.document.h.tax_inclusive === false ? "exclusive" : "inclusive"} onChange={event => setH("tax_inclusive", event.target.value === "inclusive")}>
                    <option value="inclusive">GST inclusive</option><option value="exclusive">GST exclusive</option>
                  </select>
                  <small>Review the entered item prices after changing the basis.</small>
                </label>}
                {previewTax?.issues.map(issue => <p role="status" key={issue}>{issue}</p>)}
                {!issued && needsTaxReview && <button type="button" className="sv-text-link" onClick={() => void refreshTaxProfiles()}>Refresh reviewed classifications</button>}
                {visit.document.h.irp_reason && !issued && <p role="status">{String(visit.document.h.irp_reason)} Saved as a draft for Accounts.</p>}
                {!issued && <SaleGstHelp sale={visit.id} items={needsTaxReview} turnover={visit.document.h.irp_status === "review"} keep={state.resumeLater}/>}
                {readOnly && visit.document.taxSnapshot && <p>Place of supply {visit.document.taxSnapshot.placeOfSupply} {gstStates[visit.document.taxSnapshot.placeOfSupply]} · {String(visit.document.h.irp_reason || "")}</p>}
                {totals.lines.map((l) => (
                  <div className="sv-disclosure" key={l.id}>
                    <span>
                      {l.name} · {l.hsn ? `HSN ${l.hsn} · ` : ""}{l.gst == null ? "GST review needed" : `${l.gst}% GST`}
                    </span>
                    <b>{money(l.tax)}</b>
                  </div>
                ))}
                <p>
                  Taxable {money(totals.taxable)} · GST{" "}
                  {money(totals.cgst + totals.sgst + totals.igst)} · Rounding{" "}
                  {money(totals.round)}
                </p>
                <p>{totals.igst ? `IGST ${money(totals.igst)}` : `CGST ${money(totals.cgst)} · ${(visit.document.taxSnapshot || previewTax?.snapshot)?.unionTerritory ? "UTGST" : "SGST"} ${money(totals.sgst)}`}</p>
                {issued && visit.document.h.supply_mode === "delivery" && <SalesTransportEvidence id={visit.id} eligibility={String(visit.document.h.eway_status || "")} />}
                <strong>{previewTax?.issues.length ? "Estimated total" : "Total"} {money(totals.net)}</strong>
              </>
            )}
            {sheet==='payment'&&reviewPayment?<InvoiceReview visit={visit} location={workspace.data?.locations.find(location=>location.id===loc)?.name||''} credit={creditApplied} busy={state.busy} needsTaxReview={needsTaxReview} back={()=>setReviewPayment(false)} confirm={()=>void action(visit.exchange?'exchange':'confirm',{})}/>:null}
            {(sheet === "payment" && !reviewPayment) &&
              (() => {
                const payments = visit.payments,
                  amount = Math.max(0, totals.net - creditApplied);
                let allocation:
                  ReturnType<typeof paymentAllocation> | undefined;
                try {
                  allocation = paymentAllocation(payments, amount);
                } catch {}
                const change = (fn: (p: SalesVisit["payments"]) => void) => update((v) => fn(v.payments));
                return (
                  <>
                    <div className="retail-payment-scroll">
                    {!issued?<button className="retail-row" onClick={()=>setSheet('customer')}><span>{String(visit.document.h.customer_name||'Walk-in')}</span><ChevronRight size={18}/></button>:null}
                    <div className="sv-payment-total">
                      <small>
                        {issued ? "Remaining on this sale" : "This sale"}
                      </small>
                      <strong>{money(amount)}</strong>
                      <small>
                        {issued
                          ? `Previously recorded / applied ${money(record?.paid || 0)}`
                          : "GST included · nothing received yet"}
                      </small>
                    </div>
                    {payments.map((p, i) => (
                      <div key={p.id}>
                        <label>
                          Payment method
                          <select
                            value={p.mode}
                            onChange={(e) =>
                              change((a) => {
                                a[i].mode = e.target.value as typeof p.mode;
                              })
                            }
                          >
                            {["Cash", "UPI", "Card", "Bank transfer"].map((m) => (
                              <option key={m}>{m}</option>
                            ))}
                          </select>
                        </label>
                        {field(
                          p.mode === "Cash"
                            ? "Cash tendered"
                            : "Amount received",
                          p.amount,
                          (value) =>
                            change((a) => {
                              a[i].amount = Number(value);
                            }),
                          "number",
                        )}
                      </div>
                    ))}
                    <Button
                      onClick={() => {
                        setSplit(true);
                        change((p) =>
                          p.push({
                            id: crypto.randomUUID(),
                            mode: "Cash",
                            amount: allocation?.remaining || 0,
                          }),
                        );
                      }}
                    >
                      {split
                        ? "Add another receipt"
                        : "Split / partial payment"}
                    </Button>
                    <p>
                      Staff-recorded receipt. UPI/Card is not provider-verified
                      here.
                    </p>
                    {allocation ? (
                      <>
                        <p>
                          Record {money(allocation.paid)} · change{" "}
                          {money(
                            allocation.allocations.reduce(
                              (n, p) => n + p.change,
                              0,
                            ),
                          )}{" "}
                          · remaining {money(allocation.remaining)}
                        </p>
                        {allocation.remaining > 0 && (
                          <p>
                            Partial payment requires an identified customer and
                            manager approval.
                          </p>
                        )}
                      </>
                    ) : (
                      <p role="alert">
                        Check payment amounts; non-cash receipts cannot exceed
                        the remainder.
                      </p>
                    )}
                    {!issued && returnCredit > 0 && (
                      <label>
                        <input
                          type="checkbox"
                          checked={Boolean(
                            visit.document.h.apply_return_credit,
                          )}
                          onChange={(e) =>
                            update((v) => {
                              v.document.h.apply_return_credit =
                                e.target.checked;
                              v.payments = [
                                {
                                  id: crypto.randomUUID(),
                                  mode: "Cash",
                                  amount: Math.max(
                                    0,
                                    totals.net -
                                      (e.target.checked
                                        ? Math.min(returnCredit, totals.net)
                                        : 0),
                                  ),
                                },
                              ];
                            })
                          }
                        />
                        Apply up to {money(Math.min(returnCredit, totals.net))}{" "}
                        from this linked return (remaining credit stays on
                        account)
                      </label>
                    )}
                    {olderDue !== null && olderDue > 0 && (
                      <p className="sv-staff-note">
                        Other recorded sales due: {money(olderDue)}. Not
                        included or collected here.
                      </p>
                    )}
                    {!issued && (
                      <>
                        <button
                          className="sv-disclosure"
                          onClick={() => setSheet("location")}
                        >
                          Handover
                          <span>
                            {
                              visit.document.lines.filter(
                                (l) => l.handover === "Take now" && !l.service,
                              ).length
                            }{" "}
                            items now · others later
                          </span>
                        </button>
                        <button
                          className="sv-disclosure"
                          onClick={() => setSheet("context")}
                        >
                          This visit
                          <span>
                            {Object.values(visit.context).filter(Boolean).length
                              ? "Review details"
                              : "Optional details"}
                          </span>
                        </button>
                      </>
                    )}
                    {visit.exchange && visit.exchange.value > totals.net ? (
                      <label>
                        Remaining return value{" "}
                        {money(visit.exchange.value - totals.net)}
                        <select
                          value={visit.exchange.residual || ""}
                          onChange={(e) =>
                            update((v) => {
                              if (v.exchange)
                                v.exchange.residual = e.target.value as
                                  "Store credit" | "Refund";
                            })
                          }
                        >
                          <option value="">Choose resolution</option>
                          <option value="Store credit">
                            Retain existing customer-account store credit (not a
                            credit note)
                          </option>
                          <option value="Refund">
                            Record staff-issued refund (not a provider transfer)
                          </option>
                        </select>
                      </label>
                    ) : null}
                    {!issued ? (
                      <details className="sv-preview"><summary>What will be recorded</summary>
                        <h3>This will record</h3>
                        {visit.exchange ? (
                          <p>
                            Original items received to{" "}
                            {visit.exchange.lines
                              .map((l) => l.disposition)
                              .join(", ")}{" "}
                            · return value {money(visit.exchange.value)}{" "}
                            allocated to this replacement.
                          </p>
                        ) : null}
                        <p>
                          Sale confirmed · final invoice reference assigned when
                          saved.
                        </p>
                        <p>
                          Payment {money(allocation?.paid || 0)} ·{" "}
                          {payments.map((p) => p.mode).join(" + ")} ·{" "}
                          {money(allocation?.remaining || 0)} remaining.
                        </p>
                        {visit.document.lines.map((l) => (
                          <p key={l.id}>
                            {l.name} · {l.qty} {l.unit} ·{" "}
                            {l.handover === "Take now" && !l.service
                              ? "Handed over now"
                              : l.service
                                ? "Alteration retained with this sale · no automatic Production job"
                                : l.handover === "Deliver"
                                  ? "Delivery commitment recorded; not delivered"
                                  : "Retained for later collection"}
                          </p>
                        ))}
                      </details>
                    ) : null}
                    </div>
                    {!issued && needsTaxReview && <button type="button" className="sv-text-link" onClick={() => setSheet("tax")}>Review GST before confirming</button>}
                    <Button
                      variant="primary"
                      disabled={state.busy || !allocation || (!issued && needsTaxReview)}
                      onClick={() => setReviewPayment(true)}
                    >
                      Review invoice
                    </Button>
                  </>
                );
              })()}
            {sheet === "handover" && record && (
              <SalesCollection
                record={record}
                selected={collection}
                setSelected={setCollection}
                busy={state.busy}
                updateAlteration={(lineId, status) => void action("alteration_status", { lineId, status })}
                payment={() => {
                  returnToCollection.current = true;
                  showPayment();
                }}
                save={() =>
                  void action("handover", {
                    lines: Object.entries(collection)
                      .filter(([, n]) => n > 0)
                      .map(([id, quantity]) => ({ id, quantity })),
                  })
                }
              />
            )}
            {sheet === "request" && (
              <>
                <label>
                  Customer request
                  <textarea
                    value={request}
                    onChange={(e) => setRequest(e.target.value)}
                  />
                </label>
                <Button
                  variant="primary"
                  disabled={!request.trim()}
                  onClick={() => {
                    update((v) => {
                      v.requests.push({
                        id: crypto.randomUUID(),
                        text: request.trim(),
                      });
                    });
                    close();
                  }}
                >
                  Save request with visit
                </Button>
              </>
            )}
            {sheet === "options" && (
              <>
                {!readOnly && (
                  <>
                    <Button
                      onClick={async () => {
                        if (await state.resumeLater()) router.push("/sales");
                      }}
                    >
                      Resume later
                    </Button>
                    <Button onClick={() => setSheet("no-purchase")}>
                      No purchase today
                    </Button>
                    {canOverride && (
                      <Button
                        onClick={() => {
                          const id = crypto.randomUUID();
                          update((v) => {
                            v.document.lines.push({
                              id,
                              pid: "",
                              name: "Custom order",
                              code: "CUSTOM",
                              qty: 1,
                              unit: "pcs",
                              rate: 0,
                              gst: 0,
                              custom: true,
                              handover: "Collect later",
                            });
                          });
                          setSheet(`line:${id}`);
                        }}
                      >
                        Add custom order
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      onClick={() => setSheet("discard")}
                    >
                      Discard draft
                    </Button>
                  </>
                )}
                <Link href="/sales" className="tf-button">
                  Sales home
                </Link>
              </>
            )}
            {sheet === "no-purchase" && (
              <>
                <p>
                  Keep this visit’s customer, context, likes, passes and
                  requests. No invoice, receipt, stock movement or alteration
                  task will be created.
                </p>
                <Button onClick={() => setSheet("context")}>
                  Finish visit details
                </Button>
                <label>
                  Reason (optional)
                  <textarea
                    value={visit.noPurchaseReason}
                    onChange={(e) =>
                      update((v) => {
                        v.noPurchaseReason = e.target.value;
                      })
                    }
                  />
                </label>
                <p>
                  {Object.keys(visit.reactions).length} reactions ·{" "}
                  {visit.requests.length} requests saved with this visit
                </p>
                <Button
                  variant="primary"
                  disabled={state.busy}
                  onClick={() => void action("no_purchase")}
                >
                  Close visit · no purchase
                </Button>
              </>
            )}
            {sheet === "discard" && (
              <>
                <p>
                  Discard this unfinished bill? No stock or money has been
                  recorded. The discarded visit remains in the audit history.
                </p>
                <Button onClick={close}>Keep visit</Button>
                <Button
                  variant="danger"
                  disabled={state.busy}
                  onClick={async () => {
                    if (await state.command("discard")) router.push("/sales");
                  }}
                >
                  Discard this draft
                </Button>
              </>
            )}
          </div>
        </Sheet>
      )}
      {sheet==='product'&&product?<SalesProductDetails key={product.product.id} item={product} variants={variantItems} location={loc} locationName={workspace.data?.locations.find(l=>l.id===loc)?.name||''} visit={visit} busy={state.busy} canReviewPrice={canOverride} loading={variantLoading} error={variantError} retry={()=>setVariantAttempt(n=>n+1)} photo={productProfiles[0]?.photoUrl} close={close} use={candidate=>{const choice=catalogueLine(candidate),selected=visit.document.lines.some(l=>!l.service&&!l.reference&&sameSaleVariant(l,choice));return selected||Boolean(add(candidate));}}/>:null}
      {pieceLineId&&visit.document.lines.find(l=>l.id===pieceLineId)?<PiecePicker key={pieceLineId} line={visit.document.lines.find(l=>l.id===pieceLineId)!} entity={String(visit.document.h.company_entity_id)} location={loc} existing={visit.document.lines} initialPiece={scannedPiece} onSelect={resolvePiece} onScan={()=>{pieceScanIntent.current=pieceLineId;setPieceLineId(null);setScannedPiece(undefined);setScan(true);}} onClose={()=>{setPieceLineId(null);setScannedPiece(undefined);}}/>:null}
      {speaking ? <VoiceEntry form="si" draftId={speaking} onClose={()=>setSpeaking('')}
        onSearch={words=>{update(v=>{v.filters.query=words;});setSpeaking('');}}
        onDraft={draft=>{setSpeaking('');if(draft.heard.items.length)setHeard({party:draft.heard.party_name,rows:heardRows(draft.heard.items)});else setMessage('No items were heard. Search or scan instead.');}}/> : null}
      {heard ? <HeardList<CatalogueItem> title="What you said" party={heard.party} rows={heard.rows} hidden={sheet==='product'} addLabel="Add to bill"
        search={async words=>{
          const params=new URLSearchParams({entity:String(visit.document.h.company_entity_id),location:loc,q:words,facets:'0'});
          const response=await fetch(`/api/sales/catalogue?${params}`,{cache:'no-store'});if(!response.ok)throw Error('Catalogue unavailable');
          const body=await response.json() as {items?:CatalogueItem[]};
          return (body.items||[]).map(raw=>{const item=channelItem(raw,visit.document.h.sale_type);return {id:String(item.product.id),name:item.line.name,detail:[item.line.code,item.stock.here>0?`${item.stock.here} here`:'none here',item.line.priceKnown===false?'':money(number(item.line.rate))].filter(Boolean).join(' · '),value:item};});
        }}
        pick={(row,candidate)=>{
          const item=candidate.value;
          if(new Set((item.variants||[]).map(v=>JSON.stringify([v.colour,v.size]))).size>1){add(item);return 'opened';}
          if(item.stock.here<=0)return 'None of this is at this location.';
          const unique=Boolean(item.product.piece_serial||item.product.metadata?.piece_serial);
          return add(item,unique?1:quantityFor(row,item.stock.here))?'added':'Could not add this. Check its stock and price, or search for it.';
        }}
        done={()=>setHeard(null)} searchInstead={words=>{update(v=>{v.filters.query=words;});setHeard(null);}}/> : null}
      {scan ? <SalesPieceScanner key={visit.id+":"+loc} entity={String(visit.document.h.company_entity_id)} location={loc}
        lines={visit.document.lines} target={visit.document.lines.find(l=>l.id===pieceScanIntent.current)}
        savedLines={state.record?.document.document.lines || []} checkSaved={state.checkScannerSave} add={addScannedStock} close={()=>{const target=pieceScanIntent.current;pieceScanIntent.current=null;setScan(false);if(target)setPieceLineId(target);}}/> : null}
    </section>
  );
}
import { PrintDocumentButton } from "@/components/bridge/PrintDocumentButton";
