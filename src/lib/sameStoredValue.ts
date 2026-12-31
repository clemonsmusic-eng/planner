/** Compare stored fields without depending on JSONB property order. */
export const equal = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  // JSON omits optional undefined fields on reload and cloud round trips.
  return Object.keys(x).every(k => equal(x[k], y[k])) && Object.keys(y).every(k => k in x || y[k] === undefined);
};
