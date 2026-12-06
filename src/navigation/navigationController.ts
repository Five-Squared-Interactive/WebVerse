// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * NavigationController.
 *
 * THE SEAM (conformance F.7): every navigation input — programmatic
 * `navigate` (portals, `World.LoadWorld`, the
 * `__webverse` hook), a `hashchange`/`popstate` (user hash edits, browser
 * Back/Forward), and boot-from-hash — converges on ONE reconcile step that
 * performs at most one world transition. The WEB backing here rides the URL
 * hash + History API (the browser's own chrome IS the UI — no in-page address
 * bar or back/forward buttons); a future NATIVE client backs the
 * same interface with its own history stacks (Multibar-style chrome). The
 * hash format and reconcile semantics are this shell's own, not modelled on
 * any earlier client.
 *
 * The controller drives `session.loadWorld` / `session.unloadWorld` ONLY. It
 * never bypasses the worldSession lifecycle (generation guard, op-queue
 * serialization, deterministic teardown — the session's existing
 * unload→load contract) and never talks to the feedback surface (the surface
 * reacts to the session's `onLifecycle` events, so navigation lights it up
 * automatically).
 *
 * THE DOUBLE-FIRE GUARD (the core correctness): `reconcile()` reads the LIVE
 * `host.location.hash` — NEVER a hashchange event's `newURL` — parses the
 * target, and no-ops when it equals `currentTarget` (exact string compare, no
 * URL normalization: two spellings are two targets, dumb and predictable).
 * `navigate(url)` sets `currentTarget` FIRST, then writes the hash, then
 * loads directly — so its own asynchronous hashchange echo reconciles to a
 * no-op. Reading the live hash (not the event) also defuses the STALE-ECHO
 * race: two `navigate` calls before either echo processes leave the live hash
 * at the second target, so BOTH echoes no-op (an event-URL comparison would
 * fire a third, phantom load). Overlapping loads themselves are the session's
 * domain: `loadWorld` calls serialize on its op-queue and the generation
 * guard disposes superseded partials — the controller's only job is that no
 * EXTRA load is ever born from an echo.
 *
 * Listener choice: `hashchange` only. Every app history entry differs only by
 * fragment (clear() rewrites the same path via pushState), so any Back/
 * Forward traversal that matters fires `hashchange`; a separate `popstate`
 * handler would just double-invoke reconcile (harmlessly, but pointlessly).
 * Both events are handled — this is where both are routed through one
 * listener.
 *
 * The no-hash state IS the no-world scene. Traversing Back to the
 * app's initial hash-less entry unloads to the test scene (the app's neutral
 * home; self-boot HTML worlds define their own entry).
 * A malformed/undecodable `world-url` value needs no special casing: the
 * lenient codec yields a garbage TARGET, the session's fetch failure emits
 * `load-failed`, and the feedback surface's error card paints — never a crash.
 *
 * Zero Babylon imports; main-bundle; the host is a minimal structural slice
 * of `window` so unit tests drive a scripted fake (deterministic echoes).
 */
import type { VemlParseResult } from '../veml/parser';
import { formatWorldUrlHash, parseWorldUrlHash } from './worldUrlHash';

/** The minimal structural slice of `window` the web backing needs. */
export interface NavigationHost {
  location: { hash: string; pathname: string; search: string };
  history: { pushState(data: unknown, unused: string, url?: string): void };
  addEventListener(type: 'hashchange', listener: () => void): void;
  removeEventListener(type: 'hashchange', listener: () => void): void;
}

/** The minimal structural slice of the world session the controller drives. */
export interface NavigationSession {
  loadWorld(url: string): Promise<VemlParseResult>;
  unloadWorld(): void;
}

export interface NavigateOptions {
  /**
   * Force reload semantics: perform the unload → load even when `url` is
   * already the current target (the hash write is then a no-op). Default
   * navigation is idempotent — same-URL resolves null with no transition.
   */
  force?: boolean;
  /**
   * No visitor asked for this: a world's script did. In a world frame, a
   * world on another source is then opened only after the page around the
   * frame has asked the visitor. A page of its own has nobody to ask, and
   * does not pass a script's request for another origin on at all.
   */
  unasked?: boolean;
}

export interface NavigationController {
  /**
   * Programmatic navigation (portals in 4.4, a future World.LoadWorld, the
   * __webverse hook). Writes the hash (one history entry), then loads via the
   * session. Resolves the session's parse result, or null when idempotently
   * no-op'd. A build-fatal rejection propagates to the caller but never
   * wedges the controller.
   */
  navigate(url: string, opts?: NavigateOptions): Promise<VemlParseResult | null>;
  /** Unload to the no-world state and clear world-url from the hash. */
  clear(): void;
  /**
   * The current navigation target (what the hash says) — null when none.
   * This is the REQUESTED target, not proof of a successful enter: a failed
   * load keeps its target, so the hash honestly names what was tried (which
   * is also what the error card's Reload retries).
   */
  currentWorldUrl(): string | null;
  /**
   * Reconcile the LIVE location hash against the current target — the
   * boot-from-hash entry point (the hashchange handler is this same code
   * path). Resolves like `navigate`, null when nothing changed.
   */
  syncFromHash(): Promise<VemlParseResult | null>;
  /** Remove the hashchange listener (HMR-safe, idempotent). */
  dispose(): void;
}

export interface NavigationControllerOptions {
  /**
   * The page's own world. With one, an address naming no world means this
   * world rather than the no-world scene: the page opens it through
   * `syncFromHash` without writing the address, and Back from a world
   * reached by portal returns to it.
   */
  home?: string;
}

/** The web (hash + History API) backing of the NavigationController seam. */
export function createHashNavigationController(
  host: NavigationHost,
  session: NavigationSession,
  options: NavigationControllerOptions = {},
): NavigationController {
  let currentTarget: string | null = null;
  let disposed = false;
  /** What the live address names: its world, or home when it names none. */
  const targetOf = (hash: string): string | null => parseWorldUrlHash(hash) ?? options.home ?? null;

  /** Apply a target that is already known to differ from currentTarget. */
  const apply = (target: string | null): Promise<VemlParseResult | null> => {
    currentTarget = target;
    if (target === null) {
      session.unloadWorld();
      return Promise.resolve(null);
    }
    return session.loadWorld(target);
  };

  /** The single convergence point: live hash vs currentTarget. */
  const reconcile = (): Promise<VemlParseResult | null> => {
    const target = targetOf(host.location.hash);
    if (target === currentTarget) return Promise.resolve(null);
    return apply(target);
  };

  // The hashchange handler must never surface a rejection as an unhandled
  // one: a load failure already reports via the session's load-failed
  // lifecycle event (and the error log) — there is no caller to reject to.
  const onHashChange = (): void => {
    void reconcile().catch(() => {});
  };
  host.addEventListener('hashchange', onHashChange);

  return {
    navigate(url: string, opts?: NavigateOptions): Promise<VemlParseResult | null> {
      if (url === currentTarget && !opts?.force) return Promise.resolve(null);
      // Order matters: target first (so the echo no-ops), hash second (the
      // address bar honestly names the target DURING the load and after a
      // failure — shareable + reload-retryable either way), load third.
      // Writing an identical fragment (the force-reload case) is a browser
      // no-op: no event, no history entry.
      currentTarget = url;
      host.location.hash = formatWorldUrlHash(url).slice(1);
      return session.loadWorld(url);
    },
    clear(): void {
      // Pure no-op when nothing is targeted — never push useless entries.
      if (currentTarget === null && parseWorldUrlHash(host.location.hash) === null) return;
      currentTarget = null;
      // pushState removes the fragment CLEANLY (no dangling '#'); same path +
      // search, same document — no SPA fallback implication. pushState
      // fires no hashchange, which is fine: currentTarget is already updated,
      // and a later Back/Forward across this entry changes the fragment and
      // DOES fire hashchange → reconcile handles it.
      host.history.pushState(null, '', host.location.pathname + host.location.search);
      session.unloadWorld();
    },
    currentWorldUrl(): string | null {
      return currentTarget;
    },
    syncFromHash(): Promise<VemlParseResult | null> {
      return reconcile();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      host.removeEventListener('hashchange', onHashChange);
    },
  };
}
