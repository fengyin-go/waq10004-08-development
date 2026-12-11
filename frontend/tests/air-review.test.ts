import { describe, it, expect, beforeEach } from 'vitest'
import { saveRows, resetRows } from '@/data/local-store'
import { resetWorkflow } from '@/data/air-workflow'
import {
  TRIAL_THRESHOLD,
  verdictOf,
  groupKeyOf,
  parseConcentration,
  type AirVerdict,
} from '@/domain/airquality'
import type { EntryRow } from '@/data/types'
import {
  syncAirWorkflow,
  completeAirReview,
  processRoundAdoption,
  resolveCorrection,
  assignRetask,
  resetAirWorkflowState,
} from '@/api/air-review-service'

function airRow(partial: Partial<EntryRow> & { id: number }): EntryRow {
  return {
    status: '待确认',
    pending: true,
    abnormal: false,
    监测站点: '东湾',
    污染物: 'PM2.5',
    浓度值: '76',
    采样时段: '2026-12-01 08:00-09:00',
    登记编号: `AIRQ-${partial.id}`,
    负责人: '值班员',
    生效版本: 'v1',
    附注: '',
    ...partial,
  } as EntryRow
}

// 东湾同一时段：原值 76（超标）；现场员后来补报已核实的 75（临界）。
const DW_KEY = `${'东湾'}\u0001PM2.5\u00012026-12-01 08:00-09:00`

function scenarioRows(withLateReport = true): EntryRow[] {
  const rows: EntryRow[] = [
    airRow({ id: 1, 浓度值: '76', 登记编号: 'AIRQ-DW-ORIG', 附注: '东湾同日时段原值' }),
    airRow({
      id: 3,
      监测站点: '北港',
      浓度值: '75',
      登记编号: 'AIRQ-BG-BOUND',
      附注: '恰好边界',
    }),
    airRow({
      id: 4,
      监测站点: '西林',
      污染物: 'PM10',
      浓度值: '',
      登记编号: 'AIRQ-XL-MISS',
      附注: '缺测时段，待补测',
      缺测标记: '缺测',
    }),
    airRow({
      id: 5,
      监测站点: '南屿',
      浓度值: '82',
      登记编号: 'AIRQ-NY-ANOM',
      附注: '东湾以外同日有效异常',
    }),
  ]
  if (withLateReport) {
    rows.push(
      airRow({
        id: 2,
        浓度值: '75',
        登记编号: 'AIRQ-DW-LATE',
        负责人: '现场员',
        生效版本: 'v2',
        报告类型: '迟到补报',
        核实状态: '已核实',
        附注: '现场员补报已核实边界值',
      }),
    )
  }
  return rows
}

describe('空气质量站点日阈值复核', () => {
  beforeEach(() => {
    resetRows('airquality')
    resetWorkflow()
    resetAirWorkflowState()
  })

  it('试验阈值固定为 75：等于 75 临界，高于 75 超标，低于 75 正常', () => {
    expect(TRIAL_THRESHOLD).toBe(75)
    const verdict = (value: string): AirVerdict =>
      verdictOf(airRow({ id: 1, 浓度值: value }))
    expect(verdict('74')).toBe('normal')
    expect(verdict('75')).toBe('critical')
    expect(verdict('75.0')).toBe('critical')
    expect(verdict('76')).toBe('exceed')
    expect(verdict('105')).toBe('exceed')
    expect(parseConcentration('76μg/m³')).toBe(76)
    expect(verdict('')).toBe('missing')
  })

  it('采用单按 同一站 + 同一污染物 + 采样时段 核算，75 与高于 75 分开', () => {
    const a = airRow({ id: 1 })
    const b = airRow({ id: 2, 浓度值: '75' })
    const otherPeriod = airRow({ id: 3, 采样时段: '2026-12-01 09:00-10:00' })
    const otherPollutant = airRow({ id: 4, 污染物: 'PM10' })
    expect(groupKeyOf(a)).toBe(groupKeyOf(b))
    expect(groupKeyOf(a)).not.toBe(groupKeyOf(otherPeriod))
    expect(groupKeyOf(a)).not.toBe(groupKeyOf(otherPollutant))
  })

  it('76 复核后形成带受理凭据的异常采用单，75 留在临界记录且不建单', () => {
    saveRows('airquality', scenarioRows(false))
    const board0 = syncAirWorkflow()
    expect(board0.sheets).toHaveLength(0)

    const r76 = completeAirReview(1)
    expect(r76.ok).toBe(true)
    expect(r76.verdict).toBe('exceed')
    expect(r76.sheetId).toContain('YC-')
    expect(r76.credentialNo).toContain('SL-')

    const r75 = completeAirReview(3)
    expect(r75.ok).toBe(true)
    expect(r75.verdict).toBe('critical')
    expect(r75.sheetId).toBeUndefined()

    const board = syncAirWorkflow()
    expect(board.sheets).toHaveLength(1)
    const dw = board.sheets.find((s) => s.key === DW_KEY)!
    expect(dw).toBeTruthy()
    expect(dw.status).toBe('accepted')
    expect(dw.credential.no).toBe(r76.credentialNo)
    expect(dw.basisValues).toEqual([76])
    expect(dw.criticalValues).toEqual([]) // 北港 75 属于另一个口径
    expect(board.reviewedCriticalRows.map((b) => Number(b.row.id))).toContain(3)
  })

  it('东湾已受理单遇已核实迟到 75：本轮仍依据原 76 并留待核更正，重复办理不混加', () => {
    // 第一阶段：只有原值 76，复核并受理采用单。
    saveRows('airquality', scenarioRows(false))
    completeAirReview(1)
    let board = syncAirWorkflow()
    const sheetId = board.sheets.find((s) => s.key === DW_KEY)!.id

    // 第二阶段：同站同时段迟到补报已核实 75（模拟现场员补报后刷新）。
    saveRows('airquality', scenarioRows(true))
    board = syncAirWorkflow()
    const dw = board.sheets.find((s) => s.key === DW_KEY)!
    expect(dw.status).toBe('accepted') // 已受理但没有结案
    expect(dw.corrections).toHaveLength(1)
    const correction = dw.corrections[0]
    expect(correction.value).toBe(75)
    expect(correction.verified).toBe(true)
    expect(correction.status).toBe('pending')
    expect(dw.pendingCorrections.map((c) => c.id)).toContain(correction.id)

    // 复核员在年度汇总办理本轮采用 —— 分支 A：仍按原 76，留下待核更正。
    const result = processRoundAdoption(DW_KEY)
    expect(result.ok).toBe(true)
    expect(result.basisValues).toEqual([76])
    expect(result.message).toContain('76')
    expect(result.message).toContain('75')
    expect(result.message).toContain('待核更正')
    expect(result.message).toContain('受理凭据')

    board = syncAirWorkflow()
    const after = board.sheets.find((s) => s.key === DW_KEY)!
    expect(after.status).toBe('accepted') // 没有被 75 结束
    expect(after.roundResults['2026-12-01 08:00-09:00'].exceedCount).toBe(1)
    expect(after.roundResults['2026-12-01 08:00-09:00'].basisValues).toEqual([76])
    expect(after.corrections[0].status).toBe('pending')

    // 补报一个边界值后再办一次原采用：幂等，异常量不叠加。
    const again = processRoundAdoption(DW_KEY)
    expect(again.ok).toBe(true)
    expect(again.basisValues).toEqual([76])
    const round = after.roundResults['2026-12-01 08:00-09:00']
    expect(round.reprocessCount).toBe(1)
    expect(Object.keys(after.roundResults)).toHaveLength(1)
    const events = after.events.filter((e) => e.action === '办理本轮采用' || e.action === '再次办理本轮采用')
    expect(events.length).toBe(2)
    expect(sheetId).toBe(after.id)
  })

  it('显式采纳更正才会接纳 75 并正式结案原件（另一分支）', () => {
    saveRows('airquality', scenarioRows(true))
    completeAirReview(1)
    syncAirWorkflow()
    const board = syncAirWorkflow()
    const cid = board.sheets.find((s) => s.key === DW_KEY)!.corrections[0].id

    const accepted = resolveCorrection(cid, 'accept')
    expect(accepted.ok).toBe(true)
    const result = processRoundAdoption(DW_KEY)
    expect(result.basisValues).toEqual([75])
    expect(result.message).toContain('正式结案')
    const dw = syncAirWorkflow().sheets.find((s) => s.key === DW_KEY)!
    expect(dw.status).toBe('closed')
    expect(dw.closedByCorrectionId).toBe(cid)
  })

  it('缺测时段单独留下补测交办并可转给采样员', () => {
    saveRows('airquality', scenarioRows(false))
    const board = syncAirWorkflow()
    expect(board.missingRows).toHaveLength(1)
    expect(board.retasks).toHaveLength(1)
    const retask = board.retasks[0]
    expect(retask.station).toBe('西林')
    expect(retask.status).toBe('open')

    const assigned = assignRetask(retask.id)
    expect(assigned.ok).toBe(true)
    expect(assigned.credentialNo).toMatch(/^JB-/)
    const after = syncAirWorkflow().retasks.find((r) => r.id === retask.id)!
    expect(after.status).toBe('assigned')
    expect(after.assignee).toBe('采样员')
    expect(after.credential?.no).toBe(assigned.credentialNo)
  })

  it('东湾以外站点的有效日异常可以独立采用，互不影响', () => {
    saveRows('airquality', scenarioRows(false))
    completeAirReview(1) // 东湾 76
    completeAirReview(5) // 南屿 82
    const board = syncAirWorkflow()
    expect(board.sheets.map((s) => s.key).sort()).toEqual([
      DW_KEY,
      `${'南屿'}\u0001PM2.5\u00012026-12-01 08:00-09:00`,
    ].sort())

    const nyKey = `${'南屿'}\u0001PM2.5\u00012026-12-01 08:00-09:00`
    const ny = processRoundAdoption(nyKey)
    expect(ny.ok).toBe(true)
    expect(ny.basisValues).toEqual([82])

    const dw = processRoundAdoption(DW_KEY)
    expect(dw.basisValues).toEqual([76])
    const refreshed = syncAirWorkflow()
    expect(refreshed.sheets.find((s) => s.key === nyKey)!.roundResults).toHaveProperty('2026-12-01 08:00-09:00')
    expect(refreshed.sheets.find((s) => s.key === DW_KEY)!.roundResults).toHaveProperty('2026-12-01 08:00-09:00')
  })

  it('可从记录上的受理凭据标记恢复已受理未结案的采用单', () => {
    const seeded = scenarioRows(false)
    seeded[0] = airRow({
      id: 1,
      浓度值: '76',
      采用单号: 'YC-DW-PM25-2026120108',
      受理凭据: 'SL-DW-PM25-2026120108',
      采用状态: '已受理',
    })
    saveRows('airquality', seeded)
    const board = syncAirWorkflow()
    expect(board.sheets).toHaveLength(1)
    const sheet = board.sheets[0]
    expect(sheet.id).toBe('YC-DW-PM25-2026120108')
    expect(sheet.credential.no).toBe('SL-DW-PM25-2026120108')
    expect(sheet.status).toBe('accepted')
  })

  it('数据集整体替换后旧口径台账被清理，不把历史异常量带到新轮', () => {
    saveRows('airquality', scenarioRows(false))
    completeAirReview(1)
    expect(syncAirWorkflow().sheets).toHaveLength(1)

    saveRows('airquality', [airRow({ id: 99, 监测站点: '全新站点', 浓度值: '90', 采样时段: '2027-01-01 00:00-01:00' })])
    const replaced = syncAirWorkflow()
    expect(replaced.sheets).toHaveLength(0) // 旧东湾口径随数据集替换被清理

    completeAirReview(99)
    const board = syncAirWorkflow()
    expect(board.sheets).toHaveLength(1)
    expect(board.sheets[0].station).toBe('全新站点')
    expect(board.sheets[0].basisValues).toEqual([90])
  })
})
