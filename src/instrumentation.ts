/**
 * Runs once when the server starts. The work that does not wait for a visitor
 * (sample videos in the current look, clips a restart cut off, match reports
 * still owed) begins here instead of at the first request.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startBackgroundWork } = await import('./server/pipeline');
    startBackgroundWork();
  }
}
