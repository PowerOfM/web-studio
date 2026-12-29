import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { useEffect, useRef } from "react";

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-obs-bullet";
    span.textContent = "•";
    return span;
  }
}

const bulletWidget = new BulletWidget();

function getActiveLineNumbers(view: EditorView): Set<number> {
  const active = new Set<number>();
  if (!view.hasFocus) return active;

  for (const range of view.state.selection.ranges) {
    const startLine = view.state.doc.lineAt(range.from).number;
    const endLine = view.state.doc.lineAt(range.to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      active.add(ln);
    }
  }
  return active;
}

function buildObsidianDecorations(view: EditorView): DecorationSet {
  const activeLines = getActiveLineNumbers(view);
  const decos: Range<Decoration>[] = [];
  const doc = view.state.doc;
  const decoratedLines = new Set<number>();

  const isNodeActive = (from: number, to: number): boolean => {
    const l1 = doc.lineAt(from).number;
    const l2 = doc.lineAt(to).number;
    for (let ln = l1; ln <= l2; ln++) {
      if (activeLines.has(ln)) return true;
    }
    return false;
  };

  const pushSafeReplace = (deco: Decoration, rFrom: number, rTo: number) => {
    if (rTo <= rFrom) return;
    if (doc.lineAt(rFrom).number === doc.lineAt(rTo).number) {
      decos.push(deco.range(rFrom, rTo));
    }
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        const name = node.name;

        // ATX Headings (# H1 .. ###### H6)
        if (/^ATXHeading[1-6]$/.test(name)) {
          const level = name.slice("ATXHeading".length);
          const line = doc.lineAt(node.from);
          if (!decoratedLines.has(line.from)) {
            decoratedLines.add(line.from);
            decos.push(
              Decoration.line({ class: `cm-obs-h${level}` }).range(line.from)
            );
          }
          return;
        }

        if (name === "HeaderMark") {
          const parent = node.node.parent;
          if (parent && /^ATXHeading[1-6]$/.test(parent.name)) {
            const active = isNodeActive(parent.from, parent.to);
            if (active) {
              decos.push(
                Decoration.mark({ class: "cm-obs-syntax" }).range(
                  node.from,
                  node.to
                )
              );
            } else {
              // Hide '#' marks plus the single trailing space
              const line = doc.lineAt(node.from);
              const afterChar = doc.sliceString(node.to, Math.min(line.to, node.to + 1));
              const hideTo = afterChar === " " ? node.to + 1 : node.to;
              if (hideTo > node.from) {
                pushSafeReplace(Decoration.replace({}), node.from, hideTo);
              }
            }
          }
          return;
        }

        // Bold (**text**) & Italic (*text*)
        if (name === "StrongEmphasis") {
          decos.push(
            Decoration.mark({ class: "cm-obs-strong" }).range(
              node.from,
              node.to
            )
          );
          return;
        }

        if (name === "Emphasis") {
          decos.push(
            Decoration.mark({ class: "cm-obs-em" }).range(node.from, node.to)
          );
          return;
        }

        if (name === "EmphasisMark") {
          const parent = node.node.parent;
          const checkFrom = parent ? parent.from : node.from;
          const checkTo = parent ? parent.to : node.to;
          if (isNodeActive(checkFrom, checkTo)) {
            decos.push(
              Decoration.mark({ class: "cm-obs-syntax" }).range(
                node.from,
                node.to
              )
            );
          } else if (node.to > node.from) {
            pushSafeReplace(Decoration.replace({}), node.from, node.to);
          }
          return;
        }

        // Inline code (`code`)
        if (name === "InlineCode") {
          decos.push(
            Decoration.mark({ class: "cm-obs-code" }).range(node.from, node.to)
          );
          return;
        }

        if (name === "CodeMark") {
          const parent = node.node.parent;
          if (parent && parent.name === "InlineCode") {
            if (isNodeActive(parent.from, parent.to)) {
              decos.push(
                Decoration.mark({ class: "cm-obs-syntax" }).range(
                  node.from,
                  node.to
                )
              );
            } else if (node.to > node.from) {
              pushSafeReplace(Decoration.replace({}), node.from, node.to);
            }
          }
          return;
        }

        // Unordered list bullet marks (-, *, +)
        if (name === "ListMark") {
          const markStr = doc.sliceString(node.from, node.to);
          const isUnordered = markStr === "-" || markStr === "*" || markStr === "+";
          const line = doc.lineAt(node.from);
          if (activeLines.has(line.number)) {
            decos.push(
              Decoration.mark({ class: "cm-obs-syntax" }).range(
                node.from,
                node.to
              )
            );
          } else if (isUnordered && node.to > node.from) {
            pushSafeReplace(
              Decoration.replace({ widget: bulletWidget }),
              node.from,
              node.to
            );
          }
          return;
        }

        // Blockquotes (> quote)
        if (name === "Blockquote") {
          const startLine = doc.lineAt(node.from).number;
          const endLine = doc.lineAt(node.to).number;
          for (let ln = startLine; ln <= endLine; ln++) {
            const l = doc.line(ln);
            if (!decoratedLines.has(l.from)) {
              decoratedLines.add(l.from);
              decos.push(
                Decoration.line({ class: "cm-obs-quote" }).range(l.from)
              );
            }
          }
          return;
        }

        if (name === "QuoteMark") {
          const line = doc.lineAt(node.from);
          if (activeLines.has(line.number)) {
            decos.push(
              Decoration.mark({ class: "cm-obs-syntax" }).range(
                node.from,
                node.to
              )
            );
          } else {
            const afterChar = doc.sliceString(
              node.to,
              Math.min(line.to, node.to + 1)
            );
            const hideTo = afterChar === " " ? node.to + 1 : node.to;
            if (hideTo > node.from) {
              pushSafeReplace(Decoration.replace({}), node.from, hideTo);
            }
          }
          return;
        }

        // Links ([label](https://...))
        if (name === "Link") {
          decos.push(
            Decoration.mark({ class: "cm-obs-link" }).range(node.from, node.to)
          );
          return;
        }

        if (name === "LinkMark" || name === "URL") {
          const parent = node.node.parent;
          if (parent && parent.name === "Link") {
            if (isNodeActive(parent.from, parent.to)) {
              decos.push(
                Decoration.mark({ class: "cm-obs-syntax" }).range(
                  node.from,
                  node.to
                )
              );
            } else if (node.to > node.from) {
              pushSafeReplace(Decoration.replace({}), node.from, node.to);
            }
          }
          return;
        }

        // Horizontal rule (---)
        if (name === "HorizontalRule") {
          const line = doc.lineAt(node.from);
          if (!activeLines.has(line.number) && !decoratedLines.has(line.from)) {
            decoratedLines.add(line.from);
            decos.push(Decoration.line({ class: "cm-obs-hr" }).range(line.from));
          }
        }
      },
    });
  }

  return Decoration.set(decos, true);
}

const obsidianLivePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildObsidianDecorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged
      ) {
        this.decorations = buildObsidianDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

const obsidianEditorTheme = EditorView.theme({
  "&": {
    fontSize: "14px",
    backgroundColor: "#ffffff",
    border: "1px solid #cbd5e1",
    borderRadius: "8px",
  },
  "&.cm-focused": {
    outline: "2px solid #93c5fd",
    borderColor: "#1d4ed8",
  },
  ".cm-scroller": {
    fontFamily:
      '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    lineHeight: "1.6",
  },
  ".cm-content": {
    padding: "10px 12px",
    caretColor: "#0f172a",
  },
  ".cm-line": {
    padding: "1px 2px",
    borderRadius: "3px",
  },
  "&.cm-focused .cm-activeLine": {
    backgroundColor: "rgba(59, 130, 246, 0.05)",
  },
  ".cm-obs-h1": {
    fontSize: "1.55em",
    fontWeight: "700",
    lineHeight: "1.3",
    paddingTop: "4px",
    paddingBottom: "2px",
  },
  ".cm-obs-h2": {
    fontSize: "1.32em",
    fontWeight: "700",
    lineHeight: "1.35",
    paddingTop: "3px",
  },
  ".cm-obs-h3": {
    fontSize: "1.15em",
    fontWeight: "700",
    lineHeight: "1.4",
  },
  ".cm-obs-h4, .cm-obs-h5, .cm-obs-h6": {
    fontSize: "1.03em",
    fontWeight: "700",
  },
  ".cm-obs-strong": {
    fontWeight: "700",
  },
  ".cm-obs-em": {
    fontStyle: "italic",
  },
  ".cm-obs-code": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    backgroundColor: "#f1f5f9",
    padding: "1px 5px",
    borderRadius: "4px",
    fontSize: "0.9em",
  },
  ".cm-obs-link": {
    color: "#1d4ed8",
    textDecoration: "underline",
  },
  ".cm-obs-bullet": {
    color: "#14532d",
    fontWeight: "800",
    display: "inline-block",
    width: "12px",
    textAlign: "center",
  },
  ".cm-obs-quote": {
    borderLeft: "3px solid #94a3b8",
    paddingLeft: "10px !important",
    color: "#475569",
    fontStyle: "italic",
  },
  ".cm-obs-hr": {
    borderBottom: "1px solid #cbd5e1",
    color: "transparent",
  },
  ".cm-obs-syntax": {
    color: "#94a3b8",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontWeight: "500",
  },
});

interface Props {
  value: string;
  onChange: (nextMarkdown: string) => void;
  placeholder?: string;
  minHeight?: number;
  autoFocus?: boolean;
}

export function ObsidianMarkdownEditor({
  value,
  onChange,
  placeholder = "Type Markdown (# Heading, **bold**, - list)...",
  minHeight = 160,
  autoFocus = false,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!hostRef.current) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        markdown(),
        EditorView.lineWrapping,
        cmPlaceholder(placeholder),
        obsidianLivePreviewPlugin,
        obsidianEditorTheme,
        EditorView.theme({
          ".cm-content": {
            minHeight: `${minHeight}px`,
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    if (autoFocus) {
      requestAnimationFrame(() => view.focus());
    }

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Initialize editor once per mount; external value sync handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external updates (e.g. AI edits or Revert) without clobbering active typing cursor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentText = view.state.doc.toString();
    if (currentText !== value) {
      view.dispatch({
        changes: { from: 0, to: currentText.length, insert: value },
      });
    }
  }, [value]);

  return <div ref={hostRef} className="obsidian-md-editor" />;
}
