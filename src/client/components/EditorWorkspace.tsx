import {
  RiArrowLeftLine,
  RiCloseLine,
  RiCodeSSlashLine,
  RiCursorHand,
  RiExternalLinkLine,
  RiPencilFill,
} from "@remixicon/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import type {
  BranchStatus,
  VfsFile,
  WebStudioManifest,
  WorkspacePayload,
} from "../../shared/types";
import { api } from "../lib/api";
import type { CompressedImageResult } from "../lib/image-optimizer";
import { computeChangedFiles, writeValueByEditKey } from "../lib/vfs";
import { AiAssistantPanel } from "./AiAssistantPanel";
import { CodeEditorPane } from "./CodeEditorPane";
import { ImagePickerModal } from "./ImagePickerModal";
import { SidebarDrawer, type DrawerTab } from "./SidebarDrawer";
import { normalizePagePath, VisualCanvas } from "./VisualCanvas";
import { useAppStore } from "../store/appStore";

interface Props {
  siteId: string;
}

function readStoredWidth(key: string, fallback: number, min: number, max: number) {
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return raw;
  } catch (error) {
    console.warn('Unable to read stored sidebar width values', error)
    localStorage.removeItem(key)
  }
  return fallback;
}

export function EditorWorkspace({ siteId }: Props) {
  const { user } = useAppStore();
  const isAdmin = Boolean(user?.isAdmin);
  const [, setLocation] = useLocation();
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [baseFiles, setBaseFiles] = useState<Record<string, VfsFile>>({});
  const [workingFiles, setWorkingFiles] = useState<Record<string, VfsFile>>({});
  const [branchStatus, setBranchStatus] = useState<BranchStatus | null>(null);
  const [mediaPaths, setMediaPaths] = useState<string[]>([]);
  const [localImageDataUrls, setLocalImageDataUrls] = useState<
    Record<string, string>
  >({});

  const [currentPagePath, setCurrentPagePath] = useState("/");
  const [interactionMode, setInteractionMode] = useState<"edit" | "navigate">(
    "edit"
  );
  const [workspaceView, setWorkspaceView] = useState<"preview" | "code">(
    "preview"
  );
  const [activeCodeFile, setActiveCodeFile] = useState<string | null>(null);
  const [showLeftDrawer, setShowLeftDrawer] = useState(true);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("settings");
  const [showAiPanel, setShowAiPanel] = useState(true);

  const [leftWidth, setLeftWidth] = useState(() =>
    readStoredWidth("we_left_panel_width", 335, 240, 560)
  );
  const [rightWidth, setRightWidth] = useState(() =>
    readStoredWidth("we_right_panel_width", 350, 260, 600)
  );
  const [resizingSide, setResizingSide] = useState<"left" | "right" | null>(
    null
  );

  const [focusedCollectionId, setFocusedCollectionId] = useState<string | null>(
    null
  );
  const [focusedItemKey, setFocusedItemKey] = useState<string | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);

  const [imageModal, setImageModal] = useState<{
    open: boolean;
    targetDir: string;
    currentVal: string;
    onPicked: (publicUrl: string) => void;
  }>({
    open: false,
    targetDir: "public/assets/images",
    currentVal: "",
    onPicked: () => {},
  });

  const [loading, setLoading] = useState(true);
  const [gitBusy, setGitBusy] = useState<
    "" | "saving" | "publishing" | "discarding" | "syncing"
  >("");
  const [banner, setBanner] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const startResize = useCallback(
    (side: "left" | "right", startEvent: React.MouseEvent) => {
      startEvent.preventDefault();
      const startX = startEvent.clientX;
      const startW = side === "left" ? leftWidth : rightWidth;
      setResizingSide(side);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      let latest = startW;

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        if (side === "left") {
          latest = Math.max(240, Math.min(560, startW + delta));
          setLeftWidth(latest);
        } else {
          latest = Math.max(260, Math.min(600, startW - delta));
          setRightWidth(latest);
        }
      };

      const onUp = () => {
        setResizingSide(null);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        try {
          localStorage.setItem(
            side === "left" ? "we_left_panel_width" : "we_right_panel_width",
            String(Math.round(latest))
          );
        } catch {
          // ignore
        }
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [leftWidth, rightWidth]
  );

  const loadSite = useCallback(async () => {
    setLoading(true);
    setBanner(null);
    try {
      const data = await api.loadWorkspace(siteId);
      setWorkspace(data);
      setBaseFiles(data.files);
      setWorkingFiles(data.files);
      setBranchStatus(data.branchStatus);
      setMediaPaths(data.mediaPaths);
      setLocalImageDataUrls({});
      if (data.manifest.pages.length > 0) {
        setCurrentPagePath(normalizePagePath(data.manifest.pages[0].path));
      }
    } catch (err: any) {
      setBanner({
        type: "error",
        text: err?.message || "Failed to load site workspace",
      });
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    loadSite();
  }, [loadSite]);

  const liveManifest = useMemo<WebStudioManifest | null>(() => {
    const manifestFile = workingFiles[".web-studio.json"];
    if (manifestFile && !manifestFile.deleted) {
      try {
        return JSON.parse(manifestFile.content) as WebStudioManifest;
      } catch {
        // keep last valid manifest while editing
      }
    }
    return workspace?.manifest ?? null;
  }, [workingFiles, workspace?.manifest]);

  const changedFiles = useMemo(
    () => computeChangedFiles(baseFiles, workingFiles),
    [baseFiles, workingFiles]
  );

  const handleEditKey = useCallback((editKey: string, newValue: any) => {
    setWorkingFiles((prev) => writeValueByEditKey(prev, editKey, newValue));
  }, []);

  const handleUpdateFile = useCallback((path: string, content: string) => {
    setWorkingFiles((prev) => ({
      ...prev,
      [path]: {
        path,
        encoding: "utf-8",
        content,
        sha: prev[path]?.sha,
        deleted: false,
      },
    }));
  }, []);

  const handleBatchMutateFiles = useCallback(
    (
      writes: Array<{ path: string; content: string }>,
      deletes: string[]
    ) => {
      setWorkingFiles((prev) => {
        const next = { ...prev };
        for (const delPath of deletes) {
          next[delPath] = {
            path: delPath,
            encoding: "utf-8",
            content: "",
            deleted: true,
          };
        }
        for (const w of writes) {
          next[w.path] = {
            path: w.path,
            encoding: "utf-8",
            content: w.content,
            sha: prev[w.path]?.sha,
            deleted: false,
          };
        }
        return next;
      });
    },
    []
  );

  const handleDeleteFile = useCallback((path: string) => {
    setWorkingFiles((prev) => ({
      ...prev,
      [path]: {
        path,
        encoding: "utf-8",
        content: "",
        deleted: true,
      },
    }));
    setLocalImageDataUrls((prev) => {
      const next = { ...prev };
      delete next[path];
      return next;
    });
  }, []);

  const handleRevertFile = useCallback(
    (path: string) => {
      setWorkingFiles((prev) => {
        const next = { ...prev };
        if (baseFiles[path]) {
          next[path] = baseFiles[path];
        } else {
          delete next[path];
        }
        return next;
      });
      setLocalImageDataUrls((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
    },
    [baseFiles]
  );

  const handleUploadImage = useCallback(
    (repoPath: string, compressed: CompressedImageResult) => {
      setWorkingFiles((prev) => ({
        ...prev,
        [repoPath]: {
          path: repoPath,
          encoding: "base64",
          content: compressed.base64,
          deleted: false,
        },
      }));
      setLocalImageDataUrls((prev) => ({
        ...prev,
        [repoPath]: compressed.dataUrl,
      }));
      setMediaPaths((prev) =>
        prev.includes(repoPath) ? prev : [...prev, repoPath].sort()
      );
    },
    []
  );

  const handleNavigatePage = useCallback((newPath: string) => {
    const clean = normalizePagePath(newPath);
    setCurrentPagePath(clean);
    setFocusedItemKey(null);
    setFocusedCollectionId(null);
  }, []);

  const handleOpenCollectionFromCanvas = useCallback(
    (collectionId: string, itemKey?: string) => {
      setShowLeftDrawer(true);
      setDrawerTab("collections");
      setFocusedCollectionId(collectionId);
      if (itemKey) {
        setFocusedItemKey(itemKey);
        setFocusNonce((n) => n + 1);
      }
    },
    []
  );

  const handleOpenCodeFile = useCallback(
    (filePath: string) => {
      if (!isAdmin) return;
      setActiveCodeFile(filePath);
      setWorkspaceView("code");
    },
    [isAdmin]
  );

  async function handleSaveDraft() {
    if (!workspace || changedFiles.length === 0) return;
    setGitBusy("saving");
    setBanner(null);
    try {
      const summary = prompt(
        "Optional note for this draft save:",
        `Update ${changedFiles.length} file(s)`
      );
      if (summary === null) {
        setGitBusy("");
        return;
      }
      const res = await api.saveDraft(siteId, {
        message: summary || undefined,
        baseDraftSha: branchStatus?.draftSha,
        changes: changedFiles,
      });
      setBranchStatus(res.branchStatus);

      const nextBase: Record<string, VfsFile> = {};
      for (const [k, v] of Object.entries(workingFiles)) {
        if (!v.deleted) nextBase[k] = v;
      }
      setBaseFiles(nextBase);
      setWorkingFiles(nextBase);
      setBanner({
        type: "success",
        text: `Saved ${changedFiles.length} changed file(s) to draft branch "${res.branchStatus.draftBranch}".`,
      });
    } catch (err: any) {
      setBanner({
        type: "error",
        text: err?.message || "Failed to save draft",
      });
    } finally {
      setGitBusy("");
    }
  }

  async function handlePublish() {
    if (!workspace) return;
    if (changedFiles.length > 0) {
      alert(
        "Please click 'Save Draft' first before publishing to the live site."
      );
      return;
    }
    const msg = prompt(
      "Publish draft changes to the live production website? Optional release note:",
      `Publish updates to ${workspace.site.name}`
    );
    if (msg === null) return;

    setGitBusy("publishing");
    setBanner(null);
    try {
      const res = await api.publishDraft(siteId, msg || undefined);
      setBranchStatus(res.branchStatus);
      setBanner({
        type: "success",
        text: `Published to "${res.branchStatus.prodBranch}"! Cloudflare Pages / Vercel will deploy the live site automatically.`,
      });
    } catch (err: any) {
      setBanner({
        type: "error",
        text: err?.message || "Failed to publish draft",
      });
    } finally {
      setGitBusy("");
    }
  }

  async function handleDiscardDraft() {
    if (
      !confirm(
        "Discard ALL draft changes and reset workspace back to the live production branch?"
      )
    ) {
      return;
    }
    setGitBusy("discarding");
    setBanner(null);
    try {
      await api.discardDraft(siteId);
      await loadSite();
      setBanner({
        type: "success",
        text: "Draft discarded. Workspace now matches production.",
      });
    } catch (err: any) {
      setBanner({
        type: "error",
        text: err?.message || "Failed to discard draft",
      });
    } finally {
      setGitBusy("");
    }
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <p>Loading website repository &amp; visual schema...</p>
      </div>
    );
  }

  if (!workspace || !liveManifest) {
    return (
      <div className="dashboard-shell">
        <header className="topbar">
          <button
            className="btn btn-secondary"
            onClick={() => setLocation("/")}
          >
            <RiArrowLeftLine />
            Back
          </button>
        </header>
        <main className="dashboard-main">
          {banner && <div className="banner banner-error">{banner.text}</div>}
        </main>
      </div>
    );
  }

  const hasSavedDraftCommits = Boolean(
    branchStatus && (branchStatus.aheadBy > 0 || branchStatus.hasDraftBranch)
  );
  const previewOrigin =
    workspace.site.repoMode === "local"
      ? workspace.site.previewUrl || workspace.site.liveUrl
      : hasSavedDraftCommits && workspace.site.previewUrl
        ? workspace.site.previewUrl
        : workspace.site.liveUrl || workspace.site.previewUrl;

  const normalizedCurrentPath = normalizePagePath(currentPagePath);

  return (
    <div className={`editor-shell${resizingSide ? " is-resizing" : ""}`}>
      <header className="editor-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="brand-home-btn"
            onClick={() => setLocation("/")}
            title="Back to Your Websites"
            aria-label="Back to Your Websites"
          >
            <span className="brand-pill">W</span>
            <RiArrowLeftLine />
          </button>
          <strong className="site-title">{workspace.site.name}</strong>
        </div>

        <div className="topbar-center">
          <div className="segmented">
            <button
              type="button"
              className={
                workspaceView === "preview" && interactionMode === "edit"
                  ? "active"
                  : ""
              }
              onClick={() => {
                setWorkspaceView("preview");
                setInteractionMode("edit");
              }}
              title="Click elements on the page to edit text or images inline"
            >
              <RiPencilFill />
              <span>Edit</span>
            </button>
            <button
              type="button"
              className={
                workspaceView === "preview" && interactionMode === "navigate"
                  ? "active"
                  : ""
              }
              onClick={() => {
                setWorkspaceView("preview");
                setInteractionMode("navigate");
              }}
              title="Click links and interact with the preview normally"
            >
              <RiCursorHand />
              <span>Browse</span>
            </button>
            {isAdmin && (
              <button
                type="button"
                className={workspaceView === "code" ? "active" : ""}
                onClick={() => {
                  if (!activeCodeFile) {
                    const pageEntry = liveManifest.pages.find(
                      (p) =>
                        normalizePagePath(p.path) === normalizedCurrentPath
                    );
                    const preferred = pageEntry?.dataFiles?.find(
                      (f) => workingFiles[f] && !workingFiles[f].deleted
                    );
                    if (preferred) setActiveCodeFile(preferred);
                  }
                  setWorkspaceView("code");
                }}
                title="Direct file editor (Admins only)"
              >
                <RiCodeSSlashLine />
                <span>Code</span>
              </button>
            )}
          </div>
        </div>

        <div className="topbar-right">
          {branchStatus && branchStatus.behindBy > 0 && (
            <button
              className="btn btn-secondary btn-sm"
              disabled={Boolean(gitBusy)}
              onClick={async () => {
                setGitBusy("syncing");
                try {
                  await api.syncDraft(siteId);
                  await loadSite();
                } catch (err: any) {
                  setBanner({
                    type: "error",
                    text: err?.message || "Sync failed",
                  });
                } finally {
                  setGitBusy("");
                }
              }}
            >
              Sync ({branchStatus.behindBy} behind)
            </button>
          )}

          {workspace.site.previewUrl &&
            workspace.site.repoMode === "github" &&
            hasSavedDraftCommits && (
              <a
                className="btn btn-secondary btn-sm"
                href={workspace.site.previewUrl}
                target="_blank"
                rel="noreferrer"
              >
                Staging Link
                <RiExternalLinkLine />
              </a>
            )}

          {(changedFiles.length > 0 || hasSavedDraftCommits) && (
            <button
              className="btn btn-ghost btn-sm"
              disabled={Boolean(gitBusy)}
              onClick={handleDiscardDraft}
              title="Discard draft branch and unsaved edits"
            >
              Discard
            </button>
          )}

          <button
            className="btn btn-secondary btn-sm"
            disabled={changedFiles.length === 0 || Boolean(gitBusy)}
            onClick={handleSaveDraft}
          >
            {gitBusy === "saving"
              ? "Saving..."
              : `Save Draft${changedFiles.length > 0 ? ` (${changedFiles.length})` : ""}`}
          </button>

          {workspace.site.canPublish && (
            <button
              className="btn btn-primary btn-sm"
              disabled={
                changedFiles.length > 0 ||
                !hasSavedDraftCommits ||
                Boolean(gitBusy)
              }
              title={
                changedFiles.length > 0
                  ? "Save your unsaved edits to Draft first"
                  : !hasSavedDraftCommits
                    ? "No saved draft commits waiting to publish"
                    : "Merge draft to live production branch"
              }
              onClick={handlePublish}
            >
              {gitBusy === "publishing" ? "Publishing..." : "Publish Live"}
            </button>
          )}
        </div>
      </header>

      {banner && (
        <div
          className={`workspace-banner ${
            banner.type === "error" ? "banner-error" : "banner-success"
          }`}
        >
          <span>{banner.text}</span>
          <button
            className="btn btn-ghost btn-xs"
            onClick={() => setBanner(null)}
            aria-label="Dismiss notice"
          >
            <RiCloseLine />
          </button>
        </div>
      )}

      <div className="editor-columns">
        <SidebarDrawer
          isOpen={showLeftDrawer}
          width={leftWidth}
          onToggleOpen={() => setShowLeftDrawer((v) => !v)}
          activeTab={drawerTab}
          onTabChange={setDrawerTab}
          manifest={liveManifest}
          currentPagePath={normalizedCurrentPath}
          workingFiles={workingFiles}
          baseFiles={baseFiles}
          changedFiles={changedFiles}
          mediaPaths={mediaPaths}
          localImageDataUrls={localImageDataUrls}
          previewOrigin={previewOrigin}
          focusedCollectionId={focusedCollectionId}
          focusedItemKey={focusedItemKey}
          focusNonce={focusNonce}
          onSelectCollection={(colId) => setFocusedCollectionId(colId)}
          onSelectItemKey={(itemKey) => setFocusedItemKey(itemKey)}
          onNavigatePage={handleNavigatePage}
          onEditKey={handleEditKey}
          onUpdateFile={handleUpdateFile}
          onBatchMutateFiles={handleBatchMutateFiles}
          onDeleteFile={handleDeleteFile}
          onRevertFile={handleRevertFile}
          onUploadImage={handleUploadImage}
          isAdmin={isAdmin}
          onOpenCodeFile={isAdmin ? handleOpenCodeFile : undefined}
          onOpenImagePicker={(targetDir, currentVal, onPicked) =>
            setImageModal({ open: true, targetDir, currentVal, onPicked })
          }
        />

        {showLeftDrawer && (
          <div
            className={`panel-resizer${resizingSide === "left" ? " active" : ""}`}
            onMouseDown={(e) => startResize("left", e)}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize left panel"
          />
        )}

        <div
          className="workspace-center-slot"
          style={{ display: isAdmin && workspaceView === "code" ? "none" : "flex" }}
        >
          <VisualCanvas
            site={workspace.site}
            pages={liveManifest.pages}
            collections={liveManifest.collections}
            hasDraftBranch={Boolean(branchStatus?.hasDraftBranch)}
            currentPagePath={normalizedCurrentPath}
            interactionMode={interactionMode}
            workingFiles={workingFiles}
            baseFiles={baseFiles}
            mediaPaths={mediaPaths}
            localImageDataUrls={localImageDataUrls}
            onEditValue={handleEditKey}
            onRequestImageSwap={(editKey, currentSrc) =>
              setImageModal({
                open: true,
                targetDir:
                  liveManifest.media?.imagesDir || "public/assets/images",
                currentVal: currentSrc,
                onPicked: (pickedUrl) => handleEditKey(editKey, pickedUrl),
              })
            }
            onNavigatePage={handleNavigatePage}
            onOpenCollection={handleOpenCollectionFromCanvas}
          />
        </div>

        {isAdmin && workspaceView === "code" && (
          <CodeEditorPane
            manifest={liveManifest}
            workingFiles={workingFiles}
            baseFiles={baseFiles}
            selectedPath={activeCodeFile}
            onSelectPath={setActiveCodeFile}
            onUpdateFile={handleUpdateFile}
            onDeleteFile={handleDeleteFile}
            onRevertFile={handleRevertFile}
          />
        )}

        {showAiPanel && (
          <div
            className={`panel-resizer${resizingSide === "right" ? " active" : ""}`}
            onMouseDown={(e) => startResize("right", e)}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize AI panel"
          />
        )}

        <AiAssistantPanel
          isOpen={showAiPanel}
          width={rightWidth}
          onToggleOpen={() => setShowAiPanel((v) => !v)}
          siteId={siteId}
          manifest={liveManifest}
          currentPagePath={normalizedCurrentPath}
          workingFiles={workingFiles}
          mediaPaths={mediaPaths}
          defaultModel={workspace.llmConfig.defaultModel}
          allowedModels={workspace.llmConfig.allowedModels}
          modelConfigs={workspace.llmConfig.modelConfigs}
          onApplyFiles={setWorkingFiles}
        />
      </div>

      <ImagePickerModal
        isOpen={imageModal.open}
        currentSrc={imageModal.currentVal}
        mediaPaths={mediaPaths}
        localImageDataUrls={localImageDataUrls}
        previewOrigin={previewOrigin}
        targetDirectory={imageModal.targetDir}
        manifest={liveManifest}
        onSelect={imageModal.onPicked}
        onUploadImage={handleUploadImage}
        onClose={() => setImageModal((m) => ({ ...m, open: false }))}
      />
    </div>
  );
}
