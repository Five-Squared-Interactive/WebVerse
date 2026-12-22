// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world's own cameras see, by layer mask.
 *
 * A mesh is drawn by a camera when their layer masks share a bit. Every mesh
 * starts with the engine's default mask, which holds `WORLD_CAMERA_LAYER`, and
 * a world's camera looks only at that bit. The shell's own interface in the
 * scene (names over heads, the messages panel in a headset, the pointer's ray)
 * is given `SHELL_INTERFACE_MASK`, the default without that bit: the main view
 * still draws it, and no world camera ever does. The surface a camera is shown
 * on leaves the bit too while it is shown, so a camera never draws its own
 * picture.
 */

/** The engine's default layer mask for a mesh and a camera. */
export const DEFAULT_LAYER_MASK = 0x0fffffff;
/** The one bit a world's camera looks at. */
export const WORLD_CAMERA_LAYER = 0x01000000;
/** The mask for the shell's own interface meshes: seen by the main view, never by a world's camera. */
export const SHELL_INTERFACE_MASK = DEFAULT_LAYER_MASK & ~WORLD_CAMERA_LAYER;
