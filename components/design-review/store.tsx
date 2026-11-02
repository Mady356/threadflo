"use client";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { seedState } from "./fixtures";
import { transact, type Command } from "./domain";
import type { DemoState, Media } from "./types";
export const STORAGE_KEY = "threadflo-design-review-v1";
export const uid = (prefix = "local") => `${prefix}-${crypto.randomUUID()}`;
export type View = {
  module: "Purchase" | "Production" | "Sales" | "More" | "Bridge";
  screen: string;
  id?: string;
  prompt?: "production";
};
type Context = {
  state: DemoState;
  commit: (key: string, c: Command) => boolean;
  error: string;
  clearError: () => void;
  view: View;
  go: (v: View) => void;
  back: () => void;
  toast: (message: string) => void;
  addMedia: (files: FileList | File[]) => Promise<Media[]>;
};
const Context = createContext<Context | null>(null);
function withReferences(value: unknown): unknown {
  if (
    value &&
    typeof value === "object" &&
    "version" in value &&
    value.version === 1
  ) {
    const v = value as Partial<DemoState>;
    const seed = seedState();
    return {
      ...v,
      designers: v.designers ?? seed.designers,
      productTypes: v.productTypes ?? seed.productTypes,
    };
  }
  return value;
}
export function validateStored(value: unknown): value is DemoState {
  if (!value || typeof value !== "object") return false;
  const s = value as DemoState;
  return (
    s.version === 1 &&
    Number.isSafeInteger(s.revision) &&
    [
      "ids",
      "items",
      "parties",
      "locations",
      "purchases",
      "sales",
      "prds",
      "issues",
      "receives",
      "custody",
      "wip",
      "adjustments",
      "payments",
      "outbox",
      "audit",
      "media",
      "rules",
      "reactions",
      "transfers",
      "designers",
      "productTypes",
    ].every((k) => Array.isArray(s[k as keyof DemoState])) &&
    !!s.business &&
    !!s.bridge &&
    s.items.every(
      (i) =>
        i.id &&
        typeof i.code === "string" &&
        Array.isArray(i.cohorts) &&
        i.cohorts.every((c) => Number.isFinite(c.qty) && c.qty >= 0),
    ) &&
    s.sales.every(
      (x) => Array.isArray(x.lines) && Number.isSafeInteger(x.total),
    )
  );
}
export function ReviewProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(seedState),
    ref = useRef(state),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [view, setView] = useState<View>({
      module: "Purchase",
      screen: "home",
    }),
    history = useRef<View[]>([]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const resize = () =>
      document.documentElement.style.setProperty(
        "--review-viewport-height",
        `${viewport?.height ?? window.innerHeight}px`,
      );
    resize();
    viewport?.addEventListener("resize", resize);
    window.addEventListener("resize", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      window.removeEventListener("resize", resize);
      document.documentElement.style.removeProperty("--review-viewport-height");
    };
  }, []);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed: unknown = withReferences(JSON.parse(saved));
        if (!validateStored(parsed))
          throw Error(
            "Saved review data could not be read. It has been preserved; use a fresh browser profile to restart.",
          );
        setState(parsed);
        ref.current = parsed;
      }
      const route = localStorage.getItem(`${STORAGE_KEY}-view`);
      if (route) {
        const v = JSON.parse(route);
        if (
          ["Purchase", "Production", "Sales", "More", "Bridge"].includes(
            v.module,
          ) &&
          typeof v.screen === "string"
        )
          setView(v);
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setReady(true);
  }, []);
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      try {
        const s: unknown = withReferences(JSON.parse(event.newValue));
        if (validateStored(s)) {
          ref.current = s;
          setState(s);
          setError(
            "Review data changed in another tab. Check the current values before confirming.",
          );
        }
      } catch {
        setError(
          "Another tab saved unreadable review data. Your current view has been preserved.",
        );
      }
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(""), 5000);
    return () => clearTimeout(id);
  }, [message]);
  function commit(key: string, c: Command) {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const current: unknown = withReferences(JSON.parse(saved));
        if (!validateStored(current))
          throw Error("Stored review data is invalid. No changes were made.");
        if (current.revision !== ref.current.revision) {
          ref.current = current;
          setState(current);
          throw Error(
            "The data changed in another tab. Review the current quantities and confirm again.",
          );
        }
      }
      const next = transact(ref.current, key, structuredClone(c));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      ref.current = next;
      setState(next);
      setError("");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }
  function saveScroll() {
    try {
      localStorage.setItem(
        `${STORAGE_KEY}-scroll-${view.module}-${view.screen}-${view.id ?? ""}`,
        String(document.querySelector(".rv-scroll")?.scrollTop ?? 0),
      );
    } catch {}
  }
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const scroll = document.querySelector(".rv-scroll");
        if (scroll)
          scroll.scrollTop = Number(
            localStorage.getItem(
              `${STORAGE_KEY}-scroll-${view.module}-${view.screen}-${view.id ?? ""}`,
            ) || 0,
          );
      } catch {}
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);
  function go(v: View) {
    saveScroll();
    history.current.push(view);
    setView(v);
    setError("");
    try {
      localStorage.setItem(`${STORAGE_KEY}-view`, JSON.stringify(v));
    } catch {}
  }
  function back() {
    saveScroll();
    const v =
      history.current.pop() ??
      ({
        module: view.module === "Bridge" ? "More" : view.module,
        screen: "home",
      } as View);
    setView(v);
    setError("");
    try {
      localStorage.setItem(`${STORAGE_KEY}-view`, JSON.stringify(v));
    } catch {}
  }
  async function addMedia(files: FileList | File[]) {
    const records: Media[] = [];
    try {
      for (const file of Array.from(files)) {
        if (!/^(image\/|video\/|audio\/|application\/pdf)/.test(file.type))
          throw Error("Choose an image, video, audio file or PDF.");
        if (file.size > 50 * 1024 * 1024)
          throw Error(
            "This review supports files up to 50 MB. Select a smaller original.",
          );
        const id = uid("media");
        await putBlob(id, file);
        records.push({
          id,
          name: file.name,
          type: file.type,
          size: file.size,
          source: `idb:${id}`,
          original: true,
        });
      }
      if (records.length && !commit(uid(), { type: "media", records }))
        return [];
      return records;
    } catch (e) {
      setError(`File not attached: ${(e as Error).message}`);
      return [];
    }
  }
  if (!ready)
    return (
      <div className="rv-loading" role="status">
        Opening design review…
      </div>
    );
  return (
    <Context.Provider
      value={{
        state,
        commit,
        error,
        clearError: () => setError(""),
        view,
        go,
        back,
        toast: setMessage,
        addMedia,
      }}
    >
      {children}
      {message && (
        <div className="rv-toast" role="status">
          {message}
        </div>
      )}
    </Context.Provider>
  );
}
export function useReview() {
  const c = useContext(Context);
  if (!c) throw Error("Review provider missing");
  return c;
}
export function useDraft<T>(
  name: string,
  initial: T,
): [T, (value: T | ((old: T) => T)) => void, () => void] {
  const key = `${STORAGE_KEY}-draft-${name}`;
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : initial;
    } catch {
      return initial;
    }
  });
  function save(next: T | ((old: T) => T)) {
    setValue((old) => {
      const v =
        typeof next === "function" ? (next as (old: T) => T)(old) : next;
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {}
      return v;
    });
  }
  return [
    value,
    save,
    () => {
      localStorage.removeItem(key);
      setValue(initial);
    },
  ];
}
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("threadflo-review-media", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function putBlob(id: string, file: Blob) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put(file, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function mediaBlob(media: Media): Promise<Blob> {
  if (!media.source.startsWith("idb:")) {
    const r = await fetch(media.source);
    if (!r.ok) throw Error(`${media.name} is unavailable.`);
    return r.blob();
  }
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const r = db
        .transaction("files", "readonly")
        .objectStore("files")
        .get(media.id);
      r.onsuccess = () =>
        r.result
          ? resolve(r.result)
          : reject(Error(`${media.name} is unavailable in this browser.`));
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
export function useMediaUrl(id: string) {
  const { state } = useReview();
  const [url, setUrl] = useState(id.startsWith("/") ? id : "");
  useEffect(() => {
    const m = state.media.find((m) => m.id === id);
    if (!m) {
      setUrl(id.startsWith("/") ? id : "");
      return;
    }
    let active = true,
      objectUrl = "";
    mediaBlob(m)
      .then((b) => {
        if (active) {
          objectUrl = URL.createObjectURL(b);
          setUrl(objectUrl);
        }
      })
      .catch(() => setUrl(""));
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, state.media]);
  return url;
}
