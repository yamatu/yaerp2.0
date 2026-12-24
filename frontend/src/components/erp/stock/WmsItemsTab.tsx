'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Barcode,
  Boxes,
  CheckCircle2,
  Edit3,
  Eye,
  FolderTree,
  Layers,
  Link2,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentTimeline,
  StockAvailabilityDot,
} from '@/components/platform'
import wmsApi from '@/lib/erp/wmsApi'
import type {
  ErpItem,
  ErpItemDetail,
  ErpItemGroup,
  ErpItemGroupInput,
  ErpItemInput,
  ErpItemPartyCodeInput,
  ErpItemPrice,
  ErpItemPriceInput,
  ErpItemUomConversion,
  ErpPriceList,
  ErpPriceListInput,
  ErpProductBundle,
  ErpProductBundleInput,
  ErpWarehouse,
  WmsPartyOption,
  WmsSyncFromTradeResult,
  WmsValuationMethod,
} from '@/types/erpWms'
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  COMMON_CURRENCIES,
  COMMON_UOMS,
  flattenItemGroups,
  flattenWarehouses,
  formatDate,
  formatMoney,
  formatQty,
  INPUT_CLS,
  ITEM_STATUS_META,
  SELECT_CLS,
  VALUATION_METHOD_LABELS,
  WmsDrawer,
  WmsEmpty,
  WmsField,
  WmsLoading,
  WmsModal,
  WmsPagination,
  type WmsAccess,
} from './wmsShared'

type ItemsSubView = 'skus' | 'groups' | 'bundles' | 'prices'

export interface WmsItemsTabProps {
  access: WmsAccess
  warehousesTree: ErpWarehouse[]
  itemGroupsTree: ErpItemGroup[]
  allItemsBrief: ErpItem[]
  customers: WmsPartyOption[]
  suppliers: WmsPartyOption[]
  autoOpenNew?: boolean
  autoOpenId?: number | null
  onConsumeDeepLink?: () => void
  onDataChanged: () => void
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', text: string) => void
}

function defaultItemForm(defaultWarehouseId?: number | null): ErpItemInput {
  return {
    item_code: '',
    item_name: '',
    item_name_en: '',
    item_group_id: null,
    specification: '',
    description: '',
    stock_uom: '件',
    purchase_uom: '件',
    sales_uom: '件',
    uom_conversions: [],
    is_stock_item: true,
    is_sales_item: true,
    is_purchase_item: true,
    is_bundle: false,
    is_subcontracted: false,
    default_drop_ship: false,
    valuation_method: 'moving_average',
    standard_cost: 0,
    valuation_rate: 0,
    default_sell_price: 0,
    currency: 'CNY',
    safety_stock: 0,
    reorder_level: 0,
    reorder_qty: 0,
    lead_time_days: 7,
    min_order_qty: 1,
    has_batch_no: false,
    has_expiry_date: false,
    has_serial_no: false,
    warranty_days: 0,
    weight_kg: 0,
    hs_code: '',
    barcode: '',
    default_warehouse_id: defaultWarehouseId ?? null,
    default_supplier_id: null,
    image_url: '',
    status: 'active',
    notes: '',
    custom_fields: {},
  }
}

export function WmsItemsTab({
  access,
  warehousesTree,
  itemGroupsTree,
  allItemsBrief,
  customers,
  suppliers,
  autoOpenNew,
  autoOpenId,
  onConsumeDeepLink,
  onDataChanged,
  onNotify,
}: WmsItemsTabProps) {
  const [subView, setSubView] = useState<ItemsSubView>('skus')

  // SKU list state
  const [items, setItems] = useState<ErpItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [groupFilter, setGroupFilter] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [kindFilter, setKindFilter] = useState<'all' | 'stock' | 'non_stock' | 'bundle'>('all')

  // Item create/edit modal
  const [itemModalOpen, setItemModalOpen] = useState(false)
  const [editingItemId, setEditingItemId] = useState<number | null>(null)
  const [itemForm, setItemForm] = useState<ErpItemInput>(() => defaultItemForm())
  const [savingItem, setSavingItem] = useState(false)

  // Item detail drawer
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detail, setDetail] = useState<ErpItemDetail | null>(null)
  const [partyForm, setPartyForm] = useState<ErpItemPartyCodeInput>({
    party_type: 'customer',
    party_id: 0,
    party_name: '',
    party_sku: '',
    party_item_name: '',
    notes: '',
  })
  const [savingParty, setSavingParty] = useState(false)

  // Sync from trade modal
  const [syncModalOpen, setSyncModalOpen] = useState(false)
  const [syncForm, setSyncForm] = useState({
    limit: 500,
    link_order_items: true,
    default_warehouse_id: '',
    default_item_group_id: '',
  })
  const [syncing, setSyncing] = useState(false)
  const [syncResult, setSyncResult] = useState<WmsSyncFromTradeResult | null>(null)

  // Item groups modal
  const [groupModalOpen, setGroupModalOpen] = useState(false)
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null)
  const [groupForm, setGroupForm] = useState<ErpItemGroupInput>({
    code: '',
    name: '',
    parent_id: null,
    is_group: false,
    description: '',
    sort_order: 10,
  })
  const [savingGroup, setSavingGroup] = useState(false)

  // Bundles state
  const [bundles, setBundles] = useState<ErpProductBundle[]>([])
  const [bundlesLoading, setBundlesLoading] = useState(false)
  const [bundleModalOpen, setBundleModalOpen] = useState(false)
  const [editingBundleId, setEditingBundleId] = useState<number | null>(null)
  const [bundleForm, setBundleForm] = useState<ErpProductBundleInput>({
    parent_item_id: 0,
    bundle_name: '',
    description: '',
    is_active: true,
    items: [{ child_item_id: 0, qty: 1, uom: '件', sort_order: 1 }],
  })
  const [savingBundle, setSavingBundle] = useState(false)

  // Price lists & item prices state
  const [priceLists, setPriceLists] = useState<ErpPriceList[]>([])
  const [selectedPriceListId, setSelectedPriceListId] = useState<number | null>(null)
  const [itemPrices, setItemPrices] = useState<ErpItemPrice[]>([])
  const [pricesLoading, setPricesLoading] = useState(false)
  const [plModalOpen, setPlModalOpen] = useState(false)
  const [editingPlId, setEditingPlId] = useState<number | null>(null)
  const [plForm, setPlForm] = useState<ErpPriceListInput>({
    name: '',
    currency: 'CNY',
    is_selling: true,
    is_buying: false,
    is_default: false,
    enabled: true,
    notes: '',
  })
  const [savingPl, setSavingPl] = useState(false)
  const [ipModalOpen, setIpModalOpen] = useState(false)
  const [editingIpId, setEditingIpId] = useState<number | null>(null)
  const [ipForm, setIpForm] = useState<ErpItemPriceInput>({
    price_list_id: 0,
    item_id: 0,
    uom: '件',
    min_qty: 1,
    price_list_rate: 0,
    currency: 'CNY',
    party_type: '',
    party_id: null,
    valid_from: null,
    valid_upto: null,
    notes: '',
  })
  const [savingIp, setSavingIp] = useState(false)

  const flatWarehouses = useMemo(
    () => flattenWarehouses(warehousesTree).filter((w) => !w.is_group),
    [warehousesTree],
  )
  const flatGroups = useMemo(() => flattenItemGroups(itemGroupsTree), [itemGroupsTree])
  const defaultMainWarehouseId = useMemo(
    () => flatWarehouses.find((w) => w.warehouse_type === 'standard')?.id ?? flatWarehouses[0]?.id ?? null,
    [flatWarehouses],
  )

  const loadItems = useCallback(async () => {
    setLoading(true)
    try {
      const res = await wmsApi.listItems({
        q: q.trim() || undefined,
        item_group_id: groupFilter ? Number(groupFilter) : undefined,
        status: statusFilter || undefined,
        is_stock_item:
          kindFilter === 'stock' ? true : kindFilter === 'non_stock' ? false : undefined,
        is_bundle: kindFilter === 'bundle' ? true : undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setItems(res.data.list || [])
        setTotal(res.data.total || 0)
      } else {
        onNotify('error', res.message || '加载物料主档失败')
      }
    } catch {
      onNotify('error', '加载物料主档失败')
    } finally {
      setLoading(false)
    }
  }, [groupFilter, kindFilter, onNotify, page, q, statusFilter])

  useEffect(() => {
    if (subView === 'skus') {
      void loadItems()
    }
  }, [loadItems, subView])

  const loadBundles = useCallback(async () => {
    setBundlesLoading(true)
    try {
      const res = await wmsApi.listBundles()
      if (res.code === 0 && Array.isArray(res.data)) {
        setBundles(res.data)
      }
    } finally {
      setBundlesLoading(false)
    }
  }, [])

  const loadPriceLists = useCallback(async () => {
    setPricesLoading(true)
    try {
      const typeFilter: 'selling' | 'buying' | '' =
        access.canViewPrice && !access.canViewCost
          ? 'selling'
          : !access.canViewPrice && access.canViewCost
            ? 'buying'
            : ''
      const res = await wmsApi.listPriceLists(typeFilter)
      if (res.code === 0 && Array.isArray(res.data)) {
        const filtered = res.data.filter((pl) => {
          if (pl.is_buying && !access.canViewCost) return false
          if (pl.is_selling && !access.canViewPrice) return false
          return true
        })
        setPriceLists(filtered)
        setSelectedPriceListId((prev) => {
          if (prev && filtered.some((p) => p.id === prev)) return prev
          return filtered[0]?.id ?? null
        })
      }
    } finally {
      setPricesLoading(false)
    }
  }, [access.canViewCost, access.canViewPrice])

  const loadItemPrices = useCallback(async (plId: number | null) => {
    if (!plId) {
      setItemPrices([])
      return
    }
    const res = await wmsApi.listItemPrices({ price_list_id: plId })
    if (res.code === 0 && Array.isArray(res.data)) {
      setItemPrices(res.data)
    }
  }, [])

  useEffect(() => {
    if (subView === 'bundles') void loadBundles()
    if (subView === 'prices') void loadPriceLists()
  }, [loadBundles, loadPriceLists, subView])

  useEffect(() => {
    if (subView === 'prices') void loadItemPrices(selectedPriceListId)
  }, [loadItemPrices, selectedPriceListId, subView])

  const openItemDetail = useCallback(
    async (itemId: number) => {
      setDetailOpen(true)
      setDetailLoading(true)
      try {
        const res = await wmsApi.getItem(itemId)
        if (res.code === 0 && res.data) {
          setDetail(res.data)
        } else {
          onNotify('error', res.message || '加载物料详情失败')
          setDetailOpen(false)
        }
      } catch {
        onNotify('error', '加载物料详情失败')
        setDetailOpen(false)
      } finally {
        setDetailLoading(false)
      }
    },
    [onNotify],
  )

  const openCreateItem = useCallback(() => {
    setEditingItemId(null)
    setItemForm(defaultItemForm(defaultMainWarehouseId))
    setItemModalOpen(true)
  }, [defaultMainWarehouseId])

  useEffect(() => {
    if (autoOpenNew && access.canCreate) {
      setSubView('skus')
      openCreateItem()
      onConsumeDeepLink?.()
    } else if (autoOpenId && autoOpenId > 0) {
      setSubView('skus')
      void openItemDetail(autoOpenId)
      onConsumeDeepLink?.()
    }
  }, [access.canCreate, autoOpenId, autoOpenNew, onConsumeDeepLink, openCreateItem, openItemDetail])

  const openEditItem = (item: ErpItem) => {
    setEditingItemId(item.id)
    setItemForm({
      item_code: item.item_code,
      item_name: item.item_name,
      item_name_en: item.item_name_en || '',
      item_group_id: item.item_group_id ?? null,
      specification: item.specification || '',
      description: item.description || '',
      stock_uom: item.stock_uom || '件',
      purchase_uom: item.purchase_uom || item.stock_uom || '件',
      sales_uom: item.sales_uom || item.stock_uom || '件',
      uom_conversions: Array.isArray(item.uom_conversions) ? item.uom_conversions : [],
      is_stock_item: item.is_stock_item,
      is_sales_item: item.is_sales_item,
      is_purchase_item: item.is_purchase_item,
      is_bundle: item.is_bundle,
      is_subcontracted: item.is_subcontracted,
      default_drop_ship: item.default_drop_ship,
      valuation_method: (item.valuation_method as WmsValuationMethod) || 'moving_average',
      standard_cost: item.standard_cost || 0,
      valuation_rate: item.valuation_rate || 0,
      default_sell_price: item.default_sell_price || 0,
      currency: item.currency || 'CNY',
      safety_stock: item.safety_stock || 0,
      reorder_level: item.reorder_level || 0,
      reorder_qty: item.reorder_qty || 0,
      lead_time_days: item.lead_time_days || 0,
      min_order_qty: item.min_order_qty || 1,
      has_batch_no: item.has_batch_no,
      has_expiry_date: item.has_expiry_date,
      has_serial_no: item.has_serial_no,
      warranty_days: item.warranty_days || 0,
      weight_kg: item.weight_kg || 0,
      hs_code: item.hs_code || '',
      barcode: item.barcode || '',
      default_warehouse_id: item.default_warehouse_id ?? null,
      default_supplier_id: item.default_supplier_id ?? null,
      image_url: item.image_url || '',
      status: item.status || 'active',
      notes: item.notes || '',
      custom_fields: item.custom_fields || {},
    })
    setItemModalOpen(true)
  }

  const handleSaveItem = async () => {
    if (!itemForm.item_name.trim()) {
      onNotify('warning', '请填写物料中文名称')
      return
    }
    setSavingItem(true)
    try {
      const payload: ErpItemInput = {
        ...itemForm,
        item_name: itemForm.item_name.trim(),
        item_code: itemForm.item_code?.trim() || '',
        uom_conversions: (itemForm.uom_conversions || []).filter((c) => c.uom.trim() && c.factor > 0),
      }
      const res = editingItemId
        ? await wmsApi.updateItem(editingItemId, payload)
        : await wmsApi.createItem(payload)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存物料失败')
        return
      }
      onNotify('success', editingItemId ? '物料主档已更新' : '新物料已建档')
      setItemModalOpen(false)
      void loadItems()
      onDataChanged()
      if (detailOpen && editingItemId && detail?.item.id === editingItemId) {
        void openItemDetail(editingItemId)
      }
    } finally {
      setSavingItem(false)
    }
  }

  const handleDeleteItem = async (item: ErpItem) => {
    if (!window.confirm(`确认删除物料「${item.item_code} - ${item.item_name}」？若已存在库存台账记录，系统将阻止删除以保护账务完整。`)) {
      return
    }
    const res = await wmsApi.deleteItem(item.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '删除物料失败')
      return
    }
    onNotify('success', '物料已删除')
    if (detail?.item.id === item.id) setDetailOpen(false)
    void loadItems()
    onDataChanged()
  }

  const handleAddPartyCode = async () => {
    if (!detail?.item.id) return
    if (!partyForm.party_sku.trim()) {
      onNotify('warning', '请填写往来方料号 (SKU)')
      return
    }
    setSavingParty(true)
    try {
      const res = await wmsApi.createItemPartyCode(detail.item.id, {
        ...partyForm,
        party_sku: partyForm.party_sku.trim(),
      })
      if (res.code !== 0) {
        onNotify('error', res.message || '新增料号映射失败')
        return
      }
      onNotify('success', '往来方料号映射已添加')
      setPartyForm({
        party_type: access.canViewCost ? partyForm.party_type : 'customer',
        party_id: 0,
        party_name: '',
        party_sku: '',
        party_item_name: '',
        notes: '',
      })
      void openItemDetail(detail.item.id)
    } finally {
      setSavingParty(false)
    }
  }

  const handleDeletePartyCode = async (codeId: number) => {
    if (!detail?.item.id) return
    const res = await wmsApi.deleteItemPartyCode(detail.item.id, codeId)
    if (res.code !== 0) {
      onNotify('error', res.message || '删除映射失败')
      return
    }
    onNotify('success', '料号映射已移除')
    void openItemDetail(detail.item.id)
  }

  const handleSyncFromTrade = async () => {
    setSyncing(true)
    setSyncResult(null)
    try {
      const res = await wmsApi.syncItemsFromTrade({
        limit: Number(syncForm.limit) || 500,
        link_order_items: syncForm.link_order_items,
        default_warehouse_id: syncForm.default_warehouse_id ? Number(syncForm.default_warehouse_id) : null,
        default_item_group_id: syncForm.default_item_group_id ? Number(syncForm.default_item_group_id) : null,
      })
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '从外贸库同步物料失败')
        return
      }
      setSyncResult(res.data)
      onNotify(
        'success',
        `同步完成：新增 ${res.data.created_count} 个 SKU，跳过 ${res.data.skipped_count} 个已存在 SKU，关联 ${res.data.linked_order_items} 条外贸明细`,
      )
      void loadItems()
      onDataChanged()
    } finally {
      setSyncing(false)
    }
  }

  /* ---------------- Item Groups CRUD ---------------- */
  const handleSaveGroup = async () => {
    if (!groupForm.code.trim() || !groupForm.name.trim()) {
      onNotify('warning', '请填写分类编码与分类名称')
      return
    }
    setSavingGroup(true)
    try {
      const res = editingGroupId
        ? await wmsApi.updateItemGroup(editingGroupId, groupForm)
        : await wmsApi.createItemGroup(groupForm)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存物料分类失败')
        return
      }
      onNotify('success', editingGroupId ? '物料分类已更新' : '物料分类已创建')
      setGroupModalOpen(false)
      onDataChanged()
    } finally {
      setSavingGroup(false)
    }
  }

  const handleDeleteGroup = async (g: ErpItemGroup) => {
    if (!window.confirm(`确认删除物料分类「${g.name}」？`)) return
    const res = await wmsApi.deleteItemGroup(g.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '删除物料分类失败')
      return
    }
    onNotify('success', '物料分类已删除')
    onDataChanged()
  }

  /* ---------------- Bundles CRUD ---------------- */
  const handleSaveBundle = async () => {
    const validItems = bundleForm.items.filter((i) => i.child_item_id > 0 && i.qty > 0)
    if (!bundleForm.parent_item_id || validItems.length === 0) {
      onNotify('warning', '请选择父套件 SKU 并至少添加 1 行有效子件')
      return
    }
    setSavingBundle(true)
    try {
      const payload: ErpProductBundleInput = { ...bundleForm, items: validItems }
      const res = editingBundleId
        ? await wmsApi.updateBundle(editingBundleId, payload)
        : await wmsApi.createBundle(payload)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存组合套件失败')
        return
      }
      onNotify('success', editingBundleId ? '组合套件已更新' : '组合套件已创建')
      setBundleModalOpen(false)
      void loadBundles()
      onDataChanged()
    } finally {
      setSavingBundle(false)
    }
  }

  const handleDeleteBundle = async (b: ErpProductBundle) => {
    if (!window.confirm(`确认删除组合套件「${b.bundle_name || b.parent_item_name}」？`)) return
    const res = await wmsApi.deleteBundle(b.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '删除套件失败')
      return
    }
    onNotify('success', '组合套件已删除')
    void loadBundles()
  }

  /* ---------------- Price Lists & Item Prices CRUD ---------------- */
  const handleSavePriceList = async () => {
    if (!plForm.name.trim()) {
      onNotify('warning', '请填写价目表名称')
      return
    }
    if (!plForm.is_selling && !plForm.is_buying) {
      onNotify('warning', '请至少选择销售价目表或采购价目表类型')
      return
    }
    setSavingPl(true)
    try {
      const res = editingPlId
        ? await wmsApi.updatePriceList(editingPlId, plForm)
        : await wmsApi.createPriceList(plForm)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存价目表失败')
        return
      }
      onNotify('success', editingPlId ? '价目表已更新' : '价目表已创建')
      setPlModalOpen(false)
      void loadPriceLists()
    } finally {
      setSavingPl(false)
    }
  }

  const handleDeletePriceList = async (pl: ErpPriceList) => {
    if (!window.confirm(`确认删除价目表「${pl.name}」及其下全部价格明细？`)) return
    const res = await wmsApi.deletePriceList(pl.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '删除价目表失败')
      return
    }
    onNotify('success', '价目表已删除')
    void loadPriceLists()
  }

  const handleSaveItemPrice = async () => {
    if (!ipForm.price_list_id || !ipForm.item_id) {
      onNotify('warning', '请选择价目表与物料 SKU')
      return
    }
    setSavingIp(true)
    try {
      const res = editingIpId
        ? await wmsApi.updateItemPrice(editingIpId, ipForm)
        : await wmsApi.createItemPrice(ipForm)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存物料价格失败')
        return
      }
      onNotify('success', editingIpId ? '定价记录已更新' : '定价记录已添加')
      setIpModalOpen(false)
      void loadItemPrices(selectedPriceListId)
    } finally {
      setSavingIp(false)
    }
  }

  const handleDeleteItemPrice = async (ip: ErpItemPrice) => {
    if (!window.confirm('确认删除该条物料定价？')) return
    const res = await wmsApi.deleteItemPrice(ip.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '删除定价失败')
      return
    }
    onNotify('success', '定价记录已删除')
    void loadItemPrices(selectedPriceListId)
  }

  const detailIndex = detail ? items.findIndex((x) => x.id === detail.item.id) : -1
  const selectedPriceList = priceLists.find((p) => p.id === selectedPriceListId) || null

  return (
    <div className="space-y-3.5">
      {/* Inner sub-view pills & primary actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['skus', 'SKU 物料库', Package],
              ['groups', '物料分类', FolderTree],
              ['bundles', '组合套件', Boxes],
              ['prices', '价目表与定价', Tag],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubView(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
                subView === id
                  ? 'bg-[#2F567E]/12 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'skus' && (
            <>
              <button
                type="button"
                disabled={!access.canCreate}
                onClick={() => {
                  setSyncResult(null)
                  setSyncModalOpen(true)
                }}
                className={BTN_SECONDARY}
              >
                <Sparkles className="h-3.5 w-3.5 text-[#2F567E]" />
                <span>从外贸历史订单/报价库一键同步</span>
              </button>
              <button
                type="button"
                disabled={!access.canCreate}
                onClick={openCreateItem}
                className={BTN_PRIMARY}
              >
                <Plus className="h-3.5 w-3.5" />
                新建物料
              </button>
            </>
          )}
          {subView === 'groups' && (
            <button
              type="button"
              disabled={!access.canCreate}
              onClick={() => {
                setEditingGroupId(null)
                setGroupForm({ code: '', name: '', parent_id: null, is_group: false, description: '', sort_order: 10 })
                setGroupModalOpen(true)
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              新建分类
            </button>
          )}
          {subView === 'bundles' && (
            <button
              type="button"
              disabled={!access.canCreate}
              onClick={() => {
                setEditingBundleId(null)
                setBundleForm({
                  parent_item_id: allItemsBrief.find((i) => i.is_bundle)?.id || allItemsBrief[0]?.id || 0,
                  bundle_name: '',
                  description: '',
                  is_active: true,
                  items: [{ child_item_id: allItemsBrief[0]?.id || 0, qty: 1, uom: '件', sort_order: 1 }],
                })
                setBundleModalOpen(true)
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              新建组合套件
            </button>
          )}
          {subView === 'prices' && (
            <button
              type="button"
              disabled={!access.canCreate || (!access.canViewCost && !access.canViewPrice)}
              onClick={() => {
                setEditingPlId(null)
                setPlForm({
                  name: '',
                  currency: 'CNY',
                  is_selling: access.canViewPrice,
                  is_buying: !access.canViewPrice && access.canViewCost,
                  is_default: false,
                  enabled: true,
                  notes: '',
                })
                setPlModalOpen(true)
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              新建价目表
            </button>
          )}
        </div>
      </div>

      {/* ========================== SUB-VIEW 1: SKU MASTER ========================== */}
      {subView === 'skus' && (
        <>
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] md:flex-row md:flex-wrap md:items-center">
            <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white md:w-72">
              <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  setPage(1)
                }}
                placeholder="搜索 SKU 编码、品名、规格、条码或 HS 编码..."
                className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-slate-800 outline-none placeholder:text-slate-400"
              />
              {q && (
                <button type="button" onClick={() => setQ('')} className="mr-1.5 text-slate-400 hover:text-slate-600">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={groupFilter}
              onChange={(e) => {
                setGroupFilter(e.target.value)
                setPage(1)
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="">全部物料分类</option>
              {flatGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {'　'.repeat(g.depth)}
                  {g.name}
                </option>
              ))}
            </select>

            <select
              value={kindFilter}
              onChange={(e) => {
                setKindFilter(e.target.value as typeof kindFilter)
                setPage(1)
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="all">全部物料属性</option>
              <option value="stock">仅库存物料</option>
              <option value="non_stock">非库存/服务物料</option>
              <option value="bundle">仅组合套件 SKU</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="">全部状态</option>
              <option value="active">启用中</option>
              <option value="inactive">已停用</option>
              <option value="discontinued">已淘汰</option>
            </select>

            <button type="button" onClick={() => void loadItems()} className={`${BTN_SECONDARY} md:ml-auto`}>
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>
          </div>

          {!access.canViewCost && (
            <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2 text-xs text-[#224264]">
              当前岗位权限已自动脱敏隐藏物料采购成本、估值单价、库存总值与默认供应商字段，您可正常查看 SKU 参数与库存数量。
            </div>
          )}

          {loading ? (
            <WmsLoading />
          ) : items.length === 0 ? (
            <WmsEmpty
              title="尚未建立物料主档"
              description="您可以手工新建标准 SKU，或点击上方「从外贸历史订单/报价库一键同步」将既有外贸产品快速沉淀为标准物料库。"
              action={
                access.canCreate && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSyncResult(null)
                        setSyncModalOpen(true)
                      }}
                      className={BTN_SECONDARY}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#2F567E]" />
                      从外贸库一键同步
                    </button>
                    <button type="button" onClick={openCreateItem} className={BTN_PRIMARY}>
                      <Plus className="h-3.5 w-3.5" />
                      新建物料
                    </button>
                  </div>
                )
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-3.5 py-2.5">SKU / 品名规格</th>
                        <th className="px-3 py-2.5">分类与属性</th>
                        <th className="px-3 py-2.5">单位 / 计价法</th>
                        <th className="px-3 py-2.5 text-right">总现存量</th>
                        <th className="px-3 py-2.5 text-right">预计可用</th>
                        {access.canViewPrice && <th className="px-3 py-2.5 text-right">默认卖价</th>}
                        {access.canViewCost && <th className="px-3 py-2.5 text-right">估值单价 / 总值</th>}
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-3.5 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {items.map((item) => {
                        const st = ITEM_STATUS_META[item.status] || ITEM_STATUS_META.active
                        const showCost = access.canViewCost && !item.cost_redacted
                        const showPrice = access.canViewPrice && !item.price_redacted
                        return (
                          <tr
                            key={item.id}
                            className="transition hover:bg-slate-50/70"
                          >
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-start gap-2.5">
                                {item.image_url ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={item.image_url}
                                    alt={item.item_name}
                                    className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 object-cover"
                                  />
                                ) : (
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
                                    <Package className="h-4 w-4" />
                                  </span>
                                )}
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => void openItemDetail(item.id)}
                                    className="block truncate text-left font-mono text-xs font-semibold text-[#2F567E] hover:underline"
                                  >
                                    {item.item_code}
                                  </button>
                                  <div className="max-w-[260px] truncate font-medium text-slate-900">
                                    {item.item_name}
                                  </div>
                                  {item.specification && (
                                    <div className="max-w-[260px] truncate text-[11px] text-slate-400">
                                      {item.specification}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="text-slate-700">{item.item_group_name || '未分类'}</div>
                              <div className="mt-1 flex flex-wrap gap-1">
                                {item.is_bundle && (
                                  <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-700">
                                    套件
                                  </span>
                                )}
                                {item.has_batch_no && (
                                  <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                                    批次
                                  </span>
                                )}
                                {item.has_serial_no && (
                                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                                    序列号
                                  </span>
                                )}
                                {item.hs_code && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                    HS {item.hs_code}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-slate-800">{item.stock_uom || '件'}</div>
                              <div className="text-[11px] text-slate-400">
                                {VALUATION_METHOD_LABELS[item.valuation_method as WmsValuationMethod] || item.valuation_method}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <StockAvailabilityDot
                                  availableQty={item.total_actual_qty || 0}
                                  requiredQty={Math.max(1, item.reorder_level || item.safety_stock || 1)}
                                />
                                <span className="font-semibold text-slate-900">
                                  {formatQty(item.total_actual_qty)}
                                </span>
                              </div>
                              {(item.safety_stock > 0 || item.reorder_level > 0) && (
                                <div className="text-[10px] text-slate-400">
                                  安全 {formatQty(item.safety_stock)} / 补货 {formatQty(item.reorder_level)}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#2F567E]">
                              {formatQty(item.total_projected_qty)}
                            </td>
                            {access.canViewPrice && (
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">
                                {showPrice ? formatMoney(item.default_sell_price, item.currency || 'CNY') : '-'}
                              </td>
                            )}
                            {access.canViewCost && (
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                {showCost ? (
                                  <>
                                    <div className="font-medium text-slate-800">
                                      {formatMoney(item.valuation_rate, 'CNY')}
                                    </div>
                                    <div className="text-[10px] text-slate-400">
                                      总值 {formatMoney(item.total_stock_value || 0, 'CNY')}
                                    </div>
                                  </>
                                ) : (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>
                            )}
                            <td className="px-3 py-2.5">
                              <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                                {st.label}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void openItemDetail(item.id)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Eye className="h-3 w-3" />
                                  详情
                                </button>
                                {access.canWrite && (
                                  <button
                                    type="button"
                                    onClick={() => openEditItem(item)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-[#2F567E] hover:bg-sky-50"
                                  >
                                    <Edit3 className="h-3 w-3" />
                                    编辑
                                  </button>
                                )}
                                {access.canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteItem(item)}
                                    aria-label={`删除 ${item.item_code}`}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Compact Cards (Zero Horizontal Overflow on 390x844) */}
              <div className="grid gap-2.5 lg:hidden">
                {items.map((item) => {
                  const st = ITEM_STATUS_META[item.status] || ITEM_STATUS_META.active
                  const showCost = access.canViewCost && !item.cost_redacted
                  const showPrice = access.canViewPrice && !item.price_redacted
                  return (
                    <article
                      key={item.id}
                      className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => void openItemDetail(item.id)}
                            className="font-mono text-xs font-semibold text-[#2F567E]"
                          >
                            {item.item_code}
                          </button>
                          <h4 className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                            {item.item_name}
                          </h4>
                          {item.specification && (
                            <p className="truncate text-xs text-slate-500">{item.specification}</p>
                          )}
                        </div>
                        <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                      </div>

                      <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs">
                        <div>
                          <div className="text-[10px] text-slate-400">总现存量</div>
                          <div className="mt-0.5 flex items-center gap-1 font-mono font-semibold text-slate-900">
                            <StockAvailabilityDot
                              availableQty={item.total_actual_qty || 0}
                              requiredQty={Math.max(1, item.reorder_level || item.safety_stock || 1)}
                            />
                            {formatQty(item.total_actual_qty)} {item.stock_uom}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400">预计可用</div>
                          <div className="mt-0.5 font-mono font-semibold text-[#2F567E]">
                            {formatQty(item.total_projected_qty)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400">
                            {showCost ? '估值单价' : showPrice ? '默认卖价' : '物料分类'}
                          </div>
                          <div className="mt-0.5 truncate font-mono font-semibold text-slate-800">
                            {showCost
                              ? formatMoney(item.valuation_rate, 'CNY')
                              : showPrice
                                ? formatMoney(item.default_sell_price, item.currency || 'CNY')
                                : item.item_group_name || '未分类'}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1 text-[10px]">
                          {item.has_batch_no && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 font-medium text-sky-700">批次</span>
                          )}
                          {item.has_serial_no && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">序列号</span>
                          )}
                          {item.is_bundle && (
                            <span className="rounded bg-violet-50 px-1.5 py-0.5 font-medium text-violet-700">套件</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openItemDetail(item.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700"
                          >
                            详情
                          </button>
                          {access.canWrite && (
                            <button
                              type="button"
                              onClick={() => openEditItem(item)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white"
                            >
                              编辑
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>

              <WmsPagination page={page} size={20} total={total} onChange={setPage} />
            </>
          )}
        </>
      )}

      {/* ========================== SUB-VIEW 2: ITEM GROUPS ========================== */}
      {subView === 'groups' && (
        <div className="rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {flatGroups.length === 0 ? (
            <WmsEmpty title="暂无物料分类" description="可按产品大类建立树形分类结构，方便物料检索与汇总统计。" />
          ) : (
            <div className="divide-y divide-slate-100">
              {flatGroups.map((g) => (
                <div
                  key={g.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-slate-50/70"
                  style={{ paddingLeft: `${16 + g.depth * 20}px` }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#2F567E]">{g.code}</span>
                      <span className="text-sm font-semibold text-slate-900">{g.name}</span>
                      {g.is_group && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          分类组
                        </span>
                      )}
                      {typeof g.item_count === 'number' && (
                        <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-sky-700">
                          {g.item_count} 个 SKU
                        </span>
                      )}
                    </div>
                    {g.description && <p className="mt-0.5 text-xs text-slate-500">{g.description}</p>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {access.canWrite && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGroupId(g.id)
                          setGroupForm({
                            code: g.code,
                            name: g.name,
                            parent_id: g.parent_id ?? null,
                            is_group: g.is_group,
                            description: g.description || '',
                            sort_order: g.sort_order || 10,
                          })
                          setGroupModalOpen(true)
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        编辑
                      </button>
                    )}
                    {access.canDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteGroup(g)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ========================== SUB-VIEW 3: PRODUCT BUNDLES ========================== */}
      {subView === 'bundles' && (
        <>
          {bundlesLoading ? (
            <WmsLoading />
          ) : bundles.length === 0 ? (
            <WmsEmpty
              title="暂无组合套件"
              description="可将礼盒套装、主机+配件组合或打包 SKU 定义为组合套件，销售出库时按子件自动扣减实际库存。"
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {bundles.map((bundle) => (
                <article
                  key={bundle.id}
                  className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-violet-50 px-2 py-0.5 font-mono text-xs font-semibold text-violet-700">
                          {bundle.parent_item_code || `#${bundle.parent_item_id}`}
                        </span>
                        <h4 className="truncate text-sm font-semibold text-slate-900">
                          {bundle.bundle_name || bundle.parent_item_name}
                        </h4>
                      </div>
                      {bundle.description && (
                        <p className="mt-1 text-xs text-slate-500">{bundle.description}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {access.canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBundleId(bundle.id)
                            setBundleForm({
                              parent_item_id: bundle.parent_item_id,
                              bundle_name: bundle.bundle_name,
                              description: bundle.description,
                              is_active: bundle.is_active,
                              items: (bundle.items || []).map((it) => ({
                                child_item_id: it.child_item_id,
                                qty: it.qty,
                                uom: it.uom,
                                sort_order: it.sort_order,
                              })),
                            })
                            setBundleModalOpen(true)
                          }}
                          className="inline-flex h-7 items-center rounded-md border border-slate-200 px-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          编辑
                        </button>
                      )}
                      {access.canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteBundle(bundle)}
                          className="inline-flex h-7 items-center rounded-md border border-rose-200 px-2 text-xs font-medium text-rose-600 hover:bg-rose-50"
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5">
                    <div className="text-[11px] font-semibold text-slate-500">
                      包含子件（{(bundle.items || []).length} 项）
                    </div>
                    {(bundle.items || []).map((ci) => (
                      <div
                        key={ci.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate text-slate-800">
                          <span className="font-mono text-[#2F567E]">{ci.child_item_code}</span>{' '}
                          {ci.child_item_name}
                        </span>
                        <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-700">
                          × {formatQty(ci.qty)} {ci.uom || '件'}
                        </span>
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {/* ========================== SUB-VIEW 4: PRICE LISTS & ITEM PRICES ========================== */}
      {subView === 'prices' && (
        <>
          {!access.canViewCost && !access.canViewPrice ? (
            <WmsEmpty
              title="当前岗位未开放价目表权限"
              description="根据企业价格隔离规范，当前账号仅可操作库存数量与仓库流转，不可查看销售或采购价目表。"
            />
          ) : pricesLoading ? (
            <WmsLoading />
          ) : (
            <div className="grid gap-3.5 lg:grid-cols-12">
              {/* Left: Price Lists */}
              <div className="space-y-2 lg:col-span-4">
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-slate-800">价目表目录</h4>
                    <span className="text-[11px] text-slate-400">{priceLists.length} 个</span>
                  </div>
                  {priceLists.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">暂无价目表</div>
                  ) : (
                    <div className="space-y-1.5">
                      {priceLists.map((pl) => {
                        const active = selectedPriceListId === pl.id
                        return (
                          <div
                            key={pl.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                              active
                                ? 'border-[#2F567E] bg-[#2F567E]/[0.06] text-[#224264]'
                                : 'border-slate-200/80 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedPriceListId(pl.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="truncate font-semibold">{pl.name}</div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px]">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-600">
                                  {pl.currency}
                                </span>
                                {pl.is_selling && (
                                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">销售</span>
                                )}
                                {pl.is_buying && (
                                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700">采购</span>
                                )}
                                {pl.is_default && (
                                  <span className="rounded bg-sky-50 px-1.5 py-0.5 text-sky-700">默认</span>
                                )}
                              </div>
                            </button>
                            <div className="flex shrink-0 items-center gap-1">
                              {access.canWrite && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPlId(pl.id)
                                    setPlForm({
                                      name: pl.name,
                                      currency: pl.currency,
                                      is_selling: pl.is_selling,
                                      is_buying: pl.is_buying,
                                      is_default: pl.is_default,
                                      enabled: pl.enabled,
                                      notes: pl.notes || '',
                                    })
                                    setPlModalOpen(true)
                                  }}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                  aria-label="编辑价目表"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {access.canDelete && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeletePriceList(pl)}
                                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  aria-label="删除价目表"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Item Prices in Selected Price List */}
              <div className="lg:col-span-8">
                <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        {selectedPriceList ? `${selectedPriceList.name} · 物料定价明细` : '请选择左侧价目表'}
                      </h4>
                      <p className="text-xs text-slate-500">支持按起订量阶梯价与有效期维护标准定价</p>
                    </div>
                    {selectedPriceList && access.canCreate && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingIpId(null)
                          setIpForm({
                            price_list_id: selectedPriceList.id,
                            item_id: allItemsBrief[0]?.id || 0,
                            uom: '件',
                            min_qty: 1,
                            price_list_rate: 0,
                            currency: selectedPriceList.currency || 'CNY',
                            party_type: '',
                            party_id: null,
                            valid_from: null,
                            valid_upto: null,
                            notes: '',
                          })
                          setIpModalOpen(true)
                        }}
                        className={BTN_PRIMARY}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        新增定价
                      </button>
                    )}
                  </div>

                  {!selectedPriceList || itemPrices.length === 0 ? (
                    <WmsEmpty title="暂无物料定价记录" description="点击右上角「新增定价」为该价目表添加 SKU 价格与阶梯起订量。" />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200/80 bg-slate-50 text-[11px] font-semibold text-slate-500">
                            <th className="px-3 py-2">物料 SKU</th>
                            <th className="px-3 py-2">单位 / 起订量</th>
                            <th className="px-3 py-2 text-right">单价</th>
                            <th className="px-3 py-2">有效期</th>
                            <th className="px-3 py-2 text-right">操作</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {itemPrices.map((ip) => (
                            <tr key={ip.id} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2">
                                <div className="font-mono font-semibold text-[#2F567E]">{ip.item_code}</div>
                                <div className="text-slate-700">{ip.item_name}</div>
                              </td>
                              <td className="px-3 py-2 tabular-nums">
                                {ip.uom || '件'} · ≥ {formatQty(ip.min_qty)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                                {formatMoney(ip.price_list_rate, ip.currency || 'CNY')}
                              </td>
                              <td className="px-3 py-2 text-[11px] text-slate-500">
                                {ip.valid_from || ip.valid_upto
                                  ? `${ip.valid_from ? formatDate(ip.valid_from) : '不限'} ~ ${ip.valid_upto ? formatDate(ip.valid_upto) : '长期'}`
                                  : '长期有效'}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex items-center gap-1">
                                  {access.canWrite && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingIpId(ip.id)
                                        setIpForm({
                                          price_list_id: ip.price_list_id,
                                          item_id: ip.item_id,
                                          uom: ip.uom || '件',
                                          min_qty: ip.min_qty || 1,
                                          price_list_rate: ip.price_list_rate,
                                          currency: ip.currency || 'CNY',
                                          party_type: ip.party_type || '',
                                          party_id: ip.party_id ?? null,
                                          valid_from: ip.valid_from ?? null,
                                          valid_upto: ip.valid_upto ?? null,
                                          notes: ip.notes || '',
                                        })
                                        setIpModalOpen(true)
                                      }}
                                      className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                                    >
                                      编辑
                                    </button>
                                  )}
                                  {access.canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteItemPrice(ip)}
                                      className="rounded border border-rose-200 px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50"
                                    >
                                      删除
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ========================== MODAL: CREATE / EDIT ITEM ========================== */}
      <WmsModal
        open={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        title={editingItemId ? '编辑物料主档' : '新建物料主档 (SKU)'}
        subtitle="完整维护物料规格、单位换算、计价法、安全库存、批次/序列号与自定义扩展字段"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setItemModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingItem}
              onClick={() => void handleSaveItem()}
              className={BTN_PRIMARY}
            >
              {savingItem && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {editingItemId ? '保存修改' : '确认建档'}
            </button>
          </>
        }
      >
        <div className="space-y-5">
          {/* Basic Info */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <WmsField label="SKU 编码" hint="留空自动按编号规则生成">
              <input
                type="text"
                value={itemForm.item_code || ''}
                onChange={(e) => setItemForm((f) => ({ ...f, item_code: e.target.value }))}
                placeholder="如 SKU-2026-0001"
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
            <WmsField label="物料中文名称" required>
              <input
                type="text"
                value={itemForm.item_name}
                onChange={(e) => setItemForm((f) => ({ ...f, item_name: e.target.value }))}
                placeholder="如 便携式激光测距仪 60M"
                className={INPUT_CLS}
              />
            </WmsField>
            <WmsField label="物料英文品名">
              <input
                type="text"
                value={itemForm.item_name_en || ''}
                onChange={(e) => setItemForm((f) => ({ ...f, item_name_en: e.target.value }))}
                placeholder="Laser Distance Meter 60M"
                className={INPUT_CLS}
              />
            </WmsField>
            <WmsField label="物料分类">
              <select
                value={itemForm.item_group_id ?? ''}
                onChange={(e) =>
                  setItemForm((f) => ({ ...f, item_group_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">未分类</option>
                {flatGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {'　'.repeat(g.depth)}
                    {g.name}
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="规格型号">
              <input
                type="text"
                value={itemForm.specification || ''}
                onChange={(e) => setItemForm((f) => ({ ...f, specification: e.target.value }))}
                placeholder="颜色 / 尺寸 / 电压 / 材质"
                className={INPUT_CLS}
              />
            </WmsField>
            <WmsField label="物料状态">
              <select
                value={itemForm.status || 'active'}
                onChange={(e) => setItemForm((f) => ({ ...f, status: e.target.value }))}
                className={SELECT_CLS}
              >
                <option value="active">启用中</option>
                <option value="inactive">已停用</option>
                <option value="discontinued">已淘汰</option>
              </select>
            </WmsField>
          </div>

          {/* UOM & Valuation & Pricing */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5">
            <h4 className="mb-2.5 text-xs font-semibold text-slate-800">计量单位、计价法与价格策略</h4>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <WmsField label="库存基本单位" required>
                <input
                  list="wms-uom-options"
                  value={itemForm.stock_uom || '件'}
                  onChange={(e) => setItemForm((f) => ({ ...f, stock_uom: e.target.value }))}
                  className={INPUT_CLS}
                />
              </WmsField>
              <WmsField label="采购单位">
                <input
                  list="wms-uom-options"
                  value={itemForm.purchase_uom || ''}
                  onChange={(e) => setItemForm((f) => ({ ...f, purchase_uom: e.target.value }))}
                  placeholder="同库存单位"
                  className={INPUT_CLS}
                />
              </WmsField>
              <WmsField label="销售单位">
                <input
                  list="wms-uom-options"
                  value={itemForm.sales_uom || ''}
                  onChange={(e) => setItemForm((f) => ({ ...f, sales_uom: e.target.value }))}
                  placeholder="同库存单位"
                  className={INPUT_CLS}
                />
              </WmsField>
              <WmsField label="存货计价法">
                <select
                  value={itemForm.valuation_method || 'moving_average'}
                  onChange={(e) => setItemForm((f) => ({ ...f, valuation_method: e.target.value }))}
                  className={SELECT_CLS}
                >
                  <option value="moving_average">移动加权平均</option>
                  <option value="fifo">先进先出 (FIFO)</option>
                  <option value="standard">标准成本法</option>
                </select>
              </WmsField>

              {access.canViewCost && (
                <>
                  <WmsField label="标准成本 (CNY)">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={itemForm.standard_cost ?? 0}
                      onChange={(e) => setItemForm((f) => ({ ...f, standard_cost: Number(e.target.value) || 0 }))}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                    />
                  </WmsField>
                  <WmsField label="期初/当前估值单价 (CNY)">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={itemForm.valuation_rate ?? 0}
                      onChange={(e) => setItemForm((f) => ({ ...f, valuation_rate: Number(e.target.value) || 0 }))}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                    />
                  </WmsField>
                </>
              )}

              {access.canViewPrice && (
                <>
                  <WmsField label="默认销售价">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={itemForm.default_sell_price ?? 0}
                      onChange={(e) => setItemForm((f) => ({ ...f, default_sell_price: Number(e.target.value) || 0 }))}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                    />
                  </WmsField>
                  <WmsField label="默认币种">
                    <select
                      value={itemForm.currency || 'CNY'}
                      onChange={(e) => setItemForm((f) => ({ ...f, currency: e.target.value }))}
                      className={SELECT_CLS}
                    >
                      {COMMON_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </WmsField>
                </>
              )}
            </div>
            <datalist id="wms-uom-options">
              {COMMON_UOMS.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>

            {/* Multi-UOM conversions */}
            <div className="mt-3 border-t border-slate-200/70 pt-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-600">多单位换算（如 1 箱 = 24 件）</span>
                <button
                  type="button"
                  onClick={() =>
                    setItemForm((f) => ({
                      ...f,
                      uom_conversions: [...(f.uom_conversions || []), { uom: '箱', factor: 12 }],
                    }))
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2F567E] hover:underline"
                >
                  <Plus className="h-3 w-3" />
                  添加换算
                </button>
              </div>
              {(itemForm.uom_conversions || []).length > 0 && (
                <div className="space-y-1.5">
                  {(itemForm.uom_conversions || []).map((conv: ErpItemUomConversion, idx: number) => (
                    <div key={idx} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-500">1</span>
                      <input
                        type="text"
                        value={conv.uom}
                        onChange={(e) => {
                          const next = [...(itemForm.uom_conversions || [])]
                          next[idx] = { ...next[idx], uom: e.target.value }
                          setItemForm((f) => ({ ...f, uom_conversions: next }))
                        }}
                        className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                        placeholder="箱"
                      />
                      <span className="text-slate-500">=</span>
                      <input
                        type="number"
                        step="0.0001"
                        min="0.0001"
                        value={conv.factor}
                        onChange={(e) => {
                          const next = [...(itemForm.uom_conversions || [])]
                          next[idx] = { ...next[idx], factor: Number(e.target.value) || 0 }
                          setItemForm((f) => ({ ...f, uom_conversions: next }))
                        }}
                        className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 font-mono text-xs tabular-nums"
                      />
                      <span className="text-slate-500">{itemForm.stock_uom || '件'}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setItemForm((f) => ({
                            ...f,
                            uom_conversions: (f.uom_conversions || []).filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-slate-400 hover:text-rose-600"
                        aria-label="移除换算行"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Safety Stock, Warehouse, Tracking & Customs */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <WmsField label="默认仓库">
              <select
                value={itemForm.default_warehouse_id ?? ''}
                onChange={(e) =>
                  setItemForm((f) => ({
                    ...f,
                    default_warehouse_id: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className={SELECT_CLS}
              >
                <option value="">不指定</option>
                {flatWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </WmsField>
            {access.canViewCost && (
              <WmsField label="默认供应商">
                <select
                  value={itemForm.default_supplier_id ?? ''}
                  onChange={(e) =>
                    setItemForm((f) => ({
                      ...f,
                      default_supplier_id: e.target.value ? Number(e.target.value) : null,
                    }))
                  }
                  className={SELECT_CLS}
                >
                  <option value="">不指定</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </WmsField>
            )}
            <WmsField label="安全库存">
              <input
                type="number"
                min="0"
                step="1"
                value={itemForm.safety_stock ?? 0}
                onChange={(e) => setItemForm((f) => ({ ...f, safety_stock: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} font-mono tabular-nums`}
              />
            </WmsField>
            <WmsField label="补货预警点 (Reorder Level)">
              <input
                type="number"
                min="0"
                step="1"
                value={itemForm.reorder_level ?? 0}
                onChange={(e) => setItemForm((f) => ({ ...f, reorder_level: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} font-mono tabular-nums`}
              />
            </WmsField>
            <WmsField label="建议补货量">
              <input
                type="number"
                min="0"
                step="1"
                value={itemForm.reorder_qty ?? 0}
                onChange={(e) => setItemForm((f) => ({ ...f, reorder_qty: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} font-mono tabular-nums`}
              />
            </WmsField>
            <WmsField label="采购前置期 (天)">
              <input
                type="number"
                min="0"
                value={itemForm.lead_time_days ?? 0}
                onChange={(e) => setItemForm((f) => ({ ...f, lead_time_days: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} font-mono tabular-nums`}
              />
            </WmsField>
            <WmsField label="条码 (EAN/UPC)">
              <input
                type="text"
                value={itemForm.barcode || ''}
                onChange={(e) => setItemForm((f) => ({ ...f, barcode: e.target.value }))}
                placeholder="商品条码"
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
            <WmsField label="海关 HS 编码">
              <input
                type="text"
                value={itemForm.hs_code || ''}
                onChange={(e) => setItemForm((f) => ({ ...f, hs_code: e.target.value }))}
                placeholder="如 90151000"
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
            <WmsField label="单件净重 (kg)">
              <input
                type="number"
                step="0.001"
                min="0"
                value={itemForm.weight_kg ?? 0}
                onChange={(e) => setItemForm((f) => ({ ...f, weight_kg: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} font-mono tabular-nums`}
              />
            </WmsField>
            <WmsField label="质保天数">
              <input
                type="number"
                min="0"
                value={itemForm.warranty_days ?? 0}
                onChange={(e) => setItemForm((f) => ({ ...f, warranty_days: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} font-mono tabular-nums`}
              />
            </WmsField>
            <WmsField label="商品图片链接" className="sm:col-span-2">
              <input
                type="url"
                value={itemForm.image_url || ''}
                onChange={(e) => setItemForm((f) => ({ ...f, image_url: e.target.value }))}
                placeholder="https://..."
                className={INPUT_CLS}
              />
            </WmsField>
          </div>

          {/* Feature Switches */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {(
              [
                ['is_stock_item', '库存管理物料'],
                ['is_sales_item', '允许销售'],
                ['is_purchase_item', '允许采购'],
                ['is_bundle', '组合套件父料'],
                ['is_subcontracted', '支持委外加工'],
                ['default_drop_ship', '默认一件代发'],
                ['has_batch_no', '启用批次管理'],
                ['has_expiry_date', '启用保质期管理'],
                ['has_serial_no', '启用序列号管理'],
              ] as Array<[keyof ErpItemInput, string]>
            ).map(([key, label]) => (
              <label
                key={String(key)}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={Boolean(itemForm[key])}
                  onChange={(e) => setItemForm((f) => ({ ...f, [key]: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-[#2F567E]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <WmsField label="备注说明">
            <textarea
              rows={2}
              value={itemForm.notes || ''}
              onChange={(e) => setItemForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="包装要求、检验要点或补充说明"
              className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#2F567E]"
            />
          </WmsField>

          <CustomFieldsSection
            doctype="item"
            value={itemForm.custom_fields}
            onChange={(next) => setItemForm((f) => ({ ...f, custom_fields: next }))}
            readOnly={access.readOnly}
          />
        </div>
      </WmsModal>

      {/* ========================== MODAL: SYNC FROM TRADE ========================== */}
      <WmsModal
        open={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
        title="从外贸历史订单 / 报价库一键同步物料主档"
        subtitle="自动扫描既有外贸订单明细与供应商历史报价，按 SKU 去重批量沉淀为标准物料库"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setSyncModalOpen(false)} className={BTN_SECONDARY}>
              关闭
            </button>
            <button
              type="button"
              disabled={syncing || !access.canCreate}
              onClick={() => void handleSyncFromTrade()}
              className={BTN_PRIMARY}
            >
              {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              立即执行同步
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 p-3 text-xs leading-5 text-[#224264]">
            本工具完全无损且幂等：已存在的 SKU 会自动跳过不覆盖；勾选「自动回写关联外贸订单明细」后，将为匹配的既有外贸明细补全物料主档关联。
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <WmsField label="默认归属仓库">
              <select
                value={syncForm.default_warehouse_id}
                onChange={(e) => setSyncForm((f) => ({ ...f, default_warehouse_id: e.target.value }))}
                className={SELECT_CLS}
              >
                <option value="">使用系统默认主仓</option>
                {flatWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="默认归属分类">
              <select
                value={syncForm.default_item_group_id}
                onChange={(e) => setSyncForm((f) => ({ ...f, default_item_group_id: e.target.value }))}
                className={SELECT_CLS}
              >
                <option value="">暂不指定分类</option>
                {flatGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="单次最大扫描 SKU 数量">
              <input
                type="number"
                min="10"
                max="2000"
                value={syncForm.limit}
                onChange={(e) => setSyncForm((f) => ({ ...f, limit: Number(e.target.value) || 500 }))}
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
            <label className="flex cursor-pointer items-center gap-2 self-end rounded-lg border border-slate-200 px-3 py-2.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={syncForm.link_order_items}
                onChange={(e) => setSyncForm((f) => ({ ...f, link_order_items: e.target.checked }))}
                className="h-3.5 w-3.5 accent-[#2F567E]"
              />
              <span>同步后自动关联外贸订单明细</span>
            </label>
          </div>

          {syncResult && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4" />
                同步执行完成
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-white p-2">
                  <div className="text-[10px] text-slate-400">新增 SKU</div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-emerald-700">
                    {syncResult.created_count}
                  </div>
                </div>
                <div className="rounded-lg bg-white p-2">
                  <div className="text-[10px] text-slate-400">跳过已存在</div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-slate-700">
                    {syncResult.skipped_count}
                  </div>
                </div>
                <div className="rounded-lg bg-white p-2">
                  <div className="text-[10px] text-slate-400">关联外贸明细</div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-[#2F567E]">
                    {syncResult.linked_order_items}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </WmsModal>

      {/* ========================== DRAWER: ITEM DETAIL + PARTY CODES ========================== */}
      <WmsDrawer
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail ? `${detail.item.item_code} · ${detail.item.item_name}` : '物料主档详情'}
        subtitle={detail?.item.specification || detail?.item.item_name_en || ''}
        badge={
          detail && (
            <span
              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                (ITEM_STATUS_META[detail.item.status] || ITEM_STATUS_META.active).cls
              }`}
            >
              {(ITEM_STATUS_META[detail.item.status] || ITEM_STATUS_META.active).label}
            </span>
          )
        }
        hasPrev={detailIndex > 0}
        hasNext={detailIndex >= 0 && detailIndex < items.length - 1}
        onPrev={() => detailIndex > 0 && void openItemDetail(items[detailIndex - 1].id)}
        onNext={() =>
          detailIndex >= 0 && detailIndex < items.length - 1 && void openItemDetail(items[detailIndex + 1].id)
        }
        actions={
          detail && access.canWrite ? (
            <button type="button" onClick={() => openEditItem(detail.item)} className={BTN_PRIMARY}>
              <Edit3 className="h-3.5 w-3.5" />
              编辑物料
            </button>
          ) : undefined
        }
      >
        {detailLoading || !detail ? (
          <WmsLoading label="正在加载物料详情..." />
        ) : (
          <div className="space-y-4">
            {/* Key Spec Grid */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <div className="text-[11px] text-slate-400">物料分类</div>
                  <div className="mt-0.5 font-medium text-slate-800">{detail.item.item_group_name || '未分类'}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">基本单位 / 计价法</div>
                  <div className="mt-0.5 font-medium text-slate-800">
                    {detail.item.stock_uom} ·{' '}
                    {VALUATION_METHOD_LABELS[detail.item.valuation_method as WmsValuationMethod] ||
                      detail.item.valuation_method}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">安全库存 / 补货点</div>
                  <div className="mt-0.5 font-mono font-medium tabular-nums text-slate-800">
                    {formatQty(detail.item.safety_stock)} / {formatQty(detail.item.reorder_level)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">条码 / HS 编码</div>
                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-slate-800">
                    <Barcode className="h-3.5 w-3.5 text-slate-400" />
                    {detail.item.barcode || '-'} / {detail.item.hs_code || '-'}
                  </div>
                </div>
                {access.canViewPrice && !detail.item.price_redacted && (
                  <div>
                    <div className="text-[11px] text-slate-400">默认销售价</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900">
                      {formatMoney(detail.item.default_sell_price, detail.item.currency || 'CNY')}
                    </div>
                  </div>
                )}
                {access.canViewCost && !detail.item.cost_redacted && (
                  <div>
                    <div className="text-[11px] text-slate-400">估值单价 / 标准成本</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900">
                      {formatMoney(detail.item.valuation_rate, 'CNY')} /{' '}
                      {formatMoney(detail.item.standard_cost, 'CNY')}
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Real-time Bins per Warehouse */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <h4 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Layers className="h-3.5 w-3.5 text-[#2F567E]" />
                分仓实时库存分布
              </h4>
              {detail.bins.length === 0 ? (
                <div className="py-4 text-center text-xs text-slate-400">当前各仓库暂无该物料结存</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] text-slate-400">
                        <th className="py-1.5 pr-2">仓库</th>
                        <th className="px-2 py-1.5 text-right">现存量</th>
                        <th className="px-2 py-1.5 text-right">自由可用</th>
                        <th className="px-2 py-1.5 text-right">在途采购</th>
                        <th className="px-2 py-1.5 text-right">预计可用</th>
                        {access.canViewCost && <th className="pl-2 py-1.5 text-right">库存金额</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {detail.bins.map((b) => (
                        <tr key={b.id}>
                          <td className="py-2 pr-2 font-sans font-medium text-slate-800">{b.warehouse_name}</td>
                          <td className="px-2 py-2 text-right font-semibold text-slate-900">{formatQty(b.actual_qty)}</td>
                          <td className="px-2 py-2 text-right text-emerald-700">{formatQty(b.free_qty)}</td>
                          <td className="px-2 py-2 text-right text-sky-700">{formatQty(b.ordered_qty)}</td>
                          <td className="px-2 py-2 text-right font-semibold text-[#2F567E]">{formatQty(b.projected_qty)}</td>
                          {access.canViewCost && (
                            <td className="pl-2 py-2 text-right text-slate-700">
                              {b.cost_redacted ? '-' : formatMoney(b.stock_value, 'CNY')}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Customer & Supplier Party Codes Mapping */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Link2 className="h-3.5 w-3.5 text-[#2F567E]" />
                  客户与供应商料号对照映射
                </h4>
                <span className="text-[11px] text-slate-400">解决渠道/Ordoro 客户 SKU 与工厂型号不一致</span>
              </div>

              {(detail.party_codes || []).filter((p) => p.party_type !== 'supplier' || access.canViewCost).length ===
              0 ? (
                <div className="mb-3 rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-400">
                  尚未配置往来方料号映射
                </div>
              ) : (
                <div className="mb-3 space-y-1.5">
                  {(detail.party_codes || [])
                    .filter((p) => p.party_type !== 'supplier' || access.canViewCost)
                    .map((pc) => (
                      <div
                        key={pc.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/50 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span
                            className={`mr-2 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              pc.party_type === 'customer'
                                ? 'bg-sky-50 text-sky-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {pc.party_type === 'customer' ? '客户料号' : '供应商料号'}
                          </span>
                          <span className="font-mono font-semibold text-slate-900">{pc.party_sku}</span>
                          {pc.party_name && <span className="ml-2 text-slate-600">({pc.party_name})</span>}
                          {pc.party_item_name && (
                            <span className="ml-2 text-slate-400">{pc.party_item_name}</span>
                          )}
                        </div>
                        {access.canWrite && (
                          <button
                            type="button"
                            onClick={() => void handleDeletePartyCode(pc.id)}
                            className="text-slate-400 hover:text-rose-600"
                            aria-label="删除映射"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              )}

              {access.canWrite && (
                <div className="grid gap-2 rounded-lg border border-slate-200/80 bg-slate-50/40 p-3 sm:grid-cols-4">
                  <select
                    value={partyForm.party_type}
                    onChange={(e) =>
                      setPartyForm((f) => ({
                        ...f,
                        party_type: e.target.value as 'customer' | 'supplier',
                        party_id: 0,
                        party_name: '',
                      }))
                    }
                    className={SELECT_CLS}
                  >
                    <option value="customer">客户料号</option>
                    {access.canViewCost && <option value="supplier">供应商料号</option>}
                  </select>
                  <select
                    value={partyForm.party_id || ''}
                    onChange={(e) => {
                      const id = Number(e.target.value) || 0
                      const pool = partyForm.party_type === 'customer' ? customers : suppliers
                      const hit = pool.find((x) => x.id === id)
                      setPartyForm((f) => ({
                        ...f,
                        party_id: id,
                        party_name: hit?.name || f.party_name,
                      }))
                    }}
                    className={SELECT_CLS}
                  >
                    <option value="">选择往来方（选填）</option>
                    {(partyForm.party_type === 'customer' ? customers : suppliers).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={partyForm.party_sku}
                    onChange={(e) => setPartyForm((f) => ({ ...f, party_sku: e.target.value }))}
                    placeholder="对方料号 SKU *"
                    className={`${INPUT_CLS} font-mono`}
                  />
                  <button
                    type="button"
                    disabled={savingParty}
                    onClick={() => void handleAddPartyCode()}
                    className={BTN_PRIMARY}
                  >
                    {savingParty ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    添加映射
                  </button>
                </div>
              )}
            </section>

            <CustomFieldsSection doctype="item" value={detail.item.custom_fields} readOnly />
            <DocumentTimeline doctype="item" docId={detail.item.id} />
          </div>
        )}
      </WmsDrawer>

      {/* ========================== MODAL: ITEM GROUP ========================== */}
      <WmsModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        title={editingGroupId ? '编辑物料分类' : '新建物料分类'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setGroupModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingGroup}
              onClick={() => void handleSaveGroup()}
              className={BTN_PRIMARY}
            >
              {savingGroup && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存分类
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <WmsField label="分类编码" required>
            <input
              type="text"
              value={groupForm.code}
              onChange={(e) => setGroupForm((f) => ({ ...f, code: e.target.value }))}
              placeholder="如 ELEC"
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="分类名称" required>
            <input
              type="text"
              value={groupForm.name}
              onChange={(e) => setGroupForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="如 电子元件"
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="上级分类">
            <select
              value={groupForm.parent_id ?? ''}
              onChange={(e) =>
                setGroupForm((f) => ({ ...f, parent_id: e.target.value ? Number(e.target.value) : null }))
              }
              className={SELECT_CLS}
            >
              <option value="">顶级分类</option>
              {flatGroups
                .filter((g) => g.id !== editingGroupId)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {'　'.repeat(g.depth)}
                    {g.name}
                  </option>
                ))}
            </select>
          </WmsField>
          <WmsField label="排序号">
            <input
              type="number"
              value={groupForm.sort_order}
              onChange={(e) => setGroupForm((f) => ({ ...f, sort_order: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="描述说明">
            <input
              type="text"
              value={groupForm.description}
              onChange={(e) => setGroupForm((f) => ({ ...f, description: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={groupForm.is_group}
              onChange={(e) => setGroupForm((f) => ({ ...f, is_group: e.target.checked }))}
              className="h-3.5 w-3.5 accent-[#2F567E]"
            />
            设为父级分类组
          </label>
        </div>
      </WmsModal>

      {/* ========================== MODAL: PRODUCT BUNDLE ========================== */}
      <WmsModal
        open={bundleModalOpen}
        onClose={() => setBundleModalOpen(false)}
        title={editingBundleId ? '编辑组合套件' : '新建组合套件'}
        subtitle="指定父套件 SKU 与组成子件清单，出库时自动按子件扣减实际仓库库存"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setBundleModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingBundle}
              onClick={() => void handleSaveBundle()}
              className={BTN_PRIMARY}
            >
              {savingBundle && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存套件
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <WmsField label="父套件 SKU" required>
              <select
                value={bundleForm.parent_item_id || ''}
                onChange={(e) => setBundleForm((f) => ({ ...f, parent_item_id: Number(e.target.value) || 0 }))}
                className={SELECT_CLS}
              >
                <option value="">请选择父物料</option>
                {allItemsBrief.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.item_code} - {it.item_name}
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="套件名称">
              <input
                type="text"
                value={bundleForm.bundle_name || ''}
                onChange={(e) => setBundleForm((f) => ({ ...f, bundle_name: e.target.value }))}
                placeholder="留空自动沿用父物料名称"
                className={INPUT_CLS}
              />
            </WmsField>
          </div>
          <WmsField label="套件说明">
            <input
              type="text"
              value={bundleForm.description || ''}
              onChange={(e) => setBundleForm((f) => ({ ...f, description: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">子件组成明细</span>
              <button
                type="button"
                onClick={() =>
                  setBundleForm((f) => ({
                    ...f,
                    items: [...f.items, { child_item_id: 0, qty: 1, uom: '件', sort_order: f.items.length + 1 }],
                  }))
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-[#2F567E] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                添加子件
              </button>
            </div>
            {bundleForm.items.map((row, idx) => (
              <div key={idx} className="grid grid-cols-12 items-center gap-2">
                <select
                  value={row.child_item_id || ''}
                  onChange={(e) => {
                    const id = Number(e.target.value) || 0
                    const hit = allItemsBrief.find((x) => x.id === id)
                    const next = [...bundleForm.items]
                    next[idx] = { ...next[idx], child_item_id: id, uom: hit?.stock_uom || next[idx].uom }
                    setBundleForm((f) => ({ ...f, items: next }))
                  }}
                  className={`${SELECT_CLS} col-span-6`}
                >
                  <option value="">选择子件 SKU</option>
                  {allItemsBrief.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.item_code} - {it.item_name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0.0001"
                  step="1"
                  value={row.qty}
                  onChange={(e) => {
                    const next = [...bundleForm.items]
                    next[idx] = { ...next[idx], qty: Number(e.target.value) || 0 }
                    setBundleForm((f) => ({ ...f, items: next }))
                  }}
                  className={`${INPUT_CLS} col-span-3 font-mono`}
                />
                <input
                  type="text"
                  value={row.uom || ''}
                  onChange={(e) => {
                    const next = [...bundleForm.items]
                    next[idx] = { ...next[idx], uom: e.target.value }
                    setBundleForm((f) => ({ ...f, items: next }))
                  }}
                  placeholder="单位"
                  className={`${INPUT_CLS} col-span-2`}
                />
                <button
                  type="button"
                  disabled={bundleForm.items.length <= 1}
                  onClick={() =>
                    setBundleForm((f) => ({ ...f, items: f.items.filter((_, i) => i !== idx) }))
                  }
                  className="col-span-1 inline-flex h-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </WmsModal>

      {/* ========================== MODAL: PRICE LIST ========================== */}
      <WmsModal
        open={plModalOpen}
        onClose={() => setPlModalOpen(false)}
        title={editingPlId ? '编辑价目表' : '新建价目表'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setPlModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingPl}
              onClick={() => void handleSavePriceList()}
              className={BTN_PRIMARY}
            >
              {savingPl && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <WmsField label="价目表名称" required>
            <input
              type="text"
              value={plForm.name}
              onChange={(e) => setPlForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="如 标准美元出口价目表"
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="币种">
            <select
              value={plForm.currency || 'CNY'}
              onChange={(e) => setPlForm((f) => ({ ...f, currency: e.target.value }))}
              className={SELECT_CLS}
            >
              {COMMON_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </WmsField>
          <div className="flex flex-wrap gap-3 text-xs">
            {access.canViewPrice && (
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={plForm.is_selling}
                  onChange={(e) => setPlForm((f) => ({ ...f, is_selling: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-[#2F567E]"
                />
                销售价目表
              </label>
            )}
            {access.canViewCost && (
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={plForm.is_buying}
                  onChange={(e) => setPlForm((f) => ({ ...f, is_buying: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-[#2F567E]"
                />
                采购价目表
              </label>
            )}
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(plForm.is_default)}
                onChange={(e) => setPlForm((f) => ({ ...f, is_default: e.target.checked }))}
                className="h-3.5 w-3.5 accent-[#2F567E]"
              />
              设为默认
            </label>
          </div>
          <WmsField label="备注">
            <input
              type="text"
              value={plForm.notes || ''}
              onChange={(e) => setPlForm((f) => ({ ...f, notes: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
        </div>
      </WmsModal>

      {/* ========================== MODAL: ITEM PRICE ========================== */}
      <WmsModal
        open={ipModalOpen}
        onClose={() => setIpModalOpen(false)}
        title={editingIpId ? '编辑物料定价' : '新增物料定价'}
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setIpModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingIp}
              onClick={() => void handleSaveItemPrice()}
              className={BTN_PRIMARY}
            >
              {savingIp && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存定价
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <WmsField label="物料 SKU" required className="sm:col-span-2">
            <select
              value={ipForm.item_id || ''}
              onChange={(e) => {
                const id = Number(e.target.value) || 0
                const hit = allItemsBrief.find((x) => x.id === id)
                setIpForm((f) => ({ ...f, item_id: id, uom: hit?.stock_uom || f.uom }))
              }}
              className={SELECT_CLS}
            >
              <option value="">请选择物料</option>
              {allItemsBrief.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.item_code} - {it.item_name}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="单价" required>
            <input
              type="number"
              min="0"
              step="0.01"
              value={ipForm.price_list_rate}
              onChange={(e) => setIpForm((f) => ({ ...f, price_list_rate: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="币种">
            <select
              value={ipForm.currency || 'CNY'}
              onChange={(e) => setIpForm((f) => ({ ...f, currency: e.target.value }))}
              className={SELECT_CLS}
            >
              {COMMON_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="起订量">
            <input
              type="number"
              min="1"
              step="1"
              value={ipForm.min_qty ?? 1}
              onChange={(e) => setIpForm((f) => ({ ...f, min_qty: Number(e.target.value) || 1 }))}
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="计量单位">
            <input
              type="text"
              value={ipForm.uom || '件'}
              onChange={(e) => setIpForm((f) => ({ ...f, uom: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="生效日期">
            <input
              type="date"
              value={ipForm.valid_from || ''}
              onChange={(e) => setIpForm((f) => ({ ...f, valid_from: e.target.value || null }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="失效日期">
            <input
              type="date"
              value={ipForm.valid_upto || ''}
              onChange={(e) => setIpForm((f) => ({ ...f, valid_upto: e.target.value || null }))}
              className={INPUT_CLS}
            />
          </WmsField>
        </div>
      </WmsModal>
    </div>
  )
}

export default WmsItemsTab
