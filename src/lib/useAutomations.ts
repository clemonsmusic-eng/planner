import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store/AppContext';
import { buildAutomations } from './automations';
import { toISODate } from './dateUtils';

/** Recalculate on edits and the local date boundary, including after iOS suspended the app. */
export function useAutomations() {
  const { state } = useApp();
  const [today, setToday] = useState(() => toISODate(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday(toISODate(now));
      const next = new Date(now);
      next.setHours(24, 0, 0, 100);
      timer = setTimeout(refresh, next.getTime() - now.getTime());
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const tasks = useMemo(() => buildAutomations(state, today), [state, today]);
  return { tasks, today };
}
