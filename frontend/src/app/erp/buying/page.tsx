'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  Award,
  ClipboardList,
  Plus,
  Scale,
  ShoppingCart,
} from 'lucide-react'
import {
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
  type ErpModuleTab,
} from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import {
  buyingApi,
  crmBuyingLookups,
  type LookupWarehouse,
  type LookupWmsItem,
} from '@/lib/erp/crmBuyingApi'
import type {
  ErpBuyingDashboard,
  ErpMaterialRequest,
  ErpSupplierGovernance,
} from '@/types/erpCrmBuying'
import { BuyingMaterialRequestsSection } from '@/components/erp/buying/BuyingMaterialRequestsSection'
import { BuyingPurchaseOrdersSection } from '@/components/erp/buying/BuyingPurchaseOrdersSection'
import { BuyingRfqsSection } from '@/components/erp/buying/BuyingRfqsSection'
import { BuyingScorecardsSection } from '@/components/erp/buying/BuyingScorecardsSection'
import {
  AccessDeniedCard,
  InlineToast,
  ReadOnlyBanner,
  formatCompactCny,
  type ToastNotice,
} from '@/components/erp/buying/buyingShared'

type BuyingTabId = 'purchase_orders' | 'material_requests' | 'rfqs' | 'scorecards'

const VALID_TABS: BuyingTabId[] = [
  'purchase_orders',
  'material_requests',
  'rfqs',
  'scorecards',
]

function ErpBuyingWorkspaceInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { can, canViewCost, loaded: platformLoaded, isModuleEnabled } = usePlatform()

  const initialTab = searchParams.get('tab') as BuyingTabId | null
  const [activeTab, setActiveTab] = useState<BuyingTabId>(
    initialTab && VALID_TABS.includes(initialTab) ? initialTab : 'purchase_orders',
  )
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [toast, setToast] = useState<ToastNotice | null>(null)
  const [accessBlocked, setAccessBlocked] = useState(false)

  // Shared metadata
  const [dashboard, setDashboard] = useState<ErpBuyingDashboard | null>(null)
  const [suppliers, setSuppliers] = useState<ErpSupplierGovernance[]>([])
  const [warehouses, setWarehouses] = useState<LookupWarehouse[]>([])
  const [wmsItems, setWmsItems] = useState<LookupWmsItem[]>([])

  // Cross-tab signals
  const [createPoSig, setCreatePoSig] = useState(0)
  const [createMrSig, setCreateMrSig] = useState(0)
  const [createRfqSig, setCreateRfqSig] = useState(0)
  const [prefillRfqFromMr, setPrefillRfqFromMr] = useState<ErpMaterialRequest | null>(null)
  const [openPoId, setOpenPoId] = useState<number | null>(null)
  const [openMrId, setOpenMrId] = useState<number | null>(null)
  const [openRfqId, setOpenRfqId] = useState<number | null>(null)

  const readOnly = isReadOnlyImpersonation()
  const canRead = can('procurement', 'read')
  const canCreate = can('procurement', 'create') && !readOnly
  const canWrite = can('procurement', 'write') && !readOnly
  const canSubmit = can('procurement', 'submit') && !readOnly
  const canCancel = can('procurement', 'cancel') && !readOnly
  const canDelete = can('procurement', 'delete') && !readOnly
  const canPrint = can('procurement', 'print')
  const showCost = canViewCost('procurement')

  const showToast = useCallback((next: ToastNotice) => {
    setToast(next)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.tone === 'error' ? 6000 : 3800)
    return () => window.clearTimeout(timer)
  }, [toast])

  // Sync URL query params
  useEffect(() => {
    const tabParam = searchParams.get('tab') as BuyingTabId | null
    if (tabParam && VALID_TABS.includes(tabParam)) {
      setActiveTab(tabParam)
    }
    const idParam = Number(searchParams.get('id') || 0)
    if (idParam > 0) {
      if (tabParam === 'material_requests') setOpenMrId(idParam)
      else if (tabParam === 'rfqs') setOpenRfqId(idParam)
      else setOpenPoId(idParam)
    }
    if (searchParams.get('action') === 'new' && canCreate) {
      if (tabParam === 'material_requests') setCreateMrSig((s) => s + 1)
      else if (tabParam === 'rfqs') setCreateRfqSig((s) => s + 1)
      else setCreatePoSig((s) => s + 1)
    }
  }, [canCreate, searchParams])

  const loadMeta = useCallback(async () => {
    if (!canRead) return
    setRefreshing(true)
    try {
      const [dashRes, supRes] = await Promise.all([
        buyingApi.getDashboard(),
        buyingApi.listSuppliers(),
      ])
      if (dashRes.code === 403 || supRes.code === 403) {
        setAccessBlocked(true)
        return
      }
      setAccessBlocked(false)
      if (dashRes.code === 0 && dashRes.data) setDashboard(dashRes.data)
      if (supRes.code === 0 && Array.isArray(supRes.data)) setSuppliers(supRes.data)
      if (isModuleEnabled('wms')) {
        const [whs, items] = await Promise.all([
          crmBuyingLookups.listWmsWarehouses(),
          crmBuyingLookups.listWmsItems(),
        ])
        setWarehouses(whs)
        setWmsItems(items)
      }
    } finally {
      setRefreshing(false)
    }
  }, [canRead, isModuleEnabled])

  useEffect(() => {
    if (platformLoaded && canRead) {
      void loadMeta()
    }
  }, [canRead, loadMeta, platformLoaded])

  const handleTabChange = (nextId: string) => {
    const next = (VALID_TABS.includes(nextId as BuyingTabId)
      ? nextId
      : 'purchase_orders') as BuyingTabId
    setActiveTab(next)
    router.replace(`/erp/buying?tab=${next}`, { scroll: false })
  }

  const tabs: ErpModuleTab[] = useMemo(
    () => [
      {
        id: 'purchase_orders',
        label: '标准采购订单 (PO)',
        icon: ShoppingCart,
        count: dashboard?.open_po_count,
      },
      {
        id: 'material_requests',
        label: '请购与物料需求 (MR)',
        icon: ClipboardList,
        count: dashboard?.pending_mr_count,
      },
      {
        id: 'rfqs',
        label: '多供应商询比价 (RFQ)',
        icon: Scale,
        count: dashboard?.active_rfq_count,
      },
      {
        id: 'scorecards',
        label: '供应商绩效评分卡',
        icon: Award,
        count: (dashboard?.warned_supplier_count || 0) + (dashboard?.blocked_supplier_count || 0),
      },
    ],
    [dashboard],
  )

  const kpiCards: ErpKpiCard[] = useMemo(
    () => [
      {
        id: 'open-pos',
        label: '在途采购订单 (PO)',
        value: `${dashboard?.open_po_count ?? 0} 单`,
        hint: showCost
          ? `在途金额 ${formatCompactCny(dashboard?.open_po_amount_cny)} · 逾期 ${dashboard?.overdue_po_count ?? 0} 单`
          : `逾期未到货 ${dashboard?.overdue_po_count ?? 0} 单`,
        tone: (dashboard?.overdue_po_count || 0) > 0 ? 'rose' : 'sky',
        icon: ShoppingCart,
        onClick: () => handleTabChange('purchase_orders'),
      },
      {
        id: 'pending-mrs',
        label: '待处理请购单 (MR)',
        value: `${dashboard?.pending_mr_count ?? 0} 单`,
        hint: `其中低库存自动补货 ${dashboard?.auto_reorder_mr_count ?? 0} 单`,
        tone: 'amber',
        icon: ClipboardList,
        onClick: () => handleTabChange('material_requests'),
      },
      {
        id: 'active-rfqs',
        label: '进行中询比价 (RFQ)',
        value: `${dashboard?.active_rfq_count ?? 0} 份`,
        hint: `已收报价待定标 ${dashboard?.quoted_rfq_count ?? 0} 份`,
        tone: 'indigo',
        icon: Scale,
        onClick: () => handleTabChange('rfqs'),
      },
      {
        id: 'supplier-health',
        label: '供应商准时率 / 风险池',
        value: `${(dashboard?.avg_on_time_rate ?? 0).toFixed(1)}%`,
        hint: `C 级预警 ${dashboard?.warned_supplier_count ?? 0} 家 · D 级禁采 ${dashboard?.blocked_supplier_count ?? 0} 家`,
        tone: (dashboard?.blocked_supplier_count || 0) > 0 ? 'rose' : 'emerald',
        icon: (dashboard?.blocked_supplier_count || 0) > 0 ? AlertTriangle : Award,
        onClick: () => handleTabChange('scorecards'),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dashboard, showCost],
  )

  const headerPrimaryAction = () => {
    if (!canCreate) return null
    if (activeTab === 'material_requests') {
      return (
        <button
          type="button"
          onClick={() => setCreateMrSig((s) => s + 1)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建请购单
        </button>
      )
    }
    if (activeTab === 'rfqs') {
      return (
        <button
          type="button"
          onClick={() => setCreateRfqSig((s) => s + 1)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建询比价单
        </button>
      )
    }
    if (activeTab === 'purchase_orders') {
      return (
        <button
          type="button"
          onClick={() => setCreatePoSig((s) => s + 1)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建采购订单
        </button>
      )
    }
    return null
  }

  return (
    <ErpModuleShell
      moduleKey="procurement"
      title="采购供应链治理"
      description="请购补货 (MR)、多供应商询比价矩阵 (RFQ)、标准采购订单 (PO) 与数据驱动供应商评分卡"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      kpiCards={!accessBlocked && canRead ? kpiCards : undefined}
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={
        activeTab === 'material_requests'
          ? '搜索请购单号、物料 SKU 或备注...'
          : activeTab === 'rfqs'
            ? '搜索询价单号或标题...'
            : activeTab === 'scorecards'
              ? '搜索供应商名称或编码...'
              : '搜索采购单号、供应商或备注...'
      }
      savedViewDoctype={
        activeTab === 'purchase_orders'
          ? 'purchase_order'
          : activeTab === 'material_requests'
            ? 'material_request'
            : activeTab === 'rfqs'
              ? 'rfq'
              : undefined
      }
      currentFilters={{ search, tab: activeTab }}
      onApplySavedView={(view) => {
        const filters = view.filters_json || {}
        if (typeof filters.search === 'string') setSearch(filters.search)
      }}
      actions={headerPrimaryAction()}
      onRefresh={() => void loadMeta()}
      refreshing={refreshing}
    >
      {platformLoaded && (!canRead || accessBlocked) ? (
        <AccessDeniedCard
          title="无权访问采购供应链模块"
          description="根据企业岗位价格与供应商隔离铁律，销售业务员（sales / quotation）不可访问采购订单、询比价单、采购底价及供应商绩效评分卡。如需授权，请联系管理员。"
        />
      ) : (
        <div className="space-y-3">
          <ReadOnlyBanner visible={readOnly || (platformLoaded && !canWrite)} />
          <InlineToast toast={toast} onClose={() => setToast(null)} />

          {activeTab === 'purchase_orders' && (
            <BuyingPurchaseOrdersSection
              search={search}
              suppliers={suppliers}
              warehouses={warehouses}
              wmsItems={wmsItems}
              canCreate={canCreate}
              canWrite={canWrite}
              canSubmit={canSubmit}
              canCancel={canCancel}
              canDelete={canDelete}
              canPrint={canPrint}
              canViewCost={showCost}
              readOnly={readOnly}
              openCreateSignal={createPoSig}
              openPoId={openPoId}
              onClearOpenPoId={() => setOpenPoId(null)}
              onChanged={() => void loadMeta()}
              onToast={showToast}
            />
          )}

          {activeTab === 'material_requests' && (
            <BuyingMaterialRequestsSection
              search={search}
              warehouses={warehouses}
              wmsItems={wmsItems}
              canCreate={canCreate}
              canWrite={canWrite}
              canSubmit={canSubmit}
              canCancel={canCancel}
              canDelete={canDelete}
              readOnly={readOnly}
              openCreateSignal={createMrSig}
              openMrId={openMrId}
              onClearOpenMrId={() => setOpenMrId(null)}
              onCreateRfqFromMr={(mr) => {
                setPrefillRfqFromMr(mr)
                setActiveTab('rfqs')
                router.replace('/erp/buying?tab=rfqs', { scroll: false })
              }}
              onChanged={() => void loadMeta()}
              onToast={showToast}
            />
          )}

          {activeTab === 'rfqs' && (
            <BuyingRfqsSection
              search={search}
              suppliers={suppliers}
              warehouses={warehouses}
              wmsItems={wmsItems}
              canCreate={canCreate}
              canWrite={canWrite}
              canSubmit={canSubmit}
              canDelete={canDelete}
              readOnly={readOnly}
              openCreateSignal={createRfqSig}
              prefillFromMr={prefillRfqFromMr}
              onClearPrefillMr={() => setPrefillRfqFromMr(null)}
              openRfqId={openRfqId}
              onClearOpenRfqId={() => setOpenRfqId(null)}
              onJumpToPo={(poId) => {
                setActiveTab('purchase_orders')
                setOpenPoId(poId)
                router.replace(`/erp/buying?tab=purchase_orders&id=${poId}`, { scroll: false })
              }}
              onChanged={() => void loadMeta()}
              onToast={showToast}
            />
          )}

          {activeTab === 'scorecards' && (
            <BuyingScorecardsSection
              search={search}
              suppliers={suppliers}
              dashboard={dashboard}
              canCreate={canCreate}
              canWrite={canWrite}
              readOnly={readOnly}
              onChanged={() => void loadMeta()}
              onToast={showToast}
            />
          )}
        </div>
      )}
    </ErpModuleShell>
  )
}

export default function ErpBuyingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center text-xs text-slate-400">
          正在加载采购供应链治理...
        </div>
      }
    >
      <ErpBuyingWorkspaceInner />
    </Suspense>
  )
}
