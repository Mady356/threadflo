// The engine does the printing. If it stops, start it again by itself: soon at
// first, then less often, so a broken install cannot spin.
const delays = [1000, 5000, 15000, 60000];
const steadyMs = 60000;
function restartPolicy(now = Date.now) {
  let failures = 0, startedAt = 0;
  return {
    started() { startedAt = now(); },
    nextDelay() {
      if (startedAt && now() - startedAt >= steadyMs) failures = 0;
      return delays[Math.min(failures++, delays.length - 1)];
    },
  };
}
module.exports = { restartPolicy };
