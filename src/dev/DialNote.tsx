import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders `children` at the bottom of a DialKit folder (matched by its title), e.g. under a
 * transition editor. DialKit has no API for notes, so this keeps a host element attached as
 * the folder's last child, re-attaching if DialKit re-renders or the folder is reopened.
 */
export function DialNote({ panel, folder, children }: { panel: string; folder: string; children: ReactNode }) {
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.className = 'dial-note';
    return el;
  });

  useEffect(() => {
    const attach = () => {
      const panelTitle = [...document.querySelectorAll('.dialkit-root .dialkit-folder-title')].find(
        (t) => t.textContent?.trim() === panel,
      );
      const panelEl = panelTitle?.closest('.dialkit-folder');
      const folderTitle = [...(panelEl?.querySelectorAll('.dialkit-folder-title') ?? [])].find(
        (t) => t.textContent?.trim() === folder,
      );
      const inner = folderTitle?.closest('.dialkit-folder')?.querySelector('.dialkit-folder-inner');
      // Only move the node when needed, so this doesn't retrigger the observer forever.
      if (inner && inner.lastElementChild !== host) inner.appendChild(host);
    };
    attach();
    const observer = new MutationObserver(attach);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      host.remove();
    };
  }, [panel, folder, host]);

  return createPortal(children, host);
}
