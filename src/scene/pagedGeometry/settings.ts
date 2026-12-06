// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How finely a model with paged geometry is drawn, and how much of it is
 * held (paged-geometry v0 §6).
 *
 * The error allowed on screen is the world's to say: the client-hints
 * profile's `hints:view detail-error`, which a script may change. Where the
 * world says `auto` or nothing, the shell's default for the visitor's quality
 * level stands. How many bytes one model may hold is the device's affair and
 * follows the quality level alone.
 */

export type PagedLevel = 'low' | 'medium' | 'high' | 'ultra';

export interface PagedSettings {
  /** The error allowed on screen, in pixels. */
  threshold: number;
  /** The most bytes held for one paged primitive: its pages, and twice the arrays it is drawn from. */
  limit: number;
}

const MB = 1 << 20;

/**
 * Two pixels reads as the whole model and four breaks thin parts, so only the
 * lowest level, for a small phone, allows four; the highest allows one, at
 * about twice the triangles. The limits rise with the memory each level is
 * for.
 */
const SETTINGS: Record<PagedLevel, PagedSettings> = {
  low: { threshold: 4, limit: 96 * MB },
  medium: { threshold: 2, limit: 192 * MB },
  high: { threshold: 2, limit: 384 * MB },
  ultra: { threshold: 1, limit: 768 * MB },
};

export function pagedSettings(level: PagedLevel): PagedSettings {
  return SETTINGS[level];
}

/** The range `detail-error` may take, in pixels. */
export const DETAIL_ERROR_RANGE = [0.25, 16] as const;

/**
 * The error a world asks for through `view.detail-error`, in pixels, or
 * nothing where it says `auto`, says nothing, or says what is not a number
 * in range: the shell's default then stands.
 */
export function askedDetailError(hint: string | null | undefined): number | undefined {
  if (hint === null || hint === undefined) return undefined;
  const text = hint.trim();
  if (text === '' || text === 'auto') return undefined;
  const value = Number(text);
  return Number.isFinite(value) && value >= DETAIL_ERROR_RANGE[0] && value <= DETAIL_ERROR_RANGE[1] ? value : undefined;
}
