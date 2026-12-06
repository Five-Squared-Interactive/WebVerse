// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The notice the graphics watch shows (graphicsWatch.ts), fetched only when
 * something has gone wrong: what happened, in plain words, with Reload and
 * Reload at low quality.
 */
export type GraphicsTrouble = 'lost' | 'heavy' | 'stalled';

const SAY: Record<GraphicsTrouble, string> = {
  lost: 'The graphics card stopped drawing this world. Trying to bring it back…',
  heavy: 'This world is too heavy for this device’s graphics card, which stopped drawing it. Reload to try again, or reload at low quality.',
  stalled: 'The picture has stopped. Reload to try again, or reload at low quality.',
};

export interface GraphicsNotice {
  show(trouble: GraphicsTrouble): void;
  hide(): void;
  dispose(): void;
}

export function createGraphicsNotice(doc: Document, reload: (lowQuality: boolean) => void): GraphicsNotice {
  const box = doc.createElement('div');
  box.setAttribute('data-webverse-graphics-notice', '');
  box.setAttribute('role', 'alert');
  Object.assign(box.style, {
    position: 'fixed',
    left: '50%',
    top: '50%',
    transform: 'translate(-50%, -50%)',
    maxWidth: 'min(28rem, calc(100vw - 32px))',
    padding: '18px 20px',
    font: '15px/1.45 system-ui, sans-serif',
    color: '#fff',
    background: 'rgba(20, 20, 24, 0.92)',
    border: '1px solid rgba(255, 255, 255, 0.3)',
    borderRadius: '8px',
    zIndex: '50',
    display: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  const text = doc.createElement('p');
  text.style.margin = '0 0 14px';
  const button = (label: string, low: boolean): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = label;
    Object.assign(b.style, { marginRight: '10px', padding: '8px 14px', font: 'inherit', borderRadius: '6px' } satisfies Partial<CSSStyleDeclaration>);
    b.addEventListener('click', () => reload(low));
    return b;
  };
  box.append(text, button('Reload', false), button('Reload at low quality', true));
  doc.body.appendChild(box);
  return {
    show(trouble) {
      text.textContent = SAY[trouble];
      box.style.display = 'block';
    },
    hide() {
      box.style.display = 'none';
    },
    dispose() {
      box.remove();
    },
  };
}
