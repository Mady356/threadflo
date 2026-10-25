"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import styles from "./LandingPage.module.css";

const DURATION = 17_000;
const QUESTION = "What's moving fastest in Delhi this month?";

const products = [
  ["Banarasi · Maroon zari", "SAR-1042", "In stock"],
  ["Kanjivaram · Olive", "SAR-1043", "In stock"],
  ["Anarkali · Mint", "ANK-0118", "Low"],
  ["Lehenga · Ivory mirror", "LHG-0901", "Dead"],
  ["Phulkari dupatta · Ruby", "DUP-0344", "Dead"],
  ["Kurta set · Linen cream", "KRT-0212", "In stock"],
] as const;

function sceneFor(time: number) {
  if (time < 1_000) return 0;
  if (time < 1_800) return 1;
  if (time < 3_000) return 2;
  if (time < 7_000) return 3;
  if (time < 11_000) return 4;
  return 5;
}

export function AppWalkthrough() {
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTime(13_900);
      return;
    }
    const started = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      setTime((now - started) % DURATION);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const scene = sceneFor(time);
  const typedQuestion = useMemo(() => {
    if (time < 11_300) return "Ask about your business";
    if (time >= 12_400) return "Ask about your business";
    return QUESTION.slice(0, Math.floor((time - 11_300) / 28));
  }, [time]);
  const productShift = scene === 4 ? Math.min(1, Math.max(0, (time - 7_200) / 3_600)) : 0;

  return (
    <div className={styles.phone} aria-label="Animated walkthrough of Threadflo">
      <div className={styles.phoneStatus}><span>9:41</span><span className={styles.statusDots}>●●●</span></div>

      <section className={`${styles.phoneScene} ${scene === 0 ? styles.sceneActive : ""}`}>
        <div className={styles.appHeader}><Wordmark compact /><span className={styles.orgPill}>Mehra Sarees</span></div>
        <div className={styles.demoSearch}>Search products, records, parties</div>
        <div className={styles.welcomeCopy}>
          <h3>Your shop at a glance</h3>
          <p>Monday, 12 October</p>
          <p>Pick a section below to start.</p>
        </div>
      </section>

      <section className={`${styles.phoneScene} ${scene === 1 ? styles.sceneActive : ""}`}>
        <h3 className={styles.sceneTitle}>Purchase</h3>
        <div className={styles.demoSearch}>Search</div>
        <div className={styles.launcherList}>
          <div className={styles.launcherRow}><span className={styles.cameraIcon}>▣</span><span><b>Photograph invoice</b><small>Read it and fill the entry</small></span></div>
          <div className={styles.launcherRow}><span className={styles.softIcon}>PDF</span><span><b>Upload PDF</b><small>From files or WhatsApp</small></span></div>
          <div className={styles.launcherRow}><span className={styles.softIcon}>＋</span><span><b>Enter manually</b><small>Type the details</small></span></div>
        </div>
      </section>

      <section className={`${styles.phoneScene} ${styles.cameraScene} ${scene === 2 ? styles.sceneActive : ""}`}>
        <h3>Photograph invoice</h3>
        <div className={styles.cameraPaper}>
          <b>Kalamkari Textiles</b><i /><span>Bill KT/2291</span><span>12 Oct 2026</span>
          <div className={styles.paperRows}><i /><i /><i /><i /></div>
          <strong>Total incl. GST <span>99,540</span></strong>
        </div>
        <p>Reading invoice…</p><div className={styles.shutter} />
      </section>

      <section className={`${styles.phoneScene} ${scene === 3 ? styles.sceneActive : ""}`}>
        <div className={styles.invoiceToolbar}><span>‹ Purchase</span><small>Saved</small><b>Fit</b><b>PDF</b></div>
        <div className={styles.invoiceCanvas}>
          <div className={styles.invoicePaper} style={{ transform: `translateY(${Math.min(0, -(time - 3_000) / 13)}px) scale(${time > 4_700 ? 1.36 : 1})` }}>
            <div className={styles.invoiceAccent} />
            <div className={styles.invoiceHead}><span><Wordmark compact /><strong>Purchase invoice</strong><em>PE/0042/26-27</em></span><small>Bill to · receiver<br/><b>Mehra Sarees</b><br/>Delhi 110006</small></div>
            <div className={styles.invoiceMeta}><span><small>Supplier</small><b>Kalamkari Textiles</b></span><span>Invoice no. <b>KT/2291</b><br/>Invoice date <b>12 Oct 2026</b></span></div>
            <div className={styles.invoiceTable}><b>ITEM</b><b>QTY</b><b>RATE</b><b>AMOUNT</b>{[1,2,3,4,5].map((row) => <div key={row} className={styles.invoiceTableRow}><span>Textile style {row}</span><span>{row * 6}</span><span>1,850</span><strong>{row * 12},420</strong></div>)}</div>
            <div className={styles.invoiceTotal}><span>Total</span><b>₹99,540</b></div>
          </div>
        </div>
      </section>

      <section className={`${styles.phoneScene} ${scene === 4 ? styles.sceneActive : ""}`}>
        <h3 className={styles.sceneTitle}>Products</h3>
        <div className={styles.segmented}><b>All</b><span>In stock</span><span>Low</span></div>
        <div className={styles.productGrid} style={{ transform: `translateY(${-productShift * 104}px)` }}>
          {products.map(([name, code, status], index) => (
            <article key={code} className={styles.productCard}>
              <div className={styles.productPhoto}><Image src={`/marketing/products/p${index + 1}.jpg`} alt="" fill sizes="120px" /></div>
              <b>{name}</b><small>KT-AV-{code}-001</small><em data-status={status}>{status}</em>
            </article>
          ))}
        </div>
      </section>

      <section className={`${styles.phoneScene} ${scene === 5 ? styles.sceneActive : ""}`}>
        <h3 className={styles.sceneTitle}>Intelligence</h3>
        <div className={styles.askBox}>{typedQuestion}<span>↑</span></div>
        {time >= 12_400 ? <div className={styles.questionBubble}>{QUESTION}</div> : null}
        {time >= 12_800 ? <div className={styles.answerBlock}><b>Delhi is moving fastest in:</b><p>Lightweight occasionwear and richly textured sarees—especially indigo, gold and soft neutrals.</p><div className={styles.answerGrid}>{[13,14,15,16,1,2,3,4,5].map((item) => <div key={item}><Image src={`/marketing/products/p${item}.jpg`} alt="" fill sizes="70px" /></div>)}</div></div> : null}
      </section>

      <nav className={styles.demoTabs} aria-hidden="true"><span>Purchase</span><span>Production</span><span>Sales</span><span>Ask</span></nav>
    </div>
  );
}

function Wordmark({ compact = false }: { compact?: boolean }) {
  return <span className={compact ? styles.wordmarkCompact : styles.wordmark}>thread<span>flo</span></span>;
}

export { Wordmark };

