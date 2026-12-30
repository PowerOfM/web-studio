import { isPathEditable, normalizeRepoPath } from "../../shared/paths";
import type {
  AiLogEvent,
  AiLogStatus,
  CreateAiSessionLogRequest,
  VfsFile,
  WebStudioManifest,
} from "../../shared/types";
import { setNestedValue, stringifyJsonPreservingStyle } from "./vfs";

export interface AgentAction {
  tool: string;
  path?: string;
  summary: string;
  ok: boolean;
}

export type ChatTurnEntryRole = "user" | "assistant"

interface ChatTurnEntryMessage {
  role: ChatTurnEntryRole;
  type: "message";
  message: string;
}

interface ChatTurnEntryAction {
  role: "assistant";
  type: "action";
  actions: AgentAction[];
}

interface ChatTurnEntryModification {
  role: "assistant";
  type: "modification";
  paths: string[];
  snapshotBefore?: Record<string, VfsFile>;
}

interface ChatTurnEntryError {
  role: "assistant";
  type: "error";
  message: string;
}

export type ChatTurnEntry =
  | ChatTurnEntryMessage
  | ChatTurnEntryAction
  | ChatTurnEntryModification
  | ChatTurnEntryError;

const AGENT_TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List editable files and media assets in the website repository, optionally filtered by directory prefix.",
      parameters: {
        type: "object",
        properties: {
          prefix: {
            type: "string",
            description:
              "Optional path prefix such as 'src/data/' or 'src/pages/'",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_text",
      description:
        "Fast case-insensitive search across all editable files in the website. Use this instead of reading multiple unrelated files when checking where a value or phrase appears.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Substring to search for, e.g. '$500' or 'waitlist'",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read the UTF-8 contents of a file in the website draft workspace.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative repository path, e.g. 'src/data/home.json'",
          },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_json_field",
      description:
        "Update a specific dot-notation property inside a JSON data file while preserving clean 2-space formatting.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "JSON file path, e.g. 'src/data/children.json'",
          },
          dot_path: {
            type: "string",
            description:
              "Dot path inside JSON, e.g. 'fees.tiers.0.amount' or 'enrollment.status'",
          },
          value: {
            description:
              "New JSON value (string, number, boolean, array, or object)",
          },
        },
        required: ["path", "dot_path", "value"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "patch_file",
      description:
        "Replace an exact target substring inside an existing text file (.astro, .md, .css, .json).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path to modify" },
          target: {
            type: "string",
            description: "Exact existing substring to find",
          },
          replacement: {
            type: "string",
            description: "Replacement substring",
          },
        },
        required: ["path", "target", "replacement"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create a new file or replace the entire contents of an editable file (.json, .md, .astro, .css).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path to write" },
          content: { type: "string", description: "Full UTF-8 file contents" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description: "Delete an editable file from the draft workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path to delete" },
        },
        required: ["path"],
      },
    },
  },
];

interface StreamedResponse {
  content: string;
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: string;
  }>;
  usage?: {
    promptTokens: number;
    completionTokens: number;
  };
}

async function streamCompletionStep(
  siteId: string,
  model: string,
  messages: any[],
  onTextDelta: (partialText: string) => void,
  signal?: AbortSignal,
): Promise<StreamedResponse> {
  const res = await fetch(
    `/api/sites/${encodeURIComponent(siteId)}/ai/completions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        tools: AGENT_TOOLS,
        tool_choice: "auto",
        temperature: 0.2,
        stream: true,
      }),
      signal,
    },
  );

  if (!res.ok) {
    const errBody = await res.text();
    let msg = `LLM request failed (${res.status})`;
    try {
      const parsed = JSON.parse(errBody);
      msg = parsed?.error?.message || parsed?.error || msg;
    } catch {
      if (errBody) msg = errBody.slice(0, 240);
    }
    throw new Error(msg);
  }

  const contentType = res.headers.get("Content-Type") || "";
  if (!contentType.includes("text/event-stream") || !res.body) {
    const json = await res.json();
    const choice = json?.choices?.[0]?.message;
    const text = choice?.content || "";
    onTextDelta(text);
    const tcs = (choice?.tool_calls || []).map((tc: any) => ({
      id: tc.id,
      name: tc.function?.name || "",
      arguments: tc.function?.arguments || "{}",
    }));
    const usage = json?.usage
      ? {
          promptTokens: Number(json.usage.prompt_tokens || 0),
          completionTokens: Number(json.usage.completion_tokens || 0),
        }
      : undefined;
    return { content: text, toolCalls: tcs, usage };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let usage: { promptTokens: number; completionTokens: number } | undefined;
  const tcMap = new Map<
    number,
    { id: string; name: string; arguments: string }
  >();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;

      try {
        const chunk = JSON.parse(payload);
        if (chunk?.usage) {
          usage = {
            promptTokens: Number(chunk.usage.prompt_tokens || 0),
            completionTokens: Number(chunk.usage.completion_tokens || 0),
          };
        }
        const delta = chunk?.choices?.[0]?.delta;
        if (!delta) continue;

        if (typeof delta.content === "string" && delta.content) {
          fullText += delta.content;
          onTextDelta(fullText);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = Number(tc.index ?? 0);
            const prev = tcMap.get(idx) || { id: "", name: "", arguments: "" };
            tcMap.set(idx, {
              id: tc.id || prev.id,
              name: prev.name + (tc.function?.name || ""),
              arguments: prev.arguments + (tc.function?.arguments || ""),
            });
          }
        }
      } catch {
        // ignore partial malformed chunk
      }
    }
  }

  const toolCalls = Array.from(tcMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([, val], idx) => ({
      id: val.id || `call_${Date.now()}_${idx}`,
      name: val.name,
      arguments: val.arguments || "{}",
    }));

  return { content: fullText, toolCalls, usage };
}

const MAX_HISTORY_MESSAGES = 6;
const MAX_HISTORY_CHARS = 6000;
const DEFAULT_MAX_READ_FILE_CHARS = 24000;
const DEFAULT_MAX_TOTAL_READ_CHARS_IN_TURN = 200000;
const DEFAULT_MAX_STEPS = 25;

export function buildBoundedHistory(
  history: ChatTurnEntry[],
  maxMessages = MAX_HISTORY_MESSAGES,
  maxChars = MAX_HISTORY_CHARS,
): Array<{ role: "user" | "assistant"; content: string }> {
  const textEntries = history.filter(
    (m): m is Extract<ChatTurnEntry, { type: "message" }> =>
      m.type === "message" && Boolean(m.message?.trim()),
  );
  const selected: Array<{ role: "user" | "assistant"; content: string }> = [];
  let totalChars = 0;

  for (let i = textEntries.length - 1; i >= 0; i--) {
    if (selected.length >= maxMessages) break;
    const entry = textEntries[i];
    const remaining = maxChars - totalChars;
    if (remaining <= 0) break;

    let content = entry.message;
    if (content.length > remaining) {
      if (selected.length === 0) {
        content = content.slice(0, remaining) + "…";
      } else {
        break;
      }
    }
    selected.unshift({ role: entry.role, content });
    totalChars += content.length;
  }

  return selected;
}

export async function runBrowserAiAgentTurn(params: {
  siteId: string;
  model: string;
  manifest: WebStudioManifest;
  currentPagePath: string;
  history: ChatTurnEntry[];
  userPrompt: string;
  initialFiles: Record<string, VfsFile>;
  mediaPaths: string[];
  onStreamingText: (text: string) => void;
  onToolAction: (action: AgentAction) => void;
  onFilesChanged: (
    nextFiles: Record<string, VfsFile>,
    modifiedPaths: string[],
  ) => void;
  onTelemetry?: (log: CreateAiSessionLogRequest) => void;
  maxSteps?: number;
  maxReadFileChars?: number;
  maxTotalReadCharsInTurn?: number;
  pruningEnabled?: boolean;
  signal?: AbortSignal;
}): Promise<{
  replyText: string;
  toolActions: AgentAction[];
  modifiedPaths: string[];
  finalFiles: Record<string, VfsFile>;
  telemetry: CreateAiSessionLogRequest;
}> {
  const {
    siteId,
    model,
    manifest,
    currentPagePath,
    history,
    userPrompt,
    mediaPaths,
    onStreamingText,
    onToolAction,
    onFilesChanged,
    onTelemetry,
    maxSteps = DEFAULT_MAX_STEPS,
    maxReadFileChars = DEFAULT_MAX_READ_FILE_CHARS,
    maxTotalReadCharsInTurn = DEFAULT_MAX_TOTAL_READ_CHARS_IN_TURN,
    pruningEnabled = true,
    signal,
  } = params;

  const turnStartedAt = Date.now();
  let workingFiles = { ...params.initialFiles };
  const modifiedSet = new Set<string>();
  const toolActions: AgentAction[] = [];
  const events: AiLogEvent[] = [];
  const readCounts = new Map<string, number>();
  const activeReadInContext = new Set<string>();
  let stepsExecuted = 0;
  let promptTokens = 0;
  let completionTokens = 0;

  const dataFilesList = Object.keys(workingFiles)
    .filter((p) => !workingFiles[p].deleted && p.startsWith("src/data/"))
    .sort();

  const activePage = manifest.pages.find((p) => p.path === currentPagePath);
  const systemPrompt = [
    `You are an expert website co-editor assisting a user in editing "${manifest.name}" (${manifest.framework || "static"} site) directly in their browser.`,
    manifest.aiContext ? `\nSite Context:\n${manifest.aiContext}` : "",
    `\nCurrent Page Open in Visual Preview: ${currentPagePath} (${activePage?.label || "Custom route"})`,
    activePage?.dataFiles?.length
      ? `Primary Data Files for Current Page: ${activePage.dataFiles.join(", ")}`
      : "",
    dataFilesList.length > 0
      ? `All Data Files in src/data/: ${dataFilesList.join(", ")}`
      : "",
    `\nGuidelines:`,
    `- Be fast and surgical: inspect only the specific file(s) needed for the request.`,
    `- For larger tasks (like creating a new page template or section), read 3–5 relevant reference files at most, then start writing the new/updated files right away—do not keep reading unrelated files.`,
    `- Do not re-read files you already read in this turn unless you modified them.`,
    `- Use search_text instead of reading many files one by one if you want to check where a value appears.`,
    `- Prefer editing structured data files in src/data/ (.json or .md) for copy, fees, teachers, curriculum, or settings changes so the live preview updates instantaneously.`,
    `- When the user asks for new sections, new page layouts, or new collections (such as an Events blog), you CAN create/edit .astro pages, components, CSS in public/assets/css/, data files, AND update .web-studio.json so the new pages and collections appear in the visual editor UI.`,
    `- Preserve valid JSON syntax, clean indentation, and data-edit="src/data/...#..." attributes on HTML elements.`,
    `- IMPORTANT: As soon as you have applied the requested change(s), STOP calling tools and reply immediately with a concise summary.`,
  ]
    .filter(Boolean)
    .join("\n");

  const apiMessages: any[] = [
    { role: "system", content: systemPrompt },
    ...buildBoundedHistory(history),
    { role: "user", content: userPrompt },
  ];

  // Track read_file tool outputs so we only prune if total read payload actually exceeds budget
  const readToolEntries: Array<{
    msgIndex: number;
    path: string;
    pruned: boolean;
  }> = [];

  const MAX_STEPS = Math.max(1, maxSteps);
  let finalReply = "";
  let status: AiLogStatus = "completed";
  let errorMessage = "";

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      stepsExecuted = step + 1;

      // Only prune oldest read_file payloads if pruning is enabled and total retained content exceeds budget
      if (pruningEnabled && maxTotalReadCharsInTurn > 0) {
        let totalReadChars = 0;
        for (const entry of readToolEntries) {
          if (!entry.pruned) {
            const msg = apiMessages[entry.msgIndex];
            if (msg && typeof msg.content === "string") {
              totalReadChars += msg.content.length;
            }
          }
        }
        if (totalReadChars > maxTotalReadCharsInTurn) {
          for (const entry of readToolEntries) {
            if (totalReadChars <= maxTotalReadCharsInTurn) break;
            if (entry.pruned) continue;
            const msg = apiMessages[entry.msgIndex];
            if (msg && typeof msg.content === "string" && msg.content.length > 600) {
              totalReadChars -= msg.content.length;
              msg.content = JSON.stringify({
                path: entry.path,
                note: "Older file content omitted to stay within context budget.",
              });
              entry.pruned = true;
              activeReadInContext.delete(entry.path);
            }
          }
        }
      }

      const stepStart = Date.now();
      const stepRes = await streamCompletionStep(
        siteId,
        model,
        apiMessages,
        (partial) => onStreamingText(partial),
        signal,
      );

      if (stepRes.usage) {
        promptTokens += stepRes.usage.promptTokens;
        completionTokens += stepRes.usage.completionTokens;
      }

      events.push({
        step: step + 1,
        type: "llm_step",
        atMs: stepStart - turnStartedAt,
        durationMs: Date.now() - stepStart,
        ok: true,
        summary:
          stepRes.toolCalls.length > 0
            ? `Requested ${stepRes.toolCalls.length} tool call(s)`
            : "Returned final response",
      });

      if (stepRes.content) {
        finalReply = stepRes.content;
      }

      if (stepRes.toolCalls.length === 0) {
        break;
      }

      if (step === MAX_STEPS - 1) {
        status = "max_steps";
        events.push({
          step: step + 1,
          type: "warning",
          atMs: Date.now() - turnStartedAt,
          summary: `Reached maximum step limit (${MAX_STEPS} steps) while still invoking tools`,
        });
      }

      apiMessages.push({
        role: "assistant",
        content: stepRes.content || null,
        tool_calls: stepRes.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        })),
      });

      for (const tc of stepRes.toolCalls) {
        const toolStart = Date.now();
        let args: Record<string, any> = {};
        try {
          args = JSON.parse(tc.arguments || "{}");
        } catch {
          args = {};
        }

        let toolOutput: Record<string, any> = {};
        let actionSummary = tc.name;
        let actionOk = true;
        let targetPath: string | undefined;

        try {
          if (tc.name === "list_files") {
            const prefix = args.prefix
              ? normalizeRepoPath(String(args.prefix))
              : "";
            const textFiles = Object.values(workingFiles)
              .filter(
                (f) => !f.deleted && (!prefix || f.path.startsWith(prefix)),
              )
              .map((f) => f.path)
              .sort();
            const media = mediaPaths.filter(
              (p) => !prefix || p.startsWith(prefix),
            );
            toolOutput = {
              editableFiles: textFiles,
              mediaAssetsSample: media.slice(0, 60),
              totalMediaAssets: media.length,
            };
            actionSummary = `Listed files${prefix ? ` in ${prefix}` : ""}`;
          } else if (tc.name === "search_text") {
            const q = String(args.query || "").trim();
            if (!q) throw new Error("Search query is required");
            const needle = q.toLowerCase();
            const matches: Array<{ path: string; line: number; text: string }> =
              [];
            for (const f of Object.values(workingFiles)) {
              if (f.deleted || f.encoding === "base64") continue;
              const lines = f.content.split(/\r?\n/);
              for (let i = 0; i < lines.length; i++) {
                if (lines[i].toLowerCase().includes(needle)) {
                  matches.push({
                    path: f.path,
                    line: i + 1,
                    text: lines[i].trim().slice(0, 160),
                  });
                  if (matches.length >= 30) break;
                }
              }
              if (matches.length >= 30) break;
            }
            toolOutput = { query: q, matchCount: matches.length, matches };
            actionSummary = `Searched "${q}" (${matches.length} match${matches.length === 1 ? "" : "es"})`;
          } else if (tc.name === "read_file") {
            const p = normalizeRepoPath(String(args.path || ""));
            targetPath = p;
            const file = workingFiles[p];
            if (!file || file.deleted) {
              throw new Error(`File "${p}" does not exist`);
            }
            const nextCount = (readCounts.get(p) ?? 0) + 1;
            readCounts.set(p, nextCount);
            if (nextCount > 1) {
              events.push({
                step: step + 1,
                type: "warning",
                atMs: Date.now() - turnStartedAt,
                summary: `Repeated read_file on ${p} (${nextCount}x)`,
              });
            }
            if (activeReadInContext.has(p)) {
              toolOutput = {
                path: p,
                alreadyRead: true,
                note: "You already read this unchanged file earlier in this turn (see the previous tool output). Do not re-read it—proceed with creating or updating the requested files.",
              };
              actionSummary = `Skipped re-reading ${p} (already in context)`;
            } else if (file.content.length > maxReadFileChars) {
              toolOutput = {
                path: p,
                content: file.content.slice(0, maxReadFileChars),
                truncated: true,
                totalChars: file.content.length,
                note: `Showing first ${maxReadFileChars} of ${file.content.length} characters. Use search_text to locate specific sections.`,
              };
              activeReadInContext.add(p);
              actionSummary = `Read ${p}`;
            } else {
              toolOutput = { path: p, content: file.content };
              activeReadInContext.add(p);
              actionSummary = `Read ${p}`;
            }
          } else if (tc.name === "update_json_field") {
            const p = normalizeRepoPath(String(args.path || ""));
            targetPath = p;
            if (!isPathEditable(p, manifest)) {
              throw new Error(`Path "${p}" is protected and cannot be edited`);
            }
            const existing = workingFiles[p];
            if (!existing || existing.deleted) {
              throw new Error(`JSON file "${p}" does not exist`);
            }
            const parsed = JSON.parse(existing.content);
            const dotPath = String(args.dot_path || "");
            const updatedJson = setNestedValue(parsed, dotPath, args.value);
            workingFiles = {
              ...workingFiles,
              [p]: {
                ...existing,
                content: stringifyJsonPreservingStyle(
                  updatedJson,
                  existing.content,
                ),
                deleted: false,
              },
            };
            modifiedSet.add(p);
            activeReadInContext.delete(p);
            onFilesChanged(workingFiles, Array.from(modifiedSet));
            toolOutput = { ok: true, path: p, dot_path: dotPath };
            actionSummary = `Updated ${p} → ${dotPath}`;
          } else if (tc.name === "patch_file") {
            const p = normalizeRepoPath(String(args.path || ""));
            targetPath = p;
            if (!isPathEditable(p, manifest)) {
              throw new Error(`Path "${p}" is protected and cannot be edited`);
            }
            const existing = workingFiles[p];
            if (!existing || existing.deleted) {
              throw new Error(`File "${p}" does not exist`);
            }
            const target = String(args.target || "");
            const replacement = String(args.replacement ?? "");
            if (!target || !existing.content.includes(target)) {
              throw new Error(
                `Exact target string not found in "${p}". Read the file first to verify exact text.`,
              );
            }
            const nextContent = existing.content.replace(target, replacement);
            workingFiles = {
              ...workingFiles,
              [p]: {
                ...existing,
                content: nextContent,
                deleted: false,
              },
            };
            modifiedSet.add(p);
            activeReadInContext.delete(p);
            onFilesChanged(workingFiles, Array.from(modifiedSet));
            toolOutput = { ok: true, path: p };
            actionSummary = `Patched ${p}`;
          } else if (tc.name === "write_file") {
            const p = normalizeRepoPath(String(args.path || ""));
            targetPath = p;
            if (!isPathEditable(p, manifest)) {
              throw new Error(`Path "${p}" is protected and cannot be written`);
            }
            const content = String(args.content ?? "");
            if (p.endsWith(".json")) {
              JSON.parse(content);
            }
            const existing = workingFiles[p];
            workingFiles = {
              ...workingFiles,
              [p]: {
                path: p,
                encoding: "utf-8",
                content,
                sha: existing?.sha,
                deleted: false,
              },
            };
            modifiedSet.add(p);
            activeReadInContext.delete(p);
            onFilesChanged(workingFiles, Array.from(modifiedSet));
            toolOutput = { ok: true, path: p, created: !existing };
            actionSummary = `${existing ? "Wrote" : "Created"} ${p}`;
          } else if (tc.name === "delete_file") {
            const p = normalizeRepoPath(String(args.path || ""));
            targetPath = p;
            if (!isPathEditable(p, manifest)) {
              throw new Error(`Path "${p}" is protected and cannot be deleted`);
            }
            workingFiles = {
              ...workingFiles,
              [p]: {
                path: p,
                encoding: "utf-8",
                content: "",
                deleted: true,
              },
            };
            modifiedSet.add(p);
            activeReadInContext.delete(p);
            onFilesChanged(workingFiles, Array.from(modifiedSet));
            toolOutput = { ok: true, deleted: p };
            actionSummary = `Deleted ${p}`;
          } else {
            throw new Error(`Unknown tool "${tc.name}"`);
          }
        } catch (err: any) {
          actionOk = false;
          const errMsg = err?.message || "Tool execution failed";
          toolOutput = { error: errMsg };
          actionSummary = `${tc.name} failed: ${errMsg}`;
        }

        const action: AgentAction = {
          tool: tc.name,
          path: targetPath,
          summary: actionSummary,
          ok: actionOk,
        };
        toolActions.push(action);
        onToolAction(action);

        events.push({
          step: step + 1,
          type: "tool_call",
          atMs: toolStart - turnStartedAt,
          durationMs: Date.now() - toolStart,
          tool: tc.name,
          argsPreview: (tc.arguments || "{}").slice(0, 180),
          ok: actionOk,
          summary: actionSummary,
        });

        const toolMsgIndex = apiMessages.length;
        apiMessages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(toolOutput),
        });
        if (tc.name === "read_file" && actionOk && targetPath) {
          readToolEntries.push({
            msgIndex: toolMsgIndex,
            path: targetPath,
            pruned: false,
          });
        }
      }
    }

    const replyText =
      status === "max_steps"
        ? `Stopped after reaching the ${MAX_STEPS}-step limit.${modifiedSet.size > 0 ? ` Updated: ${Array.from(modifiedSet).join(", ")}.` : " No files were modified yet—try breaking the request into smaller steps."}`
        : finalReply ||
          (modifiedSet.size > 0
            ? `Updated ${modifiedSet.size} file(s): ${Array.from(modifiedSet).join(", ")}.`
            : "Done.");

    const telemetry: CreateAiSessionLogRequest = {
      model,
      pagePath: currentPagePath,
      prompt: userPrompt,
      status,
      stepsCount: stepsExecuted,
      toolCallsCount: toolActions.length,
      promptTokens,
      completionTokens,
      durationMs: Date.now() - turnStartedAt,
      modifiedPaths: Array.from(modifiedSet),
      replyPreview: replyText.slice(0, 1000),
      errorMessage: "",
      events,
    };
    onTelemetry?.(telemetry);

    return {
      replyText,
      toolActions,
      modifiedPaths: Array.from(modifiedSet),
      finalFiles: workingFiles,
      telemetry,
    };
  } catch (err: any) {
    status = err?.name === "AbortError" ? "aborted" : "error";
    errorMessage = err?.message || "AI request failed";
    events.push({
      step: stepsExecuted || 1,
      type: "error",
      atMs: Date.now() - turnStartedAt,
      ok: false,
      summary: errorMessage,
    });
    const telemetry: CreateAiSessionLogRequest = {
      model,
      pagePath: currentPagePath,
      prompt: userPrompt,
      status,
      stepsCount: stepsExecuted,
      toolCallsCount: toolActions.length,
      promptTokens,
      completionTokens,
      durationMs: Date.now() - turnStartedAt,
      modifiedPaths: Array.from(modifiedSet),
      replyPreview: finalReply.slice(0, 1000),
      errorMessage,
      events,
    };
    onTelemetry?.(telemetry);
    throw err;
  }
}
