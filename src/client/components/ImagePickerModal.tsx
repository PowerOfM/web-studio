import { RiCheckLine, RiCloseLine, RiUpload2Line } from "@remixicon/react";
import { useEffect, useMemo, useState } from "react";
import type { WebStudioManifest } from "../../shared/types";
import {
  compressImageInBrowser,
  type CompressedImageResult,
} from "../lib/image-optimizer";

interface Props {
  isOpen: boolean;
  currentSrc?: string;
  multiple?: boolean;
  existingValues?: string[];
  mediaPaths: string[];
  localImageDataUrls: Record<string, string>;
  previewOrigin: string;
  targetDirectory?: string;
  manifest: WebStudioManifest;
  onSelect: (publicUrlPath: string) => void;
  onSelectMultiple?: (publicUrlPaths: string[]) => void;
  onUploadImage: (
    repoPath: string,
    compressed: CompressedImageResult
  ) => void;
  onClose: () => void;
}

function repoPathToPublicUrl(repoPath: string): string {
  return repoPath.startsWith("public/")
    ? repoPath.slice("public".length)
    : `/${repoPath}`;
}

export function ImagePickerModal({
  isOpen,
  currentSrc,
  multiple = false,
  existingValues = [],
  mediaPaths,
  localImageDataUrls,
  previewOrigin,
  targetDirectory,
  manifest,
  onSelect,
  onSelectMultiple,
  onUploadImage,
  onClose,
}: Props) {
  const [filter, setFilter] = useState("");
  const [uploading, setUploading] = useState(false);
  const [lastCompressionMsg, setLastCompressionMsg] = useState("");
  const [error, setError] = useState("");
  const [pendingSelection, setPendingSelection] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) {
      setPendingSelection([]);
      setError("");
      setLastCompressionMsg("");
    }
  }, [isOpen]);

  const existingSet = useMemo(() => new Set(existingValues), [existingValues]);

  if (!isOpen) return null;

  const uploadDir =
    targetDirectory || manifest.media?.imagesDir || "public/assets/images";
  const isGallery = uploadDir.includes("gallery");

  const allRepoPaths = Array.from(
    new Set([...mediaPaths, ...Object.keys(localImageDataUrls)])
  ).sort();

  const filtered = allRepoPaths.filter((p) =>
    p.toLowerCase().includes(filter.toLowerCase())
  );

  function resolveThumbSrc(repoPath: string): string {
    if (localImageDataUrls[repoPath]) {
      return localImageDataUrls[repoPath];
    }
    const pub = repoPathToPublicUrl(repoPath);
    if (previewOrigin) {
      return `${previewOrigin.replace(/\/$/, "")}${pub}`;
    }
    return `/__local_assets${pub}`;
  }

  function toggleMultiSelect(pubUrl: string) {
    setPendingSelection((prev) =>
      prev.includes(pubUrl)
        ? prev.filter((u) => u !== pubUrl)
        : [...prev, pubUrl]
    );
  }

  async function handleFilesChosen(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError("");
    try {
      let lastPublicUrl = "";
      const uploadedUrls: string[] = [];
      let totalOrig = 0;
      let totalComp = 0;
      const usedRepoPaths = new Set(allRepoPaths);

      for (const file of Array.from(files)) {
        const compressed = await compressImageInBrowser(file, {
          maxDimension: manifest.media?.maxDimension ?? 1920,
          quality: manifest.media?.quality ?? 0.84,
          preferFormat: isGallery ? "jpeg" : "webp",
        });
        totalOrig += compressed.originalBytes;
        totalComp += compressed.compressedBytes;

        let fileName = compressed.fileName;
        let repoPath = `${uploadDir.replace(/\/$/, "")}/${fileName}`;
        if (usedRepoPaths.has(repoPath)) {
          const dotIdx = fileName.lastIndexOf(".");
          const base = dotIdx !== -1 ? fileName.slice(0, dotIdx) : fileName;
          const ext = dotIdx !== -1 ? fileName.slice(dotIdx) : ".webp";
          fileName = `${base}-${Date.now().toString().slice(-4)}${ext}`;
          repoPath = `${uploadDir.replace(/\/$/, "")}/${fileName}`;
        }
        usedRepoPaths.add(repoPath);

        onUploadImage(repoPath, { ...compressed, fileName });
        lastPublicUrl = repoPathToPublicUrl(repoPath);
        uploadedUrls.push(lastPublicUrl);
      }

      setLastCompressionMsg(
        `Optimized ${files.length} image(s): ${Math.round(totalOrig / 1024)} KB → ${Math.round(totalComp / 1024)} KB`
      );

      if (multiple) {
        setPendingSelection((prev) => [
          ...prev,
          ...uploadedUrls.filter((u) => !prev.includes(u)),
        ]);
      } else if (files.length === 1 && lastPublicUrl && !isGallery) {
        onSelect(lastPublicUrl);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || "Image optimization failed");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>{multiple ? "Select or Upload Photos" : "Choose or Upload Image"}</h3>
            <span className="muted small">
              Uploads are automatically resized &amp; compressed in your browser
              before saving to <code>{uploadDir}/</code>
            </span>
          </div>
          <button
            className="btn btn-ghost btn-sm icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <RiCloseLine />
          </button>
        </div>

        <div className="modal-toolbar">
          <input
            className="input"
            placeholder="Filter existing images..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <label className="btn btn-primary upload-btn">
            <RiUpload2Line />
            {uploading ? "Optimizing..." : "Upload Photo(s)"}
            <input
              type="file"
              accept="image/*"
              multiple={multiple || isGallery}
              hidden
              onChange={(e) => {
                handleFilesChosen(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>

        {error && <div className="banner banner-error">{error}</div>}
        {lastCompressionMsg && (
          <div className="banner banner-success">{lastCompressionMsg}</div>
        )}

        <div className="media-grid">
          {filtered.map((repoPath) => {
            const pubUrl = repoPathToPublicUrl(repoPath);
            const selectedIdx = multiple ? pendingSelection.indexOf(pubUrl) : -1;
            const isSelected = multiple
              ? selectedIdx !== -1
              : currentSrc === pubUrl;
            const isAlreadyInList = multiple && existingSet.has(pubUrl);
            const isUnsaved = Boolean(localImageDataUrls[repoPath]);
            return (
              <button
                key={repoPath}
                type="button"
                className={`media-tile${isSelected ? " active" : ""}${isAlreadyInList && !isSelected ? " media-tile--existing" : ""}`}
                onClick={() => {
                  if (multiple) {
                    toggleMultiSelect(pubUrl);
                  } else {
                    onSelect(pubUrl);
                    onClose();
                  }
                }}
              >
                <div className="media-thumb-wrap">
                  <img
                    src={resolveThumbSrc(repoPath)}
                    alt={pubUrl}
                    loading="lazy"
                  />
                  {isUnsaved && (
                    <span className="media-unsaved-pill">New</span>
                  )}
                  {multiple && isSelected && (
                    <span className="media-selected-pill">
                      <RiCheckLine />
                      {selectedIdx + 1}
                    </span>
                  )}
                  {multiple && isAlreadyInList && !isSelected && (
                    <span className="media-existing-pill">In list</span>
                  )}
                </div>
                <span className="media-name" title={pubUrl}>
                  {repoPath.split("/").pop()}
                </span>
              </button>
            );
          })}
        </div>

        {multiple && (
          <div className="modal-footer">
            <span className="muted small">
              {pendingSelection.length > 0
                ? `${pendingSelection.length} ${pendingSelection.length === 1 ? "photo" : "photos"} selected`
                : "Click photos to select, or upload new ones"}
            </span>
            <div className="field-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pendingSelection.length === 0}
                onClick={() => {
                  onSelectMultiple?.(pendingSelection);
                  onClose();
                }}
              >
                Add {pendingSelection.length > 0 ? pendingSelection.length : ""}{" "}
                {pendingSelection.length === 1 ? "Photo" : "Photos"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
