export type ArtifactType = "audio" | "slide";
export type TaskStatus = "pending" | "running" | "done" | "skipped" | "failed";
export type RunStatus = "running" | "done" | "failed" | "paused" | "partial";

export interface NotebookRecord {
  id: string;
  title: string;
  url: string;
  scanStatus: TaskStatus;
  exportStatus: TaskStatus;
  lastError: string | null;
  lastSeenAt: string;
}

export interface ArtifactRecord {
  id: string;
  notebookId: string;
  type: ArtifactType;
  title: string | null;
  orderIndex: number;
  status: TaskStatus;
  localPath: string | null;
  error: string | null;
  suggestedFilename: string | null;
  updatedAt: string;
}

export interface ArtifactGroupRecord {
  notebookId: string;
  type: ArtifactType;
  status: TaskStatus;
  itemCount: number;
  reason: string | null;
  updatedAt: string;
}

export interface NotebookScanResult {
  id: string;
  title: string;
  url: string;
}

export interface ArtifactHandle {
  id: string;
  notebookId: string;
  type: ArtifactType;
  title: string | null;
  orderIndex: number;
  status: TaskStatus;
}

export interface ArtifactDownloadResult {
  savedPath: string;
  suggestedFilename: string;
}

export interface NotebookManifest {
  notebook: {
    id: string;
    title: string;
    url: string;
    outputDir: string;
  };
  generatedAt: string;
  artifactGroups: ArtifactGroupRecord[];
  artifacts: ArtifactRecord[];
}

export interface RunRecord {
  id: string;
  command: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}
