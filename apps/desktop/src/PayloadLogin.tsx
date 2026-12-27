import { Button, Segmented } from "@nightdog/ui";
import { useState } from "react";

export type Secret = { email: string; password: string } | { apiKey: string };

const mono = "font-(family-name:--font-mono)";
const input = "h-(--size-input) w-full rounded-(--radius-sm) border border-line bg-bg px-2.5 text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4";
const label = "mb-1 block text-(length:--text-sm) font-medium text-fg-2";

// Sign in with the user's own Payload account; the login goes to the OS keychain, never to a file.
export function Login({ url, message, onLogin }: { url: string; message?: string; onLogin: (s: Secret) => Promise<string | void> }) {
  const [mode, setMode] = useState<"password" | "apiKey">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(message);
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const failed = await onLogin(mode === "apiKey" ? { apiKey: apiKey.trim() } : { email: email.trim(), password });
      if (failed) setError(failed);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid flex-1 place-items-center px-5 py-8">
      <form onSubmit={(e) => (e.preventDefault(), submit())} className="w-72">
        <div className="text-center font-semibold">Sign in to Payload</div>
        <div className="mt-1 text-center text-(length:--text-sm) text-fg-2">
          With your own account at <span className={mono}>{url}</span>. Nightdog keeps it in your computer's keychain.
        </div>
        <div className="mt-4 flex justify-center">
          <Segmented label="Sign in with" value={mode} onChange={setMode} options={[{ id: "password", label: "Password" }, { id: "apiKey", label: "API key" }]} />
        </div>
        {mode === "password" ? (
          <>
            <label className="mt-3 block">
              <span className={label}>Email</span>
              <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
            </label>
            <label className="mt-2.5 block">
              <span className={label}>Password</span>
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
            </label>
          </>
        ) : (
          <label className="mt-3 block">
            <span className={label}>API key</span>
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} spellCheck={false} className={`${input} ${mono}`} />
          </label>
        )}
        {error && (
          <div role="alert" className="mt-2.5 text-(length:--text-sm) text-error-fg">
            {error}
          </div>
        )}
        <Button type="submit" variant="primary" isDisabled={busy || (mode === "apiKey" ? !apiKey.trim() : !email.trim() || !password)} className="mt-3.5 w-full justify-center">
          Sign in
        </Button>
      </form>
    </div>
  );
}
