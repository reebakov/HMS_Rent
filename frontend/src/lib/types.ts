// Типы ответов API (зеркало pydantic-схем из backend/app/schemas)

export type Tier = 'weak' | 'medium' | 'powerful' | 'vm'
export type ComputerStatus = 'available' | 'booked' | 'cleaning' | 'in_use' | 'maintenance' | 'retired' | 'unknown'
export type BookingStatus = 'active' | 'returned' | 'cancelled'
export type UserRole = 'user' | 'executor' | 'admin' // исполнитель видит раздел «Исполнитель», админ — всё

export interface User {
  id: number
  username: string
  display_name: string
  email: string | null
  avatar_url: string | null
  auth_source: 'bouncer' | 'microsoft' | 'local' | 'dev'
  role: UserRole
  department_id: number | null
}

export interface Session {
  user: User
  view_as_by?: { id: number; display_name: string } | null // режим просмотра: user — чьими глазами смотрит этот администратор
  app_name: string
  app_subtitle: string
  insight_mode: 'mock' | 'live'
  catalog_refresh_sec: number
}

export interface AuthConfig {
  app_name: string
  bouncer_enabled: boolean
  local_enabled: boolean
  dev_enabled: boolean
}

export interface Ref {
  id: number
  name: string
}

export interface UserShort {
  id: number
  username: string
  display_name: string
}

export interface Computer {
  id: number
  name: string
  hostname: string | null
  insight_key: string | null
  is_virtual: boolean
  tier: Tier
  power_score: number | null // рейтинг мощности 0–100; нет у ВМ и у ПК с неопознанным железом
  cpu: string | null
  cpu_cores: number | null
  ram_gb: number | null
  storage: string | null
  storage_gb: number | null
  gpu: string | null
  os: string | null
  location: string | null
  status: ComputerStatus
  insight_status: string | null
  department: Ref | null
  synced_at: string | null
}

export interface ComputerDetail extends Computer {
  serial_number: string | null
  ip_address: string | null
  note: string | null
  attributes: Record<string, string>
  fits: number[] // id румов и технологий, под которые ПК подходит по железу
}

export interface TierSummary {
  tier: Tier
  available: number
  total: number
  min_score: number | null // диапазон рейтинга свободных ПК категории
  max_score: number | null
}

export interface CpuOption {
  name: string
  available: number // свободных ПК с этим процессором
}

export interface Department {
  id: number
  name: string
  code: string | null
  head_name: string | null
  is_active: boolean
}

export interface ComputerShort {
  id: number
  name: string
  tier: Tier
  is_virtual: boolean
  cpu: string | null
  ram_gb: number | null
  storage: string | null
  gpu: string | null
}

export interface Booking {
  id: number
  order_number: number
  status: BookingStatus
  computer: ComputerShort
  department: Ref
  user: UserShort
  requester_name: string
  requester_nick: string
  comment: string | null
  os_label: string | null // ОС, которую поставит исполнитель
  booked_at: string
  expected_return_at: string | null
  requested_return_at: string | null // срок из заявки админу, пока она ждёт решения
  returned_at: string | null
  returned_by: UserShort | null
  return_comment: string | null
  // данные для подключения вносит исполнитель; до этого всё пусто
  connection_host: string | null
  connection_ip: string | null
  connection_method: ConnectionMethod | null
  connection_login: string | null
  prepared_at: string | null
}

export type ConnectionMethod = 'RDP' | 'VNC'

/** Заказ в разделе «Исполнитель»: заказчику имя исполнителя не показывается */
/** ПК, выданный отделу мимо портала (в Insight «Используется», «Команда-получатель» — отдел): брони нет, только просмотр */
export interface ExternalRental {
  computer: ComputerShort
  department: { id: number; name: string }
  usage_until: string | null
  ip_address: string | null
}

export interface ExecutorOrder extends Booking {
  prepared_by: UserShort | null
  insight_ip: string | null // IPv4 ПК из Insight, если записан: подставляется в форму результата
  // заявка Service Desk «подготовить ПК» по заказу (ссылка — для сотрудника поддержки в Jira)
  request_key: string | null
  request_url: string | null
  request_status: string | null
  request_error: string | null
  request_done: boolean // задача в Jira закрыта: у неподготовленного заказа — сигнал внести данные подключения
}

/** Проблема по заказу: заявка «Сообщить о проблеме» от заказчика и её задача в Jira */
export interface ExecutorProblem {
  id: number
  issue_key: string | null
  issue_url: string | null
  status: string | null // статус Jira как есть
  status_category: string | null
  error: string | null // задача в Jira не создалась
  message: string
  created_at: string
  reporter: UserShort
  department: { id: number; name: string } | null
  order_number: number | null // у ПК, выданного вне портала, номера заказа нет
  target_name: string
  is_vm: boolean
  booking_id: number | null // у ПК — заказ со страницей исполнителя
}

/** Норматив открытой задачи исполнителя: потрачено рабочего времени (без заморозки), состояние, взята ли */
export interface NormInfo {
  issue_key: string
  spent_seconds: number
  limit_seconds: number | null // у вида задачи может не быть норматива выполнения
  limit_name: string | null
  state: 'ok' | 'warning' | 'overdue'
  frozen: boolean
  taken: boolean
  not_taken_late: boolean
}

/** Свободный ПК, на который можно заменить неисправный в заказе */
export interface Replacement {
  id: number
  name: string
  tier: Tier
  cpu: string | null
  ram_gb: number | null
  storage: string | null
  gpu: string | null
  pool_name: string | null
}

/** ПК на диагностике: выведен из пула как неисправный; после ремонта исполнитель возвращает его в прежний пул */
export interface ExecutorDiagnostic {
  id: number
  computer: Pick<Computer, 'id' | 'name' | 'tier' | 'is_virtual' | 'cpu' | 'ram_gb' | 'storage' | 'gpu'>
  pool_name: string | null
  comment: string
  created_at: string
  issue_key: string | null
  issue_url: string | null
  status: string | null
  error: string | null
  request_done: boolean
}

/** ВМ на проверке у исполнителя: что проверять и задача в Jira (поля request_* те же, что у заказа ПК) */
export interface ExecutorVm {
  id: number
  order_number: number
  name: string
  cpu: number
  ram_gb: number
  disk_gb: number
  os_label: string | null
  status: VmStatus
  ip_address: string | null
  connection_login: string
  connection_method: string | null
  power_state: string | null
  department: { id: number; name: string }
  user: UserShort
  requester_name: string
  requester_nick: string
  comment: string | null
  expected_return_at: string | null
  created_at: string
  request_key: string | null
  request_url: string | null
  request_status: string | null
  request_error: string | null
  request_done: boolean
}

export interface ExecutorVmReject {
  reason: string
  comment: string
}

/** Переход задачи Jira из её текущего статуса (кнопка «Сменить статус» в «Проблемах по заказам») */
export interface ProblemTransition {
  id: string
  name: string
  to_status: string
  closes: boolean // ведёт в закрытый статус
}

export interface ExecutorReject {
  reason: string
  comment: string
}

export interface ExecutorResult {
  host: string
  ip: string
  method: ConnectionMethod
}

/** Заказ на сборку ПК у исполнителя: что собрать, для кого и задача в Jira (поля request_* те же, что у заказа ПК) */
export interface ExecutorBuild {
  id: number
  order_number: number
  configuration: string
  os_label: string | null
  department: { id: number; name: string }
  user: UserShort
  requester_nick: string
  comment: string | null
  expected_return_at: string | null
  wanted_by: string | null
  created_at: string
  request_key: string | null
  request_url: string | null
  request_status: string | null
  request_error: string | null
  request_done: boolean
}

/** Выдача собранного ПК: имя из портала, пул и данные подключения */
export interface ExecutorBuildIssue extends ExecutorResult {
  computer_name: string
  pool_id: number
}

interface BookingFields {
  department_id: number
  requester_nick: string
  comment?: string
  expected_return_at: string
  os_label?: string
}

export interface BookingCreate extends BookingFields {
  computer_id: number
}

/** Бронь нескольких ПК с общими полями (POST /bookings/batch) */
export interface BookingBatchCreate extends BookingFields {
  computer_ids: number[]
}

export interface BookingFailure {
  computer_id: number
  name: string | null
  reason: string
}

export interface BookingBatchOut {
  created: Booking[]
  failed: BookingFailure[]
}

/** Что можно выбрать при заказе физического ПК (Админка → «Настройки») */
export interface OrderOptions {
  os: string[]
  builds: string[]
  build_wanted_min: string // самый ранний желаемый срок сборки: норматив 3 рабочих дня
}

/** Сборка по запросу: типовая сборка или своя конфигурация — одно из двух */
export interface BuildCreate {
  build?: string
  custom?: string
  os_label: string
  department_id: number
  requester_nick: string
  expected_return_at: string
  wanted_by?: string
  comment?: string
}

export interface BookingExtend {
  expected_return_at: string
  comment?: string
}

// ---------- Админка ----------

export interface SyncRun {
  id: number
  started_at: string
  finished_at: string | null
  status: 'running' | 'success' | 'failed'
  mode: 'mock' | 'live'
  total: number
  created: number
  updated: number
  archived: number
  error: string | null
}

export interface TierStat {
  tier: Tier
  total: number
  available: number
  booked: number
}

export interface Stats {
  total: number
  by_status: Partial<Record<ComputerStatus, number>>
  by_tier: TierStat[]
  in_pools: number
  active_bookings: number
  departments_using: number
  overdue: number
  issues: number
  last_sync: SyncRun | null
}

export interface IdleServer {
  id: number
  name: string
  idle_days: number
  idle_since: string
}

export interface IdleServers {
  count: number
  average_days: number
  items: IdleServer[]
}

export interface ClusterCapacity {
  ok: boolean
  error: string | null
  cpu_total_ghz: number
  cpu_free_ghz: number
  ram_total_gb: number
  ram_free_gb: number
  storage_total_gb: number
  storage_free_gb: number
}

export interface VmNumbers {
  ok: boolean
  error: string | null
  free: number
  low: boolean // номеров мало или нет совсем
}

export interface InventoryRow extends Computer {
  serial_number: string | null
  is_archived: boolean
  tier_override: Tier | null
  note: string | null
  writeback_error: string | null
  usage_until: string | null
  order_number: number | null
  pool: PoolShort | null
  booking: {
    id: number
    requester_name: string
    requester_nick: string
    booked_at: string
    expected_return_at: string | null
    user: UserShort
  } | null
  issues: string[]
}

export interface DepartmentUsage {
  department_id: number
  name: string
  code: string | null
  head_name: string | null
  is_active: boolean
  active: number
  by_tier: Partial<Record<Tier, number>>
  total_bookings: number
  last_booked_at: string | null
}

export interface AssetEvent {
  id: number
  computer: Ref
  booking_id: number | null
  event_type: string
  from_status: string | null
  to_status: string | null
  message: string
  actor: UserShort | null
  created_at: string
}

export interface EventPage {
  items: AssetEvent[]
  total: number
}

export interface ComputerHistory {
  computer: InventoryRow
  attributes: Record<string, string>
  bookings: Booking[]
  events: AssetEvent[]
}

export interface SyncInfo {
  mode: 'mock' | 'live'
  jira_url: string
  interval_sec: number
  writeback: boolean
  runs: SyncRun[]
}

export interface PoolShort {
  id: number
  name: string
  is_published: boolean
}

export interface Pool extends PoolShort {
  description: string | null
  departments: Ref[]
  total: number
  available: number
  booked: number
}

export interface InventoryPage {
  items: InventoryRow[]
  total: number
}

export interface PoolAssignResult {
  updated: number
  not_found: string[]
}

// ---------- Виртуалки ----------

export type VmStatus = 'queued' | 'creating' | 'checking' | 'ready' | 'failed' | 'deleting' | 'deleted'

export interface Vm {
  id: number
  order_number: number
  name: string
  cpu: number
  ram_gb: number
  disk_gb: number
  template_key: string | null
  os_label: string | null
  status: VmStatus
  error: string | null
  department: Ref
  user: UserShort
  requester_name: string
  requester_nick: string
  comment: string | null
  expected_return_at: string | null
  requested_return_at: string | null // срок из заявки админу, пока она ждёт решения
  ip_address: string | null
  connection_login: string
  connection_method: ConnectionMethod | null // способ подключения по ОС; пусто, если ОС неизвестна
  power_state: string | null
  created_at: string
  ready_at: string | null
  released_at: string | null
  deleted_at: string | null
}

export interface VmOptions {
  enabled: boolean
  reason: string | null
  template: string
  min_cpu: number
  max_cpu: number
  min_ram_gb: number
  max_ram_gb: number
  min_disk_gb: number
  max_disk_gb: number
  max_per_user: number
  used_by_me: number
  templates: VmTemplateOption[]
  sizes: VmSize[] // готовые размеры, которые укладываются в лимиты
}

/** Готовый размер ВМ: ядра, память и диск разом */
export interface VmSize {
  label: string
  cpu: number
  ram_gb: number
  disk_gb: number
}

export interface VmTemplateOption {
  key: string
  label: string
  os: 'windows' | 'linux'
  min_disk_gb: number
  available: boolean // false — шаблон ещё не настроен, в конструкторе «скоро»
}

export interface VmTemplate {
  key: string
  label: string
  os: 'windows' | 'linux'
  template: string
  customization_spec: string
  min_disk_gb: number
  enabled: boolean
}

export interface VmCreate {
  cpu: number
  ram_gb: number
  disk_gb: number
  department_id: number
  requester_nick: string
  comment?: string
  expected_return_at: string
  template_key?: string | null
}

// ---------- Настройки и сотрудники ----------

export interface AppSettings {
  insight_sync_interval_min: number
  insight_writeback: boolean
  vm_enabled: boolean
  vm_max_per_user: number
  vm_min_cpu: number
  vm_max_cpu: number
  vm_min_ram_gb: number
  vm_max_ram_gb: number
  vm_min_disk_gb: number
  vm_max_disk_gb: number
  catalog_refresh_sec: number
  vm_templates: VmTemplate[]
  vm_sizes: VmSize[]
  pc_os_list: string[]
  pc_builds: string[]
  vsphere_configured: boolean
  vcenter_host: string
}

export interface AdminUserRow {
  id: number
  username: string
  display_name: string
  email: string | null
  auth_source: 'bouncer' | 'microsoft' | 'local' | 'dev'
  role: UserRole
  is_active: boolean
  department: Ref | null
  last_login_at: string | null
}

    // ---------- Service Desk ----------

export interface ServiceRequest {
  id: number
  kind: 'problem' | 'return' | 'prepare' | 'build' | 'diagnose'
  booking_id: number | null
  vm_id: number | null
  computer_id: number | null // ПК, выданный отделу мимо портала (проблема без брони)
  department_id: number | null // команда сборки по запросу
  issue_key: string | null
  summary: string
  status: string | null
  status_category: string | null // new / indeterminate / done
  customer_status: string | null // «Принят», «В работе», «Заморожено», «Снято с исполнителя», «Выполнен», «Отклонён»
  customer_note: string | null // для «Заморожено» — комментарий исполнителя
  can_cancel: boolean // сборку по запросу заказчик может отменить, пока исполнитель не взял её в работу
  error: string | null
  created_at: string
  url: string | null
}

export interface ServiceComment {
  author: string
  body: string
  created: string | null
  from_portal: boolean
}

export interface RequestDetail {
  request: ServiceRequest
  comments: ServiceComment[]
}

// ---------- Сроки аренды и детали синхронизации ----------

/** Продление срока аренды: у ПК заполнен booking, у ВМ — vm */
export interface ExtensionOut {
  id: number
  kind: 'pc' | 'vm'
  name: string
  booking: Booking | null
  vm: Vm | null
  user: UserShort
  old_return_at: string | null
  new_return_at: string
  comment: string | null
  created_at: string
  acknowledged_at: string | null
  acknowledged_by: UserShort | null
}

/** Заявка админу на срок аренды дольше лимита */
export interface TermRequestOut {
  id: number
  kind: 'pc' | 'vm'
  name: string
  order_number: number
  department: Ref
  requester_name: string
  requester_nick: string
  user: UserShort // кто просит
  current_return_at: string | null
  requested_return_at: string
  comment: string | null
  created_at: string
}

export interface OverdueItem {
  kind: 'pc' | 'vm'
  id: number
  order_number: number | null
  name: string
  department: string
  requester_name: string
  requester_nick: string
  email: string | null
  taken_at: string | null
  due: string
  days: number
}

export interface SyncRunDetails {
  id: number
  started_at: string
  updated: { id: number; name: string; changes: { field: string; old: string; new: string }[] }[]
  created: { id: number; name: string }[]
  archived: { id: number; name: string }[]
}

/** Ответ POST /admin/vsphere/check: «ok» — всё найдено, иначе текст ошибки */
export type VsphereCheck =
  | {
      ok: true
      vcenter: string
      datacenter: string
      pool: string
      folder: string
      template: string
      template_cpu: number
      template_ram_gb: number
      template_disk_gb: number
      templates: Record<string, boolean>
    }
  | { ok: false; error: string }

// ---------- Уведомления (колокольчик) ----------

export type NotificationKind = 'order_rejected' | 'pc_ready' | 'vm_ready' | 'vm_failed' | 'request_status' | 'term_decision' | 'term_ending' | 'term_overdue'

export interface UserNotification {
  id: number
  kind: NotificationKind
  title: string
  body: string
  created_at: string
  read_at: string | null
}

export interface NotificationList {
  items: UserNotification[]
  unread: number // всего непрочитанных, а не только в items
}

// ---------- API-токены администратора ----------

export interface ApiToken {
  id: number
  name: string
  prefix: string
  created_at: string
  expires_at: string
  last_used_at: string | null
}

export interface ApiTokenCreated extends ApiToken {
  token: string // значение приходит только при создании
}

/** Дашборд парка для всех сотрудников: ПК с характеристиками, местом и статусом */
export interface FleetMachine {
  id: number
  name: string
  tier: Tier
  power_score: number | null
  cpu: string | null
  cpu_cores: number | null
  ram_gb: number | null
  storage: string | null
  storage_gb: number | null
  gpu: string | null
  os: string | null
  location: string
  status: ComputerStatus
  fits: number[] // id румов и технологий, под которые ПК подходит по железу
}

// ---------- Румы и технологии ----------

export type ProfileKind = 'room' | 'tech'

/** Рум или технология и минимальное железо; пустое требование (null) не проверяется */
export interface Profile {
  id: number
  kind: ProfileKind
  name: string
  description: string | null
  is_active: boolean
  min_cpu: string | null
  min_cpu_mark: number | null
  min_ram_gb: number | null
  gpu_required: boolean
  min_gpu: string | null
  min_gpu_mark: number | null
  min_disk_kind: 'ssd' | 'nvme' | null
  min_disk_gb: number | null
  min_score: number | null
}

export interface ProfileAdmin extends Profile {
  fit_total: number // сколько ПК парка подходит
  fit_available: number // из них свободно
}

/** Что можно менять на сайте; null у требования выключает его */
export type ProfileSave = Partial<Omit<Profile, 'id' | 'min_cpu_mark' | 'min_gpu_mark'>>

export interface HardwareModels {
  cpu: { name: string; mark: number }[]
  gpu: { name: string; mark: number }[]
}
