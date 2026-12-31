import {
  RiArrowDownSLine,
  RiArrowLeftLine,
  RiCloseLine,
  RiCodeSSlashLine,
  RiCursorHand,
  RiExternalLinkLine,
  RiMacbookLine,
  RiPencilFill,
  RiQuestionLine,
  RiRefreshLine,
  RiSmartphoneLine,
  RiTabletLine,
} from "@remixicon/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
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
import { EditorTutorial } from "./EditorTutorial";
import { ImagePickerModal } from "./ImagePickerModal";
import { ResizableDrawer } from "./ResizableDrawer";
import { SidebarDrawer, type DrawerTab } from "./SidebarDrawer";
import {
  normalizePagePath,
  VisualCanvas,
  type PreviewFrameMeta,
  type PreviewViewport,
} from "./VisualCanvas";
import { useAppStore } from "../store/appStore";
import { useStoredState } from "../helpers/useStoredState";

interface Props {
  siteId: string;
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
    "edit",
  );
  const [workspaceView, setWorkspaceView] = useState<"preview" | "code">(
    "preview",
  );
  const [activeCodeFile, setActiveCodeFile] = useState<string | null>(null);
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [bridgeReady, setBridgeReady] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [previewMenuOpen, setPreviewMenuOpen] = useState(false);
  const [frameMeta, setFrameMeta] = useState<PreviewFrameMeta>({
    scale: 1,
    virtualWidth: 1366,
  });
  const previewMenuRef = useRef<HTMLDivElement>(null);
  const [showLeftDrawer, setShowLeftDrawer] = useStoredState(
    "left_panel_visible",
    false,
  );
  const [showRightDrawer, setShowRightDrawer] = useStoredState(
    "right_panel_visible",
    false,
  );
  const [tutorialSeen, setTutorialSeen] = useStoredState(
    "editor_tutorial_seen",
    false,
    { debounceMs: 0 },
  );
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialFirstTime, setTutorialFirstTime] = useState(false);
  const [showSkipHint, setShowSkipHint] = useState(false);
  const tutorialAutoOpenedRef = useRef(false);
  const initialLeftDrawerRef = useRef(false);
  const initialRightDrawerRef = useRef(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("settings");
  const [isResizing, setIsResizing] = useState(false);

  const [focusedCollectionId, setFocusedCollectionId] = useState<string | null>(
    null,
  );
  const [focusedItemKey, setFocusedItemKey] = useState<string | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);

  const [imageModal, setImageModal] = useState<{
    open: boolean;
    targetDir: string;
    currentVal: string;
    multiple: boolean;
    existingValues: string[];
    onPicked: (publicUrl: string) => void;
    onPickedMultiple?: (publicUrls: string[]) => void;
  }>({
    open: false,
    targetDir: "public/assets/images",
    currentVal: "",
    multiple: false,
    existingValues: [],
    onPicked: () => {},
  });

  const [loading, setLoading] = useState(true);
  const [gitBusy, setGitBusy] = useState<
    "" | "saving" | "publishing" | "discarding" | "syncing"
  >("");
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadSite = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setBridgeReady(false);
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
      setLoadError(err?.message || "Failed to load site workspace");
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    loadSite();
  }, [loadSite]);

  const openTutorial = useCallback(
    (isFirstTime: boolean) => {
      initialLeftDrawerRef.current = showLeftDrawer;
      initialRightDrawerRef.current = showRightDrawer;
      setShowSkipHint(false);
      setTutorialFirstTime(isFirstTime);
      setTutorialOpen(true);
    },
    [showLeftDrawer, showRightDrawer],
  );

  useEffect(() => {
    if (
      !loading &&
      workspace &&
      !tutorialSeen &&
      !tutorialAutoOpenedRef.current
    ) {
      tutorialAutoOpenedRef.current = true;
      openTutorial(true);
    }
  }, [loading, workspace, tutorialSeen, openTutorial]);

  useEffect(() => {
    if (!showSkipHint) return;
    const timer = window.setTimeout(() => setShowSkipHint(false), 6500);
    return () => window.clearTimeout(timer);
  }, [showSkipHint]);

  const restoreDrawersAfterTutorial = useCallback(() => {
    if (!initialLeftDrawerRef.current) {
      setShowLeftDrawer(false);
    }
    if (!initialRightDrawerRef.current) {
      setShowRightDrawer(false);
    }
  }, [setShowLeftDrawer, setShowRightDrawer]);

  const handleCloseTutorial = useCallback(() => {
    setTutorialOpen(false);
    setTutorialSeen(true);
    restoreDrawersAfterTutorial();
  }, [setTutorialSeen, restoreDrawersAfterTutorial]);

  const handleSkipTutorial = useCallback(() => {
    handleCloseTutorial();
    setShowSkipHint(true);
  }, [handleCloseTutorial]);

  const handleTutorialStepChange = useCallback(
    (stepId: string) => {
      if (stepId === "site-settings") {
        setShowLeftDrawer(true);
        setDrawerTab("settings");
        if (!initialRightDrawerRef.current) setShowRightDrawer(false);
      } else if (stepId === "site-lists") {
        setShowLeftDrawer(true);
        setDrawerTab("collections");
        if (!initialRightDrawerRef.current) setShowRightDrawer(false);
      } else if (stepId === "ai-panel") {
        setShowRightDrawer(true);
        if (!initialLeftDrawerRef.current) setShowLeftDrawer(false);
      } else {
        if (stepId === "edit-text" || stepId === "edit-photo") {
          setWorkspaceView("preview");
          setInteractionMode("edit");
        } else if (stepId === "viewport" || stepId === "browse-mode") {
          setWorkspaceView("preview");
        }
        if (!initialLeftDrawerRef.current) setShowLeftDrawer(false);
        if (!initialRightDrawerRef.current) setShowRightDrawer(false);
      }
    },
    [setShowLeftDrawer, setShowRightDrawer],
  );

  const hasSavedDraftCommits = Boolean(
    branchStatus && (branchStatus.aheadBy > 0 || branchStatus.hasDraftBranch),
  );

  const defaultPreviewOrigin = useMemo(() => {
    if (!workspace) return "";
    if (workspace.site.repoMode === "local") {
      return workspace.site.previewUrl || workspace.site.liveUrl || "";
    }
    if (branchStatus?.hasDraftBranch && workspace.site.previewUrl) {
      return workspace.site.previewUrl;
    }
    return workspace.site.liveUrl || workspace.site.previewUrl || "";
  }, [workspace, branchStatus?.hasDraftBranch]);

  const [activeOrigin, setActiveOrigin] = useState("");

  useEffect(() => {
    setActiveOrigin(defaultPreviewOrigin);
  }, [defaultPreviewOrigin]);

  useEffect(() => {
    if (!previewMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        previewMenuRef.current &&
        !previewMenuRef.current.contains(e.target as Node)
      ) {
        setPreviewMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [previewMenuOpen]);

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
    [baseFiles, workingFiles],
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
    (writes: Array<{ path: string; content: string }>, deletes: string[]) => {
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
    [],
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
    [baseFiles],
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
        prev.includes(repoPath) ? prev : [...prev, repoPath].sort(),
      );
    },
    [],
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
    [],
  );

  const handleOpenCodeFile = useCallback(
    (filePath: string) => {
      if (!isAdmin) return;
      setActiveCodeFile(filePath);
      setWorkspaceView("code");
    },
    [isAdmin],
  );

  async function handleSaveDraft() {
    if (!workspace || changedFiles.length === 0) return;
    setGitBusy("saving");
    try {
      const summary = prompt(
        "Optional note for this draft save:",
        `Update ${changedFiles.length} file(s)`,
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
      toast.success(
        `${changedFiles.length} changes saved! The staging preview will be updated in about 5 minutes.`,
      );
    } catch (err: any) {
      toast.error(err?.message || "Failed to save draft");
    } finally {
      setGitBusy("");
    }
  }

  async function handlePublish() {
    if (!workspace) return;
    if (changedFiles.length > 0) {
      alert(
        "Please click 'Save Draft' first before publishing to the live site.",
      );
      return;
    }
    const msg = prompt(
      "Publish draft changes to the live production website? Optional release note:",
      `Publish updates to ${workspace.site.name}`,
    );
    if (msg === null) return;

    setGitBusy("publishing");
    try {
      const res = await api.publishDraft(siteId, msg || undefined);
      setBranchStatus(res.branchStatus);
      toast.success(
        `Changes submitted! The new website will be published to production in about 5 minutes.`,
      );
    } catch (err: any) {
      toast.error(err?.message || "Failed to publish draft");
    } finally {
      setGitBusy("");
    }
  }

  async function handleDiscardDraft() {
    if (
      !confirm(
        "Discard ALL draft changes and reset workspace back to the live production branch?",
      )
    ) {
      return;
    }
    setGitBusy("discarding");
    try {
      await api.discardDraft(siteId);
      await loadSite();
      toast.success("Draft discarded. Workspace now matches production.");
    } catch (err: any) {
      toast.error(err?.message || "Failed to discard draft");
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
          {loadError && <div className="banner banner-error">{loadError}</div>}
        </main>
      </div>
    );
  }

  const previewOrigin =
    activeOrigin ||
    (workspace.site.repoMode === "local"
      ? workspace.site.previewUrl || workspace.site.liveUrl
      : hasSavedDraftCommits && workspace.site.previewUrl
        ? workspace.site.previewUrl
        : workspace.site.liveUrl || workspace.site.previewUrl);

  const normalizedCurrentPath = normalizePagePath(currentPagePath);
  const normalizedOrigin = (activeOrigin || "").replace(/\/$/, "");
  const fullPreviewUrl = normalizedOrigin
    ? `${normalizedOrigin}${normalizedCurrentPath}`
    : "";
  const isLocalPreview =
    workspace.site.previewUrl.includes("localhost") ||
    workspace.site.previewUrl.includes("127.0.0.1");
  const hasMultipleOrigins = Boolean(
    workspace.site.previewUrl &&
      workspace.site.liveUrl &&
      workspace.site.previewUrl !== workspace.site.liveUrl,
  );
  const isKnownPage = liveManifest.pages.some(
    (p) => normalizePagePath(p.path) === normalizedCurrentPath,
  );
  const isCodeView = isAdmin && workspaceView === "code";

  const ViewportIcon =
    viewport === "mobile"
      ? RiSmartphoneLine
      : viewport === "tablet"
        ? RiTabletLine
        : RiMacbookLine;

  return (
    <div className={`editor-shell${isResizing ? " is-resizing" : ""}`}>
      <header className="editor-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="brand-home-btn"
            onClick={() => setLocation("/")}
            title={`Back to Your Websites — ${workspace.site.name}`}
            aria-label={`Back to Your Websites (${workspace.site.name})`}
          >
            <span className="brand-pill">W</span>
            <RiArrowLeftLine />
          </button>

          {!isCodeView && (
            <>
              <div className="topbar-page-control">
                <span
                  className={`status-dot ${bridgeReady ? "dot-green" : "dot-amber"}`}
                  title={
                    bridgeReady
                      ? "Visual click-to-edit bridge connected"
                      : "Connecting to page preview..."
                  }
                />
                <select
                  className="input input-xs topbar-page-select"
                  value={normalizedCurrentPath}
                  onChange={(e) => handleNavigatePage(e.target.value)}
                  aria-label="Select page"
                >
                  {liveManifest.pages.map((p) => {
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
              </div>

              <div className="preview-settings-wrap" ref={previewMenuRef}>
                <button
                  type="button"
                  className={`btn btn-xs topbar-preview-btn ${previewMenuOpen ? "btn-secondary" : "btn-ghost"}`}
                  onClick={() => setPreviewMenuOpen((o) => !o)}
                  title="Viewport & preview settings"
                  aria-label="Viewport and preview settings"
                  aria-expanded={previewMenuOpen}
                  data-tutorial="viewport-btn"
                >
                  <ViewportIcon />
                  {frameMeta.scale < 0.995 && (
                    <span className="topbar-scale-label">
                      {Math.round(frameMeta.scale * 100)}%
                    </span>
                  )}
                  <RiArrowDownSLine className="topbar-caret" />
                </button>

                {previewMenuOpen && (
                  <div
                    className="preview-settings-popover preview-settings-popover--left"
                    role="menu"
                  >
                    <div className="preview-settings-header">
                      <span className="preview-settings-title">Preview</span>
                      <span className="muted tiny">{workspace.site.name}</span>
                    </div>

                    <div className="preview-settings-section">
                      <span className="field-label">Viewport</span>
                      <div
                        className="segmented segmented-icons preview-viewport-segmented"
                        role="group"
                        aria-label="Viewport size"
                      >
                        <button
                          type="button"
                          className={viewport === "desktop" ? "active" : ""}
                          onClick={() => setViewport("desktop")}
                        >
                          <RiMacbookLine />
                          <span>Laptop</span>
                        </button>
                        <button
                          type="button"
                          className={viewport === "tablet" ? "active" : ""}
                          onClick={() => setViewport("tablet")}
                        >
                          <RiTabletLine />
                          <span>Tablet</span>
                        </button>
                        <button
                          type="button"
                          className={viewport === "mobile" ? "active" : ""}
                          onClick={() => setViewport("mobile")}
                        >
                          <RiSmartphoneLine />
                          <span>Mobile</span>
                        </button>
                      </div>
                      <div className="muted tiny" style={{ marginTop: 6 }}>
                        {Math.round(frameMeta.virtualWidth)}px
                        {frameMeta.scale < 0.995
                          ? ` • scaled ${Math.round(frameMeta.scale * 100)}%`
                          : ""}
                      </div>
                    </div>

                    {hasMultipleOrigins && (
                      <div className="preview-settings-section">
                        <span className="field-label">Preview Source</span>
                        <div className="stack-xs" style={{ marginTop: 4 }}>
                          <label className="preview-source-option">
                            <input
                              type="radio"
                              name="preview-origin"
                              checked={
                                activeOrigin === workspace.site.previewUrl
                              }
                              onChange={() => {
                                setBridgeReady(false);
                                setActiveOrigin(workspace.site.previewUrl);
                                setPreviewMenuOpen(false);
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
                              <div className="muted tiny">
                                {workspace.site.previewUrl}
                              </div>
                            </div>
                          </label>
                          <label className="preview-source-option">
                            <input
                              type="radio"
                              name="preview-origin"
                              checked={activeOrigin === workspace.site.liveUrl}
                              onChange={() => {
                                setBridgeReady(false);
                                setActiveOrigin(workspace.site.liveUrl);
                                setPreviewMenuOpen(false);
                              }}
                            />
                            <div>
                              <div className="small">
                                <strong>Live Published Site</strong>
                              </div>
                              <div className="muted tiny">
                                {workspace.site.liveUrl}
                              </div>
                            </div>
                          </label>
                        </div>
                      </div>
                    )}

                    <div className="preview-settings-section">
                      <span className="field-label">URL</span>
                      <code
                        className="preview-url-box"
                        title={fullPreviewUrl || "No preview URL configured"}
                      >
                        {fullPreviewUrl || "No preview URL configured"}
                      </code>
                    </div>

                    <div className="stack-xs">
                      {fullPreviewUrl && (
                        <a
                          className="btn btn-secondary btn-xs"
                          href={fullPreviewUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() => setPreviewMenuOpen(false)}
                          style={{ width: "100%" }}
                        >
                          Open in New Tab
                          <RiExternalLinkLine />
                        </a>
                      )}
                      {workspace.site.previewUrl &&
                        workspace.site.repoMode === "github" &&
                        hasSavedDraftCommits &&
                        activeOrigin !== workspace.site.previewUrl && (
                          <a
                            className="btn btn-ghost btn-xs"
                            href={workspace.site.previewUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => setPreviewMenuOpen(false)}
                            style={{ width: "100%" }}
                          >
                            Open Staging Link
                            <RiExternalLinkLine />
                          </a>
                        )}
                    </div>
                  </div>
                )}
              </div>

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
            </>
          )}
        </div>

        <div className="topbar-center">
          <div className="segmented" data-tutorial="mode-toggle">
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
                        normalizePagePath(p.path) === normalizedCurrentPath,
                    );
                    const preferred = pageEntry?.dataFiles?.find(
                      (f) => workingFiles[f] && !workingFiles[f].deleted,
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
                  toast.error(err?.message || "Sync failed");
                } finally {
                  setGitBusy("");
                }
              }}
            >
              Sync ({branchStatus.behindBy} behind)
            </button>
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
            data-tutorial="save-draft-btn"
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
              data-tutorial="publish-btn"
            >
              {gitBusy === "publishing" ? "Publishing..." : "Publish Live"}
            </button>
          )}

          <div className="topbar-help-wrap">
            <button
              type="button"
              className={`btn btn-ghost btn-sm icon-btn topbar-help-btn${tutorialOpen ? " active" : ""}`}
              onClick={() => {
                if (tutorialOpen) {
                  handleCloseTutorial();
                } else {
                  openTutorial(false);
                }
              }}
              title="Editor guide & tutorial"
              aria-label="Open editor tutorial"
              aria-pressed={tutorialOpen}
              data-tutorial="help-btn"
            >
              <RiQuestionLine />
            </button>

            {showSkipHint && !tutorialOpen && (
              <div className="tutorial-skip-hint" role="status">
                <div className="tutorial-skip-hint-arrow" aria-hidden="true" />
                <span>
                  You can reopen the editor guide anytime from this button.
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs icon-btn"
                  onClick={() => setShowSkipHint(false)}
                  aria-label="Dismiss message"
                >
                  <RiCloseLine />
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="editor-columns">
        <ResizableDrawer
          name="Site Panel"
          alignment="left"
          defaultWidth={335}
          minWidth={240}
          maxWidth={560}
          isOpen={showLeftDrawer}
          onOpenChange={setShowLeftDrawer}
          onResizeStateChange={setIsResizing}
          dataTutorial="site-panel"
        >
          {({ onCollapse }) => (
            <SidebarDrawer
              onCollapse={onCollapse}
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
                setImageModal({
                  open: true,
                  targetDir,
                  currentVal,
                  multiple: false,
                  existingValues: [],
                  onPicked,
                })
              }
              onOpenMultiImagePicker={(
                targetDir,
                existingValues,
                onPickedMultiple,
              ) =>
                setImageModal({
                  open: true,
                  targetDir,
                  currentVal: "",
                  multiple: true,
                  existingValues,
                  onPicked: () => {},
                  onPickedMultiple,
                })
              }
            />
          )}
        </ResizableDrawer>

        <div
          className="workspace-center-slot"
          data-tutorial="canvas"
          style={{
            display: isCodeView ? "none" : "flex",
          }}
        >
          <VisualCanvas
            collections={liveManifest.collections}
            activeOrigin={activeOrigin}
            viewport={viewport}
            reloadNonce={reloadNonce}
            bridgeReady={bridgeReady}
            onBridgeReadyChange={setBridgeReady}
            onFrameMetaChange={setFrameMeta}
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
                multiple: false,
                existingValues: [],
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

        <ResizableDrawer
          name="AI Assistant"
          alignment="right"
          defaultWidth={350}
          minWidth={260}
          maxWidth={600}
          isOpen={showRightDrawer}
          onOpenChange={setShowRightDrawer}
          onResizeStateChange={setIsResizing}
          dataTutorial="ai-panel"
        >
          {({ onCollapse }) => (
            <AiAssistantPanel
              onCollapse={onCollapse}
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
          )}
        </ResizableDrawer>
      </div>

      <ImagePickerModal
        isOpen={imageModal.open}
        currentSrc={imageModal.currentVal}
        multiple={imageModal.multiple}
        existingValues={imageModal.existingValues}
        mediaPaths={mediaPaths}
        localImageDataUrls={localImageDataUrls}
        previewOrigin={previewOrigin}
        targetDirectory={imageModal.targetDir}
        manifest={liveManifest}
        onSelect={imageModal.onPicked}
        onSelectMultiple={imageModal.onPickedMultiple}
        onUploadImage={handleUploadImage}
        onClose={() => setImageModal((m) => ({ ...m, open: false }))}
      />

      <EditorTutorial
        isOpen={tutorialOpen}
        isFirstTime={tutorialFirstTime}
        canPublish={Boolean(workspace.site.canPublish)}
        onClose={handleCloseTutorial}
        onSkip={handleSkipTutorial}
        onStepChange={handleTutorialStepChange}
      />
    </div>
  );
}
