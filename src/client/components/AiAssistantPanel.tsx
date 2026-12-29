import { useRef, useState } from "react";
import type { VfsFile, WebEditorManifest } from "../../shared/types";
import {
  runBrowserAiAgentTurn,
  type AgentToolAction,
  type ChatTurnMessage,
} from "../lib/ai-agent";
import { buildSimpleLineDiff } from "../lib/vfs";

interface Props {
  siteId: string;
  manifest: WebEditorManifest;
  currentPagePath: string;
  workingFiles: Record<string, VfsFile>;
  mediaPaths: string[];
  defaultModel: string;
  allowedModels: string[];
  onApplyFiles: (nextFiles: Record<string, VfsFile>) => void;
}

export function AiAssistantPanel({
  siteId,
  manifest,
  currentPagePath,
  workingFiles,
  mediaPaths,
  defaultModel,
  allowedModels,
  onApplyFiles,
}: Props) {
  const [messages, setMessages] = useState<ChatTurnMessage[]>([]);
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState(defaultModel);
  const [running, setRunning] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [liveActions, setLiveActions] = useState<AgentToolAction[]>([]);
  const [expandedDiffTurn, setExpandedDiffTurn] = useState<number | null>(null);
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || running) return;

    setInput("");
    setError("");
    setRunning(true);
    setStreamingText("");
    setLiveActions([]);

    const snapshotBefore = { ...workingFiles };
    const userMsg: ChatTurnMessage = { role: "user", content: prompt };
    const historyWithUser = [...messages, userMsg];
    setMessages(historyWithUser);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const result = await runBrowserAiAgentTurn({
        siteId,
        model: selectedModel,
        manifest,
        currentPagePath,
        history: messages,
        userPrompt: prompt,
        initialFiles: snapshotBefore,
        mediaPaths,
        onStreamingText: (txt) => setStreamingText(txt),
        onToolAction: (act) => setLiveActions((prev) => [...prev, act]),
        onFilesChanged: (nextFiles) => onApplyFiles(nextFiles),
        signal: ctrl.signal,
      });

      setMessages([
        ...historyWithUser,
        {
          role: "assistant",
          content: result.replyText,
          toolActions: result.toolActions,
          modifiedPaths: result.modifiedPaths,
          snapshotBefore:
            result.modifiedPaths.length > 0 ? snapshotBefore : undefined,
        },
      ]);
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        setError(err?.message || "AI request failed");
      }
    } finally {
      setRunning(false);
      setStreamingText("");
      setLiveActions([]);
      abortRef.current = null;
    }
  }

  function handleUndoTurn(turnIdx: number) {
    const msg = messages[turnIdx];
    if (!msg?.snapshotBefore) return;
    onApplyFiles(msg.snapshotBefore);
    setMessages((prev) =>
      prev.map((m, idx) =>
        idx === turnIdx
          ? {
              ...m,
              content: `${m.content}\n\n*(Reverted changes from this turn)*`,
              snapshotBefore: undefined,
            }
          : m
      )
    );
  }

  const quickPrompts = [
    "Switch enrollment status to 'open' for the 2026/27 school year",
    "Update 1 Child tuition fee to $525 on the Children's page",
    "Add a snow day note on the next February Saturday in the calendar",
  ];

  return (
    <aside className="right-ai-panel">
      <div className="ai-header">
        <div>
          <strong>AI Website Co-Editor</strong>
          <div className="muted small">Edits files live in your browser</div>
        </div>
        {allowedModels.length > 1 && (
          <select
            className="input input-xs ai-model-select"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            title="Select LLM Model"
          >
            {allowedModels.map((m) => (
              <option key={m} value={m}>
                {m.split("/").pop()}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="ai-messages">
        {messages.length === 0 && !running && (
          <div className="ai-welcome">
            <p className="muted small">
              Ask the AI to rewrite copy, update fees or dates, add teachers or
              curriculum levels, adjust CSS styles, or scaffold brand-new sections
              &amp; pages.
            </p>
            <div className="stack-xs">
              {quickPrompts.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  className="prompt-chip"
                  onClick={() => setInput(qp)}
                >
                  {qp}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, idx) => {
          const hasStructuralEdit = (m.modifiedPaths ?? []).some((p) =>
            p.endsWith(".astro")
          );
          const showDiffs = expandedDiffTurn === idx;

          return (
            <div key={idx} className={`chat-bubble chat-${m.role}`}>
              <div className="chat-text">{m.content}</div>

              {m.toolActions && m.toolActions.length > 0 && (
                <div className="tool-chip-list">
                  {m.toolActions.map((ta, j) => (
                    <span
                      key={j}
                      className={`tool-chip ${ta.ok ? "tool-ok" : "tool-err"}`}
                    >
                      {ta.ok ? "✓" : "✕"} {ta.summary}
                    </span>
                  ))}
                </div>
              )}

              {hasStructuralEdit && (
                <div className="banner banner-amber small" style={{ marginTop: 8 }}>
                  Template (<code>.astro</code>) layout files were updated. Click{" "}
                  <strong>Save Draft</strong> to compile the new layout on your
                  staging preview!
                </div>
              )}

              {m.modifiedPaths && m.modifiedPaths.length > 0 && (
                <div className="ai-turn-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() =>
                      setExpandedDiffTurn(showDiffs ? null : idx)
                    }
                  >
                    {showDiffs
                      ? "Hide Changes"
                      : `View Changes (${m.modifiedPaths.length} file${m.modifiedPaths.length > 1 ? "s" : ""})`}
                  </button>
                  {m.snapshotBefore && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => handleUndoTurn(idx)}
                    >
                      ↶ Undo AI Changes
                    </button>
                  )}
                </div>
              )}

              {showDiffs && m.snapshotBefore && m.modifiedPaths && (
                <div className="stack-xs" style={{ marginTop: 8 }}>
                  {m.modifiedPaths.map((p) => {
                    const before = m.snapshotBefore?.[p]?.content || "";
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
          );
        })}

        {running && (
          <div className="chat-bubble chat-assistant">
            {liveActions.length > 0 && (
              <div className="tool-chip-list">
                {liveActions.map((ta, j) => (
                  <span
                    key={j}
                    className={`tool-chip ${ta.ok ? "tool-ok" : "tool-err"}`}
                  >
                    {ta.ok ? "✓" : "✕"} {ta.summary}
                  </span>
                ))}
              </div>
            )}
            <div className="chat-text">
              {streamingText || "Inspecting files & applying changes..."}
            </div>
          </div>
        )}

        {error && <div className="banner banner-error small">{error}</div>}
      </div>

      <form onSubmit={handleSend} className="ai-input-bar">
        <textarea
          className="input"
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Describe what you'd like to change or add..."
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend(e);
            }
          }}
        />
        <div className="ai-input-actions">
          <span className="muted tiny">Enter to send • Shift+Enter newline</span>
          {running ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => abortRef.current?.abort()}
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={!input.trim()}
            >
              Send
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
