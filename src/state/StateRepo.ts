import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import initSqlJs, { type Database } from "sql.js";

import type {
  ArtifactGroupRecord,
  ArtifactRecord,
  ArtifactType,
  NotebookRecord,
  NotebookScanResult,
  RunRecord,
  RunStatus,
  TaskStatus
} from "../domain/models";
import { nowIso } from "../utils/time";

interface ArtifactUpsertInput {
  id: string;
  notebookId: string;
  type: string;
  title: string | null;
  orderIndex: number;
  status: TaskStatus;
}

interface ArtifactGroupUpsertInput {
  notebookId: string;
  type: ArtifactType;
  status: TaskStatus;
  itemCount: number;
  reason?: string | null;
}

export class StateRepo {
  private constructor(
    private readonly db: Database,
    private readonly dbPath: string
  ) {}

  static async open(dbPath: string): Promise<StateRepo> {
    await mkdir(path.dirname(dbPath), { recursive: true });
    const SQL = await initSqlJs({
      locateFile: (file: string) => {
        if (file === "sql-wasm.wasm") {
          return require.resolve("sql.js/dist/sql-wasm.wasm");
        }
        return require.resolve(`sql.js/dist/${file}`);
      }
    });
    const fileBuffer = existsSync(dbPath) ? new Uint8Array(await readFile(dbPath)) : undefined;
    const db = fileBuffer ? new SQL.Database(fileBuffer) : new SQL.Database();
    const repo = new StateRepo(db, dbPath);
    repo.initialize();
    await repo.persist();
    return repo;
  }

  async close(): Promise<void> {
    await this.persist();
    this.db.close();
  }

  async startRun(command: string): Promise<string> {
    const id = `${command}_${Date.now()}`;
    this.db.run(
      "INSERT INTO runs (id, command, status, started_at, finished_at, error) VALUES (?, ?, ?, ?, ?, ?)",
      [id, command, "running", nowIso(), null, null]
    );
    await this.persist();
    return id;
  }

  async finishRun(id: string, status: RunStatus, error: string | null = null): Promise<void> {
    this.db.run("UPDATE runs SET status = ?, finished_at = ?, error = ? WHERE id = ?", [status, nowIso(), error, id]);
    await this.persist();
  }

  async upsertNotebooks(notebooks: NotebookScanResult[]): Promise<void> {
    const statement = this.db.prepare(`
      INSERT INTO notebooks (id, title, url, scan_status, export_status, last_error, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        url = excluded.url,
        scan_status = excluded.scan_status,
        last_seen_at = excluded.last_seen_at
    `);

    const now = nowIso();
    for (const notebook of notebooks) {
      statement.run([notebook.id, notebook.title, notebook.url, "done", "pending", null, now]);
    }
    statement.free();
    await this.persist();
  }

  async listNotebooks(mode: "all" | "resume" = "all"): Promise<NotebookRecord[]> {
    if (mode === "resume") {
      return this.selectRows<NotebookRecord>(
        `
          SELECT n.id, n.title, n.url, n.scan_status as scanStatus, n.export_status as exportStatus,
                 n.last_error as lastError, n.last_seen_at as lastSeenAt
          FROM notebooks n
          LEFT JOIN artifacts a ON a.notebook_id = n.id
          GROUP BY n.id
          HAVING n.export_status != 'done'
             OR SUM(CASE WHEN a.status IN ('pending', 'failed', 'running') THEN 1 ELSE 0 END) > 0
          ORDER BY n.title
        `
      );
    }

    return this.selectRows<NotebookRecord>(
      `
        SELECT id, title, url, scan_status as scanStatus, export_status as exportStatus,
               last_error as lastError, last_seen_at as lastSeenAt
        FROM notebooks
        ORDER BY title
      `
    );
  }

  async getNotebookByUrl(url: string): Promise<NotebookRecord | null> {
    const rows = this.selectRows<NotebookRecord>(
      `
        SELECT id, title, url, scan_status as scanStatus, export_status as exportStatus,
               last_error as lastError, last_seen_at as lastSeenAt
        FROM notebooks
        WHERE url = ?
      `,
      [url]
    );
    return rows[0] ?? null;
  }

  async markNotebookExportStatus(notebookId: string, status: TaskStatus, error: string | null = null): Promise<void> {
    this.db.run("UPDATE notebooks SET export_status = ?, last_error = ? WHERE id = ?", [status, error, notebookId]);
    await this.persist();
  }

  async upsertArtifacts(artifacts: ArtifactUpsertInput[]): Promise<void> {
    const statement = this.db.prepare(`
      INSERT INTO artifacts (id, notebook_id, type, title, order_index, status, local_path, error, suggested_filename, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        order_index = excluded.order_index,
        updated_at = excluded.updated_at
    `);

    const now = nowIso();
    for (const artifact of artifacts) {
      statement.run([
        artifact.id,
        artifact.notebookId,
        artifact.type,
        artifact.title,
        artifact.orderIndex,
        artifact.status,
        null,
        null,
        null,
        now
      ]);
    }
    statement.free();
    await this.persist();
  }

  async pruneArtifactsForNotebookType(notebookId: string, type: ArtifactType, artifactIds: string[]): Promise<void> {
    if (artifactIds.length === 0) {
      this.db.run("DELETE FROM artifacts WHERE notebook_id = ? AND type = ?", [notebookId, type]);
      await this.persist();
      return;
    }

    const placeholders = artifactIds.map(() => "?").join(", ");
    this.db.run(
      `DELETE FROM artifacts WHERE notebook_id = ? AND type = ? AND id NOT IN (${placeholders})`,
      [notebookId, type, ...artifactIds]
    );
    await this.persist();
  }

  async upsertArtifactGroups(groups: ArtifactGroupUpsertInput[]): Promise<void> {
    const statement = this.db.prepare(`
      INSERT INTO artifact_groups (notebook_id, type, status, item_count, reason, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(notebook_id, type) DO UPDATE SET
        status = excluded.status,
        item_count = excluded.item_count,
        reason = excluded.reason,
        updated_at = excluded.updated_at
    `);

    const now = nowIso();
    for (const group of groups) {
      statement.run([group.notebookId, group.type, group.status, group.itemCount, group.reason ?? null, now]);
    }
    statement.free();
    await this.persist();
  }

  async listArtifactGroupsForNotebook(notebookId: string): Promise<ArtifactGroupRecord[]> {
    return this.selectRows<ArtifactGroupRecord>(
      `
        SELECT notebook_id as notebookId, type, status, item_count as itemCount, reason, updated_at as updatedAt
        FROM artifact_groups
        WHERE notebook_id = ?
        ORDER BY type
      `,
      [notebookId]
    );
  }

  async updateArtifactResult(
    artifactId: string,
    status: TaskStatus,
    localPath: string | null,
    error: string | null,
    suggestedFilename: string | null = null
  ): Promise<void> {
    this.db.run(
      "UPDATE artifacts SET status = ?, local_path = ?, error = ?, suggested_filename = ?, updated_at = ? WHERE id = ?",
      [status, localPath, error, suggestedFilename, nowIso(), artifactId]
    );
    await this.persist();
  }

  async listArtifactsForNotebook(notebookId: string): Promise<ArtifactRecord[]> {
    return this.selectRows<ArtifactRecord>(
      `
        SELECT id, notebook_id as notebookId, type, title, order_index as orderIndex, status,
               local_path as localPath, error, suggested_filename as suggestedFilename, updated_at as updatedAt
        FROM artifacts
        WHERE notebook_id = ?
        ORDER BY type, order_index
      `,
      [notebookId]
    );
  }

  private initialize(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS notebooks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL UNIQUE,
        scan_status TEXT NOT NULL,
        export_status TEXT NOT NULL,
        last_error TEXT,
        last_seen_at TEXT NOT NULL
      );
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT,
        order_index INTEGER NOT NULL,
        status TEXT NOT NULL,
        local_path TEXT,
        error TEXT,
        suggested_filename TEXT,
        updated_at TEXT NOT NULL
      );
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS artifact_groups (
        notebook_id TEXT NOT NULL,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        item_count INTEGER NOT NULL,
        reason TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (notebook_id, type)
      );
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        command TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error TEXT
      );
    `);
  }

  private selectRows<T>(sql: string, params: unknown[] = []): T[] {
    const statement = this.db.prepare(sql, params);
    const rows: T[] = [];
    while (statement.step()) {
      rows.push(statement.getAsObject() as T);
    }
    statement.free();
    return rows;
  }

  private async persist(): Promise<void> {
    const data = this.db.export();
    await writeFile(this.dbPath, Buffer.from(data));
  }
}

export type { RunRecord };
