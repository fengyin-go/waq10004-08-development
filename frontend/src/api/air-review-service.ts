import {
  TRIAL_THRESHOLD,
  VERDICT_LABEL,
  groupKeyOf,
  isLateSupplement,
  isMissingSegment,
  isVerifiedReport,
  parseConcentration,
  pollutantOf,
  roundLabelOf,
  samplingPeriodOf,
  stationOf,
  verdictOf,
  type AirVerdict,
} from '@/domain/airquality'
import { listRows, saveRows } from '@/data/local-store'
import {
  correctionIdFor,
  ensureSheet,
  loadWorkflow,
  newEvent,
  resetWorkflow,
  retaskIdFor,
  saveWorkflow,
  type AdoptionSheet,
  type AirWorkflowState,
  type Correction,
  type RetaskItem,
  type SheetReading,
} from '@/data/air-workflow'
import type { ActionResult, EntryRow } from '@/data/types'

export interface BoardRow {
  row: EntryRow
  verdict: AirVerdict
  verdictLabel: string
  value: number | null
  key: string
  late: boolean
  verified: boolean
  missing: boolean
}

export interface SheetView extends AdoptionSheet {
  stationName: string
  pollutantName: string
  periodText: string
  basisValues: number[]
  criticalValues: number[]
  exceedReadings: SheetReading[]
  criticalReadings: SheetReading[]
  pendingCorrections: Correction[]
  statusText: string
  latestRoundMessage: string
}

export interface RetaskView extends RetaskItem {
  statusText: string
  row?: EntryRow
}

export interface AirBoard {
  rows: BoardRow[]
  sheets: SheetView[]
  criticalRows: BoardRow[]
  reviewedCriticalRows: BoardRow[]
  missingRows: BoardRow[]
  retasks: RetaskView[]
  stats: {
    total: number
    pending: number
    confirmed: number
    exceed: number
    critical: number
    missing: number
    sheets: number
    pendingCorrections: number
    openRetasks: number
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function groupMap(rows: EntryRow[]): Map<string, EntryRow[]> {
  const map = new Map<string, EntryRow[]>()
  for (const row of rows) {
    const key = groupKeyOf(row)
    const list = map.get(key)
    if (list) list.push(row)
    else map.set(key, [row])
  }
  return map
}

function markerAcceptedSheet(row: EntryRow): { no?: string; status?: string; by?: string } | null {
  const no = String(row['采用单号'] ?? row['异常采用单'] ?? row['采用单编号'] ?? '').trim()
  const credential = String(row['受理凭据'] ?? row['受理编号'] ?? '').trim()
  const status = String(row['采用状态'] ?? row['受理状态'] ?? '').trim()
  if (!no && !credential && !/已受理|受理中|已结案|已采用/.test(status)) return null
  return { no: no || credential, status: status || '已受理' }
}

/** 把一个口径组内的读数同步进采用单，并核对晚到补报与已受理结果的对应关系。 */
function reconcileSheet(
  state: AirWorkflowState,
  key: string,
  groupRows: EntryRow[],
): AdoptionSheet | null {
  const sheet = state.sheets[key]
  if (!sheet) return null

  const readings: SheetReading[] = [...groupRows]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((row) => {
      const verdict = verdictOf(row)
      const value = parseConcentration(row['浓度值']) ?? 0
      return {
        rowId: Number(row.id),
        value,
        verdict,
        role: isLateSupplement(row) ? 'supplement' : 'original',
        reportKind: String(row['报告类型'] ?? (isLateSupplement(row) ? '迟到补报' : '原报')),
        verified: isVerifiedReport(row),
        status: String(row.status ?? ''),
        registrationNo: String(row['登记编号'] ?? ''),
      }
    })
  sheet.readings = readings

  // 晚到报告与已受理采用单按同一口径对应：冲突读数生成/保留「待核更正」，绝不自动替换原据。
  const originalExceed = readings.filter((r) => r.role === 'original' && r.verdict === 'exceed')
  const basisValues = originalExceed.length ? originalExceed.map((r) => r.value) : readings.filter((r) => r.verdict === 'exceed').map((r) => r.value)
  for (const row of groupRows) {
    if (!isLateSupplement(row)) continue
    const verdict = verdictOf(row)
    if (verdict !== 'critical' && verdict !== 'exceed') continue
    const cid = correctionIdFor(key, Number(row.id))
    const existing = sheet.corrections.find((c) => c.id === cid)
    const conflicts = basisValues.length === 0 || !basisValues.includes(parseConcentration(row['浓度值']) ?? -1)
    if (!existing && conflicts) {
      const correction: Correction = {
        id: cid,
        key,
        sheetId: sheet.id,
        rowId: Number(row.id),
        value: parseConcentration(row['浓度值']) ?? 0,
        verified: isVerifiedReport(row),
        reportKind: String(row['报告类型'] ?? '迟到补报'),
        status: 'pending',
        note: isVerifiedReport(row)
          ? `现场员补报已核实读数 ${parseConcentration(row['浓度值'])}（${VERDICT_LABEL[verdict]}），与已受理原据 ${basisValues.join('、')} 不一致，待复核员核验更正。`
          : `晚到补报读数 ${parseConcentration(row['浓度值'])}（${VERDICT_LABEL[verdict]}），待核。`,
        createdAt: nowIso(),
      }
      sheet.corrections.push(correction)
      sheet.events.push(newEvent('待核更正', correction.note))
      if (sheet.status === 'accepted') sheet.status = 'accepted' // 已受理但未结案，保持开放
    } else if (existing) {
      existing.value = parseConcentration(row['浓度值']) ?? existing.value
      existing.verified = isVerifiedReport(row) || existing.verified
    }
  }
  sheet.updatedAt = nowIso()
  return sheet
}

/**
 * 对账：以空气质量记录为唯一读数来源，刷新台账。
 * 幂等；返回当前看板视图。
 */
export function syncAirWorkflow(): AirBoard {
  const rows = listRows(MODULE_KEY)
  const state = loadWorkflow()
  const groups = groupMap(rows)
  let changed = false

  // 1) 清理已随数据集整体替换而消失的口径，避免旧轮次异常量混入新数据。
  for (const key of Object.keys(state.sheets)) {
    if (!groups.has(key)) {
      delete state.sheets[key]
      changed = true
    }
  }
  for (const id of Object.keys(state.retasks)) {
    const item = state.retasks[id]
    if (!groups.has(item.key)) {
      delete state.retasks[id]
      changed = true
    }
  }

  // 2) 从记录上的受理标记恢复「已经受理但未结案」的采用单（验收预置场景）。
  for (const row of rows) {
    const marker = markerAcceptedSheet(row)
    if (!marker) continue
    const key = groupKeyOf(row)
    if (state.sheets[key]) continue
    const sheet = ensureSheet(state, {
      key,
      station: stationOf(row),
      pollutant: pollutantOf(row),
      period: samplingPeriodOf(row),
      at: nowIso(),
      by: String(row['复核人'] ?? row['负责人'] ?? '值班复核员'),
    })
    if (marker.no) sheet.id = marker.no
    const credentialNo = String(row['受理凭据'] ?? row['受理编号'] ?? marker.no ?? sheet.credential.no)
    sheet.credential = { no: credentialNo, at: sheet.credential.at, by: sheet.credential.by, kind: '受理凭据' }
    if (/结案|已结案|已办结/.test(marker.status ?? '')) {
      sheet.status = 'closed'
      sheet.events.push(newEvent('结案', `采用单 ${sheet.id} 已结案（预置受理状态）`))
    }
    sheet.events.push(newEvent('恢复受理', `按记录受理凭据 ${credentialNo} 恢复采用单 ${sheet.id}（同一站、同一污染物、同一采样时段）`))
    changed = true
  }

  // 3) 同步每张采用单的读数与更正对应关系。
  for (const [key, groupRows] of groups) {
    if (state.sheets[key]) {
      const before = JSON.stringify(state.sheets[key].corrections.map((c) => c.id + c.status))
      reconcileSheet(state, key, groupRows)
      const after = JSON.stringify(state.sheets[key].corrections.map((c) => c.id + c.status))
      if (before !== after) changed = true
    }
  }

  // 4) 缺测时段单独留下补测交办（默认待交办，可一键转给采样员）。
  for (const row of rows) {
    if (!isMissingSegment(row)) continue
    const key = groupKeyOf(row)
    const id = retaskIdFor(key)
    if (state.retasks[id]) continue
    const item: RetaskItem = {
      id,
      key,
      station: stationOf(row),
      pollutant: pollutantOf(row),
      period: samplingPeriodOf(row),
      rowId: Number(row.id),
      reason: String(row['附注'] ?? '该采样时段缺测，需安排补测').slice(0, 120),
      status: 'open',
      assignee: '采样员',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }
    state.retasks[id] = item
    changed = true
  }

  if (changed) saveWorkflow(state)
  return buildBoard(rows, state)
}

function toBoardRow(row: EntryRow): BoardRow {
  const verdict = verdictOf(row)
  return {
    row,
    verdict,
    verdictLabel: VERDICT_LABEL[verdict],
    value: parseConcentration(row['浓度值']),
    key: groupKeyOf(row),
    late: isLateSupplement(row),
    verified: isVerifiedReport(row),
    missing: isMissingSegment(row),
  }
}

function toSheetView(sheet: AdoptionSheet): SheetView {
  const exceedReadings = sheet.readings.filter((r) => r.verdict === 'exceed')
  const criticalReadings = sheet.readings.filter((r) => r.verdict === 'critical')
  const basisReadings = sheet.closedByCorrectionId
    ? sheet.corrections.filter((c) => c.status === 'accepted').map((c) => ({ value: c.value }))
    : exceedReadings.filter((r) => r.role === 'original')
  const basisValues = basisReadings.length
    ? basisReadings.map((r) => r.value)
    : exceedReadings.map((r) => r.value)
  const pendingCorrections = sheet.corrections.filter((c) => c.status === 'pending')
  const latestRound = Object.values(sheet.roundResults).sort((a, b) => (a.processedAt < b.processedAt ? 1 : -1))[0]
  return {
    ...sheet,
    stationName: sheet.station,
    pollutantName: sheet.pollutant,
    periodText: sheet.period,
    basisValues,
    criticalValues: criticalReadings.map((r) => r.value),
    exceedReadings,
    criticalReadings,
    pendingCorrections,
    statusText: sheet.status === 'closed'
      ? (sheet.closedByCorrectionId ? '已结案（采纳更正）' : '已结案')
      : pendingCorrections.length
        ? '已受理 · 待核更正'
        : '已受理 · 未结案',
    latestRoundMessage: latestRound?.message ?? '',
  }
}

function buildBoard(rows: EntryRow[], state: AirWorkflowState): AirBoard {
  const boardRows = rows.map(toBoardRow)
  const sheets = Object.values(state.sheets)
    .map(toSheetView)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1) || a.id.localeCompare(b.id))
  const retasks = Object.values(state.retasks)
    .map((item) => ({
      ...item,
      statusText: item.status === 'assigned' ? `已交办给${item.assignee}` : '待转交采样员',
      row: rows.find((r) => Number(r.id) === item.rowId),
    }))
    .sort((a, b) => Number(a.rowId ?? 0) - Number(b.rowId ?? 0))
  const criticalRows = boardRows.filter((b) => b.verdict === 'critical')
  const reviewedCriticalRows = criticalRows.filter((b) => Boolean(b.row['复核结论']) || b.late || sheets.some((s) => s.key === b.key))
  return {
    rows: boardRows,
    sheets,
    criticalRows,
    reviewedCriticalRows,
    missingRows: boardRows.filter((b) => b.verdict === 'missing'),
    retasks,
    stats: {
      total: rows.length,
      pending: rows.filter((r) => r.status === '待确认' || r.pending).length,
      confirmed: rows.filter((r) => r.status === '已确认').length,
      exceed: boardRows.filter((b) => b.verdict === 'exceed').length,
      critical: criticalRows.length,
      missing: boardRows.filter((b) => b.verdict === 'missing').length,
      sheets: sheets.length,
      pendingCorrections: sheets.reduce((sum, s) => sum + s.pendingCorrections.length, 0),
      openRetasks: retasks.filter((r) => r.status === 'open').length,
    },
  }
}

const MODULE_KEY = 'airquality'

export interface ReviewCompletionResult extends ActionResult {
  verdict?: AirVerdict
  verdictLabel?: string
  sheetId?: string
  credentialNo?: string
}

/** 值班员在异常复核弹窗里完成本站点日记录的复核确认。 */
export function completeAirReview(rowId: number): ReviewCompletionResult {
  const rows = listRows(MODULE_KEY)
  const index = rows.findIndex((row) => Number(row.id) === Number(rowId))
  if (index < 0) return { ok: false, message: `没有找到编号为 ${rowId} 的空气质量记录` }
  const row = rows[index]
  const verdict = verdictOf(row)
  const label = VERDICT_LABEL[verdict]
  const at = nowIso()

  const updated: EntryRow = {
    ...row,
    status: '已确认',
    pending: false,
    abnormal: verdict === 'exceed',
    '复核结论': label,
    '复核阈值': String(TRIAL_THRESHOLD),
    '复核时间': at,
    '复核人': String(row['负责人'] ?? '值班员'),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(MODULE_KEY, next)

  const state = loadWorkflow()
  const key = groupKeyOf(updated)

  if (verdict === 'exceed') {
    const sheet = ensureSheet(state, {
      key,
      station: stationOf(updated),
      pollutant: pollutantOf(updated),
      period: samplingPeriodOf(updated),
      at,
      by: String(updated['复核人'] ?? '值班复核员'),
    })
    reconcileSheet(state, key, next)
    const value = parseConcentration(updated['浓度值'])
    sheet.events.push(newEvent(
      '站点日复核',
      `监测站「${sheet.station}」${sheet.pollutant} ${sheet.period} 浓度 ${value} > 试验阈值 ${TRIAL_THRESHOLD}，判定超标；异常采用单 ${sheet.id} 形成并受理，受理凭据 ${sheet.credential.no}，供年度汇总办理同一时段。`,
      at,
    ))
    sheet.updatedAt = at
    saveWorkflow(state)
    return {
      ok: true,
      verdict,
      verdictLabel: label,
      sheetId: sheet.id,
      credentialNo: sheet.credential.no,
      message: `复核完成：浓度 ${value} 高于试验阈值 ${TRIAL_THRESHOLD}，判定超标（异常），已形成异常采用单 ${sheet.id}（受理凭据 ${sheet.credential.no}），可在年度汇总办理同一时段。`,
    }
  }

  if (verdict === 'critical') {
    saveWorkflow(state)
    return {
      ok: true,
      verdict,
      verdictLabel: label,
      message: `复核完成：浓度 ${parseConcentration(updated['浓度值'])} 恰好等于试验阈值 ${TRIAL_THRESHOLD}，判定临界，留在临界记录，不列入异常采用单。`,
    }
  }

  if (verdict === 'missing') {
    const id = retaskIdFor(key)
    if (!state.retasks[id]) {
      state.retasks[id] = {
        id,
        key,
        station: stationOf(updated),
        pollutant: pollutantOf(updated),
        period: samplingPeriodOf(updated),
        rowId: Number(updated.id),
        reason: '复核确认缺测，留下补测交办',
        status: 'open',
        assignee: '采样员',
        createdAt: at,
        updatedAt: at,
      }
      saveWorkflow(state)
    }
    return {
      ok: true,
      verdict,
      verdictLabel: label,
      message: '该时段浓度缺测，已单独留下补测交办，可转给采样员补办；不生成异常采用单。',
    }
  }

  saveWorkflow(state)
  return {
    ok: true,
    verdict,
    verdictLabel: label,
    message: `复核完成：浓度 ${parseConcentration(updated['浓度值'])} 低于试验阈值 ${TRIAL_THRESHOLD}，判定正常，已确认记录。`,
  }
}

export interface RoundAdoptionResult extends ActionResult {
  sheetId?: string
  message: string
  basisValues: number[]
  pendingCorrectionIds: string[]
}

/**
 * 年度汇总「办理本轮采用」。
 * 规则：同一口径只采用一套有明确受理凭据的完整时段材料；
 * 已受理原据（76）不因晚到的已核实边界值（75）自动替换，
 * 晚到报告对应为「待核更正」；同一轮重复办理结果幂等，不混加历史异常量。
 */
export function processRoundAdoption(key: string): RoundAdoptionResult {
  const board = syncAirWorkflow()
  const state = loadWorkflow()
  const sheet = state.sheets[key]
  if (!sheet) {
    return { ok: false, message: '没有找到该时段已受理的异常采用单，请先在空气质量页面完成站点日复核。', basisValues: [], pendingCorrectionIds: [] }
  }
  const view = board.sheets.find((s) => s.key === key) ?? toSheetView(sheet)
  const at = nowIso()
  const round = sheet.period

  const pending = sheet.corrections.filter((c) => c.status === 'pending')
  const acceptedCorrection = sheet.closedByCorrectionId
    ? sheet.corrections.find((c) => c.id === sheet.closedByCorrectionId && c.status === 'accepted')
    : undefined

  let basisValues: number[]
  let exceedCount: number
  let message: string

  if (acceptedCorrection) {
    basisValues = [acceptedCorrection.value]
    exceedCount = 0
    message = `本轮采用已按核验通过的更正读数 ${acceptedCorrection.value}（等于阈值 ${TRIAL_THRESHOLD}，临界）办理，原采用单 ${sheet.id} 已正式结案；该时段不再计超标异常。`
  } else {
    basisValues = view.basisValues.length ? view.basisValues : sheet.readings.filter((r) => r.verdict === 'exceed').map((r) => r.value)
    exceedCount = basisValues.filter((v) => v > TRIAL_THRESHOLD).length
    const criticalValues = view.criticalValues
    if (pending.length > 0) {
      const corrText = pending.map((c) => `补报 ${c.value}（${c.verified ? '已核实' : '待核实'}，${VERDICT_LABEL[c.value === TRIAL_THRESHOLD ? 'critical' : c.value > TRIAL_THRESHOLD ? 'exceed' : 'normal']}）`).join('、')
      message = `本轮采用仍依据受理凭据 ${sheet.credential.no} 的完整时段原读数 ${basisValues.join('、')}（高于阈值 ${TRIAL_THRESHOLD}，超标 ${exceedCount} 条）；同站同时段晚到报告 ${corrText} 已与本单对应，登记为「待核更正」，未替换原据、未并入本轮异常量；临界读数 ${criticalValues.join('、') || '—'} 已分开留档。采用单保持已受理、未结案。`
    } else {
      message = `本轮采用依据受理凭据 ${sheet.credential.no} 的完整时段材料：超标读数 ${basisValues.join('、')}（>${TRIAL_THRESHOLD}，异常 ${exceedCount} 条）；等于 ${TRIAL_THRESHOLD} 的临界读数 ${criticalValues.join('、') || '无'} 已分开核算。采用单 ${sheet.id} 本轮办理完成。`
    }
  }

  const previous = sheet.roundResults[round]
  const reprocessCount = previous ? previous.reprocessCount + 1 : 0
  sheet.roundResults[round] = {
    round: roundLabelOf(round),
    processedAt: at,
    basisRowIds: acceptedCorrection
      ? [acceptedCorrection.rowId]
      : sheet.readings.filter((r) => r.role === 'original' && r.verdict === 'exceed').map((r) => r.rowId),
    basisValues,
    exceedCount,
    criticalCount: view.criticalReadings.length,
    pendingCorrectionIds: pending.map((c) => c.id),
    message,
    reprocessCount,
  }
  sheet.events.push(newEvent(
    previous ? '再次办理本轮采用' : '办理本轮采用',
    previous
      ? `第 ${reprocessCount + 1} 次核对同一轮（${round}）晚到报告与已受理结果的对应关系，采用口径与异常量保持不变。`
      : message,
    at,
  ))
  sheet.updatedAt = at
  saveWorkflow(state)

  return { ok: true, sheetId: sheet.id, message, basisValues, pendingCorrectionIds: pending.map((c) => c.id) }
}

/** 复核员对待核更正作出正式裁决（独立于「办理本轮采用」）。 */
export function resolveCorrection(correctionId: string, decision: 'accept' | 'reject'): ActionResult {
  const state = loadWorkflow()
  for (const sheet of Object.values(state.sheets)) {
    const correction = sheet.corrections.find((c) => c.id === correctionId)
    if (!correction) continue
    const at = nowIso()
    if (decision === 'accept') {
      correction.status = 'accepted'
      correction.resolvedAt = at
      correction.resolution = `采纳补报读数 ${correction.value}`
      sheet.status = 'closed'
      sheet.closedByCorrectionId = correction.id
      sheet.events.push(newEvent('采纳更正并结案', `已接纳 ${correction.rowId} 号记录的补报值 ${correction.value}（临界），异常采用单 ${sheet.id} 正式结束原件；本轮口径转为临界。`, at))
      sheet.updatedAt = at
      saveWorkflow(state)
      return { ok: true, message: `已采纳更正读数 ${correction.value}，原异常采用单 ${sheet.id} 已正式结案。` }
    }
    correction.status = 'rejected'
    correction.resolvedAt = at
    correction.resolution = '维持已受理原据'
    const basisText = sheet.readings
      .filter((r) => r.role === 'original' && r.verdict === 'exceed')
      .map((r) => r.value)
      .join('、')
    sheet.events.push(newEvent('维持原据', `待核更正 ${correction.id} 经核对不予替换，采用单 ${sheet.id} 仍依据已受理原读数 ${basisText}。`, at))
    sheet.updatedAt = at
    saveWorkflow(state)
    return { ok: true, message: `已维持原受理依据，更正 ${correction.value} 留档为已驳回，采用单 ${sheet.id} 继续有效。` }
  }
  return { ok: false, message: `没有找到更正记录 ${correctionId}` }
}

/** 把缺测时段的补测交办转给采样员。 */
export function assignRetask(retaskId: string, assignee = '采样员'): ActionResult & { credentialNo?: string } {
  const state = loadWorkflow()
  const item = state.retasks[retaskId]
  if (!item) return { ok: false, message: `没有找到补测交办 ${retaskId}` }
  if (item.status === 'assigned' && item.credential) {
    return { ok: true, message: `该缺测时段已交办给${item.assignee}，交办凭据 ${item.credential.no}。`, credentialNo: item.credential.no }
  }
  const at = nowIso()
  const credentialNo = `JB-${item.id.replace(/^BC-/, '')}`
  item.status = 'assigned'
  item.assignee = assignee
  item.credential = { no: credentialNo, at, by: '年度汇总复核员', kind: '交办凭据' }
  item.updatedAt = at
  saveWorkflow(state)
  return { ok: true, credentialNo, message: `缺测时段「${item.station} · ${item.pollutant} · ${item.period}」已转给${assignee}补办，交办凭据 ${credentialNo}。` }
}

/** 供测试 / 调试使用：重置空气质量复核台账。 */
export function resetAirWorkflowState(): void {
  resetWorkflow()
}

export { TRIAL_THRESHOLD, roundLabelOf }
