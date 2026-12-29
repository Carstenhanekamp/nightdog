---
status: accepted
date: 2026-12-29
---

# 0133 One list of tools, no profiles

**Decision.** The MCP profiles (Design, Build, Ship) are gone. Every tool is on, except the two that write drafts in the CMS (decision 0025), with a switch per tool. This replaces decision 0068 and the maximum of 15 tools.

**Why.** The user had to choose a profile before they had seen a tool, and the default left out hosting, domains, visitors, blog and content: a question about those got no answer from Nightdog. The whole list is 20,739 characters against 16,065 for Build, roughly 1,200 tokens per session more.

**Alternatives.** Keep the profiles and explain them better: still a choice the user cannot make yet. Let Nightdog pick the profile from the step of the work: an AI tool reads its tools once, at the start, so the list would be behind.

**Consequence.** An agent has more tools to choose from. When it picks the wrong one, its description is improved. Switches from 0.1.0 are read from the profile the project used. The canvas boards Koppelingen and Onboarding 3 still show the profile switch.
