import type { EntryRow } from '@/data/types'

export const MODULE = 'airquality'
export const ENTITY = '空气质量'
export const NAME = '空气质量'
export const OPERATION_TERM = "确认记录"
// 站点日复核新增「采样时段」：异常采用单按 站 + 污染物 + 采样时段 核算。
export const FIELDS = ["监测站点", "污染物", "浓度值", "采样时段", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["监测站点", "污染物", "浓度值"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认记录": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

// 试验阈值：浓度恰好等于 75 留在临界记录；只有高于 75 才判定超标（异常）。
export const TRIAL_THRESHOLD = 75
export const THRESHOLD_RULE_TEXT = `试验阈值 ${TRIAL_THRESHOLD}：浓度 = ${TRIAL_THRESHOLD} 为临界，保留在临界记录；浓度 > ${TRIAL_THRESHOLD} 为超标，列入异常采用单。`

export type AirVerdict = 'normal' | 'critical' | 'exceed' | 'missing' | 'unknown'

export const VERDICT_LABEL: Record<AirVerdict, string> = {
  normal: '正常',
  critical: '临界',
  exceed: '超标',
  missing: '缺测',
  unknown: '未登记浓度',
}

export const VERDICT_TESTID: Record<AirVerdict, string> = {
  normal: 'verdict-normal',
  critical: 'verdict-critical',
  exceed: 'verdict-exceed',
  missing: 'verdict-missing',
  unknown: 'verdict-unknown',
}

/** 把浓度字段解析成数值；无法解析（含空值）返回 null。 */
export function parseConcentration(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const text = String(value ?? '').trim()
  if (text === '') return null
  // 兼容 “76μg/m³” 之类带单位的写法，取第一段数字。
  const matched = text.match(/-?\d+(?:\.\d+)?/)
  if (!matched) return null
  const num = Number(matched[0])
  return Number.isFinite(num) ? num : null
}

/** 按试验阈值给出站点日复核判定。 */
export function verdictOf(row: EntryRow): AirVerdict {
  if (isMissingSegment(row)) return 'missing'
  const value = parseConcentration(row['浓度值'])
  if (value === null) return 'unknown'
  if (value > TRIAL_THRESHOLD) return 'exceed'
  if (value === TRIAL_THRESHOLD) return 'critical'
  return 'normal'
}

export function verdictLabel(row: EntryRow): string {
  return VERDICT_LABEL[verdictOf(row)]
}

const PERIOD_FIELDS = ['采样时段', '采样日期', '采样时间', '采样时间点', '监测时段', '监测日期', '数据时段', '数据时间', '统计时段', '报告时段', '观测时段', '时段', '日期时间', '记录日期', '日期']

/** 采样时段：兼容验收数据可能使用的近义字段名。 */
export function samplingPeriodOf(row: EntryRow): string {
  for (const field of PERIOD_FIELDS) {
    const text = String(row[field] ?? '').trim()
    if (text) return text
  }
  return '未分时段'
}

export function stationOf(row: EntryRow): string {
  return String(row['监测站点'] ?? '').trim() || '未登记站点'
}

export function pollutantOf(row: EntryRow): string {
  return String(row['污染物'] ?? '').trim() || '未登记污染物'
}

/** 异常采用单的核算口径：同一站、同一污染物、同一采样时段。 */
export function groupKeyOf(row: EntryRow): string {
  return `${stationOf(row)}\u0001${pollutantOf(row)}\u0001${samplingPeriodOf(row)}`
}

export function keyOfGroup(station: string, pollutant: string, period: string): string {
  return `${station.trim()}\u0001${pollutant.trim()}\u0001${period.trim()}`
}

/** 稳定的 ASCII 片段，用于采用单号 / testid。 */
export function slugify(text: string): string {
  const ascii = text
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]+/g, '')
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
  if (ascii) return ascii.slice(0, 24)
  // 中文站点名：取一个稳定短哈希，保证同一口径永远得到同一单号。
  let hash = 0
  for (const ch of text) {
    hash = (hash * 31 + ch.codePointAt(0)!) >>> 0
  }
  return `k${hash.toString(36)}`
}

export function sheetIdFor(key: string): string {
  const [station, pollutant, period] = key.split('\u0001')
  const periodCompact = period.replace(/[^0-9A-Za-z一-龥]+/g, '').slice(0, 24)
  return `YC-${slugify(station)}-${slugify(pollutant)}-${slugify(periodCompact || period)}`
}

export function roundLabelOf(period: string): string {
  const year = period.match(/(20\d{2})/)?.[1]
  return year ? `${year} 年度 · ${period}` : period
}

/** 晚到 / 补报 / 更正类报告。 */
export function isLateSupplement(row: EntryRow): boolean {
  if (row['补报'] === true || row['迟到补报'] === true || row['晚到报告'] === true) return true
  const haystack = [
    row['报告类型'],
    row['来源'],
    row['附注'],
    row['复核备注'],
    row['数据标记'],
  ]
    .map((value) => String(value ?? ''))
    .join('|')
  return /迟到补报|晚到|补报|更正报告|复核更正/.test(haystack)
}

/** 现场已核实的补报。 */
export function isVerifiedReport(row: EntryRow): boolean {
  if (row['已核实'] === true || row['核实通过'] === true) return true
  const status = String(row['核实状态'] ?? row['核验状态'] ?? row['核实结论'] ?? '')
  return /已核实|核实通过|已核验|核验通过|verified/i.test(status)
}

/** 缺测时段（明确缺测标记，或有采样时段但浓度为空，或备注写明缺测）。 */
export function isMissingSegment(row: EntryRow): boolean {
  const marker = String(row['缺测标记'] ?? row['数据状态'] ?? row['状态标记'] ?? '')
  if (/缺测|缺段|漏测|未测|无数据/.test(marker)) return true
  const raw = String(row['浓度值'] ?? '').trim()
  const note = String(row['附注'] ?? '')
  if (raw === '') {
    // 站点日记录挂着采样时段却没有浓度，即该时段缺测，单独留补测交办。
    if (samplingPeriodOf(row) !== '未分时段') return true
    if (/缺测|补测|缺失|漏测/.test(note)) return true
  }
  if (/缺测时段|缺测|缺段|漏测/.test(note) && parseConcentration(row['浓度值']) === null) return true
  return false
}

/** 记录是否已经过站点日复核确认（新流程写入的复核结论，或旧流程已确认的异常行）。 */
export function isReviewConfirmed(row: EntryRow): boolean {
  return row.status === '已确认' || Boolean(row['复核结论'])
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  const exceed = rows.filter((row) => verdictOf(row) === 'exceed')
  const critical = rows.filter((row) => verdictOf(row) === 'critical')
  const missing = rows.filter((row) => verdictOf(row) === 'missing')
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: exceed.length,
    critical: critical.length,
    missing: missing.length,
    threshold: TRIAL_THRESHOLD,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
