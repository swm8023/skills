"""Prepare published Wiki articles and ask the local Hub for an approval plan."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit


class PreviewError(Exception):
    def __init__(self, message, code="preview_failed"):
        super().__init__(message)
        self.code = code


def run_json(command, timeout):
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            encoding="utf-8",
            timeout=timeout,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        reply = json.loads(result.stdout)
    except subprocess.TimeoutExpired as exc:
        raise PreviewError("Preparing the publication timed out.", "timeout") from exc
    except (OSError, UnicodeError, ValueError) as exc:
        raise PreviewError("A publication command returned no readable result.") from exc
    if not isinstance(reply, dict):
        raise PreviewError("A publication command returned an invalid result.")
    if result.returncode or reply.get("ok") is not True:
        error = reply.get("error") or {}
        raise PreviewError(error.get("message", "A publication command failed."),
                           error.get("code", "preview_failed"))
    return reply.get("data", reply)


def wheelmaker_executable(explicit):
    if explicit:
        return explicit
    found = shutil.which("wheelmaker")
    if found:
        return found
    executable = "wheelmaker.exe" if os.name == "nt" else "wheelmaker"
    installed = Path.home() / ".wheelmaker" / "bin" / executable
    if installed.is_file():
        return str(installed)
    raise PreviewError("WheelMaker was not found. Pass its executable with --wheelmaker.", "unavailable")


def catalog(wiki, directory, invoke):
    command = wiki + ["--action", "list"]
    if directory:
        command += ["--wiki-dir", directory]
    revision, token = "", ""
    entries, seen = [], set()
    while True:
        reply = invoke(command + (["--page-token", token] if token else []), 60)
        current = reply.get("revision")
        rows = reply.get("documents")
        if not isinstance(current, str) or not current or not isinstance(rows, list):
            raise PreviewError("The Hub did not return a published Wiki catalog.")
        if revision and current != revision:
            raise PreviewError("The published Wiki revision changed. Prepare a new preview.", "stale_revision")
        revision = current
        entries.extend(rows)
        token = reply.get("nextPageToken")
        if not token:
            return revision, entries
        if token in seen:
            raise PreviewError("The Hub repeated a Wiki page token.")
        seen.add(token)


def select_articles(entries, selectors):
    if not selectors:
        return [(row["id"], row) for row in entries]
    selected = {}
    for value in selectors:
        location = unquote(urlsplit(value).path)
        matches = [row for row in entries
                   if value == row["id"] or location in (row["wikiPath"], unquote(urlsplit(row.get("url", "")).path))]
        if len(matches) != 1:
            raise PreviewError("A selected Wiki article was not found uniquely in the published revision.",
                               "invalid_argument")
        selected[matches[0]["id"]] = (value, matches[0])
    return list(selected.values())


def prepare_article(wiki, revision, selector, entry, index, root, browser, invoke):
    output = root / f"article-{index}"
    output.mkdir()
    bundle = root / f"bundle-{index}.zip"
    snapshot = invoke(wiki + ["--action", "read", "--wiki-page", selector, "--revision", revision,
                              "--output", str(bundle)], 120)
    if snapshot.get("id") != entry["id"] or snapshot.get("revision") != revision:
        raise PreviewError("The Wiki bundle does not match the selected publication.")
    command = [sys.executable, str(Path(__file__).with_name("prepare_wiki.py")),
               "--bundle", str(bundle), "--output-dir", str(output)]
    if browser:
        command += ["--browser", browser]
    result = invoke(command, 90)
    source = result.get("source")
    if not isinstance(source, dict) or source.get("key") != "wiki:" + entry["id"] or source.get("wikiPath") != entry["wikiPath"]:
        raise PreviewError("The prepared article does not match the selected publication.")
    filename = Path(source.get("file", ""))
    path = (output / filename).resolve()
    if filename.is_absolute() or not path.is_relative_to(output.resolve()) or not path.is_file():
        raise PreviewError("The renderer did not return a file in its output folder.")
    return {**source, "file": path.relative_to(root.resolve()).as_posix()}


def preview(args, invoke=run_json):
    if args.sync and (not args.wiki_dir or not args.notebook):
        raise PreviewError("--sync requires a Wiki directory and an existing notebook.", "invalid_argument")
    directory = args.wiki_dir or args.directory_context
    if args.remember_target and not directory:
        raise PreviewError("--remember-target requires a directory.", "invalid_argument")

    cli = [wheelmaker_executable(args.wheelmaker), "cmd"]
    if args.hub_dir:
        cli += ["--dir", args.hub_dir]
    wiki = cli + ["--command", "wiki"]
    revision, entries = catalog(wiki, args.wiki_dir, invoke)
    articles = select_articles(entries, args.wiki_page)
    if not articles and not args.sync:
        raise PreviewError("The selection has no published Wiki articles.", "not_found")
    if len(articles) > 100:
        raise PreviewError("Select up to 100 Wiki articles for one publication.", "invalid_argument")

    with TemporaryDirectory(prefix="pubgemini-") as scratch:
        root = Path(scratch).resolve()
        sources = [
            prepare_article(wiki, revision, selector, article, index, root, args.browser, invoke)
            for index, (selector, article) in enumerate(articles, 1)
        ]
        manifest = {"version": 1, "revision": revision, "sources": sources}
        if directory:
            manifest["directory"] = directory
        path = root / "publication.json"
        path.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        command = cli + ["--command", "gemini-notebook", "--action", "preview", "--manifest", str(path)]
        if args.sync:
            command.append("--sync")
        if args.remember_target:
            command.append("--remember-target")
        command += ["--notebook", args.notebook] if args.notebook else ["--new-notebook", args.new_notebook]
        return invoke(command, 120)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    selection = parser.add_mutually_exclusive_group(required=True)
    selection.add_argument("--wiki-dir", help="Published Wiki directory, or . for the root")
    selection.add_argument("--wiki-page", action="append", help="Published Wiki document ID or link, repeatable")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--notebook", help="Existing notebook ID or link")
    target.add_argument("--new-notebook", help="Notebook title to create after approval")
    parser.add_argument("--hub-dir", "--dir", dest="hub_dir", help="WheelMaker state directory")
    parser.add_argument("--directory-context")
    parser.add_argument("--sync", action="store_true")
    parser.add_argument("--remember-target", action="store_true")
    parser.add_argument("--wheelmaker", help="WheelMaker executable path")
    parser.add_argument("--browser", help="Local Chromium browser executable for PDF")
    args = parser.parse_args()
    try:
        result = {"ok": True, "data": preview(args)}
    except PreviewError as exc:
        result = {"ok": False, "error": {"code": exc.code, "message": str(exc)}}
    except (OSError, ValueError, KeyError, TypeError):
        result = {"ok": False, "error": {"code": "preview_failed", "message": "A Wiki publication file or response could not be prepared."}}
    print(json.dumps(result))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
