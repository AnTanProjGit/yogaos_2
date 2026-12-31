import React, { useCallback, useEffect, useState } from "react";
import { Check, MessageSquare, RotateCcw } from "lucide-react";
import { ApiError, apiRequest } from "../lib/api";
import type {
  MaxBotConfig,
  StudentAvailableSchedule,
  StudentReminder,
  SubscriptionPlan,
} from "../types";
import { StudentMaxBot } from "./StudentMaxBot";
import { MaxConnection } from "./MaxConnection";
import {
  Button,
  ErrorBanner,
  Field,
  Input,
  SkeletonRows,
  Textarea,
} from "./ui";

const ACCENT_PRESETS = [
  { label: "Лесной", hex: "#1f4a3a" },
  { label: "Графит", hex: "#2f3a34" },
  { label: "Терракота", hex: "#8c4a35" },
  { label: "Индиго", hex: "#2f4566" },
  { label: "Охра", hex: "#7a5b2b" },
];

interface MaxBotAdminResponse {
  config: MaxBotConfig;
  preview: {
    schedules: StudentAvailableSchedule[];
    subscriptions: SubscriptionPlan[];
    topics: string[];
    reminders: StudentReminder[];
    approved_sources_count: number;
    student_count: number;
  };
}

export function MaxBotAdminPanel({
  orgId,
  studioName,
}: {
  orgId: string;
  studioName: string;
}) {
  const [data, setData] = useState<MaxBotAdminResponse | null>(null);
  const [draft, setDraft] = useState<MaxBotConfig | null>(null);
  const [quickText, setQuickText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiRequest<MaxBotAdminResponse>("/studio/max-bot-settings", { orgId });
      setData(res);
      setDraft(res.config);
      setQuickText((res.config.quick_replies || []).join("\n"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить настройки MAX-бота.");
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    setError("");
    setSavedNotice("");
    try {
      const payload: MaxBotConfig = {
        ...draft,
        quick_replies: quickText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 8),
      };
      const res = await apiRequest<{ config: MaxBotConfig }>("/studio/max-bot-settings", {
        method: "PUT",
        orgId,
        body: payload,
      });
      setDraft(res.config);
      setQuickText((res.config.quick_replies || []).join("\n"));
      setSavedNotice("Настройки интерфейса MAX-бота сохранены в PostgreSQL и применены к кабинету ученика.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить настройки.");
    } finally {
      setSaving(false);
    }
  }

  function updateField<K extends keyof MaxBotConfig>(key: K, value: MaxBotConfig[K]) {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setSavedNotice("");
  }

  if (loading && !draft) {
    return (
      <section className="rounded-xl border border-line bg-surface p-6">
        <SkeletonRows count={4} />
      </section>
    );
  }

  if (!draft || !data) {
    return error ? <ErrorBanner message={error} onRetry={load} /> : null;
  }

  const liveDraft: MaxBotConfig = {
    ...draft,
    quick_replies: quickText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8),
  };

  return (
    <div className="space-y-6">
      <MaxConnection key={orgId} orgId={orgId} />
      {/* Compact status strip */}
      <section className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line rounded-xl border border-line bg-surface overflow-hidden">
        <div className="p-4">
          <p className="text-xs text-ink-muted">Активные ученики</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink">{data.preview.student_count}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-ink-muted">Занятий в боте</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink">{data.preview.schedules.length}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-ink-muted">Абонементов в списке</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink">{data.preview.subscriptions.length}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-ink-muted">Материалов для учеников</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink">{data.preview.approved_sources_count}</p>
        </div>
      </section>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {savedNotice ? (
        <div className="rounded-lg border border-line bg-accent-soft/60 px-4 py-3 text-sm font-medium text-accent-ink flex items-center gap-2">
          <Check className="h-4 w-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        {/* Live interactive preview of Student MAX-bot */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-accent-ink" />
                Живой предпросмотр MAX-бота ученика
              </h2>
              <p className="text-xs text-ink-muted">
                Все изменения справа мгновенно отображаются здесь. Нажимайте кнопки и проверяйте поиск по библиотеке.
              </p>
            </div>
            <span className="text-[11px] text-ink-subtle font-mono">
              вход ученика: maria@example.com
            </span>
          </div>

          <StudentMaxBot
            orgId={orgId}
            studioName={studioName}
            studentFirstName="Мария"
            schedules={data.preview.schedules}
            reminders={data.preview.reminders}
            subscriptions={data.preview.subscriptions}
            paymentSchedules={[]}
            libraryTopics={data.preview.topics}
            botConfig={liveDraft}
            previewMode
            onConfirmVisit={async () => {}}
            onBookSchedule={async () => {}}
            onReportPaymentSchedule={() => {}}
            onSelectSubscription={async () => {}}
          />
        </div>

        {/* Settings form */}
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-line bg-surface p-5 space-y-5 xl:sticky xl:top-20"
        >
          <div>
            <h3 className="text-sm font-semibold text-ink">Настройки интерфейса бота</h3>
            <p className="text-xs text-ink-muted mt-0.5">
              Сохраняются напрямую в PostgreSQL и сразу применяются у учеников.
            </p>
          </div>

          <Field label="Название бота">
            <Input
              value={draft.bot_name}
              onChange={(e) => updateField("bot_name", e.target.value)}
              maxLength={80}
              required
            />
          </Field>

          <Field label="Приветственное сообщение">
            <Textarea
              rows={4}
              value={draft.welcome_message}
              onChange={(e) => updateField("welcome_message", e.target.value)}
              maxLength={600}
              required
            />
          </Field>

          <div className="space-y-2">
            <p className="text-xs font-medium text-ink">Акцентный цвет сообщений и кнопок</p>
            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_PRESETS.map((preset) => (
                <button
                  key={preset.hex}
                  type="button"
                  title={preset.label}
                  onClick={() => updateField("accent_color", preset.hex)}
                  className={`h-7 w-7 rounded-md border cursor-pointer transition-transform ${
                    draft.accent_color.toLowerCase() === preset.hex.toLowerCase()
                      ? "border-ink scale-110"
                      : "border-line"
                  }`}
                  style={{ backgroundColor: preset.hex }}
                />
              ))}
              <Input
                value={draft.accent_color}
                onChange={(e) => updateField("accent_color", e.target.value)}
                className="w-24 font-mono text-xs h-7"
                aria-label="HEX цвет"
              />
            </div>
          </div>

          <div className="border-t border-line pt-4 space-y-2.5">
            <p className="text-xs font-semibold text-ink">Видимые разделы и кнопки</p>
            {(
              [
                ["show_reminders", "Напоминания посещений и платежей"],
                ["show_group_schedule", "Кнопка «Группы» (групповое расписание)"],
                ["show_individual_schedule", "Кнопка «Индивидуальные»"],
                ["allow_self_booking", "Самостоятельная запись ученика"],
                ["show_subscription_picker", "Выпадающий список выбора абонемента"],
                ["show_payments", "Оплаты и подтверждение перевода"],
                ["show_library_search", "Поиск по библиотеке (по теме урока)"],
              ] as Array<[keyof MaxBotConfig, string]>
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2.5 text-xs text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft[key])}
                  onChange={(e) => updateField(key, e.target.checked as never)}
                  className="h-4 w-4 accent-[#1f4a3a]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div className="border-t border-line pt-4 space-y-4">
            <Field label="Напоминать о визите за (часов)">
              <Input
                type="number"
                min={1}
                max={168}
                value={draft.reminder_hours_before}
                onChange={(e) => updateField("reminder_hours_before", Number(e.target.value) || 24)}
                className="font-mono tabular-nums"
              />
            </Field>

            <Field label="Подсказка по оплате" hint="Показывается ученику рядом с кнопкой оплаты">
              <Textarea
                rows={2}
                value={draft.payment_hint}
                onChange={(e) => updateField("payment_hint", e.target.value)}
                maxLength={300}
              />
            </Field>

            <Field label="Быстрые команды (по одной на строке)">
              <Textarea
                rows={3}
                value={quickText}
                onChange={(e) => {
                  setQuickText(e.target.value);
                  setSavedNotice("");
                }}
              />
            </Field>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-line">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(data.config);
                setQuickText((data.config.quick_replies || []).join("\n"));
                setSavedNotice("");
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Сбросить
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              Сохранить настройки
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
