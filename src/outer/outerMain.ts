// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The entry of the page around a world frame (app.html).
 *
 * Its first statement narrows where a form may go (narrowPolicy.ts), and
 * only then is the page built. The build checks that this stays the first
 * thing it does (tooling/outer-page.mjs, `entryNarrowsFirst`). What is
 * imported here is evaluated before that statement, so no module of the
 * page does anything at its top but define.
 */
import { narrowFormAction } from './narrowPolicy';
import { mountOuterPage } from './outerPage';
import { browserStorage, createOuterStore } from './outerStore';
import { framedByAnother, refuseFramed } from './outerFramed';

narrowFormAction(document, createOuterStore(browserStorage(window)).added());
// WebVerse does not run inside another page (outerFramed.ts).
if (framedByAnother(window)) refuseFramed(document);
else mountOuterPage(window, document);
