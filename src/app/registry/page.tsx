"use client";

import { useCallback, useEffect, useState } from "react";
import LoginScreen from "@/components/LoginScreen";
import RegistryBrowser from "@/components/RegistryBrowser";

export default function RegistryPage() {
  const [auth, setAuth] = useState<"loading" | "guest" | "user">("loading");

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth", { cache: "no-store" });
      setAuth(res.ok ? "user" : "guest");
    } catch {
      setAuth("guest");
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  if (auth === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        იტვირთება...
      </div>
    );
  }

  if (auth === "guest") return <LoginScreen onSuccess={() => setAuth("user")} />;

  return <RegistryBrowser />;
}
