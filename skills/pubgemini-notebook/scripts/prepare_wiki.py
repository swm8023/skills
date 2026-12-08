"""Prepare one public WheelMaker Wiki bundle for a NotebookLM upload."""

import argparse
import base64
from dataclasses import dataclass, field
import hashlib
import html
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from xml.parsers import expat
import zipfile


MIB = 1024 * 1024
IMAGE_LIMIT = 8 * MIB
DOCUMENT_LIMIT = 32 * MIB
DEPENDENCY_LIMIT = 600
BROWSER_ENV = "WHEELMAKER_NOTEBOOK_PDF_BROWSER"
SVG_NAMESPACE = "http://www.w3.org/2000/svg"
HTML_TAGS = set("""
    a abbr address article aside b blockquote br caption cite code dd del details div dl dt em figcaption figure
    h1 h2 h3 h4 h5 h6 hr i img kbd li main mark ol p pre q s samp section small span strong sub summary sup
    table tbody td tfoot th thead tr u ul var
""".split())
VOID_TAGS = {"br", "hr", "img"}
HIDDEN_TAGS = {"head", "script", "style", "template", "iframe", "svg", "object", "noscript"}
SVG_ACTIVE_TAGS = {"script", "foreignobject", "animate", "animatetransform", "animatemotion", "animatecolor", "set", "discard", "handler"}
SVG_CSS_ATTRS = set("style fill stroke filter clip-path mask marker marker-start marker-mid marker-end cursor color-profile".split())
SVG_REFERENCE = re.compile(r"#[\w.:+-]+\Z")
CODE_LANGUAGE = re.compile(r"language-([A-Za-z0-9][A-Za-z0-9_+.-]{0,63})\Z")


class PreparationError(ValueError):
    pass


def archive_path(value):
    return (
        isinstance(value, str) and value
        and not any(character in value for character in "\\:\x00\r\n")
        and all(part not in {"", ".", ".."} for part in value.split("/"))
    )


def read_member(archive, name, limit):
    if not archive_path(name):
        raise PreparationError("The Wiki bundle contains an invalid member path.")
    entry = archive.getinfo(name)
    if entry.file_size > limit:
        raise PreparationError(f"The bundle member exceeds the {limit // MIB} MiB limit.")
    with archive.open(entry) as member:
        content = member.read(limit + 1)
    if len(content) > limit:
        raise PreparationError(f"The bundle member exceeds the {limit // MIB} MiB limit.")
    return content


@dataclass
class Element:
    tag: str
    attributes: dict = field(default_factory=dict)
    children: list = field(default_factory=list)
    embedded_image: str = ""


class Article(HTMLParser):
    def __init__(self, content):
        super().__init__(convert_charrefs=True)
        self.root = Element("")
        self.stack = [self.root]
        self.hidden = []
        self.feed(content)
        self.close()

    def handle_starttag(self, tag, attributes):
        if tag in HIDDEN_TAGS:
            self.hidden.append(tag)
        if self.hidden or tag not in HTML_TAGS:
            return
        element = Element(tag, dict(attributes))
        self.stack[-1].children.append(element)
        if tag not in VOID_TAGS:
            if len(self.stack) >= 128:
                raise PreparationError("The Wiki article markup is nested too deeply.")
            self.stack.append(element)

    def handle_startendtag(self, tag, attributes):
        self.handle_starttag(tag, attributes)
        self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                return

    def handle_data(self, content):
        if not self.hidden:
            self.stack[-1].children.append(content)


def check_svg_css(value):
    # CSS escapes and comments can disguise references or imports from the XML parser.
    if "\\" in value or "/*" in value or "@" in value:
        raise PreparationError("The SVG contains unsupported CSS or an external reference.")
    for match in re.finditer(r"\burl\s*\(", value, re.IGNORECASE):
        target, close, _ = value[match.end():].partition(")")
        if not close or not SVG_REFERENCE.fullmatch(target.strip().strip("\"'")):
            raise PreparationError("The SVG references an external resource.")


def static_svg(content):
    try:
        document = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise PreparationError("The published image contains invalid UTF-8 SVG.") from error
    parser = expat.ParserCreate(namespace_separator=" ")
    parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
    depth = 0
    style = None
    root_start = None

    def check_doctype(name, _system_id, _public_id, internal_subset):
        if name != "svg" or internal_subset:
            raise PreparationError("The SVG contains an unsupported document type or entity declaration.")

    def reject_active(*_args):
        raise PreparationError("The SVG contains active content.")

    def start(name, attributes):
        nonlocal depth, style, root_start
        namespace, _, local = name.rpartition(" ")
        # Graphviz metadata and geometry use SVG elements with optional XLink attributes.
        if namespace != SVG_NAMESPACE or (depth == 0 and local != "svg") or style is not None:
            raise PreparationError("The published image contains unsupported SVG markup.")
        if depth == 0:
            root_start = parser.CurrentByteIndex
        depth += 1
        if local.lower() in SVG_ACTIVE_TAGS:
            reject_active()
        for attribute, value in attributes.items():
            name = attribute.rsplit(" ", 1)[-1].lower()
            if name.startswith("on"):
                reject_active()
            if name == "base" or (name in {"href", "src"} and not SVG_REFERENCE.fullmatch(value.strip())):
                raise PreparationError("The SVG references an external resource.")
            if name in SVG_CSS_ATTRS:
                check_svg_css(value)
        if local == "style":
            style = []

    def end(_name):
        nonlocal depth, style
        depth -= 1
        if style is not None:
            check_svg_css("".join(style))
            style = None

    def characters(value):
        if style is not None:
            style.append(value)

    parser.StartDoctypeDeclHandler = check_doctype
    parser.EntityDeclHandler = reject_active
    parser.ExternalEntityRefHandler = reject_active
    parser.ProcessingInstructionHandler = reject_active
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = characters
    data = document.encode("utf-8")
    try:
        parser.Parse(data, True)
    except expat.ExpatError as error:
        raise PreparationError("The published image contains invalid SVG markup.") from error
    return data[root_start:]


def image_media(content, name):
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", content
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", content
    if content.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif", content
    if content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        return "image/webp", content
    if name.lower().endswith(".svg"):
        return "image/svg+xml", static_svg(content)
    raise PreparationError("The published image does not use a supported PNG, JPEG, GIF, WebP, or SVG format.")


def dependency(name, description, kind):
    return {"displayName": name.strip()[:500] or kind, "description": description, "type": kind}


class ArticleImages:
    def __init__(self, archive, declared, warnings):
        self.archive = archive
        self.declared = declared
        self.dependencies = []
        self.seen = set()
        self.cache = {}
        self.inline_bytes = 0
        for warning in warnings:
            if isinstance(warning, dict) and all(isinstance(warning.get(key), str) for key in ("displayName", "description", "type")):
                self.add(dependency(warning["displayName"], warning["description"], warning["type"]))

    def add(self, row):
        key = tuple(row.values())
        if key in self.seen or len(self.dependencies) == DEPENDENCY_LIMIT:
            return
        if len(self.dependencies) == DEPENDENCY_LIMIT - 1:
            row = dependency("Additional dependencies", "The remaining image and link details are not listed.",
                             "Dependency summary")
        self.seen.add(key)
        self.dependencies.append(row)

    def inline(self, root):
        for node in root.children:
            if isinstance(node, str):
                continue
            if node.tag == "img":
                self.inline_image(node)
            self.inline(node)

    def inline_image(self, node):
        source = node.attributes.get("src") or ""
        asset = self.declared.get(source)
        name = node.attributes.get("alt") or (asset and asset["name"]) or "Image"
        try:
            if asset is None:
                raise PreparationError("The image is unavailable in the published Wiki bundle.")
            encoded = self.cache.get(source)
            if encoded is None:
                data = read_member(self.archive, asset["path"], IMAGE_LIMIT)
                if not data:
                    raise PreparationError("The published image is empty.")
                kind, data = image_media(data, asset["name"])
                encoded = base64.b64encode(data).decode("ascii")
                encoded = f"data:{kind};base64,{encoded}"
            if self.inline_bytes + len(encoded) > 56 * MIB:
                raise PreparationError("The image exceeds the remaining offline PDF image budget.")
        except (PreparationError, KeyError, OSError, RuntimeError, zipfile.BadZipFile) as error:
            reason = str(error) if isinstance(error, PreparationError) else "The published image could not be read."
            self.add(dependency(name, reason, "Omitted image"))
            return
        self.cache[source] = encoded
        self.inline_bytes += len(encoded)
        node.embedded_image = encoded
        self.add(dependency(name, "Embedded at its original location in the PDF.", "Embedded image"))


def plain_text(node):
    if isinstance(node, str):
        return node
    return "".join(map(plain_text, node.children))


def markdown_text(value):
    value = re.sub(r"[\t\n\r\f ]+", " ", value)
    return re.sub(r"([\\`*_{}\[\]<>])", r"\\\1", value)


def markdown(node):
    if isinstance(node, str):
        return markdown_text(node)
    tag = node.tag
    if tag in {"pre", "code"}:
        content = plain_text(node)
        longest = max((len(run) for run in re.findall(r"`+", content)), default=0)
        if tag == "pre":
            fence = "`" * max(3, longest + 1)
            code = next((child for child in node.children if isinstance(child, Element) and child.tag == "code"), None)
            language = CODE_LANGUAGE.fullmatch(code.attributes.get("class") or "") if code else None
            hint = language[1] if language else ""
            body = content.rstrip("\n")
            return f"\n\n{fence}{hint}\n{body}\n{fence}\n\n"
        fence = "`" * (longest + 1)
        padding = " " if content.startswith("`") or content.endswith("`") else ""
        return f"{fence}{padding}{content}{padding}{fence}"
    content = "".join(map(markdown, node.children))
    if re.fullmatch(r"h[1-6]", tag):
        return f"\n\n{'#' * int(tag[1])} {content.strip()}\n\n"
    if tag in {"b", "strong", "i", "em", "s", "del"} and content.strip():
        marker = {"b": "**", "strong": "**", "i": "*", "em": "*", "s": "~~", "del": "~~"}[tag]
        return f"{marker}{content.strip()}{marker}"
    if tag in {"ul", "ol"}:
        items = []
        start = node.attributes.get("start") or "1"
        start = int(start) if re.fullmatch(r"-?\d{1,9}", start) else 1
        for child in node.children:
            if isinstance(child, Element) and child.tag == "li":
                marker = "- " if tag == "ul" else f"{start + len(items)}. "
                item = markdown(child).strip().replace("\n", "\n" + " " * len(marker))
                items.append(marker + item)
        return "\n\n" + "\n".join(items) + "\n\n"
    if tag == "blockquote":
        return "\n\n" + "\n".join("> " + line for line in content.strip().splitlines()) + "\n\n"
    if tag == "br":
        return "  \n"
    if tag == "hr":
        return "\n\n---\n\n"
    if tag == "img":
        return markdown_text(node.attributes.get("alt") or "")
    if tag in {"td", "th"}:
        return content.strip().replace("|", r"\|").replace("\n", " ") + " | "
    if tag == "tr":
        return "| " + content.strip() + "\n"
    if tag == "table":
        rows = [row.strip() for row in content.splitlines() if row.strip()]
        if rows:
            columns = len(re.findall(r"(?<!\\)\|", rows[0])) - 1
            rows.insert(1, "| " + " | ".join(["---"] * max(1, columns)) + " |")
        return "\n\n" + "\n".join(rows) + "\n\n"
    if tag in {"p", "div", "article", "section", "address", "aside", "figure", "figcaption", "dl", "dt", "dd", "details", "summary", "caption"}:
        return f"\n\n{content.strip()}\n\n"
    return content


def printable_html(node):
    if isinstance(node, str):
        return html.escape(node)
    tag = node.tag
    if tag == "img":
        alt = html.escape(node.attributes.get("alt") or "")
        uri = node.embedded_image
        return f'<img src="{uri}" alt="{alt}">' if uri else alt
    contents = "".join(map(printable_html, node.children))
    if not tag or tag == "a":
        return contents
    if tag in VOID_TAGS:
        return f"<{tag}>"
    attributes = ""
    for name in {"ol": ("start",), "td": ("colspan", "rowspan"), "th": ("colspan", "rowspan")}.get(tag, ()):
        value = node.attributes.get(name) or ""
        if re.fullmatch(r"-?\d{1,9}", value):
            attributes += f' {name}="{value}"'
    if tag == "details":
        attributes = " open"
    return f"<{tag}{attributes}>{contents}</{tag}>"


PRINT_CSS = """
@page { margin: 17mm; }
body { color: #202124; font: 11pt/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; break-after: avoid; }
pre { white-space: pre-wrap; padding: .6em; background: #f3f4f6; }
code { font-family: ui-monospace, monospace; }
img { max-width: 100%; max-height: 225mm; object-fit: contain; }
figure { margin: .8em 0; break-inside: avoid; }
figcaption { color: #4b5563; font-size: .92em; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #b9bec4; padding: .25em .45em; vertical-align: top; }
tr { break-inside: avoid; }
"""


def find_browser(configured=None):
    configured = configured or os.environ.get(BROWSER_ENV)
    if configured:
        executable = Path(configured).expanduser()
        if executable.is_file():
            return executable.resolve()
        raise PreparationError(f"The browser configured for {BROWSER_ENV} is unavailable.")
    candidates = []
    for variable in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        if os.environ.get(variable):
            base = Path(os.environ[variable])
            candidates.extend((base / "Microsoft/Edge/Application/msedge.exe", base / "Google/Chrome/Application/chrome.exe"))
    candidates.extend(map(Path, ("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")))
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    for command in ("msedge", "microsoft-edge", "google-chrome", "chromium", "chromium-browser"):
        if executable := shutil.which(command):
            return Path(executable)
    raise PreparationError(f"No Chromium browser was found. Set {BROWSER_ENV} to the installed Edge, Chrome, or Chromium executable.")


def render_pdf(body, title, directory, browser):
    with tempfile.TemporaryDirectory(prefix="render-", dir=directory, ignore_cleanup_errors=True) as scratch_path:
        scratch = Path(scratch_path)
        printable = scratch / "article.html"
        pdf_path = scratch / "article.pdf"
        policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
        printable.write_text(
            '<!doctype html><html><head><meta charset="utf-8">'
            f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
            f"<title>{html.escape(title)}</title><style>{PRINT_CSS}</style></head>"
            f"<body><h1>{html.escape(title)}</h1>{body}</body></html>", encoding="utf-8",
        )
        try:
            subprocess.run(
                [str(find_browser(browser)), "--headless", "--no-first-run", "--disable-background-networking",
                 "--disable-gpu", "--disable-extensions",
                 "--disable-component-update", "--disable-sync", "--no-pdf-header-footer",
                 "--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=<-loopback>",
                 "--host-resolver-rules=MAP * ~NOTFOUND", f"--user-data-dir={scratch / 'profile'}",
                 f"--print-to-pdf={pdf_path}", printable.as_uri()],
                capture_output=True, timeout=75, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except subprocess.TimeoutExpired as error:
            raise PreparationError("The browser timed out while printing the Wiki PDF.") from error
        if not pdf_path.is_file():
            raise PreparationError("The browser did not create a Wiki PDF.")
        if pdf_path.stat().st_size > DOCUMENT_LIMIT:
            raise PreparationError("The Wiki PDF exceeds the 32 MiB upload limit.")
        pdf = pdf_path.read_bytes()
        if not pdf.startswith(b"%PDF-") or not pdf.rstrip().endswith(b"%%EOF"):
            raise PreparationError("The browser created an invalid Wiki PDF.")
        return pdf


def prepare(bundle, directory, browser=None):
    directory = Path(directory).resolve(strict=True)
    if not directory.is_dir():
        raise PreparationError("The output path must be an existing job directory.")
    with zipfile.ZipFile(bundle) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise PreparationError("The Wiki bundle has duplicate members.")
        manifest = json.loads(read_member(archive, "manifest.json", 1 * MIB))
        if not isinstance(manifest, dict) or manifest.get("version") != 1:
            raise PreparationError("The Wiki bundle manifest version is unsupported.")
        if not all(isinstance(manifest.get(key), str) and manifest[key] for key in ("id", "title", "revision", "wikiPath", "body")):
            raise PreparationError("The Wiki bundle is missing its article identity or body.")
        if not archive_path(manifest["wikiPath"]) or manifest["body"] != "article.html":
            raise PreparationError("The Wiki bundle has an invalid article path.")
        declarations = manifest.get("assets") or []
        warnings = manifest.get("warnings") or []
        if not isinstance(declarations, list) or not isinstance(warnings, list):
            raise PreparationError("The Wiki bundle has invalid asset or warning metadata.")
        assets = {}
        for asset in declarations:
            if not isinstance(asset, dict) or not isinstance(asset.get("name"), str):
                raise PreparationError("The Wiki bundle has an invalid asset declaration.")
            source, path = asset.get("source"), asset.get("path")
            if not archive_path(source) or not archive_path(path) or not path.startswith("assets/") or source in assets:
                raise PreparationError("The Wiki bundle has an invalid asset path.")
            assets[source] = asset
        root = Article(read_member(archive, manifest["body"], 8 * MIB).decode("utf-8-sig")).root
        images = ArticleImages(archive, assets, warnings)
        images.inline(root)
        digest = ""
        if images.inline_bytes:
            kind, mime, extension = "PDF", "application/pdf", "pdf"
            body = printable_html(root)
            printable = "wiki-pdf-v1\0" + manifest["title"] + "\0" + body
            digest = "sha256:" + hashlib.sha256(printable.encode("utf-8")).hexdigest()
            content = render_pdf(body, manifest["title"], directory, browser)
        else:
            kind, mime, extension = "Markdown", "text/markdown", "md"
            body = markdown(root).strip()
            if not body:
                raise PreparationError("The Wiki article has no exportable static content.")
            content = ("# " + markdown_text(manifest["title"]) + "\n\n" + body + "\n").encode("utf-8")
    if len(content) > DOCUMENT_LIMIT:
        raise PreparationError("The prepared source exceeds the 32 MiB upload limit.")
    filename = f"wiki-{hashlib.sha256(content).hexdigest()[:24]}.{extension}"
    with tempfile.NamedTemporaryFile(prefix="source-", dir=directory, delete=False) as staged:
        temporary = Path(staged.name)
    try:
        temporary.write_bytes(content)
        temporary.replace(directory / filename)
    finally:
        temporary.unlink(missing_ok=True)
    source = {
        "key": "wiki:" + manifest["id"],
        "wikiPath": manifest["wikiPath"],
        "displayName": manifest["title"],
        "description": manifest.get("description") or "",
        "type": kind,
        "mimeType": mime,
        "file": filename,
        "dependencies": images.dependencies,
    }
    if digest:
        source["digest"] = digest
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--browser", help=f"Override {BROWSER_ENV} for this render.")
    arguments = parser.parse_args()
    try:
        source = prepare(arguments.bundle, arguments.output_dir, arguments.browser)
    except (ValueError, KeyError, OSError, RuntimeError, zipfile.BadZipFile) as error:
        print(json.dumps({"ok": False, "error": {"message": str(error)}}))
        return 1
    print(json.dumps({"ok": True, "source": source}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
