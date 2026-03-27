import type { NotebookScanResult } from "../domain/models";

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, "\"\"")}"`;
  }
  return value;
}

export function buildNotebookCsv(notebooks: NotebookScanResult[]): string {
  const header = ["id", "title", "url"];
  const rows = notebooks.map((notebook) =>
    [notebook.id, notebook.title, notebook.url].map((value) => escapeCsvCell(value ?? "")).join(",")
  );
  return [header.join(","), ...rows].join("\n");
}
