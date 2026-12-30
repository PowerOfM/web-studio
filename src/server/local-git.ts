/**
 * Local Filesystem + Git Repo Provider (Development & Local Testing ONLY)
 * Never imported by Cloudflare Pages functions/api/[[route]].ts.
 * Lets you test the full Draft -> Publish lifecycle directly against ../escola-portguesa locally!
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  isBinaryAssetPath,
  isPathEditable,
  normalizeRepoPath,
} from "../shared/paths";
import type {
  BranchStatus,
  SaveDraftRequest,
  SiteRecord,
  VfsFile,
  WebStudioManifest,
} from "../shared/types";
import {
  buildFallbackManifest,
  type RepoProvider,
  type RepoSnapshot,
} from "./github";

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, { cwd });
    return stdout.trim();
  } catch {
    return "";
  }
}

async function walkDir(dir: string, rootDir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (
      entry.name === ".git" ||
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".astro" ||
      entry.name === ".wrangler"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkDir(full, rootDir)));
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, "/");
      results.push(rel);
    }
  }
  return results;
}

export class LocalFsRepoProvider implements RepoProvider {
  constructor(private workspaceRoot: string) {}

  private resolveRoot(site: SiteRecord): string {
    const raw = site.localPath || "../escola-portguesa";
    return path.resolve(this.workspaceRoot, raw);
  }

  private async getStatus(site: SiteRecord, repoDir: string): Promise<BranchStatus> {
    const headSha = (await runGit(repoDir, ["rev-parse", "HEAD"])) || "local-head";
    const currentBranch =
      (await runGit(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"])) ||
      site.prodBranch;
    const dirty = await runGit(repoDir, ["status", "--porcelain"]);
    const dirtyCount = dirty ? dirty.split(/\r?\n/).filter(Boolean).length : 0;

    return {
      prodBranch: site.prodBranch,
      draftBranch: site.draftBranch,
      prodSha: headSha,
      draftSha: headSha,
      hasDraftBranch: currentBranch === site.draftBranch || dirtyCount > 0,
      aheadBy: dirtyCount,
      behindBy: 0,
      lastCommitMessage:
        (await runGit(repoDir, ["log", "-1", "--pretty=%s"])) ||
        "Local working tree",
      lastCommitAt:
        (await runGit(repoDir, ["log", "-1", "--pretty=%cI"])) ||
        new Date().toISOString(),
    };
  }

  async loadWorkspace(site: SiteRecord): Promise<RepoSnapshot> {
    const repoDir = this.resolveRoot(site);
    const allPaths = await walkDir(repoDir, repoDir);

    let manifest: WebStudioManifest = buildFallbackManifest(site.name);
    if (allPaths.includes(".web-studio.json")) {
      try {
        const raw = await fs.readFile(
          path.join(repoDir, ".web-studio.json"),
          "utf-8"
        );
        manifest = JSON.parse(raw);
      } catch {
        // fallback
      }
    }

    const mediaPaths = allPaths
      .filter((p) => isBinaryAssetPath(p) && p.startsWith("public/"))
      .sort();

    const files: Record<string, VfsFile> = {};
    for (const relPath of allPaths) {
      if (isBinaryAssetPath(relPath)) continue;
      if (!isPathEditable(relPath, manifest)) continue;
      const fullPath = path.join(repoDir, relPath);
      const stat = await fs.stat(fullPath);
      if (stat.size > 512_000) continue;
      const content = await fs.readFile(fullPath, "utf-8");
      files[relPath] = {
        path: relPath,
        encoding: "utf-8",
        content,
      };
    }

    const branchStatus = await this.getStatus(site, repoDir);
    return {
      manifest,
      branchStatus,
      files,
      mediaPaths,
    };
  }

  async saveDraft(
    site: SiteRecord,
    req: SaveDraftRequest
  ): Promise<BranchStatus> {
    const repoDir = this.resolveRoot(site);
    const snapshot = await this.loadWorkspace(site);

    for (const change of req.changes) {
      const norm = normalizeRepoPath(change.path);
      if (!isPathEditable(norm, snapshot.manifest)) {
        throw new Error(`Editing path "${norm}" is not permitted by site policy`);
      }
      const target = path.resolve(repoDir, norm);
      if (!target.startsWith(repoDir)) {
        throw new Error("Invalid path outside repository");
      }

      if (change.deleted) {
        await fs.rm(target, { force: true });
      } else {
        await fs.mkdir(path.dirname(target), { recursive: true });
        if (change.encoding === "base64") {
          await fs.writeFile(target, Buffer.from(change.content, "base64"));
        } else {
          await fs.writeFile(target, change.content, "utf-8");
        }
      }
    }

    return this.getStatus(site, repoDir);
  }

  async publishDraft(
    site: SiteRecord,
    message: string | undefined,
    author: { name: string; email: string }
  ): Promise<BranchStatus> {
    const repoDir = this.resolveRoot(site);
    const dirty = await runGit(repoDir, ["status", "--porcelain"]);
    if (dirty) {
      await runGit(repoDir, ["add", "-A"]);
      await runGit(repoDir, [
        "-c",
        `user.name=${author.name || "Web Studio"}`,
        "-c",
        `user.email=${author.email}`,
        "commit",
        "-m",
        message?.trim() || `Publish updates via Web Studio (${author.email})`,
      ]);
    }
    return this.getStatus(site, repoDir);
  }

  async discardDraft(site: SiteRecord): Promise<BranchStatus> {
    const repoDir = this.resolveRoot(site);
    await runGit(repoDir, ["checkout", "--", "."]);
    return this.getStatus(site, repoDir);
  }

  async syncDraftWithProd(site: SiteRecord): Promise<BranchStatus> {
    const repoDir = this.resolveRoot(site);
    return this.getStatus(site, repoDir);
  }
}
