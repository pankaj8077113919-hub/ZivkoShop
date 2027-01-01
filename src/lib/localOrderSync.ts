export const createLocalFallbackOrder = (payload: any = {}) => ({
  id: payload?.id || "local-" + Date.now(),
  status: "pending_sync",
  createdAt: new Date().toISOString(),
  ...payload,
});
export const saveLocalFallbackOrder = (_order: any) => {};
