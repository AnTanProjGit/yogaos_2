import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Eye,
  EyeOff,
  FileText,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { ApiError, apiRequest, downloadBlob } from "../lib/api";
import { formatBytes, formatDateTime, isAdminRole } from "../lib/format";
import type { KnowledgeChunk, KnowledgeSource, Membership } from "../types";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  SegmentedTabs,
  SkeletonRows,
  Textarea,
} from "../components/ui";

const SOURCE_TYPE_LABELS: Record<string, string> = {
  markdown: "Markdown",
  text: "Текст",
  pdf: "PDF",
  docx: "DOCX",
  csv: "CSV",
  json: "JSON",
};

const STATUS_LABELS: Record<string, string> = {
  indexed: "В индексе",
  pending: "В обработке",
  failed: "Ошибка",
};

export function LibraryPage({
  studio,
  initialTarget,
  onClearInitialTarget,
}: {
  studio: Membership;
  initialTarget?: { sourceId: string; chunkId?: string } | null;
  onClearInitialTarget?: () => void;
}) {
  const isAdmin = isAdminRole(studio.role);
  const orgId = studio.organization_id;

  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"all" | "published" | "internal">("all");

  const [selectedId, setSelectedId] = useState<string | null>(initialTarget?.sourceId || null);
  const [detail, setDetail] = useState<KnowledgeSource | null>(null);
  const [chunks, setChunks] = useState<KnowledgeChunk[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [highlightedChunkId, setHighlightedChunkId] = useState<string | null>(
    initialTarget?.chunkId || null,
  );

  const [contextDraft, setContextDraft] = useState("");
  const [contextEditing, setContextEditing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [actionError, setActionError] = useState("");

  // Modals
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [textTitle, setTextTitle] = useState("");
  const [textType, setTextType] = useState<"markdown" | "text">("markdown");
  const [textBody, setTextBody] = useState("");
  const [textSubmitting, setTextSubmitting] = useState(false);
  const [textError, setTextError] = useState("");

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadContext, setUploadContext] = useState("");
  const [uploadSubmitting, setUploadSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const chunkRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const loadSources = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await apiRequest<KnowledgeSource[]>("/knowledge/sources", { orgId });
      setSources(list);
      setSelectedId((prev) => {
        if (initialTarget?.sourceId && list.some((s) => s.id === initialTarget.sourceId)) {
          return initialTarget.sourceId;
        }
        if (prev && list.some((s) => s.id === prev)) return prev;
        return list[0]?.id || null;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить библиотеку.");
    } finally {
      setLoading(false);
    }
  }, [orgId, initialTarget?.sourceId]);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  useEffect(() => {
    if (initialTarget?.sourceId) {
      setSelectedId(initialTarget.sourceId);
      setHighlightedChunkId(initialTarget.chunkId || null);
      onClearInitialTarget?.();
    }
  }, [initialTarget, onClearInitialTarget]);

  const loadDetail = useCallback(
    async (sourceId: string) => {
      setDetailLoading(true);
      setActionError("");
      setFeedback("");
      setContextEditing(false);
      try {
        const [src, ch] = await Promise.all([
          apiRequest<KnowledgeSource>(`/knowledge/sources/${sourceId}`, { orgId }),
          apiRequest<KnowledgeChunk[]>(`/knowledge/sources/${sourceId}/chunks`, { orgId }),
        ]);
        setDetail(src);
        setChunks(ch);
        setContextDraft(src.context || "");
      } catch (err) {
        setActionError(err instanceof ApiError ? err.message : "Не удалось открыть материал.");
      } finally {
        setDetailLoading(false);
      }
    },
    [orgId],
  );

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
      setChunks([]);
    }
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (highlightedChunkId && !detailLoading) {
      const el = chunkRefs.current[highlightedChunkId];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }, [highlightedChunkId, detailLoading, chunks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sources.filter((s) => {
      if (scope === "published" && !s.student_visible) return false;
      if (scope === "internal" && s.student_visible) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        (s.source_type || "").toLowerCase().includes(q) ||
        (s.file?.filename || "").toLowerCase().includes(q)
      );
    });
  }, [sources, query, scope]);

  const counts = useMemo(
    () => ({
      all: sources.length,
      published: sources.filter((s) => s.student_visible).length,
      internal: sources.filter((s) => !s.student_visible).length,
    }),
    [sources],
  );

  const handleTogglePublication = async () => {
    if (!detail || !isAdmin) return;
    setBusyAction("publish");
    setActionError("");
    setFeedback("");
    try {
      const updated = await apiRequest<KnowledgeSource>(
        `/knowledge/sources/${detail.id}/student-publication`,
        {
          method: "PUT",
          orgId,
          body: {
            student_visible: !detail.student_visible,
            indexed_at: detail.indexed_at,
          },
        },
      );
      setDetail((prev) => (prev ? { ...prev, student_visible: updated.student_visible } : updated));
      setSources((prev) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
      setFeedback(
        updated.student_visible
          ? "Материал опубликован в кабинете учеников."
          : "Материал скрыт от учеников и доступен только команде.",
      );
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось изменить публикацию.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleReindex = async () => {
    if (!detail || !isAdmin) return;
    setBusyAction("reindex");
    setActionError("");
    setFeedback("");
    try {
      const updated = await apiRequest<KnowledgeSource>(`/knowledge/sources/${detail.id}/index`, {
        method: "POST",
        orgId,
      });
      setSources((prev) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
      await loadDetail(detail.id);
      setFeedback("Индекс обновлён. Публикация для учеников сброшена — проверьте и включите снова при необходимости.");
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось переиндексировать материал.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveContext = async () => {
    if (!detail || !isAdmin) return;
    setBusyAction("context");
    setActionError("");
    setFeedback("");
    try {
      const updated = await apiRequest<KnowledgeSource>(`/knowledge/sources/${detail.id}/context`, {
        method: "PATCH",
        orgId,
        body: { context: contextDraft.trim() || null },
      });
      setDetail(updated);
      setSources((prev) =>
        prev.map((s) => (s.id === updated.id ? { ...s, status: updated.status, indexed_at: updated.indexed_at, student_visible: updated.student_visible } : s)),
      );
      const ch = await apiRequest<KnowledgeChunk[]>(`/knowledge/sources/${detail.id}/chunks`, { orgId });
      setChunks(ch);
      setContextEditing(false);
      setFeedback("Контекст сохранён, фрагменты обновлены.");
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось сохранить контекст.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownload = async () => {
    if (!detail?.file) return;
    setBusyAction("download");
    setActionError("");
    try {
      const blob = await apiRequest<Blob>(`/knowledge/sources/${detail.id}/file`, {
        orgId,
        output: "blob",
      });
      downloadBlob(blob, detail.file.filename);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось скачать файл.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateText = async (e: React.FormEvent) => {
    e.preventDefault();
    setTextError("");
    if (textTitle.trim().length < 2 || !textBody.trim()) {
      setTextError("Укажите название и текст материала.");
      return;
    }
    setTextSubmitting(true);
    try {
      const created = await apiRequest<KnowledgeSource>("/knowledge/sources", {
        method: "POST",
        orgId,
        body: {
          title: textTitle.trim(),
          source_type: textType,
          content: textBody.trim(),
        },
      });
      setSources((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setTextTitle("");
      setTextBody("");
      setTextModalOpen(false);
    } catch (err) {
      setTextError(err instanceof ApiError ? err.message : "Не удалось добавить материал.");
    } finally {
      setTextSubmitting(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError("");
    if (!uploadFile) {
      setUploadError("Выберите файл для загрузки.");
      return;
    }
    setUploadSubmitting(true);
    try {
      const form = new FormData();
      form.append("file", uploadFile);
      if (uploadTitle.trim()) form.append("title", uploadTitle.trim());
      if (uploadContext.trim()) form.append("context", uploadContext.trim());
      const created = await apiRequest<KnowledgeSource>("/knowledge/sources/upload", {
        method: "POST",
        orgId,
        body: form,
      });
      setSources((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setUploadFile(null);
      setUploadTitle("");
      setUploadContext("");
      setUploadModalOpen(false);
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : "Не удалось загрузить файл.");
    } finally {
      setUploadSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-ink">
            Библиотека студии
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Методички, отстройки и памятки для репетитора и одобренных ответов ученикам.
          </p>
        </div>
        {isAdmin ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => setUploadModalOpen(true)}>
              <Upload className="h-4 w-4" />
              Загрузить файл
            </Button>
            <Button variant="primary" onClick={() => setTextModalOpen(true)}>
              <Plus className="h-4 w-4" />
              Новая заметка
            </Button>
          </div>
        ) : null}
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadSources} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          value={scope}
          onChange={setScope}
          ariaLabel="Фильтр публикации"
          options={[
            { value: "all", label: "Все", count: counts.all },
            { value: "published", label: "Для учеников", count: counts.published },
            { value: "internal", label: "Только команда", count: counts.internal },
          ]}
        />
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по названию или файлу"
            className="pl-9"
          />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] items-start">
        <section className="rounded-xl border border-line bg-surface overflow-hidden">
          <div className="border-b border-line px-5 py-3 flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted">Источники</span>
            <span className="font-mono text-xs tabular-nums text-ink-subtle">{filtered.length}</span>
          </div>
          {loading ? (
            <SkeletonRows count={4} />
          ) : filtered.length === 0 ? (
            <EmptyState
              title="Материалы не найдены"
              description={
                sources.length === 0
                  ? "Добавьте первую методичку или памятку, чтобы искать по ней в репетиторе."
                  : "Попробуйте изменить запрос или фильтр публикации."
              }
            />
          ) : (
            <div className="divide-y divide-line">
              {filtered.map((src) => {
                const active = src.id === selectedId;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(src.id);
                      setHighlightedChunkId(null);
                    }}
                    className={`w-full text-left px-5 py-4 cursor-pointer transition-colors ${
                      active ? "bg-accent-soft/70" : "hover:bg-surface-subtle"
                    }`}
                  >
                    <p className={`text-sm font-semibold leading-snug ${active ? "text-accent-ink" : "text-ink"}`}>
                      {src.title}
                    </p>
                    <p className="mt-1.5 text-xs text-ink-muted flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span>{SOURCE_TYPE_LABELS[src.source_type] || src.source_type.toUpperCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span className={src.student_visible ? "text-accent-ink font-medium" : "text-ink-subtle"}>
                        {src.student_visible ? "Виден ученикам" : "Внутренний"}
                      </span>
                      {typeof src.chunk_count === "number" ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{src.chunk_count} фр.</span>
                        </>
                      ) : null}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface min-h-[420px]">
          {!selectedId ? (
            <EmptyState
              title="Выберите материал"
              description="Откройте источник слева, чтобы прочитать фрагменты, настроить доступ учеников или обновить индекс."
            />
          ) : detailLoading ? (
            <div className="p-6">
              <SkeletonRows count={5} />
            </div>
          ) : detail ? (
            <div className="divide-y divide-line">
              <div className="p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-ink-muted">
                      <span>{SOURCE_TYPE_LABELS[detail.source_type] || detail.source_type.toUpperCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          detail.status === "indexed"
                            ? "text-accent-ink font-medium"
                            : detail.status === "failed"
                              ? "text-red-700 dark:text-red-400 font-medium"
                              : "text-amber-700 dark:text-amber-400 font-medium"
                        }
                      >
                        {STATUS_LABELS[detail.status] || detail.status}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={detail.student_visible ? "text-accent-ink font-medium" : "text-ink-subtle"}>
                        {detail.student_visible ? "Опубликовано для учеников" : "Только для команды"}
                      </span>
                    </div>
                    <h2 className="mt-2 font-serif text-2xl sm:text-3xl font-semibold text-ink">
                      {detail.title}
                    </h2>
                    <p className="mt-1.5 text-xs text-ink-subtle">
                      Добавлено {formatDateTime(detail.created_at)}
                      {detail.indexed_at ? ` · Индексировано ${formatDateTime(detail.indexed_at)}` : ""}
                    </p>
                  </div>

                  {detail.file ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busyAction === "download"}
                      onClick={handleDownload}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {detail.file.filename} ({formatBytes(detail.file.size_bytes)})
                    </Button>
                  ) : null}
                </div>

                {feedback ? (
                  <div className="rounded-lg border border-line bg-accent-soft/60 px-4 py-2.5 text-xs font-medium text-accent-ink">
                    {feedback}
                  </div>
                ) : null}
                {actionError ? <ErrorBanner message={actionError} /> : null}
                {detail.processing_error ? (
                  <ErrorBanner message={detail.processing_error} />
                ) : null}

                {isAdmin ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant={detail.student_visible ? "secondary" : "primary"}
                      size="sm"
                      loading={busyAction === "publish"}
                      onClick={handleTogglePublication}
                    >
                      {detail.student_visible ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" />
                          Скрыть от учеников
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          Опубликовать для учеников
                        </>
                      )}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busyAction === "reindex"}
                      onClick={handleReindex}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Переиндексировать
                    </Button>
                    {!contextEditing ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setContextEditing(true)}
                      >
                        {detail.context ? "Изменить контекст" : "Добавить контекст"}
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {contextEditing ? (
                  <div className="rounded-lg border border-line bg-surface-subtle/60 p-4 space-y-3">
                    <Field
                      label="Пояснение / контекст для поиска"
                      hint="Например: для какой группы или уровня предназначен документ."
                    >
                      <Textarea
                        rows={3}
                        value={contextDraft}
                        onChange={(e) => setContextDraft(e.target.value)}
                        placeholder="Короткая заметка о содержании материала"
                      />
                    </Field>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyAction === "context"}
                        onClick={handleSaveContext}
                      >
                        Сохранить и переиндексировать
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setContextDraft(detail.context || "");
                          setContextEditing(false);
                        }}
                      >
                        Отмена
                      </Button>
                    </div>
                  </div>
                ) : detail.context ? (
                  <div className="text-sm text-ink-muted">
                    <span className="font-medium text-ink">Контекст: </span>
                    {detail.context}
                  </div>
                ) : null}
              </div>

              <div className="p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-ink">Фрагменты индекса</h3>
                  <span className="font-mono text-xs tabular-nums text-ink-subtle">
                    {chunks.length}
                  </span>
                </div>
                {chunks.length === 0 ? (
                  <div className="flex items-center gap-2 text-sm text-ink-muted py-4">
                    <FileText className="h-4 w-4 text-ink-subtle" />
                    Для этого файла пока нет текстовых фрагментов.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {chunks.map((chunk) => {
                      const highlighted = chunk.id === highlightedChunkId;
                      return (
                        <div
                          key={chunk.id}
                          ref={(el) => {
                            chunkRefs.current[chunk.id] = el;
                          }}
                          className={`rounded-lg border p-4 transition-colors ${
                            highlighted
                              ? "border-accent bg-accent-soft/50"
                              : "border-line bg-canvas/50"
                          }`}
                        >
                          <p className="font-mono text-[11px] tabular-nums text-ink-subtle mb-2">
                            Фрагмент #{chunk.chunk_index + 1}
                            {highlighted ? " · Цитируется в ответе" : ""}
                          </p>
                          <p className="text-sm leading-relaxed text-ink whitespace-pre-wrap">
                            {chunk.content}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </section>
      </div>

      {/* Create text source modal */}
      <Modal
        open={textModalOpen}
        title="Новая заметка в библиотеку"
        description="Текст сразу индексируется и становится доступен в поиске репетитора."
        onClose={() => setTextModalOpen(false)}
        wide
      >
        <form className="grid gap-4" onSubmit={handleCreateText}>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_160px]">
            <Field label="Название">
              <Input
                value={textTitle}
                onChange={(e) => setTextTitle(e.target.value)}
                placeholder="Например: Отстройка позы собаки мордой вниз"
                required
              />
            </Field>
            <Field label="Формат">
              <select
                value={textType}
                onChange={(e) => setTextType(e.target.value as "markdown" | "text")}
                className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink"
              >
                <option value="markdown">Markdown</option>
                <option value="text">Обычный текст</option>
              </select>
            </Field>
          </div>
          <Field label="Содержание">
            <Textarea
              rows={9}
              value={textBody}
              onChange={(e) => setTextBody(e.target.value)}
              placeholder="Ключевые ориентиры, дыхание, мягкие замены для чувствительных суставов…"
              required
            />
          </Field>
          {textError ? <ErrorBanner message={textError} /> : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setTextModalOpen(false)}>
              Отмена
            </Button>
            <Button type="submit" variant="primary" loading={textSubmitting}>
              Сохранить в библиотеку
            </Button>
          </div>
        </form>
      </Modal>

      {/* Upload file modal */}
      <Modal
        open={uploadModalOpen}
        title="Загрузить файл"
        description="Поддерживаются текстовые файлы и документы до 32 МБ (.txt, .md, .csv, .json, .pdf, .docx)."
        onClose={() => setUploadModalOpen(false)}
      >
        <form className="grid gap-4" onSubmit={handleUpload}>
          <Field label="Файл">
            <input
              type="file"
              accept=".txt,.md,.csv,.json,.pdf,.docx"
              onChange={(e) => {
                const file = e.target.files?.[0] || null;
                setUploadFile(file);
                if (file && !uploadTitle) {
                  setUploadTitle(file.name.replace(/\.[^.]+$/, ""));
                }
              }}
              className="block w-full text-sm text-ink-muted file:mr-3 file:rounded-lg file:border file:border-line file:bg-surface-subtle file:px-3 file:py-2 file:text-xs file:font-medium file:text-ink hover:file:bg-line/40 cursor-pointer"
            />
          </Field>
          <Field label="Название (необязательно)">
            <Input
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="Если оставить пустым, возьмётся имя файла"
            />
          </Field>
          <Field label="Контекст для поиска (необязательно)">
            <Textarea
              rows={2}
              value={uploadContext}
              onChange={(e) => setUploadContext(e.target.value)}
              placeholder="Короткое пояснение о назначении документа"
            />
          </Field>
          {uploadError ? <ErrorBanner message={uploadError} /> : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setUploadModalOpen(false)}>
              Отмена
            </Button>
            <Button type="submit" variant="primary" loading={uploadSubmitting}>
              Загрузить
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
