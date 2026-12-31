const CHANNEL_NAME = 'zk_dispatch_sync_v1';
const listeners = new Set<(msg: unknown) => void>();

let bc: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  try {
    bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = (event) => {
      listeners.forEach((fn) => {
        try {
          fn(event?.data);
        } catch {}
      });
    };
  } catch {
    bc = null;
  }
}

export const notifyDispatchUpdated = (msg?: unknown): void => {
  const payload = msg ?? { ts: Date.now() };
  listeners.forEach((fn) => {
    try {
      fn(payload);
    } catch {}
  });
  if (bc) {
    try {
      bc.postMessage(payload);
    } catch {}
  }
};

export const subscribeDispatchUpdates = (handler: (msg: unknown) => void): (() => void) => {
  if (typeof handler !== 'function') return () => {};
  listeners.add(handler);
  return () => {
    listeners.delete(handler);
  };
};
