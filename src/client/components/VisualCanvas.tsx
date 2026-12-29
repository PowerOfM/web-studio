import { useEffect, useMemo, useRef, useState } from "react";
import type { SiteWithPermission, VfsFile } from "../../shared/types";
import {
  buildIframePatches,
  buildLiveCollectionSyncPayload,
  getOrderedGalleryRepoPaths,
  readValueByEditKey,
} from "../lib/vfs";
import { ObsidianMarkdownEditor } from "./ObsidianMarkdownEditor";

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
  hasDraftBranch: boolean;
  currentPagePath: string;
  viewport: "desktop" | "tablet" | "mobile";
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
  hasDraftBranch,
  currentPagePath,
  viewport,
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
  const [bridgeReady, setBridgeReady] = useState(false);
  const [iframeEditables, setIframeEditables] = useState<
    Array<{ editKey: string; editType: string }>
  >([]);
  const [iframeConditionKeys, setIframeConditionKeys] = useState<string[]>([]);
  const [activeMarkdownKey, setActiveMarkdownKey] = useState<string | null>(
    null
  );
  const [reloadNonce, setReloadNonce] = useState(0);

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
      if (!msg || msg.source !== "web-editor-bridge") return;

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
      { target: "web-editor-bridge", type: "SET_MODE", mode: interactionMode },
      "*"
    );
  }, [bridgeReady, interactionMode]);

  useEffect(() => {
    if (!bridgeReady || !iframeRef.current?.contentWindow) return;
    const win = iframeRef.current.contentWindow;

    // 1. Sync dynamic collection order/additions/deletions (Teachers, Curriculum, Calendar) first
    const collections = buildLiveCollectionSyncPayload(
      workingFiles,
      localImageDataUrls,
      activeOrigin
    );
    win.postMessage(
      {
        target: "web-editor-bridge",
        type: "SYNC_COLLECTIONS",
        collections,
      },
      "*"
    );

    // 2. Patch inline fields & conditional blocks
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
          target: "web-editor-bridge",
          type: "APPLY_PATCHES",
          patches,
          conditions,
        },
        "*"
      );
    }

    // Live-sync Gallery grid using explicit drag-and-drop order from src/data/gallery.json#images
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
        { target: "web-editor-bridge", type: "SYNC_GALLERY", items },
        "*"
      );
    }

    for (const [path, file] of Object.entries(workingFiles)) {
      if (!path.endsWith(".css") || file.deleted) continue;
      if (baseFiles[path]?.content !== file.content) {
        win.postMessage(
          {
            target: "web-editor-bridge",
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
  ]);

  const normalizedOrigin = (activeOrigin || "").replace(/\/$/, "");
  const iframeSrc = normalizedOrigin
    ? `${normalizedOrigin}${committedIframePath}${committedIframePath.includes("?") ? "&" : "?"}_we=${reloadNonce}`
    : "";

  const viewportWidth =
    viewport === "mobile"
      ? "390px"
      : viewport === "tablet"
        ? "860px"
        : "100%";

  const isLocalPreview =
    site.previewUrl.includes("localhost") ||
    site.previewUrl.includes("127.0.0.1");

  const activeMdValue = activeMarkdownKey
    ? String(readValueByEditKey(workingFiles, activeMarkdownKey) ?? "")
    : "";

  return (
    <div className="canvas-area">
      <div className="canvas-url-strip">
        <div className="url-pill">
          <span
            className={`status-dot ${bridgeReady ? "dot-green" : "dot-amber"}`}
            title={
              bridgeReady
                ? "Visual click-to-edit bridge connected"
                : "Connecting to page preview..."
            }
          />
          <span className="muted small">
            {interactionMode === "edit"
              ? "Click any text or image on the page to edit inline:"
              : "Browse mode:"}
          </span>
          <code>
            {normalizedOrigin
              ? `${normalizedOrigin}${normalizePagePath(currentPagePath)}`
              : "No preview URL configured"}
          </code>
        </div>
        <div className="field-row">
          {site.previewUrl &&
            site.liveUrl &&
            site.previewUrl !== site.liveUrl && (
              <select
                className="input input-xs"
                value={activeOrigin}
                onChange={(e) => {
                  setBridgeReady(false);
                  setActiveOrigin(e.target.value);
                }}
                title="Choose which static build backs the visual overlay"
              >
                <option value={site.previewUrl}>
                  {isLocalPreview
                    ? `Local Dev Server (${site.previewUrl})`
                    : `Staging Draft Build (${site.previewUrl})`}
                </option>
                <option value={site.liveUrl}>
                  Live Published Site ({site.liveUrl})
                </option>
              </select>
            )}
          <button
            className="btn btn-ghost btn-xs"
            onClick={() => {
              setBridgeReady(false);
              setReloadNonce((n) => n + 1);
            }}
          >
            ↻ Reload
          </button>
        </div>
      </div>

      <div className="iframe-stage">
        {iframeSrc ? (
          <div className="iframe-frame-wrap" style={{ width: viewportWidth }}>
            <iframe
              ref={iframeRef}
              src={iframeSrc}
              title="Website Visual Preview"
              className="preview-iframe"
              onLoad={() => {
                iframeRef.current?.contentWindow?.postMessage(
                  {
                    target: "web-editor-bridge",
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
              Panel so Web Editor can overlay visual edits on the static site.
            </p>
          </div>
        )}
      </div>

      {/* Hovering Obsidian-Style Live Preview Markdown Popover */}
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
                ✓ Done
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
