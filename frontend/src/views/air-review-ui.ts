/**
 * 异常复核弹窗的跨组件 UI 状态。
 * 放在模块级响应式 store 里：空气质量大表（3000+ 行）的行按钮只写这个 store，
 * 弹窗作为独立子组件订阅，打开复核时父页面的大表不会整体重渲染。
 */
import { reactive } from 'vue'
import type { BoardRow, ReviewCompletionResult } from '@/api/air-review-service'

export interface ReviewUiState {
  open: boolean
  row: BoardRow | null
  busy: boolean
  error: string
  lastResult: ReviewCompletionResult | null
}

export const reviewUi = reactive<ReviewUiState>({
  open: false,
  row: null,
  busy: false,
  error: '',
  lastResult: null,
})

export function openReviewUi(row: BoardRow): void {
  reviewUi.row = row
  reviewUi.error = ''
  reviewUi.lastResult = null
  reviewUi.busy = false
  reviewUi.open = true
}

export function closeReviewUi(): void {
  reviewUi.open = false
  reviewUi.row = null
  reviewUi.error = ''
  reviewUi.busy = false
}
