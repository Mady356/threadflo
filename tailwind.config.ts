import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#1A1A2E",
        satva: "#1A1A2E",
        seekr: "#8B9EC4",
        healthy: "#3D7A5A",
        watch: "#E6C75A",
        urgent: "#A84444",
        clay: "#A84444",
        marigold: "#E6C75A",
        peacock: "#8B9EC4",
        lotus: "#A84444",
        leaf: "#3D7A5A",
        mist: "#F2F3F0",
        paper: "#FAFAF8"
      },
      fontFamily: {
        display: ['"Tiro Devanagari Hindi"', "serif"],
        body: ["Inter", "ui-sans-serif", "system-ui"]
      },
      boxShadow: {
        soft: "0 18px 50px rgba(26, 26, 46, 0.08)",
        satva: "0 14px 36px rgba(26, 26, 46, 0.07)"
      }
    }
  },
  plugins: []
};

export default config;
