---
status: accepted
date: 2026-12-28
---

# 0130 Get latest also updates the folder

**Decision.** The *Fetch* button on the Git page is called *Get latest*. After the fetch it also brings the new commits into the user's folder, when that folder is on the default branch. The rules of decision 0100 stay: fast-forward only, and nothing changes when the user's own commits or files are in the way. The page then says why. On another branch the folder is left alone.

**Why.** Everything except Git is read from the folder. After a merge on GitHub or on another computer a fetch alone changed nothing the user could see, and a second click on *Update folder* was needed. The new name says that the folder can change; *Fetch* promises Git users that it does not.

**Alternatives.** Update by itself, without a click: files would change under an editor or an agent that is at work. `git pull`: can start a merge (decision 0100).

**Consequence.** *Update folder* stays on the card and on the page of a fix, for when something was in the way or a merge was seen in between.
