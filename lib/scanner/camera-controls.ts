// Torch and zoom for the label camera. A control is offered only when the phone's
// own camera says it can do it; anywhere else the scanner looks and works as before.

/** What `MediaStreamTrack.getCapabilities()` returns. Browsers that have torch and zoom add `torch` and `zoom` to it. */
export type CameraCapabilities = unknown;

export type CameraControls = {
  /** The camera has a light that can be switched on. */
  torch: boolean;
  /** Zoom values to offer, lowest first: the normal view, then twice as close. Empty when zoom is not offered. */
  zoomLevels: number[];
};

export const NO_CAMERA_CONTROLS: CameraControls = { torch: false, zoomLevels: [] };

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Which controls to show for a camera, from what `MediaStreamTrack.getCapabilities()` reports. */
export function cameraControls(capabilities: CameraCapabilities): CameraControls {
  if (!capabilities || typeof capabilities !== "object") return NO_CAMERA_CONTROLS;
  // Browsers report `torch: true` or a list such as `[false, true]`; a camera with no light reports nothing or `[false]`.
  const offered = capabilities as { torch?: unknown; zoom?: unknown };
  const torch = offered.torch === true || (Array.isArray(offered.torch) && offered.torch.includes(true));
  const range = offered.zoom && typeof offered.zoom === "object" ? (offered.zoom as { min?: unknown; max?: unknown }) : null;
  const min = number(range?.min), max = number(range?.max);
  // "1x" is the normal view, never a wide-angle lens below it. Zoom is offered only when the camera can double it.
  const normal = min === null ? null : Math.max(min, 1);
  const zoomLevels = normal !== null && max !== null && max >= normal * 2 ? [normal, normal * 2] : [];
  return { torch, zoomLevels };
}

/** The name shown for a zoom level: "1x" for the normal view, "2x" for twice as close. */
export function zoomLabel(controls: CameraControls, zoom: number) {
  const normal = controls.zoomLevels[0];
  return normal ? `${Math.round((zoom / normal) * 10) / 10}x` : "1x";
}

/** The zoom level the zoom button moves to next, going round. */
export function nextZoom(controls: CameraControls, zoom: number) {
  const levels = controls.zoomLevels;
  return levels.length ? levels[(Math.max(levels.indexOf(zoom), 0) + 1) % levels.length] : zoom;
}

/**
 * What to hand to `track.applyConstraints()`. Returns null when the camera does
 * not offer what was asked for, so nothing is ever sent to a camera that cannot do it.
 */
export function cameraConstraints(controls: CameraControls, want: { torch?: boolean; zoom?: number }) {
  const set: { torch?: boolean; zoom?: number } = {};
  if (want.torch !== undefined && controls.torch) set.torch = want.torch;
  if (want.zoom !== undefined && controls.zoomLevels.includes(want.zoom)) set.zoom = want.zoom;
  return Object.keys(set).length ? { advanced: [set] } : null;
}
