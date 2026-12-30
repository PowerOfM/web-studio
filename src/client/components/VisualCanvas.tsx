import {
  RiCheckLine,
  RiExternalLinkLine,
  RiMacbookLine,
  RiRefreshLine,
  RiSettings3Line,
  RiSmartphoneLine,
  RiTabletLine,
} from "@remixicon/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ManifestCollection,
  ManifestPage,
  SiteWithPermission,
  VfsFile,
} from "../../shared/types";
import {
  buildIframePatches,
  buildLiveCollectionSyncPayload,
  getOrderedGalleryRepoPaths,
  readValueByEditKey,
} from "../lib/vfs";
import { ObsidianMarkdownEditor } from "./ObsidianMarkdownEditor";

const DESKTOP_MIN_WIDTH = 1366;
const TABLET_WIDTH = 860;
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;
const MOBILE_FRAME_BORDER = 12; // 6px bezel on each side

export function normalizePagePath(rawPath: string): string {
  if (!rawPath) return "/";
  const withoutQueryHash = rawPath.split("?")[0].split("#")[0].trim();
  if (!withoutQueryHash || withoutQueryHash === "/") return "/";
  const withLeading = withoutQueryHash.startsWith("/")
    ? withoutQueryHash
    : `/${withoutQueryHash}`;
  return withLeading.replace(/\/+$/, "") || "/";
}

interface Props {
  site: SiteWithPermission;
  pages: ManifestPage[];
  collections?: ManifestCollection[];
  hasDraftBranch: boolean;
  currentPagePath: string;
  interactionMode: "edit" | "navigate";
  workingFiles: Record<string, VfsFile>;
  baseFiles: Record<string, VfsFile>;
  mediaPaths: string[];
  localImageDataUrls: Record<string, string>;
  onEditValue: (editKey: string, newValue: any) => void;
  onRequestImageSwap: (editKey: string, currentSrc: string) => void;
  onNavigatePage: (newPath: string) => void;
  onOpenCollection: (collectionId: string, itemKey?: string) => void;
}

export function VisualCanvas({
  site,
  pages,
  collections: manifestCollections,
  hasDraftBranch,
  currentPagePath,
  interactionMode,
  workingFiles,
  baseFiles,
  mediaPaths,
  localImageDataUrls,
  onEditValue,
  onRequestImageSwap,
  onNavigatePage,
  onOpenCollection,
}: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  const [viewport, setViewport] = useState<"desktop" | "tablet" | "mobile">(
    "desktop"
  );
  const [bridgeReady, setBridgeReady] = useState(false);
  const [iframeEditables, setIframeEditables] = useState<
    Array<{ editKey: string; editType: string }>
  >([]);
  const [iframeConditionKeys, setIframeConditionKeys] = useState<string[]>([]);
  const [activeMarkdownKey, setActiveMarkdownKey] = useState<string | null>(
    null
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const [committedIframePath, setCommittedIframePath] = useState(() =>
    normalizePagePath(currentPagePath)
  );
  const iframeReportedPathRef = useRef<string | null>(null);

  const defaultOrigin = useMemo(() => {
    if (site.repoMode === "local") {
      return site.previewUrl || site.liveUrl || "";
    }
    if (hasDraftBranch && site.previewUrl) {
      return site.previewUrl;
    }
    return site.liveUrl || site.previewUrl || "";
  }, [site.repoMode, site.previewUrl, site.liveUrl, hasDraftBranch]);

  const [activeOrigin, setActiveOrigin] = useState(defaultOrigin);

  useEffect(() => {
    setActiveOrigin(defaultOrigin);
  }, [defaultOrigin]);

  // Measure available canvas stage area so Desktop/Tablet modes scale cleanly to fit
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const update = () => {
      const style = window.getComputedStyle(el);
      const padX =
        parseFloat(style.paddingLeft || "0") +
        parseFloat(style.paddingRight || "0");
      const padY =
        parseFloat(style.paddingTop || "0") +
        parseFloat(style.paddingBottom || "0");
      setStageSize({
        width: Math.max(0, el.clientWidth - padX),
        height: Math.max(0, el.clientHeight - padY),
      });
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Close preview settings popover on outside click or Escape
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        settingsRef.current &&
        !settingsRef.current.contains(e.target as Node)
      ) {
        setSettingsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSettingsOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [settingsOpen]);

  useEffect(() => {
    const norm = normalizePagePath(currentPagePath);
    if (iframeReportedPathRef.current === norm) {
      iframeReportedPathRef.current = null;
      return;
    }
    setCommittedIframePath(norm);
  }, [currentPagePath]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      const msg = event.data;
      if (!msg || msg.source !== "web-studio-bridge") return;

      if (msg.type === "BRIDGE_READY") {
        setBridgeReady(true);
        setIframeEditables(Array.isArray(msg.editables) ? msg.editables : []);
        setIframeConditionKeys(
          Array.isArray(msg.conditionKeys) ? msg.conditionKeys : []
        );
        if (msg.pathname) {
          const reported = normalizePagePath(msg.pathname);
          if (reported !== normalizePagePath(currentPagePath)) {
            iframeReportedPathRef.current = reported;
            onNavigatePage(reported);
          }
        }
      } else if (msg.type === "EDITABLES_UPDATED") {
        if (Array.isArray(msg.editables)) {
          setIframeEditables((prev) =>
            JSON.stringify(prev) === JSON.stringify(msg.editables)
              ? prev
              : msg.editables
          );
        }
      } else if (msg.type === "IMAGE_CLICKED") {
        onRequestImageSwap(msg.editKey, msg.currentValue || "");
      } else if (
        msg.type === "MARKDOWN_CLICKED" ||
        msg.type === "OPEN_RAW_MARKDOWN"
      ) {
        if (msg.editKey) setActiveMarkdownKey(msg.editKey);
      } else if (msg.type === "INLINE_EDIT") {
        onEditValue(msg.editKey, msg.value);
      } else if (msg.type === "NAVIGATE_REQUEST") {
        if (msg.href) {
          const targetPath = normalizePagePath(msg.href);
          setCommittedIframePath(targetPath);
          onNavigatePage(targetPath);
        }
      } else if (msg.type === "OPEN_COLLECTION") {
        if (msg.collection) {
          onOpenCollection(msg.collection);
        }
      } else if (msg.type === "COLLECTION_ITEM_SELECTED") {
        if (msg.collection) {
          onOpenCollection(msg.collection, msg.itemKey || undefined);
        }
      }
    }

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [
    currentPagePath,
    onEditValue,
    onNavigatePage,
    onOpenCollection,
    onRequestImageSwap,
  ]);

  useEffect(() => {
    if (!bridgeReady || !iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      { target: "web-studio-bridge", type: "SET_MODE", mode: interactionMode },
      "*"
    );
  }, [bridgeReady, interactionMode]);

  useEffect(() => {
    if (!bridgeReady || !iframeRef.current?.contentWindow) return;
    const win = iframeRef.current.contentWindow;

    const collections = buildLiveCollectionSyncPayload(
      workingFiles,
      localImageDataUrls,
      activeOrigin,
      manifestCollections
    );
    win.postMessage(
      {
        target: "web-studio-bridge",
        type: "SYNC_COLLECTIONS",
        collections,
      },
      "*"
    );

    const patches = buildIframePatches(
      workingFiles,
      iframeEditables,
      localImageDataUrls
    );

    const conditions: Record<string, any> = {};
    for (const key of iframeConditionKeys) {
      const val = readValueByEditKey(workingFiles, key);
      if (val !== undefined) conditions[key] = val;
    }

    if (patches.length > 0 || Object.keys(conditions).length > 0) {
      win.postMessage(
        {
          target: "web-studio-bridge",
          type: "APPLY_PATCHES",
          patches,
          conditions,
        },
        "*"
      );
    }

    if (normalizePagePath(currentPagePath) === "/gallery") {
      const galleryPaths = getOrderedGalleryRepoPaths(
        workingFiles,
        mediaPaths,
        localImageDataUrls
      );

      const originClean = (activeOrigin || "").replace(/\/$/, "");
      const items = galleryPaths.map((repoPath) => {
        const publicUrl = repoPath.replace(/^public/, "");
        const previewSrc =
          localImageDataUrls[repoPath] ||
          (originClean
            ? `${originClean}${publicUrl}`
            : `/__local_assets${publicUrl}`);
        return { repoPath, publicUrl, previewSrc };
      });
      win.postMessage(
        { target: "web-studio-bridge", type: "SYNC_GALLERY", items },
        "*"
      );
    }

    for (const [path, file] of Object.entries(workingFiles)) {
      if (!path.endsWith(".css") || file.deleted) continue;
      if (baseFiles[path]?.content !== file.content) {
        win.postMessage(
          {
            target: "web-studio-bridge",
            type: "APPLY_CSS",
            path,
            cssText: file.content,
          },
          "*"
        );
      }
    }
  }, [
    bridgeReady,
    workingFiles,
    baseFiles,
    iframeEditables,
    iframeConditionKeys,
    localImageDataUrls,
    mediaPaths,
    currentPagePath,
    activeOrigin,
    manifestCollections,
  ]);

  const normalizedOrigin = (activeOrigin || "").replace(/\/$/, "");
  const normalizedCurrentPath = normalizePagePath(currentPagePath);
  const fullPreviewUrl = normalizedOrigin
    ? `${normalizedOrigin}${normalizedCurrentPath}`
    : "";
  const iframeSrc = normalizedOrigin
    ? `${normalizedOrigin}${committedIframePath}${committedIframePath.includes("?") ? "&" : "?"}_we=${reloadNonce}`
    : "";

  // Compute responsive auto-scaling so Desktop mode truly renders at desktop width (>=1366px)
  const frameLayout = useMemo(() => {
    const availW = stageSize.width;
    const availH = stageSize.height;

    if (viewport === "desktop") {
      if (availW > 0 && availW < DESKTOP_MIN_WIDTH) {
        const scale = availW / DESKTOP_MIN_WIDTH;
        return {
          wrapWidth: `${availW}px`,
          wrapHeight: availH > 0 ? `${availH}px` : "100%",
          iframeWidth: `${DESKTOP_MIN_WIDTH}px`,
          iframeHeight: availH > 0 ? `${Math.ceil(availH / scale)}px` : "100%",
          scale,
          virtualWidth: DESKTOP_MIN_WIDTH,
        };
      }
      return {
        wrapWidth: "100%",
        wrapHeight: "100%",
        iframeWidth: "100%",
        iframeHeight: "100%",
        scale: 1,
        virtualWidth: availW || DESKTOP_MIN_WIDTH,
      };
    }

    if (viewport === "mobile") {
      const innerAvailW = Math.max(0, availW - MOBILE_FRAME_BORDER);
      const innerAvailH = Math.max(0, availH - MOBILE_FRAME_BORDER);
      const scaleW = innerAvailW > 0 ? innerAvailW / MOBILE_WIDTH : 1;
      const scaleH = innerAvailH > 0 ? innerAvailH / MOBILE_HEIGHT : 1;
      const scale = Math.min(1, scaleW, scaleH);
      return {
        wrapWidth: `${Math.round(MOBILE_WIDTH * scale)}px`,
        wrapHeight: `${Math.round(MOBILE_HEIGHT * scale)}px`,
        iframeWidth: `${MOBILE_WIDTH}px`,
        iframeHeight: `${MOBILE_HEIGHT}px`,
        scale,
        virtualWidth: MOBILE_WIDTH,
      };
    }

    const targetW = TABLET_WIDTH;
    if (availW > 0 && availW < targetW) {
      const scale = availW / targetW;
      return {
        wrapWidth: `${availW}px`,
        wrapHeight: availH > 0 ? `${availH}px` : "100%",
        iframeWidth: `${targetW}px`,
        iframeHeight: availH > 0 ? `${Math.ceil(availH / scale)}px` : "100%",
        scale,
        virtualWidth: targetW,
      };
    }

    return {
      wrapWidth: `${targetW}px`,
      wrapHeight: "100%",
      iframeWidth: "100%",
      iframeHeight: "100%",
      scale: 1,
      virtualWidth: targetW,
    };
  }, [viewport, stageSize]);

  const isLocalPreview =
    site.previewUrl.includes("localhost") ||
    site.previewUrl.includes("127.0.0.1");

  const hasMultipleOrigins = Boolean(
    site.previewUrl && site.liveUrl && site.previewUrl !== site.liveUrl
  );

  const isKnownPage = pages.some(
    (p) => normalizePagePath(p.path) === normalizedCurrentPath
  );

  const activeMdValue = activeMarkdownKey
    ? String(readValueByEditKey(workingFiles, activeMarkdownKey) ?? "")
    : "";

  return (
    <div className="canvas-area">
      <div className="canvas-url-strip">
        <div className="canvas-url-left">
          <select
            className="input input-xs canvas-page-select"
            value={normalizedCurrentPath}
            onChange={(e) => onNavigatePage(e.target.value)}
            aria-label="Select page"
          >
            {pages.map((p) => {
              const pNorm = normalizePagePath(p.path);
              return (
                <option key={pNorm} value={pNorm}>
                  {p.label}
                </option>
              );
            })}
            {!isKnownPage && (
              <option value={normalizedCurrentPath}>
                {normalizedCurrentPath}
              </option>
            )}
          </select>

          <div className="url-pill" title={fullPreviewUrl}>
            <span
              className={`status-dot ${bridgeReady ? "dot-green" : "dot-amber"}`}
              title={
                bridgeReady
                  ? "Visual click-to-edit bridge connected"
                  : "Connecting to page preview..."
              }
            />
            <code className="url-text">
              {fullPreviewUrl || "No preview URL configured"}
            </code>
          </div>
        </div>

        <div className="canvas-url-right">

          <div className="segmented segmented-icons" role="group" aria-label="Viewport size">
            <button
              type="button"
              className={viewport === "desktop" ? "active" : ""}
              onClick={() => setViewport("desktop")}
              title="Desktop/Laptop view"
              aria-label="Desktop/Laptop view"
            >
              <RiMacbookLine /> {viewport === "desktop" ? <span>Laptop</span> : null}
            </button>
            <button
              type="button"
              className={viewport === "tablet" ? "active" : ""}
              onClick={() => setViewport("tablet")}
              title="Tablet view"
              aria-label="Tablet view"
            >
              <RiTabletLine /> {viewport === "tablet" ? <span>Tablet</span> : null}
            </button>
            <button
              type="button"
              className={viewport === "mobile" ? "active" : ""}
              onClick={() => setViewport("mobile")}
              title="Mobile view"
              aria-label="Mobile view"
            >
              <RiSmartphoneLine /> {viewport === "mobile" ? <span>Mobile</span> : null}
            </button>
          </div>

          {frameLayout.scale < 0.995 && (
            <span
              className="scale-pill"
              title={`Scaled down to fit ${frameLayout.virtualWidth}px ${viewport} view`}
            >
              {Math.round(frameLayout.scale * 100)}%
            </span>
          )}

          <button
            type="button"
            className="btn btn-ghost btn-xs icon-btn"
            onClick={() => {
              setBridgeReady(false);
              setReloadNonce((n) => n + 1);
            }}
            title="Reload preview"
            aria-label="Reload preview"
          >
            <RiRefreshLine />
          </button>

          <div className="preview-settings-wrap" ref={settingsRef}>
            <button
              type="button"
              className={`btn btn-xs icon-btn ${settingsOpen ? "btn-secondary" : "btn-ghost"}`}
              onClick={() => setSettingsOpen((o) => !o)}
              title="Preview settings"
              aria-label="Preview settings"
              aria-expanded={settingsOpen}
            >
              <RiSettings3Line />
            </button>

            {settingsOpen && (
              <div className="preview-settings-popover" role="menu">
                <div className="preview-settings-title">Preview Settings</div>

                {hasMultipleOrigins && (
                  <div className="preview-settings-section">
                    <span className="field-label">Preview Source</span>
                    <div className="stack-xs" style={{ marginTop: 4 }}>
                      <label className="preview-source-option">
                        <input
                          type="radio"
                          name="preview-origin"
                          checked={activeOrigin === site.previewUrl}
                          onChange={() => {
                            setBridgeReady(false);
                            setActiveOrigin(site.previewUrl);
                            setSettingsOpen(false);
                          }}
                        />
                        <div>
                          <div className="small">
                            <strong>
                              {isLocalPreview
                                ? "Local Dev Server"
                                : "Staging Draft Build"}
                            </strong>
                          </div>
                          <div className="muted tiny">{site.previewUrl}</div>
                        </div>
                      </label>
                      <label className="preview-source-option">
                        <input
                          type="radio"
                          name="preview-origin"
                          checked={activeOrigin === site.liveUrl}
                          onChange={() => {
                            setBridgeReady(false);
                            setActiveOrigin(site.liveUrl);
                            setSettingsOpen(false);
                          }}
                        />
                        <div>
                          <div className="small">
                            <strong>Live Published Site</strong>
                          </div>
                          <div className="muted tiny">{site.liveUrl}</div>
                        </div>
                      </label>
                    </div>
                  </div>
                )}

                <div className="preview-settings-section">
                  <div className="muted tiny">
                    Viewport: <strong>{viewport}</strong> (
                    {Math.round(frameLayout.virtualWidth)}px
                    {frameLayout.scale < 0.995
                      ? ` • scaled ${Math.round(frameLayout.scale * 100)}%`
                      : ""}
                    )
                  </div>
                </div>

                {fullPreviewUrl && (
                  <a
                    className="btn btn-secondary btn-xs"
                    href={fullPreviewUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setSettingsOpen(false)}
                    style={{ width: "100%" }}
                  >
                    Open in New Tab
                    <RiExternalLinkLine />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div ref={stageRef} className="iframe-stage">
        {iframeSrc ? (
          <div
            className={`iframe-frame-wrap${viewport === "mobile" ? " iframe-frame-wrap--mobile" : ""}`}
            style={{
              width: frameLayout.wrapWidth,
              height: frameLayout.wrapHeight,
            }}
          >
            <iframe
              ref={iframeRef}
              src={iframeSrc}
              title="Website Visual Preview"
              className="preview-iframe"
              style={{
                width: frameLayout.iframeWidth,
                height: frameLayout.iframeHeight,
                transform:
                  frameLayout.scale < 0.995
                    ? `scale(${frameLayout.scale})`
                    : undefined,
                transformOrigin: "top left",
              }}
              onLoad={() => {
                iframeRef.current?.contentWindow?.postMessage(
                  {
                    target: "web-studio-bridge",
                    type: "SET_MODE",
                    mode: interactionMode,
                  },
                  "*"
                );
              }}
            />
          </div>
        ) : (
          <div className="empty-card">
            <h3>No Preview URL Configured</h3>
            <p className="muted">
              Set the website&rsquo;s Live URL (e.g.{" "}
              <code>https://escolaportuguesavancouver.ca</code>) in the Admin
              Panel so Web Studio can overlay visual edits on the static site.
            </p>
          </div>
        )}
      </div>

      {activeMarkdownKey && (
        <div
          className="modal-backdrop"
          onClick={() => setActiveMarkdownKey(null)}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 640 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h3>Edit Section Content</h3>
                <span className="muted small">
                  Move cursor onto any line to reveal Markdown symbols (
                  <code>#</code>, <code>**</code>, <code>-</code>) • Updates
                  page live
                </span>
              </div>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => setActiveMarkdownKey(null)}
              >
                <RiCheckLine />
                Done
              </button>
            </div>
            <ObsidianMarkdownEditor
              value={activeMdValue}
              onChange={(nextMd) => onEditValue(activeMarkdownKey, nextMd)}
              minHeight={220}
              autoFocus
            />
          </div>
        </div>
      )}
    </div>
  );
}
