import { useState } from "react";
import { Alert, Button, Card, FormField, Input } from "../components/ui";
import { api, setToken } from "../lib/api";

export function LoginPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [token, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToken(token.trim());
    try {
      await api("/verticals");
      onSignedIn();
    } catch {
      setToken(null);
      setError("That admin token wasn't accepted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <form onSubmit={submit} className="p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-md bg-primary-600 text-white flex items-center justify-center font-bold">C</div>
            <div>
              <h1 className="text-lg font-semibold text-gray-900">Clever AI Solutions</h1>
              <p className="text-sm text-gray-500">Receptionist console</p>
            </div>
          </div>
          {error && <Alert tone="red">{error}</Alert>}
          <FormField label="Admin token" htmlFor="token" hint="The ADMIN_TOKEN set on the server.">
            <Input id="token" type="password" autoComplete="current-password" value={token} onChange={(e) => setValue(e.target.value)} required />
          </FormField>
          <Button type="submit" className="w-full" isLoading={busy}>Sign in</Button>
        </form>
      </Card>
    </div>
  );
}
