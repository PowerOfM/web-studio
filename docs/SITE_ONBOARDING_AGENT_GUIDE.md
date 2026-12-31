# Agent Guide: Configuring a Website for Web Studio

This guide is written for coding agents onboarding a new (or existing) static website—such as an Astro site—to **Web Studio**. Follow these steps so non-technical editors can update all text, images, settings, and structured lists visually or via the sidebar without ever editing `.astro` / template files.

---

## Core Principle

**Templates own layout and styling; data files own 100% of user-facing content.**

- Every heading, paragraph, button label, card, FAQ, image path, and site-wide setting lives in `src/data/*.json` or `src/data/<collection>/*.md`.
- `.astro` templates import those data files and annotate rendered elements with `data-edit`, `data-edit-type`, `data-show-if`, and `data-edit-collection` attributes.
- `.web-studio.json` at the repo root tells Web Studio about every page, global setting, collection, media folder, and editable path.
- A 1-line `<script>` in `<head>` loads Web Studio's centralized `/bridge-loader.js` **only** when the site is opened inside a Web Studio iframe (0 bytes / 0 network requests for normal visitors).

---

## Step 1: Add the Visual Bridge Loader

Add this 1-line snippet inside `<head>` of your root layout (e.g. `src/layouts/Layout.astro`):

```html
<!-- Web Studio visual bridge (zero cost for regular site visitors) -->
<script is:inline>if(window.self!==window.top){var s=document.createElement("script");s.src=(location.hostname==="localhost"||location.hostname==="127.0.0.1"?"http://localhost:5173":"https://studio.greatby.design")+"/bridge-loader.js";s.dataset.siteScript="/assets/js/web-studio-site.js";document.head.appendChild(s);}</script>
```

### Rules for the bridge loader
- **Keep all loader logic in `web-studio/public/bridge-loader.js`**. Do **not** inline origin-checking or `bridge.js` injection logic in client repos.
- If the site does **not** use a custom `public/assets/js/web-studio-site.js`, omit `s.dataset.siteScript=...;`.
- On non-Astro sites (HTML, Next.js, Eleventy), omit `is:inline`.
- `bridge-loader.js` automatically:
  1. Verifies the parent frame origin via `window.location.ancestorOrigins` → verified `document.referrer` → `sessionStorage` (so in-iframe navigation in **Browse** mode keeps the bridge connected across all browsers).
  2. Adds `.web-studio-mode` to `<html>`.
  3. Loads `siteScript` (if set) and `<parentOrigin>/bridge.js` in order (`async = false`).

---

## Step 2: Move All Content into JSON & Markdown Data Files

Audit every `.astro` page and shared component (`Header.astro`, `Footer.astro`, `CTA.astro`, etc.) and extract all user-facing copy and image paths into `src/data/`.

### Recommended `src/data/` layout

```text
src/data/
├── site.json              # Site-wide settings (name, emails, phone, address, nav/footer copy, feature flags)
├── home.json              # Page-specific structured copy for /
├── about.json             # Page-specific structured copy for /about
├── contact.json           # Page-specific structured copy for /contact
├── gallery.json           # Page copy + optional `images: []` array for gallery ordering
├── schedule.json          # Flat JSON array collection (e.g. dates/events)
├── team/                  # Directory Markdown collection (ordered by numeric prefix)
│   ├── 01-maria.md
│   └── 02-joao.md
└── events/                # Directory Markdown collection with photo albums
    └── 01-spring-fair.md
```

### Choosing JSON vs. Markdown

| Content type | Format | Why |
| --- | --- | --- |
| Page sections, hero copy, headings, labels, CTAs, cards, pricing tiers, FAQs, nav/footer strings | `src/data/<page>.json` | Clean nested dot-paths (`hero.heading`, `cards.0.title`), instant inline editing on the canvas. |
| Site-wide settings (contact emails, address, social links, banner toggles, enrollment status) | `src/data/site.json` | Editable once in the **Settings** tab and shared across all pages. |
| Repeated items with long-form rich text (team bios, blog posts, events, curriculum levels) | `src/data/<col>/01-slug.md` | YAML frontmatter for metadata/images + Markdown body edited in the Obsidian-style Markdown editor. |
| Repeated structured items without long prose (simple cards, testimonials) | `src/data/<col>/01-slug.json` or `src/data/<list>.json` | Editable in the **Lists** tab; `01-` numeric prefixes enable drag-and-drop reordering. |
| Photo gallery folder | `public/assets/gallery/` + `src/data/gallery.json` (`images: [...]`) | Managed via the `media-folder` collection with drag-and-drop tile reordering and browser image compression. |

### JSON authoring best practices for Web Studio

1. **Zero hardcoded prose in `.astro`:** Even small labels like `"Back to Gallery"`, `"Read more"`, badge text, or form headings should live in JSON if a client might ever want to change them.
2. **Use explicit object keys and indexed arrays:**
   ```json
   {
     "hero": {
       "image": "/assets/images/hero.webp",
       "heading": "Welcome to <em>Our School</em>",
       "lead": "Community classes every Saturday morning.",
       "ctaLabel": "Register Now"
     },
     "features": [
       {
         "title": "Small Classes",
         "body": "Individual attention for every student."
       }
     ],
     "introParagraphs": [
       "First paragraph of intro text.",
       "Second paragraph of intro text."
     ]
   }
   ```
3. **Plain text vs. inline HTML:**
   - Use plain strings (`data-edit-type="text"`, the default) whenever formatting isn't needed.
   - Use HTML strings (`data-edit-type="html"` + `set:html={...}`) only when the copy intentionally contains inline `<strong>`, `<em>`, `<br />`, or `<a>` tags.
4. **Never store dynamic JS expressions or functions in JSON.** Keep JSON pure data. If a string needs template tokens like `{currentYear}`, resolve them in a small helper and keep the raw string in JSON.
5. **Keep `public/assets/images/` for general images** and reference them by public URL path (e.g. `"/assets/images/hero.webp"`), never by relative `../` imports, so Web Studio's image picker and live preview can swap `src` directly.

### Markdown frontmatter rules

Web Studio's built-in frontmatter parser (`src/client/lib/vfs.ts`) supports:
- Quoted or unquoted strings: `title: "Spring Fair"`
- Booleans & numbers: `draft: false`, `order: 1`
- YAML string arrays (used by `image-list` and `string-array` fields):
  ```yaml
  ---
  title: "Spring Fair 2026"
  draft: false
  date: "2026-05-16"
  image: "/assets/images/spring-cover.webp"
  excerpt: "Highlights from our annual community celebration."
  photos:
    - "/assets/images/spring-01.webp"
    - "/assets/images/spring-02.webp"
  ---

  Full story written in **Markdown** here.
  ```
- **Avoid nested YAML objects** inside frontmatter (keep frontmatter flat keys + flat string arrays).
- **Use two-digit numeric prefixes** (`01-`, `02-`, ...) for files in collections with `"orderedByPrefix": true` so drag-and-drop reordering in Web Studio renames prefixes cleanly.

---

## Step 3: Annotate `.astro` Templates for Visual Editing

### 1. Inline text, HTML, Markdown, and images (`data-edit`)

Every editable DOM node must have `data-edit="<repo-relative-file>#<path>"`:

| Content | Astro markup |
| --- | --- |
| Plain text (JSON) | `<p data-edit="src/data/home.json#hero.lead">{home.hero.lead}</p>` |
| Array item text (JSON) | `{home.features.map((f, i) => <h3 data-edit={`src/data/home.json#features.${i}.title`}>{f.title}</h3>)}` |
| Rich inline HTML (JSON) | `<h1 data-edit="src/data/home.json#hero.heading" data-edit-type="html" set:html={home.hero.heading} />` |
| Markdown frontmatter field | `<h1 data-edit={`${item.filePath}#frontmatter.title`}>{item.title}</h1>` |
| Markdown body | `<div data-edit={`${item.filePath}#body`} data-edit-type="markdown" set:html={item.compiledContent()} />` |
| Image (`<img>`) | `<img src={home.hero.image} alt="" data-edit="src/data/home.json#hero.image" data-edit-type="image" />` |

**Background / Hero images:**
If an `<img data-edit="..." data-edit-type="image">` is positioned as a background layer (`position: absolute` on the `<img>` or its parent, or parent class containing `-bg`), `bridge.js` automatically mounts a floating **"Change Background Photo"** button in the corner of the nearest `<section>` so overlays don't block clicks.

**Important pitfalls to avoid:**
- **Never put `data-edit` on a container that has child elements** unless it is `data-edit-type="html"` or `data-edit-type="markdown"`. For plain text, put `data-edit` on the leaf element (`<h1>`, `<p>`, `<span>`, `<a>`) so editing `textContent` doesn't wipe out icons or sibling tags.
- **Keep `data-edit` paths exact** (always repo-root-relative, e.g. `src/data/home.json#...`, never `../data/home.json#...`).
- **Don't mix text and child markup inside a default `text` node.** Wrap the editable text in its own `<span>` if there's an icon next to it:
  ```astro
  <a href="/contact" class="btn">
    <span data-edit="src/data/home.json#hero.ctaLabel">{home.hero.ctaLabel}</span>
    <svg aria-hidden="true">...</svg>
  </a>
  ```

### 2. Conditional visibility (`data-show-if`)

When a global setting toggles which block is shown (e.g., enrollment status or announcement banner), render **all** variants with server-side `hidden` plus `data-show-if` so toggling the setting in the **Settings** tab updates the preview live:

```astro
<span
  data-show-if="src/data/site.json#enrollment.status==open"
  hidden={site.enrollment.status !== "open"}
>
  Register Now
</span>
<span
  data-show-if="src/data/site.json#enrollment.status!=open"
  hidden={site.enrollment.status === "open"}
>
  Join Waitlist
</span>
```

Supported operators: `==` and `!=`.

### 3. Collections (`data-edit-collection` & `data-edit-item`)

Wrap any rendered list backed by a `.web-studio.json` collection with `data-edit-collection="<collection-id>"`, and mark each item with `data-edit-item="<item-key>"`:

- For `directory-markdown` / `directory-json`: `data-edit-item="src/data/team/01-maria.md"`
- For `json-array`: `data-edit-item={`src/data/schedule.json#${i}`}`
- For `media-folder`: `data-edit-item={`public${imgPublicUrl}`}`

```astro
<div
  class="team-grid"
  data-edit-collection="team"
  data-edit-collection-label="Team Members"
>
  {team.map((member) => (
    <article class="team-card" data-edit-item={member.filePath}>
      <img
        src={member.image}
        alt={member.name}
        data-edit={`${member.filePath}#frontmatter.image`}
        data-edit-type="image"
      />
      <h3 data-edit={`${member.filePath}#frontmatter.name`}>{member.name}</h3>
      <div
        data-edit={`${member.filePath}#body`}
        data-edit-type="markdown"
        set:html={member.compiledContent()}
      />
    </article>
  ))}
</div>
```

`bridge.js` automatically:
- Mounts a **"Manage \<Label\>"** pill on the collection container that opens the **Lists** tab in Web Studio.
- Highlights and focuses the clicked item in the sidebar when a `[data-edit-item]` is clicked.
- Reorders, deletes, and clones `[data-edit-item]` nodes live (you can also include a `<template data-edit-template>` child inside the container as a fallback when a collection starts empty).

### 4. Optional custom live renderers (`public/assets/js/web-studio-site.js`)

If a collection has complex layout logic (e.g., month groupings, conditional badges, or separators between items) where the generic DOM cloner isn't enough, add `public/assets/js/web-studio-site.js`:

```js
window.__WEB_STUDIO_SITE__ = {
  collectionLabels: {
    team: "Team Members",
    events: "Events & Photo Albums",
  },
  collectionRenderers: {
    team(items, { escapeHtml, activeEditEl }) {
      const container = document.querySelector('[data-edit-collection="team"]');
      if (!container || (activeEditEl && container.contains(activeEditEl))) {
        return false;
      }
      // Re-render container.innerHTML from `items` (keep data-edit-item & data-edit attrs!)
      return true;
    },
  },
};
```

Each item passed to a renderer includes all frontmatter/JSON fields plus `itemKey`, `filePath`, `slug`, `isMarkdown`, `renderedHtml`, `previewImage`, and `preview_<field>` for every `image` and `image-list` field.

---

## Step 4: Create `.web-studio.json` at the Repo Root

`.web-studio.json` drives the page selector, **Settings** tab, **Lists** tab, image uploads, security guardrails, and AI assistant context.

```json
{
  "version": 1,
  "name": "My Website Name",
  "framework": "astro",
  "pages": [
    { "label": "Home", "path": "/", "dataFiles": ["src/data/home.json", "src/data/site.json"] },
    { "label": "About", "path": "/about", "dataFiles": ["src/data/about.json"] },
    { "label": "Contact", "path": "/contact", "dataFiles": ["src/data/contact.json", "src/data/site.json"] }
  ],
  "globals": {
    "label": "Site-Wide Settings",
    "file": "src/data/site.json",
    "groups": [
      {
        "label": "Contact & Location",
        "description": "Shown in the header, footer, and contact page.",
        "fields": [
          { "path": "email", "label": "Contact Email", "type": "text" },
          { "path": "phone", "label": "Phone Number", "type": "text" },
          { "path": "announcement.enabled", "label": "Show Announcement Banner", "type": "boolean" },
          { "path": "announcement.text", "label": "Announcement Text", "type": "text" }
        ]
      }
    ],
    "fields": []
  },
  "collections": [
    {
      "id": "team",
      "label": "Team Members",
      "pagePath": "/about",
      "sortDescription": "Drag and drop items by their grip handle (⋮⋮) to reorder",
      "type": "directory-markdown",
      "directory": "src/data/team",
      "extension": ".md",
      "orderedByPrefix": true,
      "titleField": "name",
      "fields": [
        { "name": "name", "label": "Name", "type": "text", "required": true },
        { "name": "role", "label": "Role / Title", "type": "text" },
        { "name": "image", "label": "Photo", "type": "image" },
        { "name": "body", "label": "Bio (Markdown)", "type": "markdown" }
      ]
    },
    {
      "id": "events",
      "label": "Events & Photo Albums",
      "pagePath": "/events",
      "sortDescription": "Drag and drop items to reorder",
      "type": "directory-markdown",
      "directory": "src/data/events",
      "extension": ".md",
      "orderedByPrefix": true,
      "titleField": "title",
      "fields": [
        { "name": "title", "label": "Event Title", "type": "text", "required": true },
        { "name": "draft", "label": "Draft (hide from public site)", "type": "boolean" },
        { "name": "date", "label": "Date", "type": "date" },
        { "name": "image", "label": "Cover Photo", "type": "image" },
        { "name": "excerpt", "label": "Short Summary", "type": "textarea" },
        { "name": "photos", "label": "Event Photo Album", "type": "image-list" },
        { "name": "body", "label": "Event Story (Markdown)", "type": "markdown" }
      ]
    },
    {
      "id": "gallery",
      "label": "Photo Gallery",
      "pagePath": "/gallery",
      "sortDescription": "Drag and drop thumbnails to reorder",
      "type": "media-folder",
      "directory": "public/assets/gallery",
      "file": "src/data/gallery.json"
    }
  ],
  "media": {
    "imagesDir": "public/assets/images",
    "galleryDir": "public/assets/gallery",
    "publicPrefix": "public",
    "maxDimension": 1920,
    "quality": 0.84
  },
  "permissions": {
    "editablePrefixes": [
      "src/data/",
      "src/pages/",
      "src/components/",
      "src/layouts/",
      "public/assets/",
      ".web-studio.json"
    ],
    "protectedPaths": [
      "package.json",
      "astro.config.mjs",
      "wrangler.toml",
      ".github/"
    ]
  },
  "aiContext": "Concise brand, design-token, and content instructions for the Web Studio AI assistant. Remind the assistant to keep copy in src/data/ and wire data-edit attributes onto new elements."
}
```

### Supported `ManifestField.type` values

| `type` | UI rendered in Web Studio | Stored value |
| --- | --- | --- |
| `text` | Single-line text input | `string` |
| `textarea` | Multi-line textarea | `string` |
| `html` | Text input / inline HTML editor | `string` |
| `markdown` | Obsidian-style live Markdown editor | `string` |
| `image` | Path input + **Browse** button (single image picker + upload) | `string` (public URL) |
| `image-list` | Gallery-style thumbnail grid with drag-and-drop reorder, **Browse** (multi-select), **Upload** (multi-file), lightbox preview, and remove | `string[]` (public URLs) |
| `boolean` | Checkbox | `boolean` |
| `date` | Date picker (`YYYY-MM-DD`) | `string` |
| `select` | Dropdown using `options: [...]` | `string` |
| `string-array` | Repeatable paragraph textareas with Add / Remove | `string[]` |

> **Tip:** Both `image` and `image-list` fields accept an optional `"directory": "public/assets/..."` property to override `media.imagesDir` for that specific field.

---

## Step 5: Register the Site & Verify

### Register in Web Studio Admin (`/admin`)
- **Production (GitHub mode):** Install the Web Studio GitHub App on the site's repo, add the site with `githubOwner`, `githubRepo`, `prodBranch` (`main`), `draftBranch` (`editor/draft`), `liveUrl`, and `previewUrl` (e.g. Cloudflare Pages branch preview URL for `editor/draft`).
- **Local dev:** Add a `local` site pointing `localPath` at the repo (e.g. `../my-site`) and `previewUrl` at the local dev server (e.g. `http://localhost:4321`).

### Agent Verification Checklist

Before finishing onboarding, verify every item:

1. **Build succeeds:** Run `npm run build` in the target website repo with zero errors.
2. **No broken `data-edit` or `data-show-if` keys:** Every static `data-edit="file#path"` and `data-show-if="file#path==..."` in `.astro` templates resolves to a non-`undefined` key in the referenced JSON/Markdown file.
3. **No hardcoded user-facing copy left in `.astro`:** Grep templates for leftover literal text inside headings, paragraphs, buttons, and cards.
4. **Bridge connects on initial load & after Browse navigation:**
   - Open the site in Web Studio → green bridge dot appears.
   - Click text and images in **Edit** mode → inline editing and image picker work, and **Changes** tab shows clean diffs in `src/data/*`.
   - Switch to **Browse** mode, click an internal link to another page, then switch back to **Edit** mode → editing overlays activate immediately without needing a manual refresh.
5. **Collections & Settings work:**
   - Edit a global setting in **Settings** → preview updates live.
   - Add, edit, reorder, and delete items in **Lists** (including `image-list` fields) → diffs update only `src/data/` and `public/assets/`.
