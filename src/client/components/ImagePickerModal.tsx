import { RiCloseLine, RiUpload2Line } from "@remixicon/react";
import { useState } from "react";
import type { WebStudioManifest } from "../../shared/types";
import {
  compressImageInBrowser,
  type CompressedImageResult,
} from "../lib/image-optimizer";

interface Props {
  isOpen: boolean;
  currentSrc?: string;
  mediaPaths: string[];
  localImageDataUrls: Record<string, string>;
  previewOrigin: string;
  targetDirectory?: string;
  manifest: WebStudioManifest;
  onSelect: (publicUrlPath: string) => void;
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
  mediaPaths,
  localImageDataUrls,
  previewOrigin,
  targetDirectory,
  manifest,
  onSelect,
  onUploadImage,
  onClose,
}: Props) {
  const [filter, setFilter] = useState("");
  const [uploading, setUploading] = useState(false);
  const [lastCompressionMsg, setLastCompressionMsg] = useState("");
  const [error, setError] = useState("");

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

  async function handleFilesChosen(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError("");
    try {
      let lastPublicUrl = "";
      let totalOrig = 0;
      let totalComp = 0;

      for (const file of Array.from(files)) {
        const compressed = await compressImageInBrowser(file, {
          maxDimension: manifest.media?.maxDimension ?? 1920,
          quality: manifest.media?.quality ?? 0.84,
          preferFormat: isGallery ? "jpeg" : "webp",
        });
        totalOrig += compressed.originalBytes;
        totalComp += compressed.compressedBytes;
        const repoPath = `${uploadDir.replace(/\/$/, "")}/${compressed.fileName}`;
        onUploadImage(repoPath, compressed);
        lastPublicUrl = repoPathToPublicUrl(repoPath);
      }

      setLastCompressionMsg(
        `Optimized ${files.length} image(s): ${Math.round(totalOrig / 1024)} KB → ${Math.round(totalComp / 1024)} KB`
      );

      if (files.length === 1 && lastPublicUrl && !isGallery) {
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
            <h3>Choose or Upload Image</h3>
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
              multiple={isGallery}
              hidden
              onChange={(e) => handleFilesChosen(e.target.files)}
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
            const active = currentSrc === pubUrl;
            const isUnsaved = Boolean(localImageDataUrls[repoPath]);
            return (
              <button
                key={repoPath}
                type="button"
                className={`media-tile${active ? " active" : ""}`}
                onClick={() => {
                  onSelect(pubUrl);
                  onClose();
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
                </div>
                <span className="media-name" title={pubUrl}>
                  {repoPath.split("/").pop()}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
