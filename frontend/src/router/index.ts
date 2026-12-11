import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import AirQualityView from '@/views/AirQualityView.vue'
import SummaryView from '@/views/SummaryView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    // 空气质量：站点日阈值复核 + 异常采用单 + 缺测补测交办（专用工作台）。
    { path: '/airquality', name: 'airquality', component: AirQualityView },
    // 年度汇总：异常采用单同一时段办理、晚到更正核对、补测交办跟踪（专用工作台）。
    { path: '/summary', name: 'summary', component: SummaryView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
