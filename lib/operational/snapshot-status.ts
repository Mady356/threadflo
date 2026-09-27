/** Set when the operational query reports a capped snapshot. */
let complete = true;

export function setOperationalSnapshotComplete(value: boolean) {
  complete = value;
}

export function isOperationalSnapshotComplete() {
  return complete;
}
