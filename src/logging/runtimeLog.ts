// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Runtime logger.
 *
 * A single leveled `[webverse]` console channel for the RUNTIME's own
 * diagnostics: boot, world-load trace (fetch → parse → each asset → enter),
 * capability/parse reports, malformed-input warnings. DISTINCT from the
 * World API `Logging.*`, which is the sandbox-facing surface
 * world scripts call — this module is never exposed to world code.
 *
 * QUIET BY DEFAULT: the default level is `warn`, flipped verbose via the
 * `log` reserved URL param (`log=debug|info|warn|error` — unbranded, like
 * every reserved param; src/navigation/reservedParams.ts handles them). Levels order debug < info < warn < error; a level prints
 * itself and everything above it.
 *
 * HARD COMPATIBILITY CONSTRAINTS (do not regress):
 * - `warn`/`error` forward to `console.warn`/`console.error` VERBATIM (same
 *   message strings, same rest args) and always print under the default
 *   level — the unit/requirements tiers spy on `console.warn` across ~25
 *   files and must stay green byte-identically. Callers keep their existing
 *   `[webverse] ` prefix inside the message; this module never re-prefixes.
 * - The engine-boot contract line (`[webverse] engine: webgpu|webgl2`,
 *   src/engine/engineChoice.ts) deliberately does NOT route through this
 *   gate — it is a stable machine-readable contract the e2e asserts and must
 *   print by default, so bootstrap.ts keeps its direct console.info call.
 *
 * Zero imports, main-bundle, DOM-free (safe from any module incl. src/veml).
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/** Quiet by default: a normal world load produces no info/debug noise. */
export const DEFAULT_LOG_LEVEL: LogLevel = 'warn';

let currentLevel: LogLevel = DEFAULT_LOG_LEVEL;

/** The active level (observability/testing). */
export function currentLogLevel(): LogLevel {
  return currentLevel;
}

/** Set the active level programmatically (tests; future embedder API). */
export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

/**
 * Initialize the level from a raw `log` reserved-param value. Absent (null),
 * empty, or invalid values fall back to the default — never throws (a bad
 * param must not take the page down). Own-property
 * `hasOwnProperty` guard so a wire value like `constructor` can't resolve to a
 * prototype member.
 *
 * The raw value is resolved from the APP url (search OR hash) by the
 * page consumer via src/navigation/reservedParams.ts; `initLogLevelFromSearch`
 * stays a thin wrapper for the search-only call sites/tests.
 */
export function initLogLevel(rawValue: string | null): LogLevel {
  const normalized = rawValue?.toLowerCase() ?? '';
  currentLevel = Object.prototype.hasOwnProperty.call(LEVEL_RANK, normalized)
    ? (normalized as LogLevel)
    : DEFAULT_LOG_LEVEL;
  return currentLevel;
}

/**
 * Initialize the level from a URL search string (`?log=debug`). Absent,
 * empty, or invalid values fall back to the default — never throws.
 */
export function initLogLevelFromSearch(search: string): LogLevel {
  let value: string | null = null;
  try {
    value = new URLSearchParams(search).get('log');
  } catch {
    value = null;
  }
  return initLogLevel(value);
}

function emit(
  level: LogLevel,
  method: 'debug' | 'info' | 'warn' | 'error',
  message: string,
  args: unknown[],
): void {
  if (LEVEL_RANK[level] < LEVEL_RANK[currentLevel]) return;
  // Verbatim forwarding — message + rest args untouched (console-spy contract).
  console[method](message, ...args);
}

/** The leveled channel. Messages carry their own `[webverse] ` prefix. */
export const log = {
  debug(message: string, ...args: unknown[]): void {
    emit('debug', 'debug', message, args);
  },
  info(message: string, ...args: unknown[]): void {
    emit('info', 'info', message, args);
  },
  warn(message: string, ...args: unknown[]): void {
    emit('warn', 'warn', message, args);
  },
  error(message: string, ...args: unknown[]): void {
    emit('error', 'error', message, args);
  },
};
