import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import {
  bracketMatching,
  HighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import {
  RiAddLine,
  RiArrowDownSLine,
  RiArrowGoBackLine,
  RiArrowRightSLine,
  RiCodeSSlashLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFileCodeLine,
  RiFolderLine,
  RiFolderOpenLine,
  RiSearchLine,
  RiTextWrap,
} from "@remixicon/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { isPathEditable, normalizeRepoPath } from "../../shared/paths";
import type { VfsFile, WebStudioManifest } from "../../shared/types";

interface Props {
  manifest: WebStudioManifest;
  workingFiles: Record<string, VfsFile>;
  baseFiles: Record<string, VfsFile>;
  selectedPath: string | null;
  onSelectPath: (path: string | null) => void;
  onUpdateFile: (path: string, content: string) => void;
  onDeleteFile: (path: string) => void;
  onRevertFile: (path: string) => void;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const filePath of paths) {
    const parts = filePath.split("/");
    let current = root;
    let acc = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      acc = acc ? `${acc}/${part}` : part;
      const isDir = i < parts.length - 1;

      let existing = current.find((n) => n.name === part && n.isDir === isDir);
      if (!existing) {
        existing = { name: part, path: acc, isDir, children: [] };
        current.push(existing);
      }
      current = existing.children;
    }
  }

  function sortNodes(nodes: TreeNode[]): TreeNode[] {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.isDir) sortNodes(n.children);
    }
    return nodes;
  }

  return sortNodes(root);
}

function getLanguageExtension(filePath: string): Extension[] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".json")) return [json()];
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return [markdown()];
  if (lower.endsWith(".css")) return [css()];
  if (lower.endsWith(".tsx")) return [javascript({ jsx: true, typescript: true })];
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) {
    return [javascript({ typescript: true })];
  }
  if (lower.endsWith(".jsx")) return [javascript({ jsx: true })];
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return [javascript()];
  }
  if (
    lower.endsWith(".html") ||
    lower.endsWith(".htm") ||
    lower.endsWith(".astro") ||
    lower.endsWith(".svg") ||
    lower.endsWith(".xml")
  ) {
    return [html()];
  }
  return [];
}

const darkHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: "#c084fc" },
  { tag: [t.string, t.special(t.string), t.inserted], color: "#86efac" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#fbbf24" },
  { tag: [t.propertyName, t.attributeName], color: "#7dd3fc" },
  { tag: [t.tagName], color: "#f472b6" },
  { tag: [t.angleBracket], color: "#64748b" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#60a5fa" },
  { tag: [t.typeName, t.className, t.namespace], color: "#fde047" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "#e2e8f0" },
  { tag: [t.comment, t.meta], color: "#64748b", fontStyle: "italic" },
  { tag: [t.punctuation, t.separator, t.bracket, t.operator], color: "#94a3b8" },
  { tag: [t.heading, t.strong], color: "#7dd3fc", fontWeight: "700" },
  { tag: [t.emphasis], color: "#f8fafc", fontStyle: "italic" },
  { tag: [t.link, t.url], color: "#38bdf8", textDecoration: "underline" },
  { tag: [t.invalid, t.deleted], color: "#fca5a5" },
]);

const codeEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      fontSize: "13.5px",
      backgroundColor: "#0f172a",
      color: "#e2e8f0",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-scroller": {
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      lineHeight: "1.6",
      overflow: "auto",
    },
    ".cm-content": {
      padding: "12px 0",
      caretColor: "#38bdf8",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#38bdf8",
    },
    ".cm-line": {
      padding: "0 14px",
    },
    ".cm-gutters": {
      backgroundColor: "#111827",
      color: "#64748b",
      borderRight: "1px solid #1e293b",
      userSelect: "none",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 12px",
      minWidth: "42px",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(148, 163, 184, 0.08)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#1e293b",
      color: "#e2e8f0",
      fontWeight: "600",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "rgba(56, 189, 248, 0.24)",
      },
    ".cm-matchingBracket": {
      backgroundColor: "rgba(56, 189, 248, 0.18)",
      outline: "1px solid rgba(56, 189, 248, 0.45)",
      borderRadius: "2px",
    },
  },
  { dark: true }
);

export function CodeEditorPane({
  manifest,
  workingFiles,
  baseFiles,
  selectedPath,
  onSelectPath,
  onUpdateFile,
  onDeleteFile,
  onRevertFile,
}: Props) {
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "changed">("all");
  const [wordWrap, setWordWrap] = useState(false);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>(
    {}
  );

  const editorHostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const wrapCompartmentRef = useRef(new Compartment());
  const onUpdateFileRef = useRef(onUpdateFile);
  onUpdateFileRef.current = onUpdateFile;
  const selectedPathRef = useRef(selectedPath);
  selectedPathRef.current = selectedPath;

  // All editable non-deleted UTF-8 files currently in VFS
  const allTextPaths = useMemo(() => {
    return Object.values(workingFiles)
      .filter((f) => !f.deleted && f.encoding !== "base64")
      .map((f) => f.path)
      .sort((a, b) => a.localeCompare(b));
  }, [workingFiles]);

  // Track which paths are modified or newly created compared to baseFiles
  const changeStatusByPath = useMemo(() => {
    const map: Record<string, "new" | "modified"> = {};
    for (const p of allTextPaths) {
      const base = baseFiles[p];
      const cur = workingFiles[p];
      if (!cur || cur.deleted) continue;
      if (!base) {
        map[p] = "new";
      } else if (base.content !== cur.content) {
        map[p] = "modified";
      }
    }
    return map;
  }, [allTextPaths, baseFiles, workingFiles]);

  const changedCount = useMemo(
    () => Object.keys(changeStatusByPath).length,
    [changeStatusByPath]
  );

  const filteredPaths = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTextPaths.filter((p) => {
      if (filterMode === "changed" && !changeStatusByPath[p]) return false;
      if (q && !p.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allTextPaths, filterMode, changeStatusByPath, search]);

  const fileTree = useMemo(() => buildFileTree(filteredPaths), [filteredPaths]);

  // Ensure selectedPath points to a valid existing text file
  const activeFile =
    selectedPath &&
    workingFiles[selectedPath] &&
    !workingFiles[selectedPath].deleted &&
    workingFiles[selectedPath].encoding !== "base64"
      ? workingFiles[selectedPath]
      : null;

  useEffect(() => {
    if (!activeFile && allTextPaths.length > 0) {
      onSelectPath(allTextPaths[0]);
    }
  }, [activeFile, allTextPaths, onSelectPath]);

  // Auto-expand ancestor folders when a file is selected (e.g. jumped from Changes tab)
  useEffect(() => {
    if (!selectedPath) return;
    const parts = selectedPath.split("/");
    if (parts.length <= 1) return;
    setCollapsedDirs((prev) => {
      let changed = false;
      const next = { ...prev };
      let acc = "";
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        if (next[acc]) {
          next[acc] = false;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [selectedPath]);

  // Mount or re-mount CodeMirror whenever the selected file changes
  useEffect(() => {
    if (!editorHostRef.current || !activeFile) {
      if (viewRef.current) {
        viewRef.current.destroy();
        viewRef.current = null;
      }
      return;
    }

    const wrapCompartment = wrapCompartmentRef.current;

    const state = EditorState.create({
      doc: activeFile.content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        bracketMatching(),
        history(),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        ...getLanguageExtension(activeFile.path),
        syntaxHighlighting(darkHighlightStyle),
        wrapCompartment.of(wordWrap ? EditorView.lineWrapping : []),
        codeEditorTheme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged && selectedPathRef.current) {
            onUpdateFileRef.current(
              selectedPathRef.current,
              update.state.doc.toString()
            );
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: editorHostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Re-initialize only when active file path changes; content & wrap sync below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.path]);

  // Sync external VFS updates (AI edits, Revert from Changes tab) into CodeMirror
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activeFile) return;
    const currentText = view.state.doc.toString();
    if (currentText !== activeFile.content) {
      view.dispatch({
        changes: { from: 0, to: currentText.length, insert: activeFile.content },
      });
    }
  }, [activeFile?.content, activeFile]);

  // Toggle word wrap dynamically without losing undo history or cursor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompartmentRef.current.reconfigure(
        wordWrap ? EditorView.lineWrapping : []
      ),
    });
  }, [wordWrap]);

  const jsonError = useMemo(() => {
    if (!activeFile || !activeFile.path.endsWith(".json")) return null;
    try {
      JSON.parse(activeFile.content);
      return null;
    } catch (err: any) {
      return err?.message || "Invalid JSON";
    }
  }, [activeFile]);

  const lineCount = useMemo(() => {
    if (!activeFile) return 0;
    return activeFile.content.split(/\r?\n/).length;
  }, [activeFile]);

  function handleCreateFile() {
    const raw = prompt(
      "Enter new file path relative to repo root (e.g. src/data/notes.json or src/pages/new.astro):",
      "src/data/"
    );
    if (!raw || !raw.trim()) return;

    let norm: string;
    try {
      norm = normalizeRepoPath(raw);
    } catch (err: any) {
      alert(err?.message || "Invalid file path");
      return;
    }

    if (!norm || norm.endsWith("/")) {
      alert("Please provide a valid file name.");
      return;
    }

    if (!isPathEditable(norm, manifest)) {
      alert(
        `Path "${norm}" is not permitted by this site's editable path policy.`
      );
      return;
    }

    if (workingFiles[norm] && !workingFiles[norm].deleted) {
      onSelectPath(norm);
      return;
    }

    const initialContent = norm.endsWith(".json") ? "{\n  \n}\n" : "";
    onUpdateFile(norm, initialContent);
    onSelectPath(norm);
    setFilterMode("all");
    setSearch("");
  }

  function handleDeleteActive() {
    if (!activeFile) return;
    if (!confirm(`Delete "${activeFile.path}" from this draft?`)) return;
    const deletedPath = activeFile.path;
    onDeleteFile(deletedPath);
    const remaining = allTextPaths.filter((p) => p !== deletedPath);
    onSelectPath(remaining[0] ?? null);
  }

  function toggleDir(dirPath: string) {
    setCollapsedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  }

  function renderTreeNodes(nodes: TreeNode[], depth = 0) {
    return nodes.map((node) => {
      if (node.isDir) {
        const isCollapsed = Boolean(collapsedDirs[node.path]) && !search.trim();
        return (
          <div key={node.path}>
            <button
              type="button"
              className="code-tree-row code-tree-dir"
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => toggleDir(node.path)}
              title={node.path}
            >
              {isCollapsed ? <RiArrowRightSLine /> : <RiArrowDownSLine />}
              {isCollapsed ? <RiFolderLine /> : <RiFolderOpenLine />}
              <span className="code-tree-label">{node.name}</span>
            </button>
            {!isCollapsed && renderTreeNodes(node.children, depth + 1)}
          </div>
        );
      }

      const isActive = activeFile?.path === node.path;
      const status = changeStatusByPath[node.path];
      return (
        <button
          key={node.path}
          type="button"
          className={`code-tree-row code-tree-file${isActive ? " active" : ""}`}
          style={{ paddingLeft: 24 + depth * 14 }}
          onClick={() => onSelectPath(node.path)}
          title={node.path}
        >
          <RiFileCodeLine />
          <span className="code-tree-label">{node.name}</span>
          {status && (
            <span
              className={`code-tree-dot ${
                status === "new" ? "code-tree-dot--new" : "code-tree-dot--mod"
              }`}
              title={status === "new" ? "New file" : "Modified"}
            />
          )}
        </button>
      );
    });
  }

  const activeStatus = activeFile
    ? changeStatusByPath[activeFile.path]
    : undefined;

  return (
    <div className="code-editor-pane">
      <div className="code-file-sidebar">
        <div className="code-sidebar-header">
          <span className="code-sidebar-title">
            <RiCodeSSlashLine />
            <strong>Files</strong>
            <span className="muted tiny">({allTextPaths.length})</span>
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-xs icon-btn"
            onClick={handleCreateFile}
            title="New file"
            aria-label="New file"
          >
            <RiAddLine />
          </button>
        </div>

        <div className="code-sidebar-controls">
          <div className="code-search-wrap">
            <RiSearchLine />
            <input
              className="input input-sm"
              placeholder="Filter files..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="segmented segmented-full segmented-2">
            <button
              type="button"
              className={filterMode === "all" ? "active" : ""}
              onClick={() => setFilterMode("all")}
            >
              All
            </button>
            <button
              type="button"
              className={filterMode === "changed" ? "active" : ""}
              onClick={() => setFilterMode("changed")}
            >
              Changed ({changedCount})
            </button>
          </div>
        </div>

        <div className="code-file-tree">
          {filteredPaths.length === 0 ? (
            <div className="code-tree-empty muted tiny">
              {filterMode === "changed"
                ? "No modified files yet."
                : "No files match your filter."}
            </div>
          ) : (
            renderTreeNodes(fileTree)
          )}
        </div>
      </div>

      <div className="code-editor-main">
        {activeFile ? (
          <>
            <div className="code-editor-header">
              <div className="code-editor-filepath">
                <code title={activeFile.path}>{activeFile.path}</code>
                {activeStatus === "modified" && (
                  <span className="badge badge-amber">Modified</span>
                )}
                {activeStatus === "new" && (
                  <span className="badge badge-green">New</span>
                )}
                {jsonError && (
                  <span className="code-json-error" title={jsonError}>
                    <RiErrorWarningLine />
                    Invalid JSON
                  </span>
                )}
              </div>

              <div className="code-editor-actions">
                <span className="muted tiny">{lineCount} lines</span>
                <button
                  type="button"
                  className={`btn btn-xs ${
                    wordWrap ? "btn-secondary" : "btn-ghost"
                  }`}
                  onClick={() => setWordWrap((w) => !w)}
                  title="Toggle word wrap"
                  aria-pressed={wordWrap}
                >
                  <RiTextWrap />
                  Wrap
                </button>
                {activeStatus && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => onRevertFile(activeFile.path)}
                    title="Revert file to last saved state"
                  >
                    <RiArrowGoBackLine />
                    Revert
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger btn-xs"
                  onClick={handleDeleteActive}
                  title="Delete file"
                >
                  <RiDeleteBinLine />
                  Delete
                </button>
              </div>
            </div>

            <div ref={editorHostRef} className="code-editor-cm-host" />
          </>
        ) : (
          <div className="code-editor-empty muted">
            Select a file from the left tree to edit its source directly.
          </div>
        )}
      </div>
    </div>
  );
}
