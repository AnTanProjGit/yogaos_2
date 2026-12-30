import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { apiRequest, downloadBlob } from "../lib/api";
import {
  formatDate,
  INTENSITY_LABELS,
  isAdminRole,
  isStaffRole,
  KIND_LABELS,
  LEVEL_LABELS,
} from "../lib/format";
import type {
  AtlasDetail,
  AtlasPage,
  ClassBlock,
  ClassBlockCheck,
  ClassPlan,
  ClassPlanSummary,
  Exercise,
  ExerciseKind,
  ExerciseLevel,
  Intensity,
  Membership,
  Student,
} from "../types";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  SegmentedTabs,
  Select,
  SkeletonRows,
  Textarea,
} from "../components/ui";

export function ClassesPage({ studio }: { studio: Membership }) {
  const isAdmin = isAdminRole(studio.role);
  const isStaff = isStaffRole(studio.role);
  const [mode, setMode] = useState<"plans" | "atlas">("plans");

  // Shared atlas
  const [atlas, setAtlas] = useState<Exercise[]>([]);
  const [atlasVersion, setAtlasVersion] = useState(0);

  // Plans
  const [plans, setPlans] = useState<ClassPlanSummary[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [planError, setPlanError] = useState("");
  const [editing, setEditing] = useState<ClassPlan | null>(null);
  const [isNewPlan, setIsNewPlan] = useState(false);

  // Editor state
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [targetMinutes, setTargetMinutes] = useState("60");
  const [isTemplate, setIsTemplate] = useState(false);
  const [blocks, setBlocks] = useState<ClassBlock[]>([]);
  const [saving, setSaving] = useState(false);
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftLevel, setDraftLevel] = useState<ExerciseLevel>("beginner");
  const [editorMsg, setEditorMsg] = useState("");
  const [editorErr, setEditorErr] = useState("");

  // Safety & Assign
  const [students, setStudents] = useState<Student[]>([]);
  const [checkStudentId, setCheckStudentId] = useState("");
  const [checks, setChecks] = useState<ClassBlockCheck[] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");

  // Atlas UI
  const [atlasQuery, setAtlasQuery] = useState("");
  const [atlasKind, setAtlasKind] = useState<"" | ExerciseKind>("");
  const [atlasLevel, setAtlasLevel] = useState<"" | ExerciseLevel>("");
  const [selectedEx, setSelectedEx] = useState<AtlasDetail | null>(null);
  const [exModalOpen, setExModalOpen] = useState(false);
  const [exEditing, setExEditing] = useState<Exercise | null>(null);

  // Exercise form state
  const [exTitle, setExTitle] = useState("");
  const [exEn, setExEn] = useState("");
  const [exSa, setExSa] = useState("");
  const [exGroup, setExGroup] = useState("standing");
  const [exKind, setExKind] = useState<ExerciseKind>("asana");
  const [exLevel, setExLevel] = useState<ExerciseLevel>("beginner");
  const [exIntensity, setExIntensity] = useState<Intensity>("low");
  const [exTags, setExTags] = useState("standing, balance");
  const [exProps, setExProps] = useState("");
  const [exTechnique, setExTechnique] = useState("");
  const [exErr, setExErr] = useState("");

  async function loadAll() {
    setLoadingPlans(true);
    setPlanError("");
    try {
      const [pl, at, st] = await Promise.all([
        apiRequest<{ items: ClassPlanSummary[] }>("/classes", {
          orgId: studio.organization_id,
          query: { limit: 50 },
        }),
        apiRequest<AtlasPage>("/asanas", {
          orgId: studio.organization_id,
          query: { limit: 200 },
        }),
        apiRequest<Student[]>("/students", {
          orgId: studio.organization_id,
          query: { is_active: true, limit: 100 },
        }).catch(() => []),
      ]);
      setPlans(pl.items);
      setAtlas(at.items);
      setAtlasVersion(at.version);
      setStudents(st);
      if (st[0]) setCheckStudentId((prev) => prev || st[0].id);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : "Не удалось загрузить занятия и атлас.");
    } finally {
      setLoadingPlans(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [studio.organization_id]);

  function openNewPlan() {
    setIsNewPlan(true);
    setEditing({
      id: "",
      title: "",
      objective: "",
      target_minutes: 60,
      is_template: false,
      version: 1,
      updated_at: new Date().toISOString(),
      blocks: [],
    });
    setTitle("Новое занятие");
    setObjective("");
    setTargetMinutes("60");
    setIsTemplate(false);
    setBlocks([]);
    setChecks(null);
    setEditorErr("");
    setEditorMsg("");
  }

  async function openPlan(id: string) {
    setEditorErr("");
    setEditorMsg("");
    setChecks(null);
    try {
      const full = await apiRequest<ClassPlan>(`/classes/${id}`, { orgId: studio.organization_id });
      setIsNewPlan(false);
      setEditing(full);
      setTitle(full.title);
      setObjective(full.objective);
      setTargetMinutes(String(full.target_minutes));
      setIsTemplate(full.is_template);
      setBlocks(full.blocks);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : "Не удалось открыть план.");
    }
  }

  async function handleSavePlan() {
    if (!editing) return;
    setSaving(true);
    setEditorErr("");
    setEditorMsg("");
    try {
      const body = {
        title: title.trim(),
        objective: objective.trim(),
        target_minutes: Number(targetMinutes) || 60,
        is_template: isTemplate,
        blocks,
        ...(!isNewPlan ? { version: editing.version } : {}),
      };
      const saved = await apiRequest<ClassPlan>(isNewPlan ? "/classes" : `/classes/${editing.id}`, {
        method: isNewPlan ? "POST" : "PUT",
        orgId: studio.organization_id,
        body,
      });
      setIsNewPlan(false);
      setEditing(saved);
      setEditorMsg("План сохранён");
      setChecks(null);
      await loadAll();
    } catch (err) {
      setEditorErr(err instanceof Error ? err.message : "Не удалось сохранить план.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDuplicateFromTemplate() {
    if (!editing) return;
    setIsNewPlan(true);
    setIsTemplate(false);
    setTitle(`${title} (копия)`);
    setEditorMsg("Черновик скопирован — нажмите «Сохранить».");
  }

  async function handleGenerateDraft() {
    setDraftBusy(true);
    setEditorErr("");
    setEditorMsg("");
    try {
      const res = await apiRequest<{ blocks: ClassBlock[] }>("/classes/generate-draft", {
        method: "POST",
        orgId: studio.organization_id,
        query: { atlas_fallback: true },
        body: {
          title: title.trim() || "Практика",
          objective: objective.trim(),
          target_minutes: Number(targetMinutes) || 60,
          level: draftLevel,
        },
      });
      setBlocks(res.blocks);
      setChecks(null);
      setEditorMsg("Последовательность собрана из атласа. Проверьте и сохраните.");
    } catch (err) {
      setEditorErr(err instanceof Error ? err.message : "Не удалось собрать черновик.");
    } finally {
      setDraftBusy(false);
    }
  }

  async function handleSafetyCheck() {
    if (!editing || isNewPlan || !checkStudentId) return;
    setEditorErr("");
    setEditorMsg("");
    try {
      const result = await apiRequest<ClassBlockCheck[]>(`/classes/${editing.id}/safety-check`, {
        method: "POST",
        orgId: studio.organization_id,
        body: { student_id: checkStudentId, version: editing.version },
      });
      setChecks(result);
    } catch (err) {
      setEditorErr(err instanceof Error ? err.message : "Не удалось проверить план.");
    }
  }

  async function handleAssign() {
    if (!editing || isNewPlan || !checkStudentId) return;
    setEditorErr("");
    setEditorMsg("");
    try {
      await apiRequest(`/classes/${editing.id}/assignments`, {
        method: "POST",
        orgId: studio.organization_id,
        body: { student_id: checkStudentId, version: editing.version },
      });
      setEditorMsg("Версия плана назначена ученику.");
    } catch (err) {
      if (err && typeof err === "object" && "checks" in err && Array.isArray((err as { checks?: ClassBlockCheck[] }).checks)) {
        setChecks((err as { checks: ClassBlockCheck[] }).checks);
      }
      setEditorErr(err instanceof Error ? err.message : "Не удалось назначить план.");
    }
  }

  async function handleExportPlan() {
    if (!editing || isNewPlan) return;
    const blob = await apiRequest<Blob>(`/classes/${editing.id}/export`, {
      orgId: studio.organization_id,
      query: { version: editing.version },
      output: "blob",
    });
    downloadBlob(blob, `class-${editing.id.slice(0, 8)}.txt`);
  }

  function moveBlock(index: number, delta: number) {
    const next = [...blocks];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const tmp = next[index];
    next[index] = next[target];
    next[target] = tmp;
    setBlocks(next);
  }

  function openExerciseModal(ex: Exercise | null) {
    setExEditing(ex);
    setExTitle(ex?.title || "");
    setExEn(ex?.english_name || "");
    setExSa(ex?.sanskrit_name || "");
    setExGroup(ex?.group || "standing");
    setExKind(ex?.kind || "asana");
    setExLevel(ex?.level || "beginner");
    setExIntensity(ex?.intensity || "low");
    setExTags(ex ? ex.tags.join(", ") : "standing");
    setExProps(ex ? ex.props.join(", ") : "");
    setExTechnique(ex?.technique || "");
    setExErr("");
    setExModalOpen(true);
  }

  async function handleSaveExercise(e: React.FormEvent) {
    e.preventDefault();
    setExErr("");
    const id = exEditing?.id || crypto.randomUUID();
    const exercise: Exercise = {
      id,
      title: exTitle.trim(),
      english_name: exEn.trim(),
      sanskrit_name: exSa.trim(),
      group: exGroup.trim().toLowerCase(),
      kind: exKind,
      level: exLevel,
      intensity: exIntensity,
      tags: exTags
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
      props: exProps
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
      technique: exTechnique.trim(),
    };
    try {
      const saved = await apiRequest<AtlasDetail>(exEditing ? `/asanas/${id}` : "/asanas", {
        method: exEditing ? "PUT" : "POST",
        orgId: studio.organization_id,
        body: { version: atlasVersion, exercise },
      });
      setAtlasVersion(saved.version);
      setSelectedEx(saved);
      setExModalOpen(false);
      await loadAll();
    } catch (err) {
      setExErr(err instanceof Error ? err.message : "Не удалось сохранить упражнение.");
    }
  }

  async function handleDeleteExercise(id: string) {
    try {
      await apiRequest(`/asanas/${id}`, {
        method: "DELETE",
        orgId: studio.organization_id,
        query: { version: atlasVersion },
      });
      setSelectedEx(null);
      await loadAll();
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : "Не удалось удалить упражнение.");
    }
  }

  const totalMinutes = blocks.reduce((sum, b) => sum + Number(b.minutes || 0), 0);
  const targetNum = Math.max(1, Number(targetMinutes) || 60);
  const durationPct = Math.min(100, Math.round((totalMinutes / targetNum) * 100));

  const atlasMap = new Map(atlas.map((e) => [e.id, e]));
  const filteredAtlas = atlas.filter((ex) => {
    if (atlasKind && ex.kind !== atlasKind) return false;
    if (atlasLevel && ex.level !== atlasLevel) return false;
    const q = atlasQuery.trim().toLowerCase();
    if (!q) return true;
    return [ex.title, ex.english_name, ex.sanskrit_name, ex.group, ...ex.tags].some((v) =>
      v.toLowerCase().includes(q),
    );
  });

  const pickerList = atlas.filter((ex) => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return true;
    return [ex.title, ex.english_name, ex.sanskrit_name, ex.group].some((v) => v.toLowerCase().includes(q));
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-ink">Занятия и атлас</h1>
          <p className="text-sm text-ink-muted">Конструктор последовательностей, шаблоны, проверка ограничений и база асан</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            value={mode}
            onChange={setMode}
            ariaLabel="Режим раздела"
            options={[
              { value: "plans", label: "Планы и шаблоны", count: plans.length },
              { value: "atlas", label: "Атлас асан", count: atlas.length },
            ]}
          />
          {isStaff && mode === "plans" ? (
            <Button variant="primary" size="sm" onClick={openNewPlan}>
              <Plus className="h-4 w-4" />
              Новый план
            </Button>
          ) : null}
          {isAdmin && mode === "atlas" ? (
            <Button variant="primary" size="sm" onClick={() => openExerciseModal(null)}>
              <Plus className="h-4 w-4" />
              Добавить асану
            </Button>
          ) : null}
        </div>
      </div>

      {planError ? <ErrorBanner message={planError} onRetry={loadAll} /> : null}

      {mode === "plans" ? (
        <div className={`grid gap-6 items-start ${editing ? "lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]" : ""}`}>
          {/* Plan list */}
          <section className="rounded-xl border border-line bg-surface overflow-hidden">
            {loadingPlans ? (
              <SkeletonRows count={4} />
            ) : plans.length === 0 ? (
              <EmptyState title="Планов пока нет" description="Соберите первую последовательность из атласа." />
            ) : (
              <div className="divide-y divide-line">
                {plans.map((p) => {
                  const active = editing && !isNewPlan && editing.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => openPlan(p.id)}
                      className={`flex w-full items-center justify-between gap-3 px-5 py-4 text-left cursor-pointer ${
                        active ? "bg-accent-soft/70" : "hover:bg-surface-subtle"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{p.title}</p>
                        {p.objective ? <p className="mt-1 text-xs leading-relaxed text-ink-muted">{p.objective}</p> : null}
                        <p className="mt-0.5 text-xs text-ink-subtle">
                          {p.is_template ? "Шаблон" : "План"} · v{p.version} · {formatDate(p.updated_at)}
                          {p.block_count !== undefined ? ` · Блоков: ${p.block_count}` : ""}
                        </p>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-ink-muted shrink-0">
                        {p.target_minutes} мин
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Visual class builder */}
          {editing ? (
            <section className="rounded-xl border border-line bg-surface p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-ink">
                    {isNewPlan ? "Новый план занятия" : `${editing.title} · версия ${editing.version}`}
                  </h2>
                  <p className="text-xs text-ink-subtle">
                    Суммарное время: <span className="font-mono tabular-nums text-ink">{totalMinutes}</span> /{" "}
                    <span className="font-mono tabular-nums">{targetNum}</span> мин
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isNewPlan ? (
                    <>
                      <Button size="sm" variant="secondary" onClick={handleDuplicateFromTemplate}>
                        <Copy className="h-3.5 w-3.5" />
                        Копия
                      </Button>
                      <Button size="sm" variant="secondary" onClick={handleExportPlan}>
                        <Download className="h-3.5 w-3.5" />
                        TXT
                      </Button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    aria-label="Закрыть редактор"
                    className="grid h-8 w-8 place-items-center rounded-lg text-ink-muted hover:bg-surface-subtle cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Duration bar */}
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                <div
                  className={`h-full rounded-full ${totalMinutes > targetNum ? "bg-amber-600" : "bg-accent"}`}
                  style={{ width: `${durationPct}%` }}
                />
              </div>

              {editorErr ? <ErrorBanner message={editorErr} /> : null}
              {editorMsg ? <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{editorMsg}</p> : null}

              <div className="grid sm:grid-cols-[minmax(0,1fr)_120px] gap-3">
                <Field label="Название плана">
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={!isStaff} />
                </Field>
                <Field label="Цель, мин">
                  <Input type="number" min={10} max={360} value={targetMinutes} onChange={(e) => setTargetMinutes(e.target.value)} disabled={!isStaff} />
                </Field>
              </div>
              <Field label="Цель практики">
                <Input value={objective} onChange={(e) => setObjective(e.target.value)} disabled={!isStaff} placeholder="Например, мягкое раскрытие спины и дыхание" />
              </Field>
              {isStaff ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
                    <input type="checkbox" checked={isTemplate} onChange={(e) => setIsTemplate(e.target.checked)} className="h-4 w-4 accent-[#1f4a3a]" />
                    Сохранить как шаблон
                  </label>
                  <div className="flex items-center gap-2">
                    <Select value={draftLevel} onChange={(e) => setDraftLevel(e.target.value as ExerciseLevel)} className="w-36 h-9 text-xs">
                      <option value="beginner">Начальный</option>
                      <option value="intermediate">Средний</option>
                      <option value="advanced">Продвинутый</option>
                    </Select>
                    <Button size="sm" variant="secondary" loading={draftBusy} onClick={handleGenerateDraft}>
                      <Sparkles className="h-3.5 w-3.5" />
                      Собрать черновик
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Blocks */}
              <div className="border-t border-line pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-ink-muted">Блоки последовательности ({blocks.length})</h3>
                  {isStaff ? (
                    <Button size="sm" variant="secondary" onClick={() => setPickerOpen(true)}>
                      <Plus className="h-3.5 w-3.5" />
                      Добавить из атласа
                    </Button>
                  ) : null}
                </div>

                {blocks.length === 0 ? (
                  <p className="py-6 text-center text-sm text-ink-subtle">
                    Добавьте упражнения из атласа или нажмите «Собрать черновик».
                  </p>
                ) : (
                  <div className="divide-y divide-line rounded-lg border border-line">
                    {blocks.map((block, idx) => {
                      const ex = atlasMap.get(block.exercise_id);
                      const check = checks?.find((c) => c.block_id === block.id);
                      return (
                        <div key={block.id} className="p-3 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="w-5 font-mono text-xs text-ink-subtle">{idx + 1}.</span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-ink">{ex?.title || "Упражнение"}</p>
                              <p className="text-xs text-ink-subtle">
                                {ex ? `${KIND_LABELS[ex.kind]} · ${INTENSITY_LABELS[ex.intensity]}` : ""}
                              </p>
                            </div>
                            <Input
                              type="number"
                              min={1}
                              max={120}
                              disabled={!isStaff}
                              value={block.minutes}
                              onChange={(e) =>
                                setBlocks((prev) =>
                                  prev.map((b) => (b.id === block.id ? { ...b, minutes: Number(e.target.value) || 1 } : b)),
                                )
                              }
                              className="w-20 h-9 font-mono text-xs text-right"
                            />
                            <span className="text-xs text-ink-subtle">мин</span>
                            {isStaff ? (
                              <div className="flex items-center gap-0.5">
                                <button type="button" onClick={() => moveBlock(idx, -1)} aria-label="Вверх" className="grid h-8 w-8 place-items-center rounded hover:bg-surface-subtle text-ink-muted cursor-pointer">
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button type="button" onClick={() => moveBlock(idx, 1)} aria-label="Вниз" className="grid h-8 w-8 place-items-center rounded hover:bg-surface-subtle text-ink-muted cursor-pointer">
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setBlocks((prev) => prev.filter((b) => b.id !== block.id))}
                                  aria-label="Удалить блок"
                                  className="grid h-8 w-8 place-items-center rounded hover:bg-red-50 dark:hover:bg-red-950/30 text-ink-muted hover:text-red-700 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : null}
                          </div>
                          <Input
                            value={block.note}
                            disabled={!isStaff}
                            placeholder="Подсказка преподавателя..."
                            onChange={(e) =>
                              setBlocks((prev) =>
                                prev.map((b) => (b.id === block.id ? { ...b, note: e.target.value } : b)),
                              )
                            }
                            className="h-8 text-xs"
                          />
                          {check && check.status === "blocked" ? (
                            <div className="rounded-md bg-red-50/80 dark:bg-red-950/30 px-3 py-2 text-xs text-red-800 dark:text-red-300 space-y-1.5">
                              <p>{check.reasons.join(" ")}</p>
                              {check.alternatives.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-ink-muted">Заменить на:</span>
                                  {check.alternatives.map((alt) => (
                                    <Button
                                      key={alt.id}
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => {
                                        setBlocks((prev) =>
                                          prev.map((b) => (b.id === block.id ? { ...b, exercise_id: alt.id } : b)),
                                        );
                                        setChecks(null);
                                      }}
                                    >
                                      {alt.title}
                                    </Button>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Save + Safety check */}
              {isStaff ? (
                <div className="border-t border-line pt-4 flex flex-wrap items-center justify-between gap-3">
                  <Button variant="primary" loading={saving} onClick={handleSavePlan}>
                    Сохранить план
                  </Button>
                  {!isNewPlan && students.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Select value={checkStudentId} onChange={(e) => setCheckStudentId(e.target.value)} className="w-48 h-9 text-xs">
                        {students.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.full_name}
                          </option>
                        ))}
                      </Select>
                      <Button size="sm" variant="secondary" onClick={handleSafetyCheck}>
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Проверить
                      </Button>
                      {isAdmin ? (
                        <Button size="sm" variant="secondary" onClick={handleAssign}>
                          Назначить
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : (
        /* Atlas mode */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <Input
                value={atlasQuery}
                onChange={(e) => setAtlasQuery(e.target.value)}
                placeholder="Русский, английский, санскрит, метка"
                className="pl-9"
              />
            </div>
            <Select value={atlasKind} onChange={(e) => setAtlasKind(e.target.value as "" | ExerciseKind)} className="w-40">
              <option value="">Все типы</option>
              {Object.entries(KIND_LABELS).map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </Select>
            <Select value={atlasLevel} onChange={(e) => setAtlasLevel(e.target.value as "" | ExerciseLevel)} className="w-40">
              <option value="">Любой уровень</option>
              {Object.entries(LEVEL_LABELS).map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </Select>
          </div>

          <div className={`grid gap-6 items-start ${selectedEx ? "lg:grid-cols-[minmax(0,1fr)_380px]" : ""}`}>
            <section className="rounded-xl border border-line bg-surface divide-y divide-line overflow-hidden">
              {filteredAtlas.length === 0 ? (
                <EmptyState title="Упражнений не найдено" description="Измените фильтры поиска." />
              ) : (
                filteredAtlas.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={async () => {
                      const d = await apiRequest<AtlasDetail>(`/asanas/${ex.id}`, { orgId: studio.organization_id });
                      setSelectedEx(d);
                    }}
                    className={`flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left cursor-pointer ${
                      selectedEx?.exercise.id === ex.id ? "bg-accent-soft/70" : "hover:bg-surface-subtle"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{ex.title}</p>
                      <p className="truncate text-xs text-ink-subtle">
                        {[ex.sanskrit_name, ex.english_name].filter(Boolean).join(" · ") || ex.group}
                      </p>
                    </div>
                    <span className="text-xs text-ink-muted shrink-0 whitespace-nowrap">
                      {KIND_LABELS[ex.kind]} · {LEVEL_LABELS[ex.level]} · {INTENSITY_LABELS[ex.intensity]}
                    </span>
                  </button>
                ))
              )}
            </section>

            {selectedEx ? (
              <aside className="rounded-xl border border-line bg-surface p-5 space-y-4 lg:sticky lg:top-20">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-ink">{selectedEx.exercise.title}</h2>
                    <p className="text-xs text-ink-subtle">
                      {[selectedEx.exercise.sanskrit_name, selectedEx.exercise.english_name].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedEx(null)}
                    aria-label="Закрыть карточку"
                    className="grid h-8 w-8 place-items-center rounded-lg text-ink-muted hover:bg-surface-subtle cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <p className="text-xs text-ink-muted">
                  {KIND_LABELS[selectedEx.exercise.kind]} · {LEVEL_LABELS[selectedEx.exercise.level]} ·{" "}
                  {INTENSITY_LABELS[selectedEx.exercise.intensity]} интенсивность · группа «{selectedEx.exercise.group}»
                </p>

                {selectedEx.exercise.technique ? (
                  <p className="text-sm leading-relaxed text-ink">{selectedEx.exercise.technique}</p>
                ) : null}

                <div className="text-xs text-ink-subtle space-y-1">
                  <p>Метки: {selectedEx.exercise.tags.join(", ")}</p>
                  {selectedEx.exercise.props.length > 0 ? <p>Реквизит: {selectedEx.exercise.props.join(", ")}</p> : null}
                </div>

                {selectedEx.alternatives.length > 0 ? (
                  <div className="border-t border-line pt-3 space-y-1.5">
                    <p className="text-xs font-semibold text-ink-muted">Альтернативы в группе «{selectedEx.exercise.group}»</p>
                    {selectedEx.alternatives.map((alt) => (
                      <p key={alt.id} className="text-xs text-ink">
                        {alt.title} · {INTENSITY_LABELS[alt.intensity]}
                      </p>
                    ))}
                  </div>
                ) : null}

                {isAdmin ? (
                  <div className="border-t border-line pt-3 flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => openExerciseModal(selectedEx.exercise)}>
                      Редактировать
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => handleDeleteExercise(selectedEx.exercise.id)}>
                      Удалить
                    </Button>
                  </div>
                ) : null}
              </aside>
            ) : null}
          </div>
        </div>
      )}

      {/* Atlas picker modal */}
      <Modal open={pickerOpen} title="Добавить упражнение" onClose={() => setPickerOpen(false)}>
        <div className="space-y-4">
          <Input value={pickerQuery} onChange={(e) => setPickerQuery(e.target.value)} placeholder="Поиск в атласе..." />
          <div className="divide-y divide-line rounded-lg border border-line max-h-80 overflow-y-auto">
            {pickerList.map((ex) => (
              <button
                key={ex.id}
                type="button"
                onClick={() => {
                  setBlocks((prev) => [
                    ...prev,
                    { id: crypto.randomUUID(), exercise_id: ex.id, minutes: 10, note: "" },
                  ]);
                  setPickerOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface-subtle cursor-pointer"
              >
                <span className="truncate text-sm font-medium text-ink">{ex.title}</span>
                <span className="text-xs text-ink-subtle shrink-0">{KIND_LABELS[ex.kind]} · {INTENSITY_LABELS[ex.intensity]}</span>
              </button>
            ))}
          </div>
        </div>
      </Modal>

      {/* Exercise Create/Edit Modal */}
      <Modal open={exModalOpen} title={exEditing ? "Редактирование упражнения" : "Новое упражнение"} onClose={() => setExModalOpen(false)} wide>
        <form onSubmit={handleSaveExercise} className="space-y-4">
          <Field label="Название на русском">
            <Input value={exTitle} onChange={(e) => setExTitle(e.target.value)} required />
          </Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Санскрит">
              <Input value={exSa} onChange={(e) => setExSa(e.target.value)} />
            </Field>
            <Field label="Английское название">
              <Input value={exEn} onChange={(e) => setExEn(e.target.value)} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Тип">
              <Select value={exKind} onChange={(e) => setExKind(e.target.value as ExerciseKind)}>
                {Object.entries(KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Уровень">
              <Select value={exLevel} onChange={(e) => setExLevel(e.target.value as ExerciseLevel)}>
                {Object.entries(LEVEL_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Интенсивность">
              <Select value={exIntensity} onChange={(e) => setExIntensity(e.target.value as Intensity)}>
                {Object.entries(INTENSITY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Группа (для подбора замен)">
              <Input value={exGroup} onChange={(e) => setExGroup(e.target.value)} required />
            </Field>
            <Field label="Метки через запятую">
              <Input value={exTags} onChange={(e) => setExTags(e.target.value)} required placeholder="standing, knees" />
            </Field>
          </div>
          <Field label="Реквизит через запятую">
            <Input value={exProps} onChange={(e) => setExProps(e.target.value)} placeholder="Блок, Болстер, Одеяло" />
          </Field>
          <Field label="Техника выполнения">
            <Textarea rows={4} value={exTechnique} onChange={(e) => setExTechnique(e.target.value)} />
          </Field>
          {exErr ? <ErrorBanner message={exErr} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setExModalOpen(false)}>
              Отмена
            </Button>
            <Button type="submit" variant="primary">
              Сохранить
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
