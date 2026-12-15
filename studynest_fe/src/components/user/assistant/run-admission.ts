/** Keep admission observable so a stop can cancel a run whose POST is in flight. */
export async function admitRun<T extends {id: string}>(
  create: () => Promise<T>, cancel: (id: string) => Promise<unknown>, signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  const run = await create();
  if (signal.aborted) {
    await cancel(run.id);
    signal.throwIfAborted();
  }
  return run;
}
