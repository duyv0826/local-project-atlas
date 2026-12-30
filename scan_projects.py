#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Local Project Atlas - Zero-dependency local project catalog & health scanner.

Uses only the Python 3 standard library. Read-only: never modifies target projects.
Outputs:
  - data.json       Structured JSON summary (UTF-8)
  - atlas-data.js   Injects window.SCRATCH_ATLAS_DATA for zero-CORS file:// viewing
  - PORTFOLIO.md    Ready-to-paste annual portfolio / resume summary
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

SKIP_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
}

SOURCE_EXT_MAP = {
    ".py": "Python",
    ".js": "JavaScript",
    ".mjs": "JavaScript",
    ".cjs": "JavaScript",
    ".ts": "TypeScript",
    ".tsx": "TypeScript",
    ".jsx": "JavaScript",
    ".html": "HTML",
    ".htm": "HTML",
    ".css": "CSS",
    ".md": "Markdown",
    ".ps1": "PowerShell",
    ".psm1": "PowerShell",
    ".sh": "Shell",
    ".json": "JSON",
    ".yaml": "YAML",
    ".yml": "YAML",
    ".toml": "TOML",
    ".sql": "SQL",
    ".cs": "C#",
    ".cpp": "C++",
    ".cc": "C++",
    ".cxx": "C++",
    ".h": "C/C++ Header",
    ".hpp": "C/C++ Header",
}

TODO_SCAN_EXTS = {
    ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx",
    ".html", ".css", ".ps1", ".psm1", ".sh", ".cs", ".cpp",
    ".cc", ".h", ".hpp", ".sql",
}

MAX_TEXT_BYTES = 2 * 1024 * 1024
LARGE_FILE_THRESHOLD = 20 * 1024 * 1024

CATEGORY_ORDER = [
    "游戏与交互",
    "AI 与工程",
    "研究与文档",
    "创作与视觉",
    "缓存与临时",
]

TODO_COMMENT_PATTERN = re.compile(
    r"(?:^|[\s])(?:#|//|/\*|\*|<!--)\s*(TODO|FIXME|HACK)\b[:\s\-—]*(.*)"
)
MD_IMAGE_RE = re.compile(r"!\[[^\]]*\]\([^)]+\)")
MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
MD_CODE_RE = re.compile(r"`([^`]+)`")
MD_DECOR_RE = re.compile(r"[*_~]+")
TEMP_DIR_RE = re.compile(r"^(chrome-.*profile|_.*test|tmp|temp|cache|sandbox)$", re.IGNORECASE)


def mask_sensitive_text(text: str) -> str:
    if not text:
        return ""
    out = re.sub(r"[A-Za-z]:\\[^\s\"'`）)，,。；;]+", "<local-path>", text)
    out = re.sub(r"/(?:Users|home)/[^\s\"'`）)，,。；;]+", "<local-path>", out)
    out = re.sub(r"作者[：:\s]*[^\s（(，,。；;]+", "作者：[已脱敏]", out)
    out = re.sub(r"学号[：:\s]*\d+", "学号：[已脱敏]", out)
    out = re.sub(r"uid[：:\s]*\d+", "uid [已脱敏]", out, flags=re.IGNORECASE)
    out = re.sub(r"\b\d{8,}\b", "[ID]", out)
    return out


def load_config(out_dir: Path) -> dict[str, Any]:
    cfg_path = out_dir / "atlas.config.json"
    if not cfg_path.is_file():
        return {"category_overrides": {}, "ignore_dirs": []}
    try:
        raw = json.loads(cfg_path.read_text(encoding="utf-8"))
        return {
            "category_overrides": raw.get("category_overrides", {}) or {},
            "ignore_dirs": raw.get("ignore_dirs", []) or [],
        }
    except Exception:
        return {"category_overrides": {}, "ignore_dirs": []}


def classify_project(name: str, entry_names: list[str], overrides: dict[str, str]) -> tuple[str, bool]:
    if name in overrides:
        cat = overrides[name]
        return cat, cat == "缓存与临时"

    lower = name.lower()
    if TEMP_DIR_RE.match(name) or lower.endswith("-cache"):
        return "缓存与临时", True

    joined_entries = " ".join(entry_names).lower()
    if any(k in lower for k in ("game", "rpg", "roguelike", "story", "unity", "godot", "demo")) or "策划案" in joined_entries:
        return "游戏与交互", False
    if any(k in lower for k in ("paper", "study", "survey", "thesis", "research", "latex", "doc", "notes")):
        return "研究与文档", False
    if any(k in lower for k in ("sticker", "poster", "video", "comic", "art", "design", "flyer", "pack", "social", "media")):
        return "创作与视觉", False
    return "AI 与工程", False


def truncate_text(text: str, limit: int = 120) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    return text[: limit - 1].rstrip("，。；、,.; ") + "…"


def clean_markdown_line(line: str) -> str:
    text = line.strip()
    if not text or text.startswith("![") or text.startswith("[!["):
        return ""
    if text.startswith(">"):
        text = text.lstrip(">").strip()
    text = re.sub(r"^#{1,6}\s+", "", text)
    text = re.sub(r"^[-*+]\s+", "", text)
    text = re.sub(r"^\d+\.\s+", "", text)
    text = MD_IMAGE_RE.sub("", text)
    text = MD_LINK_RE.sub(r"\1", text)
    text = MD_CODE_RE.sub(r"\1", text)
    text = MD_DECOR_RE.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text or re.fullmatch(r"[-=:| ]+", text) or text.startswith("<"):
        return ""
    return text


def extract_text_from_markdown(path: Path) -> str:
    try:
        raw = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""
    title = ""
    body_parts: list[str] = []
    in_code = False
    for line in raw.splitlines():
        stripped = line.strip()
        if stripped.startswith("```"):
            in_code = not in_code
            continue
        if in_code or stripped.startswith("---") or (stripped.startswith("|") and stripped.endswith("|")):
            continue
        if stripped.startswith("#"):
            if not title:
                cleaned = clean_markdown_line(stripped)
                if cleaned:
                    title = cleaned
            continue
        cleaned = clean_markdown_line(stripped)
        if len(cleaned) >= 4:
            body_parts.append(cleaned)
            if len(" ".join(body_parts)) >= 110:
                break
    if title and body_parts:
        joined = f"{title}：{body_parts[0]}"
        if len(joined) < 60 and len(body_parts) > 1:
            joined = f"{joined} {body_parts[1]}"
    elif title:
        joined = title
    elif body_parts:
        joined = " ".join(body_parts)
    else:
        joined = ""
    return truncate_text(joined, 120)


def extract_comment_from_script(path: Path) -> str:
    try:
        raw = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""
    collected: list[str] = []
    in_doc = False
    doc_delim = ""
    for line in raw.splitlines()[:40]:
        s = line.strip()
        if not s or s.startswith("#!") or "coding:" in s:
            continue
        if path.suffix.lower() == ".py":
            if in_doc:
                if doc_delim in s:
                    part = s.split(doc_delim, 1)[0].strip()
                    if part:
                        collected.append(part)
                    break
                collected.append(s)
                continue
            if s.startswith('"""') or s.startswith("'''"):
                doc_delim = s[:3]
                rest = s[3:]
                if doc_delim in rest:
                    part = rest.split(doc_delim, 1)[0].strip()
                    if part:
                        collected.append(part)
                    break
                if rest.strip():
                    collected.append(rest.strip())
                in_doc = True
                continue
            if s.startswith("#"):
                collected.append(s.lstrip("#").strip())
                if len(" ".join(collected)) >= 80:
                    break
                continue
            break
        elif path.suffix.lower() in {".ps1", ".psm1", ".sh"}:
            if s.startswith("#"):
                text = s.lstrip("#").strip()
                if text and not re.fullmatch(r"[-=]+", text):
                    collected.append(text)
                if len(" ".join(collected)) >= 80:
                    break
                continue
            if s.startswith("<#") or s.startswith("."):
                continue
            if collected:
                break
        else:
            break
    return truncate_text(" ".join(collected), 120)


def extract_summary(
    project_dir: Path,
    top_entries: list[dict[str, str]],
    is_temp: bool,
    file_count: int,
    total_mb: float,
) -> str:
    if is_temp:
        return f"临时验证或缓存目录（{file_count} 个文件，{total_mb:.1f} MB），仅做基础体积与时间统计。"

    for cand in ("README.md", "readme.md", "README.MD", "Readme.md"):
        p = project_dir / cand
        if p.is_file():
            text = extract_text_from_markdown(p)
            if text:
                return text

    md_files = [project_dir / e["name"] for e in top_entries if e["type"] == "file" and e["name"].lower().endswith(".md")]
    if not md_files:
        for dp, dns, fns in os.walk(project_dir):
            dns[:] = [d for d in sorted(dns) if d not in SKIP_DIRS]
            if len(Path(dp).relative_to(project_dir).parts) > 2:
                continue
            for fn in sorted(fns):
                if fn.lower().endswith(".md"):
                    md_files.append(Path(dp) / fn)
                    break
            if md_files:
                break
    for mf in md_files[:3]:
        text = extract_text_from_markdown(mf)
        if text:
            return text

    for e in top_entries:
        if e["type"] == "file" and Path(e["name"]).suffix.lower() in {".py", ".ps1", ".sh"}:
            text = extract_comment_from_script(project_dir / e["name"])
            if text:
                return text

    sample = "、".join(e["name"] for e in top_entries[:5])
    return f"包含 {file_count} 个文件，顶层主要有：{sample}。" if sample else f"空目录（{file_count} 个文件）。"


def is_minified_file(name: str, lines: list[str]) -> bool:
    if name.lower().endswith((".min.js", ".min.css")):
        return True
    return bool(lines and any(len(line) > 500 for line in lines[:5]))


def is_test_filename(lower_fn: str) -> bool:
    if lower_fn.startswith(("test_", "verify_")) and lower_fn.endswith((".py", ".js")):
        return True
    return lower_fn.endswith(("_test.py", "_test.js", ".test.js", ".spec.js", ".test.ts", ".spec.ts"))


def detect_launch_entry(project_dir: Path, is_temp: bool) -> dict[str, str] | None:
    if is_temp:
        return None
    for rel in ("index.html", "demo/index.html"):
        if (project_dir / rel).is_file():
            return {"entry": rel, "href": f"../{project_dir.name}/{rel}"}
    top_htmls = sorted(p.name for p in project_dir.glob("*.html") if p.is_file())
    if top_htmls:
        rel = top_htmls[0]
        return {"entry": rel, "href": f"../{project_dir.name}/{rel}"}
    candidates: list[str] = []
    for dp, dns, fns in os.walk(project_dir, followlinks=False):
        dns[:] = [d for d in sorted(dns) if d not in SKIP_DIRS and d.lower() not in {"templates", "output", "outputs"}]
        if len(Path(dp).relative_to(project_dir).parts) > 2:
            continue
        for fn in sorted(fns):
            if fn.lower().endswith(".html"):
                candidates.append(str((Path(dp) / fn).relative_to(project_dir)).replace("\\", "/"))
    if candidates:
        candidates.sort(key=lambda r: (0 if any(k in r.lower() for k in ("workbench", "lab", "index")) else 1, r))
        rel = candidates[0]
        return {"entry": rel, "href": f"../{project_dir.name}/{rel}"}
    return None


def detect_test_cmd(test_files: list[str]) -> str | None:
    if not test_files:
        return None
    node_tests = [f for f in test_files if f.lower().endswith(".js")]
    py_tests = [f for f in test_files if f.lower().endswith(".py")]
    if node_tests:
        node_tests.sort(key=lambda f: (0 if "test.js" in f else 1, f))
        return f'node "{node_tests[0]}"'
    if len(py_tests) > 1 or any(f.startswith("tests/") for f in py_tests):
        return "python -m pytest"
    return f'python "{py_tests[0]}"'


def get_git_last_commit(project_dir: Path) -> str | None:
    try:
        res = subprocess.run(
            ["git", "-C", str(project_dir), "log", "-1", "--format=%h %cd %s", "--date=short"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3,
        )
        if res.returncode == 0:
            line = res.stdout.strip()
            return line if line else None
    except Exception:
        pass
    return None


def count_lines_and_todos(
    file_path: Path, rel_path: str, ext: str, size: int, scan_todo: bool
) -> tuple[int, list[dict[str, Any]], int]:
    if size > MAX_TEXT_BYTES:
        return 0, [], 0
    try:
        content = file_path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return 0, [], 0
    lines = content.splitlines()
    non_empty = sum(1 for ln in lines if ln.strip())
    todos: list[dict[str, Any]] = []
    todo_count = 0
    if scan_todo and ext in TODO_SCAN_EXTS and not is_minified_file(file_path.name, lines):
        for idx, ln in enumerate(lines, start=1):
            if "TODO" not in ln and "FIXME" not in ln and "HACK" not in ln:
                continue
            m = TODO_COMMENT_PATTERN.search(ln)
            if not m:
                continue
            todo_count += 1
            if len(todos) < 10:
                todos.append({
                    "file": rel_path.replace("\\", "/"),
                    "line": idx,
                    "tag": m.group(1),
                    "text": truncate_text(ln.strip(), 110),
                })
    return non_empty, todos, todo_count


def compute_health(
    is_temp: bool,
    has_readme: bool,
    has_git: bool,
    has_tests: bool,
    large_files: list[dict[str, Any]],
    todo_count: int,
    loc: int,
    file_count: int,
) -> tuple[int | None, list[dict[str, str]]]:
    if is_temp:
        return None, [{"level": "info", "text": "临时/缓存目录，不参与工程健康度评分"}]

    score = 100
    notes: list[dict[str, str]] = []
    if not has_readme:
        score -= 18
        notes.append({"level": "warn", "text": "缺少 README.md，建议补齐背景说明与运行命令"})
    else:
        notes.append({"level": "ok", "text": "已配备 README 文档"})

    if not has_git:
        score -= 15
        notes.append({"level": "warn", "text": "未初始化 Git 仓库，迭代缺少版本回滚保护"})
    else:
        notes.append({"level": "ok", "text": "已启用 Git 版本控制"})

    if not has_tests:
        if loc >= 150 or file_count >= 10:
            score -= 12
            notes.append({"level": "warn", "text": "未检测到自动化测试（tests/、test_* 或 verify_*）"})
        else:
            score -= 5
            notes.append({"level": "info", "text": "轻量化目录，暂无自动化测试"})
    else:
        notes.append({"level": "ok", "text": "包含测试或校验脚本"})

    if large_files:
        max_mb = max(f["bytes"] for f in large_files) / (1024 * 1024)
        score -= 15 if max_mb >= 100 else 10
        notes.append({
            "level": "danger" if max_mb >= 100 else "warn",
            "text": f"存在 {len(large_files)} 个超过 20 MB 的大文件（最大 {max_mb:.1f} MB），建议外置归档或走 Git LFS",
        })

    if todo_count > 0:
        score -= min(10, 2 + (todo_count // 3) * 2)
        notes.append({"level": "info", "text": f"注释中检测到 {todo_count} 处 TODO/FIXME/HACK 标记"})

    return max(0, min(100, score)), notes


def scan_project(project_dir: Path, overrides: dict[str, str], privacy: bool) -> dict[str, Any]:
    name = project_dir.name
    top_entries: list[dict[str, str]] = []
    try:
        raw_entries = sorted(project_dir.iterdir(), key=lambda p: (0 if p.is_dir() else 1, p.name.lower()))
    except OSError:
        raw_entries = []

    has_git = False
    has_readme = False
    has_tests = False
    for entry in raw_entries:
        if entry.name == ".git":
            has_git = True
            continue
        if entry.name in SKIP_DIRS:
            continue
        if entry.is_file() and entry.name.lower() == "readme.md":
            has_readme = True
        if entry.is_dir() and entry.name.lower() in {"test", "tests", "__tests__"}:
            has_tests = True
        if len(top_entries) < 12:
            top_entries.append({"name": entry.name, "type": "dir" if entry.is_dir() else "file"})

    category, is_temp = classify_project(name, [e["name"] for e in top_entries], overrides)

    file_count = 0
    dir_count = 0
    total_bytes = 0
    latest_mtime = project_dir.stat().st_mtime if project_dir.exists() else 0.0
    lang_lines: Counter[str] = Counter()
    lang_files: Counter[str] = Counter()
    all_files: list[dict[str, Any]] = []
    test_files: list[str] = []
    todos: list[dict[str, Any]] = []
    todo_count = 0

    for dp, dns, fns in os.walk(project_dir, followlinks=False):
        dp_path = Path(dp)
        if ".git" in dns and dp_path == project_dir:
            has_git = True
        dns[:] = [d for d in sorted(dns) if d not in SKIP_DIRS]
        dir_count += len(dns)
        if any(d.lower() in {"test", "tests", "__tests__"} for d in dns):
            has_tests = True
        for fn in fns:
            fp = dp_path / fn
            if fp.is_symlink():
                continue
            try:
                st = fp.stat()
            except OSError:
                continue
            size = st.st_size
            file_count += 1
            total_bytes += size
            if st.st_mtime > latest_mtime:
                latest_mtime = st.st_mtime
            rel = str(fp.relative_to(project_dir)).replace("\\", "/")
            all_files.append({"path": rel, "bytes": size})
            if is_test_filename(fn.lower()):
                has_tests = True
                test_files.append(rel)
            if not is_temp:
                ext = fp.suffix.lower()
                if ext in SOURCE_EXT_MAP:
                    loc, file_todos, file_todo_cnt = count_lines_and_todos(fp, rel, ext, size, True)
                    lang = SOURCE_EXT_MAP[ext]
                    lang_lines[lang] += loc
                    lang_files[lang] += 1
                    todo_count += file_todo_cnt
                    if len(todos) < 10 and file_todos:
                        todos.extend(file_todos[: 10 - len(todos)])

    all_files.sort(key=lambda x: x["bytes"], reverse=True)
    top_files = all_files[:5]
    large_files = [f for f in all_files if f["bytes"] >= LARGE_FILE_THRESHOLD]
    total_loc = sum(lang_lines.values())
    languages = [
        {"name": lang, "lines": lines, "files": lang_files[lang], "pct": round((lines / total_loc) * 100, 1) if total_loc else 0.0}
        for lang, lines in lang_lines.most_common(6)
    ]
    total_mb = round(total_bytes / (1024 * 1024), 2)
    mtime_dt = dt.datetime.fromtimestamp(latest_mtime) if latest_mtime > 0 else dt.datetime.now()
    summary = extract_summary(project_dir, top_entries, is_temp, file_count, total_mb)
    if privacy:
        summary = mask_sensitive_text(summary)

    launch_info = detect_launch_entry(project_dir, is_temp)
    test_cmd = detect_test_cmd(test_files) if not is_temp else None
    git_last_commit = get_git_last_commit(project_dir) if has_git else None
    if privacy and git_last_commit:
        git_last_commit = mask_sensitive_text(git_last_commit)

    health_score, health_notes = compute_health(
        is_temp, has_readme, has_git, has_tests, large_files, todo_count, total_loc, file_count
    )

    return {
        "name": name,
        "path": f"~/workspace/{name}" if privacy else str(project_dir),
        "category": category,
        "is_temp_or_cache": is_temp,
        "file_count": file_count,
        "dir_count": dir_count,
        "total_bytes": total_bytes,
        "total_mb": total_mb,
        "last_modified": mtime_dt.strftime("%Y-%m-%dT%H:%M:%S"),
        "last_modified_date": mtime_dt.strftime("%Y-%m-%d"),
        "has_git": has_git,
        "git_last_commit": git_last_commit,
        "has_readme": has_readme,
        "has_tests": has_tests,
        "test_cmd": test_cmd,
        "launch_entry": launch_info["entry"] if launch_info else None,
        "launch_href": launch_info["href"] if launch_info else None,
        "summary": summary,
        "loc": total_loc,
        "languages": languages,
        "top_files": top_files,
        "large_file_count": len(large_files),
        "top_entries": top_entries,
        "todo_count": todo_count,
        "todos": todos,
        "health_score": health_score,
        "health_notes": health_notes,
    }


def generate_portfolio_markdown(data: dict[str, Any]) -> str:
    s = data["summary"]
    lines = [
        "# Local Project Portfolio（自动汇总）",
        "",
        f"> 生成时间：{data['generated_at']} ｜ 来源：`{data['root_path']}`",
        "> 可直接摘取用于简历项目经历、年终复盘或 GitHub Profile。",
        "",
        "## 总览",
        "",
        f"- **有效项目**：{s['active_projects']} 个（累计 {s['total_files']:,} 个文件 / {s['total_loc']:,} 行非空源码与文档）",
        f"- **可打开的交互式入口**：{s['launchable_count']} 个",
        f"- **工程健康度**：Git {s['git_count']}/{s['active_projects']} ({s['git_pct']}%) · README {s['readme_count']}/{s['active_projects']} ({s['readme_pct']}%) · 测试 {s['test_count']}/{s['active_projects']} · 平均分 {s['avg_health']} / 100",
        "",
    ]
    for cat in ("游戏与交互", "AI 与工程", "研究与文档", "创作与视觉"):
        items = [p for p in data["projects"] if p["category"] == cat and not p["is_temp_or_cache"]]
        if not items:
            continue
        lines.append(f"## {cat}（{len(items)} 项）")
        lines.append("")
        for p in items:
            top_lang = p["languages"][0]["name"] if p["languages"] else "综合资产"
            flags = []
            if p["launch_entry"]:
                flags.append(f"可打开 `{p['launch_entry']}`")
            if p["has_tests"]:
                flags.append("含测试")
            if p["has_git"]:
                flags.append("Git")
            meta_str = " · ".join([top_lang, f"{p['loc']:,} 行", f"{p['total_mb']:.1f} MB", p["last_modified_date"], *flags])
            lines.append(f"- **`{p['name']}`**（{meta_str}）")
            lines.append(f"  - {p['summary']}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def scan_root(root_path: Path, out_dir: Path, privacy: bool) -> dict[str, Any]:
    cfg = load_config(out_dir)
    overrides = cfg["category_overrides"]
    ignored = {out_dir.name, *cfg["ignore_dirs"]}

    projects: list[dict[str, Any]] = []
    loose_files: list[dict[str, Any]] = []

    for item in sorted(root_path.iterdir(), key=lambda p: p.name.lower()):
        if item.name in ignored:
            continue
        if item.is_dir():
            projects.append(scan_project(item, overrides, privacy))
        elif item.is_file():
            try:
                st = item.stat()
                loose_files.append({
                    "name": item.name,
                    "path": f"~/workspace/{item.name}" if privacy else str(item),
                    "bytes": st.st_size,
                    "last_modified": dt.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%dT%H:%M:%S"),
                })
            except OSError:
                continue

    projects.sort(key=lambda p: p["last_modified"], reverse=True)
    active_projects = [p for p in projects if not p["is_temp_or_cache"]]
    temp_projects = [p for p in projects if p["is_temp_or_cache"]]

    total_bytes = sum(p["total_bytes"] for p in projects) + sum(f["bytes"] for f in loose_files)
    active_bytes = sum(p["total_bytes"] for p in active_projects)
    total_files = sum(p["file_count"] for p in projects) + len(loose_files)
    total_loc = sum(p["loc"] for p in active_projects)
    git_count = sum(1 for p in active_projects if p["has_git"])
    readme_count = sum(1 for p in active_projects if p["has_readme"])
    test_count = sum(1 for p in active_projects if p["has_tests"])
    launchable_count = sum(1 for p in active_projects if p["launch_entry"])
    total_todos = sum(p["todo_count"] for p in active_projects)
    health_scores = [p["health_score"] for p in active_projects if p["health_score"] is not None]
    avg_health = round(sum(health_scores) / len(health_scores), 1) if health_scores else 0.0

    cat_map: dict[str, dict[str, Any]] = {
        cat: {"category": cat, "count": 0, "total_bytes": 0, "total_mb": 0.0, "loc": 0}
        for cat in CATEGORY_ORDER
    }
    for p in projects:
        c = p["category"]
        cat_map.setdefault(c, {"category": c, "count": 0, "total_bytes": 0, "total_mb": 0.0, "loc": 0})
        cat_map[c]["count"] += 1
        cat_map[c]["total_bytes"] += p["total_bytes"]
        cat_map[c]["loc"] += p["loc"]
    category_stats = []
    for c_info in cat_map.values():
        if c_info["count"] > 0:
            c_info["total_mb"] = round(c_info["total_bytes"] / (1024 * 1024), 2)
            category_stats.append(c_info)

    activity_dates: dict[str, list[str]] = defaultdict(list)
    for p in projects:
        activity_dates[p["last_modified_date"]].append(p["name"])

    if projects:
        latest_date = dt.date.fromisoformat(projects[0]["last_modified_date"])
        month_start = dt.date(latest_date.year, latest_date.month, 1)
        next_month = (month_start.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
        num_days = (next_month - month_start).days
    else:
        today = dt.date.today()
        month_start = dt.date(today.year, today.month, 1)
        num_days = 31

    daily_activity = [
        {
            "date": (month_start + dt.timedelta(days=d)).strftime("%Y-%m-%d"),
            "day": (month_start + dt.timedelta(days=d)).day,
            "count": len(activity_dates.get((month_start + dt.timedelta(days=d)).strftime("%Y-%m-%d"), [])),
            "projects": activity_dates.get((month_start + dt.timedelta(days=d)).strftime("%Y-%m-%d"), []),
        }
        for d in range(num_days)
    ]

    top_space = sorted(projects, key=lambda p: p["total_bytes"], reverse=True)[:5]
    top_space_items = [
        {
            "name": p["name"],
            "category": p["category"],
            "total_bytes": p["total_bytes"],
            "total_mb": p["total_mb"],
            "pct": round((p["total_bytes"] / total_bytes) * 100, 1) if total_bytes else 0.0,
            "is_temp_or_cache": p["is_temp_or_cache"],
        }
        for p in top_space
    ]
    missing_git = [p["name"] for p in active_projects if not p["has_git"]]
    missing_readme = [p["name"] for p in active_projects if not p["has_readme"]]

    insights = {
        "top_space": top_space_items,
        "missing_git_count": len(missing_git),
        "missing_git": missing_git,
        "missing_readme_count": len(missing_readme),
        "missing_readme": missing_readme,
        "large_file_projects": [
            {"name": p["name"], "count": p["large_file_count"], "total_mb": p["total_mb"]}
            for p in active_projects
            if p["large_file_count"] > 0
        ],
        "temp_mb": round(sum(p["total_bytes"] for p in temp_projects) / (1024 * 1024), 2),
        "recommendations": [
            f"仅 {git_count}/{len(active_projects)} 个有效项目启用了 Git，建议给主力代码仓库补齐 git init 与 .gitignore。"
            if git_count < len(active_projects) else "所有有效项目均已启用 Git 版本控制。",
            f"磁盘占用前三名合计占总体积的 {round(sum(x['total_bytes'] for x in top_space[:3]) / total_bytes * 100, 1) if total_bytes else 0}%，定期归档模型权重与调试缓存可大幅瘦身。",
            f"共 {len(missing_readme)} 个有效项目缺少 README.md，补充三行背景与启动说明能显著降低日后复盘成本。"
            if missing_readme else "所有有效项目均已配备 README.md。",
        ],
    }

    return {
        "generated_at": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "root_path": "~/workspace" if privacy else str(root_path),
        "activity_month": month_start.strftime("%Y-%m"),
        "summary": {
            "total_projects": len(projects),
            "active_projects": len(active_projects),
            "temp_projects": len(temp_projects),
            "loose_file_count": len(loose_files),
            "total_files": total_files,
            "total_bytes": total_bytes,
            "total_mb": round(total_bytes / (1024 * 1024), 2),
            "active_mb": round(active_bytes / (1024 * 1024), 2),
            "total_loc": total_loc,
            "git_count": git_count,
            "readme_count": readme_count,
            "test_count": test_count,
            "launchable_count": launchable_count,
            "avg_health": avg_health,
            "total_todos": total_todos,
            "most_recent_project": active_projects[0]["name"] if active_projects else "-",
            "git_pct": round((git_count / len(active_projects)) * 100, 1) if active_projects else 0.0,
            "readme_pct": round((readme_count / len(active_projects)) * 100, 1) if active_projects else 0.0,
        },
        "category_stats": category_stats,
        "daily_activity": daily_activity,
        "insights": insights,
        "loose_files": loose_files,
        "projects": projects,
    }


def main() -> int:
    script_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Scan a local folder of projects and build an offline atlas dashboard.")
    parser.add_argument("--root", type=Path, default=script_dir.parent, help="Root folder containing project directories")
    parser.add_argument("--out", type=Path, default=script_dir, help="Output directory for data.json, atlas-data.js, PORTFOLIO.md")
    parser.add_argument("--privacy", action="store_true", help="Mask local paths and common personal identifiers in exported files")
    args = parser.parse_args()

    root_path = args.root.resolve()
    out_dir = args.out.resolve()
    if not root_path.is_dir():
        print(f"[Error] Root directory does not exist: {root_path}", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    data = scan_root(root_path, out_dir, args.privacy)
    json_text = json.dumps(data, ensure_ascii=False, indent=2)

    (out_dir / "data.json").write_text(json_text, encoding="utf-8")
    (out_dir / "atlas-data.js").write_text(f"window.SCRATCH_ATLAS_DATA = {json_text};\n", encoding="utf-8")
    (out_dir / "PORTFOLIO.md").write_text(generate_portfolio_markdown(data), encoding="utf-8")

    s = data["summary"]
    print(f"Scanned {s['total_projects']} projects (active {s['active_projects']} / temp {s['temp_projects']}), "
          f"{s['total_loc']:,} LOC, {s['total_mb']:.2f} MB, Git {s['git_pct']}%, README {s['readme_pct']}%, "
          f"avg health {s['avg_health']}/100, privacy={args.privacy}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
