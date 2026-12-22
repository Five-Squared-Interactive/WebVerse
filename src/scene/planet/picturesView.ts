// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's pictures in its view: what the planet view asks, each frame, of
 * a planet whose description names night lights or a cloud map
 * (planetPictures.ts). A planet that names neither never makes one of these.
 *
 * It fetches the drawing (picturesChunk.ts) the first time a picture is
 * wanted, keeps the pictures in a store of bounded size, and says which
 * pictures of a sequence the planet's time falls between.
 *
 * The cloud map stands in the place of the cloud layers the world's hints
 * give: while it is on its way no cloud is drawn, and if none of its pictures
 * can be had the hints' own clouds are drawn after all.
 */
import type { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { CloudLayer } from './clouds';
import { createPictureStore, sequenceNow, type PictureStore, type PlanetPictures } from './planetPictures';

/** The drawing, as the code-split chunk gives it. */
export type PicturesModule = Pick<typeof import('./picturesChunk'), 'createCloudMap' | 'createNightLights' | 'decodePicture' | 'uploadPicture'>;
type CloudMapHandle = ReturnType<PicturesModule['createCloudMap']>;
type NightLightsHandle = ReturnType<PicturesModule['createNightLights']>;
type Picture = ReturnType<PicturesModule['uploadPicture']>;

export interface PicturesViewOptions {
  scene: Scene;
  pictures: PlanetPictures;
  load: () => Promise<PicturesModule>;
  /** The world's own fetch. */
  fetchImpl: (url: string) => Promise<Response>;
  warn: (name: string, detail: string) => void;
  track: <P>(p: Promise<P>) => Promise<P>;
  engineKind?: string;
  planetRadius: number;
  /** The radius of the sphere the night lights are carried on: above the ground and the air. */
  carrierRadius: number;
  /** The seconds a sequence with no period of its own is spread over: the planet's day, where it declares one. */
  dayLength?: number;
}

/** Where the planet is drawn this frame, as its clouds are told. */
export interface PicturesPlace {
  eye: Vector3;
  centre: Vector3;
  toPlanet: Matrix;
  sun: Vector3;
  /** For a planet drawn smaller about a point: where its centre is drawn and how much smaller. */
  drawn?: { centre: Vector3; scale: number };
  /** The rendering group, and whether the planet is seen from outside its hold. */
  group: number;
  outside: boolean;
}

export interface PicturesView {
  /**
   * The layers to draw in place of the hints' own, where a cloud map stands
   * in for them: the one layer the map is drawn as, or none while its first
   * picture is on its way. Undefined where the hints' own layers are drawn:
   * the description names no cloud map, the hints ask for no cloud, or no
   * picture of the map could be had.
   */
  cloudMapLayers(hinted: CloudLayer[], timeS: number): CloudLayer[] | undefined;
  /** A cloud map's layer, drawn. Only once `cloudMapLayers` has answered a layer. */
  createCloudMap(layer: CloudLayer): CloudMapHandle;
  /** Gives the map's layers the pictures the planet's time falls between. */
  showCloudMap(handles: readonly object[], timeS: number): void;
  /** Draws the night lights where the planet is this frame; nothing where the description names none. */
  drawNightLights(place: PicturesPlace): void;
  /** Bytes of pictures held on the card. */
  heldBytes(): number;
  setShown(on: boolean): void;
  dispose(): void;
}

export function createPicturesView(o: PicturesViewOptions): PicturesView {
  let chunk: PicturesModule | undefined;
  let asked = false;
  let lost = false;
  let gone = false;
  let store: PictureStore<Picture> | undefined;
  let night: NightLightsHandle | undefined;
  let shown = true;
  const map = o.pictures.cloudMap;
  const period = map?.period ?? (o.dayLength !== undefined && o.dayLength > 0 ? o.dayLength : undefined);

  /** The drawing, once it has come; asked for the first time it is wanted. */
  const drawing = (): PicturesModule | undefined => {
    if (chunk || asked) return chunk;
    asked = true;
    void o.track(
      (async () => {
        try {
          const m = await o.load();
          if (gone) return;
          chunk = m;
          store = createPictureStore<Picture>({
            fetchImpl: o.fetchImpl,
            decode: m.decodePicture,
            upload: (pixels) => m.uploadPicture(o.scene, pixels),
            release: (picture) => picture.dispose(),
            warn: o.warn,
            track: o.track,
          });
        } catch (err) {
          lost = true;
          o.warn('veml:planet:picture-unavailable', String(err));
        }
      })(),
    );
    return undefined;
  };
  const noneLeft = (): boolean => lost || (!!store && !!map && map.frames.every((f) => store!.failed(f)));

  return {
    cloudMapLayers(hinted, timeS) {
      const first = hinted[0];
      // No cloud asked for, or no air to hold it: no map, and nothing fetched for one.
      if (!map || !first || !hinted.some((l) => l.cover > 0) || noneLeft()) return undefined;
      if (!drawing() || !store) return [];
      // Held at the first layer's height, colour and opacity; a picture stays over the ground it pictures, so no wind.
      return sequenceNow(store, map.frames, timeS, period) ? [{ ...first, cover: 1, wind: 0 }] : [];
    },
    createCloudMap(layer) {
      return chunk!.createCloudMap(o.scene, layer, { ...(o.engineKind ? { engineKind: o.engineKind } : {}) });
    },
    showCloudMap(handles, timeS) {
      if (!store || !map) return;
      const now = sequenceNow(store, map.frames, timeS, period);
      // A layer of the hints' own, on its way out as the map came in, has no pictures to be given.
      for (const h of handles) (h as Partial<CloudMapHandle>).setPictures?.(now);
    },
    drawNightLights(place) {
      const src = o.pictures.nightLights?.src;
      if (!src || lost) return;
      const m = drawing();
      if (!m || !store) return;
      const picture = store.want(src);
      if (!picture && !night) return;
      night ??= m.createNightLights(o.scene, { planetRadius: o.planetRadius, carrierRadius: o.carrierRadius, ...(o.engineKind ? { engineKind: o.engineKind } : {}) });
      night.setPicture(picture ?? null);
      night.setGroup(place.group);
      night.setOutside(place.outside);
      night.setEnabled(shown);
      night.update(place.eye, place.centre, place.toPlanet, place.sun, place.drawn);
    },
    heldBytes: () => store?.heldBytes() ?? 0,
    setShown(on) {
      shown = on;
      night?.setEnabled(on);
    },
    dispose() {
      gone = true;
      night?.dispose();
      night = undefined;
      store?.dispose();
      store = undefined;
    },
  };
}
