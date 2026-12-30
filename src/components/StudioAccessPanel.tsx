import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Search, Shield, UserMinus } from "lucide-react";
import { apiRequest } from "../lib/api";
import { formatInitials, ROLE_LABELS } from "../lib/format";
import type { Role, Student, StudioMember } from "../types";
import { Button, EmptyState, ErrorBanner, Field, Input, Modal, Select, SkeletonRows } from "./ui";

interface MemberAccess extends StudioMember {
  allowed_roles: Role[];
  full_access: boolean;
  can_reset_password: boolean;
  can_revoke_access: boolean;
  student_id: string | null;
}

type MemberAction = { member: MemberAccess; type: "role" | "profile" | "password" | "revoke" };

const titles = {
  role: "Изменить роль",
  profile: "Изменить профиль участника",
  password: "Сменить пароль",
  revoke: "Отозвать доступ",
};

export function StudioAccessPanel({
  orgId,
  userId,
  students,
  onMembersChanged,
  onOwnPasswordChanged,
  onOpenTeacherStream,
}: {
  orgId: string;
  userId: string;
  students: Student[];
  onMembersChanged: () => void;
  onOwnPasswordChanged: () => void;
  onOpenTeacherStream?: (teacher: { id: string; name: string }) => void;
}) {
  const membersPath = `/organizations/${orgId}/members`;
  const [members, setMembers] = useState<MemberAccess[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<Role | "all">("all");
  const [action, setAction] = useState<MemberAction | null>(null);
  const [role, setRole] = useState<Role>("teacher");
  const [studentId, setStudentId] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [recoveryLink, setRecoveryLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadMembers = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const result = await apiRequest<MemberAccess[]>(`${membersPath}/access`, { signal });
      if (!signal?.aborted) setMembers(result);
    } catch (err) {
      if (!signal?.aborted) setLoadError(err instanceof Error ? err.message : "Не удалось загрузить доступы.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [membersPath]);

  useEffect(() => {
    const controller = new AbortController();
    void loadMembers(controller.signal);
    return () => controller.abort();
  }, [loadMembers]);

  const search = query.trim().toLocaleLowerCase();
  const shown = members.filter(({ user, role }) =>
    (roleFilter === "all" || roleFilter === role)
    && `${user.full_name} ${user.email}`.toLocaleLowerCase().includes(search),
  );
  const availableStudents = action && role === "student"
    ? students.filter((student) => student.is_active && !student.anonymized_at && (
        student.id === action.member.student_id
        || (!student.account_linked && (!student.email || student.email.toLowerCase() === action.member.user.email.toLowerCase()))
      ))
    : [];

  function open(type: MemberAction["type"], member: MemberAccess) {
    setNotice("");
    setError("");
    setRole(member.role);
    setStudentId(member.student_id || "");
    setFullName(member.user.full_name);
    setEmail(member.user.email);
    setPassword("");
    setConfirmation("");
    setRecoveryLink("");
    setCopied(false);
    setAction({ member, type });
  }

  function close() {
    setPassword("");
    setConfirmation("");
    setRecoveryLink("");
    setAction(null);
  }

  async function createRecoveryLink() {
    if (!action || saving) return;
    setSaving(true);
    setError("");
    setCopied(false);
    try {
      const link = await apiRequest<{ url: string }>(
        `${membersPath}/${action.member.id}/recovery-link`, { method: "POST" },
      );
      setRecoveryLink(link.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать ссылку.");
    } finally {
      setSaving(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!action || saving) return;
    if (action.type === "password" && password !== confirmation) {
      setError("Пароли не совпадают.");
      return;
    }
    const { type, member } = action;
    const path = `${membersPath}/${member.id}`;
    setSaving(true);
    setError("");
    try {
      if (type === "role") {
        await apiRequest(`${path}/role`, {
          method: "PATCH",
          body: { role, student_id: role === "student" ? studentId || null : null },
        });
        setNotice(`Роль обновлена для ${member.user.email}.`);
      } else if (type === "profile") {
        await apiRequest(`${path}/profile`, {
          method: "PATCH", body: { full_name: fullName.trim(), email: email.trim() },
        });
        setNotice(`Профиль для ${email.trim()} обновлён.`);
      } else if (type === "password") {
        await apiRequest(`${path}/password`, { method: "PUT", body: { password } });
        close();
        if (member.user.id === userId) {
          onOwnPasswordChanged();
          return;
        }
        setNotice(`Пароль для ${member.user.email} изменён. Прежние сеансы завершены.`);
      } else {
        await apiRequest(path, { method: "DELETE" });
        setNotice(`Доступ к студии для ${member.user.email} отозван.`);
      }
      close();
      if (type !== "password") {
        onMembersChanged();
        await loadMembers();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить изменения.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-6">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
          <Shield aria-hidden="true" className="h-4 w-4 text-accent-ink" />
          Управление доступом
        </h2>
        <p className="text-sm text-ink-muted">Роли и доступ действуют в выбранной студии. Пароль применяется ко всей учётной записи.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-subtle" />
          <Input aria-label="Поиск участников" placeholder="Имя или email" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
        <Select aria-label="Фильтр по роли" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as Role | "all")}>
          <option value="all">Все роли</option>
          {Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </div>
      {notice ? <p role="status" className="rounded-lg bg-accent-soft px-4 py-3 text-sm text-accent-ink">{notice}</p> : null}
      {loadError ? <ErrorBanner message={loadError} onRetry={() => void loadMembers()} /> : loading ? (
        <SkeletonRows count={4} />
      ) : shown.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {shown.map((member) => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-ink">
                  {formatInitials(member.user.full_name)}
                </span>
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-ink">
                    {member.user.full_name}{member.user.id === userId ? " (вы)" : ""}
                  </p>
                  <p className="break-all text-xs text-ink-muted">
                    {member.user.email} · {ROLE_LABELS[member.role]}{member.full_access ? " · Полный доступ" : ""}{!member.user.is_active ? " · Неактивен" : ""}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onOpenTeacherStream && member.user.is_active && member.user.id !== userId && (member.role === "teacher" || member.role === "owner") ? (
                  <Button size="sm" onClick={() => onOpenTeacherStream({ id: member.user.id, name: member.user.full_name })}>Открыть поток</Button>
                ) : null}
                {member.allowed_roles.length ? (
                  <Button size="sm" onClick={() => open("role", member)}>Роль</Button>
                ) : null}
                {member.can_reset_password ? (
                  <>
                    <Button size="sm" onClick={() => open("profile", member)}>Профиль</Button>
                    <Button size="sm" onClick={() => open("password", member)}>
                      <KeyRound aria-hidden="true" className="h-3.5 w-3.5" /> Пароль
                    </Button>
                  </>
                ) : null}
                {member.can_revoke_access ? (
                  <Button size="sm" variant="ghost" onClick={() => open("revoke", member)}>
                    <UserMinus aria-hidden="true" className="h-3.5 w-3.5" /> Отозвать
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : <EmptyState title="Участники не найдены" description="Проверьте запрос и фильтр роли." />}
      {action ? (
        <Modal open title={titles[action.type]} onClose={() => { if (!saving) close(); }}>
          <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
            <p className="break-words text-sm text-ink-muted">{action.member.user.full_name} · {action.member.user.email}</p>
            {action.type === "role" ? (
              <>
                <Field label="Роль в студии">
                  <Select value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={saving}>
                    {action.member.allowed_roles.map((value) => <option key={value} value={value}>{ROLE_LABELS[value]}</option>)}
                  </Select>
                </Field>
                {role === "student" ? (
                  <Field label="Карточка ученика" hint={availableStudents.length ? undefined : "Создайте активную карточку с этим email в разделе «Ученики»."}>
                    <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} required disabled={saving}>
                      <option value="">Выберите карточку</option>
                      {availableStudents.map((student) => <option key={student.id} value={student.id}>{student.full_name}</option>)}
                    </Select>
                  </Field>
                ) : null}
              </>
            ) : action.type === "profile" ? (
              <>
                <Field label="Имя и фамилия">
                  <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required minLength={2} maxLength={200} disabled={saving} />
                </Field>
                {action.member.user.id !== userId ? (
                  <Field label="Email для входа" hint="После смены email задайте новый пароль или создайте ссылку восстановления.">
                    <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} disabled={saving} />
                  </Field>
                ) : null}
              </>
            ) : action.type === "password" ? (
              <>
                <Field label="Новый пароль" hint="Не менее 8 символов. После смены пароля потребуется войти заново.">
                  <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} maxLength={128} disabled={saving} />
                </Field>
                <Field label="Повторите пароль">
                  <Input type="password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required minLength={8} maxLength={128} disabled={saving} />
                </Field>
                <div className="space-y-2 border-t border-line pt-3">
                  <Button size="sm" onClick={() => void createRecoveryLink()} disabled={saving}>
                    Создать ссылку восстановления
                  </Button>
                  {recoveryLink ? (
                    <>
                      <Field label="Ссылка на один час" hint="Передайте её только этому участнику. Он задаст пароль сам.">
                        <Input value={recoveryLink} readOnly onFocus={(e) => e.target.select()} />
                      </Field>
                      <Button size="sm" onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(recoveryLink);
                          setCopied(true);
                        } catch {
                          setError("Выделите ссылку и скопируйте её вручную.");
                        }
                      }}>{copied ? "Ссылка скопирована" : "Скопировать ссылку"}</Button>
                    </>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="text-sm text-ink">Участник потеряет доступ к этой студии. Его учётная запись и данные студии сохранятся.</p>
            )}
            {error ? <ErrorBanner message={error} /> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={close} disabled={saving}>Отмена</Button>
              <Button type="submit" variant={action.type === "revoke" ? "danger" : "primary"} loading={saving}>
                {action.type === "revoke" ? "Отозвать доступ" : "Сохранить"}
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}
    </section>
  );
}
