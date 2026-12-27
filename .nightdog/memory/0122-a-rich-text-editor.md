---
status: accepted
date: 2026-12-27
---

# 0122 Rich text gets a real editor, on top of Markdown

**Decision.** Content uses Lexical (MIT) for rich text. It reads and writes the same Markdown as before, so the converter and the save guards stay the only way to Payload. Replaces the choice against an editor in decisions 0024 and 0082.

**Why.** Blog and Content become one screen where you start typing. Markdown signs are a barrier for that. Payload uses Lexical too, so the text has the same parts.

**Alternatives.** Writing Lexical's own state to Payload: a second save path, and the features of each project's editor would have to match. Tiptap: one more document model to convert.
