const base = require("./package.json").build;
if (
  process.env.THREADFLO_BRIDGE_SIGNED_RELEASE !== "true" ||
  !process.env.THREADFLO_BRIDGE_PUBLISHER
)
  throw Error("Signed release policy and certificate publisher required");
module.exports = {
  ...base,
  forceCodeSigning: true,
  win: {
    ...base.win,
    signAndEditExecutable: true,
    publisherName: [process.env.THREADFLO_BRIDGE_PUBLISHER],
  },
  publish: {
    provider: "generic",
    url: "https://updates.threadflo.in/bridge/electron/",
  },
};
