from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence


PROJECT_ROOT = Path(__file__).resolve().parent
PACKAGE_JSON = PROJECT_ROOT / "package.json"
NODE_MODULES = PROJECT_ROOT / "node_modules"
DIST_ENTRY = PROJECT_ROOT / "dist" / "index.js"
DEFAULT_DATA_DIR = PROJECT_ROOT / ".runtime"
DEFAULT_EXPORT_DIR = PROJECT_ROOT / "exports"
DEFAULT_GUI_STATE_PATH = DEFAULT_DATA_DIR / "gui_state.json"

WINDOWS_RESERVED_NAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    "COM1",
    "COM2",
    "COM3",
    "COM4",
    "COM5",
    "COM6",
    "COM7",
    "COM8",
    "COM9",
    "LPT1",
    "LPT2",
    "LPT3",
    "LPT4",
    "LPT5",
    "LPT6",
    "LPT7",
    "LPT8",
    "LPT9",
}

ACTIONS = {
    "setup": "首次初始化（install + build）",
    "login": "登录 NotebookLM",
    "scan": "扫描 notebook 列表",
    "export": "导出已扫描 notebook",
    "resume": "继续未完成导出",
    "doctor": "健康检查",
    "full": "一键全流程（login -> scan -> export）",
}

OutputCallback = Callable[[str], None]
GuiListName = str


@dataclass(frozen=True)
class NotebookSummary:
    id: str
    title: str
    url: str
    scan_status: str
    export_status: str
    last_error: str | None
    last_seen_at: str
    audio_group_status: str
    audio_item_count: int
    slide_group_status: str
    slide_item_count: int
    artifact_total_count: int
    artifact_completed_count: int
    output_dir: Path
    manifest_path: Path

    @property
    def is_downloaded(self) -> bool:
        return self.export_status == "done"

    @property
    def output_dir_exists(self) -> bool:
        return self.output_dir.exists()

    @property
    def manifest_exists(self) -> bool:
        return self.manifest_path.exists()

    @property
    def completion_text(self) -> str:
        return f"{self.artifact_completed_count}/{self.artifact_total_count}"


@dataclass(frozen=True)
class GuiManagedLists:
    todo: list[NotebookSummary]
    downloaded: list[NotebookSummary]
    deleted_count: int


@dataclass(frozen=True)
class PermanentDeleteResult:
    notebook_count: int
    output_dir_count: int


def resolve_npm_command() -> str:
    if os.name == "nt":
        npm_cmd = shutil.which("npm.cmd")
        if npm_cmd:
            return npm_cmd

    npm_cmd = shutil.which("npm")
    if npm_cmd:
        return npm_cmd

    raise RuntimeError("未找到 npm，请先安装 Node.js 22.11.0 并确保 npm 在 PATH 中。")


def ensure_project_root() -> None:
    if not PACKAGE_JSON.exists():
        raise RuntimeError(f"当前目录不是项目根目录，缺少文件：{PACKAGE_JSON}")


def build_env() -> dict[str, str]:
    env = os.environ.copy()
    env.setdefault("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", "1")
    return env


def sanitize_path_segment(value: str, fallback: str = "untitled") -> str:
    trimmed = value.strip()
    normalized = re.sub(r"[<>:\"/\\|?*\x00-\x1F]", "_", trimmed)
    normalized = re.sub(r"\s+", " ", normalized)
    normalized = normalized.rstrip(" .")[:120]

    if not normalized:
        return fallback

    if normalized.upper() in WINDOWS_RESERVED_NAMES:
        return f"{normalized}_file"

    return normalized


def short_hash(value: str, length: int = 6) -> str:
    return hashlib.sha1(value.encode("utf-8")).hexdigest()[:length]


def build_notebook_output_dir(title: str, url: str, export_root: Path = DEFAULT_EXPORT_DIR) -> Path:
    folder_name = f"{sanitize_path_segment(title)}__{short_hash(url)}"
    return export_root / folder_name


def _build_npm_script_command(npm_cmd: str, action: str, extra_args: Sequence[str] = ()) -> list[str]:
    command = [npm_cmd, "run", action]
    if extra_args:
        command.extend(["--", *extra_args])
    return command


def get_action_steps(action: str, npm_cmd: str, extra_args: Sequence[str] = ()) -> list[list[str]]:
    if action not in ACTIONS:
        raise RuntimeError(f"不支持的动作：{action}")

    steps: list[list[str]] = []

    if action == "setup":
        return [
            [npm_cmd, "install"],
            [npm_cmd, "run", "build"],
        ]

    if not NODE_MODULES.exists():
        steps.append([npm_cmd, "install"])

    if not DIST_ENTRY.exists():
        steps.append([npm_cmd, "run", "build"])

    if action == "full":
        steps.extend(
            [
                _build_npm_script_command(npm_cmd, "login"),
                _build_npm_script_command(npm_cmd, "scan"),
                _build_npm_script_command(npm_cmd, "export"),
            ]
        )
        return steps

    steps.append(_build_npm_script_command(npm_cmd, action, extra_args))
    return steps


def execute_command_stream(
    command: Sequence[str],
    *,
    env: dict[str, str] | None = None,
    on_output: OutputCallback | None = None,
) -> None:
    output = on_output or (lambda line: None)
    formatted = subprocess.list2cmdline(list(command))
    output(f">>> 执行命令：{formatted}")

    process = subprocess.Popen(
        list(command),
        cwd=PROJECT_ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )

    assert process.stdout is not None
    for line in process.stdout:
        output(line.rstrip())

    return_code = process.wait()
    if return_code != 0:
        raise RuntimeError(f"命令执行失败，退出码：{return_code}")


def run_action_pipeline(
    action: str,
    *,
    extra_args: Sequence[str] = (),
    on_output: OutputCallback | None = None,
) -> None:
    ensure_project_root()
    npm_cmd = resolve_npm_command()
    env = build_env()
    output = on_output or print

    for step in get_action_steps(action, npm_cmd, extra_args):
        execute_command_stream(step, env=env, on_output=output)


def load_gui_state(state_path: Path = DEFAULT_GUI_STATE_PATH) -> dict[str, dict[str, object]]:
    if not state_path.exists():
        return {}

    try:
        payload = json.loads(state_path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RuntimeError(f"读取 GUI 状态失败：{state_path}，错误：{error}") from error

    raw_items = payload.get("items", {})
    if not isinstance(raw_items, dict):
        return {}

    state: dict[str, dict[str, object]] = {}
    for key, value in raw_items.items():
        if not isinstance(key, str) or not isinstance(value, dict):
            continue
        state[key] = {
            "list_name": value.get("list_name"),
            "deleted": bool(value.get("deleted", False)),
        }
    return state


def save_gui_state(items: dict[str, dict[str, object]], state_path: Path = DEFAULT_GUI_STATE_PATH) -> None:
    state_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "items": items
    }
    state_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), "utf-8")


def update_gui_records(
    urls: Sequence[str],
    *,
    list_name: str | None = None,
    deleted: bool | None = None,
    state_path: Path = DEFAULT_GUI_STATE_PATH,
) -> None:
    state = load_gui_state(state_path)
    for url in urls:
        record = dict(state.get(url, {}))
        if list_name is not None:
            record["list_name"] = list_name
        if deleted is not None:
            record["deleted"] = deleted
        state[url] = record
    save_gui_state(state, state_path)


def remove_gui_records(urls: Sequence[str], state_path: Path = DEFAULT_GUI_STATE_PATH) -> None:
    state = load_gui_state(state_path)
    changed = False
    for url in urls:
        if url in state:
            state.pop(url, None)
            changed = True
    if changed:
        save_gui_state(state, state_path)


def delete_notebooks_permanently(
    notebooks: Sequence[NotebookSummary],
    *,
    data_dir: Path = DEFAULT_DATA_DIR,
    state_path: Path = DEFAULT_GUI_STATE_PATH,
) -> PermanentDeleteResult:
    if not notebooks:
        return PermanentDeleteResult(notebook_count=0, output_dir_count=0)

    db_path = data_dir / "state.sqlite"
    notebook_ids = [notebook.id for notebook in notebooks]
    notebook_urls = [notebook.url for notebook in notebooks]
    output_dir_count = 0

    if db_path.exists():
        connection = sqlite3.connect(db_path)
        try:
            placeholders = ", ".join("?" for _ in notebook_ids)
            connection.execute("BEGIN")
            connection.execute(
                f"DELETE FROM artifacts WHERE notebook_id IN ({placeholders})",
                notebook_ids,
            )
            connection.execute(
                f"DELETE FROM artifact_groups WHERE notebook_id IN ({placeholders})",
                notebook_ids,
            )
            connection.execute(
                f"DELETE FROM notebooks WHERE id IN ({placeholders})",
                notebook_ids,
            )
            connection.commit()
        except sqlite3.DatabaseError as error:
            connection.rollback()
            raise RuntimeError(f"删除状态库记录失败：{error}") from error
        finally:
            connection.close()

    for notebook in notebooks:
        if notebook.output_dir.exists():
            shutil.rmtree(notebook.output_dir, ignore_errors=False)
            output_dir_count += 1

    remove_gui_records(notebook_urls, state_path)
    return PermanentDeleteResult(
        notebook_count=len(notebooks),
        output_dir_count=output_dir_count,
    )


def _resolve_list_name(notebook: NotebookSummary, state: dict[str, dict[str, object]]) -> str:
    record = state.get(notebook.url, {})
    override = record.get("list_name")
    if override in {"todo", "downloaded"}:
        return str(override)
    if notebook.manifest_exists:
        return "downloaded"
    return "downloaded" if notebook.is_downloaded else "todo"


def split_notebooks_for_gui(
    notebooks: Sequence[NotebookSummary],
    *,
    state_path: Path = DEFAULT_GUI_STATE_PATH,
) -> GuiManagedLists:
    state = load_gui_state(state_path)
    todo: list[NotebookSummary] = []
    downloaded: list[NotebookSummary] = []
    deleted_count = 0

    for notebook in notebooks:
        record = state.get(notebook.url, {})
        if bool(record.get("deleted", False)):
            deleted_count += 1
            continue

        target_list = _resolve_list_name(notebook, state)
        if target_list == "downloaded":
            downloaded.append(notebook)
        else:
            todo.append(notebook)

    return GuiManagedLists(todo=todo, downloaded=downloaded, deleted_count=deleted_count)


def load_notebook_summaries(
    *,
    data_dir: Path = DEFAULT_DATA_DIR,
    export_root: Path = DEFAULT_EXPORT_DIR,
) -> list[NotebookSummary]:
    db_path = data_dir / "state.sqlite"
    if not db_path.exists():
        return []

    query = """
        SELECT
            n.id,
            n.title,
            n.url,
            n.scan_status,
            n.export_status,
            n.last_error,
            n.last_seen_at,
            COALESCE(audio.status, 'pending') AS audio_group_status,
            COALESCE(audio.item_count, 0) AS audio_item_count,
            COALESCE(slide.status, 'pending') AS slide_group_status,
            COALESCE(slide.item_count, 0) AS slide_item_count,
            COALESCE(artifact_stats.total_count, 0) AS artifact_total_count,
            COALESCE(artifact_stats.completed_count, 0) AS artifact_completed_count
        FROM notebooks n
        LEFT JOIN artifact_groups audio
            ON audio.notebook_id = n.id AND audio.type = 'audio'
        LEFT JOIN artifact_groups slide
            ON slide.notebook_id = n.id AND slide.type = 'slide'
        LEFT JOIN (
            SELECT
                notebook_id,
                COUNT(*) AS total_count,
                SUM(CASE WHEN status IN ('done', 'skipped') THEN 1 ELSE 0 END) AS completed_count
            FROM artifacts
            GROUP BY notebook_id
        ) artifact_stats
            ON artifact_stats.notebook_id = n.id
        ORDER BY n.title COLLATE NOCASE
    """

    connection = sqlite3.connect(db_path)
    connection.row_factory = sqlite3.Row

    try:
        rows = connection.execute(query).fetchall()
    except sqlite3.DatabaseError as error:
        raise RuntimeError(f"读取状态库失败：{db_path}，错误：{error}") from error
    finally:
        connection.close()

    export_root.mkdir(parents=True, exist_ok=True)
    notebooks: list[NotebookSummary] = []
    for row in rows:
        output_dir = build_notebook_output_dir(row["title"], row["url"], export_root)
        notebooks.append(
            NotebookSummary(
                id=row["id"],
                title=row["title"],
                url=row["url"],
                scan_status=row["scan_status"],
                export_status=row["export_status"],
                last_error=row["last_error"],
                last_seen_at=row["last_seen_at"],
                audio_group_status=row["audio_group_status"],
                audio_item_count=int(row["audio_item_count"]),
                slide_group_status=row["slide_group_status"],
                slide_item_count=int(row["slide_item_count"]),
                artifact_total_count=int(row["artifact_total_count"]),
                artifact_completed_count=int(row["artifact_completed_count"]),
                output_dir=output_dir,
                manifest_path=output_dir / "manifest.json",
            )
        )

    return notebooks
