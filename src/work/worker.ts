/** A worker of the pool (pool.ts): runs the pure jobs of jobs.ts and sends the answers back, handing buffers over rather than copying them. */
import { runJob, transferables, type Reply, type Request } from './jobs';

/** The worker's global scope, typed by hand: the webworker lib cannot be loaded beside the DOM one. */
const scope = self as unknown as { onmessage: ((e: MessageEvent<Request>) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void };
scope.onmessage = (e: MessageEvent<Request>) => {
  const { id, kind, input } = e.data;
  try {
    const output = runJob(kind, input as never);
    scope.postMessage({ id, ok: true, output } satisfies Reply, transferables(kind, output));
  } catch (err) {
    scope.postMessage({ id, ok: false, error: String((err as Error)?.message ?? err) } satisfies Reply);
  }
};
