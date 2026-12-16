// Each module keeps its historical bit. Bit 16 belonged to the removed EVENT module (migration 006) and is never reused.
const SHARE_BITS = Object.freeze({story:1,track:2,note:4,wiki:8,architecture:32});
export const SHARE_MODULES = Object.freeze(Object.keys(SHARE_BITS));

// Returns null for malformed input; an empty selection is a valid mask of 0 (nothing shared).
export function shareMask(modules) {
  if (!Array.isArray(modules) || new Set(modules).size !== modules.length ||
      modules.some(module => !SHARE_MODULES.includes(module))) return null;
  return modules.reduce((mask,module) => mask | SHARE_BITS[module],0);
}

export const shareModules = mask => SHARE_MODULES.filter(module => mask & SHARE_BITS[module]);