import { useEffect, useState } from 'react';
import { toISODate } from './dateUtils';

/** Refresh at local midnight and when a suspended app returns to the foreground. */
export function useLocalDay() {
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
  return today;
}
