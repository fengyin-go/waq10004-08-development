<template>
  <section class="page summary-page" :data-module="meta.key" data-testid="summary-page">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">
          年度汇总办理空气质量异常采用单：按同一监测站点、同一污染物、同一采样时段核算；试验阈值 75，等于 75 留临界、高于 75 才列异常。
          已受理凭据的完整时段材料只采用一套，晚到补报核对对应关系后登记待核更正，缺测时段转采样员补办。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <section class="adoption-workspace" data-testid="adoption-workspace">
      <div class="workspace-head">
        <div>
          <h3>空气质量 · 异常采用单办理</h3>
          <p class="workspace-hint">逐单独立办理；东湾以外站点的有效日异常不受其他口径影响。同一轮重复办理结果幂等，历史异常量不与新轮时段混加。</p>
        </div>
        <div class="workspace-actions">
          <RouterLink class="btn" to="/airquality" data-testid="goto-airquality">返回空气质量复核</RouterLink>
          <button class="btn" type="button" data-testid="adoption-refresh" @click="reload">刷新核对晚到报告</button>
        </div>
      </div>

      <div class="adoption-stats" data-testid="adoption-stats">
        <span class="pill">采用单 {{ board?.stats.sheets ?? 0 }}</span>
        <span class="pill warn">待核更正 {{ board?.stats.pendingCorrections ?? 0 }}</span>
        <span class="pill gray">缺测交办 {{ board?.stats.openRetasks ?? 0 }} 待转交</span>
        <span class="pill danger">超标读数 {{ board?.stats.exceed ?? 0 }}（全量历史口径，仅作看板）</span>
      </div>

      <p v-if="message" class="inline-message" :class="message.kind" data-testid="summary-message" role="status">
        {{ message.text }}
      </p>

      <div v-if="!board?.sheets.length" class="workspace-empty" data-testid="adoption-empty">
        暂无可办理的异常采用单。请先在
        <RouterLink to="/airquality">空气质量页面</RouterLink>
        对浓度高于 {{ TRIAL_THRESHOLD }} 的站点日记录点击「确认记录」完成异常复核。
      </div>

      <article
        v-for="sheet in board?.sheets ?? []"
        :key="sheet.id"
        class="adoption-card"
        :class="{ focused: focusKey === sheet.key }"
        :data-testid="`adoption-card-${sheet.id}`"
        :data-key="sheet.key"
      >
        <header class="adoption-card-head">
          <div>
            <h4 data-testid="adoption-sheet-id">{{ sheet.id }}</h4>
            <p class="adoption-dimensions">
              <span data-testid="adoption-station">{{ sheet.station }}</span>
              ｜<span>{{ sheet.pollutant }}</span>
              ｜<span data-testid="adoption-period">{{ sheet.period }}</span>
              ｜<span>{{ sheet.round }}</span>
            </p>
          </div>
          <span class="sheet-status" :class="sheet.status === 'closed' ? 'closed' : sheet.pendingCorrections.length ? 'correction' : 'accepted'" data-testid="adoption-status">
            {{ sheet.statusText }}
          </span>
        </header>

        <div class="credential-line" data-testid="adoption-credential">
          受理凭据：<b>{{ sheet.credential.no }}</b>
          ｜受理时间：{{ formatTime(sheet.credential.at) }}
          ｜受理人：{{ sheet.credential.by }}
        </div>

        <div class="reading-grid">
          <div class="reading-col exceed-col">
            <h5>超标依据（浓度 &gt; {{ TRIAL_THRESHOLD }}）</h5>
            <table class="mini-table">
              <thead><tr><th>记录</th><th>读数</th><th>来源</th><th>核实</th></tr></thead>
              <tbody>
                <tr v-for="r in sheet.exceedReadings" :key="`e-${r.rowId}`" :data-testid="`sheet-exceed-row-${r.rowId}`">
                  <td>{{ r.registrationNo || r.rowId }}</td>
                  <td class="num exceed-text">{{ r.value }}</td>
                  <td>{{ r.reportKind }}{{ r.role === 'supplement' ? '（晚到）' : '' }}</td>
                  <td>{{ r.verified ? '已核实' : '—' }}</td>
                </tr>
                <tr v-if="!sheet.exceedReadings.length"><td colspan="4" class="muted">本单当前无超标读数</td></tr>
              </tbody>
            </table>
          </div>
          <div class="reading-col critical-col">
            <h5>临界分离（浓度 = {{ TRIAL_THRESHOLD }}）</h5>
            <table class="mini-table">
              <thead><tr><th>记录</th><th>读数</th><th>来源</th><th>核实</th></tr></thead>
              <tbody>
                <tr v-for="r in sheet.criticalReadings" :key="`c-${r.rowId}`" :data-testid="`sheet-critical-row-${r.rowId}`">
                  <td>{{ r.registrationNo || r.rowId }}</td>
                  <td class="num critical-text">{{ r.value }}</td>
                  <td>{{ r.reportKind }}{{ r.role === 'supplement' ? '（晚到）' : '' }}</td>
                  <td>{{ r.verified ? '已核实' : '—' }}</td>
                </tr>
                <tr v-if="!sheet.criticalReadings.length"><td colspan="4" class="muted">无临界读数</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-if="sheet.pendingCorrections.length" class="correction-box" data-testid="correction-box">
          <h5>晚到报告与已受理结果的对应核对</h5>
          <p class="correction-summary">
            同一站、同一污染物、同一时段存在晚到补报：
            <b v-for="(c, idx) in sheet.pendingCorrections" :key="c.id">
              <span data-testid="pending-correction-value">{{ c.value }}</span>（{{ c.verified ? '已核实' : '待核实' }}，{{ c.reportKind }}）<template v-if="idx < sheet.pendingCorrections.length - 1">；</template>
            </b>
            。该补报与本已受理采用单对应，本轮办理仍以受理凭据下的原读数
            <b data-testid="adoption-basis-values">{{ sheet.basisValues.join('、') }}</b>
            为依据，补报值登记为<span class="correction-tag">待核更正</span>，不自动替换原件、不与本轮时段混加。
          </p>
          <div v-for="c in sheet.corrections.filter(x => x.status === 'pending')" :key="c.id" class="correction-row" :data-testid="`correction-${c.id}`">
            <div class="correction-info">
              <strong>待核更正 {{ c.id }}</strong>
              <span>对应记录 #{{ c.rowId }} ｜ 补报浓度 {{ c.value }} ｜ {{ c.verified ? '已核实' : '未核实' }} ｜ {{ c.note }}</span>
            </div>
            <div class="correction-actions">
              <button class="btn small" type="button" :data-testid="`accept-correction-${c.id}`" @click="resolveCorrectionItem(c.id, 'accept')">
                采纳更正（按 {{ c.value }} 临界结案原件）
              </button>
              <button class="btn small ghost" type="button" :data-testid="`reject-correction-${c.id}`" @click="resolveCorrectionItem(c.id, 'reject')">
                维持原据（仍按 {{ sheet.basisValues.join('、') }}）
              </button>
            </div>
          </div>
        </div>

        <div v-if="latestRound(sheet)" class="round-result" data-testid="round-result">
          <h5>本轮采用办理结果</h5>
          <p data-testid="round-result-message">{{ latestRound(sheet)!.message }}</p>
          <p class="round-meta">
            轮次：{{ latestRound(sheet)!.round }} ｜ 办理时间：{{ formatTime(latestRound(sheet)!.processedAt) }}
            ｜ 依据读数：{{ latestRound(sheet)!.basisValues.join('、') || '—' }}
            ｜ 超标 {{ latestRound(sheet)!.exceedCount }} 条 / 临界 {{ latestRound(sheet)!.criticalCount }} 条
            <template v-if="latestRound(sheet)!.reprocessCount > 0">｜已重复核对 {{ latestRound(sheet)!.reprocessCount + 1 }} 次，结果不叠加</template>
          </p>
        </div>

        <footer class="adoption-card-actions">
          <button
            class="btn primary"
            type="button"
            :data-testid="`process-adoption-${sheet.id}`"
            @click="processSheet(sheet)"
          >
            办理本轮采用
          </button>
          <span class="action-hint" data-testid="process-hint">
            同一时段仅采用一套有受理凭据的完整材料<template v-if="latestRound(sheet)">；本轮已核对 {{ latestRound(sheet)!.reprocessCount + 1 }} 次，结果幂等不叠加</template>
          </span>
        </footer>
      </article>

      <section class="summary-retask" data-testid="summary-retask-board">
        <h3>缺测时段补测交办</h3>
        <div v-if="!board?.retasks.length" class="workspace-empty small">暂无缺测交办。</div>
        <article v-for="item in board?.retasks ?? []" :key="item.id" class="retask-row" :data-testid="`summary-retask-${item.id}`">
          <div class="retask-main">
            <strong>{{ item.station }} · {{ item.pollutant }} · {{ item.period }}</strong>
            <p>{{ item.reason }}</p>
            <p v-if="item.credential" class="retask-credential">交办凭据 {{ item.credential.no }} ｜ 承办 {{ item.assignee }} ｜ {{ formatTime(item.credential.at) }}</p>
          </div>
          <span class="sheet-status" :class="item.status === 'assigned' ? 'closed' : 'correction'">{{ item.statusText }}</span>
          <button class="btn small primary" type="button" :data-testid="`summary-retask-assign-${item.id}`" :disabled="item.status === 'assigned'" @click="assignRetaskItem(item)">
            {{ item.status === 'assigned' ? '已转给采样员' : '转给采样员补办' }}
          </button>
        </article>
      </section>
    </section>

    <!-- 年度汇总模块自身的登记台账（共享工作台能力） -->
    <section class="generic-summary" data-testid="summary-entries">
      <h3 class="generic-title">年度汇总登记台账</h3>
      <div class="stat-row">
        <article v-for="item in stats" :key="item.label" class="stat-card">
          <span class="stat-label">{{ item.label }}</span>
          <strong class="stat-value">{{ item.value }}</strong>
        </article>
      </div>

      <p class="status-legend">
        <span v-for="item in statusSummary" :key="item.status" class="legend-item">{{ item.status }}：{{ item.count }}</span>
      </p>

      <form class="filter-bar" @submit.prevent="reloadGeneric">
        <label v-for="field in filterFields" :key="field" class="filter-item">
          <span>{{ field }}</span>
          <input v-model="genericFilters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
        </label>
        <button class="btn" data-testid="query" type="submit">查询</button>
        <button class="btn ghost" data-testid="reset" type="button" @click="resetGenericFilters">重置条件</button>
      </form>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th v-for="column in meta.fields" :key="column">{{ column }}</th>
              <th>当前状态</th>
              <th>可执行动作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in genericRows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
              <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
              <td>{{ row.status }}</td>
              <td class="row-actions">
                <button
                  v-for="action in meta.actions"
                  :key="action"
                  class="link"
                  type="button"
                  :data-testid="`action-${row.id}-${action}`"
                  @click="runGenericAction(action, row)"
                >
                  {{ action }}
                </button>
              </td>
            </tr>
            <tr v-if="!genericRows.length">
              <td :colspan="meta.fields.length + 2" class="empty-state">暂无{{ meta.name }}数据，可先登记{{ meta.entity }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer class="page-foot">
        <span>共 {{ genericTotal }} 条{{ meta.name }}记录</span>
        <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
      </footer>
    </section>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import {
  assignRetask,
  processRoundAdoption,
  resolveCorrection,
  syncAirWorkflow,
  type AirBoard,
  type RetaskView,
  type SheetView,
} from '@/api/air-review-service'
import { TRIAL_THRESHOLD } from '@/domain/airquality'
import type { EntryRow } from '@/data/types'

const meta = moduleMeta('summary')
const filterFields = meta.fields.slice(0, 3)
const route = useRoute()

const board = ref<AirBoard | null>(null)
const message = ref<{ kind: 'ok' | 'error'; text: string } | null>(null)
const focusKey = ref(String(route.query.sheet ?? ''))

// 年度汇总模块自身台账
const genericRows = ref<EntryRow[]>([])
const genericTotal = ref(0)
const genericFilters = ref<Record<string, string>>({})
const errorMessage = ref('')
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

const stats = computed(() => [
  { label: meta.metrics[0], value: genericTotal.value },
  { label: meta.metrics[1], value: genericRows.value.filter((row) => row.status === meta.statuses[1]).length },
  { label: meta.metrics[2], value: genericRows.value.filter((row) => row.status === '已确认').length },
])

const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: genericRows.value.filter((row) => String(row.status) === status).length,
  })),
)

function latestRound(sheet: SheetView) {
  const record = sheet.roundResults[sheet.period]
  return record ?? Object.values(sheet.roundResults).sort((a, b) => (a.processedAt < b.processedAt ? 1 : -1))[0] ?? null
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function reload() {
  board.value = syncAirWorkflow()
  if (focusKey.value) {
    await Promise.resolve()
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-key="${CSS.escape(focusKey.value)}"]`)
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }
}

function reloadGeneric() {
  const payload = listEntries(meta.key, genericFilters.value)
  genericRows.value = payload.items
  genericTotal.value = payload.total
}

function resetGenericFilters() {
  genericFilters.value = {}
  reloadGeneric()
}

function processSheet(sheet: SheetView) {
  const result = processRoundAdoption(sheet.key)
  message.value = { kind: result.ok ? 'ok' : 'error', text: result.message }
  void reload()
}

function resolveCorrectionItem(correctionId: string, decision: 'accept' | 'reject') {
  const result = resolveCorrection(correctionId, decision)
  message.value = { kind: result.ok ? 'ok' : 'error', text: result.message }
  void reload()
}

function assignRetaskItem(item: RetaskView) {
  const result = assignRetask(item.id)
  message.value = { kind: result.ok ? 'ok' : 'error', text: result.message }
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, genericFilters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    reloadGeneric()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runGenericAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    reloadGeneric()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

watch(
  () => route.query.sheet,
  (value) => {
    focusKey.value = String(value ?? '')
    void reload()
  },
)

onMounted(() => {
  void reload()
  reloadGeneric()
})
</script>

<style scoped>
.adoption-workspace {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 18px;
  margin: 14px 0 22px;
  box-shadow: 0 6px 24px rgb(16 24 40 / 5%);
}
.workspace-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.workspace-head h3 { margin: 0 0 6px; font-size: 20px; }
.workspace-hint { margin: 0; font-size: 12.5px; color: var(--muted); max-width: 760px; line-height: 1.7; }
.workspace-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.adoption-stats { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0; }
.pill { border-radius: 999px; padding: 4px 12px; font-size: 12px; font-weight: 600; background: #dbeafe; color: #1d4ed8; }
.pill.warn { background: #f3e8ff; color: #6b21a8; }
.pill.gray { background: #e2e8f0; color: #475569; }
.pill.danger { background: #fee2e2; color: #b91c1c; }
.inline-message { border-radius: 8px; padding: 10px 14px; font-size: 13px; line-height: 1.7; margin: 0 0 14px; border: 1px solid; }
.inline-message.ok { background: #ecfdf3; border-color: #86efac; color: #166534; }
.inline-message.error { background: #fef3f2; border-color: #fda29b; color: #b42318; }
.workspace-empty { border: 1px dashed var(--border); border-radius: 10px; padding: 22px; text-align: center; color: var(--muted); font-size: 13px; line-height: 1.9; }
.workspace-empty.small { padding: 12px; }
.adoption-card { border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 16px; background: #fcfdfd; display: flex; flex-direction: column; gap: 12px; }
.adoption-card.focused { outline: 3px solid #ab6e29; outline-offset: 2px; }
.adoption-card-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; flex-wrap: wrap; }
.adoption-card-head h4 { margin: 0; font-size: 17px; font-family: 'IBM Plex Mono', monospace; }
.adoption-dimensions { margin: 4px 0 0; font-size: 13px; color: #334155; font-weight: 600; }
.sheet-status { border-radius: 999px; padding: 3px 12px; font-size: 12px; font-weight: 700; white-space: nowrap; background: #e0e7ff; color: #3730a3; }
.sheet-status.accepted { background: #dbeafe; color: #1d4ed8; }
.sheet-status.correction { background: #f3e8ff; color: #6b21a8; }
.sheet-status.closed { background: #dcfce7; color: #166534; }
.credential-line { font-size: 12.5px; color: var(--muted); background: #f8fafc; border-radius: 8px; padding: 8px 12px; }
.reading-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.reading-col h5 { margin: 0 0 6px; font-size: 13px; }
.exceed-col h5 { color: #b91c1c; }
.critical-col h5 { color: #b45309; }
.mini-table { width: 100%; border-collapse: collapse; background: #fff; }
.mini-table th, .mini-table td { border: 1px solid var(--border); padding: 6px 8px; font-size: 12px; text-align: left; }
.num { font-family: 'IBM Plex Mono', monospace; font-weight: 700; }
.exceed-text { color: #b91c1c; }
.critical-text { color: #b45309; }
.muted { color: var(--muted); }
.correction-box { border: 1px solid #e9d5ff; background: #faf5ff; border-radius: 10px; padding: 12px 14px; }
.correction-box h5 { margin: 0 0 6px; font-size: 14px; color: #6b21a8; }
.correction-summary { margin: 0 0 10px; font-size: 13px; line-height: 1.8; color: #4c1d95; }
.correction-tag { background: #7c3aed; color: #fff; border-radius: 6px; padding: 1px 8px; font-size: 12px; font-weight: 700; }
.correction-row { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; background: #fff; border: 1px solid #e9d5ff; border-radius: 8px; padding: 10px 12px; margin-top: 8px; }
.correction-info { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: #5b21b6; flex: 1; min-width: 260px; }
.correction-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.round-result { border: 1px solid #bbf7d0; background: #f0fdf4; border-radius: 10px; padding: 12px 14px; }
.round-result h5 { margin: 0 0 6px; font-size: 14px; color: #166534; }
.round-result p { margin: 0; font-size: 13px; line-height: 1.8; color: #14532d; }
.round-meta { margin-top: 6px !important; font-size: 12px !important; color: #166534 !important; opacity: 0.85; }
.adoption-card-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.action-hint { font-size: 12px; color: var(--muted); }
.summary-retask { margin-top: 18px; border-top: 1px dashed var(--border); padding-top: 14px; }
.summary-retask h3 { font-size: 16px; margin: 0 0 10px; }
.retask-row { display: grid; grid-template-columns: 1fr auto auto; gap: 12px; align-items: center; border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; margin-bottom: 8px; background: #fcfdfd; }
.retask-main strong { font-size: 13.5px; }
.retask-main p { margin: 3px 0 0; font-size: 12px; color: var(--muted); }
.retask-credential { color: #166534 !important; }
.generic-summary { margin-top: 26px; }
.generic-title { font-size: 18px; margin: 0 0 12px; }
.btn.small { min-height: auto; padding: 5px 12px; font-size: 12px; }
@media (max-width: 900px) {
  .reading-grid { grid-template-columns: 1fr; }
  .retask-row { grid-template-columns: 1fr; }
}
</style>
