"""Package the shared collector UI for offline Debug builds. Requires only Python 3."""
from html.parser import HTMLParser
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[2]
LOCAL = Path(__file__).resolve().parent / "Local"
SCRIPTS = {
    "interaction", "domain", "portfolio-model", "analytics-model", "native-bridge",
    "demo-marketplace", "collector-offers", "portfolio-views", "analytics-views", "vendor/pdf-lib.min", "valuation-report", "portfolio",
}


class Resources(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and attrs.get("href"):
            self.files.append(attrs["href"])
        if tag == "script" and attrs.get("src"):
            self.files.append(attrs["src"])


def bundle(destination):
    # Derive script order and styles from the web entry point.
    lines = []
    for line in (ROOT / "index.html").read_text().splitlines():
        if '<script src="src/' in line:
            name = line.split('src="src/', 1)[1].split('.js"', 1)[0]
            if name not in SCRIPTS:
                continue
        if 'Content-Security-Policy' in line:
            line = line.replace("'self'", "'self' file:").replace("connect-src 'self' file:", "connect-src 'none'")
        if '</head>' in line:
            lines.append('  <script src="local-collection.js" defer></script>')
        lines.append(line)
    html = "\n".join(lines) + "\n"
    resources = Resources()
    resources.feed(html)
    destination.mkdir(parents=True, exist_ok=True)
    for rel in resources.files:
        source = LOCAL / rel if rel == "local-collection.js" else ROOT / rel
        target = destination / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    for entry in (LOCAL / "WatchifyLocalOutputs.xcfilelist").read_text().splitlines():
        rel = entry.partition("/WatchifyLocal/")[2]
        if rel.startswith("assets/") and rel.endswith(".jpg"):
            shutil.copyfile(LOCAL / "Photos" / Path(rel).name, destination / rel)
    shutil.copyfile(ROOT / "src/vendor/LICENSE-pdf-lib.md", destination / "src/vendor/LICENSE-pdf-lib.md")
    (destination / "index.html").write_text(html)


if __name__ == "__main__":
    bundle(Path(sys.argv[1]))
