// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** The worker paged geometry is chosen on. All of it is in `remote.ts`; this is where a worker starts. */

import { servePaged, type PagedPort } from './remote';

servePaged(self as unknown as PagedPort);
