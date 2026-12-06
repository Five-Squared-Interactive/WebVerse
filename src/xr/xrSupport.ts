// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * WebXR support probe + entry-policy gate.
 *
 *
 * The CHEAP, Babylon-FREE capability check that gates the Enter-VR button
 * WITHOUT loading the code-split WebXR chunk.
 * `navigator.xr.isSessionSupported('immersive-vr')` needs no
 * Babylon import, so a desktop/mobile visitor who never enters VR pays only
 * these few bytes at first paint — the WebXR bytes stay behind the chunk.
 *
 * THE WEBGPU×WEBXR CONSTRAINT (as of Babylon 9.15.0): Babylon presents WebXR EXCLUSIVELY via
 * `XRWebGLLayer` over a `getContext('webgl2')`/`'webgl'` context
 * (`webXRManagedOutputCanvas.js:181–183` + `webXRWebGLLayer.js` +
 * `webXRSessionManager.js:356`); there is ZERO WebGPU / `XRGPUBinding` code in
 * `@babylonjs/core/XR/*`. A canvas already holding a `webgpu` context cannot
 * also yield a `webgl2` context, so WebXR CANNOT present on the WebGPU engine.
 * Policy (flat-screen is never downgraded to enable VR): VR
 * entry is offered ONLY when immersive-vr is supported AND the active engine
 * is `webgl2`. A WebGPU flat-screen session simply does not offer the button,
 * until Babylon can present WebXR on WebGPU.
 */

/** The minimal `navigator.xr` shape we probe — structural, no lib.dom XR types needed. */
interface XrCapableNavigator {
  xr?: {
    isSessionSupported?: (mode: string) => Promise<boolean>;
  };
}

/**
 * Resolve whether the browser can present an `immersive-vr` session. NEVER
 * throws and NEVER loads the WebXR chunk: `navigator.xr` absent → `false`;
 * `isSessionSupported` absent → `false`; the probe rejecting/throwing (some
 * browsers reject on insecure contexts) → `false`. Only a genuine `true`
 * resolves `true`.
 */
export async function isImmersiveVrSupported(
  nav: XrCapableNavigator = typeof navigator !== 'undefined'
    ? (navigator as XrCapableNavigator)
    : {},
): Promise<boolean> {
  const probe = nav.xr?.isSessionSupported;
  if (typeof probe !== 'function') return false;
  try {
    return (await probe.call(nav.xr, 'immersive-vr')) === true;
  } catch {
    return false;
  }
}

/**
 * The entry-policy gate: VR entry is available ONLY when immersive-vr is
 * supported AND the active engine is `webgl2` (Babylon 9.15 cannot present
 * WebXR on WebGPU). A WebGPU flat-screen session returns `false` here and
 * never offers the button — flat-screen is untouched.
 */
export function xrEntryAvailable(engineKind: string, supported: boolean): boolean {
  return supported && engineKind === 'webgl2';
}
