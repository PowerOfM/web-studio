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
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  RiAddLine,
  RiArrowDownSLine,
  RiArrowLeftDoubleLine,
  RiArrowRightLine,
  RiArrowRightSLine,
  RiCloseLine,
  RiCodeSSlashLine,
  RiDeleteBinLine,
  RiDraggable,
  RiExpandDiagonalLine,
  RiExternalLinkLine,
  RiFileCopyLine,
  RiUpload2Line,
} from "@remixicon/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ManifestCollection,
  ManifestField,
  ManifestSettingsGroup,
  VfsFile,
  WebStudioManifest,
} from "../../shared/types";
import {
  compressImageInBrowser,
  type CompressedImageResult,
} from "../lib/image-optimizer";
import {
  buildSimpleLineDiff,
  getOrderedGalleryRepoPaths,
  parseMarkdownWithFrontmatter,
  readValueByEditKey,
  serializeMarkdownWithFrontmatter,
  stringifyJsonPreservingStyle,
} from "../lib/vfs";
import { ImageListField, publicUrlToRepoPath } from "./ImageListField";
import { ObsidianMarkdownEditor } from "./ObsidianMarkdownEditor";
import { normalizePagePath } from "./VisualCanvas";

export type DrawerTab = "settings" | "collections" | "media" | "changes";

interface Props {
  onCollapse: () => void;
  activeTab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  manifest: WebStudioManifest;
  currentPagePath: string;
  workingFiles: Record<string, VfsFile>;
  baseFiles: Record<string, VfsFile>;
  changedFiles: VfsFile[];
  mediaPaths: string[];
  localImageDataUrls: Record<string, string>;
  previewOrigin: string;
  focusedCollectionId: string | null;
  focusedItemKey: string | null;
  focusNonce: number;
  onSelectCollection: (collectionId: string) => void;
  onSelectItemKey: (itemKey: string | null) => void;
  onNavigatePage: (pagePath: string) => void;
  onEditKey: (editKey: string, value: any) => void;
  onUpdateFile: (path: string, content: string) => void;
  onBatchMutateFiles: (
    writes: Array<{ path: string; content: string }>,
    deletes: string[],
  ) => void;
  onDeleteFile: (path: string) => void;
  onRevertFile: (path: string) => void;
  onUploadImage: (repoPath: string, compressed: CompressedImageResult) => void;
  isAdmin?: boolean;
  onOpenCodeFile?: (path: string) => void;
  onOpenImagePicker: (
    targetDir: string,
    currentVal: string,
    onPicked: (publicUrl: string) => void,
  ) => void;
  onOpenMultiImagePicker: (
    targetDir: string,
    existingVals: string[],
    onPickedMultiple: (publicUrls: string[]) => void,
  ) => void;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function stripNumericPrefix(fileName: string): string {
  return fileName.replace(/^\d+-/, "");
}

function SortableAccordionItem({
  id,
  index,
  title,
  isOpen,
  sortable,
  highlighted = false,
  onToggle,
  children,
}: {
  id: string;
  index: number;
  title: string;
  isOpen: boolean;
  sortable: boolean;
  highlighted?: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: !sortable });

  const style: React.CSSProperties = {
    transform: DndCSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.65 : 1,
    zIndex: isDragging ? 20 : undefined,
    position: "relative",
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-sidebar-item={id}
      className={`accordion-card${isDragging ? " dragging" : ""}${highlighted ? " highlighted" : ""}`}
    >
      <div className="accordion-header">
        {sortable && (
          <button
            type="button"
            className="drag-handle"
            title="Drag to reorder"
            aria-label="Drag to reorder"
            {...attributes}
            {...listeners}
          >
            <RiDraggable />
          </button>
        )}
        <div className="accordion-title-click" onClick={onToggle}>
          <span className="order-index">#{index + 1}</span>
          <strong>{title}</strong>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-xs icon-btn"
          onClick={onToggle}
          aria-label={isOpen ? "Collapse item" : "Expand item"}
        >
          {isOpen ? <RiArrowDownSLine /> : <RiArrowRightSLine />}
        </button>
      </div>
      {isOpen && <div className="accordion-body">{children}</div>}
    </div>
  );
}

function SortableGalleryTile({
  repoPath,
  index,
  thumbSrc,
  isHighlighted,
  onSelect,
  onDelete,
}: {
  repoPath: string;
  index: number;
  thumbSrc: string;
  isHighlighted: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: repoPath });

  const style: React.CSSProperties = {
    transform: DndCSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    zIndex: isDragging ? 25 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-sidebar-item={repoPath}
      className={`sidebar-gallery-tile sortable-tile${isHighlighted ? " highlighted" : ""}${isDragging ? " dragging" : ""}`}
      title={`#${index + 1} • ${repoPath.split("/").pop()} (Drag to reorder)`}
      onClick={onSelect}
      {...attributes}
      {...listeners}
    >
      <img src={thumbSrc} alt={repoPath} loading="lazy" draggable={false} />
      <span className="gallery-order-badge">{index + 1}</span>
      <button
        type="button"
        className="gallery-del-btn"
        title={`Remove ${repoPath.split("/").pop()}`}
        aria-label={`Remove ${repoPath.split("/").pop()}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      >
        <RiCloseLine />
      </button>
    </div>
  );
}

export function SidebarDrawer({
  onCollapse,
  activeTab,
  onTabChange,
  manifest,
  currentPagePath,
  workingFiles,
  baseFiles,
  changedFiles,
  mediaPaths,
  localImageDataUrls,
  previewOrigin,
  focusedCollectionId,
  focusedItemKey,
  focusNonce,
  onSelectCollection,
  onSelectItemKey,
  onNavigatePage,
  onEditKey,
  onUpdateFile,
  onBatchMutateFiles,
  onDeleteFile,
  onRevertFile,
  onUploadImage,
  isAdmin = false,
  onOpenCodeFile,
  onOpenImagePicker,
  onOpenMultiImagePicker,
}: Props) {
  const drawerBodyRef = useRef<HTMLDivElement>(null);
  const normPage = normalizePagePath(currentPagePath);
  const collections = manifest.collections ?? [];

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const pageMatchingCol = useMemo(
    () =>
      collections.find(
        (c) => c.pagePath && normalizePagePath(c.pagePath) === normPage,
      ),
    [collections, normPage],
  );

  const [expandedFile, setExpandedFile] = useState<string>("");
  const [mediaFolder, setMediaFolder] = useState<
    "all" | "images" | "gallery" | "other"
  >("all");
  const [mediaSearch, setMediaSearch] = useState("");
  const [selectedAsset, setSelectedAsset] = useState<string | null>(null);
  const [lightboxAsset, setLightboxAsset] = useState<string | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaBanner, setMediaBanner] = useState("");

  useEffect(() => {
    if (!lightboxAsset) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxAsset(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [lightboxAsset]);

  useEffect(() => {
    if (!focusedItemKey) return;
    setExpandedFile(focusedItemKey);
    if (focusedItemKey.startsWith("public/")) {
      setSelectedAsset(focusedItemKey);
    }

    const raf = requestAnimationFrame(() => {
      setTimeout(() => {
        const container = drawerBodyRef.current;
        if (!container) return;
        const el = container.querySelector(
          `[data-sidebar-item="${CSS.escape(focusedItemKey)}"]`,
        );
        if (el && "scrollIntoView" in el) {
          (el as HTMLElement).scrollIntoView({
            behavior: "smooth",
            block: "center",
          });
        }
      }, 40);
    });
    return () => cancelAnimationFrame(raf);
  }, [focusedItemKey, focusNonce, activeTab]);

  useEffect(() => {
    if (pageMatchingCol && !focusedCollectionId) {
      onSelectCollection(pageMatchingCol.id);
    }
  }, [pageMatchingCol, focusedCollectionId, onSelectCollection]);

  const activeCollection =
    collections.find((c) => c.id === focusedCollectionId) ||
    pageMatchingCol ||
    collections[0];

  const deletedSet = useMemo(
    () =>
      new Set(
        Object.values(workingFiles)
          .filter((f) => f.deleted)
          .map((f) => f.path),
      ),
    [workingFiles],
  );

  const allLiveMediaPaths = useMemo(
    () =>
      Array.from(new Set([...mediaPaths, ...Object.keys(localImageDataUrls)]))
        .filter((p) => !deletedSet.has(p))
        .sort(),
    [mediaPaths, localImageDataUrls, deletedSet],
  );

  function resolveThumbSrc(repoPath: string): string {
    if (/^(https?:|data:|blob:)/i.test(repoPath)) return repoPath;
    if (localImageDataUrls[repoPath]) return localImageDataUrls[repoPath];
    const pub = repoPath.startsWith("public/")
      ? repoPath.slice("public".length)
      : `/${repoPath}`;
    if (previewOrigin) {
      return `${previewOrigin.replace(/\/$/, "")}${pub}`;
    }
    return `/__local_assets${pub}`;
  }

  async function handleDirectPhotoUpload(
    files: FileList | null,
    targetDir: string,
    galleryOrderFile = "src/data/gallery.json",
  ) {
    if (!files || files.length === 0) return;
    setUploadingMedia(true);
    setMediaBanner("");
    try {
      const isGallery = targetDir.includes("gallery");
      let origTotal = 0;
      let compTotal = 0;

      const existingSet = new Set(allLiveMediaPaths);
      const addedGalleryPublicUrls: string[] = [];
      let lastRepoPath = "";

      for (const file of Array.from(files)) {
        const compressed = await compressImageInBrowser(file, {
          maxDimension: manifest.media?.maxDimension ?? 1920,
          quality: manifest.media?.quality ?? 0.84,
          preferFormat: isGallery ? "jpeg" : "webp",
        });
        origTotal += compressed.originalBytes;
        compTotal += compressed.compressedBytes;

        let fileName = compressed.fileName;
        let candidatePath = `${targetDir.replace(/\/$/, "")}/${fileName}`;
        if (existingSet.has(candidatePath)) {
          const dotIdx = fileName.lastIndexOf(".");
          const base = dotIdx !== -1 ? fileName.slice(0, dotIdx) : fileName;
          const ext = dotIdx !== -1 ? fileName.slice(dotIdx) : ".webp";
          fileName = `${base}-${Date.now().toString().slice(-4)}${ext}`;
          candidatePath = `${targetDir.replace(/\/$/, "")}/${fileName}`;
        }
        existingSet.add(candidatePath);

        onUploadImage(candidatePath, { ...compressed, fileName });
        lastRepoPath = candidatePath;
        if (isGallery) {
          addedGalleryPublicUrls.push(candidatePath.replace(/^public/, ""));
        }
      }

      if (isGallery && addedGalleryPublicUrls.length > 0) {
        const currentOrdered = getOrderedGalleryRepoPaths(
          workingFiles,
          mediaPaths,
          localImageDataUrls,
          targetDir,
          galleryOrderFile,
        ).map((p) => p.replace(/^public/, ""));
        const merged = Array.from(
          new Set([...currentOrdered, ...addedGalleryPublicUrls]),
        );
        onEditKey(`${galleryOrderFile}#images`, merged);
      }

      if (lastRepoPath) {
        setSelectedAsset(lastRepoPath);
        onSelectItemKey(lastRepoPath);
      }
      setMediaBanner(
        `Added ${files.length} photo(s) (${Math.round(origTotal / 1024)} KB → ${Math.round(compTotal / 1024)} KB)`,
      );
    } finally {
      setUploadingMedia(false);
    }
  }

  function deleteGalleryPhoto(
    repoPath: string,
    galleryDir = "public/assets/gallery",
    orderFile = "src/data/gallery.json",
  ) {
    const remainingPublicUrls = getOrderedGalleryRepoPaths(
      workingFiles,
      mediaPaths,
      localImageDataUrls,
      galleryDir,
      orderFile,
    )
      .filter((p) => p !== repoPath)
      .map((p) => p.replace(/^public/, ""));
    onDeleteFile(repoPath);
    onEditKey(`${orderFile}#images`, remainingPublicUrls);
  }

  function renderFieldInput(
    field: ManifestField,
    val: any,
    onChange: (nextVal: any) => void,
  ) {
    if (field.type === "select") {
      return (
        <select
          className="input input-sm"
          value={String(val ?? "")}
          onChange={(e) => onChange(e.target.value)}
        >
          {(field.options ?? []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }
    if (field.type === "boolean") {
      return (
        <input
          type="checkbox"
          checked={Boolean(val)}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    }
    if (field.type === "image") {
      const targetDir =
        field.directory || manifest.media?.imagesDir || "public/assets/images";
      return (
        <div className="field-row">
          <input
            className="input input-sm"
            value={String(val ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              onOpenImagePicker(targetDir, String(val ?? ""), (picked) =>
                onChange(picked),
              )
            }
          >
            Browse
          </button>
        </div>
      );
    }
    if (field.type === "image-list") {
      const targetDir =
        field.directory || manifest.media?.imagesDir || "public/assets/images";
      return (
        <ImageListField
          value={val}
          onChange={(nextUrls) => onChange(nextUrls)}
          targetDir={targetDir}
          manifest={manifest}
          existingMediaPaths={allLiveMediaPaths}
          localImageDataUrls={localImageDataUrls}
          previewOrigin={previewOrigin}
          onUploadImage={onUploadImage}
          onBrowse={onOpenMultiImagePicker}
          onPreviewImage={(publicUrl) =>
            setLightboxAsset(publicUrlToRepoPath(publicUrl))
          }
        />
      );
    }
    if (field.type === "string-array") {
      const arr: string[] = Array.isArray(val) ? val : [];
      return (
        <div className="stack-xs">
          {arr.map((item, idx) => (
            <div key={idx} className="array-item-row">
              <textarea
                className="input input-sm"
                rows={2}
                value={item}
                onChange={(e) => {
                  const next = [...arr];
                  next[idx] = e.target.value;
                  onChange(next);
                }}
              />
              <button
                type="button"
                className="btn btn-ghost btn-xs icon-btn"
                onClick={() => onChange(arr.filter((_, j) => j !== idx))}
                aria-label="Remove paragraph"
              >
                <RiCloseLine />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={() => onChange([...arr, ""])}
          >
            <RiAddLine />
            Add Paragraph
          </button>
        </div>
      );
    }
    if (field.type === "markdown") {
      return (
        <ObsidianMarkdownEditor
          value={String(val ?? "")}
          onChange={(nextMd) => onChange(nextMd)}
          minHeight={220}
        />
      );
    }
    if (field.type === "textarea") {
      return (
        <textarea
          className="input input-sm"
          rows={4}
          value={String(val ?? "")}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    }
    return (
      <input
        type={field.type === "date" ? "date" : "text"}
        className="input input-sm"
        value={String(val ?? "")}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  function renderDirectoryCollection(col: ManifestCollection) {
    const dir = (col.directory || "").replace(/\/$/, "");
    const ext =
      col.extension || (col.type === "directory-markdown" ? ".md" : ".json");
    const entries = Object.values(workingFiles)
      .filter(
        (f) =>
          !f.deleted && f.path.startsWith(`${dir}/`) && f.path.endsWith(ext),
      )
      .sort((a, b) => a.path.localeCompare(b.path));

    function handleDragEnd(event: DragEndEvent) {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIdx = entries.findIndex((e) => e.path === active.id);
      const newIdx = entries.findIndex((e) => e.path === over.id);
      if (oldIdx === -1 || newIdx === -1) return;

      const reordered = arrayMove(entries, oldIdx, newIdx);
      const writes: Array<{ path: string; content: string }> = [];
      const deletes: string[] = [];
      const newPaths = new Set<string>();
      let nextExpanded = expandedFile;

      reordered.forEach((entry, i) => {
        const oldName = entry.path.split("/").pop()!;
        const baseName = stripNumericPrefix(oldName);
        const prefix = String(i + 1).padStart(2, "0");
        const nextPath = `${dir}/${prefix}-${baseName}`;
        newPaths.add(nextPath);
        writes.push({ path: nextPath, content: entry.content });
        if (expandedFile === entry.path) {
          nextExpanded = nextPath;
        }
      });

      entries.forEach((entry) => {
        if (!newPaths.has(entry.path)) {
          deletes.push(entry.path);
        }
      });

      onBatchMutateFiles(writes, deletes);
      if (nextExpanded !== expandedFile) {
        setExpandedFile(nextExpanded);
      }
    }

    function handleCreateItem() {
      const nextNum = String(entries.length + 1).padStart(2, "0");
      const titlePrompt = prompt(`Enter title/name for new ${col.label} item:`);
      if (!titlePrompt) return;
      const slug = slugify(titlePrompt) || `item-${Date.now()}`;
      const fileName = col.orderedByPrefix
        ? `${nextNum}-${slug}${ext}`
        : `${slug}${ext}`;
      const fullPath = `${dir}/${fileName}`;

      if (col.type === "directory-markdown") {
        const fm: Record<string, any> = {};
        for (const f of col.fields ?? []) {
          if (f.name && f.name !== "body") {
            if (f.name === col.titleField) fm[f.name] = titlePrompt;
            else if (f.type === "image-list" || f.type === "string-array")
              fm[f.name] = [];
            else if (f.type === "boolean") fm[f.name] = false;
            else fm[f.name] = "";
          }
        }
        onUpdateFile(
          fullPath,
          serializeMarkdownWithFrontmatter({
            frontmatter: fm,
            body: "Write content here...",
          }),
        );
      } else {
        const obj: Record<string, any> = {};
        for (const f of col.fields ?? []) {
          if (!f.name) continue;
          if (f.name === col.titleField) obj[f.name] = titlePrompt;
          else if (f.type === "string-array") obj[f.name] = [""];
          else if (f.type === "image-list") obj[f.name] = [];
          else if (f.type === "boolean") obj[f.name] = false;
          else obj[f.name] = "";
        }
        onUpdateFile(fullPath, `${JSON.stringify(obj, null, 2)}\n`);
      }
      setExpandedFile(fullPath);
    }

    return (
      <div className="stack-sm">
        <div className="list-row">
          <span className="muted small">{entries.length} items</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleCreateItem}
          >
            <RiAddLine />
            Add {col.label.replace(/s$/, "")}
          </button>
        </div>

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={entries.map((e) => e.path)}
            strategy={verticalListSortingStrategy}
          >
            <div className="stack-sm">
              {entries.map((file, idx) => {
                const isMd = col.type === "directory-markdown";
                let dataObj: Record<string, any> = {};
                if (isMd) {
                  const parsed = parseMarkdownWithFrontmatter(file.content);
                  dataObj = { ...parsed.frontmatter, body: parsed.body };
                } else {
                  try {
                    dataObj = JSON.parse(file.content);
                  } catch {
                    dataObj = {};
                  }
                }

                const title = String(
                  (col.titleField && dataObj[col.titleField]) ||
                    file.path.split("/").pop(),
                );
                const isOpenItem = expandedFile === file.path;

                return (
                  <SortableAccordionItem
                    key={file.path}
                    id={file.path}
                    index={idx}
                    title={title}
                    isOpen={isOpenItem}
                    sortable={Boolean(col.orderedByPrefix)}
                    onToggle={() =>
                      setExpandedFile(isOpenItem ? "" : file.path)
                    }
                  >
                    {(col.fields ?? []).map((field) => {
                      const fname = field.name!;
                      return (
                        <div key={fname} className="field">
                          <span className="field-label">{field.label}</span>
                          {renderFieldInput(
                            field,
                            dataObj[fname],
                            (nextVal) => {
                              if (isMd) {
                                const key =
                                  fname === "body"
                                    ? `${file.path}#body`
                                    : `${file.path}#frontmatter.${fname}`;
                                onEditKey(key, nextVal);
                              } else {
                                onEditKey(`${file.path}#${fname}`, nextVal);
                              }
                            },
                          )}
                        </div>
                      );
                    })}
                    <div className="field-row" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="btn btn-danger btn-xs"
                        onClick={() => {
                          if (confirm(`Delete "${title}"?`)) {
                            onDeleteFile(file.path);
                          }
                        }}
                      >
                        <RiDeleteBinLine />
                        Delete Item
                      </button>
                    </div>
                  </SortableAccordionItem>
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    );
  }

  function renderJsonArrayCollection(col: ManifestCollection) {
    const filePath = col.file!;
    const raw = workingFiles[filePath]?.content || "[]";
    let items: any[] = [];
    try {
      items = JSON.parse(raw);
    } catch {
      items = [];
    }

    const isDateSorted =
      col.titleField === "date" &&
      (col.fields ?? []).some((f) => f.name === "date" && f.type === "date");
    const isSortable = !isDateSorted;
    const itemIds = items.map((_, idx) => `${filePath}#${idx}`);

    function saveArray(nextItems: any[], autoSortByDate = false) {
      const finalItems = autoSortByDate
        ? [...nextItems].sort((a, b) =>
            String(a.date || "9999").localeCompare(String(b.date || "9999")),
          )
        : nextItems;
      onUpdateFile(filePath, stringifyJsonPreservingStyle(finalItems, raw));
    }

    function handleDragEnd(event: DragEndEvent) {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIdx = itemIds.indexOf(String(active.id));
      const newIdx = itemIds.indexOf(String(over.id));
      if (oldIdx === -1 || newIdx === -1) return;

      const reordered = arrayMove(items, oldIdx, newIdx);
      saveArray(reordered, false);

      if (expandedFile === `${filePath}#${oldIdx}`) {
        setExpandedFile(`${filePath}#${newIdx}`);
      } else if (expandedFile.startsWith(`${filePath}#`)) {
        const expIdx = Number(expandedFile.slice(filePath.length + 1));
        if (!Number.isNaN(expIdx)) {
          if (oldIdx < expIdx && expIdx <= newIdx) {
            setExpandedFile(`${filePath}#${expIdx - 1}`);
          } else if (newIdx <= expIdx && expIdx < oldIdx) {
            setExpandedFile(`${filePath}#${expIdx + 1}`);
          }
        }
      }
    }

    function handleAddItem() {
      const blank: Record<string, any> = {};
      for (const f of col.fields ?? []) {
        if (!f.name) continue;
        if (f.type === "boolean") {
          if (f.name === "school") blank[f.name] = true;
        } else if (f.type === "string-array" || f.type === "image-list") {
          blank[f.name] = [];
        } else if (f.type === "select" && f.options?.length) {
          blank[f.name] = f.options[0];
        } else if (f.required) {
          blank[f.name] = "";
        }
      }
      if (isDateSorted) {
        saveArray([blank, ...items], false);
        setExpandedFile(`${filePath}#0`);
      } else {
        const nextIdx = items.length;
        saveArray([...items, blank], false);
        setExpandedFile(`${filePath}#${nextIdx}`);
      }
    }

    return (
      <div className="stack-sm">
        <div className="list-row">
          <span className="muted small">
            {items.length} {isDateSorted ? "dates" : "items"}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleAddItem}
          >
            <RiAddLine />
            {isDateSorted
              ? "Add Date"
              : `Add ${col.label.replace(/s$/, "")}`}
          </button>
        </div>

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={itemIds}
            strategy={verticalListSortingStrategy}
          >
            <div className="stack-sm">
              {items.map((item, idx) => {
                const rowKey = `${filePath}#${idx}`;
                const isOpenItem = expandedFile === rowKey;
                const isHighlighted = focusedItemKey === rowKey;
                const rawTitle =
                  (col.titleField && item?.[col.titleField]) || "";
                const title = String(rawTitle || `Item #${idx + 1}`);

                return (
                  <SortableAccordionItem
                    key={rowKey}
                    id={rowKey}
                    index={idx}
                    title={title}
                    isOpen={isOpenItem}
                    sortable={isSortable}
                    highlighted={isHighlighted}
                    onToggle={() => setExpandedFile(isOpenItem ? "" : rowKey)}
                  >
                    {(col.fields ?? []).map((f) => {
                      const fname = f.name!;
                      const isBoolean = f.type === "boolean";
                      const Wrapper = isBoolean ? "label" : "div";
                      return (
                        <Wrapper
                          key={fname}
                          className={isBoolean ? "checkbox-row" : "field"}
                        >
                          <span className="field-label">{f.label}</span>
                          {renderFieldInput(f, item[fname], (nextVal) => {
                            const next = [...items];
                            const updatedRow = { ...next[idx] };
                            const othersUseExplicitDefault = items.some(
                              (other, j) =>
                                j !== idx && other[fname] === nextVal,
                            );
                            if (
                              !f.required &&
                              (nextVal === "" || nextVal === false) &&
                              !othersUseExplicitDefault
                            ) {
                              delete updatedRow[fname];
                            } else {
                              updatedRow[fname] = nextVal;
                            }
                            next[idx] = updatedRow;
                            saveArray(
                              next,
                              isDateSorted &&
                                fname === "date" &&
                                Boolean(nextVal),
                            );
                          })}
                        </Wrapper>
                      );
                    })}
                    <div className="field-row" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="btn btn-danger btn-xs"
                        onClick={() => {
                          if (confirm(`Delete "${title}"?`)) {
                            saveArray(items.filter((_, j) => j !== idx));
                            if (expandedFile === rowKey) {
                              setExpandedFile("");
                            }
                          }
                        }}
                      >
                        <RiDeleteBinLine />
                        Delete Item
                      </button>
                    </div>
                  </SortableAccordionItem>
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    );
  }

  function renderGalleryCollection(col: ManifestCollection) {
    const dir = (col.directory || "public/assets/gallery").replace(/\/$/, "");
    const orderFile = col.file || "src/data/gallery.json";
    const galleryPaths = getOrderedGalleryRepoPaths(
      workingFiles,
      mediaPaths,
      localImageDataUrls,
      dir,
      orderFile,
    );

    function handleGalleryDragEnd(event: DragEndEvent) {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const oldIdx = galleryPaths.indexOf(String(active.id));
      const newIdx = galleryPaths.indexOf(String(over.id));
      if (oldIdx === -1 || newIdx === -1) return;

      const reordered = arrayMove(galleryPaths, oldIdx, newIdx);
      const publicUrls = reordered.map((p) => p.replace(/^public/, ""));
      onEditKey(`${orderFile}#images`, publicUrls);
    }

    return (
      <div className="stack-sm">
        <div className="list-row">
          <span className="muted small">
            {galleryPaths.length} photos • Drag tiles
          </span>
          <label className="btn btn-primary btn-sm upload-btn">
            <RiUpload2Line />
            {uploadingMedia ? "Optimizing..." : "Upload"}
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) =>
                handleDirectPhotoUpload(e.target.files, dir, orderFile)
              }
            />
          </label>
        </div>

        {mediaBanner && (
          <div className="banner banner-success small">{mediaBanner}</div>
        )}

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleGalleryDragEnd}
        >
          <SortableContext items={galleryPaths} strategy={rectSortingStrategy}>
            <div className="sidebar-gallery-grid">
              {galleryPaths.map((p, idx) => (
                <SortableGalleryTile
                  key={p}
                  repoPath={p}
                  index={idx}
                  thumbSrc={resolveThumbSrc(p)}
                  isHighlighted={focusedItemKey === p}
                  onSelect={() => onSelectItemKey(p)}
                  onDelete={() => {
                    if (confirm(`Remove photo ${p.split("/").pop()}?`)) {
                      deleteGalleryPhoto(p, dir, orderFile);
                    }
                  }}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    );
  }

  const settingsGroups: ManifestSettingsGroup[] = useMemo(() => {
    if (!manifest.globals) return [];
    if (manifest.globals.groups && manifest.globals.groups.length > 0) {
      return manifest.globals.groups;
    }
    return [
      {
        label: manifest.globals.label || "Global Settings",
        fields: manifest.globals.fields ?? [],
      },
    ];
  }, [manifest.globals]);

  const filteredMedia = useMemo(() => {
    return allLiveMediaPaths.filter((p) => {
      if (mediaFolder === "images" && !p.startsWith("public/assets/images/"))
        return false;
      if (mediaFolder === "gallery" && !p.startsWith("public/assets/gallery/"))
        return false;
      if (
        mediaFolder === "other" &&
        (p.startsWith("public/assets/images/") ||
          p.startsWith("public/assets/gallery/"))
      ) {
        return false;
      }
      if (mediaSearch && !p.toLowerCase().includes(mediaSearch.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [allLiveMediaPaths, mediaFolder, mediaSearch]);

  const selectedAssetRefs = useMemo(() => {
    if (!selectedAsset) return [];
    const pubPath = selectedAsset.replace(/^public/, "");
    const refs: string[] = [];
    for (const [fpath, vf] of Object.entries(workingFiles)) {
      if (vf.deleted || vf.encoding === "base64") continue;
      if (vf.content.includes(pubPath)) refs.push(fpath);
    }
    return refs;
  }, [selectedAsset, workingFiles]);

  return (
    <>
      <div className="panel-header">
        <strong>Site Panel</strong>
        <button
          type="button"
          className="btn btn-ghost btn-xs icon-btn"
          onClick={onCollapse}
          title="Collapse Site Panel"
          aria-label="Collapse Site Panel"
        >
          <RiArrowLeftDoubleLine />
        </button>
      </div>

      <div className="drawer-tabs drawer-tabs-4">
        <button
          className={activeTab === "settings" ? "active" : ""}
          onClick={() => onTabChange("settings")}
          data-tutorial="site-settings-tab"
        >
          Settings
        </button>
        <button
          className={activeTab === "collections" ? "active" : ""}
          onClick={() => onTabChange("collections")}
          data-tutorial="site-lists-tab"
        >
          Lists
        </button>
        <button
          className={activeTab === "media" ? "active" : ""}
          onClick={() => onTabChange("media")}
        >
          Media
        </button>
        <button
          className={activeTab === "changes" ? "active" : ""}
          onClick={() => onTabChange("changes")}
        >
          Changes ({changedFiles.length})
        </button>
      </div>

      <div
        ref={drawerBodyRef}
        className={`drawer-body${activeTab === "media" ? " drawer-body--media" : ""}`}
      >
        {activeTab === "settings" && (
          <div className="stack-md">
            <div className="muted">
              Click directly on any heading, paragraph, price, or image in the
              preview to edit inline. Dynamic collections (such as lists of
              special text or photo galleries) can be controlled in the{" "}
              <em>Lists</em> tab. Use the options below to configure site-wide
              settings.
            </div>

            {manifest.globals &&
              settingsGroups.map((group) => (
                <section key={group.label} className="settings-group-card">
                  <h4>{group.label}</h4>
                  {group.description && (
                    <p className="muted tiny" style={{ margin: "0 0 10px" }}>
                      {group.description}
                    </p>
                  )}
                  <div className="stack-xs">
                    {group.fields.map((field) => {
                      const editKey = `${manifest.globals!.file}#${field.path}`;
                      const curVal = readValueByEditKey(workingFiles, editKey);
                      const isBoolean = field.type === "boolean";
                      const Wrapper = isBoolean ? "label" : "div";
                      return (
                        <Wrapper key={editKey} className="field">
                          <span className="field-label">{field.label}</span>
                          {renderFieldInput(field, curVal, (nextVal) =>
                            onEditKey(editKey, nextVal),
                          )}
                        </Wrapper>
                      );
                    })}
                  </div>
                </section>
              ))}
          </div>
        )}

        {activeTab === "collections" && (
          <div className="stack-sm">
            <div className="muted">
              Lists are dynamic collections that can affect multiple pages
              throughout the website and act as a mini database. Editing the
              content here or in one page affects all pages that use the same
              data. Use the actions below to <em>add</em>, <em>remove</em>, or{" "}
              <em>drag-and-drop</em> to reorder the items.
            </div>

            {collections.length > 0 && (
              <div className="collection-pills">
                {collections.map((c) => {
                  const isOnPage =
                    c.pagePath && normalizePagePath(c.pagePath) === normPage;
                  const isActive = activeCollection?.id === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`collection-pill${isActive ? " active" : ""}`}
                      onClick={() => onSelectCollection(c.id)}
                    >
                      <span>{c.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeCollection && (
              <>
                <div className="sort-info-box">
                  {activeCollection.sortDescription && (
                    <div className="muted tiny">
                      {activeCollection.sortDescription}
                    </div>
                  )}

                  {activeCollection.pagePath &&
                    normalizePagePath(activeCollection.pagePath) !==
                      normPage && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() =>
                          onNavigatePage(activeCollection.pagePath!)
                        }
                      >
                        Go to page
                        <RiArrowRightLine />
                      </button>
                    )}
                </div>

                {(activeCollection.type === "directory-json" ||
                  activeCollection.type === "directory-markdown") &&
                  renderDirectoryCollection(activeCollection)}

                {activeCollection.type === "json-array" &&
                  renderJsonArrayCollection(activeCollection)}

                {activeCollection.type === "media-folder" &&
                  renderGalleryCollection(activeCollection)}
              </>
            )}
          </div>
        )}

        {activeTab === "media" && (
          <div className="media-tab-layout">
            <div className="media-pinned-top">
              <div className="list-row" style={{ padding: 0 }}>
                <strong>Photos &amp; Assets ({filteredMedia.length})</strong>
                <label className="btn btn-primary btn-xs upload-btn">
                  <RiUpload2Line />
                  {uploadingMedia ? "Optimizing..." : "Upload"}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(e) =>
                      handleDirectPhotoUpload(
                        e.target.files,
                        mediaFolder === "gallery"
                          ? manifest.media?.galleryDir ||
                              "public/assets/gallery"
                          : manifest.media?.imagesDir || "public/assets/images",
                      )
                    }
                  />
                </label>
              </div>

              <div className="segmented segmented-full segmented-4">
                {(
                  [
                    ["all", "All"],
                    ["images", "Images"],
                    ["gallery", "Gallery"],
                    ["other", "Other"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    className={mediaFolder === key ? "active" : ""}
                    onClick={() => setMediaFolder(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <input
                className="input input-sm"
                placeholder="Search filenames..."
                value={mediaSearch}
                onChange={(e) => setMediaSearch(e.target.value)}
              />

              {mediaBanner && (
                <div className="banner banner-success small" style={{ marginBottom: 0 }}>
                  {mediaBanner}
                </div>
              )}

              {selectedAsset && !deletedSet.has(selectedAsset) && (
                <div className="asset-inspector-card">
                  <div className="list-row" style={{ padding: 0 }}>
                    <strong className="small asset-title-truncate">
                      {selectedAsset.split("/").pop()}
                    </strong>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs icon-btn"
                      onClick={() => setSelectedAsset(null)}
                      aria-label="Close inspector"
                    >
                      <RiCloseLine />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="asset-preview-trigger"
                    onClick={() => setLightboxAsset(selectedAsset)}
                    title="Click to view full size"
                  >
                    <img
                      src={resolveThumbSrc(selectedAsset)}
                      alt={selectedAsset}
                      className="asset-inspector-preview"
                    />
                    <span className="asset-preview-expand-badge">
                      <RiExpandDiagonalLine />
                    </span>
                  </button>
                  <code className="tiny" style={{ wordBreak: "break-all" }}>
                    {selectedAsset.replace(/^public/, "")}
                  </code>
                  <div className="muted tiny">
                    {selectedAssetRefs.length > 0
                      ? `Used in: ${selectedAssetRefs.map((r) => r.split("/").pop()).join(", ")}`
                      : selectedAsset.includes("/gallery/")
                        ? "Displayed on /gallery"
                        : "Not referenced in data files"}
                  </div>
                  <div className="field-row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => {
                        navigator.clipboard?.writeText(
                          selectedAsset.replace(/^public/, ""),
                        );
                        setMediaBanner("Copied asset URL path to clipboard.");
                      }}
                    >
                      <RiFileCopyLine />
                      Copy Path
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-xs"
                      onClick={() => {
                        if (
                          selectedAssetRefs.length > 0 &&
                          !selectedAsset.includes("/gallery/") &&
                          !confirm(
                            `This image is currently referenced in ${selectedAssetRefs.join(", ")}. Delete anyway?`,
                          )
                        ) {
                          return;
                        }
                        if (
                          (selectedAssetRefs.length === 0 ||
                            selectedAsset.includes("/gallery/")) &&
                          !confirm(`Delete ${selectedAsset.split("/").pop()}?`)
                        ) {
                          return;
                        }
                        if (selectedAsset.includes("/gallery/")) {
                          deleteGalleryPhoto(selectedAsset);
                        } else {
                          onDeleteFile(selectedAsset);
                        }
                        setSelectedAsset(null);
                      }}
                    >
                      <RiDeleteBinLine />
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="media-scroll-list">
              <div className="sidebar-gallery-grid">
                {filteredMedia.map((p) => (
                  <button
                    key={p}
                    type="button"
                    data-sidebar-item={p}
                    className={`sidebar-media-btn${selectedAsset === p ? " highlighted" : ""}`}
                    onClick={() => setSelectedAsset(p)}
                    title={p.replace(/^public/, "")}
                  >
                    <img src={resolveThumbSrc(p)} alt={p} loading="lazy" />
                    <span className="sidebar-media-name">
                      {p.split("/").pop()}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === "changes" && (
          <div className="stack-sm">
            {changedFiles.length === 0 ? (
              <span className="muted">
                No unsaved browser edits yet. Click any text or image on the
                canvas, manage a list, or ask the AI assistant!
              </span>
            ) : (
              changedFiles.map((cf) => {
                const before = baseFiles[cf.path]?.content || "";
                const after = cf.deleted ? "" : cf.content;
                const isBin = cf.encoding === "base64";
                const diffLines = isBin
                  ? []
                  : buildSimpleLineDiff(before, after);

                const canEditInCode = Boolean(
                  isAdmin && onOpenCodeFile && !cf.deleted && !isBin,
                );

                return (
                  <div key={cf.path} className="diff-card">
                    <div className="diff-card-header">
                      {canEditInCode ? (
                        <button
                          type="button"
                          className="diff-file-link"
                          onClick={() => onOpenCodeFile!(cf.path)}
                          title={`Open ${cf.path} in Code Editor`}
                        >
                          <code>{cf.path}</code>
                        </button>
                      ) : (
                        <code title={cf.path}>{cf.path}</code>
                      )}
                      <div className="diff-card-actions">
                        {canEditInCode && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            onClick={() => onOpenCodeFile!(cf.path)}
                            title={`Edit ${cf.path} directly`}
                          >
                            <RiCodeSSlashLine />
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => onRevertFile(cf.path)}
                        >
                          Revert
                        </button>
                      </div>
                    </div>
                    {cf.deleted ? (
                      <div className="diff-line diff-del">File deleted</div>
                    ) : isBin ? (
                      <div className="diff-line diff-add">
                        Optimized image (
                        {Math.round((cf.content.length * 3) / 4 / 1024)} KB)
                      </div>
                    ) : (
                      <pre className="diff-pre">
                        {diffLines.map((line, i) => (
                          <div
                            key={i}
                            className={`diff-line ${
                              line.type === "add"
                                ? "diff-add"
                                : line.type === "del"
                                  ? "diff-del"
                                  : ""
                            }`}
                          >
                            {line.type === "add"
                              ? "+ "
                              : line.type === "del"
                                ? "- "
                                : "  "}
                            {line.text}
                          </div>
                        ))}
                      </pre>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {lightboxAsset && !deletedSet.has(lightboxAsset) && (
        <div
          className="modal-backdrop media-lightbox-backdrop"
          onClick={() => setLightboxAsset(null)}
        >
          <div
            className="media-lightbox-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="media-lightbox-header">
              <div className="media-lightbox-title">
                <strong>{lightboxAsset.split("/").pop()}</strong>
                <code className="muted tiny">
                  {lightboxAsset.replace(/^public/, "")}
                </code>
              </div>
              <div className="field-row">
                {!localImageDataUrls[lightboxAsset] && (
                  <a
                    className="btn btn-secondary btn-xs"
                    href={resolveThumbSrc(lightboxAsset)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open in New Tab
                    <RiExternalLinkLine />
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-xs icon-btn"
                  onClick={() => setLightboxAsset(null)}
                  aria-label="Close preview"
                >
                  <RiCloseLine />
                </button>
              </div>
            </div>
            <div className="media-lightbox-stage">
              <img
                src={resolveThumbSrc(lightboxAsset)}
                alt={lightboxAsset}
                className="media-lightbox-img"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
