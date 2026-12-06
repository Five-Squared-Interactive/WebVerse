// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  log,
  setLogLevel,
  currentLogLevel,
  initLogLevel,
  initLogLevelFromSearch,
  DEFAULT_LOG_LEVEL,
} from '../../src/logging/runtimeLog';

describe('runtimeLog (Story 4.1 AC5 — leveled [webverse] channel, quiet by default)', () => {
  let debugSpy: ReturnType<typeof vi.spyOn>;
  let infoSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setLogLevel(DEFAULT_LOG_LEVEL); // module singleton — reset between tests
    debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setLogLevel(DEFAULT_LOG_LEVEL);
  });

  it('defaults to warn: debug/info silent, warn/error forwarded', () => {
    expect(currentLogLevel()).toBe('warn');
    log.debug('[webverse] hidden debug');
    log.info('[webverse] hidden info');
    log.warn('[webverse] visible warn');
    log.error('[webverse] visible error');
    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('forwards message + rest args VERBATIM (the console-spy compatibility contract)', () => {
    const err = new Error('boom');
    log.warn("[webverse] mesh 'a' failed to load http://x: nope", err, 42);
    expect(warnSpy).toHaveBeenCalledWith("[webverse] mesh 'a' failed to load http://x: nope", err, 42);
    log.error('[webverse] boot failed:', err);
    expect(errorSpy).toHaveBeenCalledWith('[webverse] boot failed:', err);
  });

  it('setLogLevel(debug) opens debug and info; each level prints itself and above', () => {
    setLogLevel('debug');
    log.debug('[webverse] d');
    log.info('[webverse] i');
    log.warn('[webverse] w');
    log.error('[webverse] e');
    expect(debugSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('setLogLevel(error) silences warn', () => {
    setLogLevel('error');
    log.warn('[webverse] w');
    log.error('[webverse] e');
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('initLogLevelFromSearch parses the log reserved param', () => {
    expect(initLogLevelFromSearch('?log=debug')).toBe('debug');
    expect(initLogLevelFromSearch('?log=info')).toBe('info');
    expect(initLogLevelFromSearch('?log=error')).toBe('error');
    expect(initLogLevelFromSearch('?log=WARN')).toBe('warn'); // case-insensitive
    expect(initLogLevelFromSearch('?debug=1&log=debug&x=y')).toBe('debug'); // mixed params
  });

  it('initLogLevel (Story 4.3) takes a pre-resolved raw value (search OR hash)', () => {
    expect(initLogLevel('debug')).toBe('debug');
    expect(initLogLevel('ERROR')).toBe('error'); // case-insensitive
    expect(initLogLevel(null)).toBe(DEFAULT_LOG_LEVEL); // absent
    expect(initLogLevel('bogus')).toBe(DEFAULT_LOG_LEVEL); // invalid
    expect(initLogLevel('constructor')).toBe(DEFAULT_LOG_LEVEL); // prototype-pollution guard
  });

  it('absent/invalid/hostile param values fall back to the default (never throw)', () => {
    expect(initLogLevelFromSearch('')).toBe(DEFAULT_LOG_LEVEL);
    expect(initLogLevelFromSearch('?other=1')).toBe(DEFAULT_LOG_LEVEL);
    expect(initLogLevelFromSearch('?log=bogus')).toBe(DEFAULT_LOG_LEVEL);
    expect(initLogLevelFromSearch('?log=')).toBe(DEFAULT_LOG_LEVEL);
    // Prototype-pollution guard: wire-controlled lookup keys
    // must not resolve to Object.prototype members.
    expect(initLogLevelFromSearch('?log=constructor')).toBe(DEFAULT_LOG_LEVEL);
    expect(initLogLevelFromSearch('?log=__proto__')).toBe(DEFAULT_LOG_LEVEL);
    expect(initLogLevelFromSearch('?log=hasOwnProperty')).toBe(DEFAULT_LOG_LEVEL);
  });

  it('after an invalid init, debug stays silent (the quiet direction is the guard)', () => {
    initLogLevelFromSearch('?log=bogus');
    log.debug('[webverse] load: fetching http://example/world.veml');
    expect(debugSpy).not.toHaveBeenCalled();
  });
});
