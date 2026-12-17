// What the Intelligence Panel has shown, oldest first, starting with the anchored object. Selecting a card on the
// canvas pushes onto it, so "Back" can always return to the previous subject and finally to the anchor.

export type SelectionHistory = readonly string[];

const MAX_ENTRIES = 30;

export const startHistory = (anchorKey: string): SelectionHistory => [anchorKey];

export const currentOf = (history: SelectionHistory): string | null => history[history.length - 1] ?? null;

export const backTarget = (history: SelectionHistory): string | null => (history.length > 1 ? history[history.length - 2] : null);

export function pushSelection(history: SelectionHistory, key: string): SelectionHistory {
  if (currentOf(history) === key) return history;
  // Returning to something already in the path folds the path back to it rather than growing a loop.
  const seen = history.indexOf(key);
  if (seen >= 0) return history.slice(0, seen + 1);
  const next = [...history, key];
  // Keep the anchor (first entry) and the most recent steps.
  return next.length > MAX_ENTRIES ? [next[0], ...next.slice(next.length - (MAX_ENTRIES - 1))] : next;
}

export const goBack = (history: SelectionHistory): SelectionHistory => (history.length > 1 ? history.slice(0, -1) : history);
