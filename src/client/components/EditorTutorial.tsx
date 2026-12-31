import {
  RiArrowLeftLine,
  RiArrowRightLine,
  RiCheckLine,
  RiCloseLine,
  RiCursorHand,
  RiImageLine,
  RiListCheck2,
  RiMacbookLine,
  RiPencilFill,
  RiSaveLine,
  RiSettings3Line,
  RiShieldCheckLine,
  RiSparkling2Line,
  RiUploadCloud2Line,
} from "@remixicon/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type TutorialPlacement =
  | "bottom"
  | "right"
  | "left"
  | "canvas"
  | "beside-dropdown";

export interface TutorialStep {
  id: string;
  title: string;
  body: string;
  tip?: string;
  icon: React.ComponentType<{ className?: string }>;
  target?: string;
  fallbackTarget?: string;
  placement: TutorialPlacement;
}

interface Props {
  isOpen: boolean;
  isFirstTime: boolean;
  canPublish: boolean;
  onClose: () => void;
  onSkip?: () => void;
  onStepChange?: (stepId: string) => void;
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

interface CardPosition {
  top: number;
  left: number;
  arrowSide: "top" | "left" | "right" | "none";
  arrowOffset: number;
}

const CARD_WIDTH = 340;
const VIEWPORT_MARGIN = 14;
const TARGET_GAP = 14;

export function EditorTutorial({
  isOpen,
  isFirstTime,
  canPublish,
  onClose,
  onSkip,
  onStepChange,
}: Props) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState<CardPosition>({
    top: 84,
    left: 24,
    arrowSide: "none",
    arrowOffset: 0,
  });
  const cardRef = useRef<HTMLDivElement>(null);

  const steps = useMemo<TutorialStep[]>(
    () => [
      {
        id: "edit-text",
        title: "Click any text to edit",
        body: "Hover over the page preview — anything with a blue highlight can be edited. Click a heading, paragraph, or label to edit the text directly on the page.",
        tip: "Click outside the text or press Esc when you're done editing an element.",
        icon: RiPencilFill,
        target: "canvas",
        placement: "canvas",
      },
      {
        id: "edit-photo",
        title: "Click a photo to change it",
        body: "Click any editable photo — or the Change Background Photo button on banner sections — to pick from your media library or upload a new image.",
        tip: "Uploaded photos are automatically resized and optimized for the web.",
        icon: RiImageLine,
        target: "canvas",
        placement: "canvas",
      },
      {
        id: "viewport",
        title: "Preview desktop, tablet & mobile",
        body: "Click the viewport button to switch between Laptop, Tablet, and Mobile layouts so you can check how your changes look on every screen size.",
        icon: RiMacbookLine,
        target: "viewport-btn",
        placement: "beside-dropdown",
      },
      {
        id: "browse-mode",
        title: "Switch between Edit & Browse",
        body: "Switch to Browse mode to click links and navigate around your website normally. Switch back to Edit mode whenever you want to make changes on that page.",
        icon: RiCursorHand,
        target: "mode-toggle",
        placement: "bottom",
      },
      {
        id: "site-settings",
        title: "Site Panel: Site-wide settings",
        body: "Use the Settings tab in the Site Panel to update site-wide options like contact info, navigation details, and global settings that apply across the whole website.",
        icon: RiSettings3Line,
        target: "site-settings-tab",
        fallbackTarget: "site-panel",
        placement: "right",
      },
      {
        id: "site-lists",
        title: "Site Panel: Lists",
        body: "Lists work like a mini database for rows of data or collections of photos and text. Edit, add, or drag to reorder items here to update them everywhere they are used on the website.",
        icon: RiListCheck2,
        target: "site-lists-tab",
        fallbackTarget: "site-panel",
        placement: "right",
      },
      {
        id: "ai-panel",
        title: "AI Assistant",
        body: "Anything you can't edit directly or get stuck on, ask the AI to help! Be specific and give it one single task at a time.",
        tip: "It's a simple AI, so avoid long conversations — click New Chat when starting a new topic.",
        icon: RiSparkling2Line,
        target: "ai-panel",
        placement: "left",
      },
      {
        id: "save-draft",
        title: "Save Draft when you're done",
        body: "Click Save Draft to save your edits and write a short message about what you changed for future reference. Your draft stays separate from the live site.",
        icon: RiSaveLine,
        target: "save-draft-btn",
        placement: "bottom",
      },
      {
        id: "publish",
        title: "Publish when you're ready",
        body: canPublish
          ? "Once your draft is saved, click Publish Live to push your updates to the real website. Changes take about 5 minutes to go live."
          : "Once your draft is saved, a site publisher can publish your updates to the real website. Changes take about 5 minutes to go live.",
        icon: RiUploadCloud2Line,
        target: canPublish ? "publish-btn" : "save-draft-btn",
        fallbackTarget: "save-draft-btn",
        placement: "bottom",
      },
      {
        id: "experiment-safely",
        title: "Safe to experiment — easy to undo",
        body: "All changes are saved incrementally and nothing touches the live site until you publish. You can revert individual files in Site Panel → Changes, undo any AI edit in one click, or Discard your draft back to the live site.",
        tip: "Feel free to experiment! Click the ? icon here anytime to reopen this guide.",
        icon: RiShieldCheckLine,
        target: "help-btn",
        placement: "bottom",
      },
    ],
    [canPublish],
  );

  // Reset to first step whenever reopened
  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
    }
  }, [isOpen]);

  const currentStep = steps[stepIndex] ?? steps[0];

  // Notify parent when active step changes so panels/tabs can open automatically
  useEffect(() => {
    if (!isOpen || !currentStep) return;
    onStepChange?.(currentStep.id);
  }, [isOpen, currentStep, onStepChange]);

  const updatePosition = useCallback(() => {
    if (!isOpen || !currentStep) return;

    const findVisibleEl = (selector?: string): HTMLElement | null => {
      if (!selector) return null;
      const el = document.querySelector<HTMLElement>(
        `[data-tutorial="${selector}"]`,
      );
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return el;
    };

    const el =
      findVisibleEl(currentStep.target) ||
      findVisibleEl(currentStep.fallbackTarget);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardEl = cardRef.current;
    const cardW = cardEl?.offsetWidth || Math.min(CARD_WIDTH, vw - 24);
    const cardH = cardEl?.offsetHeight || 220;

    if (!el) {
      setTargetRect(null);
      setCardPos({
        top: Math.max(72, Math.round((vh - cardH) / 2)),
        left: Math.max(VIEWPORT_MARGIN, Math.round((vw - cardW) / 2)),
        arrowSide: "none",
        arrowOffset: 0,
      });
      return;
    }

    const r = el.getBoundingClientRect();
    const rect: Rect = {
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
      right: r.right,
      bottom: r.bottom,
    };

    if (currentStep.placement === "canvas") {
      // Float neatly at the bottom-center of the canvas so the page remains unobstructed
      setTargetRect(null);
      const centerX = rect.left + rect.width / 2;
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(vw - cardW - VIEWPORT_MARGIN, Math.round(centerX - cardW / 2)),
      );
      const top = Math.max(
        VIEWPORT_MARGIN,
        Math.min(
          vh - cardH - VIEWPORT_MARGIN,
          Math.round(rect.bottom - cardH - 24),
        ),
      );
      setCardPos({ top, left, arrowSide: "none", arrowOffset: 0 });
      return;
    }

    setTargetRect(rect);

    const clamp = (val: number, min: number, max: number) =>
      Math.max(min, Math.min(max, val));

    if (currentStep.placement === "beside-dropdown") {
      // Leave room for the 280px preview-settings dropdown directly below the viewport button
      const DROPDOWN_CLEARANCE = 296;
      const desiredLeft = Math.round(rect.left + DROPDOWN_CLEARANCE);
      const fitsBeside = desiredLeft + cardW + VIEWPORT_MARGIN <= vw;
      if (fitsBeside) {
        const top = clamp(
          Math.round(rect.bottom + 12),
          VIEWPORT_MARGIN,
          Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN),
        );
        setCardPos({ top, left: desiredLeft, arrowSide: "none", arrowOffset: 0 });
        return;
      }
      // Narrow screen fallback: place at bottom-center so the dropdown stays unobstructed
      const left = clamp(
        Math.round((vw - cardW) / 2),
        VIEWPORT_MARGIN,
        Math.max(VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN),
      );
      const top = clamp(
        vh - cardH - 24,
        VIEWPORT_MARGIN,
        Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN),
      );
      setCardPos({ top, left, arrowSide: "none", arrowOffset: 0 });
      return;
    }

    if (currentStep.placement === "right") {
      // Anchor beside the Site Panel drawer (use the panel's right edge if available)
      const panelEl = findVisibleEl("site-panel");
      const anchorRight = panelEl
        ? panelEl.getBoundingClientRect().right
        : rect.right;
      const fitsRight = anchorRight + TARGET_GAP + cardW + VIEWPORT_MARGIN <= vw;
      if (fitsRight) {
        const left = Math.round(anchorRight + TARGET_GAP);
        const idealTop = Math.round(rect.top - 16);
        const top = clamp(
          idealTop,
          68,
          Math.max(68, vh - cardH - VIEWPORT_MARGIN),
        );
        const targetCenterY = rect.top + rect.height / 2;
        const arrowOffset = clamp(
          Math.round(targetCenterY - top),
          22,
          cardH - 22,
        );
        setCardPos({ top, left, arrowSide: "left", arrowOffset });
        return;
      }
    }

    if (currentStep.placement === "left") {
      const fitsLeft = rect.left - TARGET_GAP - cardW >= VIEWPORT_MARGIN;
      if (fitsLeft) {
        const left = Math.round(rect.left - TARGET_GAP - cardW);
        const top = clamp(
          Math.round(rect.top + 24),
          68,
          Math.max(68, vh - cardH - VIEWPORT_MARGIN),
        );
        const arrowOffset = clamp(
          Math.round(rect.top + 48 - top),
          22,
          cardH - 22,
        );
        setCardPos({ top, left, arrowSide: "right", arrowOffset });
        return;
      }
    }

    // Default / "bottom" placement (below topbar controls)
    const targetCenterX = rect.left + rect.width / 2;
    const left = clamp(
      Math.round(targetCenterX - cardW / 2),
      VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN),
    );
    const top = clamp(
      Math.round(rect.bottom + TARGET_GAP),
      VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN),
    );
    const arrowOffset = clamp(
      Math.round(targetCenterX - left),
      22,
      cardW - 22,
    );
    setCardPos({ top, left, arrowSide: "top", arrowOffset });
  }, [isOpen, currentStep]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    // Re-measure after drawers open/settle
    const raf = requestAnimationFrame(updatePosition);
    const timer = window.setTimeout(updatePosition, 80);

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen, stepIndex, updatePosition]);

  // Keyboard navigation: Esc to exit, Left/Right arrows to step
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      const isTyping =
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.isContentEditable);
      if (isTyping) return;

      if (e.key === "ArrowRight") {
        e.preventDefault();
        setStepIndex((i) => Math.min(steps.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose, steps.length]);

  if (!isOpen || !currentStep) return null;

  const Icon = currentStep.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;

  return (
    <>
      {targetRect && (
        <div
          className="tutorial-spotlight-ring"
          aria-hidden="true"
          style={{
            top: targetRect.top - 4,
            left: targetRect.left - 4,
            width: targetRect.width + 8,
            height: targetRect.height + 8,
          }}
        />
      )}

      <div
        ref={cardRef}
        className="tutorial-card"
        role="dialog"
        aria-modal="false"
        aria-label={`Editor tutorial: ${currentStep.title}`}
        style={{
          top: cardPos.top,
          left: cardPos.left,
        }}
      >
        {cardPos.arrowSide !== "none" && (
          <div
            className={`tutorial-card-arrow tutorial-card-arrow--${cardPos.arrowSide}`}
            style={
              cardPos.arrowSide === "top"
                ? { left: cardPos.arrowOffset }
                : { top: cardPos.arrowOffset }
            }
            aria-hidden="true"
          />
        )}

        <div className="tutorial-card-header">
          <div className="tutorial-card-badge">
            <Icon className="tutorial-step-icon" />
            <span>
              Step {stepIndex + 1} of {steps.length}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs icon-btn"
            onClick={onClose}
            title="Close tutorial (Esc)"
            aria-label="Close tutorial"
          >
            <RiCloseLine />
          </button>
        </div>

        <h3 className="tutorial-card-title">{currentStep.title}</h3>
        <p className="tutorial-card-body">{currentStep.body}</p>
        {currentStep.tip && (
          <div className="tutorial-card-tip">{currentStep.tip}</div>
        )}

        <div className="tutorial-card-dots" role="tablist" aria-label="Tutorial steps">
          {steps.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={idx === stepIndex}
              aria-label={`Step ${idx + 1}: ${s.title}`}
              className={`tutorial-dot${idx === stepIndex ? " active" : ""}${idx < stepIndex ? " done" : ""}`}
              onClick={() => setStepIndex(idx)}
            />
          ))}
        </div>

        <div className="tutorial-card-footer">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={isFirstTime ? (onSkip ?? onClose) : onClose}
          >
            {isFirstTime ? "Skip" : "Close"}
          </button>
          <div className="tutorial-card-nav">
            {!isFirst && (
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
              >
                <RiArrowLeftLine />
                Back
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                className="btn btn-primary btn-xs"
                onClick={onClose}
              >
                <RiCheckLine />
                Got it
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-xs"
                onClick={() =>
                  setStepIndex((i) => Math.min(steps.length - 1, i + 1))
                }
              >
                Next
                <RiArrowRightLine />
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
