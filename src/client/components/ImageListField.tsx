import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  RiCloseLine,
  RiImageAddLine,
  RiUpload2Line,
} from "@remixicon/react";
import { useMemo, useState } from "react";
import type { WebStudioManifest } from "../../shared/types";
import {
  compressImageInBrowser,
  type CompressedImageResult,
} from "../lib/image-optimizer";

/**
 * Normalizes any raw field value (array, comma/newline-delimited string, or empty)
 * into a clean array of trimmed non-empty image URL strings.
 */
export function normalizeImageListValue(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => String(v ?? "").trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[\n,]/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Appends new image URLs to an existing list while skipping URLs already present.
 */
export function appendUniqueImageUrls(
  existing: string[],
  additions: string[],
): string[] {
  const seen = new Set(existing);
  const next = [...existing];
  for (const url of additions) {
    const clean = url.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      next.push(clean);
    }
  }
  return next;
}

export function publicUrlToRepoPath(urlOrPath: string): string {
  if (/^(https?:|data:|blob:)/i.test(urlOrPath)) return urlOrPath;
  if (urlOrPath.startsWith("public/")) return urlOrPath;
  return `public${urlOrPath.startsWith("/") ? urlOrPath : `/${urlOrPath}`}`;
}

function repoPathToPublicUrl(repoPath: string): string {
  return repoPath.startsWith("public/")
    ? repoPath.slice("public".length)
    : `/${repoPath}`;
}

function SortableImageListTile({
  id,
  url,
  index,
  thumbSrc,
  onPreview,
  onRemove,
}: {
  id: string;
  url: string;
  index: number;
  thumbSrc: string;
  onPreview?: () => void;
  onRemove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: DndCSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    zIndex: isDragging ? 25 : undefined,
  };

  const fileName = url.split("/").pop() || url;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`sidebar-gallery-tile sortable-tile${isDragging ? " dragging" : ""}`}
      title={`#${index + 1} • ${fileName} (Drag to reorder, click to preview)`}
      onClick={() => onPreview?.()}
      {...attributes}
      {...listeners}
    >
      <img src={thumbSrc} alt={fileName} loading="lazy" draggable={false} />
      <span className="gallery-order-badge">{index + 1}</span>
      <button
        type="button"
        className="gallery-del-btn"
        title={`Remove ${fileName} from list`}
        aria-label={`Remove ${fileName} from list`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
      >
        <RiCloseLine />
      </button>
    </div>
  );
}

interface Props {
  value: unknown;
  onChange: (nextUrls: string[]) => void;
  targetDir: string;
  manifest: WebStudioManifest;
  existingMediaPaths: string[];
  localImageDataUrls: Record<string, string>;
  previewOrigin: string;
  onUploadImage: (repoPath: string, compressed: CompressedImageResult) => void;
  onBrowse: (
    targetDir: string,
    existingUrls: string[],
    onPickedMultiple: (pickedUrls: string[]) => void,
  ) => void;
  onPreviewImage?: (publicUrl: string) => void;
}

export function ImageListField({
  value,
  onChange,
  targetDir,
  manifest,
  existingMediaPaths,
  localImageDataUrls,
  previewOrigin,
  onUploadImage,
  onBrowse,
  onPreviewImage,
}: Props) {
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const items = useMemo(() => normalizeImageListValue(value), [value]);

  // Unique sortable IDs per slot so even duplicate URLs remain safely draggable
  const sortableItems = useMemo(
    () => items.map((url, idx) => ({ id: `${idx}::${url}`, url, idx })),
    [items],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function resolveThumbSrc(url: string): string {
    if (/^(https?:|data:|blob:)/i.test(url)) return url;
    const repoPath = publicUrlToRepoPath(url);
    if (localImageDataUrls[repoPath]) return localImageDataUrls[repoPath];
    const pub = url.startsWith("/") ? url : `/${url}`;
    if (previewOrigin) {
      return `${previewOrigin.replace(/\/$/, "")}${pub}`;
    }
    return `/__local_assets${pub}`;
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = sortableItems.findIndex((item) => item.id === active.id);
    const newIdx = sortableItems.findIndex((item) => item.id === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    onChange(arrayMove(items, oldIdx, newIdx));
  }

  async function handleDirectUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const cleanDir = targetDir.replace(/\/$/, "");
      const isGallery = cleanDir.includes("gallery");
      const usedPaths = new Set(existingMediaPaths);
      const addedUrls: string[] = [];
      let origTotal = 0;
      let compTotal = 0;

      for (const file of Array.from(files)) {
        const compressed = await compressImageInBrowser(file, {
          maxDimension: manifest.media?.maxDimension ?? 1920,
          quality: manifest.media?.quality ?? 0.84,
          preferFormat: isGallery ? "jpeg" : "webp",
        });
        origTotal += compressed.originalBytes;
        compTotal += compressed.compressedBytes;

        let fileName = compressed.fileName;
        let repoPath = `${cleanDir}/${fileName}`;
        if (usedPaths.has(repoPath)) {
          const dotIdx = fileName.lastIndexOf(".");
          const base = dotIdx !== -1 ? fileName.slice(0, dotIdx) : fileName;
          const ext = dotIdx !== -1 ? fileName.slice(dotIdx) : ".webp";
          fileName = `${base}-${Date.now().toString().slice(-4)}${ext}`;
          repoPath = `${cleanDir}/${fileName}`;
        }
        usedPaths.add(repoPath);

        onUploadImage(repoPath, { ...compressed, fileName });
        addedUrls.push(repoPathToPublicUrl(repoPath));
      }

      if (addedUrls.length > 0) {
        onChange(appendUniqueImageUrls(items, addedUrls));
        setStatusMsg(
          `Added ${addedUrls.length} ${addedUrls.length === 1 ? "photo" : "photos"} (${Math.round(origTotal / 1024)} KB → ${Math.round(compTotal / 1024)} KB)`,
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Image optimization failed");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="image-list-field">
      <div className="image-list-toolbar">
        <span className="muted tiny">
          {items.length} {items.length === 1 ? "photo" : "photos"}
          {items.length > 1 ? " • Drag to reorder" : ""}
        </span>
        <div className="image-list-actions">
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={() =>
              onBrowse(targetDir, items, (pickedUrls) => {
                if (pickedUrls.length > 0) {
                  onChange(appendUniqueImageUrls(items, pickedUrls));
                }
              })
            }
          >
            <RiImageAddLine />
            Browse
          </button>
          <label className="btn btn-primary btn-xs upload-btn">
            <RiUpload2Line />
            {uploading ? "Optimizing..." : "Upload"}
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                handleDirectUpload(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {errorMsg && <div className="banner banner-error small">{errorMsg}</div>}
      {statusMsg && (
        <div className="banner banner-success small">{statusMsg}</div>
      )}

      {items.length === 0 ? (
        <div className="image-list-empty muted tiny">
          No photos yet. Upload new photos or browse existing media to add them.
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={sortableItems.map((i) => i.id)}
            strategy={rectSortingStrategy}
          >
            <div className="sidebar-gallery-grid">
              {sortableItems.map((item) => (
                <SortableImageListTile
                  key={item.id}
                  id={item.id}
                  url={item.url}
                  index={item.idx}
                  thumbSrc={resolveThumbSrc(item.url)}
                  onPreview={
                    onPreviewImage
                      ? () => onPreviewImage(item.url)
                      : undefined
                  }
                  onRemove={() =>
                    onChange(items.filter((_, j) => j !== item.idx))
                  }
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}
