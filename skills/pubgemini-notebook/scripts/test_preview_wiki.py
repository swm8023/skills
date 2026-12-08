import argparse
import json
from pathlib import Path
import unittest

from preview_wiki import PreviewError, preview


class PreviewWikiTest(unittest.TestCase):
    def args(self, **overrides):
        values = dict(wheelmaker="wheelmaker-fixture", hub_dir=None, wiki_dir="Lessons/RustStudy",
                      wiki_page=None, directory_context=None, notebook="notebooks/book",
                      new_notebook=None, sync=False, remember_target=False, browser=None)
        values.update(overrides)
        return argparse.Namespace(**values)

    def test_pins_public_revision_and_submits_only_finished_manifest(self):
        calls = []
        published = [
            {"id": "rust-start", "title": "Start", "wikiPath": "Lessons/RustStudy/start.html"},
            {"id": "rust-images", "title": "Images", "wikiPath": "Lessons/RustStudy/images.html"},
        ]

        def invoke(command, timeout):
            calls.append(command)
            if "list" in command:
                self.assertEqual(command[-2:], ["--wiki-dir", "Lessons/RustStudy"])
                return {"revision": "published-revision", "documents": published}
            if "read" in command:
                self.assertEqual(command[command.index("--revision") + 1], "published-revision")
                bundle = Path(command[-1])
                bundle.write_bytes(b"published bundle")
                return {"revision": "published-revision", "id": command[command.index("--wiki-page") + 1]}
            if "--bundle" in command:
                bundle = Path(command[command.index("--bundle") + 1])
                index = int(bundle.stem.split("-")[-1])
                output = Path(command[command.index("--output-dir") + 1])
                filename = "article.md" if index == 1 else "article.pdf"
                (output / filename).write_bytes(b"prepared source")
                document = published[index - 1]
                return {"source": {"key": "wiki:" + document["id"], "wikiPath": document["wikiPath"],
                                   "displayName": document["title"], "file": filename,
                                   "type": "Markdown" if index == 1 else "PDF",
                                   "mimeType": "text/markdown" if index == 1 else "application/pdf"}}
            manifest_path = Path(command[command.index("--manifest") + 1])
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest["version"], 1)
            self.assertEqual(manifest["revision"], "published-revision")
            self.assertEqual(manifest["directory"], "Lessons/RustStudy")
            self.assertEqual([row["type"] for row in manifest["sources"]], ["Markdown", "PDF"])
            self.assertEqual([row["key"] for row in manifest["sources"]], ["wiki:rust-start", "wiki:rust-images"])
            self.assertTrue(all((manifest_path.parent / row["file"]).is_file() for row in manifest["sources"]))
            self.assertNotIn("--wiki-dir", command)
            self.assertEqual(command[-2:], ["--notebook", "notebooks/book"])
            return {"planId": "plan", "approved": False}

        self.assertEqual(preview(self.args(), invoke), {"planId": "plan", "approved": False})
        self.assertEqual(len(calls), 6)
        self.assertTrue(all("publish" not in command for command in calls))

    def test_list_rejects_changed_wiki_revision(self):
        def invoke(command, timeout):
            self.assertIn("list", command)
            if "--page-token" in command:
                return {"revision": "new", "documents": []}
            return {"revision": "old", "documents": [], "nextPageToken": "second-page"}

        with self.assertRaisesRegex(PreviewError, "revision"):
            preview(self.args(), invoke)

    def test_read_passes_explicit_link_to_hub_for_origin_validation(self):
        page = "https://wiki.example/wiki/Lessons/RustStudy/start.html?wikiRevision=published-revision"

        def invoke(command, timeout):
            if "list" in command:
                return {"revision": "published-revision", "documents": [
                    {"id": "article", "wikiPath": "Lessons/RustStudy/start.html",
                     "url": "/wiki/Lessons/RustStudy/start.html"},
                ]}
            self.assertEqual(command[command.index("--wiki-page") + 1], page)
            raise PreviewError("link rejected")

        with self.assertRaisesRegex(PreviewError, "link rejected"):
            preview(self.args(wiki_dir=None, wiki_page=[page]), invoke)

    def test_empty_explicit_sync_can_submit_cleanup_only(self):
        def invoke(command, timeout):
            if "list" in command:
                return {"revision": "published-revision", "documents": []}
            self.assertIn("--sync", command)
            path = Path(command[command.index("--manifest") + 1])
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["sources"], [])
            return {"planId": "cleanup"}

        self.assertEqual(preview(self.args(sync=True), invoke), {"planId": "cleanup"})


if __name__ == "__main__":
    unittest.main()
