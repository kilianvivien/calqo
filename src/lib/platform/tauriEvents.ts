/** Listen to what the Mac app sends to this window. `listen` from the event
 * module would also hear what it sends to the others. */
export async function listenHere<T>(
  event: string,
  run: (payload: T) => void,
): Promise<() => void> {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().listen<T>(event, ({ payload }) => run(payload));
}
