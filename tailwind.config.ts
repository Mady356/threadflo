import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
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
      boxShadow: {
        canopy: "0 1px 2px rgba(33, 30, 25, 0.035)",
        soft: "0 1px 3px rgba(33, 30, 25, 0.045)",
        satva: "0 1px 2px rgba(33, 30, 25, 0.035)"
      }
    }
  },
  plugins: []
};

export default config;
