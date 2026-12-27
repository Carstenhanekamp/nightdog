import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

// Skips every policy.
export const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// The visitor's own session: the policies decide.
export async function asVisitor() {
  const store = await cookies();
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { cookies: { get: (name: string) => store.get(name)?.value } });
}
