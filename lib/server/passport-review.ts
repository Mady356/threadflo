import { createHash } from "node:crypto";
import { appendManual, reviewCandidate } from "@/lib/smart-capture/profile";
import {
  validateProfile,
  targetKey,
  acceptedProjection,
} from "@/lib/smart-capture/validation";
import type {
  ClothingProfile,
  Target,
} from "@/lib/smart-capture/generated/clothing-profile";
import { AuthError } from "./auth";
export type PassportEdit = {
  action: "set" | "accept" | "reject" | "clear";
  target: Target;
  attribute: string;
  observationId?: string;
  value?: unknown;
  note?: string;
};
export type PassportReview = {
  operationId: string;
  revision: number;
  edits: PassportEdit[];
};
/** One profile CAS publishes selections, append-only evidence and audit together. */
export function applyPassportReview(
  profile: ClothingProfile,
  body: PassportReview,
  actor: string,
  at: string,
) {
  if (
    !/^[a-f0-9-]{36}$/i.test(body.operationId || "") ||
    !Array.isArray(body.edits) ||
    !body.edits.length ||
    body.edits.length > 12
  )
    throw new AuthError("Invalid review operation.", 400);
  const hash = createHash("sha256")
    .update(
      JSON.stringify({ actor, revision: body.revision, edits: body.edits }),
    )
    .digest("hex");
  const prefix = `passport:${body.operationId}:`,
    key = `${prefix}${hash}`;
  const replay = profile.review_events.find((e) =>
    e.decision_id.startsWith(prefix),
  );
  if (replay) {
    if (!replay.decision_id.startsWith(key + ":"))
      throw new AuthError(
        "Operation identity already used for different choices.",
        409,
      );
    return { document: profile, replay: true };
  }
  if (body.revision !== profile.revision)
    throw new AuthError(
      "Profile changed. Your choices are kept; review the current values before saving again.",
      409,
    );
  let document = profile;
  const touched = new Set<string>();
  for (const [i, edit] of Array.from(body.edits.entries())) {
    const field = targetKey(edit.target, edit.attribute);
    if (touched.has(field))
      throw new AuthError("Choose one change per region and attribute.", 400);
    touched.add(field);
    let observation = edit.observationId
      ? document.observations.find(
          (o) => o.observation_id === edit.observationId,
        )
      : undefined;
    if (
      observation &&
      targetKey(observation.target, observation.attribute_key) !== field
    )
      throw new AuthError("Observation belongs to another field.", 400);
    if (edit.action === "set") {
      if (
        ![
          "colour.primary",
          "colour.shade_label",
          "pattern.family",
          "motif.family",
          "work.appearance",
        ].includes(edit.attribute)
      )
        throw new AuthError(
          "Use the existing detail editor for this attribute.",
          400,
        );
      const id = `${key}:observation:${i}`;
      document = appendManual(
        document,
        {
          target: edit.target,
          attribute_key: edit.attribute,
          availability: "value",
          value: edit.value,
          basis: "staff_observed",
          note:
            edit.note ||
            "User-supplied catalogue label; photograph unchanged. Not a physical calibration.",
        },
        actor,
        id,
        at,
      );
      observation = document.observations.find((o) => o.observation_id === id);
    } else if (edit.action === "clear")
      observation = acceptedProjection(document).get(field);
    if (!observation)
      throw new AuthError(
        "Choose a current observation or reviewed value.",
        400,
      );
    document = reviewCandidate(
      document,
      {
        revision: document.revision,
        action: edit.action === "set" ? "accept" : edit.action,
        observationId: observation.observation_id,
      },
      actor,
      `${key}:${i}`,
      at,
    );
  }
  document.revision = profile.revision + 1;
  return { document: validateProfile(document), replay: false };
}
