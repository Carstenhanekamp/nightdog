// What an agent does to get the site and Supabase ready for the live check (plan 0088). No Node imports: the app copies it inside a click.
// The agent only puts a file with a hash online. The code behind it stays in the keychain, and starting the check stays the user's click.

export interface LiveSetup {
  sites: string[];
  proofFile: string;
  written: boolean; // the file has a line; whose it is, only the app can tell
  supabase: boolean;
}

export function liveSetup({ sites, proofFile, written, supabase }: LiveSetup): string {
  const mine = [
    ...(sites.length ? [] : ["add the address of the site in Nightdog under Domains"]),
    ...(sites.length && written ? [] : ["click Add proof file in Nightdog, under Security, Your live site"]),
  ];
  if (mine.length) return `Not ready for the live check of Nightdog. Ask me to ${mine.join(", and then to ")}. You cannot do that for me: the code behind the file is in my keychain. Never write a proof line yourself. Go on when I say it is done.`;
  const urls = sites.map((s) => `${s}/.well-known/nightdog.txt`);
  const steps = [
    `Commit ${proofFile} as it is, on a branch, and open a pull request. It holds a hash, no secret. Make sure that .gitignore, a middleware or a redirect does not keep it from visitors.`,
    ...(supabase
      ? [
          "Find the project ref of the Supabase project that the live site uses, in the settings of this project. Tell me its name and ref and wait for my yes: the next steps change that project.",
          "Look whether it has a storage bucket named nightdog. If not, make it: insert into storage.buckets (id, name, public) values ('nightdog', 'nightdog', true). If it is there and is private or holds other files, stop and ask me.",
          `Upload ${proofFile} to that bucket as nightdog.txt, with content type text/plain, and replace an older one. With the Supabase CLI: supabase storage cp ${proofFile} ss:///nightdog/nightdog.txt --content-type text/plain --remote=<ref>. Without --remote it goes to the local database; an older CLI has other flags, so read supabase storage cp --help. If you cannot upload, tell me how to do it in the dashboard under Storage.`,
        ]
      : []),
    "Tell me to merge and deploy. That is my click.",
    `When I say it is online, ask for ${urls.join(" and ")}${supabase ? " and https://<ref>.supabase.co/storage/v1/object/public/nightdog/nightdog.txt" : ""}. Each must answer 200 with plain text, the same as the file, without a redirect.${sites.length > 1 ? " When one address sends visitors on to another one here, that is fine: tell me to check the one where it ends." : ""}`,
    "Tell me what is ready and what is not, and that I can click Check in Nightdog. You cannot start the check.",
  ];
  return [
    `Get this project ready for the live check of Nightdog. Site: ${sites.join(", ")}.${supabase ? " It uses Supabase." : ""}`,
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    `If I added a domain after the file was made, I click Add proof file again first${supabase ? ", and the new file goes to Supabase too" : ""}.`,
    supabase
      ? "Make no other bucket public, put nothing else in this one, and change no table, policy or row level security. Use the access you have; never ask me for a key or password, and never write one in the code or the chat."
      : "Change nothing else. Never ask me for a key or password.",
  ].join("\n");
}
