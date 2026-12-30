import {
  RiArrowLeftDoubleLine,
  RiArrowRightDoubleLine,
  RiChatNewLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiHistoryLine,
  RiSendPlane2Line,
  RiStopFill,
} from "@remixicon/react";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type {
  LlmModelConfig,
  VfsFile,
  WebStudioManifest,
} from "../../shared/types";
import { runBrowserAiAgentTurn, type ChatTurnEntry } from "../lib/ai-agent";
import { api } from "../lib/api";
import { AiFileChanges } from "./AiFileChanges";
import { AiToolListGroup } from "./AiToolListGroup";

interface Props {
  isOpen: boolean;
  width: number;
  onToggleOpen: () => void;
  siteId: string;
  manifest: WebStudioManifest;
  currentPagePath: string;
  workingFiles: Record<string, VfsFile>;
  mediaPaths: string[];
  defaultModel: string;
  allowedModels: string[];
  modelConfigs?: LlmModelConfig[];
  onApplyFiles: (nextFiles: Record<string, VfsFile>) => void;
}

const QUICK_PROMPTS = [
  "Add a snow day note on the next February Saturday in the calendar",
  "Add a new section to the home page",
  "Create a new page template for an event calendar",
];

const MAX_SAVED_SESSIONS = 10;
const LONG_CHAT_USER_TURNS = 6;
const MIN_HIGH_PROMPT_TOKENS = 16000;
const DEFAULT_CONTEXT_WINDOW_TOKENS = 128000;

interface ChatSession {
  id: string;
  title: string;
  startedPagePath: string;
  updatedAt: number;
  messages: ChatTurnEntry[];
  lastPromptTokens?: number;
}

function createEmptySession(pagePath: string): ChatSession {
  return {
    id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: "New chat",
    startedPagePath: pagePath,
    updatedAt: Date.now(),
    messages: [],
  };
}

function sessionsStorageKey(siteId: string): string {
  return `web-studio:ai-sessions:${siteId}`;
}

function loadSavedSessions(siteId: string, pagePath: string): ChatSession[] {
  try {
    const raw = window.localStorage.getItem(sessionsStorageKey(siteId));
    if (!raw) return [createEmptySession(pagePath)];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [createEmptySession(pagePath)];
    }
    const valid = parsed.filter(
      (s: any) => s && typeof s.id === "string" && Array.isArray(s.messages),
    ) as ChatSession[];
    return valid.length > 0
      ? valid.slice(0, MAX_SAVED_SESSIONS)
      : [createEmptySession(pagePath)];
  } catch {
    return [createEmptySession(pagePath)];
  }
}

function persistSessions(siteId: string, sessions: ChatSession[]) {
  try {
    // Strip VFS snapshots before writing to localStorage to avoid quota issues
    const compact = sessions.slice(0, MAX_SAVED_SESSIONS).map((s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.type === "modification" ? { ...m, snapshotBefore: undefined } : m,
      ),
    }));
    window.localStorage.setItem(
      sessionsStorageKey(siteId),
      JSON.stringify(compact),
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function summarizeTitle(prompt: string): string {
  const clean = prompt.replace(/\s+/g, " ").trim();
  return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean || "New chat";
}

export function AiAssistantPanel({
  isOpen,
  width,
  onToggleOpen,
  siteId,
  manifest,
  currentPagePath,
  workingFiles,
  mediaPaths,
  defaultModel,
  allowedModels,
  modelConfigs,
  onApplyFiles,
}: Props) {
  const [sessions, setSessions] = useState<ChatSession[]>(() =>
    loadSavedSessions(siteId, currentPagePath),
  );
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => loadSavedSessions(siteId, currentPagePath)[0].id,
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dismissedPageNudge, setDismissedPageNudge] = useState<string>("");
  const [dismissedLengthNudge, setDismissedLengthNudge] = useState<string>("");
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState(defaultModel);
  useEffect(() => {
    setSelectedModel(defaultModel);
  }, [defaultModel]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);

  // Reload sessions when switching sites
  useEffect(() => {
    const loaded = loadSavedSessions(siteId, currentPagePath);
    setSessions(loaded);
    setActiveSessionId(loaded[0].id);
    setHistoryOpen(false);
    setError("");
  }, [siteId]);

  // Persist sessions whenever they change
  useEffect(() => {
    persistSessions(siteId, sessions);
  }, [siteId, sessions]);

  // Close recent chats popover on outside click
  useEffect(() => {
    if (!historyOpen) return;
    function onDocClick(e: MouseEvent) {
      if (
        historyMenuRef.current &&
        !historyMenuRef.current.contains(e.target as Node)
      ) {
        setHistoryOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [historyOpen]);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const messages = activeSession?.messages ?? [];

  function updateSession(
    sessionId: string,
    updater: (session: ChatSession) => ChatSession,
  ) {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? updater(s) : s)),
    );
  }

  function updateSessionMessages(
    sessionId: string,
    updater: (prev: ChatTurnEntry[]) => ChatTurnEntry[],
  ) {
    updateSession(sessionId, (s) => ({
      ...s,
      updatedAt: Date.now(),
      messages: updater(s.messages),
    }));
  }

  useEffect(() => {
    const w = window as any;
    w.aiLogs = messages;
    w.setLogs = (next: ChatTurnEntry[]) => {
      if (activeSession) {
        updateSessionMessages(activeSession.id, () => next);
      }
    };
  }, [messages, activeSession?.id]);

  function startNewChat(): ChatSession {
    const fresh = createEmptySession(currentPagePath);
    setSessions((prev) => {
      // Drop any other empty sessions so the history list stays clean
      const nonEmpty = prev.filter((s) => s.messages.length > 0);
      return [fresh, ...nonEmpty].slice(0, MAX_SAVED_SESSIONS);
    });
    setActiveSessionId(fresh.id);
    setHistoryOpen(false);
    setError("");
    return fresh;
  }

  function handleDeleteSession(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (running && id === activeSession?.id) return;
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      if (remaining.length === 0) {
        const fresh = createEmptySession(currentPagePath);
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (id === activeSession?.id) {
        setActiveSessionId(remaining[0].id);
      }
      return remaining;
    });
  }

  const effectiveModels: LlmModelConfig[] =
    modelConfigs && modelConfigs.length > 0
      ? modelConfigs
      : allowedModels.map((id) => ({
          id,
          contextWindowTokens: DEFAULT_CONTEXT_WINDOW_TOKENS,
          maxSteps: 25,
          pruningEnabled: true,
          maxReadFileChars: 24000,
          maxTotalReadCharsInTurn: 200000,
        }));
  const activeModelConfig =
    effectiveModels.find((m) => m.id === selectedModel) ?? effectiveModels[0];

  async function runPromptInSession(
    prompt: string,
    targetSession: ChatSession,
  ) {
    const targetId = targetSession.id;
    const priorHistory = targetSession.messages;

    setInput("");
    setError("");
    setRunning(true);
    setHistoryOpen(false);

    const snapshotBefore = { ...workingFiles };
    const userMsg: ChatTurnEntry = {
      role: "user",
      type: "message",
      message: prompt,
    };

    updateSession(targetId, (s) => ({
      ...s,
      title: s.messages.length === 0 ? summarizeTitle(prompt) : s.title,
      startedPagePath:
        s.messages.length === 0 ? currentPagePath : s.startedPagePath,
      updatedAt: Date.now(),
      messages: [...s.messages, userMsg],
    }));

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const result = await runBrowserAiAgentTurn({
        siteId,
        model: selectedModel,
        manifest,
        currentPagePath,
        history: priorHistory,
        userPrompt: prompt,
        initialFiles: snapshotBefore,
        mediaPaths,
        maxSteps: activeModelConfig?.maxSteps,
        maxReadFileChars: activeModelConfig?.maxReadFileChars,
        maxTotalReadCharsInTurn: activeModelConfig?.maxTotalReadCharsInTurn,
        pruningEnabled: activeModelConfig?.pruningEnabled,
        onStreamingText: (txt) =>
          updateSessionMessages(targetId, (prev) => {
            const next = prev.slice(0, -1);
            const last = prev[prev.length - 1];

            if (last?.role === "assistant" && last.type === "message") {
              next.push({ ...last, message: txt });
            } else if (last) {
              next.push(last, {
                role: "assistant",
                type: "message",
                message: txt,
              });
            } else {
              next.push({
                role: "assistant",
                type: "message",
                message: txt,
              });
            }
            return next;
          }),
        onToolAction: (action) =>
          updateSessionMessages(targetId, (prev) => {
            const next = prev.slice(0, -1);
            const last = prev[prev.length - 1];

            if (last?.role === "assistant" && last.type === "action") {
              next.push({ ...last, actions: [...last.actions, action] });
            } else if (last) {
              next.push(last, {
                role: "assistant",
                type: "action",
                actions: [action],
              });
            } else {
              next.push({
                role: "assistant",
                type: "action",
                actions: [action],
              });
            }
            return next;
          }),
        onFilesChanged: (nextFiles) => onApplyFiles(nextFiles),
        onTelemetry: (log) => {
          api.recordAiSessionLog(siteId, log).catch((err) => {
            // Non-blocking telemetry
            console.warn("Error recording session log", err);
          });
        },
        signal: ctrl.signal,
      });

      updateSession(targetId, (s) => {
        const next = [...s.messages];
        if (result.telemetry.status === "max_steps") {
          next.push({
            role: "assistant",
            type: "error",
            message: result.replyText,
          });
        } else if (
          result.replyText &&
          !next.some(
            (msg) =>
              msg.role === "assistant" &&
              msg.type === "message" &&
              msg.message === result.replyText,
          )
        ) {
          next.push({
            role: "assistant",
            type: "message",
            message: result.replyText,
          });
        }
        if (result.modifiedPaths.length > 0) {
          next.push({
            role: "assistant",
            type: "modification",
            paths: result.modifiedPaths,
            snapshotBefore: result.modifiedPaths.reduce(
              (acc, val) => {
                acc[val] = snapshotBefore[val];
                return acc;
              },
              {} as Record<string, VfsFile>,
            ),
          });
        }
        return {
          ...s,
          updatedAt: Date.now(),
          lastPromptTokens: result.telemetry.promptTokens || s.lastPromptTokens,
          messages: next,
        };
      });
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        const errMsg = err?.message || "AI request failed";
        updateSessionMessages(targetId, (prev) => [
          ...prev,
          {
            role: "assistant",
            type: "error",
            message: errMsg,
          },
        ]);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || running || !activeSession) return;
    await runPromptInSession(prompt, activeSession);
  }

  async function handleStartNewTask() {
    if (running) return;
    const prompt = input.trim();
    const fresh = startNewChat();
    if (prompt) {
      await runPromptInSession(prompt, fresh);
    }
  }

  function handleUndoTurn(turnIdx: number) {
    if (!activeSession) return;
    const msg = messages[turnIdx];
    if (!msg || msg.type !== "modification" || !msg.snapshotBefore) return;
    onApplyFiles(msg.snapshotBefore);
    updateSessionMessages(activeSession.id, (prev) => [
      ...prev,
      {
        role: "assistant",
        type: "message",
        message: "*(Reverted changes from this turn)*",
      },
    ]);
  }

  const hasFileChanges = messages.some(
    (m) => m.type === "modification" && m.paths.length > 0,
  );
  const userTurnCount = messages.filter(
    (m) => m.type === "message" && m.role === "user",
  ).length;
  const contextWindowTokens =
    activeModelConfig?.contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  const highPromptTokensThreshold = Math.max(
    MIN_HIGH_PROMPT_TOKENS,
    Math.round(contextWindowTokens * 0.25),
  );
  const isLongChat =
    userTurnCount >= LONG_CHAT_USER_TURNS ||
    (userTurnCount >= 2 &&
      (activeSession?.lastPromptTokens ?? 0) >= highPromptTokensThreshold);
  const pageNudgeKey = `${activeSession?.id}:${currentPagePath}`;
  const showLengthNudge =
    !running && isLongChat && dismissedLengthNudge !== activeSession?.id;
  const showPageNudge =
    !running &&
    !showLengthNudge &&
    messages.length > 0 &&
    Boolean(activeSession?.startedPagePath) &&
    activeSession.startedPagePath !== currentPagePath &&
    dismissedPageNudge !== pageNudgeKey;
  const currentPageLabel =
    manifest.pages.find((p) => p.path === currentPagePath)?.label ||
    currentPagePath;

  if (!isOpen) {
    return (
      <button
        type="button"
        className="collapsed-panel-rail collapsed-panel-rail--right"
        onClick={onToggleOpen}
        title="Expand AI Assistant"
        aria-label="Expand AI Assistant"
      >
        <span className="collapsed-rail-icon">
          <RiArrowLeftDoubleLine />
        </span>
        <span className="collapsed-rail-label">AI Assistant</span>
      </button>
    );
  }

  return (
    <aside className="right-ai-panel" style={{ width }}>
      <div className="ai-header">
        <strong>AI Assistant</strong>
        <div className="ai-header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-xs icon-btn"
            onClick={() => startNewChat()}
            disabled={running || messages.length === 0}
            title="Start new chat"
            aria-label="Start new chat"
          >
            <RiChatNewLine />
          </button>

          {sessions.some((s) => s.messages.length > 0) && (
            <div className="ai-history-wrap" ref={historyMenuRef}>
              <button
                type="button"
                className={`btn btn-ghost btn-xs icon-btn${historyOpen ? " active" : ""}`}
                onClick={() => setHistoryOpen((v) => !v)}
                disabled={running}
                title="Recent chats"
                aria-label="Recent chats"
                aria-expanded={historyOpen}
              >
                <RiHistoryLine />
              </button>
              {historyOpen && (
                <div className="ai-history-popover" role="menu">
                  <div className="ai-history-header">
                    <span>Recent Chats</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => startNewChat()}
                    >
                      <RiChatNewLine />
                      New
                    </button>
                  </div>
                  <div className="ai-history-list">
                    {sessions.map((s) => {
                      const isCurrent = s.id === activeSession?.id;
                      const count = s.messages.filter(
                        (m) => m.type === "message" && m.role === "user",
                      ).length;
                      return (
                        <div
                          key={s.id}
                          role="menuitem"
                          tabIndex={0}
                          className={`ai-history-item${isCurrent ? " active" : ""}`}
                          onClick={() => {
                            setActiveSessionId(s.id);
                            setHistoryOpen(false);
                            setError("");
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setActiveSessionId(s.id);
                              setHistoryOpen(false);
                              setError("");
                            }
                          }}
                        >
                          <div className="ai-history-item-main">
                            <span className="ai-history-item-title">
                              {s.title}
                            </span>
                            <span className="muted small">
                              {count} prompt{count === 1 ? "" : "s"} •{" "}
                              {s.startedPagePath}
                            </span>
                          </div>
                          {sessions.length > 1 && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs icon-btn ai-history-del"
                              onClick={(e) => handleDeleteSession(s.id, e)}
                              title="Delete chat"
                              aria-label="Delete chat"
                            >
                              <RiDeleteBinLine />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn btn-ghost btn-xs icon-btn"
            onClick={onToggleOpen}
            title="Collapse AI Assistant"
            aria-label="Collapse AI Assistant"
          >
            <RiArrowRightDoubleLine />
          </button>
        </div>
      </div>

      <div className="ai-messages">
        {messages.length === 0 && !running && (
          <div className="stack-xs">
            <span className="muted">
              Ask the AI to rewrite copy, update fees or dates, add teachers or
              curriculum levels, adjust CSS styles, or scaffold brand-new
              sections &amp; pages.
            </span>
            {QUICK_PROMPTS.map((qp) => (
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
        )}

        {messages.map((m, idx) => {
          if (m.type === "message") {
            return (
              <div key={idx} className={`chat-bubble chat-${m.role}`}>
                <div className="chat-markdown">
                  <Markdown remarkPlugins={[remarkGfm]}>{m.message}</Markdown>
                </div>
              </div>
            );
          }

          if (m.type === "action") {
            if (m.actions.length === 0) return null;
            return (
              <AiToolListGroup
                key={idx}
                running={running && idx === messages.length - 1}
                role={m.role}
                actions={m.actions}
              />
            );
          }

          if (m.type === "error") {
            return (
              <div key={idx} className="banner banner-error small">
                {m.message}
              </div>
            );
          }

          if (m.paths.length === 0) return null;

          return (
            <AiFileChanges
              key={idx}
              role={m.role}
              paths={m.paths}
              snapshotBefore={m.snapshotBefore}
              workingFiles={workingFiles}
              onUndoTurn={() => handleUndoTurn(idx)}
            />
          );
        })}

        {error && <div className="banner banner-error small">{error}</div>}
      </div>

      {(showLengthNudge || showPageNudge) && (
        <div
          className={`ai-nudge-bar${showLengthNudge ? " ai-nudge-bar--warn" : ""}`}
        >
          <span className="ai-nudge-text">
            {showLengthNudge ? (
              <>Long conversation? Start a fresh chat to keep the AI focused.</>
            ) : (
              <>
                Now viewing <strong>{currentPageLabel}</strong>. Should we start
                a fresh chat?
              </>
            )}
          </span>
          <div className="ai-nudge-actions">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => startNewChat()}
            >
              <RiChatNewLine />
              New Chat
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-xs icon-btn"
              aria-label="Dismiss suggestion"
              onClick={() => {
                if (showLengthNudge && activeSession) {
                  setDismissedLengthNudge(activeSession.id);
                } else {
                  setDismissedPageNudge(pageNudgeKey);
                }
              }}
            >
              <RiCloseLine />
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSend} className="ai-input-bar">
        <textarea
          className="input"
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            hasFileChanges
              ? "Type a follow-up tweak, or start a new task..."
              : "Describe what you'd like to change or add..."
          }
        />
        <div className="ai-input-actions">
          {effectiveModels.length > 1 ? (
            <select
              className="input input-xs ai-model-select"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              title="Select LLM Model"
            >
              {effectiveModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.id.split("/").pop()}
                </option>
              ))}
            </select>
          ) : (
            <div />
          )}

          {running ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => abortRef.current?.abort()}
            >
              <RiStopFill />
              Stop
            </button>
          ) : hasFileChanges ? (
            <div className="ai-submit-group">
              <button
                type="submit"
                className="btn btn-secondary btn-sm"
                disabled={!input.trim()}
                title="Send as a follow-up in the current conversation"
              >
                <RiSendPlane2Line />
                Continue
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleStartNewTask}
                title={
                  input.trim()
                    ? "Start a fresh chat and send this prompt"
                    : "Start a fresh chat for a new task"
                }
              >
                <RiChatNewLine />
                New Task
              </button>
            </div>
          ) : (
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={!input.trim()}
            >
              <RiSendPlane2Line />
              Send
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
