/**
 * Evidence each release gate needs. Derived from docs/release/PRODUCTION_ROLLOUT_PLAN.md (§2–§9),
 * docs/release/WRITER_INVENTORY_AND_PAUSE.md and docs/release/preflight-readonly.sql. The steward
 * names missing evidence; it never decides that a gate is passed.
 */
export type EvidenceRequirement = {
  kind: string;
  description: string;
  maxAgeHours?: number;
};

export const GATE_EVIDENCE: Record<string, EvidenceRequirement[]> = {
  operator_inspection: [
    {
      kind: "operator_readonly_output",
      description:
        "Operator's pinned read-only closeout and catalog query output (OPERATOR_INSPECTION_HANDOFF.md).",
    },
    {
      kind: "target_identity_confirmation",
      description:
        "Operator confirmation that the database project is the intended production target.",
    },
  ],
  fresh_metadata: [
    {
      kind: "migration_history_observation",
      description:
        "Migration history and catalog observed on the target within 24 hours.",
      maxAgeHours: 24,
    },
  ],
  migration_manifest: [
    {
      kind: "rollout_manifest",
      description:
        "rollout-manifest.json built by scripts/release/build-manifest.ts from the fresh baseline (file SHA-256 pinned).",
    },
  ],
  restored_copy_rehearsal: [
    {
      kind: "rehearsal_report",
      description:
        "Phases 1–2 on an isolated restored copy, with per-file durations (RESTORED_COPY_REHEARSAL.md).",
    },
    {
      kind: "interruption_drill",
      description: "Resume and restore-to-restore-point both practised.",
    },
  ],
  backup_restore_point: [
    {
      kind: "pitr_confirmation",
      description: "Backup/PITR availability confirmed for the target.",
    },
    {
      kind: "restore_test",
      description: "A restore was tested before the window.",
    },
  ],
  security_phase: [
    {
      kind: "security_file_recorded",
      description:
        "20261124064921 recorded in migration history by the release runner.",
    },
    {
      kind: "effective_privileges_verified",
      description: "Stock EXECUTE and view SELECT verified service-only.",
    },
  ],
  data_preflight: [
    {
      kind: "preflight_output",
      description:
        "docs/release/preflight-readonly.sql output with every *_violations count 0, run inside the window.",
      maxAgeHours: 6,
    },
  ],
  write_pause: [
    {
      kind: "writer_confirmations",
      description:
        "W4/W5/W7 writer confirmations from WRITER_INVENTORY_AND_PAUSE.md §1.",
    },
    {
      kind: "drain_check",
      description:
        "Two equal write-counter samples ≥ 60 s apart and no active application sessions.",
    },
  ],
  post_checks: [
    {
      kind: "post_check_output",
      description:
        "Pinned queries and target analysis show every manifest file applied with no drift.",
    },
    {
      kind: "security_posture_output",
      description: "security-posture.sql output after the forward phase.",
    },
  ],
  smoke_test: [
    {
      kind: "owner_smoke_test",
      description:
        "Owner smoke test on the released environment, with the deployment id.",
    },
  ],
  deployment_authorization: [
    {
      kind: "founder_approval",
      description:
        "Recorded founder approval naming the exact SHA and environment.",
    },
    {
      kind: "deployment_hold_change",
      description:
        "Reviewed change to vercel.json git.deploymentEnabled, or a named manual deployment.",
    },
  ],
};

export const WAIVER_EVIDENCE: EvidenceRequirement = {
  kind: "founder_waiver",
  description: "Recorded founder decision waiving this gate, with its reason.",
};

/** Added by the steward when the ledger shows main needs schema the environment lacks. */
export const SCHEMA_FIRST: EvidenceRequirement[] = [
  {
    kind: "migration_history_observation",
    description:
      "Fresh migration history showing every version main needs is applied before main is promoted.",
    maxAgeHours: 24,
  },
];
