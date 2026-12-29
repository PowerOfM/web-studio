import type { WebEditorManifest } from "./types";

const DEFAULT_PROTECTED = [
  "package.json",
  "package-lock.json",
  "bun.lock",
  "pnpm-lock.yaml",
  "yarn.lock",
  "wrangler.toml",
  "astro.config.mjs",
  "vite.config.ts",
  ".github/",
  ".git/",
  "node_modules/",
];

const DEFAULT_EDITABLE_PREFIXES = [
  "src/data/",
  "src/content/",
  "src/pages/",
  "src/components/",
  "src/layouts/",
  "public/assets/",
  ".web-editor.json",
];

export function normalizeRepoPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  const segments = cleaned.split("/");
  const safe: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      throw new Error(`Invalid path traversal in "${rawPath}"`);
    }
    safe.push(seg);
  }
  return safe.join("/");
}

export function isPathEditable(
  rawPath: string,
  manifest?: WebEditorManifest | null
): boolean {
  let path: string;
  try {
    path = normalizeRepoPath(rawPath);
  } catch {
    return false;
  }
  if (!path) return false;

  const protectedList = [
    ...DEFAULT_PROTECTED,
    ...(manifest?.permissions?.protectedPaths ?? []),
  ];

  for (const prot of protectedList) {
    const normProt = prot.replace(/^\/+/, "");
    if (normProt.endsWith("/")) {
      if (path.startsWith(normProt) || `${path}/` === normProt) return false;
    } else if (path === normProt) {
      return false;
    }
  }

  const allowedPrefixes =
    manifest?.permissions?.editablePrefixes ?? DEFAULT_EDITABLE_PREFIXES;

  return allowedPrefixes.some((prefix) => {
    const normPrefix = prefix.replace(/^\/+/, "");
    if (normPrefix.endsWith("/")) {
      return path.startsWith(normPrefix);
    }
    return path === normPrefix || path.startsWith(`${normPrefix}/`);
  });
}

export function isBinaryAssetPath(path: string): boolean {
  return /\.(png|jpe?g|webp|gif|avif|ico|pdf|woff2?|ttf|otf)$/i.test(path);
}
