import { isBinaryAssetPath, isPathEditable, normalizeRepoPath } from "../shared/paths";
import type {
  BranchStatus,
  SaveDraftRequest,
  SiteRecord,
  VfsFile,
  WebStudioManifest,
} from "../shared/types";
import { signGitHubAppJwt } from "./crypto-jwt";

export interface RepoSnapshot {
  manifest: WebStudioManifest;
  branchStatus: BranchStatus;
  files: Record<string, VfsFile>;
  mediaPaths: string[];
}

export interface RepoProvider {
  loadWorkspace(site: SiteRecord): Promise<RepoSnapshot>;
  saveDraft(
    site: SiteRecord,
    req: SaveDraftRequest,
    author: { name: string; email: string }
  ): Promise<BranchStatus>;
  publishDraft(
    site: SiteRecord,
    message: string | undefined,
    author: { name: string; email: string }
  ): Promise<BranchStatus>;
  discardDraft(site: SiteRecord): Promise<BranchStatus>;
  syncDraftWithProd(
    site: SiteRecord,
    author: { name: string; email: string }
  ): Promise<BranchStatus>;
}

export interface GitHubAuthEnv {
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_PAT?: string;
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

function encodeBranchPath(branch: string): string {
  return branch
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function buildFallbackManifest(siteName: string): WebStudioManifest {
  return {
    version: 1,
    name: siteName,
    pages: [{ label: "Home", path: "/" }],
    collections: [],
    media: {
      imagesDir: "public/assets/images",
      galleryDir: "public/assets/gallery",
      publicPrefix: "public",
      maxDimension: 1920,
      quality: 0.84,
    },
  };
}

export class GitHubRepoProvider implements RepoProvider {
  constructor(private env: GitHubAuthEnv) {}

  private async getToken(site: SiteRecord): Promise<string> {
    if (this.env.GITHUB_APP_ID && this.env.GITHUB_APP_PRIVATE_KEY) {
      const cacheKey = `${site.githubOwner}/${site.githubRepo}:${site.githubInstallationId || "auto"}`;
      const cached = tokenCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now() + 5 * 60_000) {
        return cached.token;
      }

      const appJwt = await signGitHubAppJwt(
        this.env.GITHUB_APP_ID,
        this.env.GITHUB_APP_PRIVATE_KEY
      );

      let installationId = site.githubInstallationId;
      if (!installationId) {
        const instRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(site.githubOwner)}/${encodeURIComponent(site.githubRepo)}/installation`,
          {
            headers: {
              Authorization: `Bearer ${appJwt}`,
              Accept: "application/vnd.github+json",
              "User-Agent": "web-studio-worker",
            },
          }
        );
        if (!instRes.ok) {
          const errText = await instRes.text();
          let ghMsg = "";
          try {
            ghMsg = (JSON.parse(errText) as { message?: string })?.message || "";
          } catch {
            ghMsg = errText.slice(0, 200);
          }
          if (instRes.status === 401) {
            throw new Error(
              `GitHub App authentication failed (401${ghMsg ? `: ${ghMsg}` : ""}). Check GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY.`
            );
          }
          throw new Error(
            `GitHub App is not installed on ${site.githubOwner}/${site.githubRepo} (${instRes.status}${ghMsg ? `: ${ghMsg}` : ""})`
          );
        }
        const instData = (await instRes.json()) as { id: number };
        installationId = String(instData.id);
      }

      const tokRes = await fetch(
        `https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${appJwt}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "web-studio-worker",
          },
        }
      );
      if (!tokRes.ok) {
        const txt = await tokRes.text();
        throw new Error(`Failed to mint GitHub installation token: ${txt}`);
      }
      const tokData = (await tokRes.json()) as {
        token: string;
        expires_at: string;
      };
      tokenCache.set(cacheKey, {
        token: tokData.token,
        expiresAt: new Date(tokData.expires_at).getTime(),
      });
      return tokData.token;
    }

    if (this.env.GITHUB_PAT) {
      return this.env.GITHUB_PAT;
    }

    throw new Error(
      "GitHub credentials not configured (set GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY, or GITHUB_PAT)"
    );
  }

  private async ghFetch<T = any>(
    site: SiteRecord,
    path: string,
    init?: RequestInit
  ): Promise<{ status: number; ok: boolean; data: T | null }> {
    const token = await this.getToken(site);
    const url = `https://api.github.com/repos/${encodeURIComponent(site.githubOwner)}/${encodeURIComponent(site.githubRepo)}${path}`;
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "web-studio-worker",
        ...(init?.headers ?? {}),
      },
    });
    if (res.status === 204) {
      return { status: 204, ok: true, data: null };
    }
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, ok: res.ok, data };
  }

  private async ghGraphQL<T = any>(
    site: SiteRecord,
    query: string,
    variables: Record<string, any>
  ): Promise<{ status: number; ok: boolean; data: T | null; errors?: any[] }> {
    const token = await this.getToken(site);
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "web-studio-worker",
      },
      body: JSON.stringify({ query, variables }),
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return {
      status: res.status,
      ok: res.ok && !parsed?.errors?.length,
      data: parsed?.data ?? null,
      errors: parsed?.errors,
    };
  }

  private async fetchManifestOnly(
    site: SiteRecord,
    ref: string
  ): Promise<WebStudioManifest> {
    const res = await this.ghFetch<{ content?: string }>(
      site,
      `/contents/.web-studio.json?ref=${encodeURIComponent(ref)}`
    );
    if (res.ok && res.data?.content) {
      try {
        return JSON.parse(decodeBase64Utf8(res.data.content));
      } catch {
        // fall through to fallback manifest
      }
    }
    return buildFallbackManifest(site.name);
  }

  private async fetchBlobsBatch(
    site: SiteRecord,
    entries: Array<{ path: string; sha: string }>
  ): Promise<Record<string, VfsFile>> {
    const files: Record<string, VfsFile> = {};
    const batchSize = 100;

    for (let i = 0; i < entries.length; i += batchSize) {
      const chunk = entries.slice(i, i + batchSize);
      const fields = chunk
        .map((entry, idx) => {
          const safeSha = entry.sha.replace(/[^a-fA-F0-9]/g, "");
          return `f${idx}: object(oid: "${safeSha}") { ... on Blob { text } }`;
        })
        .join("\n");

      const query = `query ($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    ${fields}
  }
}`;

      const gqlRes = await this.ghGraphQL<{
        repository?: Record<string, { text?: string | null } | null>;
      }>(site, query, {
        owner: site.githubOwner,
        repo: site.githubRepo,
      });

      if (!gqlRes.ok || !gqlRes.data?.repository) {
        const errDetail = gqlRes.errors?.[0]?.message || `HTTP ${gqlRes.status}`;
        throw new Error(`Failed to fetch repository files via GraphQL (${errDetail})`);
      }

      const repoObj = gqlRes.data.repository;
      chunk.forEach((entry, idx) => {
        const blob = repoObj[`f${idx}`];
        if (blob && typeof blob.text === "string") {
          files[entry.path] = {
            path: entry.path,
            encoding: "utf-8",
            content: blob.text,
            sha: entry.sha,
          };
        }
      });
    }

    return files;
  }

  async getBranchStatus(site: SiteRecord): Promise<BranchStatus> {
    const prodPath = encodeBranchPath(site.prodBranch);
    const draftPath = encodeBranchPath(site.draftBranch);

    const prodRef = await this.ghFetch<{ object: { sha: string } }>(
      site,
      `/git/ref/heads/${prodPath}`
    );
    if (!prodRef.ok || !prodRef.data) {
      throw new Error(
        `Production branch "${site.prodBranch}" not found on ${site.githubOwner}/${site.githubRepo}`
      );
    }
    const prodSha = prodRef.data.object.sha;

    const draftRef = await this.ghFetch<{ object: { sha: string } }>(
      site,
      `/git/ref/heads/${draftPath}`
    );

    if (!draftRef.ok || !draftRef.data) {
      return {
        prodBranch: site.prodBranch,
        draftBranch: site.draftBranch,
        prodSha,
        draftSha: prodSha,
        hasDraftBranch: false,
        aheadBy: 0,
        behindBy: 0,
      };
    }

    const draftSha = draftRef.data.object.sha;
    const cmp = await this.ghFetch<{
      ahead_by: number;
      behind_by: number;
      commits?: Array<{
        commit: { message: string; author?: { date?: string } };
      }>;
    }>(site, `/compare/${prodPath}...${draftPath}`);

    const commits = cmp.data?.commits ?? [];
    const lastCommit = commits.length > 0 ? commits[commits.length - 1] : null;

    return {
      prodBranch: site.prodBranch,
      draftBranch: site.draftBranch,
      prodSha,
      draftSha,
      hasDraftBranch: true,
      aheadBy: cmp.data?.ahead_by ?? 0,
      behindBy: cmp.data?.behind_by ?? 0,
      lastCommitMessage: lastCommit?.commit.message,
      lastCommitAt: lastCommit?.commit.author?.date,
    };
  }

  async loadWorkspace(site: SiteRecord): Promise<RepoSnapshot> {
    const branchStatus = await this.getBranchStatus(site);
    const targetSha = branchStatus.hasDraftBranch
      ? branchStatus.draftSha
      : branchStatus.prodSha;

    const treeRes = await this.ghFetch<{
      tree: Array<{ path: string; type: string; sha: string; size?: number }>;
    }>(site, `/git/trees/${targetSha}?recursive=1`);

    if (!treeRes.ok || !treeRes.data) {
      throw new Error(`Failed to fetch repository tree (${treeRes.status})`);
    }

    const allBlobs = treeRes.data.tree.filter((item) => item.type === "blob");

    // 1. Load .web-studio.json first if present so we apply its exact permissions
    const files: Record<string, VfsFile> = {};
    let manifest: WebStudioManifest = buildFallbackManifest(site.name);
    const manifestEntry = allBlobs.find((b) => b.path === ".web-studio.json");
    if (manifestEntry) {
      const mRes = await this.ghFetch<{ content: string }>(
        site,
        `/git/blobs/${manifestEntry.sha}`
      );
      if (mRes.ok && mRes.data?.content) {
        const decoded = decodeBase64Utf8(mRes.data.content);
        files[".web-studio.json"] = {
          path: ".web-studio.json",
          encoding: "utf-8",
          content: decoded,
          sha: manifestEntry.sha,
        };
        try {
          manifest = JSON.parse(decoded);
        } catch {
          // keep fallback manifest if malformed
        }
      }
    }

    // 2. Collect media paths without downloading heavy binary blobs
    const mediaPaths = allBlobs
      .filter((b) => isBinaryAssetPath(b.path) && b.path.startsWith("public/"))
      .map((b) => b.path)
      .sort();

    // 3. Batch-fetch all remaining editable text files via GitHub GraphQL (up to 100 files per request)
    const editableTextEntries = allBlobs.filter(
      (b) =>
        b.path !== ".web-studio.json" &&
        !isBinaryAssetPath(b.path) &&
        isPathEditable(b.path, manifest) &&
        (b.size ?? 0) < 512_000
    );

    if (editableTextEntries.length > 0) {
      const batchedFiles = await this.fetchBlobsBatch(site, editableTextEntries);
      Object.assign(files, batchedFiles);
    }

    return {
      manifest,
      branchStatus,
      files,
      mediaPaths,
    };
  }

  async saveDraft(
    site: SiteRecord,
    req: SaveDraftRequest,
    author: { name: string; email: string }
  ): Promise<BranchStatus> {
    if (!req.changes || req.changes.length === 0) {
      return this.getBranchStatus(site);
    }

    let status = await this.getBranchStatus(site);
    const draftPath = encodeBranchPath(site.draftBranch);
    const targetRef = status.hasDraftBranch ? status.draftSha : status.prodSha;

    // Load only .web-studio.json (1 subrequest) to enforce path security
    const manifest = await this.fetchManifestOnly(site, targetRef);

    for (const change of req.changes) {
      const norm = normalizeRepoPath(change.path);
      if (!isPathEditable(norm, manifest)) {
        throw new Error(`Editing path "${norm}" is not permitted by site policy`);
      }
    }

    // Create draft branch off prodSha if it doesn't exist yet
    if (!status.hasDraftBranch) {
      const createRef = await this.ghFetch(site, `/git/refs`, {
        method: "POST",
        body: JSON.stringify({
          ref: `refs/heads/${site.draftBranch}`,
          sha: status.prodSha,
        }),
      });
      if (!createRef.ok) {
        throw new Error(
          `Failed to create draft branch "${site.draftBranch}" (${createRef.status})`
        );
      }
      status = {
        ...status,
        hasDraftBranch: true,
        draftSha: status.prodSha,
      };
    }

    // Get base commit's tree SHA
    const baseCommit = await this.ghFetch<{ tree: { sha: string } }>(
      site,
      `/git/commits/${status.draftSha}`
    );
    if (!baseCommit.ok || !baseCommit.data) {
      throw new Error("Failed to read base commit on draft branch");
    }

    // Create blobs for added/updated files, or sha: null for deleted files
    const treeEntries = await Promise.all(
      req.changes.map(async (change) => {
        const normPath = normalizeRepoPath(change.path);
        if (change.deleted) {
          return {
            path: normPath,
            mode: "100644",
            type: "blob",
            sha: null,
          };
        }
        const blobRes = await this.ghFetch<{ sha: string }>(site, `/git/blobs`, {
          method: "POST",
          body: JSON.stringify({
            content: change.content,
            encoding: change.encoding === "base64" ? "base64" : "utf-8",
          }),
        });
        if (!blobRes.ok || !blobRes.data) {
          throw new Error(`Failed to create Git blob for "${normPath}"`);
        }
        return {
          path: normPath,
          mode: "100644",
          type: "blob",
          sha: blobRes.data.sha,
        };
      })
    );

    // Create atomic Git tree
    const newTree = await this.ghFetch<{ sha: string }>(site, `/git/trees`, {
      method: "POST",
      body: JSON.stringify({
        base_tree: baseCommit.data.tree.sha,
        tree: treeEntries,
      }),
    });
    if (!newTree.ok || !newTree.data) {
      throw new Error(`Failed to create Git tree (${newTree.status})`);
    }

    // Create single atomic commit
    const commitMsg =
      req.message?.trim() || `Save draft updates (${author.email})`;
    const newCommit = await this.ghFetch<{ sha: string }>(site, `/git/commits`, {
      method: "POST",
      body: JSON.stringify({
        message: commitMsg,
        tree: newTree.data.sha,
        parents: [status.draftSha],
        author: {
          name: author.name || author.email,
          email: author.email,
        },
      }),
    });
    if (!newCommit.ok || !newCommit.data) {
      throw new Error(`Failed to create draft commit (${newCommit.status})`);
    }

    // Advance draft branch ref
    const updateRef = await this.ghFetch(
      site,
      `/git/refs/heads/${draftPath}`,
      {
        method: "PATCH",
        body: JSON.stringify({ sha: newCommit.data.sha, force: false }),
      }
    );
    if (!updateRef.ok) {
      throw new Error(
        `Draft branch changed concurrently (${updateRef.status}). Please reload workspace.`
      );
    }

    return this.getBranchStatus(site);
  }

  async publishDraft(
    site: SiteRecord,
    message: string | undefined,
    author: { name: string; email: string }
  ): Promise<BranchStatus> {
    const status = await this.getBranchStatus(site);
    if (!status.hasDraftBranch || status.aheadBy === 0) {
      return status;
    }

    const prodPath = encodeBranchPath(site.prodBranch);
    const draftPath = encodeBranchPath(site.draftBranch);
    const publishMessage =
      message?.trim() || `Publish website updates by ${author.email}`;

    if (status.behindBy === 0) {
      // Clean single squash commit onto production branch!
      const draftCommit = await this.ghFetch<{ tree: { sha: string } }>(
        site,
        `/git/commits/${status.draftSha}`
      );
      if (!draftCommit.ok || !draftCommit.data) {
        throw new Error("Failed to read draft commit tree for publish");
      }
      const squashCommit = await this.ghFetch<{ sha: string }>(
        site,
        `/git/commits`,
        {
          method: "POST",
          body: JSON.stringify({
            message: publishMessage,
            tree: draftCommit.data.tree.sha,
            parents: [status.prodSha],
            author: {
              name: author.name || author.email,
              email: author.email,
            },
          }),
        }
      );
      if (!squashCommit.ok || !squashCommit.data) {
        throw new Error("Failed to create production publish commit");
      }
      const advanceProd = await this.ghFetch(
        site,
        `/git/refs/heads/${prodPath}`,
        {
          method: "PATCH",
          body: JSON.stringify({ sha: squashCommit.data.sha, force: false }),
        }
      );
      if (!advanceProd.ok) {
        throw new Error(
          `Production branch updated concurrently (${advanceProd.status}). Sync draft first.`
        );
      }
    } else {
      // Production moved ahead independently: use GitHub 3-way merge
      const mergeRes = await this.ghFetch(site, `/merges`, {
        method: "POST",
        body: JSON.stringify({
          base: site.prodBranch,
          head: site.draftBranch,
          commit_message: publishMessage,
        }),
      });
      if (mergeRes.status === 409) {
        throw new Error(
          "Conflict detected between draft and newer changes on main. Please sync or review."
        );
      }
      if (!mergeRes.ok) {
        throw new Error(`Failed to merge draft into ${site.prodBranch}`);
      }
    }

    // Delete draft branch so next edit session branches cleanly off latest main
    await this.ghFetch(site, `/git/refs/heads/${draftPath}`, {
      method: "DELETE",
    });

    return this.getBranchStatus(site);
  }

  async discardDraft(site: SiteRecord): Promise<BranchStatus> {
    const status = await this.getBranchStatus(site);
    if (!status.hasDraftBranch) return status;

    const draftPath = encodeBranchPath(site.draftBranch);
    await this.ghFetch(site, `/git/refs/heads/${draftPath}`, {
      method: "DELETE",
    });
    return this.getBranchStatus(site);
  }

  async syncDraftWithProd(
    site: SiteRecord,
    author: { name: string; email: string }
  ): Promise<BranchStatus> {
    const status = await this.getBranchStatus(site);
    if (!status.hasDraftBranch || status.behindBy === 0) return status;

    const mergeRes = await this.ghFetch(site, `/merges`, {
      method: "POST",
      body: JSON.stringify({
        base: site.draftBranch,
        head: site.prodBranch,
        commit_message: `Sync ${site.draftBranch} with latest ${site.prodBranch} (${author.email})`,
      }),
    });
    if (mergeRes.status === 409) {
      throw new Error(
        `Merge conflict while syncing ${site.prodBranch} into ${site.draftBranch}`
      );
    }
    if (!mergeRes.ok) {
      throw new Error(`Failed to sync draft branch (${mergeRes.status})`);
    }
    return this.getBranchStatus(site);
  }
}
