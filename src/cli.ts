/** Runs a script's main function, printing expected failures as one line instead of a stack trace. */
export function runScript(main: () => Promise<void>): void {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? `Error: ${err.message}` : err);
    if (process.env.DEBUG) console.error(err);
    process.exitCode = 1;
  });
}
