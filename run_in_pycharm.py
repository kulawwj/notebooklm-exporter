from __future__ import annotations

import argparse
import os
import sys
from typing import Sequence

from launcher_core import (
    ACTIONS,
    DEFAULT_DATA_DIR,
    DEFAULT_EXPORT_DIR,
    NotebookSummary,
    delete_notebooks_permanently,
    load_notebook_summaries,
    run_action_pipeline,
    split_notebooks_for_gui,
    update_gui_records,
)

try:
    from PyQt5.QtCore import QThread, Qt, pyqtSignal
    from PyQt5.QtGui import QColor
    from PyQt5.QtWidgets import (
        QApplication,
        QAbstractItemView,
        QGridLayout,
        QGroupBox,
        QHBoxLayout,
        QLabel,
        QMainWindow,
        QMessageBox,
        QPlainTextEdit,
        QPushButton,
        QSplitter,
        QStatusBar,
        QTabWidget,
        QTableWidget,
        QTableWidgetItem,
        QVBoxLayout,
        QWidget,
    )
except ImportError as error:  # pragma: no cover - 运行环境依赖检查
    PYQT5_IMPORT_ERROR = error
    QApplication = None  # type: ignore[assignment]
else:
    PYQT5_IMPORT_ERROR = None


MENU_ACTIONS = {
    "1": "setup",
    "2": "login",
    "3": "scan",
    "4": "export",
    "5": "resume",
    "6": "doctor",
    "7": "full",
    "0": "exit",
}


def print_menu() -> None:
    print("=" * 60)
    print("NotebookLM 导出工具")
    print("=" * 60)
    print("请选择要执行的操作：")
    print("  1. 首次初始化（install + build）")
    print("  2. 登录 NotebookLM")
    print("  3. 扫描 notebook 列表")
    print("  4. 导出已扫描 notebook")
    print("  5. 继续未完成导出")
    print("  6. 健康检查")
    print("  7. 一键全流程（login -> scan -> export）")
    print("  0. 退出")


def choose_action() -> str:
    while True:
        print_menu()
        choice = input("请输入编号并回车：").strip()
        action = MENU_ACTIONS.get(choice)
        if action:
            return action
        print("输入无效，请重新选择。\n")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="PyCharm 启动 NotebookLM 导出项目")
    parser.add_argument(
        "--action",
        choices=sorted(ACTIONS.keys()),
        help="直接执行指定动作，不启动 GUI",
    )
    parser.add_argument(
        "--cli-menu",
        action="store_true",
        help="进入旧版终端菜单，不启动 GUI",
    )
    return parser.parse_args()


if PYQT5_IMPORT_ERROR is None:

    class CommandWorker(QThread):
        output_received = pyqtSignal(str)
        action_finished = pyqtSignal(bool, str)

        def __init__(self, action: str, extra_args: Sequence[str] = ()) -> None:
            super().__init__()
            self.action = action
            self.extra_args = list(extra_args)

        def run(self) -> None:
            try:
                run_action_pipeline(self.action, extra_args=self.extra_args, on_output=self.output_received.emit)
            except Exception as error:  # pragma: no cover - 依赖外部命令与 GUI 线程
                self.action_finished.emit(False, str(error))
                return

            self.action_finished.emit(True, ACTIONS[self.action])


    class MainWindow(QMainWindow):
        TABLE_HEADERS = ["选择", "标题", "导出状态", "Audio", "Slide", "完成度", "目录", "上次扫描", "错误"]

        def __init__(self) -> None:
            super().__init__()
            self.worker: CommandWorker | None = None
            self.command_buttons: list[QPushButton] = []
            self.selection_buttons: list[QPushButton] = []
            self.todo_table = self._create_table()
            self.downloaded_table = self._create_table()
            self.log_panel = QPlainTextEdit()
            self.tabs = QTabWidget()
            self.status_bar = QStatusBar()

            self.setWindowTitle("NotebookLM 导出管理台")
            self.resize(1480, 920)

            self._build_ui()
            self.refresh_notebooks()
            self._append_log("GUI 已启动，默认显示“未操作”列表。")

        def _build_ui(self) -> None:
            root = QWidget()
            layout = QVBoxLayout(root)
            layout.setContentsMargins(12, 12, 12, 12)
            layout.setSpacing(12)

            summary_box = QGroupBox("运行目录")
            summary_layout = QVBoxLayout(summary_box)
            summary_layout.addWidget(QLabel(f"运行时数据目录：{DEFAULT_DATA_DIR}"))
            summary_layout.addWidget(QLabel(f"导出目录：{DEFAULT_EXPORT_DIR}"))
            summary_layout.addWidget(QLabel("默认进入“未操作”列表；已完整导出的 notebook 会自动归入“已下载”。"))

            layout.addWidget(summary_box)
            layout.addWidget(self._build_command_box())
            layout.addWidget(self._build_selection_box())

            self.tabs.addTab(self.todo_table, "未操作")
            self.tabs.addTab(self.downloaded_table, "已下载")
            self.tabs.setCurrentIndex(0)

            self.log_panel.setReadOnly(True)
            self.log_panel.setPlaceholderText("命令输出会实时显示在这里。")

            splitter = QSplitter(Qt.Vertical)
            splitter.addWidget(self.tabs)
            splitter.addWidget(self.log_panel)
            splitter.setStretchFactor(0, 5)
            splitter.setStretchFactor(1, 2)
            layout.addWidget(splitter, stretch=1)

            self.setCentralWidget(root)
            self.setStatusBar(self.status_bar)
            self.status_bar.showMessage("准备就绪")

            self.todo_table.itemSelectionChanged.connect(self._update_selection_buttons)
            self.downloaded_table.itemSelectionChanged.connect(self._update_selection_buttons)
            self.tabs.currentChanged.connect(lambda _index: self._update_selection_buttons())
            self.todo_table.itemDoubleClicked.connect(lambda _item: self.open_selected_output_dir())
            self.downloaded_table.itemDoubleClicked.connect(lambda _item: self.open_selected_output_dir())

        def _build_command_box(self) -> QGroupBox:
            box = QGroupBox("命令按钮")
            layout = QGridLayout(box)

            buttons = [
                ("首次初始化", lambda: self.run_action("setup")),
                ("登录", lambda: self.run_action("login")),
                ("扫描", lambda: self.run_action("scan")),
                ("导出全部已扫描", lambda: self.run_action("export")),
                ("继续未完成", lambda: self.run_action("resume")),
                ("健康检查", lambda: self.run_action("doctor")),
                ("一键全流程", lambda: self.run_action("full")),
                ("刷新列表", self.refresh_notebooks),
            ]

            for index, (label, handler) in enumerate(buttons):
                button = QPushButton(label)
                button.clicked.connect(handler)
                layout.addWidget(button, index // 4, index % 4)
                self.command_buttons.append(button)

            return box

        def _build_selection_box(self) -> QGroupBox:
            box = QGroupBox("当前 notebook 操作")
            layout = QHBoxLayout(box)

            buttons = [
                ("导出选中", self.export_selected_notebook),
                ("诊断选中", self.doctor_selected_notebook),
                ("移到未操作", self.move_checked_to_todo),
                ("移到已下载", self.move_checked_to_downloaded),
                ("删除勾选项", self.delete_checked_items),
                ("复制链接", self.copy_selected_url),
                ("打开目录", self.open_selected_output_dir),
                ("打开导出根目录", self.open_export_root_dir),
            ]

            for label, handler in buttons:
                button = QPushButton(label)
                button.clicked.connect(handler)
                if label in {"导出选中", "诊断选中", "复制链接", "打开目录"}:
                    button.setProperty("selection_mode", "single")
                elif label == "打开导出根目录":
                    button.setProperty("selection_mode", "always")
                else:
                    button.setProperty("selection_mode", "bulk")
                layout.addWidget(button)
                self.selection_buttons.append(button)

            self._update_selection_buttons()
            return box

        def _create_table(self) -> QTableWidget:
            table = QTableWidget(0, len(self.TABLE_HEADERS))
            table.setHorizontalHeaderLabels(self.TABLE_HEADERS)
            table.setSelectionBehavior(QAbstractItemView.SelectRows)
            table.setSelectionMode(QAbstractItemView.ExtendedSelection)
            table.setEditTriggers(QAbstractItemView.NoEditTriggers)
            table.setAlternatingRowColors(True)
            table.verticalHeader().setVisible(False)
            header = table.horizontalHeader()
            header.setStretchLastSection(True)
            return table

        def _append_log(self, message: str) -> None:
            if not message:
                return
            self.log_panel.appendPlainText(message)

        def _populate_table(self, table: QTableWidget, notebooks: list[NotebookSummary]) -> None:
            table.setRowCount(len(notebooks))

            for row_index, notebook in enumerate(notebooks):
                row_items = [
                    self._build_checkbox_item(notebook),
                    self._build_item(notebook.title, notebook),
                    self._build_item(notebook.export_status),
                    self._build_item(f"{notebook.audio_group_status} ({notebook.audio_item_count})"),
                    self._build_item(f"{notebook.slide_group_status} ({notebook.slide_item_count})"),
                    self._build_item(notebook.completion_text),
                    self._build_item("已生成" if notebook.output_dir_exists else "未生成"),
                    self._build_item(notebook.last_seen_at),
                    self._build_item(notebook.last_error or ""),
                ]

                for column, item in enumerate(row_items):
                    if column in (0, 1):
                        item.setData(Qt.UserRole, notebook)
                    if column in (2, 3, 4):
                        self._apply_status_color(item, row_items[column].text().split(" ", 1)[0])
                    table.setItem(row_index, column, item)

            table.resizeColumnsToContents()
            if notebooks:
                table.selectRow(0)

        def _build_item(self, text: str, notebook: NotebookSummary | None = None) -> QTableWidgetItem:
            item = QTableWidgetItem(text)
            if notebook is not None:
                item.setData(Qt.UserRole, notebook)
            return item

        def _build_checkbox_item(self, notebook: NotebookSummary) -> QTableWidgetItem:
            item = QTableWidgetItem("")
            item.setFlags(
                Qt.ItemIsUserCheckable | Qt.ItemIsEnabled | Qt.ItemIsSelectable
            )
            item.setCheckState(Qt.Unchecked)
            item.setData(Qt.UserRole, notebook)
            return item

        def _apply_status_color(self, item: QTableWidgetItem, status: str) -> None:
            colors = {
                "done": QColor("#1f7a3b"),
                "failed": QColor("#b42318"),
                "running": QColor("#b54708"),
                "pending": QColor("#175cd3"),
                "skipped": QColor("#667085"),
            }
            color = colors.get(status)
            if color is not None:
                item.setForeground(color)

        def refresh_notebooks(self) -> None:
            try:
                notebooks = load_notebook_summaries()
            except Exception as error:
                QMessageBox.critical(self, "读取失败", str(error))
                self.status_bar.showMessage("状态库读取失败")
                return

            managed = split_notebooks_for_gui(notebooks)
            todo = managed.todo
            downloaded = managed.downloaded

            self._populate_table(self.todo_table, todo)
            self._populate_table(self.downloaded_table, downloaded)
            self.tabs.setTabText(0, f"未操作 ({len(todo)})")
            self.tabs.setTabText(1, f"已下载 ({len(downloaded)})")
            self.status_bar.showMessage(
                f"共 {len(notebooks)} 个 notebook，未操作 {len(todo)} 个，已下载 {len(downloaded)} 个，旧版隐藏记录 {managed.deleted_count} 个"
            )
            self._update_selection_buttons()

        def _current_table(self) -> QTableWidget:
            return self.todo_table if self.tabs.currentIndex() == 0 else self.downloaded_table

        def _selected_notebook(self) -> NotebookSummary | None:
            table = self._current_table()
            selected_items = table.selectedItems()
            if not selected_items:
                return None
            return selected_items[0].data(Qt.UserRole)

        def _checked_notebooks(self, table: QTableWidget | None = None) -> list[NotebookSummary]:
            current_table = table or self._current_table()
            notebooks: list[NotebookSummary] = []
            seen_urls: set[str] = set()

            for row in range(current_table.rowCount()):
                item = current_table.item(row, 0)
                if item is None or item.checkState() != Qt.Checked:
                    continue
                notebook = item.data(Qt.UserRole)
                if notebook is None or notebook.url in seen_urls:
                    continue
                seen_urls.add(notebook.url)
                notebooks.append(notebook)

            return notebooks

        def _resolve_action_targets(self) -> list[NotebookSummary]:
            checked = self._checked_notebooks()
            if checked:
                return checked

            selected = self._selected_notebook()
            return [selected] if selected is not None else []

        def _update_selection_buttons(self) -> None:
            has_bulk_targets = bool(self._resolve_action_targets())
            has_single_target = self._selected_notebook() is not None
            is_busy = self.worker is not None
            for button in self.selection_buttons:
                selection_mode = str(button.property("selection_mode") or "bulk")
                if selection_mode == "always":
                    enabled = not is_busy
                elif selection_mode == "single":
                    enabled = not is_busy and has_single_target
                else:
                    enabled = not is_busy and has_bulk_targets
                button.setEnabled(enabled)

        def _set_busy_state(self, busy: bool) -> None:
            for button in self.command_buttons:
                button.setEnabled(not busy)
            self._update_selection_buttons()

        def run_action(self, action: str, extra_args: Sequence[str] = ()) -> None:
            if self.worker is not None:
                QMessageBox.information(self, "命令执行中", "当前已有命令在运行，请等待完成后再操作。")
                return

            self.worker = CommandWorker(action, extra_args)
            self.worker.output_received.connect(self._append_log)
            self.worker.action_finished.connect(self._handle_action_finished)
            self.worker.finished.connect(self._clear_worker_reference)
            self._set_busy_state(True)
            self.status_bar.showMessage(f"正在执行：{ACTIONS[action]}")
            self._append_log("")
            self._append_log(f"===== {ACTIONS[action]} =====")
            self.worker.start()

        def _handle_action_finished(self, success: bool, message: str) -> None:
            if success:
                self._append_log(f"===== {message} 执行完成 =====")
            else:
                self._append_log(f"===== 执行失败：{message} =====")
                QMessageBox.warning(self, "执行失败", message)

            self.refresh_notebooks()
            self.status_bar.showMessage("准备就绪" if success else "命令执行失败")

        def _clear_worker_reference(self) -> None:
            self.worker = None
            self._set_busy_state(False)

        def export_selected_notebook(self) -> None:
            notebook = self._selected_notebook()
            if notebook is None:
                QMessageBox.information(self, "未选择 notebook", "请先在列表中选择一个 notebook。")
                return
            self.run_action("export", ["--url", notebook.url])

        def doctor_selected_notebook(self) -> None:
            notebook = self._selected_notebook()
            if notebook is None:
                QMessageBox.information(self, "未选择 notebook", "请先在列表中选择一个 notebook。")
                return
            self.run_action("doctor", ["--url", notebook.url])

        def move_checked_to_todo(self) -> None:
            notebooks = self._resolve_action_targets()
            if not notebooks:
                QMessageBox.information(self, "未选择 notebook", "请先勾选或选择至少一个 notebook。")
                return

            update_gui_records([notebook.url for notebook in notebooks], list_name="todo", deleted=False)
            self._append_log(f"已将 {len(notebooks)} 条记录移动到“未操作”。")
            self.refresh_notebooks()

        def move_checked_to_downloaded(self) -> None:
            notebooks = self._resolve_action_targets()
            if not notebooks:
                QMessageBox.information(self, "未选择 notebook", "请先勾选或选择至少一个 notebook。")
                return

            update_gui_records([notebook.url for notebook in notebooks], list_name="downloaded", deleted=False)
            self._append_log(f"已将 {len(notebooks)} 条记录移动到“已下载”。")
            self.refresh_notebooks()

        def delete_checked_items(self) -> None:
            notebooks = self._resolve_action_targets()
            if not notebooks:
                QMessageBox.information(self, "未选择 notebook", "请先勾选或选择至少一个 notebook。")
                return

            message = (
                "⚠️ 危险操作检测！\n"
                "操作类型：永久删除 notebook 处理记录\n"
                f"影响范围：将删除 {len(notebooks)} 条 notebook 的状态库记录、artifact 状态，以及对应本地导出目录\n"
                "风险评估：删除后这些 notebook 不会再出现在 continue/resume 队列中；如需恢复，只能重新 scan/导出\n\n"
                "请确认是否继续？"
            )
            answer = QMessageBox.question(
                self,
                "确认删除",
                message,
                QMessageBox.Yes | QMessageBox.No,
                QMessageBox.No,
            )
            if answer != QMessageBox.Yes:
                return

            try:
                result = delete_notebooks_permanently(notebooks)
            except Exception as error:
                QMessageBox.critical(self, "删除失败", str(error))
                return

            self._append_log(
                f"已永久删除 {result.notebook_count} 条 notebook 记录，并清理 {result.output_dir_count} 个导出目录。"
            )
            self.refresh_notebooks()

        def copy_selected_url(self) -> None:
            notebook = self._selected_notebook()
            if notebook is None:
                QMessageBox.information(self, "未选择 notebook", "请先在列表中选择一个 notebook。")
                return

            clipboard = QApplication.clipboard()
            clipboard.setText(notebook.url)
            self.status_bar.showMessage("已复制 notebook 链接")

        def open_selected_output_dir(self) -> None:
            notebook = self._selected_notebook()
            if notebook is None:
                QMessageBox.information(self, "未选择 notebook", "请先在列表中选择一个 notebook。")
                return

            target = notebook.output_dir if notebook.output_dir_exists else DEFAULT_EXPORT_DIR
            os.startfile(target)

        def open_export_root_dir(self) -> None:
            os.startfile(DEFAULT_EXPORT_DIR)


def launch_gui() -> int:
    if PYQT5_IMPORT_ERROR is not None:
        print("未检测到 PyQt5，无法启动 GUI。")
        print("请先执行：python -m pip install PyQt5")
        return 1

    assert QApplication is not None
    app = QApplication(sys.argv)
    app.setApplicationName("NotebookLM 导出管理台")
    window = MainWindow()
    window.show()
    return app.exec_()


def main() -> int:
    args = parse_args()

    try:
        if args.action:
            run_action_pipeline(args.action, on_output=print)
            return 0

        if args.cli_menu:
            action = choose_action()
            if action == "exit":
                print("已退出。")
                return 0
            run_action_pipeline(action, on_output=print)
            return 0

        return launch_gui()
    except KeyboardInterrupt:
        print("\n已取消执行。")
        return 1
    except Exception as error:
        print(f"\n执行失败：{error}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
