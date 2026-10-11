import type { ReportResult } from "@/lib/intelligence/reports";
import { money } from "../ui";

/** A presentation of the saved report groups, never a separate calculation. */
export function ReportChart({ result }: { result: ReportResult }) {
  const groups = result.groups;
  const max = Math.max(1, ...groups.map((g) => g.total));
  const width = 260 / Math.max(1, groups.length);
  const indices = new Set([
    0,
    Math.floor((groups.length - 1) / 3),
    Math.floor((2 * (groups.length - 1)) / 3),
    groups.length - 1,
  ]);
  const compact = (n: number) =>
    n >= 100000
      ? `${(n / 100000).toFixed(1)}L`
      : n >= 1000
        ? `${Math.round(n / 1000)}k`
        : String(Math.round(n));
  return (
    <figure className="in-chart-card">
      <figcaption>
        {result.definition.kind === "sales"
          ? "Recorded sales"
          : "Recorded value"}{" "}
        over time
      </figcaption>
      <svg
        viewBox="0 0 320 205"
        role="img"
        aria-label={`${result.title}: ${groups.length} time periods. Exact values are available in Table view.`}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line
              x1="45"
              x2="309"
              y1={168 - f * 144}
              y2={168 - f * 144}
              stroke="#e9ebf1"
            />
            <text
              x="38"
              y={172 - f * 144}
              textAnchor="end"
              fill="#707b96"
              fontSize="10"
            >
              {compact(max * f)}
            </text>
          </g>
        ))}
        {groups.map((g, i) => (
          <g key={g.label}>
            <rect
              x={47 + i * width}
              y={168 - (144 * Math.max(0, g.total)) / max}
              width={Math.max(0.5, width * 0.65)}
              height={(144 * Math.max(0, g.total)) / max}
              rx="1"
              fill="#9bb4d7"
            >
              <title>
                {g.label}: {money(g.total)}
              </title>
            </rect>
            {indices.has(i) && (
              <text
                x={47 + (i + 0.3) * width}
                y="190"
                textAnchor={
                  i === 0 ? "start" : i === groups.length - 1 ? "end" : "middle"
                }
                fontSize="10"
                fill="#707b96"
              >
                {g.label.slice(5)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </figure>
  );
}
