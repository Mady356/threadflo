// The label camera sees the same label many times a second. A label is read once, and not again until it
// has been out of view. "Scan again" lifts that once, for the label a person is still holding.

/** Out of view this long, a label counts as new. */
const GONE_MS = 350;
/** After "Scan again" the same label waits this long: time to see the camera is on, or to move to another label. */
const AGAIN_MS = 1200;

export function oncePerLabel() {
  let previous = "", goneSince = 0, againFrom = 0;
  return {
    /** What the camera sees at this moment. Returns the code to look up, or null when there is nothing new to read. */
    see(code: string | undefined, now: number) {
      if (!code) {
        goneSince ||= now;
        if (now - goneSince > GONE_MS) previous = "";
        return null;
      }
      goneSince = 0;
      if (code === previous && (!againFrom || now < againFrom)) return null;
      previous = code;
      againFrom = 0;
      return code;
    },
    /** "Scan again": the label still in view may be read once more. */
    again(now: number) {
      againFrom = now + AGAIN_MS;
    },
  };
}
