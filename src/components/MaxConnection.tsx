import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { Button, ErrorBanner } from "./ui";

type Channel = { enabled: boolean; linked: boolean; bot_url: string | null };

export function MaxConnection({ orgId, student = false }: { orgId: string; student?: boolean }) {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setChannel(await apiRequest<Channel>("/max/account", { orgId }));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [orgId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function changeLink(unlink: boolean) {
    setError("");
    setBusy(true);
    try {
      if (unlink) {
        await apiRequest("/max/account", { orgId, method: "DELETE" });
        setCode("");
        await refresh();
      } else {
        const reply = await apiRequest<{ code: string }>("/max/account/code", { orgId, method: "POST" });
        setCode(reply.code);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <h2 className="font-semibold text-ink">Бот в мессенджере MAX</h2>
      {error ? <ErrorBanner message={error} onRetry={refresh} /> : null}
      <p className="text-sm text-ink-muted">
        {!channel ? "Проверяем подключение…" : !channel.enabled
          ? student ? "Внешний канал пока не подключён. Кабинет MAX ниже работает в YogaOS."
            : "Внешний канал не настроен. Для него нужны MAX_BOT_TOKEN и запущенный обработчик MAX."
          : student ? channel.linked ? "Ваш аккаунт привязан." : "Привяжите аккаунт для напоминаний в MAX."
            : "Токен задан. Доставка сообщений требует работающего обработчика MAX."}
      </p>
      {channel?.bot_url ? <a className="text-sm underline" href={channel.bot_url}>Открыть бота в MAX</a> : null}
      {student && channel?.enabled ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={busy} onClick={() => void changeLink(channel.linked)}>
            {channel.linked ? "Отвязать аккаунт" : "Получить код подключения"}
          </Button>
          <Button size="sm" onClick={() => void refresh()}>Проверить привязку</Button>
        </div>
      ) : null}
      {student && code && !channel?.linked ? <p className="text-sm">Отправьте боту <code>/link {code}</code> в течение 10 минут.</p> : null}
    </section>
  );
}
