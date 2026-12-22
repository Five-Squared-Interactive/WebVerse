// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where a host is, as Local Network Access sorts destinations: on this
 * machine (`loopback`), on the visitor's own network (`local`), or neither
 * (null, public).
 *
 * This decides what a world's frame may reach (outer/outerCore.ts) and which
 * documents a world may include (scene/worldSession.ts). It is deliberately
 * narrow: only names and addresses that are certainly on this machine or the
 * local network are sorted there, because what is sorted there is granted
 * access to it. What a count may say about a host is a different question,
 * answered the other way round (outer/publicHost.ts).
 *
 * Zero imports.
 */

export type AddressSpace = 'loopback' | 'local';

/** The address space of an IPv4 address in dotted form, or null for a public one. */
function ipv4Space(octets: readonly number[]): AddressSpace | null {
  const [a, b] = octets as [number, number];
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'local';
  return null;
}

/**
 * The address space of `hostname` as the URL parser gives it (lower case,
 * IPv4 in dotted form, IPv6 in brackets). Judged from the name or address
 * written, never from what a name resolves to: a public name that resolves
 * to a private address is public here, so it gets no grant.
 *
 * Loopback: `localhost`, `*.localhost`, 127.0.0.0/8, ::1. Local: 10/8,
 * 172.16/12, 192.168/16, 169.254/16, fc00::/7, fe80::/10, and `*.local`.
 * An IPv4-mapped IPv6 address is judged by its IPv4 address.
 */
export function addressSpaceOf(hostname: string): AddressSpace | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback';
  if (host.endsWith('.local')) return 'local';
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) return ipv4Space(v4.slice(1).map(Number));
  const v6 = /^\[([0-9a-f:.]+)\]$/.exec(host)?.[1];
  if (v6 === undefined) return null;
  if (v6 === '::1') return 'loopback';
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (mapped) {
    const high = parseInt(mapped[1]!, 16);
    const low = parseInt(mapped[2]!, 16);
    return ipv4Space([high >> 8, high & 0xff, low >> 8, low & 0xff]);
  }
  const first = v6.startsWith('::') ? 0 : parseInt(v6.split(':')[0]!, 16);
  if ((first & 0xfe00) === 0xfc00) return 'local';
  if ((first & 0xffc0) === 0xfe80) return 'local';
  return null;
}

/** The address space of the host of `url`, or undefined when `url` is not an address. */
export function addressSpaceOfUrl(url: string): AddressSpace | null | undefined {
  try {
    return addressSpaceOf(new URL(url).hostname);
  } catch {
    return undefined;
  }
}
