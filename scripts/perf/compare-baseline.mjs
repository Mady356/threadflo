/** Reporting comparison. A regression is an absolute jump past noise, or a 25% jump once the baseline is at least 5ms. */
export function legacyIgnoredShortBaseline(previous, journey) {
  if (!previous || previous.p50 < 5) return [];
  const change = (journey.p50 - previous.p50) / previous.p50;
  return change > 0.25 && journey.samples >= 30 ? [{ name: journey.name }] : [];
}

export function compareJourneys(current, baseline) {
  return current.flatMap(journey => {
    const previous = baseline.find(row => row.name === journey.name);
    if (!previous || journey.samples < 30 || previous.samples < 30) return [];
    const delta = journey.p50 - previous.p50;
    const noise = Math.max(2, (previous.stdev || 0) * 3);
    const absolute = delta >= 5 && delta >= noise;
    const relative = previous.p50 >= 5 && delta / previous.p50 > 0.25;
    return absolute || relative ? [{ name: journey.name, before: previous.p50, after: journey.p50, deltaMs: Math.round(delta * 100) / 100 }] : [];
  });
}
