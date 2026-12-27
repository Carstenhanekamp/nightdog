---
status: approved
step: build
branch: feat/one-content-screen
---

# Plan 0080: One Content screen with a real editor

Approved by the maintainer in chat on 2026-12-27.

## Goal

Blog and Content become one screen. A post is a record of a collection that opens in a writing view. Start typing, or ask your agent.

## Part 1: one screen and the editor (`feat/one-content-screen`)

1. The posts collection on Content opens in the writing view: title, intro and text in the middle, and beside it the fields, photo, SEO and GEO checks, focus keyword and meta description that Blog has now. Every Blog function moves along: templates, drafts, publish, preview, the conflict check, unsaved changes, places and logins.
2. The *Blog* item in the sidebar and its page go. The MCP tools `rigora_blog` and `rigora_blog_draft` stay as they are.
3. A rich text editor (Lexical, MIT) for rich text on Content: headings, lists, quote, bold, italic, code, link. It works on the same Markdown as now, through `toMarkdown` and `fromMarkdown`, so the save path and its guards do not change. A `<!-- upload 1 -->` line shows as a block that can be moved or removed but not edited, and is saved exactly as it was.
4. An empty text shows *Start typing, or ask your agent*, with the existing request for a draft.

## Part 2: content in files (`feat/content-in-files`)

1. Rigora finds Markdown and MDX with frontmatter under `content/` (one folder per collection), also in a project without Payload, and shows each folder as a collection.
2. Saving makes a branch from the base, changes only that file, commits, pushes and opens a draft pull request, with the worktree method of `packageFix.ts`. The user's working folder is never touched. A next save of the same file goes to the same open pull request.
3. Frontmatter keeps its order, comments and unknown keys. Only a changed value is written.
4. MDX that the editor cannot hold (imports, components, expressions) shows as a kept block and is written back byte for byte. When a file does not come back identical without edits, it opens as plain text.
5. `rigora_content` also lists the file collections. Read only.

## Done when

- Round trip tests: every fixture file and Payload document comes back identical without edits.
- A save when the file changed on the base in the meantime is refused, as with Payload.
- No path outside the content folder, also not through a link.
- Loading, empty and error states; light, dark and narrow. Docs: `content.md`, and `blog.md` goes into it.

## Out of scope

- Images in files, Keystatic and other CMSs, merging the pull request (stays a click of the user).
