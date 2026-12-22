import {
  DEFAULT_MODES,
  DEFAULT_NAV_VISIBILITY,
  DEFAULT_REWARDS,
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_BUDGETING_STREAMS,
  DEFAULT_TASK_CATEGORIES,
  DEFAULT_TIMERS,
  MODE_ICON_IDS,
  OPTIONAL_NAV_VIEWS,
  VACATION_MODE_ID,
  type AppState,
  type BankAccount,
  type Category,
  type DollarLedgerEntry,
  type FocusTimer,
  type Goal,
  type Mode,
  type ModeIconId,
  type NavVisibility,
  type PendingDelivery,
  type Project,
  type ProjectStep,
  type Reward,
  type Routine,
  type RoutineStep,
  type SpendingEntry,
  type BudgetingStream,
  type MonthlyIncomeSource,
  type Task,
} from './types'
import {
  clearLegacyLocalCalendars,
  normalizeConnectedCalendars,
  readLegacyLocalCalendars,
} from './calendarSession'
import { clearDeferredOnStartDate } from './taskLogic'
import { roundMoney } from './money'

const STORAGE_KEY = 'kraft-life-v1'
/** Detail history for today’s clock UI — Summary uses `earnedByDay` instead. */
const MAX_LEDGER_ENTRIES = 400
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

function normalizeCategories(raw: unknown): Category[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const cats: Category[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const c = item as {
      id?: unknown
      name?: unknown
      attention?: unknown
      reminders?: unknown
    }
    if (typeof c.id !== 'string' || typeof c.name !== 'string') continue
    const cat: Category = { id: c.id, name: c.name }
    if (c.attention === true) cat.attention = true
    if (c.reminders === true) cat.reminders = true
    cats.push(cat)
  }
  return cats.length > 0 ? cats : null
}

function normalizeRewards(raw: unknown): Reward[] | null {
  if (!Array.isArray(raw)) return null
  const rewards: Reward[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as { id?: unknown; name?: unknown; cost?: unknown }
    if (typeof r.id !== 'string' || typeof r.name !== 'string') continue
    const cost = typeof r.cost === 'number' ? r.cost : Number(r.cost)
    if (!Number.isFinite(cost) || cost < 1) continue
    const roundedCost = roundMoney(cost)
    if (roundedCost < 1) continue
    rewards.push({ id: r.id, name: r.name, cost: roundedCost })
  }
  return rewards
}

function normalizeSteps(raw: unknown): ProjectStep[] {
  if (!Array.isArray(raw)) return []
  const steps: ProjectStep[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const s = item as {
      id?: unknown
      title?: unknown
      dollars?: unknown
      completed?: unknown
      completedOn?: unknown
      repetition?: unknown
      order?: unknown
    }
    if (typeof s.id !== 'string' || typeof s.title !== 'string') return
    const dollars = typeof s.dollars === 'number' ? s.dollars : Number(s.dollars)
    if (!Number.isFinite(dollars) || dollars < 0) return
    const completed = Boolean(s.completed)
    const repetition = s.repetition === 'daily' ? 'daily' : 'none'
    steps.push({
      id: s.id,
      title: s.title,
      dollars: roundMoney(dollars),
      completed,
      completedOn:
        completed && typeof s.completedOn === 'string' ? s.completedOn : null,
      repetition,
      order: typeof s.order === 'number' ? s.order : index,
    })
  })
  return steps.sort((a, b) => a.order - b.order)
}

function normalizeRoutineSteps(raw: unknown): RoutineStep[] {
  if (!Array.isArray(raw)) return []
  const steps: RoutineStep[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const s = item as {
      id?: unknown
      kind?: unknown
      taskId?: unknown
      title?: unknown
      durationSeconds?: unknown
      order?: unknown
    }
    if (typeof s.id !== 'string') return
    const durationRaw =
      typeof s.durationSeconds === 'number'
        ? s.durationSeconds
        : Number(s.durationSeconds)
    if (!Number.isFinite(durationRaw) || durationRaw < 1) return
    const durationSeconds = Math.floor(durationRaw)
    const order = typeof s.order === 'number' ? s.order : index
    if (s.kind === 'task') {
      if (typeof s.taskId !== 'string' || !s.taskId) return
      steps.push({
        id: s.id,
        kind: 'task',
        taskId: s.taskId,
        durationSeconds,
        order,
      })
      return
    }
    if (s.kind === 'custom') {
      if (typeof s.title !== 'string' || !s.title.trim()) return
      steps.push({
        id: s.id,
        kind: 'custom',
        title: s.title.trim(),
        durationSeconds,
        order,
      })
    }
  })
  return steps.sort((a, b) => a.order - b.order)
}

function normalizeRoutines(raw: unknown): Routine[] {
  if (!Array.isArray(raw)) return []
  const routines: Routine[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const r = item as {
      id?: unknown
      name?: unknown
      completionReward?: unknown
      steps?: unknown
      order?: unknown
      createdAt?: unknown
    }
    if (typeof r.id !== 'string' || typeof r.name !== 'string') return
    const rewardRaw =
      typeof r.completionReward === 'number'
        ? r.completionReward
        : Number(r.completionReward)
    const completionReward =
      Number.isFinite(rewardRaw) && rewardRaw >= 0 ? roundMoney(rewardRaw) : 0
    routines.push({
      id: r.id,
      name: r.name,
      completionReward,
      steps: normalizeRoutineSteps(r.steps),
      order: typeof r.order === 'number' ? r.order : index,
      createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
    })
  })
  return routines.sort((a, b) => a.order - b.order)
}

function normalizeEntityCategoryIds(raw: {
  categoryIds?: unknown
  categoryId?: unknown
}): string[] {
  if (Array.isArray(raw.categoryIds)) {
    const ids = raw.categoryIds.filter((id): id is string => typeof id === 'string')
    if (ids.length > 0) return [...new Set(ids)]
  }
  if (typeof raw.categoryId === 'string' && raw.categoryId) {
    return [raw.categoryId]
  }
  return []
}

function normalizeProjects(raw: unknown): Project[] {
  if (!Array.isArray(raw)) return []
  const projects: Project[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const p = item as {
      id?: unknown
      name?: unknown
      order?: unknown
      steps?: unknown
      createdAt?: unknown
    }
    if (typeof p.id !== 'string' || typeof p.name !== 'string') return
    projects.push({
      id: p.id,
      name: p.name,
      order: typeof p.order === 'number' ? p.order : index,
      steps: normalizeSteps(p.steps),
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
    })
  })
  return projects.sort((a, b) => a.order - b.order)
}

function normalizeStringIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((id): id is string => typeof id === 'string')
}

function normalizeCustomRepeat(raw: unknown): Task['customRepeat'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const c = raw as { everyDays?: unknown; weekdays?: unknown }
  const result: NonNullable<Task['customRepeat']> = {}
  if (typeof c.everyDays === 'number' && Number.isFinite(c.everyDays)) {
    result.everyDays = Math.max(1, Math.floor(c.everyDays))
  } else if (c.everyDays != null) {
    const n = Number(c.everyDays)
    if (Number.isFinite(n) && n >= 1) result.everyDays = Math.floor(n)
  }
  if (Array.isArray(c.weekdays)) {
    const days = [
      ...new Set(
        c.weekdays
          .map((d) => (typeof d === 'number' ? d : Number(d)))
          .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
      ),
    ].sort((a, b) => a - b)
    if (days.length > 0) result.weekdays = days
  }
  return result.everyDays !== undefined || result.weekdays !== undefined
    ? result
    : undefined
}

function normalizeDeferredDates(
  raw: unknown,
): Record<string, boolean> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const result: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && value === true) result[key] = true
  }
  return Object.keys(result).length > 0 ? result : undefined
}

function normalizeVisibleInModes(raw: {
  visibleInModes?: unknown
  visibleInWorkMode?: unknown
  visibleInHomeMode?: unknown
  visibleInOutMode?: unknown
}): Record<string, boolean> {
  const result: Record<string, boolean> = {}
  if (raw.visibleInModes && typeof raw.visibleInModes === 'object') {
    for (const [key, value] of Object.entries(
      raw.visibleInModes as Record<string, unknown>,
    )) {
      if (typeof key === 'string') result[key] = value !== false
    }
  }
  // Legacy per-mode booleans → starter mode ids.
  if (Object.keys(result).length === 0) {
    if (raw.visibleInWorkMode === false) result.work = false
    if (raw.visibleInHomeMode === false) result.home = false
    if (raw.visibleInOutMode === false) result.out = false
  } else {
    if (raw.visibleInWorkMode === false && result.work === undefined) {
      result.work = false
    }
    if (raw.visibleInHomeMode === false && result.home === undefined) {
      result.home = false
    }
    if (raw.visibleInOutMode === false && result.out === undefined) {
      result.out = false
    }
  }
  return result
}

function normalizeModeIcon(raw: unknown): ModeIconId {
  if (typeof raw === 'string' && (MODE_ICON_IDS as string[]).includes(raw)) {
    return raw as ModeIconId
  }
  return 'star'
}

function normalizeModes(raw: unknown): Mode[] | null {
  // Explicit empty array means the user deleted every custom mode — keep it.
  if (Array.isArray(raw) && raw.length === 0) return []
  if (!Array.isArray(raw)) return null
  const modes: Mode[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const m = item as {
      id?: unknown
      name?: unknown
      icon?: unknown
      behavior?: unknown
      order?: unknown
    }
    if (typeof m.id !== 'string' || typeof m.name !== 'string') return
    // Vacation is built-in — never part of the customizable list.
    if (m.id === VACATION_MODE_ID) return
    // Drop legacy day-behavior custom modes (only vacation is day-scoped).
    if (m.behavior === 'day') return
    modes.push({
      id: m.id,
      name: m.name,
      icon: normalizeModeIcon(m.icon),
      order: typeof m.order === 'number' ? m.order : index,
    })
  })
  // Corrupt / vacation-only payloads → fall back to defaults.
  return modes.length > 0
    ? modes.sort((a, b) => a.order - b.order)
    : null
}

function normalizeVacationDays(
  legacyVacationDays: unknown,
  modeDays: unknown,
): Record<string, boolean> {
  const cleaned: Record<string, boolean> = {}
  if (legacyVacationDays && typeof legacyVacationDays === 'object') {
    for (const [dateKey, on] of Object.entries(
      legacyVacationDays as Record<string, unknown>,
    )) {
      if (on) cleaned[dateKey] = true
    }
  }
  if (modeDays && typeof modeDays === 'object') {
    const vacationFromModes = (modeDays as Record<string, unknown>)[
      VACATION_MODE_ID
    ]
    if (vacationFromModes && typeof vacationFromModes === 'object') {
      for (const [dateKey, on] of Object.entries(
        vacationFromModes as Record<string, unknown>,
      )) {
        if (on) cleaned[dateKey] = true
      }
    }
  }
  return cleaned
}

function normalizeActiveModeIds(
  raw: unknown,
  legacy: { workMode?: unknown; homeMode?: unknown; outMode?: unknown },
): string[] {
  if (Array.isArray(raw)) {
    return [
      ...new Set(
        raw.filter(
          (id): id is string =>
            typeof id === 'string' && id !== VACATION_MODE_ID,
        ),
      ),
    ]
  }
  const ids: string[] = []
  if (legacy.workMode) ids.push('work')
  if (legacy.homeMode) ids.push('home')
  if (legacy.outMode) ids.push('out')
  return ids
}

function normalizeTasks(raw: unknown): Task[] {
  if (!Array.isArray(raw)) return []
  const tasks: Task[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const t = item as Partial<Task> & {
      categoryId?: unknown
      visibleInWorkMode?: unknown
      visibleInHomeMode?: unknown
      visibleInOutMode?: unknown
    }
    if (typeof t.id !== 'string' || typeof t.title !== 'string') continue
    if (typeof t.startDate !== 'string') continue
    if (typeof t.repetition !== 'string') continue
    tasks.push({
      id: t.id,
      title: t.title,
      description: typeof t.description === 'string' ? t.description : '',
      categoryIds: normalizeEntityCategoryIds(t),
      repetition: t.repetition as Task['repetition'],
      customRepeat: normalizeCustomRepeat(t.customRepeat),
      startDate: t.startDate,
      completions:
        t.completions && typeof t.completions === 'object' ? t.completions : {},
      // Drop deferredDates[startDate] — that combo hid tasks from their own
      // start day after move-away-then-back (see withoutDeferredDate).
      deferredDates: clearDeferredOnStartDate(
        normalizeDeferredDates(t.deferredDates),
        t.startDate,
      ),
      visibleInModes: normalizeVisibleInModes(t),
      order: typeof t.order === 'number' ? t.order : 0,
      createdAt: typeof t.createdAt === 'number' ? t.createdAt : Date.now(),
    })
  }
  return tasks
}

function normalizeGoals(raw: unknown): Goal[] {
  if (!Array.isArray(raw)) return []
  const goals: Goal[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const g = item as {
      id?: unknown
      name?: unknown
      description?: unknown
      order?: unknown
      taskIds?: unknown
      projectIds?: unknown
      createdAt?: unknown
    }
    if (typeof g.id !== 'string' || typeof g.name !== 'string') return
    goals.push({
      id: g.id,
      name: g.name,
      description: typeof g.description === 'string' ? g.description : '',
      order: typeof g.order === 'number' ? g.order : index,
      taskIds: normalizeStringIds(g.taskIds),
      projectIds: normalizeStringIds(g.projectIds),
      createdAt: typeof g.createdAt === 'number' ? g.createdAt : Date.now(),
    })
  })
  return goals.sort((a, b) => a.order - b.order)
}

function normalizeTimers(raw: unknown): FocusTimer[] | null {
  if (!Array.isArray(raw)) return null
  const timers: FocusTimer[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const t = item as {
      id?: unknown
      title?: unknown
      minutesForDollar?: unknown
      order?: unknown
      elapsedSeconds?: unknown
      runningStartedAtMs?: unknown
    }
    if (typeof t.id !== 'string' || typeof t.title !== 'string') return
    const minutes =
      typeof t.minutesForDollar === 'number'
        ? t.minutesForDollar
        : Number(t.minutesForDollar)
    if (!Number.isFinite(minutes) || minutes < 1) return
    const elapsedRaw =
      typeof t.elapsedSeconds === 'number'
        ? t.elapsedSeconds
        : Number(t.elapsedSeconds)
    const elapsedSeconds =
      Number.isFinite(elapsedRaw) && elapsedRaw > 0
        ? Math.floor(elapsedRaw)
        : 0
    const startedRaw =
      typeof t.runningStartedAtMs === 'number'
        ? t.runningStartedAtMs
        : Number(t.runningStartedAtMs)
    const runningStartedAtMs =
      Number.isFinite(startedRaw) && startedRaw > 0
        ? Math.floor(startedRaw)
        : null
    timers.push({
      id: t.id,
      title: t.title,
      minutesForDollar: Math.floor(minutes),
      order: typeof t.order === 'number' ? t.order : index,
      elapsedSeconds,
      runningStartedAtMs,
    })
  })
  const sorted = timers.sort((a, b) => a.order - b.order)
  // At most one timer may be running; keep the first and fold/clear the rest.
  let seenRunning = false
  return sorted.map((timer) => {
    if (timer.runningStartedAtMs == null) return timer
    if (!seenRunning) {
      seenRunning = true
      return timer
    }
    return { ...timer, runningStartedAtMs: null }
  })
}

function normalizePendingDeliveries(raw: unknown): PendingDelivery[] {
  if (!Array.isArray(raw)) return []
  const deliveries: PendingDelivery[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const d = item as {
      id?: unknown
      rewardId?: unknown
      rewardName?: unknown
      cost?: unknown
      createdAt?: unknown
    }
    if (typeof d.id !== 'string' || typeof d.rewardName !== 'string') continue
    const cost = typeof d.cost === 'number' ? d.cost : Number(d.cost)
    if (!Number.isFinite(cost) || cost < 1) continue
    deliveries.push({
      id: d.id,
      rewardId: typeof d.rewardId === 'string' ? d.rewardId : '',
      rewardName: d.rewardName,
      cost: roundMoney(cost),
      createdAt: typeof d.createdAt === 'number' ? d.createdAt : Date.now(),
    })
  }
  return deliveries
}

function normalizeDollarLedger(raw: unknown): DollarLedgerEntry[] {
  if (!Array.isArray(raw)) return []
  const entries: DollarLedgerEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const e = item as {
      id?: unknown
      at?: unknown
      dateKey?: unknown
      amount?: unknown
      kind?: unknown
      label?: unknown
    }
    if (typeof e.id !== 'string' || typeof e.dateKey !== 'string') continue
    if (typeof e.label !== 'string') continue
    const at = typeof e.at === 'number' ? e.at : Number(e.at)
    const amount = typeof e.amount === 'number' ? e.amount : Number(e.amount)
    if (!Number.isFinite(at) || !Number.isFinite(amount)) continue
    if (e.kind !== 'earned' && e.kind !== 'spent' && e.kind !== 'adjusted') {
      continue
    }
    entries.push({
      id: e.id,
      at,
      dateKey: e.dateKey,
      amount: roundMoney(amount),
      kind: e.kind,
      label: e.label,
    })
  }
  return entries.slice(-MAX_LEDGER_ENTRIES)
}

function normalizeSpendingEntries(
  raw: unknown,
  fallbackAccountId = DEFAULT_BANK_ACCOUNTS[0].id,
): SpendingEntry[] {
  if (!Array.isArray(raw)) return []
  const entries: SpendingEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const e = item as {
      id?: unknown
      at?: unknown
      dateKey?: unknown
      amount?: unknown
      streamId?: unknown
      spendingTypeId?: unknown
      categoryId?: unknown
      accountId?: unknown
      note?: unknown
      impactsVirtualDollars?: unknown
    }
    if (typeof e.id !== 'string' || typeof e.dateKey !== 'string') continue
    const streamId =
      typeof e.streamId === 'string'
        ? e.streamId
        : typeof e.spendingTypeId === 'string'
          ? e.spendingTypeId
          : typeof e.categoryId === 'string'
            ? e.categoryId
            : null
    if (!streamId) continue
    const at = typeof e.at === 'number' ? e.at : Number(e.at)
    const amount = typeof e.amount === 'number' ? e.amount : Number(e.amount)
    if (!Number.isFinite(at) || !Number.isFinite(amount) || amount <= 0) continue
    const accountId =
      typeof e.accountId === 'string' && e.accountId.trim()
        ? e.accountId.trim()
        : fallbackAccountId
    entries.push({
      id: e.id,
      at,
      dateKey: e.dateKey,
      amount: roundMoney(amount),
      streamId,
      accountId,
      note: typeof e.note === 'string' ? e.note : '',
      impactsVirtualDollars: e.impactsVirtualDollars === true,
    })
  }
  return entries.sort((a, b) => b.at - a.at)
}

function normalizeBudgetingStreams(
  raw: unknown,
  legacySpendingTypes: unknown,
  spendingEntries: SpendingEntry[],
): BudgetingStream[] {
  const source =
    Array.isArray(raw) && raw.length > 0
      ? raw
      : Array.isArray(legacySpendingTypes) && legacySpendingTypes.length > 0
        ? legacySpendingTypes
        : null
  if (!source) {
    const byId = new Map<string, BudgetingStream>()
    for (const stream of DEFAULT_BUDGETING_STREAMS) byId.set(stream.id, stream)
    for (const entry of spendingEntries) {
      if (!byId.has(entry.streamId)) {
        byId.set(entry.streamId, {
          id: entry.streamId,
          name: entry.streamId,
        })
      }
    }
    return [...byId.values()]
  }
  const streams: BudgetingStream[] = []
  for (const item of source) {
    if (!item || typeof item !== 'object') continue
    const t = item as { id?: unknown; name?: unknown }
    if (typeof t.id !== 'string' || typeof t.name !== 'string') continue
    const name = t.name.trim()
    if (!name) continue
    streams.push({ id: t.id, name })
  }
  if (streams.length === 0) return DEFAULT_BUDGETING_STREAMS
  for (const entry of spendingEntries) {
    if (!streams.some((stream) => stream.id === entry.streamId)) {
      streams.push({ id: entry.streamId, name: entry.streamId })
    }
  }
  return streams
}

function normalizeBankAccounts(
  raw: unknown,
  spendingEntries: SpendingEntry[],
): BankAccount[] {
  const accounts: BankAccount[] = []
  if (Array.isArray(raw) && raw.length > 0) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const account = item as { id?: unknown; name?: unknown }
      if (typeof account.id !== 'string' || typeof account.name !== 'string') {
        continue
      }
      const name = account.name.trim()
      if (!name) continue
      accounts.push({ id: account.id, name })
    }
  }
  const next = accounts.length > 0 ? accounts : [...DEFAULT_BANK_ACCOUNTS]
  for (const entry of spendingEntries) {
    if (!next.some((account) => account.id === entry.accountId)) {
      next.push({ id: entry.accountId, name: entry.accountId })
    }
  }
  return next
}

function normalizeClearedCalendarEvents(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object') return {}
  const next: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key !== 'string' || !key.includes(':')) continue
    if (value === true) next[key] = true
  }
  return next
}

/** Round income to cents and clamp at zero. */
function roundIncome(value: number): number {
  return Math.max(0, roundMoney(value))
}

function incomeSourceId(): string {
  return `income_${Math.random().toString(36).slice(2, 10)}`
}

/** Normalize one month's income sources (named amounts or legacy single number). */
function normalizeIncomeSources(raw: unknown): MonthlyIncomeSource[] {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const amount = roundIncome(raw)
    if (amount <= 0) return []
    return [{ id: incomeSourceId(), name: 'Income', amount }]
  }
  if (!Array.isArray(raw)) return []
  const sources: MonthlyIncomeSource[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const amountRaw = record.amount
    if (typeof amountRaw !== 'number' || !Number.isFinite(amountRaw)) continue
    const amount = roundIncome(amountRaw)
    const id =
      typeof record.id === 'string' && record.id.trim()
        ? record.id.trim()
        : incomeSourceId()
    const name =
      typeof record.name === 'string' && record.name.trim()
        ? record.name.trim()
        : 'Income'
    sources.push({ id, name, amount })
  }
  return sources
}

/**
 * Per-month named income sources keyed by `YYYY-MM`.
 * Migrates legacy single-number values (and older `monthlyIncome`) into
 * a labeled source list so existing budgets keep their totals.
 */
function normalizeMonthlyIncomeByMonth(
  raw: unknown,
  legacyIncome: unknown,
): Record<string, MonthlyIncomeSource[]> {
  const next: Record<string, MonthlyIncomeSource[]> = {}
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}$/.test(key)) continue
      const sources = normalizeIncomeSources(value)
      if (sources.length > 0) next[key] = sources
    }
  }
  if (
    Object.keys(next).length === 0 &&
    typeof legacyIncome === 'number' &&
    Number.isFinite(legacyIncome)
  ) {
    const today = new Date()
    const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
    const sources = normalizeIncomeSources(legacyIncome)
    if (sources.length > 0) next[monthKey] = sources
  }
  return next
}

function normalizeNavVisibility(raw: unknown): NavVisibility {
  const next: NavVisibility = { ...DEFAULT_NAV_VISIBILITY }
  if (!raw || typeof raw !== 'object') return next
  const record = raw as Record<string, unknown>
  for (const view of OPTIONAL_NAV_VIEWS) {
    if (view in record) next[view] = record[view] !== false
  }
  // Migrate older spending nav visibility key.
  if (!('budgeting' in record) && 'spending' in record) {
    next.budgeting = record.spending !== false
  }
  return next
}

export function appendLedgerEntry(
  ledger: DollarLedgerEntry[],
  entry: Omit<DollarLedgerEntry, 'id' | 'at'> & { id?: string; at?: number },
): DollarLedgerEntry[] {
  const next: DollarLedgerEntry = {
    id: entry.id ?? `ledger_${Math.random().toString(36).slice(2, 10)}`,
    at: entry.at ?? Date.now(),
    dateKey: entry.dateKey,
    amount: roundMoney(entry.amount),
    kind: entry.kind,
    label: entry.label,
  }
  return [...ledger, next].slice(-MAX_LEDGER_ENTRIES)
}

/** Add (or subtract, for clawbacks) earned $ for a local day. */
export function recordEarnedByDay(
  earnedByDay: Record<string, number>,
  dateKey: string,
  amount: number,
): Record<string, number> {
  if (!amount) return earnedByDay
  const next = { ...earnedByDay }
  const value = roundMoney((next[dateKey] ?? 0) + amount)
  if (value === 0) delete next[dateKey]
  else next[dateKey] = value
  return next
}

/**
 * Append an earned ledger row and keep the durable per-day earned total in sync.
 * Use for every `kind: 'earned'` change (including negative clawbacks).
 */
export function appendEarnedLedgerEntry(
  ledger: DollarLedgerEntry[],
  earnedByDay: Record<string, number>,
  entry: Omit<DollarLedgerEntry, 'id' | 'at' | 'kind'> & {
    id?: string
    at?: number
    amount: number
  },
): { dollarLedger: DollarLedgerEntry[]; earnedByDay: Record<string, number> } {
  return {
    dollarLedger: appendLedgerEntry(ledger, { ...entry, kind: 'earned' }),
    earnedByDay: recordEarnedByDay(earnedByDay, entry.dateKey, entry.amount),
  }
}

/** $1 per completed non-reminder, non-calendar task — same floor as Summary. */
function taskCompletionDollarsByDay(
  tasks: Task[],
  categories: Category[],
): Record<string, number> {
  const byDay: Record<string, number> = {}
  for (const task of tasks) {
    if (task.id.startsWith('calendar:')) continue
    const isReminder = task.categoryIds.some((categoryId) =>
      categories.some(
        (category) => category.id === categoryId && category.reminders === true,
      ),
    )
    if (isReminder) continue
    for (const [dateKey, done] of Object.entries(task.completions)) {
      if (!done) continue
      byDay[dateKey] = (byDay[dateKey] ?? 0) + 1
    }
  }
  return byDay
}

function normalizeEarnedByDay(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!DATE_KEY_RE.test(key)) continue
    const n = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(n) || n === 0) continue
    out[key] = roundMoney(n)
  }
  return out
}

/**
 * Build durable daily earned totals from the (possibly truncated) ledger,
 * then floor each day at task completions so pre-ledger / pruned history
 * cannot show rewards below tasks completed.
 *
 * When `existing` is null the field was never saved — seed from the ledger.
 * When it is a record (even empty), keep it and only raise days to the task floor
 * so we do not double-count after live `appendEarnedLedgerEntry` updates.
 */
function synthesizeEarnedByDay(
  ledger: DollarLedgerEntry[],
  tasks: Task[],
  categories: Category[],
  existing: Record<string, number> | null,
): Record<string, number> {
  const byDay: Record<string, number> = existing ? { ...existing } : {}
  if (existing === null) {
    for (const entry of ledger) {
      if (entry.kind !== 'earned') continue
      byDay[entry.dateKey] = roundMoney((byDay[entry.dateKey] ?? 0) + entry.amount)
    }
  }
  const taskFloor = taskCompletionDollarsByDay(tasks, categories)
  for (const [dateKey, count] of Object.entries(taskFloor)) {
    if (count > (byDay[dateKey] ?? 0)) byDay[dateKey] = count
  }
  for (const key of Object.keys(byDay)) {
    if ((byDay[key] ?? 0) <= 0) delete byDay[key]
  }
  return byDay
}

export function normalizeState(raw: Partial<AppState> | null | undefined): AppState {
  const fallback: AppState = {
    tasks: [],
    taskCategories: DEFAULT_TASK_CATEGORIES,
    dollars: 0,
    rewards: DEFAULT_REWARDS,
    projects: [],
    goals: [],
    routines: [],
    timers: DEFAULT_TIMERS,
    pendingDeliveries: [],
    vacationDays: {},
    modes: DEFAULT_MODES,
    activeModeIds: [],
    showPercent: false,
    timerSoundEnabled: true,
    dollarLedger: [],
    earnedByDay: {},
    realSpending: [],
    budgetingStreams: DEFAULT_BUDGETING_STREAMS,
    bankAccounts: DEFAULT_BANK_ACCOUNTS,
    monthlyIncomeByMonth: {},
    connectedCalendars: [],
    clearedCalendarEvents: {},
    navVisibility: { ...DEFAULT_NAV_VISIBILITY },
    updatedAt: 0,
  }
  if (!raw || typeof raw !== 'object') return fallback

  const legacy = raw as Partial<AppState> & {
    categories?: unknown
    vacationDays?: unknown
    modeDays?: unknown
    workMode?: unknown
    homeMode?: unknown
    outMode?: unknown
  }
  const legacyCategories = normalizeCategories(legacy.categories)
  const taskCategories =
    normalizeCategories(raw.taskCategories) ??
    legacyCategories ??
    DEFAULT_TASK_CATEGORIES
  const rewards = normalizeRewards(raw.rewards)
  const timers = normalizeTimers(raw.timers)
  const realSpending = normalizeSpendingEntries(raw.realSpending)
  let connectedCalendars = normalizeConnectedCalendars(raw.connectedCalendars)
  if (connectedCalendars.length === 0) {
    const legacyCalendars = readLegacyLocalCalendars()
    if (legacyCalendars.length > 0) {
      connectedCalendars = legacyCalendars
      clearLegacyLocalCalendars()
    }
  }
  const modes = normalizeModes(raw.modes) ?? DEFAULT_MODES
  const modeIds = new Set(modes.map((m) => m.id))
  const activeModeIds = normalizeActiveModeIds(raw.activeModeIds, legacy).filter(
    (id) => modeIds.has(id),
  )
  const vacationDays = normalizeVacationDays(
    legacy.vacationDays,
    legacy.modeDays,
  )
  const tasks = normalizeTasks(raw.tasks)
  const dollarLedger = normalizeDollarLedger(raw.dollarLedger)
  const savedEarnedByDay =
    raw !== null && typeof raw === 'object' && 'earnedByDay' in raw
      ? (normalizeEarnedByDay(raw.earnedByDay) ?? {})
      : null
  const earnedByDay = synthesizeEarnedByDay(
    dollarLedger,
    tasks,
    taskCategories,
    savedEarnedByDay,
  )

  return {
    tasks,
    taskCategories,
    dollars:
      typeof raw.dollars === 'number' && Number.isFinite(raw.dollars)
        ? Math.max(0, roundMoney(raw.dollars))
        : 0,
    rewards: rewards !== null ? rewards : DEFAULT_REWARDS,
    projects: normalizeProjects(raw.projects),
    goals: normalizeGoals(raw.goals),
    routines: normalizeRoutines(raw.routines),
    timers: timers !== null ? timers : DEFAULT_TIMERS,
    pendingDeliveries: normalizePendingDeliveries(raw.pendingDeliveries),
    vacationDays,
    modes,
    activeModeIds,
    showPercent: Boolean(raw.showPercent),
    // Missing field defaults on so existing saves keep the new ding audible.
    timerSoundEnabled: raw.timerSoundEnabled !== false,
    dollarLedger,
    earnedByDay,
    realSpending,
    budgetingStreams: normalizeBudgetingStreams(
      raw.budgetingStreams,
      (raw as Partial<AppState> & { spendingTypes?: unknown }).spendingTypes,
      realSpending,
    ),
    bankAccounts: normalizeBankAccounts(raw.bankAccounts, realSpending),
    monthlyIncomeByMonth: normalizeMonthlyIncomeByMonth(
      (raw as Partial<AppState> & { monthlyIncomeByMonth?: unknown })
        .monthlyIncomeByMonth,
      (raw as Partial<AppState> & { monthlyIncome?: unknown }).monthlyIncome,
    ),
    connectedCalendars,
    clearedCalendarEvents: normalizeClearedCalendarEvents(
      raw.clearedCalendarEvents,
    ),
    navVisibility: normalizeNavVisibility(raw.navVisibility),
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : 0,
  }
}

/** Prefer the newer of two normalized states (local vs cloud). */
export function pickNewerState(local: AppState, remote: AppState): AppState {
  return (local.updatedAt ?? 0) > (remote.updatedAt ?? 0) ? local : remote
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return normalizeState(null)
    const parsed = JSON.parse(raw) as Partial<AppState>
    return normalizeState(parsed)
  } catch {
    return normalizeState(null)
  }
}

export function saveState(state: AppState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}
