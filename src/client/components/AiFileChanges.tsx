import {
  RiArrowDownSLine,
  RiArrowGoBackLine,
  RiArrowUpSLine,
} from "@remixicon/react";
import { useState } from "react";
import { VfsFile } from "../../shared/types";
import { ChatTurnEntryRole } from "../lib/ai-agent";
import { buildSimpleLineDiff } from "../lib/vfs";

interface IProps {
  role: ChatTurnEntryRole;
  paths: string[];
  snapshotBefore?: Record<string, VfsFile>;
  workingFiles: Record<string, VfsFile>;
  onUndoTurn: () => void;
}

export function AiFileChanges({
  role,
  paths,
  snapshotBefore,
  workingFiles,
  onUndoTurn,
}: IProps) {
  const [collapsed, setCollapsed] = useState(true);
  const hasStructuralEdit = paths.some((p) => p.endsWith(".astro"));

  return (
    <>
      {hasStructuralEdit && (
        <div className="banner banner-amber small">
          Template (<code>.astro</code>) layout files were updated. Click{" "}
          <strong>Save Draft</strong> to compile the new layout on your staging
          preview!
        </div>
      )}

      <div className={`chat-${role} file-changes`}>
        <div className="ai-turn-actions">
          <button
            type="button"
            className="toggle-header"
            onClick={() => setCollapsed((prev) => !prev)}
          >
            {paths.length} file{paths.length !== 1 ? "s" : ""} changed
            {collapsed ? <RiArrowDownSLine /> : <RiArrowUpSLine />}
          </button>

          {snapshotBefore && (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => onUndoTurn()}
            >
              <RiArrowGoBackLine />
              Undo changes
            </button>
          )}
        </div>

        {!collapsed && snapshotBefore && (
          <div className="stack-xs" style={{ marginTop: 8 }}>
            {paths.map((p) => {
              const before = snapshotBefore?.[p]?.content || "";
              const after = workingFiles[p]?.deleted
                ? ""
                : workingFiles[p]?.content || "";
              const lines = buildSimpleLineDiff(before, after);
              return (
                <div key={p} className="diff-card">
                  <div className="diff-card-header">
                    <code>{p}</code>
                  </div>
                  <pre className="diff-pre">
                    {lines.map((l, k) => (
                      <div
                        key={k}
                        className={`diff-line ${
                          l.type === "add"
                            ? "diff-add"
                            : l.type === "del"
                              ? "diff-del"
                              : ""
                        }`}
                      >
                        {l.type === "add"
                          ? "+ "
                          : l.type === "del"
                            ? "- "
                            : "  "}
                        {l.text}
                      </div>
                    ))}
                  </pre>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
