# Content

Content in the project's own Payload CMS, or in Markdown and MDX files in the repository (see *Content in files*). A project with both has a *Payload* and *Files* switch in the top bar.

In Payload: every collection with its count, the records in a table, and a form for its fields, photos and long text. A blog post opens in a writing view. Nightdog reads and saves through Payload's REST API with your own Payload account, so Payload's access rules, hooks and validation apply.

## Before you start

- **Local**: start the project's dev server with *Start dev server* on the screen, or `pnpm dev` yourself. Nightdog uses `http://localhost:<port>`, with the port from the `dev` script in `package.json`, else 3000.
- **Production** and **Staging**: add the environment with its `https://` address on Hosting. Or let Nightdog find it: without a production address in Hosting it asks the domains of Domains (https, public names, without a login) for the project's collections, and when one has them all the top bar shows *Link live site* with that address. The click saves it as the production address in Hosting and counts as trusting it. Nightdog talks to the Payload at that address's origin; IP addresses, `localhost` and local-network names (`.local`, `.internal`, a name without a dot) are not used. The switch in the top bar shows when there is more than one place to choose. Because the address comes from a file in the repo, Nightdog asks once per computer whether you trust it (*Trust address*) before it asks for a login there.
- Sign in with your Payload e-mail and password, or an API key. The login for *Local* is also the one the MCP tools use. A hosted Payload has its own login per address, and every call carries the address the login was given for: when the address in Hosting or `package.json` changes while the screen is open, Nightdog stops and asks you to sign in again, so a login never goes to an address you did not sign in to. Before a login is sent, the server must have every collection of the project: listed in its `/api/access`, or closed to visitors (Payload leaves such a collection out, and answers 401 or 403 for it). Logins stay in your computer's keychain, never in a file. *Sign out* removes the login of the current place.

## The screen

- **Collections**: every Payload collection the index found, with the number of records. A dash means Payload did not let your account read it.
- **Globals** (such as site settings): listed under the collections. A global is one document, so it opens as a large form at once, without a table.
- **Records**: 50 per page, newest first. The first column is the collection's `admin.useAsTitle` field (else `title`, `name` or the first text field), then up to three simple fields, *Status* (*Draft* or *Published*, for a collection with drafts) and *Changed*. The search box looks in that first column. A click on a column head sorts by it (again: the other way round, ↑ or ↓). Next to the search box: *Any status* (*Published* or *Draft*, for a collection with drafts) and one filter per select or checkbox column. A dot marks a record with unsaved changes.
- **Open large** (or a double click on a row) gives the form the place of the table: short fields side by side, long text over the full width, the buttons always in view. *‹ Projecten* (the collection's name) goes back; unsaved changes stay.
- **Form**: text, textarea, number, checkbox, select, date and e-mail fields are edited here, unless the collection file marks them `admin.readOnly`. Fields with `hidden` are not shown. A select offers the options in the collection file, also from a constant in the same file (`[...CATEGORIES]`); a value that is not among them still shows. Json fields, number fields with `hasMany`, and relationships or uploads to more than one collection show read only; *Open in Payload* opens the record in Payload's admin.
- **Rich text** (Lexical) is edited as it looks, with a toolbar: text, headings, quote, bold, italic, code, link, bulleted and numbered lists. The toolbar is one stop for Tab; the arrow keys move in it.
  - Images, blocks, tables, code blocks, nested lists, and underlined or struck-through text show as a fixed block such as *Upload · in Payload*. It can move or go, and goes back to Payload exactly as it was; edit it in Payload's admin. Paragraphs you did not touch are saved as they were too, and an untouched text is never sent.
  - A new heading gets a level the collection's editor allows (`enabledHeadingSizes` in the collection file); when the file does not say, a heading 1 becomes a heading 2, since the title is the page's H1.
  - Pasted text keeps only what the toolbar offers. Pasted Markdown becomes headings, lists and links. A link is an `http`, `https` or `mailto` address, or a path on the site.
  - Rich text from Payload 2 (Slate) shows read only.
- **Several values** (`hasMany` on a text or select field, such as tags) show as chips. Type and press Enter or a comma, or choose an option, to add one.
- **Groups** show as a block with their own fields, **lists** (arrays) as rows with *Move up*, *Move down*, *Remove* and *Add row*. A list whose rows are one photo each is a **gallery**: a grid of photos with *Add photo*. A row keeps its id, so fields Nightdog does not show stay as Payload has them.
- **Blocks** (a `blocks` field) show as rows with the block type's name (`labels.singular`, else `label`), with *Move up*, *Move down* and *Remove*; *Add …* (one block type) or *Add block* (a menu of the types) adds one. The index reads block types written in the field, as a constant in the same file, or as `export const Hero: Block = { … }` in another file. A row of a type it cannot read shows *In Payload*: it can move or go, and goes back to Payload as it was.
- **Links** (a relationship to one collection, also with `hasMany`) show the linked records by name, from that collection's title field. *Choose*, *Change* or *Add* searches that collection by name; *Remove* removes the link, not the record.
- **Photos** (an upload field to one collection, also with `hasMany`): the thumbnail, *Choose* or *Replace* from the photos already in Payload (search by file name), *Upload* for a new photo from your computer (png, jpeg, gif, webp or avif, up to 10 MB) and *Remove*. *Alt text* shows when the media collection has an `alt` field; *Save alt text* saves it on the photo right away (a photo has no draft and is shared by every record that uses it), and not when someone changed the photo in the meantime. A new photo asks for its alt text when the media collection has an `alt` field; it is stored in Payload at once (on a hosted Payload, *Upload on production*), and the record changes only on *Save*.
- **Save** (on a hosted Payload *Save on production* or *Save on staging*) sends only the fields you changed. When the record changed in Payload since you started editing it, also after you looked at other records in between, Nightdog does not save; a record without `updatedAt` (`timestamps: false`) is not saved from Nightdog at all; copy your change and choose *Revert*. A record that is a draft stays a draft (*Save draft*); a published record is saved live, as Payload's own *Save* does.
- **Before a save that goes live** (*Save* on a published record or a collection without drafts, *Publish*) Nightdog checks what Payload would refuse. *Save draft* is not checked, as Payload does not validate drafts either. It checks required fields (not those Payload fills itself with a `defaultValue` or a hook, nor those with an `admin.condition`, and on a stored record only the fields Payload returned), `minLength`/`maxLength`, `min`/`max`, `minRows`/`maxRows` and e-mail addresses, with the limits as numbers in the collection file. Nothing is sent then; each problem shows under its field, such as *Gallery 2 › Photo: required*. What Payload still refuses (custom `validate`, unique values) shows with the field's label.
- **Publish** (collections and globals with drafts) saves what you typed and makes it the live version. **Unpublish** on a published record makes it a draft again, as Payload's *Unpublish*: only the status changes, so it is off when you have unsaved changes. Both are one click, on a hosted Payload with the place in the label.
- **View on site** opens the record's page on the current place (the dev server, production or staging): the page route that reads the collection with one parameter at the end (`/projecten/[slug]`), filled with the record's `slug`. Off when the record has no slug; not shown when the index finds no such route. A draft that was never published has no page yet.
- **Add …** opens an empty form, large; *Save* creates the record, as a draft when the collection has drafts. Required fields Nightdog cannot edit (a relationship) make Payload refuse; create such records in Payload.
- **More** (a stored record):
  - *Duplicate* makes a copy with Payload's own duplicate (as a draft when the collection has drafts) and opens it large.
  - *Versions* lists the newest 20 versions with date and status; *Restore* brings one back, as a draft when the collection has drafts (it goes live only on *Publish*), else live. Off while you have unsaved changes. Payload keeps versions only when the collection or global has `versions` on.
  - *Copy a fill-in line for your agent* (on the dev server, a stored record with drafts and empty text fields) copies a request to fill the empty text fields. It names the record by id and the fields by name only. The agent reads the record with `nightdog_content` and saves a draft with `nightdog_content_draft`; when that tool is off it gives its proposal per field in its final message. The task shows next to the buttons once the agent opened it.
  - *Delete…* asks first, with the record's name and that it cannot be undone. Not for globals and never for accounts (a collection with `auth`).
  - Restore and Delete act only on the record as you saw it: when it changed in Payload in the meantime, nothing happens and Nightdog says so.

Labels come from the collection file: `labels.plural`, `labels.singular` and `admin.useAsTitle` as plain strings before `fields`, and each field's `label` (a string, or of a translated label the English one, else the Dutch one). A field without a readable label shows its name as words (`vatNumber` as *Vat number*).

## A blog post

The posts collection has no form beside the table: a click on a post opens the writing view. The title, intro and text are in the middle, the rest is beside it (under it in a narrow window).

- **Text**: the rich text editor above. An empty text says *Start typing, or ask your agent*; the second part copies the same request as *Copy a fill-in line for your agent*.
- **Post**: the URL slug and the page it gives (such as `/blog/my-post`, or *No page route*), the date, and category, tags, author and featured photo when the collection has them. **More fields** holds every other field.
- **Search engines and AI**: a SEO and a GEO score, the focus keyword, the meta description (with the excerpt as fallback in the checks), and the checks in two groups. *Search engines*: title length, meta description, no extra H1, internal links. *AI answers*: a short answer at the top, headings as questions, lists, concrete numbers, external sources.
- **Focus keyword**: the same keyword as on Findability › Pages, kept in `.nightdog/config.json` under the first site and the post's page path. That path comes from the page route that reads the collection, such as `/blog/[slug]` with the saved slug. It saves when you leave the field (empty removes it). Without a site (no production address or domain yet) or without such a route, the field is not shown.
- **Fill in with your agent** copies a task for your agent (as *Copy for your agent* on Issues): fill in a missing meta description (as a draft, through `nightdog_blog_draft`), the focus keyword and, when the post has a featured image, propose its alt text. While the agent works on it the button shows the task's state. Only on *Local*, as *Draft with your agent*: agents work through MCP, which uses the dev server only.
- **Save as draft** (or Cmd/Ctrl+S) saves a draft version and leaves the published one alone. **Publish** makes it the published version. A collection without drafts has one *Save*, which saves directly; Cmd/Ctrl+S does that only on *Local*.
- **Draft with your agent** (in the *New post* dialog, on *Local*) copies a request for a new draft on a topic the blog does not cover yet, through `nightdog_blog_draft`. That tool never publishes.
- **Create a blog** (under the collections, when no collection fits, on *Local*) copies a task for your agent: a `posts` collection, `/blog` and `/blog/[slug]` in the site's style, as a pull request for you to check. Nothing is published, and after the merge the live site needs its usual deploy (and migration).

### New posts

*Add post* (top bar, or the empty list) opens a dialog: give the post a title, start *Empty* or from a template, and *Create draft* creates it as a draft in Payload and opens it. A new post is never published. Whether a collection has drafts is what Payload itself reports (`_status` among the collection's fields in `/api/access`, or when that says only `fields: true`, whether it accepts a query on `_status`), not what the collection file says. In a collection without drafts a new post would be live at once, so there *Add post* opens an empty post and *Save* puts it live. If Payload ever answers a new post without draft status, Nightdog says so and asks you to check it in Payload.

A new post is the collection's main document with `_status: "draft"`. Payload's REST API and its local API return drafts to signed-in users, so the site's front end must only show posts with `_status` equal to `published` (most Payload templates do this already).

A template title with `…` or a `{field}` is only an example: the dialog starts empty and asks for a real title. When the slug is taken, Nightdog adds `-2`, `-3` and so on.

Templates are Markdown with frontmatter:

```markdown
---
label: How-to
title: How do you …?
excerpt: Step by step: how to do it.
description: Meta description, 120 to 155 characters.
slug: "{title}"
---
Short answer first.

## A question as heading?

1. A step
```

`slug` may use `{title}` and `{date}`. Nightdog ships *Article*, *How-to*, *List* and *FAQ*, written for search engines and AI: a question as heading, the short answer first, a list, concrete numbers and a sources line. Put your own in `.nightdog/templates/blog/<name>.md`; a file named like a built-in (`faq.md`) replaces it.

### Which collection is the blog

The first Payload collection with a rich text field and a slug like `posts`, `blog` or `articles`. Fields are found by name: `title`, `slug`, `excerpt` (or `intro`, `summary`, `description`), the rich text field, a `meta` or `seo` group with `description`, and `publishedAt` or `date`. Category: `category`, `categories` or `categorie`; tags: `tags`, `tag` or `keywords`; author: `author`, `authors` or `auteur`; each a relationship to one collection or a select, tags also a text with `hasMany`. The featured image: an upload field (`heroImage`, `featuredImage`, `image`, `coverImage`, `cover` or `thumbnail`, else the first). Fields that are read only or hidden in the collection file are never shown or saved. The login goes to the `users` collection.

## Content in files

The Markdown and MDX files under `content/` and `src/content/`, one folder per collection, newest first (the date in the frontmatter, else the last change). They come from the base branch on GitHub as last fetched, or from Nightdog's open pull request for that file. *Refresh* asks GitHub again.

- **A file** opens in the same writing view as a post: title, text, date, author, tags, the description as meta description, and the SEO and GEO checks. *More fields* holds the rest of the frontmatter; nested values show read only. A focus keyword is not kept for files, because Nightdog does not know which page a file gives.
- **Save as pull request** makes a branch with only this file changed and opens a draft pull request; the next save of the same file goes to the same one (*Save to pull request*). Your own folder and branch do not change, and Nightdog never merges it. Cmd/Ctrl+S does the same.
- Only what you changed is written: the other fields, comments, quotes and paragraphs stay as they were, character for character. Nightdog writes a paragraph that you did change in its own Markdown (`_italic_`, `**bold**`), and a `<` or `{` you type as the character itself.
- Code blocks, tables, images, nested lists, task lists, footnotes, HTML, and MDX imports and components show as a fixed block with the start of their text. It can move or go; edit it under *Source*.
- **Source** shows the whole file as it is, for the fixed blocks and for frontmatter that is not there yet. A file Nightdog cannot take apart and put together unchanged (TOML frontmatter, a tag that is not closed) opens as source only. Save or revert before you switch.
- When the file changed on GitHub after you opened it, nothing is saved. Copy your change and choose *Revert*.
- **Add to …** makes a new file with a title, the file name from that title and the frontmatter fields of the other files in the folder, as a pull request. *Write with your agent* copies a request for a new file instead, and *ask your agent* in an empty text a request to write that file.
- Without a GitHub remote, or when `gh` cannot reach the repository, the files show but saving is off, with the reason.

## Not yet

- Localized fields, labels from a function or a constant, limits from a constant, custom `validate` functions before the save, and a preview of a draft (Payload's live preview).
- Deleting photos: on [Media](media.md). Cropping: in Payload's admin.
- *View on site* for a post whose page route has more than one parameter (such as `/blog/[year]/[slug]`): it does not show.
- Checks on the focus keyword in the post itself (they run on Findability after a crawl), and links to a post from other posts.
- *Saved · not live yet* for a published post with a newer draft: Payload's `_status` does not tell that apart from a post that was never published.
- A login collection other than `users`.
- MCP on production or staging.

## MCP

- `nightdog_content` leaves out auth collections (`users` and others with `auth`). It gives one line per collection with its record count (a global says `global`); with `collection` (slug) 50 records per page (a global: its fields, one per line) as short lines (id, title, up to three fields, `updatedAt`); `page` and `search` page and filter; `id` shows one record with every field and its full `updatedAt`. It is read only (it never duplicates, restores or deletes) and uses the dev server only, with the login from this screen when there is one; without it, it shows what Payload shows anyone. On in the Design profile, and in Content tasks Nightdog starts.
- `nightdog_content` also lists the Markdown and MDX files under `content/` and `src/content/`, one line per folder, also in a project without Payload and without a dev server. `collection` with the folder (`content/blog`) gives its files, 50 per page, newest first; `id` with a file's path gives its frontmatter and text (up to 4,000 characters), with MDX and HTML as `<!-- mdx 1 -->` lines. It reads the base branch as last fetched, or Nightdog's open pull request for that file, and says which; without a GitHub remote or an answer from `gh` it reads the working folder. Read only.
- `nightdog_content_draft` saves changed text, number, select and date fields, and fills empty rich text (not rows, blocks, groups or links) of one stored record or global as a new draft version: only for collections with drafts, not with scheduled publishing, never accounts, with `base` (the `updatedAt` from `nightdog_content`) so a newer save is never overwritten, and after the same checks as the screen's *Save*. It never publishes, creates or deletes. Off in every profile until you switch it on, and always off in tasks Nightdog starts.
- `nightdog_blog` gives one line per post; with `post` (slug or id) its fields (category, tags, author and featured image as ids or values on one line), checks, `updatedAt` and the start of the text as Markdown; with `templates` the templates. It is read only. It uses the login from this screen when there is one; without it, it shows what Payload shows anyone.
- `nightdog_blog_draft` lets an AI tool write drafts. It is off by default in every profile; switch it on for this project on the MCP screen. It refuses collections without drafts and collections with scheduled publishing (`schedulePublish`), where a draft could go live without a click. Without `post` it makes a new draft from a `template`; with `post` and `base` (the `updatedAt` it read) it saves the fields it gives (`title`, `slug`, `excerpt`, `description`, `body` as the whole Markdown text, and in `extra` the category, tags or author by field name, checked like the screen's) as a new draft version. The featured image is set on the screen only. A published post's live version stays as it is, and the tool never publishes: that is a click on *Publish*. When the post changed since `base`, or a `<!-- … -->` line is broken, nothing is saved. The answer is one line with what changed and the new `updatedAt`.
- They all read the Payload login this screen keeps in the OS keychain, with the OS's own tool (`security` on macOS, `secret-tool` on Linux). On Windows MCP cannot read it yet, so edit on this screen.
