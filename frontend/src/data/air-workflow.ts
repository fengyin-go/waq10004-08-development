/**
 * 空气质量站点日复核的业务台账：
 * - 异常采用单（按 同一站 + 同一污染物 + 同一采样时段 核算）
 * - 晚到补报对应的「待核更正」
 * - 缺测时段的「补测交办」
 *
 * 与 `eco-monitor:entries` 分开持久化；台账只保存流程状态与受理凭据，
 * 读数本身始终以空气质量记录为准，避免把历史异常量与新轮时段混加。
 */
import { sheetIdFor } from '@/domain/airquality'

const WORKFLOW_KEY = 'eco-monitor:air-workflow-v1'

export type SheetStatus = 'accepted' | 'closed'
export type CorrectionStatus = 'pending' | 'accepted' | 'rejected'
export type RetaskStatus = 'open' | 'assigned'

export interface Credential {
  no: string
  at: string
  by: string
  kind: '受理凭据' | '交办凭据'
}

export interface SheetReading {
  rowId: number
  value: number
  verdict: 'normal' | 'critical' | 'exceed' | 'missing' | 'unknown'
  role: 'original' | 'supplement'
  reportKind: string
  verified: boolean
  status: string
  registrationNo: string
}

export interface Correction {
  id: string
  key: string
  sheetId: string
  rowId: number
  value: number
  verified: boolean
  reportKind: string
  status: CorrectionStatus
  note: string
  createdAt: string
  resolvedAt?: string
  resolution?: string
}

export interface RoundResult {
  round: string
  processedAt: string
  basisRowIds: number[]
  basisValues: number[]
  exceedCount: number
  criticalCount: number
  pendingCorrectionIds: string[]
  message: string
  reprocessCount: number
}

export interface WorkflowEvent {
  at: string
  action: string
  detail: string
}

export interface AdoptionSheet {
  id: string
  key: string
  station: string
  pollutant: string
  period: string
  round: string
  status: SheetStatus
  credential: Credential
  readings: SheetReading[]
  corrections: Correction[]
  roundResults: Record<string, RoundResult>
  events: WorkflowEvent[]
  /** 采纳更正并结案后，原采用单被哪条更正结束。 */
  closedByCorrectionId?: string
  createdAt: string
  updatedAt: string
}

export interface RetaskItem {
  id: string
  key: string
  station: string
  pollutant: string
  period: string
  rowId?: number
  reason: string
  status: RetaskStatus
  assignee: string
  credential?: Credential
  createdAt: string
  updatedAt: string
}

export interface AirWorkflowState {
  version: 1
  sheets: Record<string, AdoptionSheet>
  retasks: Record<string, RetaskItem>
}

function emptyState(): AirWorkflowState {
  return { version: 1, sheets: {}, retasks: {} }
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

let cache: AirWorkflowState | null = null
let memoryFallback: AirWorkflowState = emptyState()

export function loadWorkflow(): AirWorkflowState {
  if (cache !== null) return cache
  if (!hasStorage()) {
    cache = clone(memoryFallback)
    return cache
  }
  const raw = window.localStorage.getItem(WORKFLOW_KEY)
  if (!raw) {
    cache = emptyState()
    return cache
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AirWorkflowState>
    cache = {
      version: 1,
      sheets: parsed.sheets ?? {},
      retasks: parsed.retasks ?? {},
    }
  } catch {
    cache = emptyState()
  }
  return cache
}

export function saveWorkflow(state: AirWorkflowState): void {
  cache = state
  memoryFallback = clone(state)
  if (hasStorage()) {
    try {
      window.localStorage.setItem(WORKFLOW_KEY, JSON.stringify(state))
    } catch {
      // 存储满或被禁用时，内存态仍保证当前会话可用。
    }
  }
}

export function resetWorkflow(): AirWorkflowState {
  const state = emptyState()
  saveWorkflow(state)
  return state
}

export function workflowStorageKey(): string {
  return WORKFLOW_KEY
}

export function newEvent(action: string, detail: string, at: string = new Date().toISOString()): WorkflowEvent {
  return { at, action, detail }
}

/** 依据口径键取得/创建采用单（单号对同一口径稳定）。 */
export function ensureSheet(
  state: AirWorkflowState,
  input: { key: string; station: string; pollutant: string; period: string; at?: string; by?: string },
): AdoptionSheet {
  const existing = state.sheets[input.key]
  const at = input.at ?? new Date().toISOString()
  if (existing) return existing
  const id = sheetIdFor(input.key)
  const year = input.period.match(/(20\d{2})/)?.[1]
  const credentialNo = `SL-${id.replace(/^YC-/, '')}`
  const sheet: AdoptionSheet = {
    id,
    key: input.key,
    station: input.station,
    pollutant: input.pollutant,
    period: input.period,
    round: year ? `${year} 年度` : '未分年度',
    status: 'accepted',
    credential: {
      no: credentialNo,
      at,
      by: input.by ?? '值班复核员',
      kind: '受理凭据',
    },
    readings: [],
    corrections: [],
    roundResults: {},
    events: [newEvent('受理', `异常采用单 ${id} 已受理，受理凭据 ${credentialNo}`, at)],
    createdAt: at,
    updatedAt: at,
  }
  state.sheets[input.key] = sheet
  return sheet
}

export function correctionIdFor(key: string, rowId: number): string {
  return `CORR-${sheetIdFor(key).replace(/^YC-/, '')}-R${rowId}`
}

export function retaskIdFor(key: string): string {
  return `BC-${sheetIdFor(key).replace(/^YC-/, '')}`
}
