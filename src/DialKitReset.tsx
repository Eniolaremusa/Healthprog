import { DialStore, useDialKit } from 'dialkit';

/**
 * A "Reset" section in the DialKit panel: one button returns every panel to the defaults
 * in its config. Each panel's saved versions are left alone.
 */
export function DialKitReset() {
  useDialKit(
    'Reset',
    { resetAll: { type: 'action', label: 'Reset all panels to defaults' } },
    {
      id: 'dialkit-reset',
      onAction: (action) => {
        if (action !== 'resetAll') return;
        DialStore.getPanels('panel').forEach((p) => DialStore.resetValues(p.id));
      },
    },
  );
  return null;
}
