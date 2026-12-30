import React, { useEffect, useRef, useState } from "react";
import {
  Bell,
  BookOpen,
  Calendar,
  Check,
  CreditCard,
  MessageSquare,
  Send,
  Ticket,
} from "lucide-react";
import { ApiError, apiRequest } from "../lib/api";
import { formatDateTime, formatRubles } from "../lib/format";
import type {
  MaxBotConfig,
  PaymentSchedule,
  StudentAvailableSchedule,
  StudentChatReply,
  StudentReminder,
  SubscriptionPlan,
} from "../types";
import { Button, Select } from "./ui";

interface BotMessage {
  id: string;
  sender: "bot" | "user";
  text: string;
  time: string;
  quotes?: StudentChatReply["quotes"];
  reminderActions?: StudentReminder[];
  scheduleActions?: StudentAvailableSchedule[];
  showSubPicker?: boolean;
}

function nowTime() {
  return new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

export function StudentMaxBot({
  orgId,
  studioName,
  studentFirstName,
  schedules,
  reminders,
  subscriptions,
  paymentSchedules,
  libraryTopics,
  botConfig,
  previewMode = false,
  onConfirmVisit,
  onBookSchedule,
  onReportPaymentSchedule,
  onSelectSubscription,
  onOpenScheduleTab,
}: {
  orgId: string;
  studioName: string;
  studentFirstName: string;
  schedules: StudentAvailableSchedule[];
  reminders: StudentReminder[];
  subscriptions: SubscriptionPlan[];
  paymentSchedules: PaymentSchedule[];
  libraryTopics: string[];
  botConfig?: MaxBotConfig | null;
  previewMode?: boolean;
  onConfirmVisit: (bookingId: string) => Promise<void>;
  onBookSchedule: (scheduleId: string) => Promise<void>;
  onReportPaymentSchedule: (ps: PaymentSchedule) => void;
  onSelectSubscription: (planId: string) => Promise<void>;
  onOpenScheduleTab?: (filter: "all" | "group" | "individual") => void;
}) {
  const botName = botConfig?.bot_name || `MAX-бот · ${studioName}`;
  const welcomeText =
    botConfig?.welcome_message ||
    `Здравствуйте, ${studentFirstName}! Я MAX-бот студии «${studioName}». Помогу посмотреть групповые и индивидуальные занятия, напомню о визитах и оплатах, подберу абонемент и найду материалы в библиотеке по теме урока.`;
  const accentColor = botConfig?.accent_color || "#1f4a3a";
  const showReminders = botConfig?.show_reminders ?? true;
  const showGroup = botConfig?.show_group_schedule ?? true;
  const showIndiv = botConfig?.show_individual_schedule ?? true;
  const showSubPicker = botConfig?.show_subscription_picker ?? true;
  const showPayments = botConfig?.show_payments ?? true;
  const showLibrary = botConfig?.show_library_search ?? true;
  const allowSelfBooking = botConfig?.allow_self_booking ?? true;
  const paymentHint = botConfig?.payment_hint || "";

  const [messages, setMessages] = useState<BotMessage[]>(() => [
    {
      id: "welcome",
      sender: "bot",
      time: nowTime(),
      text: welcomeText,
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState(subscriptions[0]?.id || "");
  const [subBusy, setSubBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Live-update welcome message when admin tweaks it in preview mode
  useEffect(() => {
    setMessages((prev) =>
      prev.map((m) => (m.id === "welcome" ? { ...m, text: welcomeText } : m)),
    );
  }, [welcomeText]);

  useEffect(() => {
    if (!selectedPlanId && subscriptions[0]) {
      setSelectedPlanId(subscriptions[0].id);
    }
  }, [subscriptions, selectedPlanId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  function pushUser(text: string) {
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}-${Math.random()}`, sender: "user", text, time: nowTime() },
    ]);
  }

  function pushBot(msg: Omit<BotMessage, "id" | "sender" | "time">) {
    setMessages((prev) => [
      ...prev,
      { id: `b-${Date.now()}-${Math.random()}`, sender: "bot", time: nowTime(), ...msg },
    ]);
  }

  const visitReminders = reminders.filter((r) => r.kind === "visit");
  const paymentReminders = reminders.filter((r) => r.kind === "payment");

  function handleShowReminders() {
    pushUser("Мои напоминания");
    if (visitReminders.length === 0) {
      pushBot({
        text: "На ближайшее время напоминаний о посещениях нет — все визиты подтверждены.",
      });
      return;
    }
    pushBot({
      text: `Актуальных напоминаний о посещении: ${visitReminders.length} (за ${botConfig?.reminder_hours_before ?? 24} ч до занятия). Можно подтвердить прямо отсюда:`,
      reminderActions: visitReminders.slice(0, 5),
    });
  }

  function handleShowSchedule(format: "all" | "group" | "individual") {
    const label =
      format === "group"
        ? "Групповое расписание"
        : format === "individual"
          ? "Индивидуальные занятия"
          : "Расписание студии";
    pushUser(label);
    const list = schedules.filter((s) => format === "all" || s.format === format).slice(0, 5);
    if (list.length === 0) {
      pushBot({ text: "В выбранном формате ближайших занятий пока нет." });
      return;
    }
    pushBot({
      text: `${label} (ближайшие ${list.length}):`,
      scheduleActions: list,
    });
  }

  function handleShowPayments() {
    pushUser("Абонемент и оплаты");
    const paid = paymentSchedules.reduce((s, p) => s + p.paid_amount_minor, 0);
    const debt = paymentSchedules.reduce((s, p) => s + p.debt_minor, 0);
    const balanceLine = previewMode
      ? "Пример экрана оплаты и выбора абонемента для ученика."
      : `Оплачено: ${formatRubles(paid)}. Остаток к оплате: ${formatRubles(debt)}.`;
    pushBot({
      text: `${balanceLine}${paymentHint ? `\n${paymentHint}` : ""}`,
      reminderActions: showPayments && paymentReminders.length > 0 ? paymentReminders.slice(0, 5) : undefined,
      showSubPicker: showSubPicker && subscriptions.length > 0,
    });
  }

  async function askLibrary(text: string, topic?: string) {
    pushUser(topic ? `Материалы по теме: ${topic}` : text);
    setBusy(true);
    try {
      const endpoint = previewMode ? "/studio/max-bot-preview-chat" : "/student/chat";
      const reply = await apiRequest<StudentChatReply>(endpoint, {
        method: "POST",
        orgId,
        body: { question: text, topic },
      });
      pushBot({
        text: reply.answer,
        quotes: reply.quotes,
      });
    } catch (err) {
      pushBot({
        text: err instanceof ApiError ? err.message : "Не удалось обратиться к библиотеке студии.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const q = input.trim();
    if (!q || busy) return;
    setInput("");
    await askLibrary(q);
  }

  async function handleChooseSub() {
    if (!selectedPlanId) return;
    const plan = subscriptions.find((p) => p.id === selectedPlanId);
    if (previewMode) {
      pushBot({
        text: `Предпросмотр: ученик выбрал абонемент «${plan?.title || "Абонемент"}». В реальном кабинете создаётся запись в графике платежей PostgreSQL.`,
      });
      return;
    }
    setSubBusy(true);
    try {
      await onSelectSubscription(selectedPlanId);
      pushBot({
        text: plan
          ? `Абонемент «${plan.title}» (${formatRubles(plan.price_minor)}) добавлен в ваш график платежей. Вы можете подтвердить оплату во вкладке «Платежи и абонемент».`
          : "Абонемент успешно добавлен в ваш график платежей.",
      });
    } catch (err) {
      pushBot({
        text: err instanceof ApiError ? err.message : "Не удалось оформить абонемент.",
      });
    } finally {
      setSubBusy(false);
    }
  }

  const chosenPlan = subscriptions.find((p) => p.id === selectedPlanId) || null;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
      {/* Main MAX-bot chat frame */}
      <section className="rounded-xl border border-line bg-surface overflow-hidden flex flex-col h-[620px]">
        <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-subtle/60 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-white"
              style={{ backgroundColor: accentColor }}
            >
              <MessageSquare className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink truncate">{botName}</p>
              <p className="text-[11px] text-ink-muted truncate">
                {previewMode ? "Предпросмотр интерфейса ученика" : "Расписание, напоминания, абонемент, оплаты и библиотека"}
              </p>
            </div>
          </div>
          {onOpenScheduleTab ? (
            <Button variant="secondary" size="sm" onClick={() => onOpenScheduleTab("all")}>
              Полное расписание
            </Button>
          ) : null}
        </div>

        {/* Message stream */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-canvas/40">
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.sender === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[90%] sm:max-w-[82%] rounded-xl px-4 py-3 text-sm space-y-2.5 ${
                  m.sender === "user"
                    ? "text-white"
                    : "border border-line bg-surface text-ink"
                }`}
                style={m.sender === "user" ? { backgroundColor: accentColor } : undefined}
              >
                <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>

                {m.reminderActions && m.reminderActions.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    {m.reminderActions.map((r) => (
                      <div key={r.id} className="rounded-lg border border-line bg-canvas/60 p-3 space-y-2">
                        <div>
                          <p className="text-xs font-semibold text-ink">{r.title}</p>
                          <p className="text-[11px] text-ink-muted font-mono tabular-nums">
                            {formatDateTime(r.due_at)} · {r.subtitle}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {r.kind === "visit" ? (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={async () => {
                                if (previewMode || !r.booking_id) {
                                  pushBot({ text: `Предпросмотр: визит «${r.title.replace("Подтвердите посещение: ", "")}» подтверждён.` });
                                  return;
                                }
                                await onConfirmVisit(r.booking_id);
                                pushBot({ text: `Посещение подтверждено: ${r.title.replace("Подтвердите посещение: ", "")}.` });
                              }}
                            >
                              <Check className="h-3.5 w-3.5" />
                              Подтвердить визит
                            </Button>
                          ) : null}
                          {r.kind === "payment" && showPayments ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                if (previewMode || !r.payment_schedule_id) {
                                  pushBot({ text: "Предпросмотр: открывается форма подтверждения оплаты для администратора." });
                                  return;
                                }
                                const ps = paymentSchedules.find((p) => p.id === r.payment_schedule_id);
                                if (ps) onReportPaymentSchedule(ps);
                              }}
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              Подтвердить оплату
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {m.scheduleActions && m.scheduleActions.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    {m.scheduleActions.map((s) => (
                      <div key={s.id} className="rounded-lg border border-line bg-canvas/60 p-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink truncate">
                            {s.title} · {s.format === "individual" ? "индив." : "группа"}
                          </p>
                          <p className="text-[11px] text-ink-muted font-mono tabular-nums">
                            {formatDateTime(s.starts_at, s.timezone)} · {s.room} · {s.confirmed}/{s.capacity}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {!s.my_booking_id ? (
                            allowSelfBooking ? (
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={async () => {
                                  if (previewMode) {
                                    pushBot({ text: `Предпросмотр: ученик записан на «${s.title}».` });
                                    return;
                                  }
                                  await onBookSchedule(s.id);
                                  pushBot({ text: `Вы записаны на «${s.title}». Не забудьте подтвердить посещение перед началом.` });
                                }}
                              >
                                Записаться
                              </Button>
                            ) : (
                              <span className="text-[11px] text-ink-subtle">Запись через админа</span>
                            )
                          ) : !s.my_confirmed_at ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                await onConfirmVisit(s.my_booking_id!);
                                pushBot({ text: `Участие в «${s.title}» подтверждено!` });
                              }}
                            >
                              Подтвердить
                            </Button>
                          ) : (
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              Подтверждено
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {m.showSubPicker && subscriptions.length > 0 ? (
                  <div className="rounded-lg border border-line bg-canvas/60 p-3 space-y-2.5">
                    <label className="block text-[11px] font-medium text-ink-muted">
                      Выбор абонемента
                    </label>
                    <Select
                      value={selectedPlanId}
                      onChange={(e) => setSelectedPlanId(e.target.value)}
                    >
                      {subscriptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} — {formatRubles(p.price_minor)}
                        </option>
                      ))}
                    </Select>
                    {chosenPlan ? (
                      <p className="text-[11px] text-ink-muted leading-relaxed">
                        {chosenPlan.description} · {chosenPlan.instructor_name} · {chosenPlan.duration_days} дн.
                      </p>
                    ) : null}
                    <Button size="sm" variant="primary" loading={subBusy} onClick={handleChooseSub}>
                      <Ticket className="h-3.5 w-3.5" />
                      Оформить абонемент
                    </Button>
                  </div>
                ) : null}

                {m.quotes && m.quotes.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    {m.quotes.map((q) => (
                      <div key={q.chunk_id} className="rounded-lg border border-line bg-canvas/60 p-3 space-y-1">
                        <p className="text-xs font-semibold text-accent-ink">{q.title}</p>
                        <p className="text-xs text-ink leading-relaxed whitespace-pre-wrap">{q.text}</p>
                      </div>
                    ))}
                  </div>
                ) : null}

                <p className={`text-[10px] font-mono tabular-nums ${m.sender === "user" ? "text-white/75 text-right" : "text-ink-subtle text-right"}`}>
                  {m.time}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Bot quick keyboard */}
        <div className="border-t border-line bg-surface p-3 space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {showReminders ? (
              <Button size="sm" variant="secondary" onClick={handleShowReminders}>
                <Bell className="h-3.5 w-3.5" />
                Напоминания ({visitReminders.length})
              </Button>
            ) : null}
            {showGroup ? (
              <Button size="sm" variant="secondary" onClick={() => handleShowSchedule("group")}>
                <Calendar className="h-3.5 w-3.5" />
                Группы
              </Button>
            ) : null}
            {showIndiv ? (
              <Button size="sm" variant="secondary" onClick={() => handleShowSchedule("individual")}>
                Индивидуальные
              </Button>
            ) : null}
            {showPayments || showSubPicker ? (
              <Button size="sm" variant="secondary" onClick={handleShowPayments}>
                <CreditCard className="h-3.5 w-3.5" />
                Абонемент и оплаты{paymentReminders.length > 0 ? ` (${paymentReminders.length})` : ""}
              </Button>
            ) : null}
          </div>
          {showLibrary ? (
            <form onSubmit={handleSend} className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Спросите бота по теме занятия или оплате…"
                className="flex-1 h-9 rounded-lg border border-line bg-canvas px-3 text-sm text-ink placeholder:text-ink-subtle focus:outline-none focus:border-accent"
              />
              <Button type="submit" variant="primary" size="sm" loading={busy} aria-label="Отправить">
                <Send className="h-4 w-4" />
              </Button>
            </form>
          ) : null}
        </div>
      </section>

      {/* Side cheatsheet: library topics */}
      <aside className="rounded-xl border border-line bg-surface p-5 space-y-4">
        {showLibrary ? (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-accent-ink" />
                Темы из расписания
              </h3>
              <p className="text-xs text-ink-muted">
                Нажмите на тему урока для поиска материалов в библиотеке студии.
              </p>
            </div>
            <div className="space-y-1.5">
              {(libraryTopics.length > 0
                ? libraryTopics
                : ["Диафрагмальное дыхание", "Подготовка к первому занятию"]
              ).map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => void askLibrary(topic, topic)}
                  className="w-full rounded-lg border border-line bg-canvas/50 px-3 py-2 text-left text-xs font-medium text-ink hover:border-accent/60 hover:bg-accent-soft/40 cursor-pointer transition-colors"
                >
                  {topic}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-ink-muted">Поиск по библиотеке сейчас скрыт в настройках бота.</p>
        )}

        {botConfig?.quick_replies && botConfig.quick_replies.length > 0 ? (
          <div className="border-t border-line pt-4 space-y-2">
            <p className="text-xs font-semibold text-ink">Быстрые команды</p>
            <div className="flex flex-wrap gap-1.5">
              {botConfig.quick_replies.map((qr) => (
                <button
                  key={qr}
                  type="button"
                  onClick={() => {
                    const lower = qr.toLowerCase();
                    if (lower.includes("напомин")) handleShowReminders();
                    else if (lower.includes("груп")) handleShowSchedule("group");
                    else if (lower.includes("индив")) handleShowSchedule("individual");
                    else if (lower.includes("абон") || lower.includes("оплат")) handleShowPayments();
                    else if (showLibrary) void askLibrary(qr);
                  }}
                  className="rounded-md border border-line bg-canvas px-2.5 py-1 text-[11px] text-ink-muted hover:text-ink hover:border-accent/50 cursor-pointer"
                >
                  {qr}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
