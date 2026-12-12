// In-memory pub/sub shared by the API routes. Kept on globalThis so dev hot-reload
// and separate route modules all see the same set of listeners.
import type { Stamped, StudioEvent } from './types';

type Listener = (ev: Stamped) => void;
const g = globalThis as typeof globalThis & { __agencyBus?: { clients: Set<Listener> } };
const bus = (g.__agencyBus ??= { clients: new Set() });

export function publish(ev: StudioEvent): number {
  const msg: Stamped = { ...ev, at: Date.now() };
  for (const send of bus.clients) send(msg);
  return bus.clients.size;
}

export function subscribe(send: Listener): () => void {
  bus.clients.add(send);
  return () => bus.clients.delete(send);
}
