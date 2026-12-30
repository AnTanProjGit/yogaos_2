const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000/api/v1";

export type Organization = { id: string; name: string; slug: string; created_at: string };
export type Student = { id: string; organization_id: string; full_name: string; email?: string | null; phone?: string | null; notes?: string | null; is_active: boolean; created_at: string };
export type KnowledgeSource = { id: string; organization_id: string; title: string; source_type: string; status: string; created_at: string; indexed_at?: string | null };

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers ?? {}) },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.detail ?? "Не удалось выполнить запрос");
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export function login(email: string, password: string) {
  return request<{ access_token: string }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export function register(email: string, password: string, full_name: string) {
  return request<{ access_token: string }>("/auth/register", { method: "POST", body: JSON.stringify({ email, password, full_name }) });
}

export function createOrganization(token: string, name: string, slug: string) {
  return request<Organization>("/organizations", { method: "POST", body: JSON.stringify({ name, slug }) }, token);
}

export function listStudents(token: string, organizationId: string) {
  return request<Student[]>(`/students?organization_id=${organizationId}`, {}, token);
}

export function createStudent(token: string, organizationId: string, payload: { full_name: string; email?: string; notes?: string }) {
  return request<Student>(`/students?organization_id=${organizationId}`, { method: "POST", body: JSON.stringify(payload) }, token);
}

export function listSources(token: string, organizationId: string) {
  return request<KnowledgeSource[]>(`/knowledge/sources?organization_id=${organizationId}`, {}, token);
}

export function createSource(token: string, organizationId: string, payload: { title: string; content: string; source_type: "markdown" | "text" }) {
  return request<KnowledgeSource>(`/knowledge/sources?organization_id=${organizationId}`, { method: "POST", body: JSON.stringify(payload) }, token);
}

export function indexSource(token: string, organizationId: string, sourceId: string) {
  return request<KnowledgeSource>(`/knowledge/sources/${sourceId}/index?organization_id=${organizationId}`, { method: "POST" }, token);
}
