import { validateManifest, type ResearchAdapter } from "./contract";

const adapters = new Map<string, ResearchAdapter>();

/** Registers an adapter after checking its manifest. Provider agents call this from their adapter module. */
export function registerAdapter(adapter: ResearchAdapter) {
  const problems = validateManifest(adapter.manifest);
  if (problems.length) throw new Error(`invalid research adapter ${adapter.manifest.id}: ${problems.join("; ")}`);
  if (adapters.has(adapter.manifest.id) && adapters.get(adapter.manifest.id) !== adapter) throw new Error(`research adapter ${adapter.manifest.id} is already registered`);
  adapters.set(adapter.manifest.id, adapter);
  return adapter;
}

export function getAdapter(id: string): ResearchAdapter {
  const a = adapters.get(id);
  if (!a) throw new Error(`no research adapter registered for ${id}`);
  return a;
}

export const listAdapters = () => [...adapters.values()];
