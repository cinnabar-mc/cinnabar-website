"""Describe the published pages to search engines, link previews and agents."""

from html import escape, unescape
import json
from pathlib import Path
import re
import struct
import textwrap
from xml.sax.saxutils import escape as escape_xml


ORIGIN = "https://cinnabar.gg"
NAME = "Cinnabar"
BOOK = "/docs/modding/"
SHARE_IMAGE_PATH = "/assets/og-image.jpg"
SHARE_IMAGE = Path(__file__).resolve().parent / SHARE_IMAGE_PATH.lstrip("/")
SHARE_IMAGE_ALT = ("The Cinnabar logo and the line “A familiar world. A new client.” over a sunset in game, "
                   "where a crowned, winged player looks out from a grassy cliff.")
# The display name of every platform in the release manifest, in the order the site lists them.
PLATFORMS = {"windows": "Windows", "macos": "macOS", "linux": "Linux", "android": "Android"}
ORGANIZATION = {"@type": "Organization", "@id": ORIGIN + "/#organization", "name": NAME, "url": ORIGIN + "/"}
WEBSITE = {"@type": "WebSite", "@id": ORIGIN + "/#website", "name": NAME, "url": ORIGIN + "/"}


def public_path(file):
    """Return the address a relative HTML file is served at, which never ends in index.html or .html."""
    return "/" + re.sub(r"(^|(?<=/))index\.html$|\.html$", "", file.as_posix())


def breadcrumbs(*trail):
    """Return a breadcrumb list from the home page through (name, path) pairs."""
    return {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": position, "name": name, "item": ORIGIN + path}
        for position, (name, path) in enumerate(((NAME, "/"), *trail), 1)]}


def application(name, path, description, **facts):
    """Return a free download. Ratings and versions are left out because the build has no source for them."""
    return {"@type": "SoftwareApplication", "name": name, "url": ORIGIN + path, "description": description,
            "applicationCategory": "GameApplication", "image": ORIGIN + SHARE_IMAGE_PATH,
            "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"}, "publisher": ORGANIZATION, **facts}


def structured_data(path, title, description, config):
    """Return the schema.org entities a page describes."""
    if path.startswith(BOOK):
        chapter, _, book = title.rpartition(" - ")
        article = {"@type": "TechArticle", "headline": chapter, "description": description, "url": ORIGIN + path,
                   "inLanguage": "en", "image": ORIGIN + SHARE_IMAGE_PATH, "isPartOf": WEBSITE,
                   "author": ORGANIZATION, "publisher": ORGANIZATION}
        return [article, breadcrumbs((book, BOOK), *([] if path == BOOK else [(chapter, path)]))]
    if path != "/":
        name = title.partition(" · ")[0]
        mod = [application(name, path, description, softwareRequirements=NAME)] if path == "/mod/" else []
        return [*mod, breadcrumbs((name, path))]
    released = {**config["assets"], **config["manual_assets"]}
    if unknown := released.keys() - PLATFORMS.keys():
        raise ValueError("name the new release platforms in PLATFORMS: " + ", ".join(sorted(unknown)))
    repository = "https://github.com/" + config["repository"]
    return [
        {**WEBSITE, "description": description, "inLanguage": "en", "publisher": {"@id": ORGANIZATION["@id"]}},
        {**ORGANIZATION, "logo": ORIGIN + "/apple-touch-icon.png", "sameAs": [repository.rpartition("/")[0]]},
        application(NAME, path, description, downloadUrl=config["release_url"], sameAs=repository,
                    operatingSystem=", ".join(name for key, name in PLATFORMS.items() if key in released)),
    ]


def jpeg_size(data):
    """Return a JPEG's width and height from its frame header."""
    position = 2
    while data[position + 1] not in (0xC0, 0xC1, 0xC2):  # Baseline, extended and progressive frames.
        position += 2 + int.from_bytes(data[position + 2:position + 4], "big")
    height, width = struct.unpack(">HH", data[position + 5:position + 9])
    return width, height


def describe(html, path, config, published, preview=False):
    """Add a page's link preview, and its canonical address and structured data or a noindex rule.

    `path` is None for pages kept out of search. Every other page is recorded in `published` as path -> (title, description).
    """
    title = unescape(re.search(r"<title>(.*?)</title>", html, re.S)[1]).strip()
    description = unescape(re.search(r'<meta name="description" content="([^"]*)">', html)[1])
    width, height = jpeg_size(SHARE_IMAGE.read_bytes())
    properties = {
        "og:type": "article" if path and path.startswith(BOOK) else "website", "og:site_name": NAME,
        "og:title": title, "og:description": description, "og:image": ORIGIN + SHARE_IMAGE_PATH,
        "og:image:type": "image/jpeg", "og:image:width": width, "og:image:height": height,
        "og:image:alt": SHARE_IMAGE_ALT,
    }
    cards = {"twitter:card": "summary_large_image", "twitter:title": title, "twitter:description": description,
             "twitter:image": ORIGIN + SHARE_IMAGE_PATH, "twitter:image:alt": SHARE_IMAGE_ALT}
    tags = []
    if path is None or preview:
        tags.append('<meta name="robots" content="noindex, follow">')
    else:
        graph = {"@context": "https://schema.org", "@graph": structured_data(path, title, description, config)}
        tags.append(f'<link rel="canonical" href="{ORIGIN + path}">')
        # Escaping "<" keeps chapter text from closing the script element.
        tags.append('<script type="application/ld+json">'
                    + json.dumps(graph, ensure_ascii=False).replace("<", "\\u003c") + "</script>")
    if path is not None:
        properties["og:url"] = ORIGIN + path
        published[path] = (title, description)
    tags += [f'<meta property="{name}" content="{escape(str(value))}">' for name, value in properties.items()]
    tags += [f'<meta name="{name}" content="{escape(value)}">' for name, value in cards.items()]
    return html.replace("</title>", "</title>\n  " + "\n  ".join(tags), 1)


def chapter_text(html):
    """Return the chapter's own markup, without the book's navigation."""
    return re.search(r"<main>(.*?)</main>", html, re.S)[1]


def chapter_summary(html):
    """Return a chapter's first unbroken run of prose, cut at a word to fit a search result."""
    # A paragraph that is only code names an interface. A heading, list or code block ends the run.
    prose = r"<p>(?!\s*<code>[^<]*</code>\s*</p>).*?</p>"
    if run := re.search(rf"{prose}(?:\s+{prose})*", chapter_text(html), re.S):
        text = unescape(re.sub(r"<[^>]+>", "", run[0]))
        if summary := textwrap.shorten(text, 160, placeholder="…", break_on_hyphens=False):
            return re.sub(r":$", "…", summary)
    return unescape(re.search(r"<title>(.*?)</title>", html, re.S)[1]).strip()


def describe_book(output, config, published, preview=False):
    """Describe every chapter from its own text, treating a copy of the book's first page as that page."""
    book = output / BOOK.strip("/")
    first = chapter_text((book / "index.html").read_text(encoding="utf-8"))
    for page in sorted(book.rglob("*.html"), key=lambda page: (page.parent != book, page)):
        html = page.read_text(encoding="utf-8")
        if 'id="mdbook-content"' not in html:
            continue
        path = None if page.name == "404.html" else public_path(page.relative_to(output))
        if chapter_text(html) == first:
            path = BOOK
        html = re.sub(r'<meta name="description" content="[^"]*">',
                      lambda _: f'<meta name="description" content="{escape(chapter_summary(html))}">', html, count=1)
        page.write_text(describe(html, path, config, published, preview), encoding="utf-8")


def write_indexes(output, config, published, warning):
    """Write robots.txt, the sitemap and llms.txt from the pages that were described."""
    (output / "robots.txt").write_text(f"User-agent: *\nAllow: /\n\nSitemap: {ORIGIN}/sitemap.xml\n", encoding="utf-8")
    # No lastmod: the pinned checkout has no history to date a page from.
    (output / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  <url><loc>{escape_xml(ORIGIN + path)}</loc></url>\n" for path in published)
        + "</urlset>\n", encoding="utf-8")

    def links(in_book):
        """List the book's chapters, or the site's other pages."""
        return "\n".join(f"- [{title}]({ORIGIN + path}): {description}"
                         for path, (title, description) in published.items() if path.startswith(BOOK) == in_book)
    (output / "llms.txt").write_text(
        f"# {NAME}\n\n> {published['/'][1]}\n\n{warning}\n\n## Site\n\n{links(False)}\n\n"
        f"## Modding docs\n\n{links(True)}\n\n## Source\n\n"
        f"- [{config['repository']}](https://github.com/{config['repository']}): Client source code and releases\n",
        encoding="utf-8")
