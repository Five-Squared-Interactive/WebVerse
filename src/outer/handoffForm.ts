// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The form that carries a hand-over to a service (handoff.ts): the one
 * piece of the hand-over that touches the page. Apart from the rest
 * because it is wanted only at the moment a world is sent, never as the
 * page starts.
 */
import type { Handover } from './handoff';

/** What the form needs of the browser. */
export interface FormEnv {
  document: Document;
  File: typeof File;
  DataTransfer: typeof DataTransfer;
}

/**
 * Submits `handover` as a form, which takes this tab to the service's page.
 *
 * A real form and not a request made by script: the browser then goes to
 * the service with the files in hand, so the service's page is the next
 * thing the visitor sees, and the service can tie the files to this browser
 * with a cookie of its own. The files are given to a file input through a
 * `DataTransfer`, the one way a script can fill one. Each file's name is
 * the same word: paths are in the manifest.
 */
export function submitHandover(env: FormEnv, handover: Handover): void {
  const doc = env.document;
  const form = doc.createElement('form');
  form.method = 'post';
  form.enctype = 'multipart/form-data';
  form.action = handover.action;
  form.target = '_self';
  form.hidden = true;
  for (const [name, value] of handover.fields) {
    const input = doc.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  const files = doc.createElement('input');
  files.type = 'file';
  files.name = 'file';
  files.multiple = true;
  const transfer = new env.DataTransfer();
  for (const f of handover.files) transfer.items.add(new env.File([f.bytes as BlobPart], 'file', { type: 'application/octet-stream' }));
  files.files = transfer.files;
  form.append(files);
  doc.body.append(form);
  form.submit();
}
