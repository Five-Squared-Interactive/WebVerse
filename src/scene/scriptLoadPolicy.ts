// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Script-load policy (§8.3/§4.4) — the security gates every declared
 * world script passes through before the sandbox sees a byte. Kept apart
 * from worldSession so the guards are directly unit-testable rather than
 * buried in a private helper.
 *
 * Zero Babylon/engine imports; pure platform (URL, crypto.subtle, fetch
 * types).
 */

/**
 * Does a script's resolved URL sit on a different origin than the world
 * document? A security guard FAILS CLOSED: an unparseable URL on EITHER
 * side is treated as cross-origin (integrity required) — never open. The
 * common cases stay cheap and exact: both URLs parse in every real browser
 * (relative refs were already resolved against the world URL upstream).
 */
export function isCrossOrigin(resolved: string, worldUrl: string): boolean {
  try {
    const base = new URL(worldUrl, globalThis.location?.href ?? 'http://localhost/');
    const target = new URL(resolved, base);
    return target.origin !== base.origin;
  } catch {
    return true; // fail closed — require integrity when in doubt
  }
}

/**
 * §4.4 integrity verification over the fetched bytes. Returns null on pass,
 * else a short failure description. §4.4 defers to subresource-integrity,
 * whose VALUE IS A LIST: whitespace-separated `sha256|384|512-<base64>`
 * tokens, and any well-formed token whose digest matches passes. No
 * well-formed token at all (an EMPTY value included) FAILS — the spec makes
 * an empty value load failure, never equivalent to omission. Base64 is
 * compared in canonical padded form (an unpadded token fails closed).
 */
export async function integrityFailure(
  integrity: string,
  bytes: ArrayBuffer,
): Promise<string | null> {
  const tokens = integrity
    .trim()
    .split(/\s+/)
    .map((t) => /^sha(256|384|512)-([A-Za-z0-9+/=]+)$/.exec(t))
    .filter((m): m is RegExpExecArray => m !== null);
  if (tokens.length === 0) return 'value invalid';
  for (const m of tokens) {
    const digest = await crypto.subtle.digest(`SHA-${m[1]}`, bytes);
    const b64 = btoa(String.fromCharCode(...new Uint8Array(digest)));
    if (b64 === m[2]) return null;
  }
  return 'mismatch';
}

/** Default per-script LOAD bound (§8.3: "MUST bound each script load with a
 * timeout, shell-chosen; a timed-out script counts as failed"). Distinct
 * from the sandbox EXECUTION deadline — this bounds the network. */
export const SCRIPT_LOAD_TIMEOUT_MS = 15_000;

/**
 * How long the world waits for the script engine to start before entering with its scripts off. Starting it
 * fetches and compiles about 1 MB of WebAssembly, so the wait is generous; it exists for an engine that can never
 * start (a page policy that refuses WebAssembly), which must not leave a visitor on the loading screen for good.
 */
export const SCRIPT_ENGINE_START_MS = 30_000;

/**
 * Run a script-load `work` function under the §8.3 bound. The timer both
 * REJECTS the race (so the loader records a failure even when the injected
 * fetch ignores abort signals — test doubles) and fires the AbortController
 * handed to `work` (so a real fetch releases its socket rather than hanging
 * for the world session's life — re-review flag 3).
 */
export async function loadWithTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`script load timed out after ${timeoutMs} ms (§8.3)`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
