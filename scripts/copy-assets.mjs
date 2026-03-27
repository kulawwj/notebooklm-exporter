import { cp, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "..");
const sourceDir = path.join(projectRoot, "src", "selectors");
const targetDir = path.join(projectRoot, "dist", "selectors");

await mkdir(targetDir, { recursive: true });
await cp(path.join(sourceDir, "notebooklm.selectors.json"), path.join(targetDir, "notebooklm.selectors.json"));
