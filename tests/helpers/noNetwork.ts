// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A unit test never reaches the network.
 *
 * The client fetches a world's pictures and sounds itself rather than hand
 * Babylon their addresses, so any test that builds one would otherwise make a
 * real request to whatever host its fixture names. Here the browser's fetch,
 * as a test finds it, refuses every address that is not the test process's
 * own: bytes it already holds (`data:`, `blob:`) and its own loopback. A test
 * that expects a request stubs fetch, as it always had to.
 */
const real = globalThis.fetch;

globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return /^(data:|blob:|https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/])/i.test(address)
    ? real(input, init)
    : Promise.reject(new TypeError(`a unit test does not reach the network: ${address}`));
}) as typeof fetch;
