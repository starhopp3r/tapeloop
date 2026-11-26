// The directory TapeLoop was started in: the shell's directory. It is read once, here, when the
// launcher starts, and nowhere else (scripts/test/no-process-cwd.test.ts): after /new-project
// opens a project elsewhere the process's own directory is still this one, so the session's
// directory, not the process's, is where TapeLoop works (ADR 0002, Amendments, 2026-11-26). The
// launcher uses this for its own subcommands (`tapeloop new`, `tapeloop doctor`) and for the
// closing note that names the shell's directory.

/** The directory TapeLoop was started in, read when the launcher started. */
export const STARTUP_DIRECTORY: string = process.cwd();
