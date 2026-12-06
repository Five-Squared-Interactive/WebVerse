// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** The areas of WebVerse's an old value may move to. */
export type MovedArea = 'world-values' | 'visitor' | 'settings';

export interface MigrationStorage {
  getItem(key: string): string | null;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface MigrationWindow {
  parent: unknown;
  location?: { ancestorOrigins?: { readonly length: number; readonly [index: number]: string } };
  addEventListener(type: 'message', listener: (e: { source: unknown; origin: string; data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (e: { source: unknown; origin: string; data: unknown }) => void): void;
}

export function migrationPageModule(): {
  migrationPage: typeof migrationPage;
  movedArea: typeof movedArea;
  CAPS: typeof MIGRATION_CAPS;
};
export function migrationPage(o: { win: unknown; storage: MigrationStorage | null; host: string | null }): string;
export function movedArea(key: unknown): MovedArea | null;
export const MIGRATION_CAPS: { readonly value: number; readonly total: number };
