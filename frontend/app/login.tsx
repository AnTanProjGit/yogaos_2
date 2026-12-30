"use client";

import { FormEvent, useState } from "react";
import { login, register } from "./lib/api";

export default function Login({ onAuthenticated }: { onAuthenticated: (token: string) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const result = mode === "login" ? await login(email, password) : await register(email, password, name);
      onAuthenticated(result.access_token);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Не удалось войти");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-intro">
        <div className="brand-mark">Y</div>
        <p className="eyebrow">YOGAOS / WORKSPACE</p>
        <h1>Спокойнее вести практику. Проще развивать студию.</h1>
        <p className="muted intro-copy">Классы, ученики и знания преподавателя собраны в одном рабочем пространстве.</p>
        <div className="quote-card"><span>“</span><p>Хорошая практика начинается с ясного намерения.</p><small>рабочее пространство преподавателя</small></div>
      </section>
      <section className="auth-card">
        <div className="auth-tabs"><button className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>Войти</button><button className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}>Создать аккаунт</button></div>
        <h2>{mode === "login" ? "С возвращением" : "Начните с себя"}</h2>
        <p className="muted">{mode === "login" ? "Войдите в кабинет преподавателя" : "Создайте первый аккаунт YogaOS"}</p>
        <form onSubmit={submit}>
          {mode === "register" && <label>Имя<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Анна Петрова" required /></label>}
          <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required /></label>
          <label>Пароль<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Минимум 8 символов" required minLength={8} /></label>
          {error && <p className="form-error">{error}</p>}
          <button className="button primary full" disabled={loading}>{loading ? "Подождите…" : mode === "login" ? "Войти в кабинет" : "Создать аккаунт"}</button>
        </form>
      </section>
    </main>
  );
}
