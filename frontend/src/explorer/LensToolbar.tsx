import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Stack } from "@mui/material";

// Each lens has a strip of its own controls (object picker, breadcrumb...). Rendered inline it costs a whole
// extra row above the canvas, so the Explorer shell offers a slot inside the lens-tab row and the active lens
// puts its controls there. All lenses stay mounted, so only the active one may use the slot.
export type ToolbarSlot = { element: HTMLElement | null; active: boolean };

export const ToolbarSlotContext = createContext<ToolbarSlot | null>(null);

export function LensToolbar({ children }: { children: ReactNode }) {
  const slot = useContext(ToolbarSlotContext);
  const row = (
    <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap" sx={{ minWidth: 0, flex: 1 }}>
      {children}
    </Stack>
  );
  if (!slot) return row;
  return slot.active && slot.element ? createPortal(row, slot.element) : null;
}
