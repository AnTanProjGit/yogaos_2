export type Role = "owner" | "admin" | "teacher" | "student";
export type Intensity = "low" | "moderate" | "high";
export type ExerciseKind = "asana" | "breathing" | "meditation" | "relaxation";
export type ExerciseLevel = "beginner" | "intermediate" | "advanced";
export type ReviewLevel = "pending" | "standard" | "adapted" | "hold";

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: string;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  is_active: boolean;
}

export interface Membership {
  organization_id: string;
  name: string;
  slug: string;
  role: Role;
}

export interface StudioMember {
  id: string;
  role: Role;
  user: User;
}

export interface StudioOverview {
  active_students: number;
  total_students: number;
  upcoming_classes: number;
  class_plans: number;
  templates: number;
  atlas_count: number;
  indexed_sources: number;
  pending_payments: number;
  waitlisted_count: number;
  timezone: string;
  debt_total_minor?: number;
  collected_minor?: number;
  is_isolated_teacher?: boolean;
}

export interface Student {
  id: string;
  organization_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  anonymized_at: string | null;
  account_linked: boolean;
}

export interface Exercise {
  id: string;
  title: string;
  group: string;
  intensity: Intensity;
  tags: string[];
  kind: ExerciseKind;
  level: ExerciseLevel;
  english_name: string;
  sanskrit_name: string;
  technique: string;
  props: string[];
}

export interface AtlasPage {
  items: Exercise[];
  total: number;
  version: number;
}

export interface AtlasDetail {
  exercise: Exercise;
  alternatives: Exercise[];
  version: number;
}

export interface HealthDetails {
  conditions: string[];
  review_level: ReviewLevel;
  max_intensity: Intensity;
  blocked_tags: string[];
}

export interface HealthProfile extends HealthDetails {
  version: string;
  consent_recorded_at: string;
  consent_version: string;
  updated_at: string;
}

export interface HealthStudioRead {
  can_edit: boolean;
  profile: HealthProfile | null;
  exercises: Exercise[];
}

export interface HealthAuditEntry {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  created_at: string;
}

export interface HealthCheckResult {
  id: string;
  status: "blocked" | "no_conflict";
  reasons: string[];
  alternatives: Exercise[];
}

export interface ClassBlock {
  id: string;
  exercise_id: string;
  minutes: number;
  note: string;
}

export interface ClassPlanSummary {
  id: string;
  title: string;
  objective?: string;
  target_minutes: number;
  block_count?: number;
  is_template: boolean;
  version: number;
  updated_at: string;
}

export interface ClassPlan extends ClassPlanSummary {
  objective: string;
  blocks: ClassBlock[];
}

export interface ClassBlockCheck {
  block_id: string;
  exercise_id: string;
  status: "blocked" | "no_conflict";
  reasons: string[];
  alternatives: Exercise[];
}

export interface ClassAssignmentSummary {
  id: string;
  class_id: string;
  class_version: number;
  title: string;
  created_at: string;
}

export interface ClassAssignment extends ClassAssignmentSummary {
  plan: {
    title: string;
    objective: string;
    target_minutes: number;
    is_template: boolean;
    blocks: ClassBlock[];
  };
  exercises: Exercise[];
}

export interface ScheduleSummary {
  id: string;
  series_id: string | null;
  class_id: string;
  class_version: number;
  title: string;
  instructor_id: string | null;
  instructor_name: string;
  room: string;
  timezone: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  waitlist_enabled: boolean;
  cancelled_at: string | null;
  confirmed: number;
  waitlisted: number;
  worked_minutes?: number | null;
}

export interface ScheduleDetail extends ScheduleSummary {
  plan: {
    title: string;
    objective: string;
    target_minutes: number;
    is_template: boolean;
    blocks: ClassBlock[];
  };
  exercises: Exercise[];
}

export interface SchedulePage {
  timezone: string;
  start: string;
  end: string;
  items: ScheduleSummary[];
  has_more: boolean;
}

export interface Instructor {
  id: string;
  full_name: string;
}

export interface PaymentInfo {
  amount_minor: number;
  status: "reported" | "paid";
  updated_at: string;
}

export interface PaymentInstallment {
  id: string;
  due_date: string;
  amount_minor: number;
  status: "paid" | "pending" | "overdue";
  note?: string;
}

export interface SubscriptionPlan {
  id: string;
  organization_id: string;
  instructor_id: string | null;
  instructor_name: string;
  room: string | null;
  title: string;
  description: string;
  sessions_count: number;
  duration_days: number;
  price_minor: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CrmLead {
  id: string;
  organization_id: string;
  instructor_id: string | null;
  instructor_name: string;
  student_id: string | null;
  subscription_plan_id: string | null;
  subscription_title: string | null;
  full_name: string;
  contact: string;
  stage: "new" | "trial" | "active" | "paused";
  notes: string | null;
  next_contact_date: string | null;
  updated_at: string;
}

export interface AttendanceRow {
  booking_id: string;
  schedule_id: string;
  schedule_title: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  room: string;
  instructor_id: string | null;
  instructor_name: string;
  student_id: string;
  student_name: string;
  booking_status: "confirmed" | "waitlisted" | "cancelled";
  attendance: "present" | "absent" | null;
  requested_at: string;
  confirmed_at: string | null;
  payment_schedule: PaymentSchedule | null;
}

export interface PaymentSchedule {
  id: string;
  organization_id: string;
  student_id: string;
  student_name?: string;
  schedule_id: string | null;
  instructor_id?: string | null;
  instructor_name?: string | null;
  subscription_plan_id?: string | null;
  subscription_title?: string | null;
  title: string;
  base_amount_minor: number;
  discount_minor: number;
  discount_label: string | null;
  paid_amount_minor: number;
  net_amount_minor: number;
  debt_minor: number;
  debt_ratio: number;
  payment_status: "paid" | "partial" | "unpaid" | "reported";
  due_date: string | null;
  installments: PaymentInstallment[];
  notes: string | null;
  updated_at: string;
}

export interface FinanceTransaction {
  id: string;
  organization_id: string;
  kind: "income" | "expense";
  category: string;
  amount_minor: number;
  occurred_on: string;
  description: string;
  instructor_id: string | null;
  instructor_name: string | null;
  status: "planned" | "paid" | "cancelled";
  created_at: string;
}

export interface FinanceSummary {
  income_minor: number;
  expense_minor: number;
  profit_minor: number;
  planned_expense_minor: number;
  by_category: Record<string, number>;
}

export interface GroupPaymentSummary {
  schedule_id: string;
  total_expected_minor: number;
  total_discount_minor: number;
  total_paid_minor: number;
  total_debt_minor: number;
  paid_count: number;
  debt_count: number;
  items: PaymentSchedule[];
}

export interface BusinessSummary {
  total_expected_minor: number;
  total_discount_minor: number;
  total_paid_minor: number;
  total_debt_minor: number;
  reported_payments_count: number;
  active_students: number;
  total_students: number;
  upcoming_classes: number;
  attendance_rate: number;
  avg_fill_rate: number;
  instructors: Array<{
    id: string;
    name: string;
    classes_count: number;
    students_count: number;
    paid_minor: number;
    debt_minor: number;
  }>;
  rag: {
    total_sources: number;
    indexed_sources: number;
    student_visible_sources: number;
    total_chunks: number;
  };
}

export interface BookingEntry {
  id: string;
  student_id: string;
  student_name: string;
  status: "confirmed" | "waitlisted" | "cancelled";
  attendance: "present" | "absent" | null;
  requested_at: string;
  position: number | null;
  confirmed_at: string | null;
  payment: PaymentInfo | null;
  payment_schedule?: PaymentSchedule | null;
}

export interface KnowledgeFile {
  filename: string;
  media_type: string;
  size_bytes: number;
}

export interface KnowledgeSource {
  id: string;
  organization_id: string;
  title: string;
  source_type: string;
  status: string;
  created_at: string;
  indexed_at: string | null;
  processing_error: string | null;
  student_visible: boolean;
  chunk_count?: number;
  context?: string | null;
  file: KnowledgeFile | null;
}

export interface KnowledgeChunk {
  id: string;
  source_id: string;
  chunk_index: number;
  content: string;
}

export interface AiCitation {
  source_id: string;
  title: string;
  chunk_id: string;
  chunk_index: number;
  source_type: string;
  file_url: string | null;
  indexed_at: string | null;
}

export interface AiAskResponse {
  answer: string;
  citations: AiCitation[];
  grounded: boolean;
  generation_status: "disabled" | "generated" | "limit" | "unavailable";
}

export interface AiRequestSummary {
  id: string;
  question: string;
  created_at: string;
}

export interface AiRequestDetail extends AiRequestSummary {
  result: AiAskResponse;
}

export interface StudioConfig {
  search_backend: "keywords" | "pgvector" | "faiss";
  rag_chunk_size?: number;
  rag_chunk_overlap?: number;
  rag_top_k?: number;
  llm_provider: "none" | "ollama" | "gemini";
  llm_model: string;
  llm_endpoint?: string;
  agent: "tutor" | "summary";
  context_tokens: number;
  max_output_tokens: number;
  monthly_token_limit: number;
  teacher_health_access: boolean;
  timezone: string;
  exercises: Exercise[];
  max_bot?: MaxBotConfig;
}

export interface MaxBotConfig {
  bot_name: string;
  welcome_message: string;
  accent_color: string;
  show_reminders: boolean;
  show_group_schedule: boolean;
  show_individual_schedule: boolean;
  show_subscription_picker: boolean;
  show_payments: boolean;
  show_library_search: boolean;
  allow_self_booking: boolean;
  reminder_hours_before: number;
  payment_hint: string;
  quick_replies: string[];
}

export interface StudioSettingsResponse {
  version: number;
  config: StudioConfig;
  month: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    requests: number;
  };
}

export interface GroupBlock {
  exercise_id: string;
  title: string;
  minutes: number;
  intensity: Intensity;
}

export interface GroupMember {
  booking_id: string;
  code: string;
  needs_review: boolean;
  warnings: string[];
  proposed: GroupBlock[] | null;
  applied: boolean;
}

export interface GroupRead {
  schedule_id: string;
  title: string;
  starts_at: string;
  timezone: string;
  room: string;
  blocks: GroupBlock[];
  members: GroupMember[];
}

export interface PortalBooking {
  id: string;
  schedule_id?: string;
  title: string;
  objective?: string;
  room: string;
  instructor_name?: string;
  format?: "group" | "individual";
  timezone: string;
  starts_at: string;
  ends_at?: string;
  status: "confirmed" | "waitlisted";
  confirmed_at: string | null;
  payment: PaymentInfo | null;
}

export interface StudentAvailableSchedule {
  id: string;
  title: string;
  objective: string;
  room: string;
  instructor_name: string;
  format: "group" | "individual";
  timezone: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  confirmed: number;
  available_places: number;
  waitlisted: number;
  waitlist_enabled: boolean;
  my_booking_id: string | null;
  my_booking_status: "confirmed" | "waitlisted" | null;
  my_confirmed_at: string | null;
}

export interface StudentReminder {
  id: string;
  kind: "visit" | "payment";
  urgency: "high" | "medium" | "low";
  title: string;
  subtitle: string;
  due_at: string;
  booking_id: string | null;
  schedule_id: string | null;
  payment_schedule_id: string | null;
  amount_minor: number | null;
}

export interface StudentLibraryItem {
  id: string;
  title: string;
  source_type: string;
  excerpt: string;
  content: string;
  created_at: string;
}

export interface StudentChatReply {
  answer: string;
  quotes: Array<{
    source_id: string;
    chunk_id: string;
    title: string;
    text: string;
  }>;
}

export interface MaxStatus {
  enabled: boolean;
  linked: boolean;
  bot_url: string | null;
}

export type AppSection =
  | "today"
  | "schedule"
  | "students"
  | "classes"
  | "library"
  | "assistant"
  | "settings";
