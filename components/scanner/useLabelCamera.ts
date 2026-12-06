"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createFrameDecoder,
  UnsupportedLabelDecoder,
  type FrameDecoder,
} from "@/lib/scanner/decoder";

type CameraState =
  "idle" | "starting" | "active" | "denied" | "unsupported" | "interrupted";
export function useLabelCamera(
  open: boolean,
  paused: boolean,
  onRead: (value: string) => void,
) {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stream = useRef<MediaStream | null>(null),
    running = useRef(false),
    resume = useRef(false);
  const reading = useRef({ paused, onRead });
  reading.current = { paused, onRead };
  const [state, setState] = useState<CameraState>("idle");
  const stop = useCallback(() => {
    session.current++;
    running.current = false;
    if (timer.current !== null) clearTimeout(timer.current);
    if (stream.current)
      for (const track of stream.current.getTracks()) {
        track.onended = null;
        track.stop();
      }
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);
  const start = useCallback(async () => {
    if (running.current || document.hidden) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      setState("unsupported");
      return;
    }
    const id = ++session.current;
    running.current = true;
    resume.current = true;
    setState("starting");
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (session.current !== id) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = media;
      let decode: FrameDecoder;
      try {
        decode = await createFrameDecoder();
      } catch (error) {
        if (id === session.current) {
          stop();
          resume.current = false;
          setState(
            error instanceof UnsupportedLabelDecoder
              ? "unsupported"
              : "interrupted",
          );
        }
        return;
      }
      if (session.current !== id) return;
      const el = video.current;
      if (!el) throw Error("Camera preview unavailable");
      el.srcObject = media;
      await el.play();
      if (session.current !== id) return;
      const interrupted = () => {
        if (id === session.current) {
          stop();
          setState("interrupted");
        }
      };
      media.getVideoTracks().forEach((track) => {
        track.onended = interrupted;
      });
      setState("active");
      let previous = "",
        emptySince = 0;
      const next = async () => {
        if (session.current !== id) return;
        if (
          !reading.current.paused &&
          el.readyState >= 2 &&
          el.videoWidth > 0
        ) {
          try {
            const code = await decode(el);
            if (session.current !== id) return;
            if (!reading.current.paused) {
              if (code) {
                emptySince = 0;
                if (code !== previous) {
                  previous = code;
                  reading.current.onRead(code);
                }
              } else {
                emptySince ||= performance.now();
                if (performance.now() - emptySince > 350) previous = "";
              }
            }
          } catch (error) {
            if (error instanceof UnsupportedLabelDecoder) {
              stop();
              resume.current = false;
              setState("unsupported");
              return;
            }
            interrupted();
            return;
          }
        }
        if (session.current === id)
          timer.current = setTimeout(() => void next(), 175);
      };
      void next();
    } catch (e) {
      if (session.current !== id) return;
      stop();
      const name = e instanceof Error ? e.name : "";
      resume.current = false;
      setState(
        name === "NotAllowedError" || name === "SecurityError"
          ? "denied"
          : name === "NotFoundError"
            ? "unsupported"
            : "interrupted",
      );
    }
  }, [stop]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const check = async () => {
      if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
        setState("unsupported");
        return;
      }
      try {
        const permission = await navigator.permissions.query({
          name: "camera" as PermissionName,
        });
        if (!live || running.current || document.hidden) return;
        if (permission.state === "granted") void start();
        else if (permission.state === "denied") setState("denied");
        else setState("idle");
      } catch {
        // Safari can expose device labels after a real grant even when querying the permission is unsupported.
        const known = await navigator.mediaDevices
          .enumerateDevices?.()
          .catch(() => []);
        if (live && known?.some((d) => d.kind === "videoinput" && d.label))
          void start();
      }
    };
    const background = () => {
      stop();
      setState("idle");
    };
    const foreground = () => {
      if (!document.hidden) {
        if (resume.current) void start();
        else void check();
      }
    };
    const visibility = () => {
      if (document.hidden) background();
      else foreground();
    };
    setState("idle");
    void check();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", background);
    window.addEventListener("pageshow", foreground);
    return () => {
      live = false;
      resume.current = false;
      stop();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", background);
      window.removeEventListener("pageshow", foreground);
    };
  }, [open, start, stop]);
  return { video, state, start, stop };
}
