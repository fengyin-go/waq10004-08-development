<template>
  <div
    v-if="reviewUi.open && reviewUi.row"
    class="modal-backdrop"
    data-testid="anomaly-review-backdrop"
    @click.self="onCancel"
  >
    <div
      class="modal review-modal"
      data-testid="anomaly-review"
      role="dialog"
      aria-modal="true"
      aria-label="异常复核"
    >
      <h3 class="review-title">
        异常复核
        <span class="review-threshold-tag">试验阈值 {{ TRIAL_THRESHOLD }}</span>
      </h3>
      <dl class="review-grid">
        <div><dt>监测站点</dt><dd>{{ reviewRow.row['监测站点'] ?? '—' }}</dd></div>
        <div><dt>污染物</dt><dd>{{ reviewRow.row['污染物'] ?? '—' }}</dd></div>
        <div><dt>采样时段</dt><dd>{{ reviewRow.row['采样时段'] ?? reviewRow.key }}</dd></div>
        <div>
          <dt>浓度值</dt>
          <dd class="review-value">
            {{ reviewRow.row['浓度值'] ?? '—' }}<small v-if="reviewRow.value !== null">（数值 {{ reviewRow.value }}）</small>
          </dd>
        </div>
        <div><dt>登记编号</dt><dd>{{ reviewRow.row['登记编号'] ?? '—' }}</dd></div>
        <div>
          <dt>报告来源</dt>
          <dd>{{ reviewRow.late ? '迟到补报' : '原日报' }}<template v-if="reviewRow.verified"> · 已核实</template></dd>
        </div>
      </dl>

      <div class="verdict-panel" :class="`verdict-panel-${reviewRow.verdict}`" data-testid="review-verdict-panel">
        <span class="verdict-badge large" :class="`verdict-${reviewRow.verdict}`" data-testid="review-verdict">
          {{ reviewRow.verdictLabel }}
        </span>
        <p v-if="reviewRow.verdict === 'exceed'" data-testid="review-rule-exceed">
          浓度 <strong>{{ reviewRow.value }}</strong> 高于试验阈值 <strong>{{ TRIAL_THRESHOLD }}</strong>，判定<strong>超标（异常）</strong>。
          确认复核后将按「同一站、同一污染物、同一采样时段」形成<strong>异常采用单</strong>（带受理凭据），提供给年度汇总办理同一时段。
        </p>
        <p v-else-if="reviewRow.verdict === 'critical'" data-testid="review-rule-critical">
          浓度恰好为 <strong>{{ TRIAL_THRESHOLD }}</strong>，等于试验阈值，判定<strong>临界</strong>。
          该读数留在临界记录，与高于 {{ TRIAL_THRESHOLD }} 的超标读数分开核算，<strong>不列入异常采用单</strong>。
        </p>
        <p v-else-if="reviewRow.verdict === 'normal'" data-testid="review-rule-normal">
          浓度 {{ reviewRow.value }} 低于试验阈值 {{ TRIAL_THRESHOLD }}，判定<strong>正常</strong>，确认后该记录转为已确认。
        </p>
        <p v-else-if="reviewRow.verdict === 'missing'" data-testid="review-rule-missing">
          该采样时段没有有效浓度，判定<strong>缺测</strong>。确认后单独留下<strong>补测交办</strong>，可转给采样员补办；不生成异常采用单。
        </p>
        <p v-else data-testid="review-rule-unknown">
          浓度字段无法解析为数值，判定<strong>未登记浓度</strong>，请先补正浓度值后再复核。
        </p>
      </div>

      <div v-if="groupRows.length > 1" class="review-group" data-testid="review-group">
        <h4>同一站点 / 污染物 / 采样时段的读数（核算口径）</h4>
        <table class="mini-table">
          <thead><tr><th>登记编号</th><th>浓度</th><th>判定</th><th>来源</th><th>核实</th></tr></thead>
          <tbody>
            <tr v-for="br in groupRows" :key="String(br.row.id)" :data-testid="`review-group-row-${br.row.id}`">
              <td>{{ br.row['登记编号'] ?? br.row.id }}</td>
              <td>{{ br.row['浓度值'] ?? '—' }}</td>
              <td><span class="verdict-badge" :class="`verdict-${br.verdict}`">{{ br.verdictLabel }}</span></td>
              <td>{{ br.late ? '迟到补报' : '原报' }}</td>
              <td>{{ br.verified ? '已核实' : '—' }}</td>
            </tr>
          </tbody>
        </table>
        <p class="group-note">等于 {{ TRIAL_THRESHOLD }} 的读数与高于 {{ TRIAL_THRESHOLD }} 的读数分开；同一口径只形成一套带受理凭据的采用材料。</p>
      </div>

      <p v-if="reviewUi.error" class="error-text" data-testid="review-error">{{ reviewUi.error }}</p>
      <div class="page-actions review-actions">
        <button class="btn" type="button" data-testid="review-cancel" @click="onCancel">取消</button>
        <button
          v-if="reviewRow.verdict === 'missing'"
          class="btn"
          type="button"
          data-testid="review-create-retask"
          :disabled="reviewUi.busy"
          @click="onConfirm"
        >
          确认缺测并留补测交办
        </button>
        <button
          class="btn primary"
          type="button"
          data-testid="review-confirm"
          :disabled="reviewUi.busy || reviewRow.verdict === 'unknown'"
          @click="onConfirm"
        >
          {{ reviewUi.busy ? '处理中…' : confirmLabel }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { completeAirReview, type BoardRow, type ReviewCompletionResult } from '@/api/air-review-service'
import { TRIAL_THRESHOLD } from '@/domain/airquality'
import { closeReviewUi, reviewUi } from './air-review-ui'

const props = defineProps<{ boardRows: BoardRow[] }>()
const emit = defineEmits<{ (e: 'confirmed', result: ReviewCompletionResult): void }>()

// 模板里直接使用当前 BoardRow（其 .row 才是 EntryRow）。
const reviewRow = computed<BoardRow>(() => reviewUi.row as BoardRow)

const groupRows = computed<BoardRow[]>(() => {
  const current = reviewUi.row
  if (!current) return []
  return props.boardRows.filter((br) => br.key === current.key)
})

const confirmLabel = computed(() => {
  const verdict = reviewUi.row?.verdict
  if (verdict === 'exceed') return '确认复核并形成异常采用单'
  if (verdict === 'critical') return '确认临界记录'
  if (verdict === 'missing') return '确认缺测并留补测交办'
  return '确认记录'
})

function onCancel() {
  closeReviewUi()
}

function onConfirm() {
  const current = reviewUi.row
  if (!current || reviewUi.busy) return
  reviewUi.busy = true
  reviewUi.error = ''
  try {
    const result = completeAirReview(Number(current.row.id))
    reviewUi.lastResult = result
    if (!result.ok) {
      reviewUi.error = result.message
      reviewUi.busy = false
      return
    }
    closeReviewUi()
    emit('confirmed', result)
  } catch (error) {
    reviewUi.error = error instanceof Error ? error.message : '复核失败'
    reviewUi.busy = false
  }
}
</script>

<style scoped>
.review-modal { width: min(720px, 100%); }
.review-title { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 0 14px; }
.review-threshold-tag { font-size: 12px; font-weight: 600; background: #b45309; color: #fff; border-radius: 999px; padding: 3px 10px; }
.review-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px 18px; margin: 0 0 14px; }
.review-grid dt { font-size: 12px; color: var(--muted); margin-bottom: 2px; }
.review-grid dd { margin: 0; font-size: 14px; font-weight: 600; }
.review-value { font-size: 20px !important; color: #b91c1c; font-family: 'IBM Plex Mono', monospace; }
.review-value small { font-size: 12px; color: var(--muted); font-weight: 400; }
.verdict-panel { border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; border: 1px solid var(--border); background: #fafbfc; }
.verdict-panel p { margin: 8px 0 0; font-size: 13px; line-height: 1.7; }
.verdict-panel-exceed { background: #fef2f2; border-color: #fca5a5; }
.verdict-panel-critical { background: #fff7ed; border-color: #fdba74; }
.verdict-panel-normal { background: #f0fdf4; border-color: #86efac; }
.verdict-panel-missing, .verdict-panel-unknown { background: #f8fafc; border-color: #cbd5e1; }
.verdict-badge { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; white-space: nowrap; border: 1px solid transparent; }
.verdict-badge.large { font-size: 15px; padding: 5px 16px; }
.verdict-normal { background: #ecfdf3; color: #15803d; border-color: #86efac; }
.verdict-critical { background: #fff7ed; color: #c2410c; border-color: #fdba74; }
.verdict-exceed { background: #fef2f2; color: #b91c1c; border-color: #fca5a5; }
.verdict-missing { background: #f1f5f9; color: #475569; border-color: #cbd5e1; }
.verdict-unknown { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
.review-group h4 { margin: 0 0 8px; font-size: 13px; }
.mini-table { width: 100%; border-collapse: collapse; background: #fff; }
.mini-table th, .mini-table td { border: 1px solid var(--border); padding: 6px 8px; font-size: 12px; text-align: left; }
.group-note { font-size: 12px; color: var(--muted); margin: 8px 0 0; }
.review-actions { margin-top: 16px; justify-content: flex-end; }
@media (max-width: 720px) { .review-grid { grid-template-columns: 1fr; } }
</style>
