# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A static Astro site (no server runtime, no database, no CMS) that consolidates a homepage, a migrated WordPress blog, and a migrated MediaWiki instance into one deployable unit. It's deployed to GitHub Pages on every push to `main`. See [README.md](README.md) for the full migration backstory — worth reading if a task touches the wiki or blog content, since it explains why certain things (e.g. `scripts/migrate-wiki.ts`, the wiki placeholder page) are intentionally unfinished.

## Commands

```bash
npm run dev                     # local dev server at http://localhost:4321
npm run build                   # production build to dist/
npm run preview                 # serve the built dist/

npm test                        # full Playwright suite (builds + previews + tests)
npm run test:update-snapshots   # regenerate visual baselines — only after reviewing the diff

npm run new-post -- "Title" "Tag1,Tag2"   # scaffold src/content/blog/YYYY-MM-DD-slug.md
npm run new-wiki -- "Title"                # scaffold src/pages/wiki/slug.md
npm run add-image -- /path/to.jpg <slug|wiki>   # resize/compress into public/blog-media or public/wiki-media
```

Run a single Playwright test with `npx playwright test e2e/visual.spec.ts` (or `-g "<test name>"`). `npm test` always builds first (see `webServer` in [playwright.config.ts](playwright.config.ts)), so there's no separate "start the app then test" step.

There is no separate lint/typecheck script; `astro check` isn't wired up as an npm script, so rely on the editor's TS server / `npx astro check` if you need to verify types directly.

## Architecture

**Content is code.** Blog posts (`src/content/blog/*.md`) are an Astro content collection validated against the schema in [src/content.config.ts](src/content.config.ts). Wiki articles (`src/pages/wiki/*.md`) are *not* a collection — they're plain Astro pages, and [src/pages/wiki/Main_Page.astro](src/pages/wiki/Main_Page.astro) derives the article index (titles, dates, thumbnails, descriptions) by parsing each file's frontmatter/content at build time via `import.meta.glob`. Adding a wiki page requires no index update; adding a *section/hub* page (one that mainly links out, e.g. `engineering.md`) requires adding its slug to `SECTION_SLUGS` in `Main_Page.astro` so it's badged correctly.

**Topic gateways cut across all three content types.** [src/pages/topics/\[gateway\].astro](src/pages/topics/[gateway].astro) renders a per-topic page (`ai`, `radio`, `homelab`, `embedded`, `software`, `energy`) that aggregates matching blog posts, wiki articles, and GitHub repos:
- Blog posts map to gateways via the hardcoded `blogTagToGateways` table inside that file (keyed on the fixed blog tag taxonomy documented in the README).
- Wiki articles and GitHub repos map to gateways via manually-maintained lookup tables: [src/data/wiki-gateways.json](src/data/wiki-gateways.json) and [src/data/repo-gateways.json](src/data/repo-gateways.json), each `{ slug/repo-name: [gateway, ...] }`. A new wiki page or repo that should surface on a topic page needs an entry added here — nothing does this automatically.

**GitHub repos are fetched at build time, not committed.** [src/lib/github.ts](src/lib/github.ts) calls the GitHub REST API for all public/non-fork/non-archived repos under `milesburton`, using `GH_TOKEN`/`GITHUB_TOKEN` if present to avoid the 60/hour unauthenticated rate limit. On any fetch failure it returns `[]` rather than throwing — a rate limit or network blip degrades a section to empty instead of failing the build. Keep that fail-open behavior in mind when touching this file: it's deliberate, not an oversight.

**Shared helpers** live in `src/lib/`: [format.ts](src/lib/format.ts) has the three date formatters used across post/article/repo dates (short, long, month-year — match the existing one for the context rather than introducing a fourth), and [posts.ts](src/lib/posts.ts) has `getHeroImage`, which falls back to the first `<img>` in a post body when `featuredImage` frontmatter is absent (needed for posts migrated from WordPress that predate that field).

**Testing** ([e2e/](e2e/)) has three specs: `structure.spec.ts` (console errors, broken links/images across page templates), `alignment.spec.ts` (layout regressions like misaligned cards), and `visual.spec.ts` (pixel-diff against committed baselines in `e2e/visual.spec.ts-snapshots/`, 5% diff tolerance to absorb font-rendering noise — see the comment in [playwright.config.ts](playwright.config.ts) if that threshold ever needs revisiting). All three run in CI on every push/PR. Regenerate snapshots only for an intentional visual change, and review the diff before committing it.

## Content conventions

- Blog tags must come from the fixed taxonomy listed in the README (`AI, Amateur Radio, Career, Coding, Databases, DevOps, Electric Vehicles, Hardware, Home Lab, Life, Networking, News, Renewables, Retro & Gaming, Security`). `npm run new-post` warns but doesn't block on an unknown tag — add it to `KNOWN_TAGS` in [scripts/new-post.mjs](scripts/new-post.mjs) deliberately rather than letting one slip in as a typo.
- `www.milesburton.com/w` (the old MediaWiki) is a compromised/spam-corrupted source — never script against it in bulk or trust its content wholesale. `scripts/migrate-wiki.ts` is a known-unfinished starting point (naive regex Markdown conversion, broken link handling) for manually porting real articles in one at a time, not a working pipeline.

## Local delegate

For every commit, draft the message with `delegate_to_local` (task `commit_message`, input = the
staged diff). For every PR description, use task `pr_body`.
Review the draft. Use it as-is, edit it, or write your own, then always call `delegate_feedback`
with the callId and `accepted`, `edited` or `rejected` (plus a short note when edited or rejected).
If `delegate_to_local` returns `ok: false`, write the text yourself and carry on.
