import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { VfsFile } from "../src/shared/types";
import { isPathEditable, normalizeRepoPath } from "../src/shared/paths";
import {
  buildLiveCollectionSyncPayload,
  buildSimpleLineDiff,
  computeChangedFiles,
  getOrderedGalleryRepoPaths,
  parseMarkdownWithFrontmatter,
  readValueByEditKey,
  serializeMarkdownWithFrontmatter,
  writeValueByEditKey,
} from "../src/client/lib/vfs";
import {
  decryptSecret,
  encryptSecret,
  maskApiKey,
  signSessionJwt,
  verifySessionJwt,
} from "../src/server/crypto-jwt";
import { createApiApp } from "../src/server/app";
import { MemoryEditorDatabase } from "../src/server/db";
import { GitHubRepoProvider } from "../src/server/github";
import { LocalFsRepoProvider } from "../src/server/local-git";
import {
  buildBoundedHistory,
  runBrowserAiAgentTurn,
} from "../src/client/lib/ai-agent";
import { normalizePagePath } from "../src/client/components/VisualCanvas";
import {
  appendUniqueImageUrls,
  normalizeImageListValue,
  publicUrlToRepoPath,
} from "../src/client/components/ImageListField";

describe("Path security guardrails", () => {
  it("allows editable data, page, and asset paths and blocks protected files & traversal", () => {
    expect(normalizeRepoPath("/src/data/home.json")).toBe("src/data/home.json");
    expect(() => normalizeRepoPath("../secrets.txt")).toThrow();

    expect(isPathEditable("src/data/home.json")).toBe(true);
    expect(isPathEditable("src/pages/events/index.astro")).toBe(true);
    expect(isPathEditable("public/assets/gallery/photo.webp")).toBe(true);
    expect(isPathEditable(".web-studio.json")).toBe(true);

    expect(isPathEditable("package.json")).toBe(false);
    expect(isPathEditable("wrangler.toml")).toBe(false);
    expect(isPathEditable("astro.config.mjs")).toBe(false);
    expect(isPathEditable(".github/workflows/deploy.yml")).toBe(false);

    expect(normalizePagePath("/children/")).toBe("/children");
    expect(normalizePagePath("/about/#our-teachers")).toBe("/about");
    expect(normalizePagePath("/")).toBe("/");
  });
});

describe("Browser Virtual File System (JSON + Markdown frontmatter)", () => {
  it("reads and updates nested JSON keys and Markdown frontmatter/body cleanly", () => {
    let files: Record<string, VfsFile> = {
      "src/data/children.json": {
        path: "src/data/children.json",
        encoding: "utf-8" as const,
        content: JSON.stringify(
          { fees: { tiers: [{ label: "1 Child", amount: "$500" }] } },
          null,
          2
        ),
      },
      "src/data/curriculum/01-pre-escola.md": {
        path: "src/data/curriculum/01-pre-escola.md",
        encoding: "utf-8" as const,
        content: `---\ntitle: "Pré-Escola"\nteacher: "Rosa"\n---\n\nHello **world**\n`,
      },
    };

    const base = { ...files };

    expect(
      readValueByEditKey(files, "src/data/children.json#fees.tiers.0.amount")
    ).toBe("$500");
    files = writeValueByEditKey(
      files,
      "src/data/children.json#fees.tiers.0.amount",
      "$525"
    );
    expect(
      readValueByEditKey(files, "src/data/children.json#fees.tiers.0.amount")
    ).toBe("$525");

    expect(
      readValueByEditKey(
        files,
        "src/data/curriculum/01-pre-escola.md#frontmatter.teacher"
      )
    ).toBe("Rosa");
    files = writeValueByEditKey(
      files,
      "src/data/curriculum/01-pre-escola.md#body",
      "Updated curriculum list\n\n- Item A"
    );

    const parsedMd = parseMarkdownWithFrontmatter(
      files["src/data/curriculum/01-pre-escola.md"].content
    );
    expect(parsedMd.frontmatter.title).toBe("Pré-Escola");
    expect(parsedMd.body).toContain("- Item A");

    const roundTrip = serializeMarkdownWithFrontmatter(parsedMd);
    expect(parseMarkdownWithFrontmatter(roundTrip).frontmatter.teacher).toBe(
      "Rosa"
    );

    const changed = computeChangedFiles(base, files);
    expect(changed.map((c) => c.path)).toEqual([
      "src/data/children.json",
      "src/data/curriculum/01-pre-escola.md",
    ]);

    // Verify explicit gallery ordering via src/data/gallery.json#images
    const galleryVfs: Record<string, VfsFile> = {
      "src/data/gallery.json": {
        path: "src/data/gallery.json",
        encoding: "utf-8",
        content: JSON.stringify({
          title: "Gallery",
          images: ["/assets/gallery/c.jpeg", "/assets/gallery/a.jpeg"],
        }),
      },
      "public/assets/gallery/b.jpeg": {
        path: "public/assets/gallery/b.jpeg",
        encoding: "utf-8",
        content: "",
        deleted: true,
      },
    };
    const orderedGallery = getOrderedGalleryRepoPaths(
      galleryVfs,
      [
        "public/assets/gallery/a.jpeg",
        "public/assets/gallery/b.jpeg",
        "public/assets/gallery/c.jpeg",
        "public/assets/gallery/d.jpeg",
      ],
      { "public/assets/gallery/new.webp": "data:image/webp;base64,AAA" }
    );
    expect(orderedGallery).toEqual([
      "public/assets/gallery/c.jpeg",
      "public/assets/gallery/a.jpeg",
      "public/assets/gallery/d.jpeg",
      "public/assets/gallery/new.webp",
    ]);

    // Verify reordered directory collections produce reordered live sync payloads
    const reorderedVfs: Record<string, VfsFile> = {
      "src/data/teachers/01-aurelia.md": {
        path: "src/data/teachers/01-aurelia.md",
        encoding: "utf-8",
        content: "---\nname: Aurélia\n---\n\nBio **A**",
      },
      "src/data/teachers/02-rosa.md": {
        path: "src/data/teachers/02-rosa.md",
        encoding: "utf-8",
        content: "---\nname: Rosa\n---\n\nBio R",
      },
    };
    const syncPayload = buildLiveCollectionSyncPayload(
      reorderedVfs,
      {},
      "http://localhost:4321"
    );
    expect(syncPayload.teachers.map((t) => t.name)).toEqual([
      "Aurélia",
      "Rosa",
    ]);

    // Verify generic manifest-driven collection sync (e.g. Events & Photo Albums) + YAML array round-trip
    const eventMd = [
      "---",
      'title: "Festa de Natal"',
      "draft: true",
      'date: "2026-12-12"',
      'image: "/assets/gallery/cover.jpeg"',
      "photos:",
      '  - "/assets/gallery/p1.jpeg"',
      '  - "/assets/gallery/p2.jpeg"',
      "---",
      "",
      "Hello **families**!",
      "",
    ].join("\n");
    const parsedEvent = parseMarkdownWithFrontmatter(eventMd);
    expect(parsedEvent.frontmatter.draft).toBe(true);
    expect(parsedEvent.frontmatter.photos).toEqual([
      "/assets/gallery/p1.jpeg",
      "/assets/gallery/p2.jpeg",
    ]);
    const serializedEvent = serializeMarkdownWithFrontmatter(parsedEvent);
    expect(parseMarkdownWithFrontmatter(serializedEvent).frontmatter.photos).toEqual([
      "/assets/gallery/p1.jpeg",
      "/assets/gallery/p2.jpeg",
    ]);

    const eventsPayload = buildLiveCollectionSyncPayload(
      {
        "src/data/events/01-festa-de-natal.md": {
          path: "src/data/events/01-festa-de-natal.md",
          encoding: "utf-8",
          content: eventMd,
        },
      },
      {},
      "https://escolaportuguesavancouver.ca",
      [
        {
          id: "events",
          label: "Events & Photo Albums",
          type: "directory-markdown",
          directory: "src/data/events",
          fields: [
            { name: "title", label: "Title", type: "text" },
            { name: "image", label: "Cover", type: "image" },
            { name: "photos", label: "Album", type: "image-list" },
          ],
        },
      ]
    );
    expect(eventsPayload.events).toHaveLength(1);
    expect(eventsPayload.events[0].title).toBe("Festa de Natal");
    expect(eventsPayload.events[0].draft).toBe(true);
    expect(eventsPayload.events[0].photos).toEqual([
      "/assets/gallery/p1.jpeg",
      "/assets/gallery/p2.jpeg",
    ]);
    expect(eventsPayload.events[0].previewImage).toBe(
      "https://escolaportuguesavancouver.ca/assets/gallery/cover.jpeg"
    );
    expect(syncPayload.teachers[0].isMarkdown).toBe(true);
    expect(syncPayload.teachers[0].renderedBioHtml).toContain("<strong>A</strong>");

    // Verify compact single-line-per-object JSON arrays (like calendar.json) produce a single-line diff
    const calendarOriginal = [
      "[",
      '  { "date": "2026-09-19", "school": true, "note": "First day of classes", "highlight": true },',
      '  { "date": "2026-09-26", "school": true },',
      '  { "date": "2026-10-10", "school": false, "note": "Thanksgiving" }',
      "]",
    ].join("\n");
    const calVfs = writeValueByEditKey(
      {
        "src/data/calendar.json": {
          path: "src/data/calendar.json",
          encoding: "utf-8",
          content: calendarOriginal,
        },
      },
      "src/data/calendar.json#2.note",
      "Thanksgiving Weekend"
    );
    const diff = buildSimpleLineDiff(
      calendarOriginal,
      calVfs["src/data/calendar.json"].content
    );
    expect(diff.filter((l) => l.type === "del")).toHaveLength(1);
    expect(diff.filter((l) => l.type === "add")).toHaveLength(1);
  });
});

describe("Stateless Web Crypto JWT & Hono API end-to-end integration", () => {
  it("signs & verifies HS256 session JWTs via crypto.subtle", async () => {
    const secret = "unit-test-secret-with-at-least-32-characters";
    const token = await signSessionJwt(
      {
        sub: "u_1",
        email: "rosa@school.ca",
        name: "Rosa",
        isAdmin: false,
      },
      secret
    );
    const verified = await verifySessionJwt(token, secret);
    expect(verified?.email).toBe("rosa@school.ca");
    expect(await verifySessionJwt(token, "wrong-secret-0000000000000000")).toBeNull();

    // Verify AES-256-GCM encryption round-trip and key masking
    const encrypted = await encryptSecret("fw_super_secret_key_9876", secret);
    expect(encrypted).toMatch(/^enc:v1:/);
    expect(encrypted).not.toContain("fw_super_secret_key_9876");
    expect(await decryptSecret(encrypted, secret)).toBe(
      "fw_super_secret_key_9876"
    );
    expect(maskApiKey("fw_super_secret_key_9876")).toBe("fw_••••9876");
  });

  it("saves global LLM settings encrypted in DB without exposing plaintext keys", async () => {
    const db = new MemoryEditorDatabase();
    const app = createApiApp({ getDb: () => db });
    const env = {
      SESSION_SECRET: "admin-llm-test-secret-32-chars-minimum",
      BOOTSTRAP_ADMIN_EMAIL: "admin@school.ca",
      DEV_BYPASS_AUTH: "true",
    };

    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/dev-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "admin@school.ca" }),
      }),
      env
    );
    const cookie = loginRes.headers.get("set-cookie") || "";

    const saveRes = await app.fetch(
      new Request("http://localhost/api/admin/llm-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          providerPreset: "vercel-ai-gateway",
          baseUrl: "https://ai-gateway.vercel.sh/v1",
          apiKey: "vck_live_secret_token_4242",
          defaultModel: "deepseek/deepseek-v3",
          allowedModels: ["deepseek/deepseek-v3", "qwen/qwen3-coder"],
        }),
      }),
      env
    );
    expect(saveRes.status).toBe(200);
    const saved = await saveRes.json();
    expect(saved.llmSettings.hasApiKey).toBe(true);
    expect(saved.llmSettings.apiKeyHint).toBe("vck••••4242");
    expect(JSON.stringify(saved)).not.toContain("vck_live_secret_token_4242");

    // Verify stored DB value is encrypted and never plaintext
    const rawStored = await db.getSetting("llm_config");
    expect(rawStored).toContain("enc:v1:");
    expect(rawStored).not.toContain("vck_live_secret_token_4242");

    // Verify overview returns masked metadata only
    const ovRes = await app.fetch(
      new Request("http://localhost/api/admin/overview", {
        headers: { Cookie: cookie },
      }),
      env
    );
    const ov = await ovRes.json();
    expect(ov.llmSettings.baseUrl).toBe("https://ai-gateway.vercel.sh/v1");
    expect(ov.llmSettings.allowedModels).toEqual([
      "deepseek/deepseek-v3",
      "qwen/qwen3-coder",
    ]);
    expect(ov.llmSettings.modelConfigs).toEqual([
      {
        id: "deepseek/deepseek-v3",
        contextWindowTokens: 128000,
        maxSteps: 25,
        pruningEnabled: true,
        maxReadFileChars: 24000,
        maxTotalReadCharsInTurn: 200000,
      },
      {
        id: "qwen/qwen3-coder",
        contextWindowTokens: 128000,
        maxSteps: 25,
        pruningEnabled: true,
        maxReadFileChars: 24000,
        maxTotalReadCharsInTurn: 200000,
      },
    ]);
    expect(JSON.stringify(ov)).not.toContain("vck_live_secret_token_4242");
  });

  it("persists per-model LLM configs and returns them in overview and workspace", async () => {
    const db = new MemoryEditorDatabase();
    const rootDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      ".."
    );
    const localProvider = new LocalFsRepoProvider(rootDir);

    await db.upsertSite({
      name: "Escola Portuguesa",
      slug: "escola-portguesa",
      repoMode: "local",
      localPath: "../escola-portguesa",
    });

    const app = createApiApp({
      getDb: () => db,
      getRepoProvider: () => localProvider,
    });
    const env = {
      SESSION_SECRET: "per-model-llm-test-secret-32-chars-min",
      BOOTSTRAP_ADMIN_EMAIL: "admin@school.ca",
      DEV_BYPASS_AUTH: "true",
    };

    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/dev-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "admin@school.ca" }),
      }),
      env
    );
    const cookie = loginRes.headers.get("set-cookie") || "";

    const saveRes = await app.fetch(
      new Request("http://localhost/api/admin/llm-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          providerPreset: "fireworks",
          baseUrl: "https://api.fireworks.ai/inference/v1",
          apiKey: "fw_test_key_9999",
          defaultModel: "accounts/fireworks/models/deepseek-v3",
          modelConfigs: [
            {
              id: "accounts/fireworks/models/deepseek-v3",
              label: "DeepSeek Flash",
              contextWindowTokens: 64000,
              maxSteps: 15,
              pruningEnabled: true,
              maxReadFileChars: 16000,
              maxTotalReadCharsInTurn: 96000,
            },
            {
              id: "accounts/fireworks/models/qwen3-coder-480b",
              label: "Qwen3 Coder",
              contextWindowTokens: 256000,
              maxSteps: 40,
              pruningEnabled: false,
              maxReadFileChars: 48000,
              maxTotalReadCharsInTurn: 400000,
            },
          ],
        }),
      }),
      env
    );
    expect(saveRes.status).toBe(200);
    const saved = await saveRes.json();
    expect(saved.llmSettings.allowedModels).toEqual([
      "accounts/fireworks/models/deepseek-v3",
      "accounts/fireworks/models/qwen3-coder-480b",
    ]);
    expect(saved.llmSettings.modelConfigs).toEqual([
      {
        id: "accounts/fireworks/models/deepseek-v3",
        label: "DeepSeek Flash",
        contextWindowTokens: 64000,
        maxSteps: 15,
        pruningEnabled: true,
        maxReadFileChars: 16000,
        maxTotalReadCharsInTurn: 96000,
      },
      {
        id: "accounts/fireworks/models/qwen3-coder-480b",
        label: "Qwen3 Coder",
        contextWindowTokens: 256000,
        maxSteps: 40,
        pruningEnabled: false,
        maxReadFileChars: 48000,
        maxTotalReadCharsInTurn: 400000,
      },
    ]);

    // Verify /api/admin/overview returns persisted modelConfigs
    const ovRes = await app.fetch(
      new Request("http://localhost/api/admin/overview", {
        headers: { Cookie: cookie },
      }),
      env
    );
    expect(ovRes.status).toBe(200);
    const ov = await ovRes.json();
    expect(ov.llmSettings.modelConfigs).toEqual(saved.llmSettings.modelConfigs);

    // Verify /api/sites/:siteId/workspace returns llmConfig.modelConfigs
    const wsRes = await app.fetch(
      new Request("http://localhost/api/sites/escola-portguesa/workspace", {
        headers: { Cookie: cookie },
      }),
      env
    );
    expect(wsRes.status).toBe(200);
    const ws = await wsRes.json();
    expect(ws.llmConfig.defaultModel).toBe(
      "accounts/fireworks/models/deepseek-v3"
    );
    expect(ws.llmConfig.allowedModels).toEqual([
      "accounts/fireworks/models/deepseek-v3",
      "accounts/fireworks/models/qwen3-coder-480b",
    ]);
    expect(ws.llmConfig.modelConfigs).toEqual(saved.llmSettings.modelConfigs);

    // Verify legacy stored llm_config without modelConfigs synthesizes defaults and ensures defaultModel is included
    await db.setSetting(
      "llm_config",
      JSON.stringify({
        providerPreset: "openai",
        baseUrl: "https://api.openai.com/v1",
        defaultModel: "gpt-4o",
        allowedModels: ["gpt-4o-mini"],
      })
    );
    const legacyOvRes = await app.fetch(
      new Request("http://localhost/api/admin/overview", {
        headers: { Cookie: cookie },
      }),
      env
    );
    const legacyOv = await legacyOvRes.json();
    expect(legacyOv.llmSettings.allowedModels).toEqual([
      "gpt-4o",
      "gpt-4o-mini",
    ]);
    expect(legacyOv.llmSettings.modelConfigs).toEqual([
      {
        id: "gpt-4o",
        contextWindowTokens: 128000,
        maxSteps: 25,
        pruningEnabled: true,
        maxReadFileChars: 24000,
        maxTotalReadCharsInTurn: 200000,
      },
      {
        id: "gpt-4o-mini",
        contextWindowTokens: 128000,
        maxSteps: 25,
        pruningEnabled: true,
        maxReadFileChars: 24000,
        maxTotalReadCharsInTurn: 200000,
      },
    ]);
  });

  it("loads the real escola-portguesa workspace and enforces draft-only vs publish permissions", async () => {
    const db = new MemoryEditorDatabase();
    const rootDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      ".."
    );
    const localProvider = new LocalFsRepoProvider(rootDir);

    const site = await db.upsertSite({
      name: "Escola Portuguesa",
      slug: "escola-portguesa",
      repoMode: "local",
      localPath: "../escola-portguesa",
    });

    const draftOnlyEditor = await db.upsertUser({
      email: "editor@school.ca",
      name: "Draft Editor",
      isAdmin: false,
    });
    await db.setSiteAccess(draftOnlyEditor.id, site.id, false);

    const app = createApiApp({
      getDb: () => db,
      getRepoProvider: () => localProvider,
    });

    const env = {
      SESSION_SECRET: "integration-test-secret-32-chars-minimum",
      BOOTSTRAP_ADMIN_EMAIL: "admin@school.ca",
      DEV_BYPASS_AUTH: "true",
    };

    // Log in as draft-only editor
    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/dev-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "editor@school.ca" }),
      }),
      env
    );
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get("set-cookie") || "";
    expect(cookie).toContain("ws_session=");

    // Load real escola-portguesa workspace
    const wsRes = await app.fetch(
      new Request("http://localhost/api/sites/escola-portguesa/workspace", {
        headers: { Cookie: cookie },
      }),
      env
    );
    expect(wsRes.status).toBe(200);
    const ws = await wsRes.json();
    expect(ws.manifest.name).toContain("Escola Portuguesa");
    expect(ws.site.canPublish).toBe(false);
    expect(ws.files["src/data/home.json"]).toBeDefined();
    expect(ws.files["src/data/children.json"]).toBeDefined();
    expect(ws.files["src/data/curriculum/01-pre-escola.md"]).toBeDefined();
    expect(ws.mediaPaths.length).toBeGreaterThan(20);

    // Attempt to publish with canPublish === false -> must return 403!
    const pubRes = await app.fetch(
      new Request("http://localhost/api/sites/escola-portguesa/publish", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: JSON.stringify({ message: "Try unauthorized publish" }),
      }),
      env
    );
    expect(pubRes.status).toBe(403);

    // Verify every static data-edit and data-show-if key in escola-portguesa .astro templates points to a valid data field!
    const staticEditRegex = /data-edit="([^"{}$]+)"/g;
    const showIfRegex = /data-show-if="([^"!=]+)(?:==|!=)[^"]+"/g;
    for (const [filePath, vfsFile] of Object.entries(ws.files) as [string, VfsFile][]) {
      if (!filePath.endsWith(".astro")) continue;
      let match: RegExpExecArray | null;
      while ((match = staticEditRegex.exec(vfsFile.content)) !== null) {
        const key = match[1];
        const val = readValueByEditKey(ws.files, key);
        expect(
          val,
          `Broken data-edit key "${key}" referenced in ${filePath}`
        ).not.toBeUndefined();
      }
      while ((match = showIfRegex.exec(vfsFile.content)) !== null) {
        const condKey = match[1].trim();
        const condVal = readValueByEditKey(ws.files, condKey);
        expect(
          condVal,
          `Broken data-show-if key "${condKey}" referenced in ${filePath}`
        ).not.toBeUndefined();
      }
    }
  });

  it("executes the in-browser AI agent SSE tool-calling loop over VFS", async () => {
    const originalFetch = globalThis.fetch;
    let callCount = 0;

    globalThis.fetch = (async () => {
      callCount++;
      if (callCount === 1) {
        // Turn 1: SSE stream with chunked tool_calls delta updating tuition fee
        const sse = [
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_fee_1",
                      function: {
                        name: "update_json_field",
                        arguments: '{"path":"src/data/children.json",',
                      },
                    },
                  ],
                },
              },
            ],
          })}\n\n`,
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      function: {
                        arguments:
                          '"dot_path":"fees.tiers.0.amount","value":"$550"}',
                      },
                    },
                  ],
                },
              },
            ],
          })}\n\n`,
          "data: [DONE]\n\n",
        ].join("");

        return new Response(sse, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }

      // Turn 2: Final assistant text SSE stream
      const sse2 = [
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "Updated 1 Child tuition to $550." } }],
        })}\n\n`,
        "data: [DONE]\n\n",
      ].join("");

      return new Response(sse2, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }) as any;

    try {
      const initialFiles: Record<string, VfsFile> = {
        "src/data/children.json": {
          path: "src/data/children.json",
          encoding: "utf-8",
          content: JSON.stringify(
            { fees: { tiers: [{ label: "1 Child", amount: "$500" }] } },
            null,
            2
          ),
        },
      };

      const res = await runBrowserAiAgentTurn({
        siteId: "escola-portguesa",
        model: "accounts/fireworks/models/deepseek-v3",
        manifest: {
          version: 1,
          name: "Escola Portuguesa",
          pages: [{ label: "Children", path: "/children" }],
        },
        currentPagePath: "/children",
        history: [],
        userPrompt: "Raise 1 Child tuition to $550",
        initialFiles,
        mediaPaths: [],
        onStreamingText: () => {},
        onToolAction: () => {},
        onFilesChanged: () => {},
      });

      expect(res.modifiedPaths).toEqual(["src/data/children.json"]);
      expect(res.replyText).toContain("$550");
      expect(res.telemetry.status).toBe("completed");
      expect(res.telemetry.stepsCount).toBe(2);
      expect(res.telemetry.toolCallsCount).toBe(1);
      expect(res.telemetry.events.some((e) => e.type === "tool_call")).toBe(true);
      expect(
        readValueByEditKey(
          res.finalFiles,
          "src/data/children.json#fees.tiers.0.amount"
        )
      ).toBe("$550");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("records, filters, and clears AI session logs via API endpoints", async () => {
    const db = new MemoryEditorDatabase();
    const site = await db.upsertSite({
      name: "Escola Portuguesa",
      slug: "escola-portguesa",
      repoMode: "local",
      localPath: "../escola-portguesa",
    });

    const app = createApiApp({ getDb: () => db });
    const env = {
      SESSION_SECRET: "ai-logs-test-secret-32-chars-minimum",
      BOOTSTRAP_ADMIN_EMAIL: "admin@school.ca",
      DEV_BYPASS_AUTH: "true",
    };

    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/dev-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "admin@school.ca" }),
      }),
      env
    );
    const cookie = loginRes.headers.get("set-cookie") || "";

    // Record a completed log and a max_steps log
    const post1 = await app.fetch(
      new Request(`http://localhost/api/sites/${site.id}/ai/logs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          model: "accounts/fireworks/models/deepseek-v3",
          pagePath: "/children",
          prompt: "Raise 1 Child tuition to $550",
          status: "completed",
          stepsCount: 2,
          toolCallsCount: 1,
          durationMs: 1450,
          modifiedPaths: ["src/data/children.json"],
          replyPreview: "Updated 1 Child tuition to $550.",
          events: [
            {
              atMs: 500,
              step: 1,
              type: "tool_call",
              tool: "update_json_field",
              ok: true,
              summary: "Updated src/data/children.json → fees.tiers.0.amount",
            },
          ],
        }),
      }),
      env
    );
    expect(post1.status).toBe(200);

    const post2 = await app.fetch(
      new Request(`http://localhost/api/sites/${site.id}/ai/logs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          model: "accounts/fireworks/models/deepseek-v3",
          pagePath: "/children",
          prompt: "Check everything",
          status: "max_steps",
          stepsCount: 12,
          toolCallsCount: 18,
          durationMs: 9200,
          modifiedPaths: [],
          events: [
            {
              atMs: 3000,
              step: 5,
              type: "warning",
              summary: "Repeated read_file on src/data/children.json (2x)",
            },
          ],
        }),
      }),
      env
    );
    expect(post2.status).toBe(200);

    // Filter by status=max_steps
    const filteredRes = await app.fetch(
      new Request("http://localhost/api/admin/ai-logs?status=max_steps", {
        headers: { Cookie: cookie },
      }),
      env
    );
    expect(filteredRes.status).toBe(200);
    const filtered = await filteredRes.json();
    expect(filtered.logs).toHaveLength(1);
    expect(filtered.logs[0].status).toBe("max_steps");
    expect(filtered.logs[0].events[0].type).toBe("warning");

    // Clear logs
    const delRes = await app.fetch(
      new Request("http://localhost/api/admin/ai-logs", {
        method: "DELETE",
        headers: { Cookie: cookie },
      }),
      env
    );
    expect(delRes.status).toBe(200);

    const afterClearRes = await app.fetch(
      new Request("http://localhost/api/admin/ai-logs", {
        headers: { Cookie: cookie },
      }),
      env
    );
    const afterClear = await afterClearRes.json();
    expect(afterClear.logs).toHaveLength(0);
  });

  it("bounds cross-turn AI history by message count and character budget", () => {
    const history = [
      { role: "user" as const, type: "message" as const, message: "Turn 1" },
      {
        role: "assistant" as const,
        type: "action" as const,
        actions: [{ tool: "read_file", summary: "Read a", ok: true }],
      },
      {
        role: "assistant" as const,
        type: "modification" as const,
        paths: ["src/data/home.json"],
      },
      { role: "assistant" as const, type: "message" as const, message: "Done 1" },
      { role: "user" as const, type: "message" as const, message: "Turn 2" },
      { role: "assistant" as const, type: "message" as const, message: "Done 2" },
      { role: "user" as const, type: "message" as const, message: "Turn 3" },
      { role: "assistant" as const, type: "message" as const, message: "Done 3" },
    ];

    // Keeps only text messages up to maxMessages
    const bounded = buildBoundedHistory(history, 4, 5000);
    expect(bounded.map((m) => m.content)).toEqual([
      "Turn 2",
      "Done 2",
      "Turn 3",
      "Done 3",
    ]);

    // Respects maxChars budget from newest backwards
    const tight = buildBoundedHistory(history, 6, 14);
    expect(tight.map((m) => m.content)).toEqual(["Turn 3", "Done 3"]);
  });

  it("batches GitHub workspace file reads via GraphQL to stay well under Worker subrequest limits", async () => {
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];

    // 60 editable files + .web-studio.json (would have taken 65+ REST calls previously)
    const treeItems = [
      { path: ".web-studio.json", type: "blob", sha: "aaaa0000", size: 120 },
      ...Array.from({ length: 60 }, (_, i) => ({
        path: `src/data/item-${i}.json`,
        type: "blob",
        sha: `bbbb${String(i).padStart(4, "0")}`,
        size: 64,
      })),
    ];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);

      if (url.endsWith("/git/ref/heads/main")) {
        return new Response(JSON.stringify({ object: { sha: "sha_main" } }), {
          status: 200,
        });
      }
      if (url.endsWith("/git/ref/heads/editor/draft")) {
        return new Response(JSON.stringify({ message: "Not Found" }), {
          status: 404,
        });
      }
      if (url.includes("/git/trees/sha_main?recursive=1")) {
        return new Response(JSON.stringify({ tree: treeItems }), {
          status: 200,
        });
      }
      if (url.endsWith("/git/blobs/aaaa0000")) {
        const manifestB64 = btoa(
          JSON.stringify({ version: 1, name: "Test Site", pages: [] })
        );
        return new Response(JSON.stringify({ content: manifestB64 }), {
          status: 200,
        });
      }
      if (url === "https://api.github.com/graphql") {
        const body = JSON.parse(String(init?.body || "{}"));
        expect(body.variables).toEqual({
          owner: "PowerOfM",
          repo: "escola-portguesa",
        });
        const repoData: Record<string, { text: string }> = {};
        for (let i = 0; i < 60; i++) {
          repoData[`f${i}`] = { text: JSON.stringify({ index: i }) };
        }
        return new Response(
          JSON.stringify({ data: { repository: repoData } }),
          { status: 200 }
        );
      }

      return new Response("Unexpected URL: " + url, { status: 500 });
    }) as any;

    try {
      const provider = new GitHubRepoProvider({ GITHUB_PAT: "ghp_test_token" });
      const snapshot = await provider.loadWorkspace({
        id: "s1",
        name: "Test Site",
        slug: "test-site",
        repoMode: "github",
        githubOwner: "PowerOfM",
        githubRepo: "escola-portguesa",
        githubInstallationId: "",
        prodBranch: "main",
        draftBranch: "editor/draft",
        liveUrl: "https://example.com",
        previewUrl: "",
        localPath: "",
        createdAt: new Date().toISOString(),
      });

      expect(Object.keys(snapshot.files)).toHaveLength(61);
      expect(snapshot.files["src/data/item-59.json"].content).toBe(
        JSON.stringify({ index: 59 })
      );
      // 2 refs + 1 tree + 1 manifest + 1 GraphQL batch = 5 total subrequests!
      expect(calls).toHaveLength(5);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("ImageListField helpers & directory-json image-list sync", () => {
  it("normalizes arrays, delimited strings, and empty values cleanly", () => {
    expect(
      normalizeImageListValue([" /assets/a.webp ", "", "/assets/b.webp"])
    ).toEqual(["/assets/a.webp", "/assets/b.webp"]);
    expect(
      normalizeImageListValue("/assets/a.webp, /assets/b.webp\n/assets/c.webp")
    ).toEqual(["/assets/a.webp", "/assets/b.webp", "/assets/c.webp"]);
    expect(normalizeImageListValue(null)).toEqual([]);
    expect(normalizeImageListValue(undefined)).toEqual([]);
    expect(normalizeImageListValue("")).toEqual([]);
  });

  it("appends unique image URLs without duplicating existing entries", () => {
    expect(
      appendUniqueImageUrls(
        ["/assets/a.webp", "/assets/b.webp"],
        ["/assets/b.webp", "/assets/c.webp", "  ", "/assets/c.webp"]
      )
    ).toEqual(["/assets/a.webp", "/assets/b.webp", "/assets/c.webp"]);
  });

  it("maps public URLs and preserves external/data URLs", () => {
    expect(publicUrlToRepoPath("/assets/images/a.webp")).toBe(
      "public/assets/images/a.webp"
    );
    expect(publicUrlToRepoPath("public/assets/images/a.webp")).toBe(
      "public/assets/images/a.webp"
    );
    expect(publicUrlToRepoPath("https://cdn.example.com/a.webp")).toBe(
      "https://cdn.example.com/a.webp"
    );
  });

  it("resolves preview_<field> for image-list fields in directory-json collections", () => {
    const payload = buildLiveCollectionSyncPayload(
      {
        "src/data/projects/01-house.json": {
          path: "src/data/projects/01-house.json",
          encoding: "utf-8",
          content: JSON.stringify({
            title: "Modern House",
            photos: ["/assets/images/one.webp", "/assets/images/two.webp"],
          }),
        },
      },
      { "public/assets/images/two.webp": "data:image/webp;base64,BBB" },
      "https://example.com",
      [
        {
          id: "projects",
          label: "Projects",
          type: "directory-json",
          directory: "src/data/projects",
          fields: [
            { name: "title", label: "Title", type: "text" },
            { name: "photos", label: "Photos", type: "image-list" },
          ],
        },
      ]
    );

    expect(payload.projects).toHaveLength(1);
    expect(payload.projects[0].preview_photos).toEqual([
      "https://example.com/assets/images/one.webp",
      "data:image/webp;base64,BBB",
    ]);
  });
});
