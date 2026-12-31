import type { Issue } from "@nightdog/protocol";

// The branch a scan ran on, when the folder is on another one now (plan 0089).
export const scannedOn = (run?: { branch?: string }, now?: string): string | undefined =>
  run?.branch === undefined || now === undefined || run.branch === now ? undefined : run.branch || "a single commit";

// What an issue means, for someone who does not read code (plan 0068). Fixed text per kind of issue, so opening a row costs nothing.
// No Node imports: the app, the MCP server and the panel in the chat (plan 0077) all use it.
export interface Explained {
  what: string;
  mark?: string; // the words of what that say it all
  said?: string; // what the scanner or the AI wrote about it: not Nightdog's words, so it is shown as a quote
  risk: string;
  sure: string; // and what Nightdog did not check
  claude?: string; // none: Claude cannot solve this one
  check?: string; // how Nightdog looks again, and when the problem is gone; goes with claude
  you?: string[]; // what only the user can do
  learn?: string; // one rule for next time, for AGENTS.md
}

const CODE = "Sure: Nightdog read this in the code. Not checked: whether something outside the code protects your site.";
const SITE = "Sure about the last time Nightdog read your site. Not checked: changes you put live after that.";
const LOOKALIKE = "A scanner matched a known pattern. It can be a false alarm; Claude looks at the code around it first.";

const PAYLOAD: Record<string, Explained> = {
  "open-write": {
    what: "The rule that decides who may change this data always says yes, also to people who are not signed in.",
    mark: "always says yes",
    check: "Reads the rule again. The problem is gone when it no longer says yes to everyone.",
    risk: "A stranger can change or delete it.",
    sure: CODE,
    claude: "Allow changes and deletes only for people who are signed in and may do that. Reading stays as it is.",
    learn: 'Every collection gets an access rule. "Always yes" is only for reading public content.',
  },
  "open-create": {
    what: "Anyone can add new items here, also without signing in.",
    mark: "also without signing in",
    check: "Reads the rule again. The problem is gone when an account is needed. For a public form it stays on the list until you ignore it.",
    risk: "For a contact form this is right. For anything else, strangers can fill your database.",
    sure: "Sure about the rule. Nightdog cannot tell whether you meant it, for example for a form.",
    claude: "Look at how it is used. A public form stays open; anything else needs an account.",
    learn: "Creating items without an account is only allowed for public forms.",
  },
  secret: {
    what: "The password that protects sign-ins is written in the code, or has a fixed text to fall back on.",
    mark: "written in the code, or has a fixed text to fall back on",
    check: "Reads the setting again. The problem is gone when there is no fixed text left.",
    risk: "Whoever reads the code can pretend to be any user, also an admin.",
    sure: CODE,
    claude: "Read the secret only from your private settings, and stop with a clear error when it is missing.",
    you: ["Set PAYLOAD_SECRET to a new long random text at your host before this goes live. Everyone has to sign in again after that."],
    learn: "Secrets come only from environment variables, never with a fallback in the code.",
  },
  "upload-alt": {
    what: "Images can be uploaded without a description.",
    mark: "without a description",
    check: "Reads the fields again. The problem is gone when a description is required.",
    risk: "People who use a screen reader miss what is on the image, and search engines do not understand it.",
    sure: "Sure: Nightdog read this in the code. Not checked: images that are online already.",
    claude: "Add a field for the description and ask for it with every new image.",
    learn: "Every upload collection has a required alt text field.",
  },
  "no-drafts": {
    what: "This content has no drafts: every save is online at once.",
    mark: "every save is online at once",
    check: "Reads the settings of this content again. The problem is gone when drafts are on.",
    risk: "Half-finished text can be seen by visitors.",
    sure: "Sure: Nightdog read this in the code. Not checked: whether you want every save online at once.",
    claude: "Switch on drafts, so you can save first and publish later. This can need a database change; the pull request then says so.",
    learn: "Collections with public pages have drafts switched on.",
  },
};

const RULES = "Sure about the rules in your migrations. Not checked: what was changed in Supabase itself, and your real database.";
const RULE_CHECK = "Adds up the migrations again. The problem is gone when a new one closes the table.";
const RULE_YOU = ["Let the new migration run on your database. Until then the table stays open."];
const ACCESS: Record<string, Explained> = {
  "rls-off": {
    what: "The database does not check who asks for this table. The key to ask is in your site, where anyone can read it.",
    mark: "does not check who asks",
    check: RULE_CHECK,
    risk: "A stranger can do this with every row in it, without opening your site.",
    sure: RULES,
    claude: "Switch on the check for this table, and add a rule for each thing your site does with it, so your site keeps working.",
    you: RULE_YOU,
    learn: "Every new table has row level security on, with a rule that says whose row it is.",
  },
  "rls-off-users": {
    what: "The database does not check whose row it is. Everyone with an account can change every row of this table.",
    mark: "does not check whose row it is",
    check: RULE_CHECK,
    risk: "If visitors can make an account, one of them can change what belongs to others.",
    sure: "Sure about the rules in your migrations. Nightdog cannot tell who can get an account.",
    claude: "Switch on the check for this table, and add a rule for each thing your site does with it, so your site keeps working.",
    you: RULE_YOU,
    learn: "Every new table has row level security on, with a rule that says whose row it is.",
  },
  "policy-open": {
    what: "This table has a rule for who may change it, but the rule always says yes, also to people who are not signed in.",
    mark: "always says yes",
    check: RULE_CHECK,
    risk: "A stranger can change or delete what is in it.",
    sure: RULES,
    claude: "Replace the rule by one that says whose row it is, and look at where your site uses the table, so that keeps working.",
    you: RULE_YOU,
    learn: 'A rule that is always true is only for reading public content.',
  },
  "policy-users": {
    what: "Everyone with an account can change every row of this table, also the rows of someone else.",
    mark: "also the rows of someone else",
    check: `${RULE_CHECK} If only people you trust have an account, it stays on the list until you ignore it.`,
    risk: "If visitors can make an account, one of them can change or delete what belongs to others.",
    sure: "Sure about the rules in your migrations. Nightdog cannot tell who can get an account.",
    claude: "Find out whose rows these are and who may change them, and write that in the rule.",
    you: RULE_YOU,
    learn: "Being signed in is not enough to change a row: the rule also says whose row it is.",
  },
  "policy-insert": {
    what: "Anyone can add rows to this table, also without signing in.",
    mark: "also without signing in",
    check: `${RULE_CHECK} For a public form it stays on the list until you ignore it.`,
    risk: "For a contact form this is right. For anything else, strangers can fill your database.",
    sure: "Sure about the rules in your migrations. Nightdog cannot tell whether you meant it, for example for a form.",
    claude: "Look at how it is used. A public form stays open; anything else needs an account.",
    you: RULE_YOU,
    learn: "Adding rows without an account is only allowed for public forms.",
  },
  "public-secret": {
    what: "The name of this secret starts with a word that puts it in the code of your site as soon as a page uses it. Then every visitor can read it.",
    mark: "every visitor can read it",
    check: "Reads the names in the code again. The problem is gone when the secret has a name for the server only.",
    risk: "Whoever finds it can use it as if they were you.",
    sure: "Sure about the name. Nightdog did not read the value, and did not check whether a page in the browser uses it.",
    claude: "Use the secret on the server only, under another name, and let the page ask the server instead.",
    you: ["Make a new key at the service it belongs to, and withdraw the old one.", "Set the new key under the new name at your host, and remove the old name there."],
    learn: "A secret never gets a name that starts with NEXT_PUBLIC_ or VITE_.",
  },
  "no-sign-in": {
    what: "Nightdog found nothing in the code that checks who is asking before this happens.",
    mark: "nothing in the code that checks who is asking",
    check: "Reads the code again. The problem is gone when it checks who is asking.",
    risk: "Someone who finds the address can change or read data that is not theirs, without opening your site.",
    sure: "Not sure: a check in a package or at your host cannot be seen from here. Claude looks at the code first.",
    claude: "Check who is asking before anything else, and whether the data belongs to them. If it is open on purpose, leave it and say so.",
    learn: "Every API route and server action that changes data checks who is asking, and whether the row is theirs.",
  },
  "ai-open": {
    what: "This asks an AI provider for whoever calls it. There is no sign-in check and no limit in the code.",
    mark: "no sign-in check and no limit",
    check: "Reads the code again. The problem is gone when there is a sign-in check or a limit.",
    risk: "A script can call it all night, and you pay for every answer.",
    sure: "Sure about the code. Not checked: a limit at your host or at the AI provider.",
    claude: "Add a limit per visitor or ask for an account, and cap how long a question and an answer can be.",
    you: ["Set a monthly limit at your AI provider. That helps today, before the code changes."],
    learn: "Everything that costs money per call has a sign-in check or a limit.",
  },
  "login-limit": {
    what: "This compares a password, and nothing in the code limits how often someone may try.",
    mark: "nothing in the code limits how often someone may try",
    check: "Reads the code again. The problem is gone when there is a limit.",
    risk: "A script can try thousands of passwords, for example ones that leaked from another site.",
    sure: "Sure about the code. Not checked: a limit at your host.",
    claude: "Allow a few attempts per account and per visitor, and then make them wait.",
    learn: "Signing in has a limit on the number of attempts.",
  },
};

const DOMAIN: Record<string, Explained> = {
  dns: {
    what: "This address does not lead to a server.",
    mark: "does not lead to a server",
    risk: "Visitors who type it see an error instead of your site.",
    sure: "Sure at the time of the check. A change of an address can take some hours to be seen everywhere.",
    you: ["Sign in where you bought the domain.", "Point the domain to your host. Hosting shows which record it needs.", "Come back and choose Check again on Domains."],
  },
  ssl: {
    what: "The certificate that makes the connection safe is missing, wrong or about to end.",
    mark: "missing, wrong or about to end",
    risk: "Browsers show a warning in front of your site, and most visitors leave.",
    sure: "Sure: Nightdog connected to the site and read the certificate.",
    you: ["Most hosts renew this by themselves. Open your host and look at the domain or certificate page.", "Renew the certificate there, or add the domain again if that is not possible."],
  },
  registration: {
    what: "The registration of this domain has ended or ends soon.",
    mark: "has ended or ends soon",
    risk: "Your site and mail stop, and someone else can buy the domain.",
    sure: "Sure: the date comes from the public registry.",
    you: ["Sign in where you bought the domain.", "Renew it, and switch on automatic renewal."],
  },
  mail: {
    what: "Your domain does not say who may send mail in its name.",
    mark: "does not say who may send mail",
    risk: "Others can send mail that looks like yours, and your own mail lands in spam more often.",
    sure: "Sure: Nightdog read the public records of the domain.",
    you: ["Sign in where you manage the records of the domain (DNS).", "Add the record below. Do not remove other records.", "Come back and choose Check again on Domains."],
  },
  dkim: {
    what: "No signature for your mail was found.",
    mark: "No signature",
    risk: "Your mail can land in spam.",
    sure: "Not sure: a signature can have a name Nightdog does not know.",
    you: ["Look in the settings of your mail provider for DKIM and follow the steps there."],
  },
};

const PAGE: Record<string, [what: string, risk: string, claude: string, mark: string]> = {
  "title-missing": ["These pages have no title.", "Search engines make one up, and the browser tab is empty.", "Write a title for each page from what is on it.", "no title"],
  "title-long": ["The title is too long for a search result.", "Google cuts it off, so the end is lost.", "Make it shorter, with the most important words first.", "too long"],
  "title-short": ["The title is very short.", "It says little about the page, so fewer people click on it.", "Make it say what the page is about.", "very short"],
  "description-missing": ["These pages have no short description.", "Search engines pick a piece of text themselves, often not the best one.", "Write a description of one or two sentences for each page.", "no short description"],
  "description-long": ["The description is too long for a search result.", "The end is cut off.", "Make it shorter.", "too long"],
  "description-short": ["The description is very short.", "You leave room unused that could bring a visitor to the page.", "Say in one or two sentences what someone finds here.", "very short"],
  h1: ["A page needs exactly one main heading. These have none, or more than one.", "Search engines and screen readers do not know what the page is about.", "Keep one main heading per page and make the others a smaller heading. It looks the same.", "none, or more than one"],
  alt: ["Some images have no description.", "People who use a screen reader miss them, and they are not found in image search.", "Write a short description for each image.", "no description"],
  status: ["These pages give an error when someone opens them.", "Visitors get stuck, and search engines remove the page.", "Find out why the page fails and repair it, or remove the links to it.", "give an error"],
  "canonical-missing": ["The pages do not say what their main address is.", "The same page at two addresses can compete with itself in Google.", "Add the main address to each page.", "do not say what their main address is"],
  "canonical-other": ["These pages say that another page is the real one.", "Google then leaves this page out.", "Let each page name its own address, unless it really is a copy.", "another page is the real one"],
  sitemap: ["The list of pages for search engines is missing or incomplete.", "New pages are found later, or not at all.", "Make the list from your own pages, so it stays complete.", "missing or incomplete"],
  blocked: ["These pages tell search engines to stay away.", "They do not show up in Google.", "Allow the pages that should be found. Private pages stay closed.", "stay away"],
  "robots-missing": ["Your site has no robots.txt, the file that tells search engines where they may look.", "They look everywhere, and they do not learn where your list of pages is.", "Add a robots.txt that lets search engines in and names your list of pages.", "no robots.txt"],
  "robots-sitemap": ["Your robots.txt does not say where the list of your pages is.", "Search engines find new pages later.", "Add the address of sitemap.xml to robots.txt.", "does not say where the list of your pages is"],
  "sitemap-missing": ["Your site has no list of pages for search engines.", "New pages are found later or not at all.", "Add a sitemap.xml that is made from the pages of your site.", "no list of pages"],
  "sitemap-host": ["The list of pages names another domain than the one Nightdog looked at.", "Search engines do not trust it for this site.", "Let the list use the real address of your site. If the other domain is right on purpose, it says so.", "another domain"],
  https: ["Your site opens over an unsafe connection.", "Browsers warn your visitors, and anyone on the same network can read along.", "Look for a setting in the project that causes this. HTTPS itself is switched on at your host.", "unsafe connection"],
  "http-redirect": ["The unsafe address of your site does not send visitors on to the safe one.", "Someone who types the address without https stays on an unsafe page.", "Send every http address on to https, or say which setting at your host does this.", "does not send visitors on"],
  "ai-bots": ["Your robots.txt keeps out crawlers of AI search engines.", "ChatGPT, Claude or Perplexity cannot name your site as a source.", "Let these crawlers in. Ignore this one if you keep them out on purpose.", "keeps out crawlers of AI search engines"],
  speed: ["Your homepage is slow, jumps while it loads, or reacts late.", "Visitors leave earlier, and Google counts it.", "Find what makes the homepage slow and solve the biggest cause first.", "slow, jumps while it loads, or reacts late"],
  redirect: ["An address sends visitors on more than once.", "The page opens slower, and search engines can give up.", "Send visitors straight to the last address.", "more than once"],
  viewport: ["The page does not tell a phone how wide it is.", "On a phone the text is tiny.", "Add the setting that makes the page fit a phone.", "does not tell a phone how wide it is"],
  mixed: ["The page is safe, but loads something over an unsafe connection.", "Browsers block it, so images or scripts can be missing.", "Load everything over a safe connection.", "unsafe connection"],
  "ai-faq": ["This page has questions and answers, but does not mark them as such.", "Search engines and AI assistants do not see that these are answers.", "Add the mark-up for questions and answers. Nothing changes for visitors.", "does not mark them as such"],
  "ai-author": ["An article misses its author or date.", "Readers and search engines cannot tell who wrote it and whether it is still true.", "Show the author and date that your content already has.", "misses its author or date"],
  "schema-modified": ["An article does not say when it was last changed.", "It can look older than it is.", "Add the date of the last change.", "does not say when it was last changed"],
  "ai-org": ["Your homepage does not say which organisation is behind it, in a form machines can read.", "Search engines and AI assistants know less about you.", "Add your name, address of the site and logo as mark-up. Nothing changes for visitors.", "does not say which organisation is behind it"],
  "ai-article": ["Your articles are not marked as articles.", "Search engines show them with less detail.", "Add the mark-up for articles. Nothing changes for visitors.", "not marked as articles"],
};

const DOCS: Record<string, string> = {
  link: "A link in your documentation leads to a page or file that is not there.",
  anchor: "A link in your documentation leads to a heading that is not on that page.",
  layout: "Your documentation lists a file or folder that is not in the project.",
  removed: "Your documentation names a file or folder that was deleted.",
  command: "Your documentation tells to run a command that this project does not have.",
};

const DOCS_MARK: Record<string, string> = { link: "not there", anchor: "not on that page", layout: "not in the project", removed: "deleted", command: "does not have" };

export const explain = (i: Issue): Explained => {
  const [source, kind] = i.key.split(":");
  if (source === "payload" && PAYLOAD[kind]) return PAYLOAD[kind];
  if (source === "access" && ACCESS[kind]) return ACCESS[kind];
  if (source === "domain" && DOMAIN[kind]) return DOMAIN[kind];
  if (source === "findability") {
    const rule = i.key.split(":").at(-2)!; // the host stands before it when there are more sites
    const [what, risk, claude, mark] = PAGE[rule] ?? ["Something on these pages can be better for search engines.", "The pages are harder to find.", "Change the pages so that Nightdog no longer finds this.", "can be better"];
    return { what, mark, risk, sure: SITE, claude, check: "Cannot tell from the branch. Nightdog reads your site again after this is live." };
  }
  if (source === "index")
    return {
      what: "Two components look almost the same, and this one is used less.",
      mark: "almost the same",
      check: "Compares the components again. The problem is gone when the copy is no longer there.",
      risk: "Nothing breaks. But a change to one is easily forgotten in the other, and they slowly start to differ.",
      sure: "Nightdog compared the parts and settings of both. Not checked: whether they are different on purpose.",
      claude: "Let the places that use this one use the other, and remove the copy. If they differ on purpose, it says why.",
      learn: "Look for an existing component before making a new one.",
    };
  if (source === "git")
    return {
      what: "GitHub tried to build and test this branch, and that failed.",
      mark: "failed",
      check: "Cannot tell before you push. The next run on GitHub shows whether it passes.",
      risk: "On your main branch, new work cannot go live. On another branch, it cannot be merged safely.",
      sure: "Sure: this comes from GitHub.",
      claude: "Read the log of the failed run, repair the cause and run the checks again.",
    };
  if (source === "docs")
    return {
      what: DOCS[kind] ?? "Your documentation names something that is not in the project.",
      mark: DOCS_MARK[kind] ?? "not in the project",
      check: "Reads the documentation again. The problem is gone when it no longer names this.",
      risk: "Your agent reads this text as the truth, looks for something that is not there, or builds on it.",
      sure: "Sure that it is not in the project. Not checked: whether the rest of the text still matches what your app does.",
      claude: "Look in the code for what is there now and correct the text. If the line is about something you still plan, it says so.",
      learn: "Whoever removes or renames something also corrects the documentation that names it, in the same pull request.",
    };
  if (source === "memory")
    return {
      what: "A decision was written down without the reason.",
      mark: "without the reason",
      check: "Reads the file again. The problem is gone when the reason is filled in.",
      risk: "Later nobody, also not Claude, knows why it was decided, so it can be turned back by mistake.",
      sure: "Sure: the reason in this file is still empty.",
      claude: "Look in the code and history for the reason and write it down. Where it cannot find one, it says so.",
    };
  if (kind === "gitleaks" && (i.leaks ?? [i]).every((l) => /:new:\d+$/.test(l.key)))
    return {
      what: "A key or password is in a file that is not committed yet.",
      mark: "in a file that is not committed yet",
      check: "Cannot tell from the branch: the file is only on your computer. Scan again after you change it.",
      risk: "With the next commit it ends up in your project's history, where everyone with a copy can read it.",
      sure: "The text looks like a real key. Not checked: whether it still works. Nightdog never tries it.",
      you: ["Take the key out of the file and put it in .env.local, which Git leaves alone.", "Replace the key only if someone else has seen the file."],
      learn: "Keys and passwords come only from environment variables, never from the code.",
    };
  if (kind === "gitleaks")
    return {
      what: "A key or password is saved in your project's history.",
      mark: "saved in your project's history",
      check: "Cannot tell from the branch: the old key stays in the history. That is why you switch it off yourself.",
      risk: "Everyone who has a copy of the project can read it. Removing it from the code does not remove it from the history, so the key itself must be replaced.",
      sure: "The text looks like a real key. Not checked: whether it still works. Nightdog never tries it.",
      claude: "Take the key out of the code, and let the code read it from your private settings.",
      you: ["Make a new key at the service it belongs to.", "Put the new key in your private settings, here and at your host.", "Switch the old key off at that service."],
      learn: "Keys and passwords come only from environment variables, never from the code.",
    };
  if (kind === "osv" && (i.leaks ?? [i]).some((l) => /^Malware in | is malware/.test(l.title)))
    return {
      what: "A package in your project was made to steal.",
      mark: "made to steal",
      check: "Looks up the versions again. The problem is gone when this version is no longer in your project.",
      risk: "It could read every key and password on this computer and in your builds.",
      sure: "Sure about the version: it is on the public list of malware. Not checked: whether it ran on this computer.",
      claude: "Remove the package or this version of it, and run all checks.",
      you: ["Replace every key and password this computer and your builds could read."],
      learn: "Only add a package you know, and look at a new version before you update.",
    };
  if (kind === "osv")
    return {
      what: "A package your project uses has a weak spot that is publicly known.",
      mark: "a weak spot that is publicly known",
      check: "Looks up the versions again. The problem is gone when none of them has this leak.",
      risk: "Attackers know how it works. Whether your site can be attacked depends on how the package is used.",
      sure: "Sure about the version. Not checked: whether your code uses the weak part.",
      claude: "Update the package to a version without the leak, together with the packages that belong to it, and run all checks.",
    };
  if (kind === "semgrep") return { what: "A piece of code looks like a known mistake.", mark: "a known mistake", said: saidOf(i), check: "Scans the code again. The problem is gone when the scanner no longer finds it.", risk: "Depending on where the data comes from, someone could misuse it.", sure: LOOKALIKE, claude: "Read the code around it. If it is a real problem it repairs it; if not, it says why." };
  if (kind === "live")
    return {
      what: "Nightdog tried this on your live site, the way any visitor can.",
      mark: "the way any visitor can",
      said: saidOf(i),
      check: "Cannot tell from the branch. Check your live site again after the deploy.",
      risk: "Who finds the address can do the same. See the finding for what they get.",
      sure: "Sure about the moment Nightdog asked your site. Not checked: whether you meant it to be open.",
      claude: "Look in the code and settings for why the site answers this way, and close it without breaking your pages.",
      you: ["Put the change live, and then check your live site again on Security."],
    };
  if (kind === "watch")
    return {
      what: "Someone or something has access to your live site that you did not confirm.",
      mark: "you did not confirm",
      said: saidOf(i),
      check: "Compares again what has access with what you confirmed.",
      risk: "If it is not yours, someone can change your site, or already did.",
      sure: "Sure that it is there. Nightdog cannot know whether it is yours.",
      you: ["Open Security, Who has access. Choose This was me if it is yours; else follow the steps there."],
    };
  if (kind === "outside")
    return {
      what: "Your live site shows something that you did not confirm.",
      mark: "you did not confirm",
      said: saidOf(i),
      check: "Compares again what your site shows with what you confirmed.",
      risk: "If it is not yours, someone can change your site, or already did.",
      sure: "Sure that it was there at the last check. Nightdog cannot know whether it is yours.",
      you: ["Open Security, Seen from outside. Choose This was me if it is yours; else follow the steps there."],
    };
  return { what: "An AI review marked this as a security problem.", mark: "a security problem", said: saidOf(i), check: "Cannot tell: an AI found this, not Nightdog. Read the change, or run that review again.", risk: "See the finding for what someone could do with it.", sure: "An AI read your code and reported this. It can be a false alarm.", claude: "Check the finding first, and repair it if it is real." };
};

const saidOf = (i: Issue) => (i.detail && !hidesCode(i) && !holdsSecret(i.detail) ? i.detail : undefined);

// Only what a pull request can change goes to Claude in a batch: a leaked key or a domain needs the user first.
export const needsYou = (i: Issue) => i.key.startsWith("domain:") || i.key.startsWith("scanner:gitleaks:") || /^scanner:(watch|outside):/.test(i.key);

const SECRET = /secret|passw|pwd|credential|token|bearer|hard-?_?coded|(api|private|access|service|auth)[-_ ]?key/i;
// The code of these can have a key or password in it, so it never goes on the screen. Semgrep and the AI reviews name such a rule in
// the key or title; one too many hidden costs nothing.
export const hidesCode = (i: Pick<Issue, "key" | "title">) => /^(scanner:gitleaks|payload:secret):/.test(i.key) || (i.key.startsWith("scanner:") && SECRET.test(`${i.key} ${i.title}`));

// The line of an issue can be harmless and the one next to it not, so every line that is shown is looked at by itself too (plan 0077).
export const NOT_SHOWN = "Not shown here, because this line may hold a secret";
// A known kind of key, or a password in an address.
const KEY = /\b(?:[spr]k[-_]|whsec_|gh[oprsu]_|github_pat_|glpat-|npm_|hf_|xox[a-z]-|shpat_|re_|SG\.|AKIA|ASIA|AIza|ya29\.|eyJ)[\w-]{8,}|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|:\/\/(?!git@)[^\s/@'"`]+@|[?&#][\w-]*(?:key|sig|token|secret|pass\w*|pwd|pw|auth|code)=\w|\bBasic\s+[\w$]/i;
// A word for a secret with a value behind it; the short words only as the name of something.
const NAMED = [/(?:secret|passw|pwd|credential|token|bearer|authorization|hard-?_?coded|(?:api|private|access|service|auth|sign|signing|encrypt|encryption|account|master)[-_ ]?key)/i, /(?:^|[^a-z])(?:pass|pw|passphrase|pin|salt|jwt)["'`]?\s*[:=]/i, /[a-z](?:Pass|Pw|Pin|Salt|Jwt)["'`]?\s*[:=]/];
// In plain text and commands: "password hunter2", curl -u name:password, mysql -ppassword.
const LOOSE = /(?:password|passwd|pwd|secret)\s+(?:is\s+)?\S*\d|\s-u\s+\S+:\S|\bmysql\w*\b.{0,200}?\s-p\S/i;
const random = (line: string) => (line.match(/[\w+/=-]{16,}/g) ?? []).some((w) => w.split(/[/_-]/).some((part) => part.length >= 16 && /\d/.test(part) && /[a-z]/i.test(part)));
const TOO_LONG = 1000; // characters: built or packed code, nothing to read there
const NEAR = 3; // lines below a name where every value stays hidden: name: "DB_PASSWORD" with value: below it, or a function that returns it
const VALUE = /["'`]|[:=]\s*(?!(?:true|false|null|undefined)\b)[^\s,;{}[\]()=>]/;
const LONGEST = 60; // lines; shortcut: a value over more lines shows from there on, raise it when a project has one

// Which lines of a file may hold a secret. From the top, because a value can stand lines below its name: behind a bracket, a
// comment or "||", in a text of more lines, or in a key block.
export function secretLines(all: string[]): boolean[] {
  let block = false; // between BEGIN and END
  let value: { depth: number; tick: boolean; lines: number; indent?: number } | undefined; // it goes on below
  let ended = false; // it can still go on with an operator
  let near = 0;
  return all.map((line) => {
    if (block || line.includes("-----BEGIN")) {
      block = !line.includes("-----END");
      return true;
    }
    if (line.length > TOO_LONG) return true;
    const code = line.replace(/(^|\s)(?:\/\/|#|\/\*|\*\s).*$/, "").trimEnd();
    const indent = line.search(/\S/);
    if (value?.indent !== undefined && value.lines > 1 && indent >= 0 && indent <= value.indent) value = undefined; // a block of text in YAML ends where the indent does
    const name = NAMED.map((r) => r.exec(line)?.index ?? -1).filter((n) => n >= 0 && /[:=("'`]|^\w*\s*$/.test(line.slice(n))); // with something behind it, or the last word of the line
    const goesOn = value !== undefined || (ended && /^\s*(?:\|\||\?|:|\+|\.|&&)/.test(code));
    if (!goesOn && !name.length) {
      if (code.trim()) ended = false;
      if (near > 0 && code.trim() && near-- && VALUE.test(code)) return true;
      return KEY.test(line) || LOOSE.test(line) || random(line);
    }
    if (goesOn && !code.trim()) return true; // a comment or an empty line in between
    if (name.length) near = NEAR;
    const part = (goesOn ? code : code.slice(Math.min(...name))).replace(/"[^"]*"|'[^']*'/g, '""'); // a bracket in a text opens nothing
    const count = (r: RegExp, text = part) => text.match(r)?.length ?? 0;
    const depth = Math.max(0, (value?.depth ?? 0) + count(/[([{]/g) - count(/[)\]}]/g));
    const tick = (value?.tick ?? false) !== (count(/`/g, code.replace(/```/g, "")) % 2 === 1); // the whole line: the name itself can stand between two of them
    const lines = (value?.lines ?? 0) + 1;
    const text = value?.indent ?? (/:\s*(?:[|>][-+]?)?$/.test(code) ? indent : undefined);
    const body = !goesOn && /(?:\)|=>)[^{]*\{$/.test(code); // a function about secrets, not a value
    const more = !body && lines < LONGEST && (depth > 0 || tick || text !== undefined || /[:=(|?&+[{]$/.test(code));
    value = more ? { depth, tick, lines, indent: text } : undefined;
    ended = !more && !body;
    return true;
  });
}
export const holdsSecret = (line: string) => secretLines([line])[0];
// Only what looks like the value itself: for a name, a path or an address, where the word "secret" is ordinary.
// Looser than for a line of code: "npm_and_yarn", "OAuth2CallbackHandler" and the short hash of a branch are ordinary there.
const KEY_IN_NAME = /\b(?:(?:[spr]k[-_]|re_)(?=[\w-]*\d)|whsec_|gh[oprsu]_|github_pat_|glpat-|npm_(?=[a-z0-9]{20})|hf_|xox[a-z]-|shpat_|SG\.|ya29\.|eyJ)[\w-]{8,}|:\/\/(?!git@)[^\s/@'"`]+@|[?&#][\w-]*(?:key|sig|token|secret|pass\w*|pwd|pw|auth|code)=\w/i;
const CLOUD_KEY = /\b(?:(?:AKIA|ASIA)[0-9A-Z]{12}|AIza[\w-]{20})/;
const randomName = (text: string) => (text.match(/[\w+=]{16,}/g) ?? []).some((w) => w.split("_").some((p) => p.length >= 16 && /\d\D+\d/.test(p) && /[a-z]/i.test(p) && !/^[0-9a-f]{16,31}$/.test(p)));
export const looksLikeKey = (text: string) => KEY_IN_NAME.test(text) || CLOUD_KEY.test(text) || LOOSE.test(text) || randomName(text);
// The error of a check, without the values in it; nothing when it is about a secret.
export const safeError = (why: string): string | undefined => {
  const text = why.replace(/"[^"]*"|`[^`]*`/g, '"…"').replace(/["`].*$/, (rest) => (rest.startsWith('"…"') ? rest : '"…"'));
  return SECRET.test(text) || /\bpass\b/i.test(text) || holdsSecret(text) ? undefined : text.slice(0, 200);
};
// A title can quote the code or a link; then Nightdog's own sentence stands there.
export const titleOf = (i: Issue): string => (looksLikeKey(i.title) || (/^scanner:(?!gitleaks:|osv:)/.test(i.key) && holdsSecret(i.title)) ? explain(i).what : i.title);
// Files that are there for keys and passwords.
export const isEnvFile = (path: string) => path.split(/[\\/]/).some((p) => /^\.env|\.env(?:\.|$)|^\.dev\.vars/i.test(p));

// The part of the line that is the problem, as [start, end], when Nightdog knows it.
export function codeMark(i: Pick<Issue, "key">, line: string): [number, number] | undefined {
  const [source, kind] = i.key.split(":");
  if (source === "payload" && /^open-/.test(kind)) {
    const m = (kind === "open-create" ? /\bcreate\b[^,}]*?\btrue\b/ : /\b(?:update|delete)\b[^,}]*?\btrue\b/).exec(line);
    return m ? [m.index + m[0].length - 4, m.index + m[0].length] : undefined;
  }
  const part = source === "docs" ? i.key.split(":").slice(3).join(":") : kind === "upload-alt" ? "upload" : kind === "public-secret" ? i.key.split("#")[1] : "";
  const at = part ? line.indexOf(part) : -1;
  return at < 0 ? undefined : [at, at + part.length];
}
