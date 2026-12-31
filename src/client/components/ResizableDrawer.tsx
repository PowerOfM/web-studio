import {
  RiArrowLeftDoubleLine,
  RiArrowRightDoubleLine,
} from "@remixicon/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStoredState } from "../helpers/useStoredState";

export type DrawerAlignment = "left" | "right";

export interface ResizableDrawerProps {
  name: string;
  alignment: DrawerAlignment;
  storageKey?: string;
  defaultOpen?: boolean;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  onResizeStateChange?: (isResizing: boolean) => void;
  className?: string;
  dataTutorial?: string;
  children:
    | React.ReactNode
    | ((helpers: { onCollapse: () => void }) => React.ReactNode);
}

export function ResizableDrawer({
  name,
  alignment,
  storageKey,
  defaultOpen = false,
  isOpen,
  onOpenChange,
  defaultWidth = 340,
  minWidth = 240,
  maxWidth = 600,
  onResizeStateChange,
  className,
  dataTutorial,
  children,
}: ResizableDrawerProps) {
  const keyPrefix = storageKey ?? `${alignment}_panel`;

  const [storedOpen, setStoredOpen] = useStoredState(
    `${keyPrefix}_visible`,
    defaultOpen,
  );
  const open = isOpen !== undefined ? isOpen : storedOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (onOpenChange) {
        onOpenChange(next);
      } else {
        setStoredOpen(next);
      }
    },
    [onOpenChange, setStoredOpen],
  );

  const [width, setWidth] = useStoredState(`${keyPrefix}_width`, defaultWidth, {
    min: minWidth,
    max: maxWidth,
  });

  const [isResizing, setIsResizing] = useState(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
    };
  }, []);

  const startResize = useCallback(
    (startEvent: React.MouseEvent) => {
      startEvent.preventDefault();
      const startX = startEvent.clientX;
      const startW = width;
      setIsResizing(true);
      onResizeStateChange?.(true);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        const rawNext = alignment === "left" ? startW + delta : startW - delta;
        const clamped = Math.round(
          Math.max(minWidth, Math.min(maxWidth, rawNext)),
        );
        setWidth(clamped);
      };

      const cleanup = () => {
        setIsResizing(false);
        onResizeStateChange?.(false);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", cleanup);
        cleanupDragRef.current = null;
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", cleanup);
    },
    [alignment, maxWidth, minWidth, onResizeStateChange, setWidth, width],
  );

  const onCollapse = useCallback(() => setOpen(false), [setOpen]);

  const content =
    typeof children === "function" ? children({ onCollapse }) : children;

  const aside = (
    <aside
      className={`resizable-drawer${className ? ` ${className}` : ""}`}
      style={{ width, display: open ? undefined : "none" }}
      data-tutorial={dataTutorial}
    >
      {content}
    </aside>
  );

  const collapsedRail = !open ? (
    <button
      type="button"
      className={`collapsed-panel-rail collapsed-panel-rail--${alignment}`}
      onClick={() => setOpen(true)}
      title={`Expand ${name}`}
      aria-label={`Expand ${name}`}
    >
      <span className="collapsed-rail-icon">
        {alignment === "left" ? (
          <RiArrowRightDoubleLine />
        ) : (
          <RiArrowLeftDoubleLine />
        )}
      </span>
      <span className="collapsed-rail-label">{name}</span>
    </button>
  ) : null;

  const resizer = open ? (
    <div
      className={`panel-resizer${isResizing ? " active" : ""}`}
      onMouseDown={startResize}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${name}`}
    />
  ) : null;

  return alignment === "left" ? (
    <>
      {collapsedRail}
      {aside}
      {resizer}
    </>
  ) : (
    <>
      {resizer}
      {aside}
      {collapsedRail}
    </>
  );
}
