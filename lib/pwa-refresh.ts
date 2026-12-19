"use client";

const listeners = new Set<() => void>();
let pending = 0;

export function subscribeRefreshActivity(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function hasRefreshActivity() {
  return pending > 0;
}

export function beginRefreshActivity() {
  pending += 1;
  listeners.forEach(listener => listener());
  return () => {
    pending -= 1;
    listeners.forEach(listener => listener());
  };
}
