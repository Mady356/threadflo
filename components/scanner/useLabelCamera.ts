"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createFrameDecoder,
  UnsupportedLabelDecoder,
  type FrameDecoder,
} from "@/lib/scanner/decoder";
import {
  cameraConstraints,
  cameraControls,
  nextZoom,
  NO_CAMERA_CONTROLS,
  type CameraControls,
} from "@/lib/scanner/camera-controls";
import { oncePerLabel } from "@/lib/scanner/once-per-label";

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
  const labels = useRef<ReturnType<typeof oncePerLabel> | null>(null);
  const [state, setState] = useState<CameraState>("idle");
  // Torch and zoom: offered only when this phone's camera says it has them.
  const track = useRef<MediaStreamTrack | null>(null);
  const [controls, setControls] = useState<CameraControls>(NO_CAMERA_CONTROLS);
  const [torchOn, setTorchOn] = useState(false),
    [zoom, setZoom] = useState(0);
  const stop = useCallback(() => {
    session.current++;
    running.current = false;
    track.current = null;
    setControls(NO_CAMERA_CONTROLS);
    setTorchOn(false);
    setZoom(0);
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
      const lens = media.getVideoTracks()[0];
      let offered = NO_CAMERA_CONTROLS;
      try {
        offered = cameraControls(lens?.getCapabilities?.());
      } catch {
        // A camera that cannot say what it offers gets no extra controls.
      }
      track.current = lens ?? null;
      setControls(offered);
      setZoom(offered.zoomLevels[0] ?? 0);
      const seen = (labels.current = oncePerLabel());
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
              const read = seen.see(code, performance.now());
              if (read) reading.current.onRead(read);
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
  const apply = useCallback(
    async (want: { torch?: boolean; zoom?: number }) => {
      const lens = track.current,
        constraints = cameraConstraints(controls, want);
      if (!lens || !constraints) return;
      try {
        await lens.applyConstraints(constraints as MediaTrackConstraints);
        if (track.current !== lens) return;
        if (want.torch !== undefined) setTorchOn(want.torch);
        if (want.zoom !== undefined) setZoom(want.zoom);
      } catch {
        // The camera refused: leave the button showing what the camera is really doing.
      }
    },
    [controls],
  );
  const toggleTorch = useCallback(
    () => apply({ torch: !torchOn }),
    [apply, torchOn],
  );
  const cycleZoom = useCallback(
    () => apply({ zoom: nextZoom(controls, zoom) }),
    [apply, controls, zoom],
  );
  /** Lets the label still in view be read once more. */
  const readAgain = useCallback(
    () => labels.current?.again(performance.now()),
    [],
  );
  return {
    video,
    state,
    start,
    stop,
    readAgain,
    controls,
    torchOn,
    zoom,
    toggleTorch,
    cycleZoom,
  };
}
