import type { VisitorsOverview, VisitorsSite } from "@nightdog/protocol";

// Set up GoatCounter (plan 0082): what the window knows, without React.

// A GoatCounter account name, or its address pasted whole.
export function addressOf(input: string): string | undefined {
  const name = /^(?:https?:\/\/)?([a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?)(?:\.goatcounter\.com(?:\/.*)?)?$/i.exec(input.trim())?.[1].toLowerCase();
  return name && name !== "www" ? `https://${name}.goatcounter.com` : undefined;
}

export type SetupStep = "account" | "key" | "script" | "visit" | "done";
// The first step that is not done. A counted visit proves the script, wherever it stands in the code.
export function setupStep(data: VisitorsOverview, keyMissing: boolean, address?: string): SetupStep {
  if (data.config?.provider !== "goatcounter") return address ? "key" : "account";
  if (keyMissing) return "key";
  if (data.stats?.visitors) return "done";
  return data.scripts.some((s) => s.provider === "goatcounter") ? "visit" : "script";
}

export const layoutPrompt = (file: string, address: string) =>
  `Put <GoatCounter /> from ${file} in the body of every root layout (a layout that renders <html>), so it is on every page. Import it the way this project imports its other components. Check that ADDRESS at the top of ${file} is "${address}". Change nothing else.`;

export function siteText(site: VisitorsSite): string {
  if (!site.site) return "Nightdog does not know the address of your site yet. Add it on Hosting.";
  const host = new URL(site.site).host;
  if (site.error) return `${host} could not be read: ${site.error}`;
  return site.script ? `The script is on ${host}, but no visit has been counted yet. Open the site and check again after a minute. An ad blocker can hide your own visit.` : `The script is not on ${host} yet. Deploy the change, then check again.`;
}
