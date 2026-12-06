// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Launch args for the branded-Chrome specs (WebGPU / golden-render tier) —
 * ONE source so every such spec runs identically.
 *
 * These specs must RUN AND ASSERT everywhere (maintainer decision, round-10:
 * skipping on CI is not acceptable). A GPU-less CI runner CAN render WebGPU
 * correctly through a software Vulkan stack (Mesa lavapipe, installed by the
 * ci.yml e2e job) — Chrome just has to be pointed at it. Without these flags
 * the runner's default path initialized a broken adapter that reported
 * engine=webgpu and then rendered BLACK (the exact silent-failure class the
 * shell's own capability gates exist for) or crashed the target.
 *
 * The Vulkan/ANGLE selection is CI-GATED: on a developer machine the specs
 * keep the platform-native path (D3D on the Windows fidelity-reference box —
 * the backend the corpus was calibrated against), so local runs stay
 * faithful while CI runs the same assertions on lavapipe.
 */
export const BRANDED_CHROME_WEBGPU_ARGS: string[] = [
  '--enable-unsafe-webgpu',
  // Software WebGPU adapter where no hardware adapter exists; harmless
  // where a real one does.
  '--enable-unsafe-swiftshader',
  // Local software-adapter repro: E2E_SOFTWARE_WEBGPU=1 forces the
  // SwiftShader WebGPU adapter on a developer machine — the same
  // no-hardware class as the CI runner, debuggable without CI round-trips.
  ...(process.env.E2E_SOFTWARE_WEBGPU
    ? ['--use-webgpu-adapter=swiftshader']
    : []),
  // NO CI-specific adapter flags: CI e2e runs on a SELF-HOSTED GPU runner
  // (maintainer decision) — the same native path as a developer machine.
  // The GitHub-hosted software backends are recorded for the archaeology:
  // lavapipe rendered the PhotoDome silently BLACK (zero validation
  // errors, frame loop alive, IBL degradation firing); SwiftShader-on-
  // Linux crashed the tab. SwiftShader renders correctly where it runs —
  // use E2E_SOFTWARE_WEBGPU=1 above to debug that class locally.
];
