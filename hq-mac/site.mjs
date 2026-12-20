// The ChatGPT-hosted HQ site is retired. Everything that needed its routes (mac7*
// scan, queue and loops, macPRs, macNext/macPlan/macSelected, macSync/macRead) is
// off behind this one switch. main.swift mirrors it as `siteFeatures`. Turning it
// on is not enough to bring them back: the routes no longer exist, and the Swift
// transport reaches only the six hq-worker routes.
export const SITE_FEATURES=false;
export const retired='Not available. This feature needed the retired HQ site.';
export async function siteCall(){throw Object.assign(Error('Unavailable'),{status:410})}
