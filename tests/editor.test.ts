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
import { signSessionJwt, verifySessionJwt } from "../src/server/crypto-jwt";
import { createApiApp } from "../src/server/app";
import { MemoryEditorDatabase } from "../src/server/db";
import { LocalFsRepoProvider } from "../src/server/local-git";
import { runBrowserAiAgentTurn } from "../src/client/lib/ai-agent";
import { normalizePagePath } from "../src/client/components/VisualCanvas";

describe("Path security guardrails", () => {
  it("allows editable data, page, and asset paths and blocks protected files & traversal", () => {
    expect(normalizeRepoPath("/src/data/home.json")).toBe("src/data/home.json");
    expect(() => normalizeRepoPath("../secrets.txt")).toThrow();

    expect(isPathEditable("src/data/home.json")).toBe(true);
    expect(isPathEditable("src/pages/events/index.astro")).toBe(true);
    expect(isPathEditable("public/assets/gallery/photo.webp")).toBe(true);
    expect(isPathEditable(".web-editor.json")).toBe(true);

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
      "src/data/teachers/01-aurelia.json": {
        path: "src/data/teachers/01-aurelia.json",
        encoding: "utf-8",
        content: JSON.stringify({ name: "Aurélia", bio: ["Bio A"] }),
      },
      "src/data/teachers/02-rosa.json": {
        path: "src/data/teachers/02-rosa.json",
        encoding: "utf-8",
        content: JSON.stringify({ name: "Rosa", bio: ["Bio R"] }),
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
      LLM_DEFAULT_MODEL: "accounts/fireworks/models/deepseek-v3",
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
    expect(cookie).toContain("we_session=");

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
});
