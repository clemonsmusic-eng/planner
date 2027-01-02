import { useMemo } from 'react';
import { useApp } from '../store/AppContext';
import { buildAutomations } from './automations';
import { useLocalDay } from './useLocalDay';

/** Recalculate on edits and the local date boundary, including after iOS suspended the app. */
export function useAutomations() {
  const { state } = useApp();
  const today = useLocalDay();
  const tasks = useMemo(() => buildAutomations(state, today), [state, today]);
  return { tasks, today };
}
