// @vitest-environment happy-dom
import { act, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Dialog } from './ui';

function Example() {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>Open</button>
    {open && <Dialog title="Project" onClose={() => setOpen(false)}>
      <input autoFocus aria-label="Name" />
      <button onClick={() => setNested(true)}>Details</button>
      {nested && <Dialog title="Details" onClose={() => setNested(false)}>
        <button className="danger">Delete</button>
      </Dialog>}
    </Dialog>}
  </>;
}

it('contains keyboard navigation in the top dialog and restores the invoking control at each level', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const press = (key: string, shiftKey = false) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
  });
  try {
    await act(async () => root.render(<StrictMode><Example /></StrictMode>));
    const opener = host.querySelector('button')!;
    opener.focus();
    await act(async () => opener.click());
    const dialog = host.querySelector<HTMLElement>('[role="dialog"][aria-label="Project"]')!;
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dialog.querySelector('input'));
    await press('Tab', true);
    expect(document.activeElement).toBe(dialog.querySelector('.actions button'));
    await press('Tab');
    expect(document.activeElement).toBe(dialog.querySelector('input'));

    const details = dialog.querySelector('button')!;
    details.focus();
    await act(async () => details.click());
    const nested = dialog.querySelector('[role="dialog"]')!;
    expect(nested.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(nested.querySelector('.danger'));
    await press('Escape');
    expect(nested.isConnected).toBe(false);
    expect(document.activeElement).toBe(details);
    await press('Escape');
    expect(document.activeElement).toBe(opener);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('skips unavailable actions, honours close guards and falls back when the opener disappeared', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onClose = vi.fn();
  const render = (open: boolean) => act(async () => root.render(<>
    <button>Search</button>
    {!open && <button>Old entry</button>}
    {open && <Dialog title="Trash" onClose={onClose}>
      <button hidden>Unavailable</button><button disabled>Restore</button>
    </Dialog>}
  </>));
  try {
    await render(false);
    host.querySelectorAll('button')[1].focus();
    await render(true);
    host.setAttribute('inert', '');
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.body.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    host.removeAttribute('inert');
    const press = (key: string) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
    await press('Tab');
    expect(document.activeElement).toBe(host.querySelector('.actions button'));
    await press('Escape');
    expect(onClose).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    await render(false);
    expect(document.activeElement).toBe(host.querySelector('button'));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
