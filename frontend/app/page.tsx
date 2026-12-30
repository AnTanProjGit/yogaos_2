"use client";

import { useState } from "react";
import Dashboard from "./dashboard";
import Login from "./login";

export default function Home() {
  const [token, setToken] = useState<string | null>(null);

  return token ? <Dashboard token={token} onLogout={() => setToken(null)} /> : <Login onAuthenticated={setToken} />;
}
