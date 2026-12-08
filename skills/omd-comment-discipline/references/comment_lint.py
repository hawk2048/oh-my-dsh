#!/usr/bin/env python3
"""comment_lint.py — 通用注释规范检查器（零依赖，Python 3.8+）。

目的：把「注释规范」从一篇要人记住的文档，变成一个能退出 1 的命令。
它不判断注释写得对不对（那要人读实现），只查**可机判的违规**：

  date-stamp        注释里的日期戳           // 2026-11-04 用户要求改过
  author-tag        署名 / 日期头            /// @author 张三
  dead-code         被注释掉的代码            // int x = 1;
  decoration        装饰线 / emoji / 边框      // ==========
  orphan-todo       无主 TODO/FIXME           // TODO: 优化
  wording           禁用词与符号（可配）       判据 / 「」
  process-narrative 过程叙事（可配）           实测 / 踩坑 / 用户要求
  param-contract    @param 名字与声明不符       @param foo 但函数没有 foo

配置从文件来（默认找 .omd/comments.json 或 comment-lint.json，向上查找）：

  python3 comment_lint.py src/ --rules .omd/comments.json
  python3 comment_lint.py --emit-template .omd/comments.json   # 生成起始规则
  python3 comment_lint.py --explain                            # 每条规则查什么

退出码：0 通过；1 有 error 级命中（warn 不阻塞但会列出）；2 用法错误。
只读，不改文件。
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

EXIT_OK = 0
EXIT_HITS = 1
EXIT_USAGE = 2

# --------------------------------------------------------------------------
# 语言与注释语法
# --------------------------------------------------------------------------

C_STYLE_EXTS = {
    ".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx", ".ipp", ".inl",
    ".m", ".mm", ".qml", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
    ".java", ".cs", ".go", ".rs", ".kt", ".kts", ".swift", ".dart", ".php",
}
HASH_STYLE_EXTS = {".py", ".sh", ".bash", ".zsh", ".rb", ".pl", ".ps1"}

DEFAULT_EXCLUDE_DIRS = [
    ".git", ".hg", ".svn", "node_modules", "build", "build-*", "dist", "out",
    "vendor", "third_party", "3rdparty", "external", ".dshwolf", ".cache", "generated", "gen",
    "__pycache__", ".venv", "venv", "tmp", ".tmp",
]

# --------------------------------------------------------------------------
# 默认规则
# --------------------------------------------------------------------------

DEFAULT_RULES: Dict[str, dict] = {
    "date-stamp": {"severity": "error"},
    "author-tag": {"severity": "error", "allow": ["@version"]},
    "dead-code": {"severity": "error"},
    "decoration": {"severity": "error"},
    "orphan-todo": {"severity": "warn"},
    "wording": {"severity": "warn", "bannedWords": [], "bannedChars": []},
    "process-narrative": {"severity": "warn", "words": []},
    "param-contract": {"severity": "error"},
}

RULE_HELP: Dict[str, str] = {
    "date-stamp": "注释里的日期戳（20xx-xx-xx）；C 头文件的 @version 日期例外",
    "author-tag": "注释里的 @author / @date / @version（可在 allow 里放行）",
    "dead-code": "被注释掉的代码行（以 ; { } 结尾，或以 if/for/return 等开头且带代码标点）",
    "decoration": "装饰性分隔线、ASCII 边框、emoji",
    "orphan-todo": "没有责任人和动作的 TODO/FIXME/XXX/HACK（格式可配）",
    "wording": "配置里的禁用词与禁用符号（bannedWords / bannedChars）",
    "process-narrative": "配置里的过程叙事词（实测 / 踩坑 / 用户要求 …）",
    "param-contract": "@param 的名字在后续声明里找不到",
}

DEFAULT_TODO_FORMAT = (
    r"^(?:TODO|FIXME|XXX|HACK)\s*[（(]\s*[@\w\u4e00-\u9fa5.\-]+\s*"
    r"(?:[,，]\s*[^)）]+)?\s*[)）]\s*[:：]\s*\S+"
)
ALT_TODO_FORMAT = r"^@todo\s+\S+\s+\S+\s+\S+"

DATE_RE = re.compile(r"(?<!\d)20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}(?!\d)")
AUTHOR_TAG_RE = re.compile(r"@(author|date|version)\b")
TODO_TAG_RE = re.compile(r"\b(TODO|FIXME|XXX|HACK)\b")
PURE_DECOR_RE = re.compile(
    r"^[=/\-*#~_+─│┌┐└┘├┤┬┴┼━┃┏┓┗┛┣┫┳┻╋═║╔╗╚╝╠╣╦╩╬\s]+$"
)
DECOR_RUN_RE = re.compile(r"([=\-*#~_+])\1{5,}")
CJK_RE = re.compile(r"[\u4e00-\u9fff]")
CODE_HINT_RE = re.compile(r"[=();{}\[\]<>]|::|->|\+\+")
EMOJI_RE = re.compile(
    "[\U0001F300-\U0001FAFF\U0001F000-\U0001F2FF\u2600-\u27BF\u2B00-\u2BFF\uFE0F]"
)
DEAD_END_RE = re.compile(r"[;{}]\s*$")
DEAD_START_RE = re.compile(
    r"^(?:if|for|while|switch|case|else|do|try|catch|return|break|continue"
    r"|#include|#define|import|from|class|def|function|const|let|var|public"
    r"|private|protected|static|void|int|float|double|bool|auto|struct|enum"
    r"|using|namespace|template|std::|lambda|fn|impl|pub)\b"
)
PARAM_RE = re.compile(r"[\\@]param\s*(?:\[[^\]]*\])?\s+(\w+)")
LOOKAHEAD_LINES = 40


# --------------------------------------------------------------------------
# 数据结构
# --------------------------------------------------------------------------


@dataclass
class Hit:
    file: str
    line: int
    rule: str
    severity: str
    message: str
    comment: str

    def as_dict(self) -> dict:
        return {
            "file": self.file,
            "line": self.line,
            "rule": self.rule,
            "severity": self.severity,
            "message": self.message,
            "comment": self.comment,
        }


@dataclass
class FileScan:
    path: str
    ext: str
    lines: List[str]
    comments: List[Tuple[int, str]] = field(default_factory=list)
    comment_lines: set = field(default_factory=set)


# --------------------------------------------------------------------------
# 配置
# --------------------------------------------------------------------------


def default_config() -> dict:
    return {
        "version": 1,
        "includeExtensions": [],
        "excludeDirs": list(DEFAULT_EXCLUDE_DIRS),
        "excludeGlobs": [],
        "rules": {name: dict(cfg) for name, cfg in DEFAULT_RULES.items()},
    }


def merge_config(base: dict, extra: dict) -> dict:
    merged = dict(base)
    for key, value in extra.items():
        if key == "rules" and isinstance(value, dict):
            rules = {name: dict(cfg) for name, cfg in base.get("rules", {}).items()}
            for name, cfg in value.items():
                if isinstance(cfg, dict):
                    rules.setdefault(name, {}).update(cfg)
                else:  # 允许 "rule": false 关掉
                    rules[name] = {"enabled": bool(cfg)}
            merged["rules"] = rules
        else:
            merged[key] = value
    return merged


def find_rules_file(start: str) -> Optional[str]:
    names = (".omd/comments.json", "comment-lint.json", ".commentlint.json")
    here = os.path.abspath(start)
    if os.path.isfile(here):
        here = os.path.dirname(here)
    while True:
        for name in names:
            candidate = os.path.join(here, name)
            if os.path.isfile(candidate):
                return candidate
        parent = os.path.dirname(here)
        if parent == here:
            return None
        here = parent


def load_config(rules_path: Optional[str], start: str) -> Tuple[dict, Optional[str]]:
    config = default_config()
    path = rules_path or find_rules_file(start)
    if not path:
        return config, None
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except OSError as exc:
        print(f"comment_lint: 读不到规则文件 {path}: {exc}", file=sys.stderr)
        raise SystemExit(EXIT_USAGE)
    except json.JSONDecodeError as exc:
        print(f"comment_lint: 规则文件不是合法 JSON {path}: {exc}", file=sys.stderr)
        raise SystemExit(EXIT_USAGE)
    if not isinstance(data, dict):
        print(f"comment_lint: 规则文件顶层必须是对象：{path}", file=sys.stderr)
        raise SystemExit(EXIT_USAGE)
    unknown = [n for n in data.get("rules", {}) if n not in DEFAULT_RULES]
    for name in unknown:
        print(f"comment_lint: 忽略未知规则 {name!r}（用 --explain 看可用规则）", file=sys.stderr)
    return merge_config(config, data), path


# --------------------------------------------------------------------------
# 注释提取
# --------------------------------------------------------------------------


def _flush_block(buf: List[str], start_line: int, out: List[Tuple[int, str]]) -> None:
    for offset, line in enumerate(buf):
        text = line.strip()
        if text:
            out.append((start_line + offset, text))


def extract_c_style(lines: List[str]) -> List[Tuple[int, str]]:
    out: List[Tuple[int, str]] = []
    in_block = False
    block_start = 0
    block_buf: List[str] = []

    for lineno, line in enumerate(lines, 1):
        j = 0
        length = len(line)
        while j < length:
            if in_block:
                end = line.find("*/", j)
                if end == -1:
                    block_buf.append(line[j:])
                    j = length
                else:
                    block_buf.append(line[j:end])
                    _flush_block(block_buf, block_start, out)
                    block_buf = []
                    in_block = False
                    j = end + 2
                continue

            ch = line[j]
            if ch in "\"'`":
                quote = ch
                j += 1
                while j < length:
                    if line[j] == "\\":
                        j += 2
                        continue
                    if line[j] == quote:
                        j += 1
                        break
                    j += 1
                continue
            if ch == "/" and j + 1 < length and line[j + 1] == "/":
                out.append((lineno, line[j + 2:].strip()))
                break
            if ch == "/" and j + 1 < length and line[j + 1] == "*":
                in_block = True
                block_start = lineno
                block_buf = []
                j += 2
                continue
            j += 1

    if in_block:
        _flush_block(block_buf, block_start, out)
    return [(line, text) for line, text in out if text]


def extract_hash_style(lines: List[str]) -> List[Tuple[int, str]]:
    out: List[Tuple[int, str]] = []
    triple: Optional[str] = None
    for lineno, line in enumerate(lines, 1):
        if lineno == 1 and line.startswith("#!"):
            continue
        if triple:
            if triple in line:
                triple = None
            continue
        opened = re.search(r'("""|\'\'\')', line)
        if opened:
            rest = line.split(opened.group(1), 1)[1]
            if opened.group(1) not in rest:
                triple = opened.group(1)
            continue
        quote = None
        j = 0
        length = len(line)
        while j < length:
            ch = line[j]
            if quote:
                if ch == "\\":
                    j += 2
                    continue
                if ch == quote:
                    quote = None
                j += 1
                continue
            if ch in "\"'`":
                quote = ch
                j += 1
                continue
            if ch == "#":
                text = line[j + 1:].strip()
                if text:
                    out.append((lineno, text))
                break
            j += 1
    return out


def extract_comments(scan: FileScan) -> None:
    if scan.ext in HASH_STYLE_EXTS:
        scan.comments = extract_hash_style(scan.lines)
    else:
        scan.comments = extract_c_style(scan.lines)
    scan.comment_lines = {line for line, _ in scan.comments}


# --------------------------------------------------------------------------
# 规则
# --------------------------------------------------------------------------


def rule_date_stamp(text: str, ctx: dict) -> List[Tuple[int, str]]:
    if not DATE_RE.search(text):
        return []
    if ctx["ext"] in {".c", ".h", ".m", ".hpp", ".hh", ".hxx", ".ipp", ".inl"} and "@version" in text:
        return []  # 规范允许 C 文件头保留 @version YYYY-MM-DD
    return [(0, "注释含日期戳：用 git 记录时间，注释里不写日期")]


def rule_author_tag(text: str, ctx: dict) -> List[Tuple[int, str]]:
    allow = ctx["cfg"].get("allow", ["@version"])
    hits = []
    for match in AUTHOR_TAG_RE.finditer(text):
        tag = match.group(0)
        if tag in allow:
            continue
        hits.append((0, f"注释含署名/日期头 {tag}：git blame 是权威，注释里的会过期"))
    return hits


def rule_dead_code(text: str, ctx: dict) -> List[Tuple[int, str]]:
    stripped = text.strip()
    if not stripped or stripped.startswith("@"):
        return []
    # 带中文的多半是散文（"if 用户未登录则提示"），不按死代码算
    if CJK_RE.search(stripped):
        return []
    if re.search(r"Copyright|License|WARRANTIES|SPDX-License-Identifier", stripped, re.I):
        return []  # 许可证/版权正文不是被注释掉的代码
    keyword_start = bool(DEAD_START_RE.match(stripped))
    code_hint = bool(CODE_HINT_RE.search(stripped))
    ends_semicolon = stripped.endswith(";")
    ends_brace = bool(re.search(r"[{}]\s*$", stripped))
    if ends_semicolon and (code_hint or keyword_start):
        return [(0, "被注释掉的代码：删除，靠 git 找回")]
    if ends_brace and keyword_start and code_hint:
        return [(0, "被注释掉的代码：删除，靠 git 找回")]
    if keyword_start and code_hint and ("(" in stripped or "=" in stripped):
        return [(0, "被注释掉的代码：删除，靠 git 找回")]
    if re.match(r"^[A-Za-z_][\w.:]*(?:\(.*\))?\s*\{$", stripped):
        return [(0, "被注释掉的代码：删除，靠 git 找回")]
    return []


def rule_decoration(text: str, ctx: dict) -> List[Tuple[int, str]]:
    hits = []
    stripped = text.strip()
    if (PURE_DECOR_RE.match(stripped) and len(stripped) >= 4) or DECOR_RUN_RE.search(stripped):
        hits.append((0, "装饰性分隔线：注释不画线，分节用空行或标题"))
    if EMOJI_RE.search(stripped):
        hits.append((0, "注释含 emoji：不用表情符号"))
    return hits


def rule_orphan_todo(text: str, ctx: dict) -> List[Tuple[int, str]]:
    match = TODO_TAG_RE.search(text)
    if not match:
        return []
    tail = text[match.start():].strip()
    custom = ctx["cfg"].get("format")
    patterns = [custom] if custom else [DEFAULT_TODO_FORMAT, ALT_TODO_FORMAT]
    for pattern in patterns:
        try:
            if re.match(pattern, tail):
                return []
        except re.error:
            continue
    return [(0, "无主 TODO：写成 TODO(责任人, 期限): 具体动作，或删掉")]


def rule_wording(text: str, ctx: dict) -> List[Tuple[int, str]]:
    hits = []
    for word in ctx["cfg"].get("bannedWords", []) or []:
        if word and word in text:
            hits.append((0, f"禁用词 {word!r}：按注释规范的用词表改掉"))
    for char in ctx["cfg"].get("bannedChars", []) or []:
        if char and char in text:
            hits.append((0, f"禁用符号 {char!r}：改用规范的符号"))
    return hits


def rule_process_narrative(text: str, ctx: dict) -> List[Tuple[int, str]]:
    hits = []
    for word in ctx["cfg"].get("words", []) or []:
        if word and word in text:
            hits.append((0, f"过程叙事 {word!r}：过程事实进文档，不进代码注释"))
    return hits


def rule_param_contract(text: str, ctx: dict) -> List[Tuple[int, str]]:
    """@param 的名字必须出现在后续声明里；本函数返回占位，实际在文件级检查。"""
    return []


RULE_FUNCS = {
    "date-stamp": rule_date_stamp,
    "author-tag": rule_author_tag,
    "dead-code": rule_dead_code,
    "decoration": rule_decoration,
    "orphan-todo": rule_orphan_todo,
    "wording": rule_wording,
    "process-narrative": rule_process_narrative,
}


def check_param_contracts(scan: FileScan, cfg: dict, enabled_rules: Sequence[str]) -> List[Hit]:
    if "param-contract" not in enabled_rules:
        return []
    hits: List[Hit] = []
    for lineno, text in scan.comments:
        for match in PARAM_RE.finditer(text):
            name = match.group(1) or match.group(2)
            if not name:
                continue
            found = False
            scan_lines = 0
            for idx in range(lineno, min(len(scan.lines), lineno + LOOKAHEAD_LINES)):
                candidate = scan.lines[idx]
                if (idx + 1) in scan.comment_lines:
                    continue
                if not candidate.strip():
                    continue
                scan_lines += 1
                if re.search(r"\b" + re.escape(name) + r"\b", candidate):
                    found = True
                    break
                if scan_lines >= 12:
                    break
            if not found:
                hits.append(
                    Hit(
                        scan.path,
                        lineno,
                        "param-contract",
                        cfg["rules"]["param-contract"].get("severity", "error"),
                        f"@param {name} 在后续声明里找不到：要么参数没了，要么名字变了",
                        text,
                    )
                )
    return hits


# --------------------------------------------------------------------------
# 文件遍历
# --------------------------------------------------------------------------


def glob_match(rel: str, pattern: str) -> bool:
    """按相对路径匹配排除规则；`**/x/**` 与 `x/**` 等价，后者也从任意层开始匹配。"""
    p = pattern[3:] if pattern.startswith("**/") else pattern
    if p.endswith("/**"):
        base = p[:-3]
        if rel == base or rel.startswith(base + "/"):
            return True
        return ("/" + base + "/") in ("/" + rel + "/")
    if fnmatch.fnmatch(rel, p):
        return True
    parts = rel.split("/")
    for index in range(1, len(parts)):
        if fnmatch.fnmatch("/".join(parts[index:]), p):
            return True
    return False


def is_excluded(path: str, root: str, config: dict) -> bool:
    rel = os.path.relpath(path, root).replace(os.sep, "/")
    for part in rel.split("/"):
        for pattern in config.get("excludeDirs") or []:
            if fnmatch.fnmatch(part, pattern):
                return True
    for pattern in config.get("excludeGlobs") or []:
        if glob_match(rel, pattern):
            return True
    return False


def iter_files(targets: Iterable[str], config: dict) -> Iterable[str]:
    include = [ext.lower() for ext in config.get("includeExtensions") or []]
    for target in targets:
        if os.path.isfile(target):
            ext = os.path.splitext(target)[1].lower()
            if (not include or ext in include) and ext in C_STYLE_EXTS | HASH_STYLE_EXTS:
                yield target
            continue
        root = os.path.abspath(target)
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(
                d for d in dirnames if not is_excluded(os.path.join(dirpath, d), root, config)
            )
            for name in sorted(filenames):
                path = os.path.join(dirpath, name)
                ext = os.path.splitext(name)[1].lower()
                if ext not in C_STYLE_EXTS | HASH_STYLE_EXTS:
                    continue
                if include and ext not in include:
                    continue
                yield path


def read_lines(path: str) -> Optional[List[str]]:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            return handle.read().splitlines()
    except OSError as exc:
        print(f"comment_lint: 跳过读不到的文件 {path}: {exc}", file=sys.stderr)
        return None


# --------------------------------------------------------------------------
# 主检查
# --------------------------------------------------------------------------


def enabled_rule_names(config: dict) -> List[str]:
    names = []
    for name, cfg in config["rules"].items():
        if name not in RULE_FUNCS and name != "param-contract":
            continue
        if isinstance(cfg, dict) and cfg.get("enabled") is False:
            continue
        names.append(name)
    return names


def scan_file(path: str, config: dict, rules: Sequence[str]) -> List[Hit]:
    lines = read_lines(path)
    if lines is None:
        return []
    ext = os.path.splitext(path)[1].lower()
    scan = FileScan(path=path, ext=ext, lines=lines)
    extract_comments(scan)
    hits: List[Hit] = []
    for lineno, text in scan.comments:
        for rule in rules:
            func = RULE_FUNCS.get(rule)
            if not func:
                continue
            cfg = config["rules"].get(rule, {})
            severity = cfg.get("severity", "error")
            ctx = {"cfg": cfg, "ext": ext, "path": path, "line": lineno}
            for _, message in func(text, ctx):
                hits.append(Hit(path, lineno, rule, severity, message, text))
    hits.extend(check_param_contracts(scan, config, rules))
    return hits


def git_toplevel(cwd: str) -> Optional[str]:
    try:
        proc = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=cwd, capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return proc.stdout.strip() if proc.returncode == 0 else None


def unquote_git_path(raw: str) -> str:
    r"""还原 git 的 C 风格引号路径（\ooo 八进制）；未加引号的去尾部 TAB。"""
    if not raw.startswith('"'):
        return raw.rstrip("\t")
    out = bytearray()
    i = 1
    while i < len(raw):
        ch = raw[i]
        if ch == '"':
            break
        if ch == "\\" and i + 1 < len(raw):
            nxt = raw[i + 1]
            if nxt in "01234567":
                digits = ""
                j = i + 1
                while j < len(raw) and len(digits) < 3 and raw[j] in "01234567":
                    digits += raw[j]
                    j += 1
                out.append(int(digits, 8))
                i = j
                continue
            simple = {"n": "\n", "t": "\t", "r": "\r", "a": "\a", "b": "\b",
                      "f": "\f", "v": "\v", "\\": "\\", '"': '"'}
            out.extend(simple.get(nxt, nxt).encode("utf-8"))
            i += 2
            continue
        out.extend(ch.encode("utf-8"))
        i += 1
    return out.decode("utf-8", errors="replace")


def diff_added_lines(ref: str, cwd: str) -> Optional[Dict[str, Optional[set]]]:
    """取相对 ref 的新增行号；未跟踪文件映射为 None（整文件都算新增）。"""
    try:
        proc = subprocess.run(
            ["git", "-c", "core.quotePath=false", "diff", "--unified=0", ref, "--"],
            cwd=cwd, capture_output=True, text=True, timeout=180,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode != 0:
        return None

    ranges: Dict[str, Optional[set]] = {}
    current: Optional[str] = None
    for line in proc.stdout.splitlines():
        if line.startswith("+++ "):
            raw = line[4:]
            if raw.strip() == "/dev/null":
                current = None
                continue
            path = unquote_git_path(raw)
            if path.startswith("b/"):
                path = path[2:]
            current = path
            ranges.setdefault(path, set())
        elif line.startswith("@@") and current:
            match = re.search(r"\+(\d+)(?:,(\d+))?", line)
            if match:
                start = int(match.group(1))
                count = int(match.group(2) or "1")
                allowed = ranges.get(current)
                if allowed is not None:
                    allowed.update(range(start, start + count))

    # 未跟踪的新文件不在 `git diff <ref>` 里：新文件的每一行都算新增。
    try:
        untracked = subprocess.run(
            ["git", "ls-files", "--others", "--exclude-standard", "-z"],
            cwd=cwd, capture_output=True, text=True, timeout=60,
        )
    except (OSError, subprocess.SubprocessError):
        untracked = None
    if untracked is not None and untracked.returncode == 0:
        for name in untracked.stdout.split("\0"):
            if name.strip():
                ranges[name.strip()] = None
    return ranges


def filter_hits_by_diff(
    hits: List[Hit], added: Dict[str, Optional[set]], base: str
) -> Tuple[List[Hit], int]:
    """按新增行过滤；返回（保留的命中, 命中的文件数）。base 必须是仓库根。"""
    kept: List[Hit] = []
    matched = 0
    for hit in hits:
        rel = os.path.relpath(os.path.abspath(hit.file), base).replace(os.sep, "/")
        if rel not in added:
            continue
        matched += 1
        allowed = added[rel]
        if allowed is None or hit.line in allowed:
            kept.append(hit)
    return kept, matched


def run(
    targets: Sequence[str],
    config: dict,
    only_paths: Optional[set] = None,
    base: Optional[str] = None,
) -> Tuple[int, List[Hit]]:
    rules = enabled_rule_names(config)
    hits: List[Hit] = []
    files = 0
    for path in iter_files(targets, config):
        if only_paths is not None and base is not None:
            rel = os.path.relpath(os.path.abspath(path), base).replace(os.sep, "/")
            if rel not in only_paths:
                continue
        files += 1
        hits.extend(scan_file(path, config, rules))
    return files, hits


# --------------------------------------------------------------------------
# 报告
# --------------------------------------------------------------------------


def relative(path: str, base: str) -> str:
    try:
        return os.path.relpath(path, base)
    except ValueError:
        return path


def print_hits(files: int, hits: List[Hit], base: str, quiet: bool) -> None:
    errors = [h for h in hits if h.severity == "error"]
    warns = [h for h in hits if h.severity != "error"]
    if not quiet:
        for hit in sorted(hits, key=lambda h: (h.file, h.line, h.rule)):
            tag = "error" if hit.severity == "error" else "warn "
            print(f"{relative(hit.file, base)}:{hit.line}: {hit.rule} [{tag}] {hit.message}")
            comment = " ".join(hit.comment.split())
            if len(comment) > 120:
                comment = comment[:117] + "..."
            print(f"    > {comment}")
    print(
        f"\n{files} 个文件，{len(hits)} 处命中"
        f"（error {len(errors)}，warn {len(warns)}）"
    )


# --------------------------------------------------------------------------
# 模板与自检
# --------------------------------------------------------------------------


def template_payload() -> str:
    """模板以 references/rules.example.json 为单一真源；缺失时退回默认规则。"""
    sibling = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rules.example.json")
    try:
        with open(sibling, "r", encoding="utf-8") as handle:
            return handle.read()
    except OSError:
        return json.dumps(default_config(), ensure_ascii=False, indent=2) + "\n"


def write_template(path: Optional[str]) -> int:
    payload = template_payload()
    if not path:
        sys.stdout.write(payload)
        return EXIT_OK
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    if os.path.exists(path):
        print(f"comment_lint: {path} 已存在，不覆盖", file=sys.stderr)
        return EXIT_USAGE
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(payload)
    print(f"已写入规则模板 {path}；按项目条文改 bannedWords / ruleRefs / includeExtensions")
    return EXIT_OK


SELFTEST_CASES = [
    # (文件名, 内容, {规则: 期望命中数})
    (
        "a.cpp",
        textwrap.dedent(
            """\
            // 2026-11-04 用户要求这里改成异步
            int f() { return 0; }
            """
        ),
        {"date-stamp": 1, "process-narrative": 1},
    ),
    (
        "b.h",
        textwrap.dedent(
            """\
            // @author 张三
            // @version 2026-11-24
            """
        ),
        {"author-tag": 1},
    ),
    (
        "c.cpp",
        textwrap.dedent(
            """\
            // int old = 1;
            int f() { return 0; }
            """
        ),
        {"dead-code": 1},
    ),
    (
        "d.cpp",
        textwrap.dedent(
            """\
            // ==================== 工具函数 ====================
            // ---- 内部实现 ----
            int f() { return 0; }
            """
        ),
        {"decoration": 1},
    ),
    (
        "e.cpp",
        textwrap.dedent(
            """\
            // TODO: 优化
            // TODO(张三, 2026-12-31): 换成异步实现
            int f() { return 0; }
            """
        ),
        {"orphan-todo": 1},
    ),
    (
        "f.qml",
        textwrap.dedent(
            """\
            // 这里的判定标准是 0xFFFF
            Item { }
            """
        ),
        {"wording": 0},
    ),
    (
        "g.h",
        textwrap.dedent(
            """\
            /**
             * @brief 读电压
             * @param voltage 输出参数
             */
            int readVoltage(int voltage);
            """
        ),
        {"param-contract": 0},
    ),
    (
        "h.h",
        textwrap.dedent(
            """\
            /**
             * @param voltage 输出参数
             */
            int readVoltage(int millivolt);
            """
        ),
        {"param-contract": 1},
    ),
    (
        "i.cpp",
        textwrap.dedent(
            """\
            // if 用户未登录则提示
            // 这里 must 注意边界  ⚠️
            int f() { return 0; }
            """
        ),
        {"dead-code": 0, "decoration": 1},
    ),
    (
        "j.py",
        textwrap.dedent(
            """\
            # 2026-11-04 实测可用
            def f():
                return 0
            """
        ),
        {"date-stamp": 1},
    ),
    (
        "l.cpp",
        textwrap.dedent(
            """\
            // 规则 B: 状态未显示完 6s -> 重新计时；
            // 有效条件 Flag∈{1,2}
            """
        ),
        {"dead-code": 0},
    ),
    (
        "m.qml",
        textwrap.dedent(
            """\
            // ── 车速（分节标题，不是分隔线） ──
            Item { }
            """
        ),
        {"decoration": 0},
    ),
    (
        "n.cpp",
        textwrap.dedent(
            """\
            // @{
            // @}
            """
        ),
        {"dead-code": 0},
    ),
    (
        "k.js",
        textwrap.dedent(
            """\
            const url = "http://example.com//x";
            // 走 http://example.com 取数据
            function f() { return 0; }
            """
        ),
        {"dead-code": 0, "decoration": 0},
    ),
]


def selftest() -> int:
    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        config = default_config()
        config["rules"]["wording"]["bannedWords"] = ["判据"]
        config["rules"]["wording"]["bannedChars"] = ["「", "」"]
        config["rules"]["process-narrative"]["words"] = ["实测", "用户要求"]
        for name, content, expect in SELFTEST_CASES:
            path = os.path.join(tmp, name)
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(content)
            _, hits = run([path], config)
            for rule, expected in expect.items():
                actual = len([h for h in hits if h.rule == rule])
                if actual != expected:
                    failures += 1
                    print(f"  FAIL  {name} {rule}: 期望 {expected}，实际 {actual}")
                    for hit in hits:
                        print(f"        {hit.rule} line {hit.line}: {hit.comment}")
                else:
                    print(f"  ok    {name} {rule} = {expected}")

        # 干净文件必须 0 命中
        clean = os.path.join(tmp, "clean.cpp")
        with open(clean, "w", encoding="utf-8") as handle:
            handle.write("// 读电压，失败返回 0xFFFF\nint readVoltage(int millivolt);\n")
        _, hits = run([clean], config)
        if hits:
            failures += 1
            print(f"  FAIL  clean.cpp 期望 0 命中，实际 {len(hits)}")
            for hit in hits:
                print(f"        {hit.rule} line {hit.line}: {hit.message}")
        else:
            print("  ok    clean.cpp 0 命中")

    failures += selftest_diff()

    print("\n=== comment_lint selftest passed ===" if not failures else f"\n=== {failures} 个自检失败 ===")
    return EXIT_OK if not failures else EXIT_HITS


def selftest_diff() -> int:
    """CLI 级验证 --diff：中文文件名、含空格文件名、子目录运行、未跟踪新文件。"""
    if shutil.which("git") is None:
        print("  skip  --diff 用例（没有 git）")
        return 0
    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        def git(*args: str) -> None:
            subprocess.run(["git", *args], cwd=tmp, check=True,
                           capture_output=True, text=True)

        git("init", "-q")
        for name in ("a.cpp", "中文.cpp", "my file.cpp"):
            with open(os.path.join(tmp, name), "w", encoding="utf-8") as handle:
                handle.write("int x;\n")
        git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A")
        git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init")

        for name in ("a.cpp", "中文.cpp", "my file.cpp"):
            with open(os.path.join(tmp, name), "a", encoding="utf-8") as handle:
                handle.write("// 2026-12-03 新增日期戳\n")
        with open(os.path.join(tmp, "new.cpp"), "w", encoding="utf-8") as handle:
            handle.write("// 2026-12-03 未跟踪新文件\n")

        def run_cli(cwd: str, *extra: str) -> subprocess.CompletedProcess:
            return subprocess.run(
                [sys.executable, os.path.abspath(__file__), ".", "--diff", "HEAD", *extra],
                cwd=cwd, capture_output=True, text=True, timeout=120,
            )

        proc = run_cli(tmp)
        hits = [line for line in proc.stdout.splitlines() if "date-stamp" in line]
        names = {line.split(":")[0] for line in hits}
        for expected in ("a.cpp", "中文.cpp", "my file.cpp", "new.cpp"):
            if expected not in names:
                failures += 1
                print(f"  FAIL  --diff 漏掉 {expected}: {sorted(names)}")
        if proc.returncode != 1:
            failures += 1
            print(f"  FAIL  --diff 有 error 时退出码应为 1，实际 {proc.returncode}")
        if not failures:
            print("  ok    --diff 覆盖中文名 / 空格名 / 未跟踪新文件，退出码 1")

    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["git", "init", "-q"], cwd=tmp, check=True, capture_output=True)
        os.makedirs(os.path.join(tmp, "src"), exist_ok=True)
        with open(os.path.join(tmp, "src", "a.cpp"), "w", encoding="utf-8") as handle:
            handle.write("int x;\n")
        subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"],
                       cwd=tmp, check=True, capture_output=True)
        subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"],
                       cwd=tmp, check=True, capture_output=True)
        with open(os.path.join(tmp, "src", "a.cpp"), "a", encoding="utf-8") as handle:
            handle.write("// @author 张三\n")
        proc = subprocess.run(
            [sys.executable, os.path.abspath(__file__), "..", "--diff", "HEAD"],
            cwd=os.path.join(tmp, "src"), capture_output=True, text=True, timeout=120,
        )
        if "author-tag" not in proc.stdout or proc.returncode != 1:
            failures += 1
            print(f"  FAIL  子目录 --diff 丢了 error（exit {proc.returncode}）")
        else:
            print("  ok    子目录 --diff 仍按仓库根匹配")
    return failures


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------


def explain() -> int:
    print("可用规则（--rules 里按名字配置）：\n")
    for name in DEFAULT_RULES:
        severity = DEFAULT_RULES[name]["severity"]
        print(f"  {name:<18} 默认 {severity:<5}  {RULE_HELP[name]}")
    print(
        "\n默认 severity：error 计入退出码，warn 只报告。"
        "\n每条规则都接受 {\"enabled\": false} 关闭，{\"severity\": \"warn\"} 降级。"
    )
    return EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="comment_lint.py",
        description="通用注释规范检查器：把注释规范变成退出码。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=textwrap.dedent(
            """\
            例：
              python3 comment_lint.py src/ --rules .omd/comments.json
              python3 comment_lint.py src/ --only orphan-todo,wording
              python3 comment_lint.py --emit-template .omd/comments.json
              python3 comment_lint.py --explain
            """
        ),
    )
    parser.add_argument("paths", nargs="*", default=["."], help="文件或目录（默认当前目录）")
    parser.add_argument("--rules", help="规则文件；缺省向上查找 .omd/comments.json")
    parser.add_argument("--only", help="只跑这些规则，逗号分隔")
    parser.add_argument("--max", type=int, default=0, help="最多报告多少处（0 = 不限）")
    parser.add_argument("--diff", nargs="?", const="HEAD", default=None, metavar="REF",
                        help="只查相对 REF 新增的行（默认 HEAD），已有不背锅")
    parser.add_argument("--json", action="store_true", help="输出 JSON（给 CI）")
    parser.add_argument("--quiet", action="store_true", help="只打汇总")
    parser.add_argument("--emit-template", nargs="?", const="-", metavar="PATH",
                        help="生成规则模板（PATH 省略或 - 时打到标准输出）")
    parser.add_argument("--explain", action="store_true", help="列出每条规则查什么")
    parser.add_argument("--selftest", action="store_true", help="跑内置自检")
    return parser


def main(argv: Sequence[str]) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.selftest:
        return selftest()
    if args.explain:
        return explain()
    if args.emit_template is not None:
        return write_template(None if args.emit_template in (None, "-") else args.emit_template)

    targets = args.paths or ["."]
    config, rule_path = load_config(args.rules, targets[0])
    if args.only:
        wanted = {name.strip() for name in args.only.split(",") if name.strip()}
        unknown = wanted - set(DEFAULT_RULES)
        if unknown:
            print(f"comment_lint: --only 里有未知规则 {sorted(unknown)}", file=sys.stderr)
            return EXIT_USAGE
        for name in list(config["rules"]):
            if name not in wanted:
                config["rules"][name] = {"enabled": False}

    only_paths: Optional[set] = None
    toplevel: Optional[str] = None
    if args.diff is not None:
        toplevel = git_toplevel(os.getcwd())
        if toplevel is None:
            print("comment_lint: --diff 需要在 git 仓库内运行", file=sys.stderr)
            return EXIT_USAGE
        for target in targets:
            full = os.path.abspath(target)
            if not (full == toplevel or full.startswith(toplevel + os.sep)):
                print(
                    f"comment_lint: --diff 的目标不在 git 仓库内：{target}（仓库根 {toplevel}）",
                    file=sys.stderr,
                )
                return EXIT_USAGE
        added = diff_added_lines(args.diff or "HEAD", os.getcwd())
        if added is None:
            print("comment_lint: --diff 需要合法的 REF（如 HEAD、main、HEAD~1）", file=sys.stderr)
            return EXIT_USAGE
        only_paths = set(added)

    files, hits = run(targets, config, only_paths, toplevel)

    if args.diff is not None and added is not None:
        hits, matched = filter_hits_by_diff(hits, added, toplevel)
        if added and matched == 0:
            print(
                "comment_lint: 改动集合与扫描范围没有交集——这些文件本次没有新增行，"
                "或扩展名不在 includeExtensions 里",
                file=sys.stderr,
            )

    total = len(hits)
    has_error = any(hit.severity == "error" for hit in hits)
    if args.max > 0:
        hits = hits[: args.max]

    if args.json:
        errors = [h for h in hits if h.severity == "error"]
        base = os.getcwd()
        print(
            json.dumps(
                {
                    "files": files,
                    "rulesFile": rule_path,
                    "counts": {
                        "total": total,
                        "error": len(errors),
                        "warn": len(hits) - len(errors),
                    },
                    "hits": [
                        dict(
                            h.as_dict(),
                            file=relative(h.file, base),
                            refs=config.get("ruleRefs", {}).get(h.rule, []),
                        )
                        for h in hits
                    ],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        print_hits(files, hits, os.getcwd(), args.quiet)
        if args.max > 0 and total > len(hits):
            print(f"（共 {total} 处命中，只显示前 {len(hits)} 处；--max 不影响退出码）")

    return EXIT_HITS if has_error else EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
