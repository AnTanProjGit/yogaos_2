import React, { useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, BookOpen, Calendar, Layers, Plus, Sparkles, UserPlus } from "lucide-react";
import heroImage from "../assets/images/yoga_studio_hero_1798465995966.jpg";
import { apiRequest } from "../lib/api";
import { formatDate, formatInitials, formatTime, isAdminRole, todayIsoDate } from "../lib/format";
import type { AppSection, Membership, SchedulePage, Student, StudioOverview, User } from "../types";
import { Button, ErrorBanner, SkeletonRows } from "../components/ui";

export function TodayPage({
  user,
  studio,
  onNavigate,
  onOpenSchedule,
  onOpenStudent,
}: {
  user: User;
  studio: Membership;
  onNavigate: (section: AppSection) => void;
  onOpenSchedule: (scheduleId: string) => void;
  onOpenStudent: (studentId: string) => void;
}) {
  const [overview, setOverview] = useState<StudioOverview | null>(null);
  const [schedules, setSchedules] = useState<SchedulePage | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const isAdmin = isAdminRole(studio.role);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [ov, sch, st] = await Promise.all([
        apiRequest<StudioOverview>("/studio/overview", { orgId: studio.organization_id }),
        apiRequest<SchedulePage>("/schedules", {
          orgId: studio.organization_id,
          query: { start: todayIsoDate(), days: 7, limit: 5 },
        }),
        apiRequest<Student[]>("/students", {
          orgId: studio.organization_id,
          query: { limit: 5 },
        }),
      ]);
      setOverview(ov);
      setSchedules(sch);
      setStudents(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить обзор студии.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [studio.organization_id]);

  const firstName = user.full_name.trim().split(/\s+/)[0];
  const todayLabel = formatDate(new Date(), { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="space-y-6">
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {/* Editorial Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-line bg-[#1f392e] text-white min-h-[220px] flex items-end">
        <img
          src={heroImage}
          alt="Студия йоги утром"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0e1e18]/88 via-[#12261e]/62 to-transparent" />
        <div className="relative z-10 flex w-full flex-col sm:flex-row sm:items-end justify-between gap-6 p-7 sm:p-9">
          <div className="max-w-xl space-y-2.5">
            <p className="text-xs font-medium text-white/75 capitalize">{todayLabel}</p>
            <h1 className="font-serif text-[clamp(2rem,3.6vw,3.1rem)] leading-[1.06] font-medium tracking-tight text-balance">
              Здравствуйте, {firstName}
            </h1>
            <p className="text-sm leading-relaxed text-white/85 max-w-md">
              {overview && overview.upcoming_classes > 0
                ? `На ближайшую неделю запланировано занятий: ${overview.upcoming_classes}. Проверьте состав групп и ограничения учеников перед стартом.`
                : "Планируйте занятия, следите за безопасностью практики и ведите базу знаний студии в едином ритме."}
            </p>
          </div>
          <div className="shrink-0">
            <Button
              variant="secondary"
              onClick={() => onNavigate("assistant")}
              className="!bg-white !text-[#162720] !border-white hover:!bg-[#eff3f0]"
            >
              <Sparkles className="h-4 w-4" />
              Репетитор и группы
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </section>

      {/* Full-width 4-column KPI strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-line rounded-xl border border-line bg-surface">
        {[
          {
            label: "Активные ученики",
            value: overview ? String(overview.active_students) : "—",
            meta: overview ? `всего ${overview.total_students}` : "загрузка",
            action: () => onNavigate("students"),
          },
          {
            label: "Занятия на 7 дней",
            value: overview ? String(overview.upcoming_classes) : "—",
            meta: overview && overview.waitlisted_count > 0 ? `в очереди ${overview.waitlisted_count}` : "без очереди",
            action: () => onNavigate("schedule"),
          },
          {
            label: "Планы и атлас",
            value: overview ? String(overview.class_plans + overview.templates) : "—",
            meta: overview ? `${overview.atlas_count} упр. в атласе` : "загрузка",
            action: () => onNavigate("classes"),
          },
          {
            label: "База знаний",
            value: overview ? String(overview.indexed_sources) : "—",
            meta: overview && overview.pending_payments > 0 ? `оплат на сверке: ${overview.pending_payments}` : "индекс готов",
            action: () => onNavigate("library"),
          },
        ].map((metric) => (
          <button
            key={metric.label}
            type="button"
            onClick={metric.action}
            className="flex flex-col items-start gap-1 px-5 py-4 text-left hover:bg-surface-subtle cursor-pointer first:rounded-tl-xl lg:first:rounded-l-xl last:rounded-br-xl lg:last:rounded-r-xl"
          >
            <span className="text-xs font-medium text-ink-muted">{metric.label}</span>
            <span className="font-mono text-2xl font-medium tracking-tight tabular-nums text-ink">{metric.value}</span>
            <span className="text-xs text-ink-subtle">{metric.meta}</span>
          </button>
        ))}
      </section>

      {/* Main 2-column grid */}
      <div className="grid lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-6 items-start">
        {/* Upcoming classes */}
        <section className="rounded-xl border border-line bg-surface">
          <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
            <h2 className="text-sm font-semibold text-ink">Ближайшие занятия</h2>
            <button
              type="button"
              onClick={() => onNavigate("schedule")}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline underline-offset-4 cursor-pointer"
            >
              Всё расписание
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {loading ? (
            <SkeletonRows count={4} />
          ) : schedules && schedules.items.length > 0 ? (
            <div className="divide-y divide-line">
              {schedules.items.map((item) => {
                const cancelled = Boolean(item.cancelled_at);
                const started = Date.parse(item.starts_at) <= Date.now();
                const fillPct = item.capacity > 0 ? Math.min(100, Math.round((item.confirmed / item.capacity) * 100)) : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenSchedule(item.id)}
                    className="flex w-full items-center gap-4 px-5 py-3.5 text-left hover:bg-surface-subtle cursor-pointer last:rounded-b-xl"
                  >
                    <div className="w-[74px] shrink-0">
                      <p className="font-mono text-sm font-medium tabular-nums text-ink">
                        {formatTime(item.starts_at, item.timezone)}
                      </p>
                      <p className="text-[11px] text-ink-subtle">
                        {formatDate(item.starts_at, { day: "numeric", month: "short" }, item.timezone)}
                      </p>
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className={`truncate text-sm font-medium ${cancelled ? "line-through text-ink-subtle" : "text-ink"}`}>
                        {item.title}
                      </p>
                      <p className="truncate text-xs text-ink-subtle">
                        {item.room} · {item.instructor_name}
                        {cancelled ? " · Отменено" : started ? " · Идёт" : ""}
                      </p>
                    </div>
                    <div className="w-[82px] shrink-0 text-right space-y-1.5">
                      <p className="font-mono text-xs tabular-nums text-ink-muted">
                        {item.confirmed} / {item.capacity}
                      </p>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                        <div
                          className={`h-full rounded-full ${cancelled ? "bg-ink-subtle/40" : "bg-accent"}`}
                          style={{ width: `${fillPct}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="px-5 py-10 text-center text-sm text-ink-muted">
              На ближайшие 7 дней занятий пока нет.
            </div>
          )}
        </section>

        {/* Right column: Recent students + quick actions */}
        <div className="space-y-6">
          <section className="rounded-xl border border-line bg-surface">
            <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">Последние ученики</h2>
              <button
                type="button"
                onClick={() => onNavigate("students")}
                className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline underline-offset-4 cursor-pointer"
              >
                Все
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {loading ? (
              <SkeletonRows count={4} />
            ) : (
              <div className="divide-y divide-line">
                {students.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => onOpenStudent(st.id)}
                    className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface-subtle cursor-pointer last:rounded-b-xl"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-ink">
                      {formatInitials(st.full_name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{st.full_name}</p>
                      <p className="truncate text-xs text-ink-subtle">
                        {st.anonymized_at ? "Обезличен" : st.is_active ? "Активен" : "В архиве"}
                        {st.email ? ` · ${st.email}` : ""}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-line bg-surface">
            <div className="border-b border-line px-5 py-3.5">
              <h2 className="text-sm font-semibold text-ink">Быстрые действия</h2>
            </div>
            <div className="divide-y divide-line">
              {[
                ...(isAdmin
                  ? [
                      { label: "Добавить ученика", hint: "Новая карточка и ограничения", icon: UserPlus, target: "students" as AppSection },
                      { label: "Собрать план занятия", hint: "Конструктор или авточерновик", icon: Layers, target: "classes" as AppSection },
                      { label: "Поставить в расписание", hint: "Разово или серией до 12 недель", icon: Calendar, target: "schedule" as AppSection },
                    ]
                  : []),
                { label: "Пополнить библиотеку", hint: "Конспект, PDF или заметка", icon: BookOpen, target: "library" as AppSection },
              ].map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.label}
                    type="button"
                    onClick={() => onNavigate(action.target)}
                    className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface-subtle cursor-pointer last:rounded-b-xl"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-accent-ink" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-ink">{action.label}</span>
                      <span className="block text-xs text-ink-subtle">{action.hint}</span>
                    </span>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-ink-subtle" />
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
