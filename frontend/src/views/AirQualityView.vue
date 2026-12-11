<template>
  <section class="page air-page" :data-module="meta.key" data-testid="airquality-page">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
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

    <div class="threshold-banner" data-testid="threshold-rule">
      <strong>站点日复核规则</strong>
      <span>{{ THRESHOLD_RULE_TEXT }}</span>
      <span class="threshold-pill">试验阈值 {{ TRIAL_THRESHOLD }}</span>
    </div>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <div class="review-stat-row" data-testid="air-review-stats">
      <article class="review-stat exceed" data-testid="air-stat-exceed">
        <span>超标异常（&gt;{{ TRIAL_THRESHOLD }}）</span><strong>{{ board?.stats.exceed ?? 0 }}</strong>
      </article>
      <article class="review-stat critical" data-testid="air-stat-critical">
        <span>临界记录（={{ TRIAL_THRESHOLD }}）</span><strong>{{ board?.stats.critical ?? 0 }}</strong>
      </article>
      <article class="review-stat missing" data-testid="air-stat-missing">
        <span>缺测时段</span><strong>{{ board?.stats.missing ?? 0 }}</strong>
      </article>
      <article class="review-stat sheet" data-testid="air-stat-sheets">
        <span>异常采用单</span><strong>{{ board?.stats.sheets ?? 0 }}</strong>
      </article>
      <article class="review-stat correction" data-testid="air-stat-corrections">
        <span>待核更正</span><strong>{{ board?.stats.pendingCorrections ?? 0 }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <p v-if="message" class="inline-message" :class="message.kind" data-testid="air-message" role="status">
      {{ message.text }}
    </p>

    <form class="filter-bar" @submit.prevent="applyFilters">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <label class="filter-item">
        <span>采样时段</span>
        <input v-model="filters['采样时段']" data-testid="filter-采样时段" placeholder="按采样时段检索" />
      </label>
      <label class="filter-item">
        <span>复核判定</span>
        <select v-model="verdictFilter" data-testid="filter-verdict">
          <option value="">全部判定</option>
          <option value="exceed">超标（&gt;75）</option>
          <option value="critical">临界（=75）</option>
          <option value="normal">正常（&lt;75）</option>
          <option value="missing">缺测</option>
          <option value="unknown">未登记浓度</option>
        </select>
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll air-table-scroll">
      <table class="data-table air-table">
        <thead>
          <tr>
            <th v-for="column in meta.fields" :key="column">{{ column }}</th>
            <th>复核判定</th>
            <th>当前状态</th>
            <th>可执行动作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="br in visibleRows"
            :key="String(br.row.id)"
            :data-testid="`row-${br.row.id}`"
            :data-status="String(br.row.status)"
            :data-verdict="br.verdict"
            v-memo="[br.row.status, br.row.pending, br.row.abnormal, br.verdict, String(br.row['复核结论'] ?? ''), String(br.row['复核时间'] ?? '')]"
          >
            <td v-for="column in meta.fields" :key="column">{{ br.row[column] ?? '—' }}</td>
            <td>
              <span class="verdict-badge" :class="`verdict-${br.verdict}`" :data-testid="`verdict-${br.row.id}`">
                {{ br.verdictLabel }}<template v-if="br.late"> · 补报</template>
              </span>
            </td>
            <td>{{ br.row.status }}</td>
            <td class="row-actions">
              <button
                class="link review-trigger"
                type="button"
                :data-testid="`action-${br.row.id}-确认记录`"
                @click="openReview(br)"
              >
                确认记录
              </button>
              <button
                class="link"
                type="button"
                :data-testid="`action-${br.row.id}-提交确认`"
                @click="runPlainAction('提交确认', br.row)"
              >
                提交确认
              </button>
              <button
                class="link danger-link"
                type="button"
                :data-testid="`action-${br.row.id}-撤回记录`"
                @click="runPlainAction('撤回记录', br.row)"
              >
                撤回记录
              </button>
            </td>
          </tr>
          <tr v-if="!visibleRows.length">
            <td :colspan="meta.fields.length + 3" class="empty-state">
              暂无符合条件的空气质量记录，可先登记{{ meta.entity }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 异常复核弹窗（独立子组件 + 模块级 UI store，打开时不重渲染大表） -->
    <AirReviewDialog :board-rows="board?.rows ?? []" @confirmed="handleReviewConfirmed" />

    <!-- 异常采用单概览：复核确认后形成，逐单可去年度汇总办理 -->
    <section class="work-section" data-testid="review-board">
      <div class="section-head">
        <h3>异常采用单（按站点 · 污染物 · 采样时段）</h3>
        <RouterLink class="btn small" to="/summary" data-testid="goto-summary">前往年度汇总办理</RouterLink>
      </div>
      <div v-if="!board?.sheets.length" class="section-empty" data-testid="review-board-empty">
        暂无已受理的异常采用单：对浓度高于 {{ TRIAL_THRESHOLD }} 的记录点击「确认记录」完成异常复核后，将自动形成采用单。
      </div>
      <div class="sheet-grid">
        <article v-for="sheet in board?.sheets ?? []" :key="sheet.id" class="sheet-card" :data-testid="`review-sheet-${sheet.id}`">
          <header>
            <strong data-testid="review-sheet-id">{{ sheet.id }}</strong>
            <span class="sheet-status" :class="sheet.status === 'closed' ? 'closed' : sheet.pendingCorrections.length ? 'correction' : 'accepted'" data-testid="review-sheet-status">
              {{ sheet.statusText }}
            </span>
          </header>
          <dl class="sheet-meta">
            <div><dt>监测站点</dt><dd>{{ sheet.station }}</dd></div>
            <div><dt>污染物</dt><dd>{{ sheet.pollutant }}</dd></div>
            <div><dt>采样时段</dt><dd>{{ sheet.period }}</dd></div>
            <div><dt>受理凭据</dt><dd>{{ sheet.credential.no }}</dd></div>
          </dl>
          <p class="sheet-basis" data-testid="review-sheet-basis">
            超标依据（&gt;{{ TRIAL_THRESHOLD }}）：
            <b v-if="sheet.basisValues.length">{{ sheet.basisValues.join('、') }}</b><b v-else>无</b>
            ；临界分离（={{ TRIAL_THRESHOLD }}）：
            <b>{{ sheet.criticalValues.join('、') || '无' }}</b>
          </p>
          <p v-if="sheet.pendingCorrections.length" class="sheet-correction-hint" data-testid="review-sheet-correction">
            存在 {{ sheet.pendingCorrections.length }} 条待核更正（晚到补报），年度汇总办理时按已受理原据核算。
          </p>
          <RouterLink class="btn small primary" :to="{ path: '/summary', query: { sheet: sheet.key } }" :data-testid="`goto-summary-${sheet.id}`">
            在年度汇总办理本轮采用
          </RouterLink>
        </article>
      </div>
    </section>

    <!-- 临界记录：恰好 75，单独留档 -->
    <section class="work-section" data-testid="critical-list">
      <div class="section-head">
        <h3>临界记录（浓度恰好 {{ TRIAL_THRESHOLD }}）</h3>
        <span class="section-count">已复核 / 关联口径 {{ board?.reviewedCriticalRows.length ?? 0 }} 条；全量临界 {{ board?.criticalRows.length ?? 0 }} 条，可用上方「复核判定=临界」筛选</span>
      </div>
      <div v-if="!board?.reviewedCriticalRows.length" class="section-empty" data-testid="critical-list-empty">
        暂无已复核的临界记录。浓度等于 {{ TRIAL_THRESHOLD }} 的记录经「确认记录」复核后会保留在这里，不进入异常采用单。
      </div>
      <div class="table-scroll compact">
        <table class="data-table mini-table">
          <thead><tr><th>登记编号</th><th>监测站点</th><th>污染物</th><th>采样时段</th><th>浓度</th><th>来源</th><th>复核结论</th></tr></thead>
          <tbody>
            <tr v-for="br in board?.reviewedCriticalRows ?? []" :key="`c-${br.row.id}`" :data-testid="`critical-row-${br.row.id}`">
              <td>{{ br.row['登记编号'] ?? br.row.id }}</td>
              <td>{{ br.row['监测站点'] }}</td>
              <td>{{ br.row['污染物'] }}</td>
              <td>{{ br.row['采样时段'] ?? '—' }}</td>
              <td><b>{{ br.row['浓度值'] }}</b></td>
              <td>{{ br.late ? '迟到补报' : '原报' }}{{ br.verified ? '（已核实）' : '' }}</td>
              <td>{{ String(br.row['复核结论'] ?? '临界') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 缺测时段 + 补测交办 -->
    <section class="work-section" data-testid="retask-board">
      <div class="section-head">
        <h3>缺测时段与补测交办</h3>
        <span class="section-count">缺测 {{ board?.missingRows.length ?? 0 }} 段 · 待转交 {{ board?.stats.openRetasks ?? 0 }} 件</span>
      </div>
      <div v-if="!board?.retasks.length" class="section-empty" data-testid="retask-empty">
        没有缺测时段；若某采样时段浓度缺失，复核时会在此单独留下补测交办。
      </div>
      <div class="retask-list">
        <article v-for="item in board?.retasks ?? []" :key="item.id" class="retask-card" :data-testid="`retask-item-${item.id}`">
          <div class="retask-main">
            <strong>{{ item.station }} · {{ item.pollutant }} · {{ item.period }}</strong>
            <p>{{ item.reason }}</p>
            <p class="retask-credential" v-if="item.credential">交办凭据：{{ item.credential.no }} ｜ 承办：{{ item.assignee }} ｜ {{ formatTime(item.credential.at) }}</p>
          </div>
          <span class="sheet-status" :class="item.status === 'assigned' ? 'closed' : 'correction'" data-testid="retask-status">{{ item.statusText }}</span>
          <button
            class="btn primary small"
            type="button"
            :data-testid="`retask-assign-${item.id}`"
            :disabled="item.status === 'assigned'"
            @click="assignRetaskItem(item)"
          >
            {{ item.status === 'assigned' ? '已转给采样员' : '转给采样员补办' }}
          </button>
        </article>
      </div>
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

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录（当前筛选 {{ visibleRows.length }} 条）</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import {
  assignRetask,
  syncAirWorkflow,
  type AirBoard,
  type BoardRow,
  type RetaskView,
  type ReviewCompletionResult,
} from '@/api/air-review-service'
import { TRIAL_THRESHOLD, THRESHOLD_RULE_TEXT } from '@/domain/airquality'
import type { EntryRow } from '@/data/types'
import AirReviewDialog from './AirReviewDialog.vue'
import { openReviewUi } from './air-review-ui'

const props = defineProps<{ moduleKey?: string }>()
const meta = moduleMeta(props.moduleKey ?? 'airquality')
const filterFields = meta.fields.slice(0, 3)

const board = ref<AirBoard | null>(null)
const total = ref(0)
const errorMessage = ref('')
const message = ref<{ kind: 'ok' | 'error'; text: string } | null>(null)
const filters = ref<Record<string, string>>({})
const appliedFilters = ref<Record<string, string>>({})
const verdictFilter = ref('')
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: (board.value?.rows ?? []).filter((b) => b.row.status === meta.statuses[1]).length },
  { label: meta.metrics[2], value: (board.value?.rows ?? []).filter((b) => b.row.status === '已确认').length },
])

const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: (board.value?.rows ?? []).filter((b) => String(b.row.status) === status).length,
  })),
)

const visibleRows = computed<BoardRow[]>(() => {
  const pairs = Object.entries(appliedFilters.value).filter(([, value]) => value.trim() !== '')
  return (board.value?.rows ?? []).filter((br) => {
    if (verdictFilter.value && br.verdict !== verdictFilter.value) return false
    return pairs.every(([field, value]) => String(br.row[field] ?? '').includes(value.trim()))
  })
})

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function reloadBoard() {
  // syncAirWorkflow 是纯本地计算 + 少量台账落盘；3000 行只做一次线性分组。
  board.value = syncAirWorkflow()
  total.value = board.value.stats.total
}

function applyFilters() {
  appliedFilters.value = { ...filters.value }
}

function resetFilters() {
  filters.value = {}
  appliedFilters.value = {}
  verdictFilter.value = ''
}

async function exportRows() {
  errorMessage.value = ''
  try {
    const exportFilters: Record<string, string> = { ...appliedFilters.value }
    await downloadEntries(meta.key, exportFilters)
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
    message.value = { kind: 'ok', text: result.message + '；可在列表中点击「确认记录」进行站点日阈值复核。' }
    await reloadBoard()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

/** 性能关键路径：只写弹窗 UI store，不写盘、不重建大表数据、父组件不重渲染。 */
function openReview(br: BoardRow) {
  openReviewUi(br)
}

function handleReviewConfirmed(result: ReviewCompletionResult) {
  message.value = { kind: result.ok ? 'ok' : 'error', text: result.message }
  void reloadBoard()
}

async function runPlainAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    message.value = { kind: 'ok', text: result.message }
    await reloadBoard()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function assignRetaskItem(item: RetaskView) {
  const result = assignRetask(item.id)
  message.value = { kind: result.ok ? 'ok' : 'error', text: result.message }
  void reloadBoard()
}

onMounted(reloadBoard)
</script>

<style scoped>
.threshold-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  background: #fff7e8;
  border: 1px solid #e8c98a;
  color: #6b4e16;
  border-radius: 10px;
  padding: 10px 14px;
  font-size: 13px;
  margin: 6px 0 14px;
}
.threshold-pill {
  margin-left: auto;
  background: #b45309;
  color: #fff;
  border-radius: 999px;
  padding: 3px 12px;
  font-weight: 700;
  white-space: nowrap;
}
.review-stat-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}
.review-stat {
  background: #fff;
  border: 1px solid var(--border);
  border-left-width: 4px;
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.review-stat span { font-size: 12px; color: var(--muted); }
.review-stat strong { font-size: 22px; font-family: 'IBM Plex Mono', monospace; }
.review-stat.exceed { border-left-color: #dc2626; }
.review-stat.exceed strong { color: #b91c1c; }
.review-stat.critical { border-left-color: #d97706; }
.review-stat.critical strong { color: #b45309; }
.review-stat.missing { border-left-color: #64748b; }
.review-stat.sheet { border-left-color: #1f6feb; }
.review-stat.correction { border-left-color: #7c3aed; }
.inline-message {
  border-radius: 8px;
  padding: 9px 12px;
  font-size: 13px;
  margin: 0 0 12px;
  border: 1px solid;
}
.inline-message.ok { background: #ecfdf3; border-color: #86efac; color: #166534; }
.inline-message.error { background: #fef3f2; border-color: #fda29b; color: #b42318; }
.verdict-badge {
  display: inline-block;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid transparent;
}
.verdict-normal { background: #ecfdf3; color: #15803d; border-color: #86efac; }
.verdict-critical { background: #fff7ed; color: #c2410c; border-color: #fdba74; }
.verdict-exceed { background: #fef2f2; color: #b91c1c; border-color: #fca5a5; }
.verdict-missing { background: #f1f5f9; color: #475569; border-color: #cbd5e1; }
.verdict-unknown { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
.danger-link { color: #b42318 !important; }
/* 3000+ 行历史：限定滚动视口高度，并让屏外行跳过布局/绘制，
   既保留每行的 testid 与可点击性，又保证点开异常复核时事件循环及时处理计时任务。 */
.air-table-scroll {
  max-height: min(62vh, 640px);
  overflow: auto;
}
.air-table tbody tr {
  content-visibility: auto;
  contain-intrinsic-size: auto 48px;
}
.work-section { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin: 18px 0; }
.section-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.section-head h3 { margin: 0; font-size: 17px; }
.section-count { font-size: 12px; color: var(--muted); }
.section-empty { border: 1px dashed var(--border); border-radius: 8px; padding: 16px; color: var(--muted); font-size: 13px; text-align: center; }
.btn.small { min-height: auto; padding: 5px 12px; font-size: 12px; }
.sheet-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.sheet-card { border: 1px solid var(--border); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 8px; background: #fcfdfd; }
.sheet-card header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.sheet-status { border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; white-space: nowrap; background: #e0e7ff; color: #3730a3; }
.sheet-status.accepted { background: #dbeafe; color: #1d4ed8; }
.sheet-status.correction { background: #f3e8ff; color: #6b21a8; }
.sheet-status.closed { background: #dcfce7; color: #166534; }
.sheet-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px; margin: 0; }
.sheet-meta dt { font-size: 11px; color: var(--muted); }
.sheet-meta dd { margin: 0; font-size: 13px; font-weight: 600; word-break: break-all; }
.sheet-basis { font-size: 12px; line-height: 1.7; margin: 0; }
.sheet-correction-hint { font-size: 12px; color: #6b21a8; background: #faf5ff; border-radius: 6px; padding: 6px 8px; margin: 0; }
.sheet-card .btn { align-self: flex-start; margin-top: auto; text-decoration: none; display: inline-block; }
.table-scroll.compact { max-height: 320px; overflow: auto; border: 1px solid var(--border); border-radius: 8px; }
.retask-list { display: flex; flex-direction: column; gap: 10px; }
.retask-card { display: grid; grid-template-columns: 1fr auto auto; gap: 12px; align-items: center; border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; background: #fcfdfd; }
.retask-main strong { font-size: 14px; }
.retask-main p { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
.retask-credential { color: #166534 !important; }
@media (max-width: 720px) {
  .retask-card { grid-template-columns: 1fr; }
  .threshold-pill { margin-left: 0; }
}
</style>
