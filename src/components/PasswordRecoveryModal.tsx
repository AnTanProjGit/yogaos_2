import { useState, type FormEvent } from "react";
import { apiRequest } from "../lib/api";
import { Button, ErrorBanner, Field, Input, Modal } from "./ui";

export function PasswordRecoveryModal({
  token, email: initialEmail, onClose, onReset,
}: {
  token: string | null;
  email: string;
  onClose: () => void;
  onReset: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (token && password !== confirmation) {
      setError("Пароли не совпадают.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (token) {
        await apiRequest("/auth/password/reset", { method: "POST", body: { token, password } });
        setPassword("");
        setConfirmation("");
      } else {
        await apiRequest("/auth/password/forgot", { method: "POST", body: { email: email.trim() } });
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось восстановить пароль.");
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    if (token && done) onReset();
    else onClose();
  }

  return (
    <Modal open onClose={close} title={token ? "Новый пароль" : "Восстановление пароля"}>
      {done ? (
        <div className="space-y-4">
          <p role="status" className="text-sm text-ink">
            {token
              ? "Пароль изменён. Войдите с новым паролем."
              : "Если аккаунт зарегистрирован, письмо со ссылкой придёт на этот адрес. Ссылка действует один час."}
          </p>
          <Button variant="primary" onClick={close}>К входу</Button>
        </div>
      ) : (
        <form className="grid gap-4" onSubmit={(e) => void submit(e)}>
          {token ? (
            <>
              <Field label="Новый пароль" hint="Не менее 8 символов">
                <Input type="password" autoComplete="new-password" value={password}
                  onChange={(e) => setPassword(e.target.value)} minLength={8} maxLength={128} required disabled={busy} />
              </Field>
              <Field label="Повторите пароль">
                <Input type="password" autoComplete="new-password" value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)} minLength={8} maxLength={128} required disabled={busy} />
              </Field>
            </>
          ) : (
            <Field label="Почта аккаунта">
              <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={busy} />
            </Field>
          )}
          {error ? <ErrorBanner message={error} /> : null}
          <Button type="submit" variant="primary" loading={busy}>
            {token ? "Сохранить пароль" : "Отправить ссылку"}
          </Button>
        </form>
      )}
    </Modal>
  );
}
