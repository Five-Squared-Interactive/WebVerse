// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * KTX2 (Basis) textures, decoded from WebVerse's own files.
 *
 * A model whose textures are KTX2 (the glTF extension KHR_texture_basisu) is
 * decoded by Babylon's KTX2 decoder and its transcoders, which by default come
 * from Babylon's CDN. A visitor's browser asks nothing of a third party here:
 * the decoder and every transcoder are files of this app, built beside it,
 * and this module points the decoder at them. It is imported only by a model
 * that uses KTX2, so no other world fetches any of it. The decoder runs in
 * workers, which load these files by absolute address.
 */
import { KhronosTextureContainer2 } from '@babylonjs/core/Misc/khronosTextureContainer2';
import decoder from 'babylonjs-ktx2decoder/babylon.ktx2Decoder.js?url';
import mscJs from '@babylonjs/ktx2decoder/wasm/msc_basis_transcoder.js?url';
import mscWasm from '@babylonjs/ktx2decoder/wasm/msc_basis_transcoder.wasm?url';
import astc from '@babylonjs/ktx2decoder/wasm/uastc_astc.wasm?url';
import bc7 from '@babylonjs/ktx2decoder/wasm/uastc_bc7.wasm?url';
import r8 from '@babylonjs/ktx2decoder/wasm/uastc_r8_unorm.wasm?url';
import rg8 from '@babylonjs/ktx2decoder/wasm/uastc_rg8_unorm.wasm?url';
import srgb from '@babylonjs/ktx2decoder/wasm/uastc_rgba8_srgb_v2.wasm?url';
import unorm from '@babylonjs/ktx2decoder/wasm/uastc_rgba8_unorm_v2.wasm?url';
import zstd from '@babylonjs/ktx2decoder/wasm/zstddec.wasm?url';

/** An address workers can load: absolute, against the page. */
const own = (url: string): string => new URL(url, document.baseURI).href;

KhronosTextureContainer2.URLConfig = {
  jsDecoderModule: own(decoder),
  jsMSCTranscoder: own(mscJs),
  wasmMSCTranscoder: own(mscWasm),
  wasmUASTCToASTC: own(astc),
  wasmUASTCToBC7: own(bc7),
  wasmUASTCToR8_UNORM: own(r8),
  wasmUASTCToRG8_UNORM: own(rg8),
  wasmUASTCToRGBA_SRGB: own(srgb),
  wasmUASTCToRGBA_UNORM: own(unorm),
  wasmZSTDDecoder: own(zstd),
};

/** The addresses in force, for a test to read. */
export const ktx2Urls = (): Readonly<Record<string, string | null>> => ({ ...KhronosTextureContainer2.URLConfig });
