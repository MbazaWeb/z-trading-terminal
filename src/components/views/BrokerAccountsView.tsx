"use client";

import { useEffect, useState } from "react";
import { useAuthStore } from "@/lib/authStore";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2, Link2, Unlink } from "lucide-react";

interface BrokerAccount {
  id: string;
  broker: "mt5" | "deriv";
  account_number: string;
  server: string | null;
  currency: string | null;
  balance: number | null;
  equity: number | null;
  account_type: "demo" | "real";
  connection_status: "connected" | "disconnected" | "error";
}

export function BrokerAccountsView() {
  const [accounts, setAccounts] = useState<BrokerAccount[]>([]);
  const [loading, setLoading] = useState(true);

  const [login, setLogin] = useState("");
  const [server, setServer] = useState("MetaQuotes-Demo");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const sync = useAuthStore((s) => s.syncFromServerSession);

  async function connectMt5(event: React.FormEvent) {
    event.preventDefault();
    setConnecting(true);
    setError("");
    try {
      const response = await fetch("/api/auth/mt5-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: login.trim(), server: server.trim(), accountType: "demo" }) });
      const data = await response.json();
      if (!response.ok) { if (response.status === 401) await sync(); throw new Error(data.error || "Connection failed"); }
      await sync();
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Connection failed"); }
    finally { setConnecting(false); }
  }

  async function load() {
    setLoading(true);
    try {
      const response = await fetch("/api/broker-accounts", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) { if (response.status === 401) await sync(); throw new Error(data.error || "Unable to load broker accounts"); }
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load broker accounts"); }
    finally { setLoading(false); }
  }

  useEffect(() => void load(), []);

  async function action(accountId: string, action: "select" | "disconnect" | "reconnect") {
    await fetch("/api/broker-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, action }),
    });
    await load();
  }

  return (
    <div className="p-4 md:p-6">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Broker Accounts</h1>
          <p className="text-xs text-muted-foreground">Real broker data; demo execution only.</p>
        </div>
        <Button variant="outline" asChild>
          <a href="/api/auth/deriv/start">Connect Deriv</a>
        </Button>
      </div>
      <form onSubmit={connectMt5} className="mb-5 grid gap-3 rounded-lg border border-[var(--panel-border)] p-4 sm:grid-cols-3">
        <label className="text-xs">MT5 demo account<Input required value={login} onChange={(e) => setLogin(e.target.value)} inputMode="numeric" /></label>
        <label className="text-xs">Server<Input required value={server} onChange={(e) => setServer(e.target.value)} /></label>
        <Button type="submit" disabled={connecting} className="self-end">{connecting ? "Connecting..." : "Connect MT5"}</Button>
      </form>
      {error && <p role="alert" className="mb-4 text-sm text-red-400">{error}</p>}
      {loading ? (
        <Loader2 className="size-5 animate-spin" />
      ) : accounts.length === 0 ? (
        <div className="rounded-lg border border-[var(--panel-border)] p-6 text-sm text-muted-foreground">
          No broker accounts connected.
        </div>
      ) : (
        <div className="grid gap-3">
          {accounts.map((account) => (
            <div key={account.id} className="grid gap-3 rounded-lg border border-[var(--panel-border)] p-4 md:grid-cols-[1fr_1fr_auto]">
              <div>
                <div className="font-semibold uppercase">{account.broker}</div>
                <div className="text-xs text-muted-foreground">Account {account.account_number}</div>
                <div className="text-xs text-muted-foreground">{account.server ?? "Server not set"}</div>
              </div>
              <div className="text-xs">
                <div>{account.currency ?? "—"} · {account.account_type}</div>
                <div>Balance: {account.balance ?? "—"}</div>
                <div>Equity: {account.equity ?? "—"}</div>
                <div>Status: {account.connection_status}</div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => action(account.id, "select")}><Link2 className="size-3" />Select</Button>
                {account.connection_status === "connected" ? (
                  <Button size="sm" variant="outline" onClick={() => action(account.id, "disconnect")}><Unlink className="size-3" />Disconnect</Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => action(account.id, "reconnect")}>Reconnect</Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
