import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        tf: { brand: "var(--tf-primary)", link: "var(--tf-primary-dark)", page: "var(--tf-background)", card: "var(--tf-card)", sunken: "var(--tf-surface)", border: "var(--tf-border)", divider: "var(--tf-border)", ink: "var(--tf-ink)", strong: "var(--tf-ink)", muted: "var(--tf-muted)", subtle: "var(--tf-muted)", healthy: "var(--tf-primary)", healthyFill: "var(--tf-primary-soft)", watch: "var(--tf-warning)", watchFill: "var(--tf-warning-soft)", urgent: "var(--tf-danger)", urgentFill: "var(--tf-danger-soft)" },
        // Figma Master-inspired global Satvaseekr UI standard
        paper: "var(--tf-paper)",
        card: "var(--tf-card)",
        surface: "var(--tf-surface)",
        border: "var(--tf-border)",

        ink: "var(--tf-ink)",
        muted: "var(--tf-muted)",

        sage: "var(--tf-primary)",
        sageDark: "var(--tf-primary-dark)",
        sageSoft: "var(--tf-primary-soft)",

        brass: "var(--tf-warning)",
        brassSoft: "var(--tf-warning-soft)",

        clay: "var(--tf-warning)",
        urgent: "var(--tf-danger)",
        urgentSoft: "var(--tf-danger-soft)",

        // Backwards-compatible aliases mapped into the new canonical palette.
        banyan: "var(--tf-primary-dark)",
        bark: "var(--tf-ink)",
        moss: "var(--tf-muted)",
        sand: "var(--tf-surface)",
        mist: "var(--tf-primary-soft)",
        gold: "var(--tf-warning)",
        satva: "var(--tf-ink)",
        seekr: "var(--tf-primary-dark)",
        healthy: "var(--tf-primary)",
        watch: "var(--tf-warning)",
        marigold: "var(--tf-warning)",
        peacock: "var(--tf-primary)",
        lotus: "var(--tf-danger)",
        leaf: "var(--tf-primary)",
      },
      fontFamily: {
        display: ["Inter", '"Tiro Devanagari Hindi"', "sans-serif"],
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
