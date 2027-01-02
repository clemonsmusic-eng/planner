import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store/AppContext';
import { canOpenTab } from '../lib/access';
import { lookupLabel } from '../lib/inventoryTracking';
import { InventoryTracking } from './InventoryTracking';
import { Sheet } from './InventorySheets';

function readLabel() {
  return window.location.hash.match(/^#item=([\d-]{16,19})$/)?.[1];
}

/** Mounted inside the sign-in gate. A label opens an item for review only.
 * Keep listening while a device fetches its first snapshot in the background. */
export function InventoryLink() {
  const { state,canEditProject } = useApp();
  const [code,setCode] = useState(readLabel);
  useEffect(() => {
    const changed = () => setCode(readLabel());
    window.addEventListener('hashchange',changed);
    window.addEventListener('pageshow',changed);
    // A scan may arrive while React mounts, before our listener exists.
    changed();
    return () => {
      window.removeEventListener('hashchange',changed);
      window.removeEventListener('pageshow',changed);
    };
  },[]);
  const allowed = canOpenTab(state.access.level,'furniture');
  const match = useMemo(() => allowed && code
    ? lookupLabel(state.projects.filter(canEditProject),code) : undefined,
  [code,state.projects,allowed,canEditProject]);
  if (!code) return null;
  function close() {
    if (readLabel() === code) window.history.replaceState(window.history.state,'',window.location.pathname + window.location.search);
    setCode(undefined);
  }
  if (!match || match === 'ambiguous' || match.excluded) {
    return <Sheet title="Inventory label" close={close}>
      <p>{!allowed ? 'Switch to a manager or admin account to view inventory.' :
        !match ? 'Item unavailable. Check your access and sync this device, then scan again.' :
        match === 'ambiguous' ? 'More than one item matches this label. Review the inventory before making changes.' :
        'This item was removed from Final Inventory. Review the project before packing it.'}</p>
    </Sheet>;
  }
  return <InventoryTracking key={match.project.id + '/' + match.row.id} project={match.project}
    version={match.version} row={match.row} close={close} />;
}
