"""Check what search engines, link previews and agents read from the built site."""

from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import importlib.util
import json
from pathlib import Path
import struct
import tempfile
import unittest
import xml.etree.ElementTree as ET

import metadata as METADATA


SITE = Path(__file__).resolve().parents[1]
SOURCE = SITE / ".source"
SPEC = importlib.util.spec_from_file_location("site_render_metadata", SITE / "render.py")
RENDER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RENDER)

ORIGIN = "https://cinnabar.gg"
# Error pages, staff tools and shared templates stay out of search.
UNLISTED = {"404.html", "docs/modding/404.html", "dashboard/index.html", "profile/index.html", "setup/index.html", "clip.html"}
# Files that repeat another page, and the address that page is indexed at.
COPIES = {"marketplace/index.html": "/mods/", "docs/modding/introduction.html": "/docs/modding/"}
SITE_PAGES = {"index.html": "/", "mod/index.html": "/mod/", "mods/index.html": "/mods/", "benchmarks/index.html": "/benchmarks/",
              "clips/index.html": "/clips/"}


class Head(HTMLParser):
    """Collect a page's metadata, headings and images."""

    def __init__(self, html):
        super().__init__()
        self.meta, self.links, self.images, self.graphs = {}, {}, [], []
        self.title, self.language, self.headings, self.reading = "", None, [], None
        self.feed(html)

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "html":
            self.language = attrs.get("lang")
        elif tag == "meta" and "content" in attrs:
            self.meta.setdefault(attrs.get("name") or attrs.get("property"), []).append(attrs["content"])
        elif tag == "link":
            self.links.setdefault(attrs["rel"], []).append(attrs.get("href"))
        elif tag == "img":
            self.images.append(attrs)
        elif tag == "h1":
            self.headings.append(attrs)
        elif tag == "title" or attrs.get("type") == "application/ld+json":
            self.reading = tag

    def handle_data(self, data):
        if self.reading == "title":
            self.title += data
        elif self.reading == "script":
            self.graphs.append(json.loads(data))

    def handle_endtag(self, tag):
        if tag == self.reading:
            self.reading = None

    def entities(self):
        """Return the page's schema.org entities by type."""
        graph, = self.graphs
        assert graph["@context"] == "https://schema.org"
        return {entity["@type"]: entity for entity in graph["@graph"]}


def read(output):
    """Parse every page mdBook does not reserve for its own sidebar frame."""
    return {name: Head(page.read_text(encoding="utf-8")) for page in sorted(output.rglob("*.html"))
            if (name := page.relative_to(output).as_posix()) != "docs/modding/toc.html"}


class MetadataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        """Build the pinned production site and the preview once, side by side."""
        temporary = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        cls.output, cls.preview_output = Path(temporary.name) / "live", Path(temporary.name) / "preview"
        with ThreadPoolExecutor() as pool:
            builds = [pool.submit(RENDER.build, SOURCE, cls.output),
                      pool.submit(RENDER.build, SOURCE, cls.preview_output, "mock")]
            for build in builds:
                build.result()
        cls.pages = read(cls.output)
        cls.indexed = {name: page for name, page in cls.pages.items() if name not in UNLISTED}
        cls.manifest = json.loads((SOURCE / RENDER.INPUTS["release_manifest"]).read_text(encoding="utf-8"))

    def sitemap(self):
        """Return the sitemap's addresses in order."""
        root = ET.parse(self.output / "sitemap.xml").getroot()
        self.assertEqual(root.tag, "{http://www.sitemaps.org/schemas/sitemap/0.9}urlset")
        return [location.text for location in root.iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]

    def test_every_page_names_the_address_it_is_served_at(self):
        """A canonical ending in .html or index.html would point search engines at a redirect."""
        self.assertGreater(len(self.indexed), 50)
        for name, page in self.indexed.items():
            served = "/" + (name[:-len("index.html")] if name.endswith("index.html") else name[:-len(".html")])
            address = ORIGIN + COPIES.get(name, served)
            self.assertEqual(page.links["canonical"], [address], name)
            self.assertEqual(page.meta["og:url"], [address], name)
            self.assertNotIn("robots", page.meta, name)
        for name, address in SITE_PAGES.items():
            self.assertEqual(self.pages[name].links["canonical"], [ORIGIN + address])

    def test_sitemap_lists_each_indexed_address_once(self):
        addresses = self.sitemap()
        self.assertEqual(len(addresses), len(set(addresses)))
        self.assertEqual(set(addresses), {page.links["canonical"][0] for page in self.indexed.values()})

    def test_robots_allows_crawling_and_names_the_sitemap(self):
        rules = (self.output / "robots.txt").read_text(encoding="utf-8").split("\n")
        self.assertEqual(rules, ["User-agent: *", "Allow: /", "", f"Sitemap: {ORIGIN}/sitemap.xml", ""])

    def test_llms_index_links_every_page_and_keeps_the_warning(self):
        text = (self.output / "llms.txt").read_text(encoding="utf-8")
        self.assertTrue(text.startswith("# Cinnabar\n\n> "))
        self.assertIn(RENDER.WARNING, text)
        self.assertIn("Not affiliated with Mojang or Microsoft.", text)
        links = [line.split("](", 1)[1].split("): ", 1)[0] for line in text.splitlines() if line.startswith("- [")]
        self.assertEqual(sorted(links), sorted([*self.sitemap(), "https://github.com/" + self.manifest["repository"]]))

    def test_every_page_has_a_complete_link_preview(self):
        """The declared size comes from the image's own header, and WhatsApp needs it under 600 KB."""
        image = (self.output / "assets/og-image.jpg").read_bytes()
        self.assertEqual(image, (SITE / "assets/og-image.jpg").read_bytes())
        self.assertEqual(image[:3], b"\xff\xd8\xff")
        self.assertEqual(METADATA.jpeg_size(image), (1200, 630))
        self.assertLess(len(image), 600_000)
        for name, page in self.pages.items():
            description, = page.meta["description"]
            self.assertTrue(description, name)
            self.assertLessEqual(len(description), 160, name)
            expected = {
                "og:site_name": "Cinnabar", "og:title": page.title, "og:description": description,
                "og:type": "article" if name in self.indexed and name.startswith("docs/") else "website",
                "og:image": ORIGIN + "/assets/og-image.jpg", "og:image:type": "image/jpeg",
                "og:image:width": "1200", "og:image:height": "630",
                "twitter:card": "summary_large_image", "twitter:title": page.title,
                "twitter:description": description, "twitter:image": ORIGIN + "/assets/og-image.jpg",
            }
            self.assertEqual({key: page.meta.get(key) for key in expected},
                             {key: [value] for key, value in expected.items()}, name)
            self.assertTrue(page.meta["og:image:alt"][0])
            self.assertEqual(page.meta["og:image:alt"], page.meta["twitter:image:alt"])

    def test_home_page_describes_the_site_and_its_free_download(self):
        """Take platforms from the release manifest, and never publish a version or rating the build cannot know."""
        entities = self.pages["index.html"].entities()
        self.assertEqual(set(entities), {"WebSite", "Organization", "SoftwareApplication"})
        application = entities["SoftwareApplication"]
        self.assertEqual(application["operatingSystem"], "Windows, macOS, Linux, Android")
        self.assertEqual({name.lower() for name in application["operatingSystem"].split(", ")},
                         {*self.manifest["assets"], *self.manifest["manual_assets"]})
        self.assertEqual(application["applicationCategory"], "GameApplication")
        self.assertEqual((application["offers"]["price"], application["offers"]["priceCurrency"]), ("0", "USD"))
        for name, page in self.indexed.items():
            text = json.dumps(page.graphs)
            for claim in ("softwareVersion", "aggregateRating", "review", "datePublished"):
                self.assertNotIn(f'"{claim}"', text, name)
        logo = entities["Organization"]["logo"].removeprefix(ORIGIN)
        self.assertTrue((self.output / logo.lstrip("/")).is_file())

    def test_inner_pages_have_breadcrumbs_and_chapters_are_articles(self):
        for name, page in self.indexed.items():
            if name == "index.html":
                continue
            entities = page.entities()
            trail = entities["BreadcrumbList"]["itemListElement"]
            self.assertEqual([item["position"] for item in trail], list(range(1, len(trail) + 1)), name)
            self.assertEqual(trail[0]["item"], ORIGIN + "/", name)
            self.assertEqual(trail[-1]["item"], page.links["canonical"][0], name)
            if name.startswith("docs/"):
                self.assertEqual(entities["TechArticle"]["headline"], page.title.rpartition(" - ")[0], name)
                self.assertEqual(entities["TechArticle"]["url"], page.links["canonical"][0], name)
        mod = self.pages["mod/index.html"].entities()["SoftwareApplication"]
        self.assertEqual((mod["name"], mod["softwareRequirements"]), ("Cinnabar Mod", "Cinnabar"))

    def test_unlisted_pages_and_previews_stay_out_of_search(self):
        """The preview deploys to a public address with sample mods, so no page there may be indexed."""
        preview = read(self.preview_output)
        self.assertEqual(set(preview), set(self.pages))
        for output, pages in [(self.output, self.pages), (self.preview_output, preview)]:
            for name in ["profile/index.html", "setup/index.html", "clip.html"]:
                self.assertNotIn("og:url", pages[name].meta)
            for index in ["sitemap.xml", "robots.txt", "llms.txt"]:
                text = (output / index).read_text(encoding="utf-8")
                for route in ["/profile/", "/setup/", "/s/", "/clip/"]:
                    self.assertNotIn(ORIGIN + route, text)
        for name, page in [*preview.items(), *((name, self.pages[name]) for name in UNLISTED)]:
            self.assertEqual(page.meta["robots"], ["noindex, follow"], name)
            self.assertNotIn("canonical", page.links, name)
            self.assertEqual(page.graphs, [], name)

    def test_page_titles_headings_and_images_are_complete(self):
        site = [self.pages[name] for name in SITE_PAGES]
        for values in ([page.title for page in site], [page.meta["description"][0] for page in site]):
            self.assertEqual(len(values), len(set(values)))
        for name, page in self.pages.items():
            self.assertEqual(page.language, "en", name)
            self.assertNotIn({"class": "menu-title"}, page.headings, name)
            for image in page.images if not name.startswith("docs/") else []:
                self.assertTrue({"alt", "width", "height"} <= image.keys(), (name, image.get("src", "")[:60]))
        for name in SITE_PAGES:
            self.assertEqual(len(self.pages[name].headings), 1, name)
            self.assertTrue(30 <= len(self.pages[name].title) <= 60, name)

    def test_icons_are_files_a_crawler_can_fetch(self):
        """Search results cannot use an inlined icon, and phones need an opaque 180 px PNG."""
        self.assertEqual((self.output / "favicon.svg").read_bytes(), (SOURCE / RENDER.INPUTS["icon"]).read_bytes())
        touch = (self.output / "apple-touch-icon.png").read_bytes()
        self.assertEqual(struct.unpack(">II", touch[16:24]), (180, 180))
        self.assertEqual(touch[25], 2, "the icon must have no alpha channel")
        for name, page in self.pages.items():
            self.assertEqual(page.links["apple-touch-icon"], ["/apple-touch-icon.png"], name)
            if not name.startswith("docs/"):
                self.assertEqual(page.links["icon"], ["/favicon.svg"], name)

    def test_chapter_summary_reads_prose_and_cuts_at_a_word(self):
        def summary(chapter):
            return METADATA.chapter_summary(f"<title>Camera - Book</title><main><h1>Camera</h1>{chapter}</main>")
        self.assertEqual(summary("<p><code>a:b/c@1</code></p>\n<p>Moves &amp; tilts <a href='#'>the\nview</a>.</p>"
                                 "<h2>Types</h2><p>Later.</p>"), "Moves & tilts the view.")
        self.assertEqual(summary("<h2>Types</h2><p>Only below.</p>"), "Only below.")
        self.assertEqual(summary("<p>One.</p>\n<p>Two.</p>\n<pre><code>x</code></pre>\n<p>Three.</p>"), "One. Two.")
        self.assertEqual(summary("<p>A mod exports two callbacks:</p>\n<ul><li>init</li></ul>\n<p>In Rust.</p>"),
                         "A mod exports two callbacks…")
        self.assertEqual(summary("<ul><li>None</li></ul>"), "Camera - Book")
        long = summary("<p>" + "set-label " * 40 + "</p>")
        self.assertLessEqual(len(long), 160)
        self.assertTrue(long.endswith("set-label…"), long)

    def test_upstream_text_cannot_break_out_of_the_metadata(self):
        html = ('<title>&lt;/script&gt; - Book</title>'
                '<meta name="description" content="A &quot;b&quot; &lt;/script&gt;">')
        described = METADATA.describe(html, "/docs/modding/x", self.manifest, {})
        self.assertEqual(described.count("</script>"), 1)
        page = Head(described)
        self.assertEqual(page.entities()["TechArticle"]["headline"], "</script>")
        self.assertEqual(page.meta["og:description"], ['A "b" </script>'])

    def test_a_new_release_platform_must_be_named(self):
        """Dropping an unknown platform would understate what the client runs on."""
        config = {**self.manifest, "release_url": "", "manual_assets": {"plan9": {}}}
        with self.assertRaisesRegex(ValueError, "plan9"):
            METADATA.structured_data("/", "Cinnabar", "", config)


if __name__ == "__main__":
    unittest.main()
