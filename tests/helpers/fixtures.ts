// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Shared fixture loader for the unit/requirements tiers (node/jsdom — no
// fetch): reads tests/fixtures/*.veml with the established projectRoot idiom
// (see tests/requirements/nfr7-conformance-skeleton.test.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// vitest runs with the project root as cwd; import.meta.url is unusable here
// because the jsdom environment rewrites module URLs to http://localhost/.
export const projectRoot = process.cwd();

export function readFixture(name: string): string {
  return readFileSync(join(projectRoot, 'tests', 'fixtures', name), 'utf8');
}

/**
 * The URL each fixture pretends to have been fetched from — resolution tests
 * assert against this base (mirrors the static-server layout used in e2e).
 */
export const FIXTURE_BASE_URL = 'https://worlds.example.com/demo/index.veml';
