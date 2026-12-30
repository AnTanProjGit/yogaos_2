import React, { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Plus, Trash2 } from "lucide-react";
import { apiRequest } from "../lib/api";
import { formatDate, formatRubles } from "../lib/format";
import type { PaymentInstallment, PaymentSchedule } from "../types";
import { Button, ErrorBanner, Field, Input, Modal, Textarea } from "./ui";

export function getPaymentVisual(ps: PaymentSchedule | null | undefined): {
  label: string;
  colorClass: string;
  ringClass: string;
  kind: "paid" | "low" | "mid" | "high" | "none";
} {
  if (!ps) {
    return {
      label: "Не задан",
      colorClass: "text-ink-subtle",
      ringClass: "hover:bg-surface-subtle",
      kind: "none",
    };
  }
  if (ps.debt_minor === 0 && ps.net_amount_minor > 0) {
    return {
      label: "Оплачено",
      colorClass: "text-emerald-600 dark:text-emerald-400",
      ringClass: "hover:bg-emerald-50 dark:hover:bg-emerald-950/40",
      kind: "paid",
    };
  }
  if (ps.debt_ratio <= 0.35) {
    return {
      label: `Долг ${formatRubles(ps.debt_minor)}`,
      colorClass: "text-yellow-600 dark:text-yellow-400",
      ringClass: "hover:bg-yellow-50 dark:hover:bg-yellow-950/40",
      kind: "low",
    };
  }
  if (ps.debt_ratio <= 0.7) {
    return {
      label: `Долг ${formatRubles(ps.debt_minor)}`,
      colorClass: "text-orange-600 dark:text-orange-400",
      ringClass: "hover:bg-orange-50 dark:hover:bg-orange-950/40",
      kind: "mid",
    };
  }
  return {
    label: `Долг ${formatRubles(ps.debt_minor)}`,
    colorClass: "text-red-600 dark:text-red-400",
    ringClass: "hover:bg-red-50 dark:hover:bg-red-950/40",
    kind: "high",
  };
}

export function PaymentStatusButton({
  schedule,
  onClick,
  showLabel = false,
}: {
  schedule: PaymentSchedule | null | undefined;
  onClick: () => void;
  showLabel?: boolean;
}) {
  const visual = getPaymentVisual(schedule);
  const Icon =
    visual.kind === "paid"
      ? CheckCircle2
      : visual.kind === "none"
        ? Clock
        : AlertCircle;

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${visual.label} — открыть график платежей`}
      aria-label={`Статус оплаты: ${visual.label}`}
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium cursor-pointer transition-colors ${visual.colorClass} ${visual.ringClass}`}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {showLabel ? <span className="font-mono tabular-nums">{visual.label}</span> : null}
    </button>
  );
}

export function PaymentScheduleModal({
  open,
  schedule,
  orgId,
  canEdit,
  onClose,
  onSaved,
}: {
  open: boolean;
  schedule: PaymentSchedule | null;
  orgId: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved?: (updated: PaymentSchedule) => void;
}) {
  const [title, setTitle] = useState("");
  const [baseRub, setBaseRub] = useState("0");
  const [discountRub, setDiscountRub] = useState("0");
  const [discountLabel, setDiscountLabel] = useState("");
  const [paidRub, setPaidRub] = useState("0");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [installments, setInstallments] = useState<PaymentInstallment[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!schedule) return;
    setTitle(schedule.title);
    setBaseRub(String(schedule.base_amount_minor / 100));
    setDiscountRub(String(schedule.discount_minor / 100));
    setDiscountLabel(schedule.discount_label || "");
    setPaidRub(String(schedule.paid_amount_minor / 100));
    setDueDate(schedule.due_date ? schedule.due_date.slice(0, 10) : "");
    setNotes(schedule.notes || "");
    setInstallments(schedule.installments || []);
    setError("");
  }, [schedule, open]);

  if (!schedule) return null;

  const baseMinor = Math.max(0, Math.round((Number(baseRub.replace(",", ".")) || 0) * 100));
  const discountMinor = Math.min(
    baseMinor,
    Math.max(0, Math.round((Number(discountRub.replace(",", ".")) || 0) * 100)),
  );
  const paidMinor = Math.max(0, Math.round((Number(paidRub.replace(",", ".")) || 0) * 100));
  const netMinor = Math.max(0, baseMinor - discountMinor);
  const debtMinor = Math.max(0, netMinor - paidMinor);

  const previewVisual = getPaymentVisual({
    ...schedule,
    base_amount_minor: baseMinor,
    discount_minor: discountMinor,
    paid_amount_minor: paidMinor,
    net_amount_minor: netMinor,
    debt_minor: debtMinor,
    debt_ratio: netMinor > 0 ? Math.min(1, debtMinor / netMinor) : 0,
  });

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!schedule || !canEdit) return;
    setSaving(true);
    setError("");
    try {
      const updated = await apiRequest<PaymentSchedule>(`/payment-schedules/${schedule.id}`, {
        method: "PUT",
        orgId,
        body: {
          title: title.trim() || schedule.title,
          base_amount_minor: baseMinor,
          discount_minor: discountMinor,
          discount_label: discountLabel.trim() || null,
          paid_amount_minor: paidMinor,
          due_date: dueDate ? new Date(`${dueDate}T12:00:00Z`).toISOString() : null,
          installments,
          notes: notes.trim() || null,
        },
      });
      onSaved?.(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить график платежей.");
    } finally {
      setSaving(false);
    }
  }

  function addInstallment() {
    setInstallments((prev) => [
      ...prev,
      {
        id: `inst-${Date.now()}`,
        due_date: new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10),
        amount_minor: debtMinor > 0 ? debtMinor : 140000,
        status: "pending",
        note: "",
      },
    ]);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title="График платежей"
      description={`${schedule.student_name || "Ученик"} · ${schedule.title}`}
    >
      <form onSubmit={handleSave} className="space-y-5">
        {/* Summary bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line rounded-lg border border-line bg-canvas/50">
          <div className="p-3">
            <p className="text-[11px] text-ink-subtle">К оплате</p>
            <p className="font-mono text-sm font-semibold tabular-nums text-ink">{formatRubles(netMinor)}</p>
          </div>
          <div className="p-3">
            <p className="text-[11px] text-ink-subtle">Скидка</p>
            <p className="font-mono text-sm font-semibold tabular-nums text-accent-ink">{formatRubles(discountMinor)}</p>
          </div>
          <div className="p-3">
            <p className="text-[11px] text-ink-subtle">Оплачено</p>
            <p className="font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{formatRubles(paidMinor)}</p>
          </div>
          <div className="p-3">
            <p className="text-[11px] text-ink-subtle">Задолженность</p>
            <p className={`font-mono text-sm font-semibold tabular-nums ${previewVisual.colorClass}`}>
              {formatRubles(debtMinor)}
            </p>
          </div>
        </div>

        {canEdit ? (
          <>
            <Field label="Название абонемента / периода">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
            </Field>
            <div className="grid sm:grid-cols-3 gap-4">
              <Field label="Сумма без скидки, ₽">
                <Input type="number" min={0} step="1" value={baseRub} onChange={(e) => setBaseRub(e.target.value)} className="font-mono tabular-nums" />
              </Field>
              <Field label="Скидка, ₽">
                <Input type="number" min={0} step="1" value={discountRub} onChange={(e) => setDiscountRub(e.target.value)} className="font-mono tabular-nums" />
              </Field>
              <Field label="Уже оплачено, ₽">
                <Input type="number" min={0} step="1" value={paidRub} onChange={(e) => setPaidRub(e.target.value)} className="font-mono tabular-nums" />
              </Field>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Причина скидки">
                <Input value={discountLabel} onChange={(e) => setDiscountLabel(e.target.value)} placeholder="Например: Постоянный ученик 10%" />
              </Field>
              <Field label="Срок погашения">
                <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </div>
          </>
        ) : (
          <div className="space-y-1.5 text-sm text-ink-muted">
            {schedule.discount_label ? (
              <p>
                <span className="font-medium text-ink">Скидка:</span> {schedule.discount_label} ({formatRubles(schedule.discount_minor)})
              </p>
            ) : null}
            {schedule.due_date ? (
              <p>
                <span className="font-medium text-ink">Ближайший срок:</span> {formatDate(schedule.due_date, { day: "numeric", month: "long", year: "numeric" })}
              </p>
            ) : null}
          </div>
        )}

        {/* Installments */}
        <div className="space-y-2.5 border-t border-line pt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-ink-muted">Этапы оплаты</h3>
            {canEdit ? (
              <Button size="sm" variant="ghost" onClick={addInstallment}>
                <Plus className="h-3.5 w-3.5" />
                Добавить этап
              </Button>
            ) : null}
          </div>
          {installments.length === 0 ? (
            <p className="text-xs text-ink-subtle">Отдельные этапы оплаты не заданы.</p>
          ) : (
            <div className="divide-y divide-line rounded-lg border border-line">
              {installments.map((inst, idx) => (
                <div key={inst.id} className="p-3 flex flex-wrap items-center gap-2.5 text-xs">
                  {canEdit ? (
                    <>
                      <Input
                        type="date"
                        value={String(inst.due_date || "").slice(0, 10)}
                        onChange={(e) =>
                          setInstallments((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, due_date: e.target.value } : x)),
                          )
                        }
                        className="w-[140px] h-8 text-xs font-mono"
                      />
                      <Input
                        type="number"
                        min={0}
                        value={String(inst.amount_minor / 100)}
                        onChange={(e) =>
                          setInstallments((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, amount_minor: Math.max(0, Math.round((Number(e.target.value) || 0) * 100)) } : x,
                            ),
                          )
                        }
                        className="w-[100px] h-8 text-xs font-mono tabular-nums"
                      />
                      <select
                        value={inst.status}
                        onChange={(e) =>
                          setInstallments((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, status: e.target.value as PaymentInstallment["status"] } : x,
                            ),
                          )
                        }
                        className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-ink"
                      >
                        <option value="paid">Оплачен</option>
                        <option value="pending">Ожидается</option>
                        <option value="overdue">Просрочен</option>
                      </select>
                      <Input
                        value={inst.note || ""}
                        onChange={(e) =>
                          setInstallments((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, note: e.target.value } : x)),
                          )
                        }
                        placeholder="Заметка"
                        className="flex-1 min-w-[120px] h-8 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setInstallments((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Удалить этап"
                        className="p-1 text-ink-subtle hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="font-mono tabular-nums text-ink-muted w-[96px]">
                        {formatDate(inst.due_date)}
                      </span>
                      <span className="font-mono tabular-nums font-medium text-ink">
                        {formatRubles(inst.amount_minor)}
                      </span>
                      <span
                        className={
                          inst.status === "paid"
                            ? "text-emerald-600 dark:text-emerald-400 font-medium"
                            : inst.status === "overdue"
                              ? "text-red-600 dark:text-red-400 font-medium"
                              : "text-yellow-600 dark:text-yellow-400 font-medium"
                        }
                      >
                        {inst.status === "paid" ? "Оплачен" : inst.status === "overdue" ? "Просрочен" : "Ожидается"}
                      </span>
                      {inst.note ? <span className="text-ink-subtle">· {inst.note}</span> : null}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Notes */}
        <div className="border-t border-line pt-4">
          {canEdit ? (
            <Field label="Заметки по оплате">
              <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Договорённости, рассрочка, комментарий администратора" />
            </Field>
          ) : (
            <div className="space-y-1 text-sm">
              <p className="text-xs font-semibold text-ink-muted">Заметки</p>
              <p className="text-ink-muted">{schedule.notes || "Заметок нет."}</p>
            </div>
          )}
        </div>

        {error ? <ErrorBanner message={error} /> : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            {canEdit ? "Отмена" : "Закрыть"}
          </Button>
          {canEdit ? (
            <Button type="submit" variant="primary" loading={saving}>
              Сохранить график
            </Button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}
