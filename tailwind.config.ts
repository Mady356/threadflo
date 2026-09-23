import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        tf: { brand: "#8B9EC4", link: "#5C6F95", page: "#FAFAF8", card: "#FFFFFF", sunken: "#F4F3EE", border: "#E6E5DF", divider: "#EFEEE8", ink: "#1A1A2E", strong: "#0E0E1C", muted: "#45495E", subtle: "#6B6F84", healthy: "#3D7A5A", healthyFill: "#D2E2D8", watch: "#7A6418", watchFill: "#F4E6A8", urgent: "#A84444", urgentFill: "#E9C5C5" },
        // Figma Master-inspired global Satvaseekr UI standard
        paper: "#F7F3EA",
        card: "#FBF8F1",
        surface: "#F2ECE4",
        border: "#E4D9C8",

        ink: "#3D372F",
        muted: "#776F63",

        sage: "#315746",
        sageDark: "#17452F",
        sageSoft: "#EAF1EA",

        brass: "#8A6A28",
        brassSoft: "#F6EFDF",

        clay: "#B46A4A",
        urgent: "#8A4A42",
        urgentSoft: "#F3E8E5",

        // Backwards-compatible aliases mapped into the new canonical palette.
        banyan: "#17452F",
        bark: "#3D372F",
        moss: "#776F63",
        sand: "#F2ECE4",
        mist: "#EAF1EA",
        gold: "#8A6A28",
        satva: "#3D372F",
        seekr: "#17452F",
        healthy: "#2F6B45",
        watch: "#8A6A28",
        marigold: "#8A6A28",
        peacock: "#315746",
        lotus: "#8A4A42",
        leaf: "#2F6B45",
      },
      fontFamily: {
        display: ['"Tiro Devanagari Hindi"', "serif"],
        body: ["Inter", "ui-sans-serif", "system-ui"]
      },
      borderRadius: { control: "10px", card: "16px", chip: "999px" },
      boxShadow: {
        resting: "0 1px 2px rgba(26,26,46,.05)",
        overlay: "0 -12px 32px rgba(26,26,46,.12)",
        canopy: "0 1px 2px rgba(33, 30, 25, 0.035)",
        soft: "0 1px 3px rgba(33, 30, 25, 0.045)",
        satva: "0 1px 2px rgba(33, 30, 25, 0.035)"
      }
    }
  },
  plugins: []
};

export default config;
