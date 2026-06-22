import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Warm premium textile ledger palette
        paper: "#F7F3EA",
        card: "#FFFFFF",
        surface: "#F0EADD",
        border: "#D8CDBC",

        ink: "#211E19",
        muted: "#776F63",

        sage: "#3F6F5A",
        sageDark: "#315746",
        sageSoft: "#E7F0EA",

        brass: "#9A7A43",
        brassSoft: "#F3E8D0",

        clay: "#B46A4A",
        urgent: "#963A2F",
        urgentSoft: "#F6E7E3",

        // Backwards-compatible aliases mapped into the new canonical palette.
        banyan: "#3F6F5A",
        bark: "#211E19",
        moss: "#776F63",
        sand: "#F0EADD",
        mist: "#E7F0EA",
        gold: "#9A7A43",
        satva: "#211E19",
        seekr: "#3F6F5A",
        healthy: "#3F6F5A",
        watch: "#9A7A43",
        marigold: "#9A7A43",
        peacock: "#3F6F5A",
        lotus: "#963A2F",
        leaf: "#3F6F5A",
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
