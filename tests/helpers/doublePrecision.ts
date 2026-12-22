// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Matrices kept in doubles, as the page's engine asks for them
 * (engineChoice.ts). Import this first in a test file: the storage is fixed
 * before any other module makes a matrix, so the engine's own temporaries are
 * doubles too. An engine made later with the option converts only the
 * matrices made after it, which is not what a browser's first engine gives.
 */
import { PerformanceConfigurator } from '@babylonjs/core/Engines/performanceConfigurator';

PerformanceConfigurator.SetMatrixPrecision(true);
