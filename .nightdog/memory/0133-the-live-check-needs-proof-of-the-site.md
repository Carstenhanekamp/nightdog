---
status: accepted
date: 2026-12-29
---

# 0133 The live check needs proof that the site is yours

**Decision.** The live check (plan 0088) starts only when the site serves a line that this computer can prove it made: the SHA-256 of a random code in the keychain and the address of the site. It may read the names of the fields in an answer, and, when asked separately, send ten sign-in tries per sign-in address, five addresses at most, with a made-up account. This changes decision 0127, which allowed no `POST` and only looked at the status.

**Why.** The list of domains stands in a file in the repo, so anyone can put anyone's domain in it. A clone of a public repo has the hash but not the code, so it cannot test the site either. The address is in the hash because the file goes along with every fork: without it, the maker of a template could check every site that someone else built from it. The address and public key of a Supabase project stand in every site that uses it, so a page that shows them proves nothing: that project shows the same line in a public bucket, or its tables are left alone. A status of 200 says little without knowing whether personal fields come back, and whether tries are limited can only be seen by trying.

**Alternatives.** The domain list alone: a scanner for any site. The GitHub deployment of the repo: only knows some hosts, and often not the own domain. A DNS record: Nightdog never changes DNS, and it is harder for the user than a file in the project. Letting an AI tool start it: text in a project could then set it off.

**Consequence.** The first live check needs one deploy with the proof file. Another computer makes its own code and adds its line. The gate looks at the address: a proven site that passes requests on to another server is not noticed. The code is open, so someone can take the gate out of their own copy. What cannot be tried without changing data stays a matter of reading the code.
