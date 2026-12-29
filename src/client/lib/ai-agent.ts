import { isPathEditable, normalizeRepoPath } from "../../shared/paths";
import type { VfsFile, WebEditorManifest } from "../../shared/types";
import { setNestedValue, stringifyJsonPreservingStyle } from "./vfs";

export interface AgentToolAction {
  tool: string;
  path?: string;
  summary: string;
  ok: boolean;
}

export interface ChatTurnMessage {
  role: "user" | "assistant";
  content: string;
  toolActions?: AgentToolAction[];
  modifiedPaths?: string[];
  snapshotBefore?: Record<string, VfsFile>;
}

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
            description: "Optional path prefix such as 'src/data/' or 'src/pages/'",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read the UTF-8 contents of a file in the website draft workspace.",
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
            description: "Dot path inside JSON, e.g. 'fees.tiers.0.amount' or 'enrollment.status'",
          },
          value: {
            description: "New JSON value (string, number, boolean, array, or object)",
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
}

async function streamCompletionStep(
  siteId: string,
  model: string,
  messages: any[],
  onTextDelta: (partialText: string) => void,
  signal?: AbortSignal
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
    }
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
    return { content: text, toolCalls: tcs };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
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

  return { content: fullText, toolCalls };
}

export async function runBrowserAiAgentTurn(params: {
  siteId: string;
  model: string;
  manifest: WebEditorManifest;
  currentPagePath: string;
  history: ChatTurnMessage[];
  userPrompt: string;
  initialFiles: Record<string, VfsFile>;
  mediaPaths: string[];
  onStreamingText: (text: string) => void;
  onToolAction: (action: AgentToolAction) => void;
  onFilesChanged: (
    nextFiles: Record<string, VfsFile>,
    modifiedPaths: string[]
  ) => void;
  signal?: AbortSignal;
}): Promise<{
  replyText: string;
  toolActions: AgentToolAction[];
  modifiedPaths: string[];
  finalFiles: Record<string, VfsFile>;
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
    signal,
  } = params;

  let workingFiles = { ...params.initialFiles };
  const modifiedSet = new Set<string>();
  const toolActions: AgentToolAction[] = [];

  const activePage = manifest.pages.find((p) => p.path === currentPagePath);
  const systemPrompt = [
    `You are an expert website co-editor assisting a user in editing "${manifest.name}" (${manifest.framework || "static"} site) directly in their browser.`,
    manifest.aiContext ? `\nSite Context:\n${manifest.aiContext}` : "",
    `\nCurrent Page Open in Visual Preview: ${currentPagePath} (${activePage?.label || "Custom route"})`,
    activePage?.dataFiles?.length
      ? `Primary Data Files for Current Page: ${activePage.dataFiles.join(", ")}`
      : "",
    `\nGuidelines:`,
    `- Always inspect files with list_files or read_file before modifying them unless you already read them in this turn.`,
    `- Prefer editing structured data files in src/data/ (.json or .md) for copy, fees, teachers, curriculum, or settings changes so the live preview updates instantaneously.`,
    `- When the user asks for new sections, new page layouts, or new collections (such as an Events blog), you CAN create/edit .astro pages, components, CSS in public/assets/css/, data files, AND update .web-editor.json so the new pages and collections appear in the visual editor UI!`,
    `- Preserve valid JSON syntax, clean indentation, and data-edit="src/data/...#..." attributes on HTML elements.`,
    `- Summarize your changes concisely for a non-technical website owner when done.`,
  ]
    .filter(Boolean)
    .join("\n");

  const apiMessages: any[] = [
    { role: "system", content: systemPrompt },
    ...history.slice(-10).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: "user", content: userPrompt },
  ];

  const MAX_STEPS = 10;
  let finalReply = "";

  for (let step = 0; step < MAX_STEPS; step++) {
    const stepRes = await streamCompletionStep(
      siteId,
      model,
      apiMessages,
      (partial) => onStreamingText(partial),
      signal
    );

    if (stepRes.content) {
      finalReply = stepRes.content;
    }

    if (stepRes.toolCalls.length === 0) {
      break;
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
            .filter((f) => !f.deleted && (!prefix || f.path.startsWith(prefix)))
            .map((f) => f.path)
            .sort();
          const media = mediaPaths.filter(
            (p) => !prefix || p.startsWith(prefix)
          );
          toolOutput = {
            editableFiles: textFiles,
            mediaAssetsSample: media.slice(0, 60),
            totalMediaAssets: media.length,
          };
          actionSummary = `Listed files${prefix ? ` in ${prefix}` : ""}`;
        } else if (tc.name === "read_file") {
          const p = normalizeRepoPath(String(args.path || ""));
          targetPath = p;
          const file = workingFiles[p];
          if (!file || file.deleted) {
            throw new Error(`File "${p}" does not exist`);
          }
          toolOutput = { path: p, content: file.content };
          actionSummary = `Read ${p}`;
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
                existing.content
              ),
              deleted: false,
            },
          };
          modifiedSet.add(p);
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
              `Exact target string not found in "${p}". Read the file first to verify exact text.`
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
            // Validate JSON before accepting write!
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

      const action: AgentToolAction = {
        tool: tc.name,
        path: targetPath,
        summary: actionSummary,
        ok: actionOk,
      };
      toolActions.push(action);
      onToolAction(action);

      apiMessages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(toolOutput),
      });
    }
  }

  return {
    replyText:
      finalReply ||
      (modifiedSet.size > 0
        ? `Updated ${modifiedSet.size} file(s): ${Array.from(modifiedSet).join(", ")}.`
        : "Done."),
    toolActions,
    modifiedPaths: Array.from(modifiedSet),
    finalFiles: workingFiles,
  };
}
