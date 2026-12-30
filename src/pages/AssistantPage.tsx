import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  History,
  MessageSquare,
  Search,
  Send,
  Sparkles,
} from "lucide-react";
import { ApiError, apiRequest } from "../lib/api";
import { formatDateTime, INTENSITY_LABELS } from "../lib/format";
import type {
  AiAskResponse,
  AiRequestDetail,
  AiRequestSummary,
  GroupBlock,
  GroupRead,
  MaxStatus,
  Membership,
} from "../types";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  SegmentedTabs,
  SkeletonRows,
} from "../components/ui";

type AssistantTab = "tutor" | "group" | "max";

const SAMPLE_QUESTIONS = [
  "Как построить 60-минутное занятие?",
  "Какие опоры предложить при чувствительных коленях?",
  "Как объяснить диафрагмальное дыхание новичку?",
];

export function AssistantPage({
  studio,
  initialTab,
  initialScheduleId,
  onClearInitial,
  onOpenCitation,
}: {
  studio: Membership;
  initialTab?: AssistantTab;
  initialScheduleId?: string | null;
  onClearInitial?: () => void;
  onOpenCitation: (sourceId: string, chunkId?: string) => void;
}) {
  const orgId = studio.organization_id;
  const [tab, setTab] = useState<AssistantTab>(initialTab || "tutor");

  // Tutor state
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");
  const [result, setResult] = useState<AiAskResponse | null>(null);
  const [activeQuestion, setActiveQuestion] = useState<string>("");
  const [history, setHistory] = useState<AiRequestSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  // Group work state
  const [group, setGroup] = useState<GroupRead | null>(null);
  const [groupLoading, setGroupLoading] = useState(false);
  const [groupError, setGroupError] = useState("");
  const [applyingBookingId, setApplyingBookingId] = useState<string | null>(null);
  const [draftBlocks, setDraftBlocks] = useState<GroupBlock[] | null>(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [groupNotice, setGroupNotice] = useState("");
  const [targetScheduleId, setTargetScheduleId] = useState<string | null>(initialScheduleId || null);

  // MAX state
  const [maxStatus, setMaxStatus] = useState<MaxStatus | null>(null);
  const [maxLoading, setMaxLoading] = useState(false);
  const [maxError, setMaxError] = useState("");

  useEffect(() => {
    if (initialTab) setTab(initialTab);
    if (initialScheduleId !== undefined) setTargetScheduleId(initialScheduleId);
    if (initialTab || initialScheduleId) onClearInitial?.();
  }, [initialTab, initialScheduleId, onClearInitial]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const data = await apiRequest<{ items: AiRequestSummary[] }>("/ai/requests", {
        orgId,
        query: { limit: 15 },
      });
      setHistory(data.items);
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const loadGroup = useCallback(
    async (scheduleId: string | null) => {
      setGroupLoading(true);
      setGroupError("");
      setGroupNotice("");
      setDraftBlocks(null);
      try {
        const path = scheduleId ? `/staff/groups/${scheduleId}` : "/staff/groups/next";
        const data = await apiRequest<GroupRead>(path, { orgId });
        setGroup(data);
      } catch (err) {
        setGroup(null);
        setGroupError(err instanceof ApiError ? err.message : "Не удалось загрузить состав группы.");
      } finally {
        setGroupLoading(false);
      }
    },
    [orgId],
  );

  const loadMax = useCallback(async () => {
    setMaxLoading(true);
    setMaxError("");
    try {
      const status = await apiRequest<MaxStatus>("/max/account", { orgId });
      setMaxStatus(status);
    } catch (err) {
      setMaxError(err instanceof ApiError ? err.message : "Не удалось проверить статус MAX-бота.");
    } finally {
      setMaxLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    if (tab === "group") void loadGroup(targetScheduleId);
    if (tab === "max") void loadMax();
  }, [tab, targetScheduleId, loadGroup, loadMax]);

  const handleAsk = async (qOverride?: string) => {
    const text = (qOverride ?? question).trim();
    if (text.length < 2) {
      setAskError("Введите вопрос длиной не менее двух символов.");
      return;
    }
    setAsking(true);
    setAskError("");
    try {
      const res = await apiRequest<AiAskResponse>("/ai/ask", {
        method: "POST",
        body: { organization_id: orgId, question: text, limit: 5 },
      });
      setResult(res);
      setActiveQuestion(text);
      setQuestion("");
      void loadHistory();
    } catch (err) {
      setAskError(err instanceof ApiError ? err.message : "Не удалось выполнить поиск.");
    } finally {
      setAsking(false);
    }
  };

  const handleOpenHistory = async (id: string) => {
    setAskError("");
    try {
      const detail = await apiRequest<AiRequestDetail>(`/ai/requests/${id}`, { orgId });
      setActiveQuestion(detail.question);
      setResult(detail.result);
    } catch (err) {
      setAskError(err instanceof ApiError ? err.message : "Не удалось открыть запись истории.");
    }
  };

  const handleApplyAdaptation = async (bookingId: string) => {
    if (!group) return;
    setApplyingBookingId(bookingId);
    setGroupError("");
    setGroupNotice("");
    try {
      const updated = await apiRequest<GroupRead>(
        `/staff/groups/${group.schedule_id}/adaptations/${bookingId}`,
        { method: "PUT", orgId },
      );
      setGroup(updated);
      setGroupNotice("Персональная замена блоков сохранена для выбранной записи.");
    } catch (err) {
      setGroupError(err instanceof ApiError ? err.message : "Не удалось применить замену.");
    } finally {
      setApplyingBookingId(null);
    }
  };

  const handleGenerateGroupDraft = async () => {
    if (!group) return;
    setDraftLoading(true);
    setGroupError("");
    setGroupNotice("");
    try {
      const blocks = await apiRequest<GroupBlock[]>(
        `/staff/groups/${group.schedule_id}/draft`,
        { method: "POST", orgId, query: { atlas_fallback: true } },
      );
      setDraftBlocks(blocks);
    } catch (err) {
      setGroupError(err instanceof ApiError ? err.message : "Не удалось собрать альтернативный черновик.");
    } finally {
      setDraftLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-ink">
            Репетитор и работа с группой
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Точный поиск цитат по базе студии и обезличенная адаптация занятий под состав группы.
          </p>
        </div>
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          ariaLabel="Режим ассистента"
          options={[
            { value: "tutor", label: "Поиск по материалам" },
            { value: "group", label: "Работа с группой" },
            { value: "max", label: "MAX-бот" },
          ]}
        />
      </div>

      {tab === "tutor" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] items-start">
          <div className="space-y-6">
            <section className="rounded-xl border border-line bg-surface p-6 space-y-4">
              <form
                className="flex flex-col sm:flex-row gap-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAsk();
                }}
              >
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
                  <Input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Задайте вопрос по методичкам, отстройкам или дыханию…"
                    className="pl-9"
                  />
                </div>
                <Button type="submit" variant="primary" loading={asking}>
                  <Send className="h-4 w-4" />
                  Найти
                </Button>
              </form>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                <span className="text-ink-subtle">Примеры:</span>
                {SAMPLE_QUESTIONS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => void handleAsk(sample)}
                    className="text-accent-ink hover:underline cursor-pointer text-left"
                  >
                    {sample}
                  </button>
                ))}
              </div>

              {askError ? <ErrorBanner message={askError} /> : null}
            </section>

            <section className="rounded-xl border border-line bg-surface">
              {!result ? (
                <EmptyState
                  title="Задайте первый вопрос"
                  description="Репетитор вернёт релевантные фрагменты из библиотеки студии с прямыми ссылками на источники."
                />
              ) : (
                <div className="divide-y divide-line">
                  <div className="p-6 space-y-3">
                    <p className="text-xs text-ink-subtle">
                      {result.grounded
                        ? "Ответ основан на проиндексированных материалах студии"
                        : "Точных совпадений в библиотеке не найдено"}
                    </p>
                    <h2 className="font-serif text-2xl font-semibold text-ink">{activeQuestion}</h2>
                    <div className="pt-1 text-sm leading-relaxed text-ink whitespace-pre-wrap">
                      {result.answer}
                    </div>
                  </div>

                  {result.citations.length > 0 ? (
                    <div className="p-6 space-y-3">
                      <h3 className="text-xs font-semibold text-ink-muted">
                        Источники и цитаты ({result.citations.length})
                      </h3>
                      <div className="divide-y divide-line rounded-lg border border-line overflow-hidden">
                        {result.citations.map((cit, idx) => (
                          <button
                            key={`${cit.chunk_id}-${idx}`}
                            type="button"
                            onClick={() => onOpenCitation(cit.source_id, cit.chunk_id)}
                            className="flex w-full items-center justify-between gap-4 bg-surface px-4 py-3 text-left hover:bg-surface-subtle cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-ink">{cit.title}</p>
                              <p className="text-xs text-ink-subtle font-mono tabular-nums">
                                Фрагмент #{cit.chunk_index + 1} · {cit.source_type}
                              </p>
                            </div>
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink shrink-0">
                              Открыть
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </section>
          </div>

          <aside className="rounded-xl border border-line bg-surface overflow-hidden">
            <div className="border-b border-line px-5 py-3.5 flex items-center gap-2">
              <History className="h-4 w-4 text-ink-subtle" />
              <h3 className="text-xs font-semibold text-ink">История запросов</h3>
            </div>
            {historyLoading ? (
              <SkeletonRows count={3} />
            ) : history.length === 0 ? (
              <p className="px-5 py-8 text-xs text-ink-muted text-center">
                Сохранённые запросы появятся здесь.
              </p>
            ) : (
              <div className="divide-y divide-line">
                {history.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleOpenHistory(item.id)}
                    className="w-full px-5 py-3.5 text-left hover:bg-surface-subtle cursor-pointer"
                  >
                    <p className="text-sm font-medium text-ink leading-snug line-clamp-2">
                      {item.question}
                    </p>
                    <p className="mt-1 text-[11px] text-ink-subtle font-mono tabular-nums">
                      {formatDateTime(item.created_at)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </aside>
        </div>
      ) : null}

      {tab === "group" ? (
        <div className="space-y-6">
          {groupError ? <ErrorBanner message={groupError} onRetry={() => void loadGroup(targetScheduleId)} /> : null}
          {groupNotice ? (
            <div className="rounded-lg border border-line bg-accent-soft/60 px-4 py-3 text-sm font-medium text-accent-ink">
              {groupNotice}
            </div>
          ) : null}

          {groupLoading ? (
            <section className="rounded-xl border border-line bg-surface">
              <SkeletonRows count={5} />
            </section>
          ) : !group ? (
            <section className="rounded-xl border border-line bg-surface">
              <EmptyState
                title="Нет ближайшей группы"
                description="Запланируйте занятие на ближайшие 7 дней или откройте нужное занятие из расписания."
              />
            </section>
          ) : (
            <>
              <section className="rounded-xl border border-line bg-surface p-6 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-ink-muted font-mono tabular-nums">
                    {formatDateTime(group.starts_at, group.timezone)} · {group.room}
                  </p>
                  <h2 className="mt-1 font-serif text-3xl font-semibold text-ink">{group.title}</h2>
                  <p className="mt-1 text-xs text-ink-subtle">
                    Участники отображаются по обезличенным кодам для защиты медицинских данных.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setTargetScheduleId(null);
                      void loadGroup(null);
                    }}
                  >
                    Обновить
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={draftLoading}
                    onClick={handleGenerateGroupDraft}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Мягкий черновик группы
                  </Button>
                </div>
              </section>

              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-start">
                <section className="rounded-xl border border-line bg-surface overflow-hidden">
                  <div className="border-b border-line px-5 py-3.5 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-ink">Базовый план</h3>
                    <span className="font-mono text-xs tabular-nums text-ink-subtle">
                      {group.blocks.reduce((acc, b) => acc + b.minutes, 0)} мин
                    </span>
                  </div>
                  <div className="divide-y divide-line">
                    {group.blocks.map((block, idx) => (
                      <div key={`${block.exercise_id}-${idx}`} className="flex items-center justify-between gap-4 px-5 py-3.5">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink">
                            <span className="font-mono text-xs tabular-nums text-ink-subtle mr-2">
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                            {block.title}
                          </p>
                          <p className="text-xs text-ink-subtle mt-0.5 pl-6">
                            {INTENSITY_LABELS[block.intensity]}
                          </p>
                        </div>
                        <span className="font-mono text-xs tabular-nums text-ink-muted shrink-0">
                          {block.minutes} мин
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="rounded-xl border border-line bg-surface overflow-hidden">
                  <div className="border-b border-line px-5 py-3.5 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-ink">Проверка участников</h3>
                    <span className="font-mono text-xs tabular-nums text-ink-subtle">
                      {group.members.length} чел.
                    </span>
                  </div>
                  {group.members.length === 0 ? (
                    <EmptyState
                      title="Нет подтверждённых записей"
                      description="Когда ученики запишутся на занятие, здесь появятся предупреждения и предложения по замене блоков."
                    />
                  ) : (
                    <div className="divide-y divide-line">
                      {group.members.map((member) => (
                        <div key={member.booking_id} className="p-5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-sm">
                              <span className="font-mono font-semibold text-ink">{member.code}</span>
                              <span aria-hidden="true" className="text-ink-subtle">·</span>
                              <span
                                className={
                                  member.applied
                                    ? "text-xs font-medium text-accent-ink"
                                    : member.needs_review
                                      ? "text-xs font-medium text-amber-700 dark:text-amber-400"
                                      : "text-xs text-ink-muted"
                                }
                              >
                                {member.applied
                                  ? "Адаптация применена"
                                  : member.needs_review
                                    ? "Требуется адаптация"
                                    : "Без ограничений"}
                              </span>
                            </div>
                            {member.proposed && !member.applied ? (
                              <Button
                                variant="primary"
                                size="sm"
                                loading={applyingBookingId === member.booking_id}
                                onClick={() => void handleApplyAdaptation(member.booking_id)}
                              >
                                <Check className="h-3.5 w-3.5" />
                                Применить замену
                              </Button>
                            ) : null}
                          </div>

                          {member.warnings.length > 0 ? (
                            <div className="space-y-1">
                              {member.warnings.map((w, i) => (
                                <p key={i} className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                  <span>{w}</span>
                                </p>
                              ))}
                            </div>
                          ) : null}

                          {member.proposed ? (
                            <div className="rounded-lg border border-line bg-canvas/60 p-3.5 space-y-1.5">
                              <p className="text-[11px] font-semibold text-ink-muted">
                                Предложенный щадящий вариант
                              </p>
                              {member.proposed.map((p, i) => (
                                <div key={`${p.exercise_id}-${i}`} className="flex items-center justify-between text-xs gap-3">
                                  <span className="text-ink">{p.title}</span>
                                  <span className="font-mono tabular-nums text-ink-subtle shrink-0">
                                    {INTENSITY_LABELS[p.intensity]} · {p.minutes} мин
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {draftBlocks ? (
                <section className="rounded-xl border border-line bg-surface p-6 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">
                      Альтернативный мягкий черновик из атласа студии
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-ink-subtle">
                      {draftBlocks.reduce((acc, b) => acc + b.minutes, 0)} мин
                    </span>
                  </div>
                  <div className="divide-y divide-line rounded-lg border border-line">
                    {draftBlocks.map((b, i) => (
                      <div key={`${b.exercise_id}-${i}`} className="flex items-center justify-between px-4 py-3 text-sm gap-4">
                        <span className="text-ink">
                          <span className="font-mono text-xs tabular-nums text-ink-subtle mr-2">
                            {String(i + 1).padStart(2, "0")}
                          </span>
                          {b.title}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-ink-muted shrink-0">
                          {INTENSITY_LABELS[b.intensity]} · {b.minutes} мин
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {tab === "max" ? (
        <section className="rounded-xl border border-line bg-surface p-6 max-w-2xl space-y-4">
          <div className="flex items-start gap-3">
            <MessageSquare className="h-5 w-5 text-accent-ink mt-0.5 shrink-0" />
            <div className="space-y-1">
              <h2 className="font-serif text-2xl font-semibold text-ink">Канал MAX-бота</h2>
              <p className="text-sm text-ink-muted">
                Позволяет ученикам получать напоминания о занятиях и подтверждать участие прямо в мессенджере MAX.
              </p>
            </div>
          </div>

          {maxError ? <ErrorBanner message={maxError} onRetry={loadMax} /> : null}

          {maxLoading ? (
            <SkeletonRows count={2} />
          ) : maxStatus ? (
            <div className="rounded-lg border border-line bg-canvas/60 p-4 space-y-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <span className="text-ink-muted">Интеграция бота</span>
                <span className="font-medium text-ink">
                  {maxStatus.enabled ? "Подключена" : "Не настроена"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-ink-muted">Привязка аккаунта</span>
                <span className="font-medium text-ink">
                  {maxStatus.linked ? "Аккаунт привязан" : "Не привязан"}
                </span>
              </div>
              {!maxStatus.enabled ? (
                <p className="pt-2 border-t border-line text-xs text-ink-muted">
                  Для включения канала добавьте переменные окружения{" "}
                  <span className="font-mono">MAX_BOT_TOKEN</span>,{" "}
                  <span className="font-mono">MAX_BOT_HANDLE</span> и{" "}
                  <span className="font-mono">MAX_WEBHOOK_SECRET</span> на сервере.
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
