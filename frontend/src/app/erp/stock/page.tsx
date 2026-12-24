'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  CalendarClock,
  ClipboardCheck,
  FileSpreadsheet,
  Package,
  PackageCheck,
  ShieldAlert,
  Truck,
  Wallet,
  Warehouse,
} from 'lucide-react'
import {
  ErpModuleShell,
  type ErpKpiCard,
  type ErpModuleTab,
} from '@/components/platform'
import wmsApi from '@/lib/erp/wmsApi'
import type {
  ErpItem,
  ErpItemGroup,
  ErpWarehouse,
  WmsPartyOption,
  WmsReorderAlert,
  WmsSummary,
} from '@/types/erpWms'
import {
  WmsDeliveryNotesTab,
  WmsReconciliationTab,
} from '@/components/erp/stock/WmsDeliveryAndRecoTab'
import { WmsInventoryTab, type InventorySubView } from '@/components/erp/stock/WmsInventoryTab'
import { WmsItemsTab } from '@/components/erp/stock/WmsItemsTab'
import { WmsPurchaseReceiptsTab } from '@/components/erp/stock/WmsPurchaseReceiptsTab'
import { WmsStockEntriesTab } from '@/components/erp/stock/WmsStockEntriesTab'
import {
  WmsTraceabilityTab,
  type TraceabilitySubView,
} from '@/components/erp/stock/WmsTraceabilityTab'
import {
  formatMoney,
  formatQty,
  useWmsAccess,
  WmsToastBar,
  type WmsToastMessage,
} from '@/components/erp/stock/wmsShared'

type StockMainTab =
  | 'items'
  | 'inventory'
  | 'entries'
  | 'receipts'
  | 'deliveries'
  | 'reconciliation'
  | 'traceability'

function normalizeTabParam(raw: string | null): {
  tab: StockMainTab
  inventorySub?: InventorySubView
  deliverySub?: 'deliveries' | 'pick_lists'
  traceSub?: TraceabilitySubView
} {
  const key = (raw || '').trim().toLowerCase()
  switch (key) {
    case 'items':
      return { tab: 'items' }
    case 'bins':
    case 'warehouses':
    case 'inventory':
      return { tab: 'inventory', inventorySub: 'bins' }
    case 'alerts':
    case 'reorder':
      return { tab: 'inventory', inventorySub: 'alerts' }
    case 'reservations':
      return { tab: 'inventory', inventorySub: 'reservations' }
    case 'entries':
    case 'stock_entries':
      return { tab: 'entries' }
    case 'receipts':
    case 'purchase_receipts':
      return { tab: 'receipts' }
    case 'delivery':
    case 'deliveries':
    case 'delivery_notes':
      return { tab: 'deliveries', deliverySub: 'deliveries' }
    case 'pick_lists':
      return { tab: 'deliveries', deliverySub: 'pick_lists' }
    case 'reconciliation':
    case 'reconciliations':
      return { tab: 'reconciliation' }
    case 'ledger':
      return { tab: 'traceability', traceSub: 'ledger' }
    case 'batches':
      return { tab: 'traceability', traceSub: 'batches' }
    case 'serials':
      return { tab: 'traceability', traceSub: 'serials' }
    case 'landed_cost':
    case 'landed_cost_vouchers':
      return { tab: 'traceability', traceSub: 'landed_cost' }
    case 'traceability':
      return { tab: 'traceability', traceSub: 'ledger' }
    default:
      return { tab: 'items' }
  }
}

export default function ErpStockWmsPage() {
  const [activeTab, setActiveTab] = useState<StockMainTab>('items')
  const [inventorySubView, setInventorySubView] = useState<InventorySubView>('bins')
  const [deliverySubView, setDeliverySubView] = useState<'deliveries' | 'pick_lists'>('deliveries')
  const [traceSubView, setTraceSubView] = useState<TraceabilitySubView>('ledger')

  // Deep-link one-shot triggers (?tab=...&action=new | &id=...)
  const [deepLinkActionNew, setDeepLinkActionNew] = useState<StockMainTab | null>(null)
  const [deepLinkOpenId, setDeepLinkOpenId] = useState<{ tab: StockMainTab; id: number } | null>(null)
  const [prefillEntryItem, setPrefillEntryItem] = useState<{
    item_id: number
    warehouse_id: number
    qty: number
  } | null>(null)
  const [prefillDeliveryTradeOrderId, setPrefillDeliveryTradeOrderId] = useState<number | null>(null)

  // Shared master caches & summary
  const [summary, setSummary] = useState<WmsSummary | null>(null)
  const [warehousesTree, setWarehousesTree] = useState<ErpWarehouse[]>([])
  const [itemGroupsTree, setItemGroupsTree] = useState<ErpItemGroup[]>([])
  const [allItemsBrief, setAllItemsBrief] = useState<ErpItem[]>([])
  const [customers, setCustomers] = useState<WmsPartyOption[]>([])
  const [suppliers, setSuppliers] = useState<WmsPartyOption[]>([])
  const [refreshing, setRefreshing] = useState(false)

  // Toast notifications
  const [toasts, setToasts] = useState<WmsToastMessage[]>([])
  const toastSeq = useRef(0)

  const notify = useCallback((tone: WmsToastMessage['tone'], text: string) => {
    const id = ++toastSeq.current
    setToasts((prev) => [...prev.slice(-2), { id, tone, text }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, tone === 'error' ? 6000 : 3500)
  }, [])

  const access = useWmsAccess(summary)

  // Parse URL query parameters on mount
  useEffect(() => {
    if (typeof window === 'undefined') return
    const sp = new URLSearchParams(window.location.search)
    const mapped = normalizeTabParam(sp.get('tab'))
    setActiveTab(mapped.tab)
    if (mapped.inventorySub) setInventorySubView(mapped.inventorySub)
    if (mapped.deliverySub) setDeliverySubView(mapped.deliverySub)
    if (mapped.traceSub) setTraceSubView(mapped.traceSub)

    if (sp.get('action') === 'new') {
      setDeepLinkActionNew(mapped.tab)
    }
    const rawId = Number(sp.get('id') || 0)
    if (rawId > 0) {
      setDeepLinkOpenId({ tab: mapped.tab, id: rawId })
    }
    const rawTradeOrderId = Number(sp.get('trade_order_id') || 0)
    if (rawTradeOrderId > 0 && mapped.tab === 'deliveries') {
      setPrefillDeliveryTradeOrderId(rawTradeOrderId)
    }
  }, [])

  const loadSharedData = useCallback(async () => {
    setRefreshing(true)
    try {
      const [sumRes, whRes, grpRes, itemsRes] = await Promise.all([
        wmsApi.getSummary(),
        wmsApi.listWarehouses({ format: 'tree' }),
        wmsApi.listItemGroups('tree'),
        wmsApi.listItems({ page: 1, size: 200 }),
      ])
      if (sumRes.code === 0 && sumRes.data) setSummary(sumRes.data)
      if (whRes.code === 0 && Array.isArray(whRes.data)) setWarehousesTree(whRes.data)
      if (grpRes.code === 0 && Array.isArray(grpRes.data)) setItemGroupsTree(grpRes.data)
      if (itemsRes.code === 0 && itemsRes.data) setAllItemsBrief(itemsRes.data.list || [])
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadSharedData()
  }, [loadSharedData])

  // Load optional trade customers/suppliers strictly respecting RBAC
  useEffect(() => {
    void wmsApi.listCustomersOptional().then(setCustomers)
    if (access.canViewCost) {
      void wmsApi.listSuppliersOptional().then(setSuppliers)
    } else {
      setSuppliers([])
    }
  }, [access.canViewCost])

  const handleTabChange = (nextId: string) => {
    const next = nextId as StockMainTab
    setActiveTab(next)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', next)
      url.searchParams.delete('action')
      url.searchParams.delete('id')
      window.history.replaceState(null, '', url.toString())
    }
  }

  const clearDeepLinks = useCallback(() => {
    setDeepLinkActionNew(null)
    setDeepLinkOpenId(null)
    setPrefillEntryItem(null)
    setPrefillDeliveryTradeOrderId(null)
  }, [])

  const handleQuickReceiptForAlert = useCallback((alert: WmsReorderAlert) => {
    setPrefillEntryItem({
      item_id: alert.item_id,
      warehouse_id: alert.warehouse_id,
      qty: alert.suggested_qty || alert.reorder_qty || 1,
    })
    setActiveTab('entries')
  }, [])

  const tabs = useMemo<ErpModuleTab[]>(
    () => [
      { id: 'items', label: '物料主档 (SKU库)', icon: Package, count: summary?.total_items },
      { id: 'inventory', label: '实时库存与仓库', icon: Warehouse, count: summary?.low_stock_count },
      { id: 'entries', label: '出入库与调拨', icon: ArrowLeftRight, count: summary?.draft_entries_count },
      { id: 'receipts', label: '采购入库单', icon: PackageCheck },
      { id: 'deliveries', label: '销售出库与拣货', icon: Truck },
      { id: 'reconciliation', label: '库存盘点', icon: ClipboardCheck },
      { id: 'traceability', label: '台账、批次与到岸成本', icon: FileSpreadsheet, count: summary?.expiring_batch_count },
    ],
    [summary],
  )

  const kpiCards = useMemo<ErpKpiCard[]>(() => {
    const cards: ErpKpiCard[] = [
      {
        id: 'total_items',
        label: '在用物料 SKU',
        value: summary ? `${summary.active_items} / ${summary.total_items}` : '—',
        hint: `共 ${summary?.total_warehouses ?? 0} 个仓库`,
        tone: 'sky',
        icon: Boxes,
        active: activeTab === 'items',
        onClick: () => handleTabChange('items'),
      },
      {
        id: 'stock_qty',
        label: '在库现存总件数',
        value: summary ? formatQty(summary.total_stock_qty) : '—',
        hint: summary?.pending_transit_count
          ? `在途调拨待确认 ${summary.pending_transit_count} 笔`
          : '全部实体仓库实时结存',
        tone: 'indigo',
        icon: Warehouse,
        active: activeTab === 'inventory' && inventorySubView === 'bins',
        onClick: () => {
          setInventorySubView('bins')
          handleTabChange('inventory')
        },
      },
    ]

    if (access.canViewCost && summary?.can_view_cost !== false) {
      cards.push({
        id: 'stock_value',
        label: '当前库存总估值 (CNY)',
        value: summary ? formatMoney(summary.total_stock_value, 'CNY') : '—',
        hint: '按移动加权 / 先进先出实时核算',
        tone: 'emerald',
        icon: Wallet,
        onClick: () => {
          setTraceSubView('ledger')
          handleTabChange('traceability')
        },
      })
    } else {
      cards.push({
        id: 'pending_transit',
        label: '在途调拨 / 草稿作业单',
        value: summary ? `${summary.pending_transit_count} / ${summary.draft_entries_count}` : '—',
        hint: '仅展示数量流转，估值成本按权限隐藏',
        tone: 'slate',
        icon: ArrowLeftRight,
        onClick: () => handleTabChange('entries'),
      })
    }

    cards.push({
      id: 'low_stock',
      label: '低库存预警 / 临期批次',
      value: summary ? `${summary.low_stock_count} / ${summary.expiring_batch_count}` : '—',
      hint: summary?.low_stock_count ? '点击立即查看低库存补货清单' : '安全库存水位正常',
      tone: (summary?.low_stock_count || 0) > 0 ? 'rose' : 'amber',
      icon: (summary?.low_stock_count || 0) > 0 ? AlertTriangle : CalendarClock,
      active: activeTab === 'inventory' && inventorySubView === 'alerts',
      onClick: () => {
        setInventorySubView('alerts')
        handleTabChange('inventory')
      },
    })

    return cards
  }, [access.canViewCost, activeTab, inventorySubView, summary])

  return (
    <>
      <WmsToastBar
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />

      <ErpModuleShell
        moduleKey="wms"
        title="物料与仓储 WMS"
        description="物料主档 SKU 库、树形多仓实时可用量、出入库调拨、采销收发货、盘点调账、不可变台账与到岸成本"
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        kpiCards={kpiCards}
        onRefresh={() => void loadSharedData()}
        refreshing={refreshing}
      >
        {access.readOnly && (
          <div className="mb-3.5 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              当前处于<strong>只读附着视角</strong>，所有新建、编辑、提交、取消与删除操作均已安全禁用。
            </span>
          </div>
        )}

        {activeTab === 'items' && (
          <WmsItemsTab
            access={access}
            warehousesTree={warehousesTree}
            itemGroupsTree={itemGroupsTree}
            allItemsBrief={allItemsBrief}
            customers={customers}
            suppliers={suppliers}
            autoOpenNew={deepLinkActionNew === 'items'}
            autoOpenId={deepLinkOpenId?.tab === 'items' ? deepLinkOpenId.id : null}
            onConsumeDeepLink={clearDeepLinks}
            onDataChanged={() => void loadSharedData()}
            onNotify={notify}
          />
        )}

        {activeTab === 'inventory' && (
          <WmsInventoryTab
            access={access}
            warehousesTree={warehousesTree}
            allItemsBrief={allItemsBrief}
            suppliers={suppliers}
            initialSubView={inventorySubView}
            onQuickReceiptForAlert={handleQuickReceiptForAlert}
            onDataChanged={() => void loadSharedData()}
            onNotify={notify}
          />
        )}

        {activeTab === 'entries' && (
          <WmsStockEntriesTab
            access={access}
            warehousesTree={warehousesTree}
            allItemsBrief={allItemsBrief}
            autoOpenNew={deepLinkActionNew === 'entries'}
            autoOpenId={deepLinkOpenId?.tab === 'entries' ? deepLinkOpenId.id : null}
            prefillItem={prefillEntryItem}
            onConsumeDeepLink={clearDeepLinks}
            onDataChanged={() => void loadSharedData()}
            onNotify={notify}
          />
        )}

        {activeTab === 'receipts' && (
          <WmsPurchaseReceiptsTab
            access={access}
            warehousesTree={warehousesTree}
            allItemsBrief={allItemsBrief}
            suppliers={suppliers}
            autoOpenNew={deepLinkActionNew === 'receipts'}
            autoOpenId={deepLinkOpenId?.tab === 'receipts' ? deepLinkOpenId.id : null}
            onConsumeDeepLink={clearDeepLinks}
            onDataChanged={() => void loadSharedData()}
            onNotify={notify}
          />
        )}

        {activeTab === 'deliveries' && (
          <WmsDeliveryNotesTab
            access={access}
            warehousesTree={warehousesTree}
            allItemsBrief={allItemsBrief}
            customers={customers}
            initialSubView={deliverySubView}
            autoOpenNew={deepLinkActionNew === 'deliveries'}
            autoOpenId={deepLinkOpenId?.tab === 'deliveries' ? deepLinkOpenId.id : null}
            prefillTradeOrderId={prefillDeliveryTradeOrderId}
            onConsumeDeepLink={clearDeepLinks}
            onDataChanged={() => void loadSharedData()}
            onNotify={notify}
          />
        )}

        {activeTab === 'reconciliation' && (
          <WmsReconciliationTab
            access={access}
            warehousesTree={warehousesTree}
            allItemsBrief={allItemsBrief}
            autoOpenNew={deepLinkActionNew === 'reconciliation'}
            autoOpenId={deepLinkOpenId?.tab === 'reconciliation' ? deepLinkOpenId.id : null}
            onConsumeDeepLink={clearDeepLinks}
            onDataChanged={() => void loadSharedData()}
            onNotify={notify}
          />
        )}

        {activeTab === 'traceability' && (
          <WmsTraceabilityTab
            access={access}
            warehousesTree={warehousesTree}
            allItemsBrief={allItemsBrief}
            customers={customers}
            suppliers={suppliers}
            initialSubView={traceSubView}
            onDataChanged={() => void loadSharedData()}
            onNotify={notify}
          />
        )}
      </ErpModuleShell>
    </>
  )
}
