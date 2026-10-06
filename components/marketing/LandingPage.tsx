"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { appUrl } from "@/lib/marketing";
import { AppWalkthrough, Wordmark } from "./AppWalkthrough";
import styles from "./LandingPage.module.css";

export function LandingPage() {
  const [loginOpen, setLoginOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const loginRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!loginOpen) return;
    const close = (event: MouseEvent) => {
      if (!loginRef.current?.contains(event.target as Node)) setLoginOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [loginOpen]);

  function submitContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSent(true);
  }

  return (
    <main className={styles.landing}>
      <header className={styles.topbar}>
        <Wordmark />
        <div className={styles.loginWrap} ref={loginRef}>
          <button className={styles.loginButton} type="button" aria-expanded={loginOpen} onClick={() => setLoginOpen((open) => !open)}>Log in</button>
          {loginOpen ? (
            <div className={styles.loginPopover}>
              <h2>Log in</h2>
              <p>Continue to Threadflo&apos;s secure application.</p>
              <a href={appUrl("/login")}>Open Threadflo</a>
            </div>
          ) : null}
        </div>
      </header>

      <div className={styles.heroGrid}>
        <h1>Mobile-first, photo-first <span>operations for fashion firms.</span></h1>
        <div className={styles.walkthrough}><AppWalkthrough /></div>
        <section className={styles.contactCard}>
          <h2>Get in touch</h2>
          {sent ? (
            <div className={styles.success} role="status">Thanks, {name.trim() || "there"}. We&apos;ll be in touch at {email}.</div>
          ) : (
            <form onSubmit={submitContact}>
              <label><span>Name</span><input required autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Name" /></label>
              <label><span>Email</span><input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email" /></label>
              <button type="submit">Submit</button>
            </form>
          )}
          <div className={styles.contactLinks}>
            <small>or contact</small>
            <a href="mailto:aharlalka28@cmc.edu">aharlalka28@cmc.edu</a>
            <a href="mailto:mghu2024@mymail.pomona.edu">mghu2024@mymail.pomona.edu</a>
          </div>
        </section>
      </div>
    </main>
  );
}

