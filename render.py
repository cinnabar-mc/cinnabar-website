#!/usr/bin/env python3
"""Render the standalone site using Cinnabar's original artwork and release filenames."""

import argparse
from html import escape, unescape
import json
import os
import re
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
from urllib.parse import quote
import xml.etree.ElementTree as ET

from source import CHECKOUT, load_config
from mdbook import binary
from metadata import SHARE_IMAGE, SHARE_IMAGE_PATH, describe, describe_book, public_path, write_indexes


HERE = Path(__file__).resolve().parent
# On a phone the label shortens to "Market" so the pixel-caps nav fits at 16px; the visible text is always the link's name.
# Every page, the book included, links to the marketplace; @@CURRENT@@ marks the link on the marketplace itself.
MARKETPLACE_LINK = ('      <a class="marketplace-link" href="/mods/"@@CURRENT@@>'
                    '<span class="nav-long">Marketplace</span><span class="nav-short">Market</span></a>\n')


def marketplace_link(current):
    """Return the header's marketplace link, marked as the current page when `current` is true."""
    return MARKETPLACE_LINK.replace("@@CURRENT@@", ' aria-current="page"' if current else "")
INPUTS = load_config()["inputs"]
# In-game screenshots of the mod shown on /mod/.
MOD_CAPTURES = ("mods.webp", "settings.webp", "layout.webp")
# Files served under /assets/: gameplay captures and any self-hosted fonts.
PUBLIC_ASSETS = ("gameplay", "fonts")
# Widths of the WebP copies of the logotype. Pages pick one through srcset; the full PNG stays as the fallback.
TITLE_WIDTHS = (720, 1440)
# The server-risk warning, shown word for word on the home page and the mod page.
WARNING = ("Cinnabar is a non-vanilla client and still in development. Its movement and combat may not yet match "
           "the official client exactly, so server anticheats may flag you and some servers may ban you. "
           "Play on servers at your own risk.")
# The made-up run /benchmarks/ shows until the API has a real one: `client-benchmarks demo`, then `reduce`.
BENCHMARK_SAMPLE = HERE / "assets" / "benchmarks" / "windows-rx570.synthetic.json"
# What each permission lets a mod do, for players. The client's own descriptions are written for its developers, so these say the same
# from docs/modding/src/guides/grants.md in plain words. A permission without a line here keeps the client's description.
PERMISSIONS = {
    "terrain": "Reads the blocks around you. Together with Attack reach, it can also break blocks at once, without mining them.",
    "player_state": "Reads details of your game, such as your inventory, hunger, effects, chat and ping. It can’t change them.",
    "clock": "Reads the time and time zone set on your device.",
    "environment": "Changes the time of day and weather you see, and the look of the game’s menus. Nobody else sees the difference.",
    "players": "Reads where other players near you are and which way they face, and where your camera is.",
    "camera": "Turns, tilts and moves your view, and can react when you are teleported.",
    "item_use": "Uses the item in your hand again and again while you hold the button, without the usual short wait. Items that recharge still take their time.",
    "controls": "Sees the keys and buttons you press in the game, and can take some over. It can also add touch buttons and text boxes.",
    "hud": "Puts its own cards, labels and crosshair on your screen, and can restyle name tags, tooltips and the flash when you are hurt.",
    "interaction": "Changes how far you can hit, up to a limit Cinnabar sets. Can repeat attacks while you hold the attack button and keep mining the block you’re pointing at. Together with Terrain, it can also break blocks at once.",
    "movement": "Reads how you are moving, and can move and jump for you.",
    "settings": "Saves its settings in one small file on your device.",
    "render": "Adds visual effects and shapes to the world you see.",
    "world_draw": "Draws shapes in the world. Only you see them.",
    "entity_observe": "Reads where nearby players and creatures are, so it can draw around them.",
    "entity_highlight": "Draws things attached to players and creatures, such as highlights.",
    "render_through_walls": "Shows its drawings through walls, and reads details of the world that mods normally can’t.",
    "render_material": "Draws with its own patterns, and can draw groups of blocks.",
    "render_post": "Changes how the finished picture looks, such as its colors.",
    "render_depth": "Lets its visual effects tell how far away things are.",
    "entities": "Reads where nearby animals, monsters and other creatures are. Players are not included.",
    "commands": "Asks the game to run the commands listed with it, and no others.",
    "packet_delay": "Holds back what your game sends to the server and what the server sends back, by up to one second. It can also read where the server last saw you.",
    "screen": "Adds its own panel beside chests and your inventory.",
    "items": "Reads the list of items that exist in the world or server you are on.",
    "recipes": "Reads the list of recipes in the world or server you are on.",
    "keys": "Reacts when you press the shortcut keys it lists.",
    "inventory": "Moves items for you: it can swap your offhand, take items in Creative and fill in crafting recipes.",
    "block_highlights": "Marks blocks in the world. Only you see the marks.",
    "fullbright": "Makes dark places look bright on your screen. The world’s light does not change.",
    "audio": "Sees which sounds are about to play, and can silence them.",
    "packets": "Sees and can change everything your game and the server send each other, and can add resource packs. Allow it only for a mod you fully trust.",
    "wasi": "Lets the mod tell the time, pick random numbers and keep a log. It can’t open your files or go online.",
}
# What the book shows for a chapter that does not exist, unless the client writes its own.
MISSING_CHAPTER = """# Chapter not found

There is no chapter at this address. It may have moved, or the link may be mistyped.

- [Introduction](introduction.md) explains what a mod can do.
- [Getting started](guides/getting-started.md) builds and runs a first mod.
- [API index](reference/index.md) lists every function and type.
"""
# Each page template and where it is published.
PAGES = (("index.html.in", "index.html"), ("mod.html.in", "mod/index.html"), ("mods.html.in", "mods/index.html"),
         ("benchmarks.html.in", "benchmarks/index.html"),
         ("dashboard.html.in", "dashboard/index.html"), ("404.html.in", "404.html"))
# Pages search engines must not list: the not-found page and the staff dashboard.
UNLISTED = {"404.html", "dashboard/index.html"}


def build_book(repository, output, red, header, footer):
    """Build the pinned book with site-owned styling without changing its source."""
    book = repository / INPUTS["modding"]
    if not (book / "book.toml").is_file():
        raise FileNotFoundError("The pinned client inputs must contain docs/modding/book.toml")
    executable = binary()
    destination = output.resolve() / "docs" / "modding"
    with tempfile.TemporaryDirectory() as temporary:
        staged = Path(temporary) / "book"
        shutil.copytree(book, staged)
        missing = staged / "src" / "404.md"
        if not missing.exists():
            missing.write_text(MISSING_CHAPTER, encoding="utf-8")
        theme = staged / "theme"
        shutil.copytree(HERE / "docs-theme", theme, dirs_exist_ok=True)
        shutil.copyfile(repository / INPUTS["icon"], theme / "favicon.svg")
        stylesheet = theme / "cinnabar.css"
        stylesheet.write_text((HERE / "site-header.css").read_text(encoding="utf-8")
                              + stylesheet.read_text(encoding="utf-8").replace("@@RED@@", red))
        (theme / "header.hbs").write_text(header.replace("@@DOCS_CURRENT@@", ' aria-current="page"').replace("@@MOD_CURRENT@@", "").replace("@@DASHBOARD_CURRENT@@", "").replace("@@BENCHMARKS_CURRENT@@", "").replace("@@MARKETPLACE_LINK@@", marketplace_link(False)))
        environment = dict(os.environ, **{
            "MDBOOK_OUTPUT__HTML__THEME": "theme",
            "MDBOOK_OUTPUT__HTML__ADDITIONAL_CSS": '["theme/cinnabar.css"]',
            "MDBOOK_OUTPUT__HTML__ADDITIONAL_JS": '["theme/cinnabar.js"]',
            "MDBOOK_OUTPUT__HTML__DEFAULT_THEME": "navy",
            "MDBOOK_OUTPUT__HTML__PREFERRED_DARK_THEME": "navy",
            "MDBOOK_OUTPUT__HTML__NO_SECTION_LABEL": "true",
            # The examples need the client's own crate, so the Rust playground cannot run them and is never contacted.
            "MDBOOK_OUTPUT__HTML__PLAYGROUND__RUNNABLE": "false",
            "MDBOOK_OUTPUT__HTML__PRINT": '{"enable":false}',
            "MDBOOK_OUTPUT__HTML__SITE_URL": "/docs/modding/",
        })
        if destination.exists():
            shutil.rmtree(destination)
        subprocess.run([str(executable), "build", str(staged), "--dest-dir", str(destination)],
                       env=environment, check=True)
    label_chapter_links(destination)
    frame_chapters(destination, footer)
    for script in destination.glob("book-*.js"):
        # An unload handler only keeps browsers from restoring the page instantly on Back, and Chrome reports it as an error.
        script.write_text(script.read_text(encoding="utf-8").replace("window.onunload = function() { };", ""), encoding="utf-8")
    for script in destination.glob("searcher-*.js"):
        # A span may not carry an ARIA name, and this one would hide the result's own words.
        script.write_text(script.read_text(encoding="utf-8").replace("""'" aria-label="Search Result Teaser">'""", """'">'"""), encoding="utf-8")


def drop_empty_columns(table):
    """Remove a column whose every cell is empty, such as Description beside fields nobody has described."""
    rows = re.findall(r"<tr>.*?</tr>", table[0], re.S)
    cells = [re.findall(r"<t[hd]\b[^>]*>.*?</t[hd]>", row, re.S) for row in rows]
    if len(rows) < 2 or len({len(row) for row in cells}) != 1:
        return table[0]
    empty = {at for at in range(1, len(cells[0]))
             if not any(re.sub(r"<[^>]+>|\s", "", row[at]) for row in cells[1:])}
    if not empty:
        return table[0]
    html = table[0]
    for row, found in zip(rows, cells):
        html = html.replace(row, "<tr>" + "".join(cell for at, cell in enumerate(found) if at not in empty) + "</tr>", 1)
    return html


# Where a long name in a table may break: after a separator and before a capital inside a word, but never inside a plain word.
NAME_BREAKS = re.compile(r"(::|_|/|\.(?=\w)|,(?=\S)|&lt;|(?<=[a-z])(?=[A-Z]))(?=.)")
# What two columns can hold side by side on the smallest phone: the letters of their longest pieces, and of a text worth reading.
PAIR_LETTERS, PAIR_TEXT = 24, 40


def break_names(table):
    """Let the long names in a table break at their separators, so that no column needs a scroll bar or cuts a word."""
    def cell(match):
        """Mark the breaks in one cell: everywhere in its code, and in any name of 14 letters or more in its text."""
        parts, code = re.split(r"(<[^>]+>)", match[2]), False
        for at, part in enumerate(parts):
            if part.startswith("<"):
                code = part == "<code>" or code and part != "</code>"
            elif code:
                parts[at] = NAME_BREAKS.sub(r"\1<wbr>", part)
            else:
                parts[at] = re.sub(r"[\w:/.]{14,}", lambda name: NAME_BREAKS.sub(r"\1<wbr>", name[0]), part)
        return match[1] + "".join(parts) + "</td>"
    return re.sub(r"(<td\b[^>]*>)(.*?)</td>", cell, table, flags=re.S)


def crowded(table):
    """Whether a table of two columns is too wide, or its text too long, to stand side by side on a phone."""
    rows = [re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.S) for row in re.findall(r"<tr\b.*?</tr>", table, re.S)]
    rows = [[unescape(re.sub(r"<[^>]+>", "", cell.replace("<wbr>", " "))) for cell in row] for row in rows if len(row) == 2]
    longest = [max((len(piece) for row in rows for piece in re.split(r"[\s-]+", row[at])), default=0) for at in (0, 1)]
    return sum(longest) > PAIR_LETTERS or any(len(row[1]) > PAIR_TEXT for row in rows)


def stack_table(table):
    """
    Prepare a table for phones, where each row becomes a block. With three or more columns every value is named after its heading.
    Two columns only stack when they would be crowded, and then keep their heading above the blocks instead.
    """
    names = [re.sub(r"<[^>]+>", "", name).strip() for name in re.findall(r"<th\b[^>]*>(.*?)</th>", table, re.S)]
    if len(names) < 2 or len(names) == 2 and not crowded(table):
        return table
    kind = "stack" if len(names) > 2 else "stack pair"

    def named(row):
        """Label one row's cells in order. The roles are written out because a browser drops them from a table shown as blocks."""
        labels = iter(names)
        def cell(match):
            """Label one cell and hold its content together, so that a grid can place it beside the label."""
            value = f'<div class="value">{match[1].strip()}</div>' if match[1].strip() else ""
            return f'<td role="cell" data-label="{next(labels, "")}">{value}</td>'
        return re.sub(r"<td\b[^>]*>(.*?)</td>", cell, row[0], flags=re.S).replace("<tr>", '<tr role="row">')
    head, body = table.split("</thead>", 1)
    head = head.replace("<table>", f'<table class="{kind}" role="table">').replace("<thead>", '<thead role="rowgroup">').replace("<tr>", '<tr role="row">')
    head = re.sub(r"<th\b", '<th role="columnheader"', head)
    return head + "</thead>" + re.sub(r"<tr>.*?</tr>", named, body, flags=re.S).replace("<tbody>", '<tbody role="rowgroup">')


def frame_chapters(book, footer):
    """Give every chapter one h1, a skip link as its first Tab stop and the site's affiliation line and footer after its navigation."""
    skip = '<a class="skip-to-content" href="#mdbook-content">Skip to chapter</a>'
    foot = footer.replace("<p>Not affiliated", '<p class="book-foot">Not affiliated')
    for page in book.rglob("*.html"):
        html = page.read_text()
        if 'id="mdbook-content"' not in html:
            continue
        # The book's name is hidden in the site's header row; the chapter title is the page's only h1.
        html = re.sub(r'<h1 class="menu-title">(.*?)</h1>', r'<div class="menu-title">\1</div>', html, flags=re.S)
        # The sidebar control is a label for a checkbox that carries the state, and a label may not carry ARIA names or states.
        html = re.sub(r'(<label id="mdbook-sidebar-toggle"[^>]*?) aria-label="[^"]*" aria-controls="[^"]*"', r"\1", html)
        html = html.replace('id="mdbook-sidebar-toggle-anchor" class="hidden"',
                            'id="mdbook-sidebar-toggle-anchor" class="hidden" aria-label="Chapters" aria-controls="mdbook-sidebar"')
        html = re.sub(r"<table>.*?</table>", lambda table: stack_table(break_names(drop_empty_columns(table))), html, flags=re.S)
        html = re.sub(r"(<body[^>]*>)", lambda match: match[1] + skip, html, count=1)
        start = html.find('<nav class="nav-wrapper"')
        end = html.find("</nav>", start) + len("</nav>") if start >= 0 else -1
        if end > 0:
            html = html[:end] + foot + html[end:]
        page.write_text(html)


def benchmark_parts():
    """Render the sample benchmark with the page's own script, so the page is complete before any script runs."""
    built = subprocess.run(["node", str(HERE / "build-benchmarks.mjs"), str(BENCHMARK_SAMPLE)],
                           check=True, capture_output=True, encoding="utf-8")
    return {f"@@BENCHMARK_{name.upper()}@@": value for name, value in json.loads(built.stdout).items()}


def link_release_assets(page, config):
    """Give every direct download its Beta address at build time, so the links work before any script runs."""
    assets = {**config["assets"], **config["manual_assets"]}

    def linked(match):
        """Add the address of one platform's file to its link."""
        platform, architecture = match[2].split("/")
        return f'{match[1]} href="{escape(config["download_base"] + assets[platform][architecture])}"'
    return re.sub(r'(<a\b[^>]*\bdata-release-asset="([^"]+)")', linked, page)


def label_chapter_links(book):
    """Name the destination of each chapter's Previous and Next card, which mdBook leaves blank."""
    card = re.compile(r'(<a rel="[^"]*" href="([^"#]+)[^"]*" class="mobile-nav-chapters (previous|next)" '
                      r'title="[^"]*" aria-label=")[^"]*("[^>]*>)')
    for page in book.rglob("*.html"):
        def named(match):
            """Rewrite one card from the title of the chapter it links to."""
            target = (page.parent / match[2]).resolve()
            source = re.search(r"<title>(.*?)</title>", target.read_text(), re.S)
            name = source[1].rpartition(" - ")[0].strip() or source[1].strip()
            direction = "Previous" if match[3] == "previous" else "Next"
            return f'{match[1]}{direction} chapter: {name}{match[4]}<span class="chapter-name">{name}</span>'
        html = page.read_text()
        labelled = card.sub(named, html)
        if labelled != html:
            page.write_text(labelled)


def capability_descriptors(text):
    """Extract the pinned client's declarative fields, failing on unsupported types."""
    body = text.split("grants! {", 1)[1].split("\n}", 1)[0]
    pattern = r'(?:\s*///[^\n]*\n)+\s*#\[permission\(("(?:[^"\\]|\\.)*"), (true|false)(?:, (true|false))?\)\]\s*pub (\w+): ([^,]+),'
    result = []
    for match in re.finditer(pattern, body):
        label, sensitive, packet_only, name, kind = match.groups()
        if kind not in {"bool", "Vec<String>"}:
            raise ValueError("unsupported grant type: " + kind)
        docs = " ".join(re.findall(r'///\s*(.*)', match.group(0)))
        result.append({"name": name, "label": json.loads(label), "description": PERMISSIONS.get(name, docs),
                       "sensitive": sensitive == "true", "packet_only": packet_only == "true",
                       "type": "commands" if kind == "Vec<String>" else "boolean"})
    if not result or len(result) != len(re.findall(r'pub \w+:', body)):
        raise ValueError("client capability declarations changed; update the extractor")
    return result


def build(repository, output, marketplace_backend="http"):
    """Render site files from the declared inputs in a client checkout."""
    config = json.loads((repository / INPUTS["release_manifest"]).read_text(encoding="utf-8"))
    repository_url = "https://github.com/" + config["repository"]
    config["release_url"] = repository_url + "/releases/latest"
    config["download_base"] = config["release_url"] + "/download/"
    config["install_command"] = (
        f'curl -fsSL {config["download_base"]}{config["install_script"]} | sh'
    )
    config["nightly_base"] = repository_url + "/releases/download/nightly/"
    config["nightly_install_command"] = config["install_command"] + " -s -- --channel nightly"
    contract = json.loads((repository / INPUTS["api_contract"]).read_text(encoding="utf-8"))
    api_origin = next(value["value"] for value in contract["constants"]
                      if value["rust_name"] == "CINNABAR_API_BASE_URL")
    config["online_count_url"] = api_origin.rstrip("/") + "/v1/presence/count"
    config["unique_count_url"] = api_origin.rstrip("/") + "/v1/users/count"
    config["download_count_url"] = api_origin.rstrip("/") + "/v1/downloads/count"
    config["online_history_url"] = api_origin.rstrip("/") + "/v1/presence/history"
    config["benchmarks_url"] = api_origin.rstrip("/") + "/v1/benchmarks"
    if marketplace_backend not in {"http", "mock"}:
        raise ValueError("marketplace backend must be http or mock")
    config["marketplace"] = {"api_url": api_origin.rstrip("/") + "/v1", "backend": marketplace_backend}
    capabilities = capability_descriptors((repository / INPUTS["mod_grants"]).read_text(encoding="utf-8"))
    icon = (repository / INPUTS["icon"]).read_text(encoding="utf-8")
    red = ET.fromstring(icon).find("{http://www.w3.org/2000/svg}rect").attrib["fill"]
    header_styles = (HERE / "site-header.css").read_text(encoding="utf-8")
    replacements = {
        "@@THEME_COLOR@@": re.search(r"--ground: (#[0-9a-f]{6});", header_styles)[1],
        "@@DISCORD_MARK@@": (repository / INPUTS["discord_mark"]).read_text(encoding="utf-8").strip(),
        "@@RED@@": red,
        "@@FAVICON@@": "data:image/svg+xml," + quote(icon, safe=""),
        "@@REPOSITORY_URL@@": repository_url,
        "@@API_ORIGIN@@": api_origin.rstrip("/"),
        "@@TITLE_SRCSET@@": ", ".join(f"/title-{width}.webp {width}w" for width in TITLE_WIDTHS),
        "@@WARNING@@": WARNING,
        "@@SITE_HEADER_STYLES@@": header_styles,
        "@@ARCADE_STYLES@@": (HERE / "arcade.css").read_text(encoding="utf-8"),
        **benchmark_parts(),
    }
    output.mkdir(parents=True, exist_ok=True)
    header = (HERE / "site-header.html.in").read_text(encoding="utf-8")
    footer = (HERE / "site-footer.html.in").read_text(encoding="utf-8").strip()
    for marker, value in replacements.items():
        header = header.replace(marker, value)
        footer = footer.replace(marker, value)
    published = {}
    preview = marketplace_backend == "mock"
    for template, target in PAGES:
        page_header = header.replace("@@DOCS_CURRENT@@", "").replace(
            "@@MOD_CURRENT@@", ' aria-current="page"' if target.startswith("mod/") else "").replace(
            "@@DASHBOARD_CURRENT@@", ' aria-current="page"' if target.startswith("dashboard/") else "").replace(
            "@@BENCHMARKS_CURRENT@@", ' aria-current="page"' if target.startswith("benchmarks/") else "").replace(
            "@@MARKETPLACE_LINK@@", marketplace_link(target.startswith("mods/")))
        page = (HERE / template).read_text(encoding="utf-8").replace("@@SITE_HEADER@@", page_header)
        page = page.replace("@@SITE_FOOTER@@", footer)
        for marker, value in replacements.items():
            page = page.replace(marker, value)
        page = link_release_assets(page, config)
        path = None if target in UNLISTED else public_path(PurePosixPath(target))
        page = describe(page, path, config, published, preview)
        destination = output / target
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(page, encoding="utf-8")
    for capture in MOD_CAPTURES:
        shutil.copyfile(HERE / "assets" / "mod" / capture, output / "mod" / capture)
    (output / "marketplace.css").write_text((HERE / "marketplace.css").read_text(encoding="utf-8").replace("@@RED@@", red), encoding="utf-8")
    shutil.copyfile(HERE / "benchmarks.css", output / "benchmarks.css")
    shutil.copyfile(HERE / "benchmarks.js", output / "benchmarks.js")
    serialized = json.dumps(capabilities, ensure_ascii=True)
    (output / "marketplace-capabilities.js").write_text(
        '(function(data){if(typeof module!=="undefined"&&module.exports)module.exports=data;'
        'else window.CinnabarCapabilities=data;})(' + serialized + ');\n', encoding="utf-8")
    (output / "marketplace").mkdir(exist_ok=True)
    shutil.copyfile(output / "mods/index.html", output / "marketplace/index.html")
    for script in ("marketplace-core.js", "marketplace-mock.js", "marketplace-http.js",
                   "marketplace-content.js", "marketplace-validation.js", "marketplace-page.js", "marketplace.js", "dashboard.js"):
        shutil.copyfile(HERE / script, output / script)
    subprocess.run(["node", str(HERE / "build-validator.mjs"), str(output / "validator")], check=True)
    (output / "downloads.js").write_text("window.CINNABAR_DOWNLOADS = " + json.dumps(config) + ";\n")
    shutil.copyfile(HERE / "app.js", output / "app.js")
    shutil.copyfile(HERE / "activity.js", output / "activity.js")
    shutil.copyfile(HERE / "presence.js", output / "presence.js")
    shutil.copyfile(HERE / "download-count.js", output / "download-count.js")
    shutil.copyfile(HERE / "history.js", output / "history.js")
    for script in ("arcade-scene.js", "arcade-ui.js", "arcade-chart.js"):
        shutil.copyfile(HERE / script, output / script)
    shutil.copyfile(repository / INPUTS["title"], output / "title.png")
    shutil.copyfile(repository / INPUTS["icon"], output / "favicon.svg")
    subprocess.run(["node", str(HERE / "build-images.mjs"), str(output / "title.png"), str(output / "favicon.svg"),
                    red, str(output), *map(str, TITLE_WIDTHS)], check=True)
    for directory in PUBLIC_ASSETS:
        if (HERE / "assets" / directory).is_dir():
            shutil.copytree(HERE / "assets" / directory, output / "assets" / directory, dirs_exist_ok=True)
    shutil.copyfile(SHARE_IMAGE, output / SHARE_IMAGE_PATH.lstrip("/"))
    build_book(repository, output, red, header, footer)
    describe_book(output, config, published, preview)
    write_indexes(output, config, published, WARNING)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=CHECKOUT)
    parser.add_argument("--output", type=Path, default=HERE / "dist")
    parser.add_argument("--marketplace-backend", choices=("http", "mock"), default="http",
                        help="use mock only for an explicitly labelled local preview")
    args = parser.parse_args()
    build(args.source, args.output, args.marketplace_backend)
