import type { ManifestCollection, VfsFile } from "../../shared/types";
import { renderMarkdownToHtml } from "./markdown";

export interface ParsedMarkdownDoc {
  frontmatter: Record<string, any>;
  body: string;
}

export function parseMarkdownWithFrontmatter(raw: string): ParsedMarkdownDoc {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: normalized };
  }
  const yamlBlock = match[1];
  const body = match[2].replace(/^\n/, "");
  const frontmatter: Record<string, any> = {};

  const unquote = (rawVal: string) => {
    const t = rawVal.trim();
    if (
      (t.startsWith('"') && t.endsWith('"')) ||
      (t.startsWith("'") && t.endsWith("'"))
    ) {
      return t.slice(1, -1).replace(/\\"/g, '"');
    }
    return t;
  };

  let currentArrayKey: string | null = null;

  for (const line of yamlBlock.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // YAML sequence item under the current array key: `  - "value"`
    if (currentArrayKey && /^-\s+/.test(trimmed)) {
      const itemVal = unquote(trimmed.replace(/^-\s+/, ""));
      if (!Array.isArray(frontmatter[currentArrayKey])) {
        frontmatter[currentArrayKey] = [];
      }
      frontmatter[currentArrayKey].push(itemVal);
      continue;
    }

    currentArrayKey = null;
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    let val = trimmed.slice(colon + 1).trim();

    if (val === "") {
      // May be followed by indented `- item` lines
      frontmatter[key] = "";
      currentArrayKey = key;
    } else if (val === "[]") {
      frontmatter[key] = [];
    } else if (val.startsWith("[") && val.endsWith("]")) {
      const inner = val.slice(1, -1).trim();
      frontmatter[key] = inner
        ? inner.split(",").map((part) => unquote(part))
        : [];
    } else if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      frontmatter[key] = unquote(val);
    } else if (val === "true") {
      frontmatter[key] = true;
    } else if (val === "false") {
      frontmatter[key] = false;
    } else if (!Number.isNaN(Number(val))) {
      frontmatter[key] = Number(val);
    } else {
      frontmatter[key] = val;
    }
  }

  return { frontmatter, body };
}

export function serializeMarkdownWithFrontmatter(
  doc: ParsedMarkdownDoc
): string {
  const entries = Object.entries(doc.frontmatter).filter(
    ([, v]) => v !== undefined
  );
  if (entries.length === 0) {
    return `${doc.body.trim()}\n`;
  }
  const yamlLines = entries.map(([k, v]) => {
    if (Array.isArray(v)) {
      if (v.length === 0) return `${k}: []`;
      const items = v
        .map((item) => `  - "${String(item ?? "").replace(/"/g, '\\"')}"`)
        .join("\n");
      return `${k}:\n${items}`;
    }
    if (typeof v === "boolean" || typeof v === "number") {
      return `${k}: ${v}`;
    }
    const escaped = String(v ?? "").replace(/"/g, '\\"');
    return `${k}: "${escaped}"`;
  });
  return `---\n${yamlLines.join("\n")}\n---\n\n${doc.body.replace(/^\n+/, "").trimEnd()}\n`;
}

export function getNestedValue(obj: any, dotPath: string): any {
  if (!dotPath) return obj;
  const parts = dotPath.split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur == null) return undefined;
    const idx = /^\d+$/.test(part) ? Number(part) : part;
    cur = cur[idx as any];
  }
  return cur;
}

export function setNestedValue(obj: any, dotPath: string, value: any): any {
  if (!dotPath) return value;
  const clone = Array.isArray(obj) ? [...obj] : { ...(obj ?? {}) };
  const parts = dotPath.split(".");
  let cur: any = clone;

  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    const nextPart = parts[i + 1];
    const key: any = /^\d+$/.test(part) ? Number(part) : part;
    const existing = cur[key];
    if (Array.isArray(existing)) {
      cur[key] = [...existing];
    } else if (existing && typeof existing === "object") {
      cur[key] = { ...existing };
    } else {
      cur[key] = /^\d+$/.test(nextPart) ? [] : {};
    }
    cur = cur[key];
  }

  const lastPart = parts[parts.length - 1];
  const lastKey: any = /^\d+$/.test(lastPart) ? Number(lastPart) : lastPart;
  cur[lastKey] = value;
  return clone;
}

export interface EditKeyTarget {
  filePath: string;
  propPath: string;
}

export function parseEditKey(editKey: string): EditKeyTarget {
  const idx = editKey.indexOf("#");
  if (idx === -1) {
    return { filePath: editKey.trim(), propPath: "" };
  }
  return {
    filePath: editKey.slice(0, idx).trim(),
    propPath: editKey.slice(idx + 1).trim(),
  };
}

export function readValueByEditKey(
  files: Record<string, VfsFile>,
  editKey: string
): any {
  const { filePath, propPath } = parseEditKey(editKey);
  const file = files[filePath];
  if (!file || file.deleted) return undefined;

  if (filePath.endsWith(".json")) {
    try {
      const json = JSON.parse(file.content);
      return getNestedValue(json, propPath);
    } catch {
      return undefined;
    }
  }

  if (filePath.endsWith(".md")) {
    const parsed = parseMarkdownWithFrontmatter(file.content);
    if (propPath === "body" || !propPath) return parsed.body;
    if (propPath.startsWith("frontmatter.")) {
      return getNestedValue(
        parsed.frontmatter,
        propPath.slice("frontmatter.".length)
      );
    }
    return parsed.frontmatter[propPath];
  }

  return file.content;
}

export function stringifyJsonPreservingStyle(
  value: any,
  existingText?: string
): string {
  const eol = existingText?.includes("\r\n") ? "\r\n" : "\n";
  const hasTrailingNewline = existingText ? /\r?\n$/.test(existingText) : true;

  let serialized = "";
  const isFlatObjectArray =
    Array.isArray(value) &&
    value.every(
      (item) =>
        item &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        Object.values(item).every((v) => v === null || typeof v !== "object")
    );

  let useCompactRowStyle = false;
  let rowIndent = "  ";

  if (isFlatObjectArray && existingText) {
    const lines = existingText.trim().split(/\r?\n/);
    if (
      lines.length >= 3 &&
      lines[0].trim() === "[" &&
      lines[lines.length - 1].trim() === "]"
    ) {
      const inner = lines.slice(1, -1).filter((l) => l.trim().length > 0);
      if (
        inner.length > 0 &&
        inner.every((l) => /^\s*\{.*\},?\s*$/.test(l))
      ) {
        useCompactRowStyle = true;
        const m = inner[0].match(/^(\s*)\{/);
        if (m) rowIndent = m[1];
      }
    }
  }

  if (useCompactRowStyle) {
    if (value.length === 0) {
      serialized = "[]";
    } else {
      const rows = (value as Array<Record<string, any>>).map((row) => {
        const pairs = Object.entries(row)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
        return `${rowIndent}{ ${pairs.join(", ")} }`;
      });
      serialized = `[\n${rows.join(",\n")}\n]`;
    }
  } else {
    serialized = JSON.stringify(value, null, 2);
  }

  if (eol === "\r\n") {
    serialized = serialized.replace(/\n/g, "\r\n");
  }
  return hasTrailingNewline ? `${serialized}${eol}` : serialized;
}

export function writeValueByEditKey(
  files: Record<string, VfsFile>,
  editKey: string,
  newValue: any
): Record<string, VfsFile> {
  const { filePath, propPath } = parseEditKey(editKey);
  const existing = files[filePath];
  if (!existing && !filePath.endsWith(".json") && !filePath.endsWith(".md")) {
    return files;
  }

  let updatedContent = "";
  if (filePath.endsWith(".json")) {
    let parsed: any = {};
    try {
      parsed = existing ? JSON.parse(existing.content) : {};
    } catch {
      parsed = {};
    }
    const nextJson = setNestedValue(parsed, propPath, newValue);
    updatedContent = stringifyJsonPreservingStyle(nextJson, existing?.content);
  } else if (filePath.endsWith(".md")) {
    const parsed = parseMarkdownWithFrontmatter(existing?.content || "");
    if (propPath === "body" || !propPath) {
      parsed.body = String(newValue ?? "");
    } else if (propPath.startsWith("frontmatter.")) {
      const fmKey = propPath.slice("frontmatter.".length);
      parsed.frontmatter = setNestedValue(parsed.frontmatter, fmKey, newValue);
    } else {
      parsed.frontmatter[propPath] = newValue;
    }
    updatedContent = serializeMarkdownWithFrontmatter(parsed);
  } else {
    updatedContent = String(newValue ?? "");
  }

  return {
    ...files,
    [filePath]: {
      path: filePath,
      encoding: "utf-8",
      content: updatedContent,
      sha: existing?.sha,
    },
  };
}

export function computeChangedFiles(
  baseFiles: Record<string, VfsFile>,
  workingFiles: Record<string, VfsFile>
): VfsFile[] {
  const allPaths = new Set([
    ...Object.keys(baseFiles),
    ...Object.keys(workingFiles),
  ]);
  const changed: VfsFile[] = [];

  for (const p of Array.from(allPaths).sort()) {
    const base = baseFiles[p];
    const cur = workingFiles[p];
    if (base && (!cur || cur.deleted)) {
      changed.push({
        path: p,
        encoding: "utf-8",
        content: "",
        deleted: true,
      });
    } else if (!base && cur && !cur.deleted) {
      changed.push(cur);
    } else if (
      base &&
      cur &&
      !cur.deleted &&
      (base.content !== cur.content || base.encoding !== cur.encoding)
    ) {
      changed.push(cur);
    }
  }

  return changed;
}

export interface BridgePatch {
  editKey: string;
  editType?: "text" | "html" | "markdown" | "image";
  value: string;
  renderedHtml?: string;
}

/**
 * Computes the ordered list of gallery repository paths ("public/assets/gallery/...")
 * using explicit order from src/data/gallery.json#images (with fallback for any newly dropped files).
 */
export function getOrderedGalleryRepoPaths(
  workingFiles: Record<string, VfsFile>,
  mediaPaths: string[],
  localImageDataUrls: Record<string, string>,
  galleryDir = "public/assets/gallery",
  orderFile = "src/data/gallery.json"
): string[] {
  const cleanDir = galleryDir.replace(/\/$/, "");
  const deletedSet = new Set(
    Object.values(workingFiles)
      .filter((f) => f.deleted)
      .map((f) => f.path)
  );

  const existingRepoPaths = Array.from(
    new Set([
      ...mediaPaths,
      ...Object.keys(localImageDataUrls),
      ...Object.values(workingFiles)
        .filter((f) => !f.deleted && f.path.startsWith(`${cleanDir}/`))
        .map((f) => f.path),
    ])
  )
    .filter((p) => p.startsWith(`${cleanDir}/`) && !deletedSet.has(p))
    .sort();

  const existingSet = new Set(existingRepoPaths);
  const configuredPublicUrls = readValueByEditKey(
    workingFiles,
    `${orderFile}#images`
  );

  if (!Array.isArray(configuredPublicUrls)) {
    return existingRepoPaths;
  }

  const ordered: string[] = [];
  const seen = new Set<string>();

  for (const pubUrl of configuredPublicUrls) {
    if (typeof pubUrl !== "string") continue;
    const repoPath = pubUrl.startsWith("public/")
      ? pubUrl
      : `public${pubUrl.startsWith("/") ? pubUrl : `/${pubUrl}`}`;
    if (existingSet.has(repoPath) && !seen.has(repoPath)) {
      ordered.push(repoPath);
      seen.add(repoPath);
    }
  }

  for (const p of existingRepoPaths) {
    if (!seen.has(p)) {
      ordered.push(p);
      seen.add(p);
    }
  }

  return ordered;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * Builds live collection payloads dynamically from `.web-studio.json` manifest collections
 * (with a fallback for legacy callers that don't pass collections).
 * Every `directory-markdown`, `directory-json`, and `json-array` collection is emitted
 * under `payload[collection.id]` so both custom renderers and the generic bridge fallback
 * immediately reflect edits, additions, deletions, and reordering in the preview iframe.
 */
export function buildLiveCollectionSyncPayload(
  workingFiles: Record<string, VfsFile>,
  localImageDataUrls: Record<string, string>,
  previewOrigin: string,
  collections?: ManifestCollection[]
): Record<string, any[]> {
  const cleanOrigin = (previewOrigin || "").replace(/\/$/, "");
  const resolveImage = (imgPath?: string) => {
    if (!imgPath || typeof imgPath !== "string") return "";
    if (/^(https?:|data:|blob:)/i.test(imgPath)) return imgPath;
    const repoPath = imgPath.startsWith("public/")
      ? imgPath
      : `public${imgPath.startsWith("/") ? imgPath : `/${imgPath}`}`;
    if (localImageDataUrls[repoPath]) return localImageDataUrls[repoPath];
    return cleanOrigin ? `${cleanOrigin}${imgPath}` : imgPath;
  };

  const effectiveCollections: ManifestCollection[] =
    collections && collections.length > 0
      ? collections
      : [
          {
            id: "teachers",
            label: "Teachers",
            type: "directory-markdown",
            directory: "src/data/teachers",
          },
          {
            id: "curriculum",
            label: "Curriculum",
            type: "directory-markdown",
            directory: "src/data/curriculum",
          },
          {
            id: "calendar",
            label: "Calendar",
            type: "json-array",
            file: "src/data/calendar.json",
          },
        ];

  const payload: Record<string, any[]> = {};

  for (const col of effectiveCollections) {
    if (col.type === "media-folder") continue;

    if (
      (col.type === "directory-markdown" || col.type === "directory-json") &&
      col.directory
    ) {
      const dirPrefix = col.directory.replace(/\/+$/, "") + "/";
      const imageFieldNames = new Set<string>(
        (col.fields || [])
          .filter((f) => f.type === "image" && typeof f.name === "string")
          .map((f) => f.name as string)
      );
      imageFieldNames.add("image");

      const imageListFieldNames = new Set<string>(
        (col.fields || [])
          .filter((f) => f.type === "image-list" && typeof f.name === "string")
          .map((f) => f.name as string)
      );

      const items = Object.values(workingFiles)
        .filter((f) => {
          if (f.deleted || !f.path.startsWith(dirPrefix)) return false;
          // Direct children of directory only
          const rel = f.path.slice(dirPrefix.length);
          if (rel.includes("/")) return false;
          if (col.type === "directory-json") return f.path.endsWith(".json");
          return f.path.endsWith(".md") || f.path.endsWith(".json");
        })
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((f) => {
          const filename = f.path.split("/").pop() || f.path;
          const slug = filename.replace(/\.(md|json)$/i, "");

          if (f.path.endsWith(".md")) {
            const parsed = parseMarkdownWithFrontmatter(f.content);
            const fm = parsed.frontmatter || {};
            const renderedHtml = renderMarkdownToHtml(parsed.body);
            const item: Record<string, any> = {
              ...fm,
              itemKey: f.path,
              filePath: f.path,
              slug,
              isMarkdown: true,
              body: parsed.body,
              renderedHtml,
              renderedBioHtml: renderedHtml,
            };
            for (const imgField of imageFieldNames) {
              if (typeof fm[imgField] === "string" && fm[imgField]) {
                const resolved = resolveImage(fm[imgField]);
                if (imgField === "image" || !item.previewImage) {
                  item.previewImage = resolved;
                }
                item[`preview_${imgField}`] = resolved;
              }
            }
            for (const listField of imageListFieldNames) {
              if (Array.isArray(fm[listField])) {
                item[`preview_${listField}`] = fm[listField].map((p: any) =>
                  typeof p === "string" ? resolveImage(p) : ""
                );
              }
            }
            return item;
          }

          let data: Record<string, any> = {};
          try {
            data = JSON.parse(f.content);
          } catch {
            data = {};
          }
          const item: Record<string, any> = {
            ...data,
            itemKey: f.path,
            filePath: f.path,
            slug,
            isMarkdown: false,
            renderedHtml: "",
            renderedBioHtml: "",
          };
          for (const imgField of imageFieldNames) {
            if (typeof data[imgField] === "string" && data[imgField]) {
              const resolved = resolveImage(data[imgField]);
              if (imgField === "image" || !item.previewImage) {
                item.previewImage = resolved;
              }
              item[`preview_${imgField}`] = resolved;
            }
          }
          for (const listField of imageListFieldNames) {
            if (Array.isArray(data[listField])) {
              item[`preview_${listField}`] = data[listField].map((p: any) =>
                typeof p === "string" ? resolveImage(p) : ""
              );
            }
          }
          return item;
        });

      payload[col.id] = items;
    } else if (col.type === "json-array" && col.file) {
      const arrFile = workingFiles[col.file];
      const rawItems: any[] = [];
      const monthGroups: Array<{ label: string; items: any[] }> = [];

      if (arrFile && !arrFile.deleted) {
        try {
          const parsed = JSON.parse(arrFile.content);
          if (Array.isArray(parsed)) {
            parsed.forEach((entry: any, index: number) => {
              const itemKey = `${col.file}#${index}`;
              const enriched =
                entry && typeof entry === "object"
                  ? { ...entry, index, itemKey }
                  : { value: entry, index, itemKey };
              rawItems.push(enriched);

              // Also build Month-YYYY grouped helper when entries carry ISO `date`
              if (entry && typeof entry.date === "string" && entry.date) {
                const d = new Date(`${entry.date}T12:00:00`);
                if (!Number.isNaN(d.getTime())) {
                  const label = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
                  let group = monthGroups.find((g) => g.label === label);
                  if (!group) {
                    group = { label, items: [] };
                    monthGroups.push(group);
                  }
                  group.items.push({
                    ...enriched,
                    day: d.getDate(),
                    school: Boolean(entry.school),
                    note: entry.note || "",
                    highlight: Boolean(entry.highlight),
                  });
                }
              }
            });
          }
        } catch {
          // ignore invalid JSON during editing
        }
      }

      payload[col.id] = rawItems;
      if (monthGroups.length > 0 || col.id === "calendar") {
        payload[`${col.id}Groups`] = monthGroups;
      }
    }
  }

  return payload;
}

/**
 * Generates instant DOM patches for all editables reported by the iframe
 * based on the current VFS state + any un-pushed uploaded image data URLs.
 */
export function buildIframePatches(
  workingFiles: Record<string, VfsFile>,
  editables: Array<{ editKey: string; editType: string }>,
  localImageDataUrls: Record<string, string>,
  siteConfig?: { EnrollmentYearVars?: { currentYear?: string; nextYear?: string } }
): BridgePatch[] {
  let currentYear = siteConfig?.EnrollmentYearVars?.currentYear;
  let nextYear = siteConfig?.EnrollmentYearVars?.nextYear;

  if (!currentYear && workingFiles["src/data/site.json"]) {
    try {
      const siteJson = JSON.parse(workingFiles["src/data/site.json"].content);
      currentYear = siteJson?.enrollment?.currentYear;
      nextYear = siteJson?.enrollment?.nextYear;
    } catch {
      // ignore
    }
  }

  const patches: BridgePatch[] = [];
  for (const item of editables) {
    const rawVal = readValueByEditKey(workingFiles, item.editKey);
    if (rawVal === undefined || rawVal === null) continue;

    let strVal = String(rawVal);
    if (currentYear) strVal = strVal.replaceAll("{currentYear}", currentYear);
    if (nextYear) strVal = strVal.replaceAll("{nextYear}", nextYear);

    if (item.editType === "image") {
      // Check if this public URL corresponds to an un-pushed uploaded image in VFS
      const repoImgPath = `public${strVal.startsWith("/") ? strVal : `/${strVal}`}`;
      const previewSrc = localImageDataUrls[repoImgPath] || strVal;
      patches.push({
        editKey: item.editKey,
        editType: "image",
        value: previewSrc,
      });
    } else if (item.editType === "markdown") {
      patches.push({
        editKey: item.editKey,
        editType: "markdown",
        value: strVal,
        renderedHtml: renderMarkdownToHtml(strVal),
      });
    } else {
      patches.push({
        editKey: item.editKey,
        editType: item.editType === "html" ? "html" : "text",
        value: strVal,
      });
    }
  }

  return patches;
}

/**
 * Simple unified line diff generator for Changed Files & AI Diff Review
 */
export interface DiffLine {
  type: "context" | "add" | "del";
  text: string;
}

export function buildSimpleLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText ? beforeText.replace(/\r\n/g, "\n").split("\n") : [];
  const b = afterText ? afterText.replace(/\r\n/g, "\n").split("\n") : [];

  // LCS matrix capped for fast UI rendering
  if (a.length * b.length > 250_000) {
    return [
      ...a.slice(0, 40).map((t) => ({ type: "del" as const, text: t })),
      ...b.slice(0, 40).map((t) => ({ type: "add" as const, text: t })),
    ];
  }

  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array(b.length + 1).fill(0)
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = 1 + dp[i + 1][j + 1];
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const raw: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      raw.push({ type: "context", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: "del", text: a[i++] });
    } else {
      raw.push({ type: "add", text: b[j++] });
    }
  }
  while (i < a.length) raw.push({ type: "del", text: a[i++] });
  while (j < b.length) raw.push({ type: "add", text: b[j++] });

  // Collapse long unchanged context blocks (>3 lines from changes)
  const keep = new Array(raw.length).fill(false);
  raw.forEach((line, idx) => {
    if (line.type !== "context") {
      for (
        let k = Math.max(0, idx - 2);
        k <= Math.min(raw.length - 1, idx + 2);
        k++
      ) {
        keep[k] = true;
      }
    }
  });

  const compact: DiffLine[] = [];
  let skipped = false;
  raw.forEach((line, idx) => {
    if (keep[idx]) {
      skipped = false;
      compact.push(line);
    } else if (!skipped) {
      skipped = true;
      compact.push({ type: "context", text: "···" });
    }
  });
  return compact;
}
