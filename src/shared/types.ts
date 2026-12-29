export interface UserRecord {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
  isAdmin: boolean;
  createdAt: string;
}

export interface SiteRecord {
  id: string;
  name: string;
  slug: string;
  repoMode: "github" | "local";
  githubOwner: string;
  githubRepo: string;
  githubInstallationId: string;
  prodBranch: string;
  draftBranch: string;
  liveUrl: string;
  previewUrl: string;
  localPath: string;
  createdAt: string;
}

export interface SiteAccessRecord {
  userId: string;
  siteId: string;
  canPublish: boolean;
  createdAt: string;
}

export interface SiteWithPermission extends SiteRecord {
  canPublish: boolean;
}

export interface SessionPayload {
  sub: string;
  email: string;
  name: string;
  avatarUrl?: string;
  isAdmin: boolean;
  exp: number;
  iat: number;
}

export interface ManifestPage {
  label: string;
  path: string;
  dataFiles?: string[];
}

export interface ManifestField {
  name?: string;
  path?: string;
  label: string;
  type:
    | "text"
    | "textarea"
    | "html"
    | "markdown"
    | "image"
    | "boolean"
    | "date"
    | "select"
    | "string-array";
  required?: boolean;
  options?: string[];
}

export interface ManifestSettingsGroup {
  label: string;
  description?: string;
  fields: ManifestField[];
}

export interface ManifestCollection {
  id: string;
  label: string;
  pagePath?: string;
  sortDescription?: string;
  type: "directory-json" | "directory-markdown" | "json-array" | "media-folder";
  directory?: string;
  file?: string;
  extension?: string;
  orderedByPrefix?: boolean;
  titleField?: string;
  fields?: ManifestField[];
}

export interface WebEditorManifest {
  version: number;
  name: string;
  framework?: string;
  pages: ManifestPage[];
  globals?: {
    label: string;
    file: string;
    groups?: ManifestSettingsGroup[];
    fields?: ManifestField[];
  };
  collections?: ManifestCollection[];
  media?: {
    imagesDir: string;
    galleryDir?: string;
    publicPrefix?: string;
    maxDimension?: number;
    quality?: number;
  };
  permissions?: {
    editablePrefixes?: string[];
    protectedPaths?: string[];
  };
  aiContext?: string;
}

export interface VfsFile {
  path: string;
  encoding: "utf-8" | "base64";
  content: string;
  sha?: string;
  deleted?: boolean;
}

export interface BranchStatus {
  prodBranch: string;
  draftBranch: string;
  prodSha: string;
  draftSha: string;
  hasDraftBranch: boolean;
  aheadBy: number;
  behindBy: number;
  lastCommitMessage?: string;
  lastCommitAt?: string;
}

export interface WorkspacePayload {
  site: SiteWithPermission;
  manifest: WebEditorManifest;
  branchStatus: BranchStatus;
  files: Record<string, VfsFile>;
  mediaPaths: string[];
  llmConfig: {
    defaultModel: string;
    allowedModels: string[];
  };
}

export interface SaveDraftRequest {
  message?: string;
  baseDraftSha?: string;
  changes: VfsFile[];
}
