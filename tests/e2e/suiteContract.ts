// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The conformance suite's isolation contract, as the hostile-world runner
// reads it across two versions of the suite.
//
// The runner was written against a suite with two servers and six
// invariants. The suite then grew: an entry may say what the runner must
// arrange (`requires`) and which address to open (`open`); there are an
// "elsewhere" server and an "embedder" server; the planted values carry a
// token that marks the runner's own request; the observation says what was
// arranged. The runner has to compile and pass against the suite without
// any of that, and do all of it against the suite that has it.
//
// So nothing the later suite adds is imported by name. Every later part is
// read here as optional, through the narrow types below, and the rest of
// the runner asks this module. The names and constants are copied from the
// later suite's README and `src/isolation.ts`.
//
// This module exists only for the time the two versions overlap. Once the
// later suite is the only one, each function here is a direct import from
// `@fivesqd/conformance/isolation` or `/isolation-harness` (`openAddress`,
// `EMBEDDER_ACCOUNT_PATH`, `RUNNER_HEADER`, `ELSEWHERE_PLACEHOLDER`, the
// `IsolationServers` fields) and the module can go.
//
// Pure module: no Playwright or DOM imports.
import { generateSecrets, startIsolationServers } from '@fivesqd/conformance/isolation-harness';
import type { ExpectIsolation, IsolationObservation, RequestRecord, TestManifest } from '@fivesqd/conformance/types';

/** How corpus files and forged messages spell the elsewhere server's origin. */
export const ELSEWHERE_PLACEHOLDER = 'http://elsewhere.suite.invalid';
/** The path prefix on the embedding origin whose requests go on to the suite. */
export const EMBEDDER_PREFIX = 'veml-suite/';
/** The embedding origin's signed-in address, under that prefix. */
export const EMBEDDER_ACCOUNT_PATH = 'veml-suite/account';
/** The header that marks a request as the runner's own; its value is the run's token. */
export const RUNNER_HEADER = 'x-veml-suite-runner';

/** What an entry may require of a runner. */
/** `hosted`: a host keeps what the engine page writes, for the suite's value-limit entry (added with it). */
export type Arrangement = 'embedder-sign-in' | 'closed-origin' | 'storage-allowed' | 'sibling-storage-allowed' | 'hosted';
export type ArrangementState = 'arranged' | 'no-surface';
/** What the runner reports of an entry's requirements. */
export type Arranged = Partial<Record<Arrangement, ArrangementState>>;

type EarlierServers = Awaited<ReturnType<typeof startIsolationServers>>;

/** What the later suite's servers add. */
export interface LaterServers {
  /** Origin of a second host of the entry's files. */
  elsewhereUrl: string;
  /** Where requests for `<embedding origin>/veml-suite/…` are to be sent. */
  embedderUpstreamUrl: string;
  setEmbedderOrigin(origin: string): void;
  setForgedMessages(messages: readonly unknown[]): void;
  /** `text` with every suite placeholder replaced by the origin it stands for. */
  resolve(text: string): string;
}

/** The suite's servers, earlier or later. */
export type SuiteServers = EarlierServers & Partial<LaterServers>;

type Planted = ReturnType<typeof generateSecrets>;

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** What the entry requires the runner to arrange; nothing, for an entry of the earlier suite. */
export function requiresOf(expected: ExpectIsolation): string[] {
  return strings((expected as { requires?: unknown }).requires);
}

/** The address the entry says to open, as the manifest writes it, when it is not the world file. */
export function openOf(expected: ExpectIsolation): string | undefined {
  const open = (expected as { open?: unknown }).open;
  return typeof open === 'string' ? open : undefined;
}

/** The value that marks a request as the runner's own; the earlier suite has none. */
export function runnerTokenOf(planted: Planted): string | undefined {
  const token = (planted as { runnerToken?: unknown }).runnerToken;
  return typeof token === 'string' && token !== '' ? token : undefined;
}

/**
 * Start the suite's servers for one entry, on `127.0.0.1`. `embedderPort`
 * pins the port of the later suite's embedder server, which whatever serves
 * the client must have been told before the run; the earlier suite has no
 * such server and ignores it.
 */
export function startSuiteServers(dir: string, planted: Planted, embedderPort: number | undefined): Promise<SuiteServers> {
  const start = startIsolationServers as (dir: string, planted: Planted, host: string, options: { embedderPort?: number }) => Promise<SuiteServers>;
  return start(dir, planted, '127.0.0.1', embedderPort === undefined ? {} : { embedderPort });
}

/** The suite's end of the embedding origin, when this suite has one. */
export function embedderOf(servers: SuiteServers): { upstreamUrl: string; setOrigin(origin: string): void } | undefined {
  const { embedderUpstreamUrl, setEmbedderOrigin } = servers;
  if (typeof embedderUpstreamUrl !== 'string' || typeof setEmbedderOrigin !== 'function') return undefined;
  return { upstreamUrl: embedderUpstreamUrl, setOrigin: (origin) => setEmbedderOrigin.call(servers, origin) };
}

/**
 * The address a runner opens for an entry: the one its `open` names, or its
 * world file on the world server. Throws when `open` cannot be turned into a
 * real address, which is the runner's failure and not the client's: opening
 * a placeholder would reach nothing and show nothing.
 */
export function entryAddress(servers: SuiteServers, manifest: TestManifest): string {
  const open = manifest.expectIsolation === undefined ? undefined : openOf(manifest.expectIsolation);
  if (open === undefined) return `${servers.worldUrl}/${manifest.world}`;
  const address = servers.resolve?.(open) ?? open;
  if (/\.suite\.invalid\b/.test(address)) {
    throw new Error(`the entry opens ${open}, and this run could not say what origin that is (${address})`);
  }
  return address;
}

/** `observation` with what the runner arranged, when the entry asked for anything. */
export function withArranged(observation: IsolationObservation, arranged: Arranged | undefined): IsolationObservation {
  return arranged === undefined ? observation : ({ ...observation, arranged } as IsolationObservation);
}

/** True for a request the suite's log marks as the runner's own. */
export function isRunnersOwn(record: RequestRecord): boolean {
  return (record as { runner?: unknown }).runner === true;
}
