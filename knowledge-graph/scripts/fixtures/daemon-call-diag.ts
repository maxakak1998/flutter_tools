/**
 * STUB (red run of daemon-call-diag-test.ts): `call()` rethrows and prints the error message only.
 */
export interface DaemonCallDeps { url: string; pidFile: string; logFile: string; print: (line: string) => void }

export function makeDaemonCaller(deps: DaemonCallDeps): (method: string, params: unknown) => Promise<unknown> {
  return async (method, params) => {
    const { rpcCall } = await import('../../dist/client.js');
    try { return await rpcCall(deps.url, method, params); } catch (e) { deps.print((e as Error).message); throw e; }
  };
}
