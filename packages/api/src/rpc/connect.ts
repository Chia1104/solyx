/**
 * What a window posts one end of its channel with, which the preload forwards to the main process
 * on the IPC channel of the same name; the main process hands that end on to the backend, which
 * serves every procedure on it.
 */
export const RPC_CONNECT = "rpc:connect";
