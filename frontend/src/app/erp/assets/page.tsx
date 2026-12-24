'use client'

import Link from 'next/link'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  ArrowLeftRight,
  Calculator,
  Coins,
  Edit3,
  FolderCog,
  HardDrive,
  Landmark,
  Play,
  Plus,
  Trash2,
  TrendingDown,
  Wrench,
} from 'lucide-react'
import {
  DocumentStatusBadge,
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
} from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import opsApi from '@/lib/erp/opsApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpAsset,
  ErpAssetCategory,
  ErpAssetCategoryInput,
  ErpAssetDashboard,
  ErpAssetDepreciationSchedule,
  ErpAssetInput,
  ErpAssetMaintenance,
  ErpAssetMaintenanceInput,
  ErpAssetMovement,
  ErpAssetMovementInput,
  ErpAssetRunDepreciationResult,
  OpsDepartmentOption,
  OpsSupplierOption,
  OpsUserOption,
} from '@/types/erpOps'
import {
  OPS_INPUT_CLASS,
  OPS_PRIMARY_BTN,
  OPS_SECONDARY_BTN,
  OPS_SELECT_CLASS,
  OpsEmptyState,
  OpsLoadingState,
  OpsNoticeBanner,
  OpsProgressBar,
  OpsReadOnlyBanner,
  currentMonthISO,
  formatDateShort,
  formatMoney,
  type OpsBannerMessage,
} from '@/components/erp/projects/OpsSharedUi'
import { AssetDetailDrawer } from '@/components/erp/assets/AssetDetailDrawer'
import {
  ASSET_MAINT_STATUS_LABELS,
  ASSET_MAINT_TYPE_LABELS,
  ASSET_STATUS_LABELS,
  AssetCategoryModal,
  AssetFormModal,
  AssetMaintenanceModal,
  AssetMovementModal,
  DEPR_METHOD_LABELS,
  MOVEMENT_TYPE_LABELS,
  RunMonthlyDepreciationModal,
  SCHEDULE_STATUS_LABELS,
} from '@/components/erp/assets/AssetModals'

type AssetsTab = 'assets' | 'depreciation' | 'movements' | 'maintenance' | 'categories'

function AssetsPageInner() {
  const searchParams = useSearchParams()
  const { can, isAdmin } = usePlatform()
  const readOnly = isReadOnlyImpersonation()

  const canCreate = !readOnly && (isAdmin || can('assets', 'create'))
  const canWrite = !readOnly && (isAdmin || can('assets', 'write'))
  const canDelete = !readOnly && (isAdmin || can('assets', 'delete'))

  const [activeTab, setActiveTab] = useState<AssetsTab>('assets')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [deprPeriodFilter, setDeprPeriodFilter] = useState(currentMonthISO())
  const [deprStatusFilter, setDeprStatusFilter] = useState('')

  const [dashboard, setDashboard] = useState<ErpAssetDashboard | null>(null)
  const [assets, setAssets] = useState<ErpAsset[]>([])
  const [categories, setCategories] = useState<ErpAssetCategory[]>([])
  const [schedules, setSchedules] = useState<ErpAssetDepreciationSchedule[]>([])
  const [movements, setMovements] = useState<ErpAssetMovement[]>([])
  const [maintList, setMaintList] = useState<ErpAssetMaintenance[]>([])

  const [users, setUsers] = useState<OpsUserOption[]>([])
  const [departments, setDepartments] = useState<OpsDepartmentOption[]>([])
  const [suppliers, setSuppliers] = useState<OpsSupplierOption[]>([])

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [activatingId, setActivatingId] = useState<number | null>(null)
  const [banner, setBanner] = useState<OpsBannerMessage | null>(null)
  const [drawerRefreshSig, setDrawerRefreshSig] = useState(0)

  // Drawer & Modals
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(null)
  const [assetModalOpen, setAssetModalOpen] = useState(false)
  const [editingAsset, setEditingAsset] = useState<ErpAsset | null>(null)
  const [runDeprModalOpen, setRunDeprModalOpen] = useState(false)
  const [movementModalOpen, setMovementModalOpen] = useState(false)
  const [movementDefaultAssetId, setMovementDefaultAssetId] = useState<number | undefined>(undefined)
  const [maintModalOpen, setMaintModalOpen] = useState(false)
  const [maintDefaultAssetId, setMaintDefaultAssetId] = useState<number | undefined>(undefined)
  const [editingMaint, setEditingMaint] = useState<ErpAssetMaintenance | null>(null)
  const [catModalOpen, setCatModalOpen] = useState(false)
  const [editingCat, setEditingCat] = useState<ErpAssetCategory | null>(null)

  const showBanner = useCallback((tone: OpsBannerMessage['tone'], text: string) => {
    setBanner({ tone, text })
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([
      opsApi.listShareableUsers(),
      opsApi.listDepartments(),
      opsApi.listTradeSuppliers(),
    ]).then(([u, d, s]) => {
      if (!active) return
      setUsers(u)
      setDepartments(d)
      setSuppliers(s)
    })
    return () => {
      active = false
    }
  }, [])

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const [dashRes, assetRes, catRes, schedRes, mvRes, mtRes] = await Promise.all([
          opsApi.getAssetDashboard(),
          opsApi.listAssets({
            search: search.trim() || undefined,
            status: statusFilter || undefined,
            category_id: categoryFilter ? Number(categoryFilter) : undefined,
            page: 1,
            size: 100,
          }),
          opsApi.listAssetCategories(),
          opsApi.listDepreciationSchedules({
            period: deprPeriodFilter || undefined,
            status: deprStatusFilter || undefined,
          }),
          opsApi.listAssetMovements(),
          opsApi.listAssetMaintenance(),
        ])
        if (dashRes.code === 0 && dashRes.data) setDashboard(dashRes.data)
        if (assetRes.code === 0 && Array.isArray(assetRes.data?.list)) setAssets(assetRes.data.list)
        if (catRes.code === 0 && Array.isArray(catRes.data)) setCategories(catRes.data)
        if (schedRes.code === 0 && Array.isArray(schedRes.data)) setSchedules(schedRes.data)
        if (mvRes.code === 0 && Array.isArray(mvRes.data)) setMovements(mvRes.data)
        if (mtRes.code === 0 && Array.isArray(mtRes.data)) setMaintList(mtRes.data)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [categoryFilter, deprPeriodFilter, deprStatusFilter, search, statusFilter],
  )

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // Deep link params (?tab=assets|depreciation|movements|maintenance|categories&id=&action=new)
  useEffect(() => {
    const tabParam = searchParams.get('tab')
    const idParam = Number(searchParams.get('id') || 0)
    const actionParam = searchParams.get('action')

    if (tabParam === 'depreciation') setActiveTab('depreciation')
    else if (tabParam === 'movements') setActiveTab('movements')
    else if (tabParam === 'maintenance') setActiveTab('maintenance')
    else if (tabParam === 'categories') setActiveTab('categories')
    else if (tabParam === 'assets') setActiveTab('assets')

    if (idParam > 0) setSelectedAssetId(idParam)
    if (actionParam === 'new' && canCreate) {
      setEditingAsset(null)
      setAssetModalOpen(true)
    }
  }, [canCreate, searchParams])

  const kpiCards = useMemo<ErpKpiCard[]>(
    () => [
      {
        id: 'total',
        label: '固定资产总数',
        value: dashboard?.total_assets ?? assets.length,
        hint: `在用 ${dashboard?.active_assets ?? 0} · 维修 ${dashboard?.in_maintenance_assets ?? 0} · 提足 ${dashboard?.fully_depreciated_assets ?? 0}`,
        tone: 'slate',
        icon: HardDrive,
        onClick: () => setActiveTab('assets'),
      },
      {
        id: 'orig',
        label: '资产购置原值总额',
        value: formatMoney(dashboard?.total_original_value ?? 0),
        hint: `累计折旧 ${formatMoney(dashboard?.total_accum_depr ?? 0)}`,
        tone: 'sky',
        icon: Coins,
      },
      {
        id: 'nbv',
        label: '当前账面净值总额',
        value: formatMoney(dashboard?.total_net_book_value ?? 0),
        hint: '原值 − 累计折旧',
        tone: 'emerald',
        icon: Landmark,
      },
      {
        id: 'month_due',
        label: '本月待计提折旧',
        value: formatMoney(dashboard?.current_month_due_depr ?? 0),
        hint: `到期计划 ${dashboard?.current_month_due_count ?? 0} 项`,
        tone: (dashboard?.current_month_due_count ?? 0) > 0 ? 'amber' : 'indigo',
        icon: TrendingDown,
        onClick: () => setActiveTab('depreciation'),
      },
    ],
    [assets.length, dashboard],
  )

  const handleSaveAsset = async (payload: ErpAssetInput) => {
    const res = editingAsset
      ? await opsApi.updateAsset(editingAsset.id, payload)
      : await opsApi.createAsset(payload)
    if (res.code !== 0) throw new Error(res.message || '保存固定资产失败')
    showBanner(
      'success',
      editingAsset
        ? '固定资产信息已更新'
        : `资产 ${res.data?.asset_no} 已创建草稿，请点击「激活并生成折旧计划」正式启用`,
    )
    await loadAll(true)
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleActivateAsset = async (asset: ErpAsset) => {
    setActivatingId(asset.id)
    try {
      const res = await opsApi.activateAsset(asset.id)
      if (res.code !== 0) {
        showBanner('error', res.message || '激活资产失败')
        return
      }
      showBanner(
        'success',
        `资产「${asset.name}」已激活，全周期折旧计划（共 ${res.data?.schedules?.length ?? 0} 期）已自动生成`,
      )
      await loadAll(true)
      setDrawerRefreshSig((n) => n + 1)
    } finally {
      setActivatingId(null)
    }
  }

  const handleDeleteAsset = async (asset: ErpAsset) => {
    if (!window.confirm(`确定删除固定资产「${asset.name}」吗？`)) return
    const res = await opsApi.deleteAsset(asset.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除固定资产失败')
      return
    }
    if (selectedAssetId === asset.id) setSelectedAssetId(null)
    showBanner('success', `已删除资产「${asset.name}」`)
    await loadAll(true)
  }

  const handleRunMonthlyDepreciation = async (
    period: string,
  ): Promise<ErpAssetRunDepreciationResult> => {
    const res = await opsApi.runMonthlyDepreciation({ period })
    if (res.code !== 0 || !res.data) {
      throw new Error(res.message || '计提月度折旧失败')
    }
    showBanner(
      'success',
      `${res.data.period} 月度折旧计提完成：共处理 ${res.data.processed_count} 项，折旧总额 ${formatMoney(
        res.data.total_depr_amount,
      )}${res.data.journal_entry_id ? `（已生成总账凭证 #${res.data.journal_entry_id}）` : ''}`,
    )
    await loadAll(true)
    setDrawerRefreshSig((n) => n + 1)
    return res.data
  }

  const handleCreateMovement = async (payload: ErpAssetMovementInput) => {
    const res = await opsApi.createAssetMovement(payload)
    if (res.code !== 0) throw new Error(res.message || '登记资产流转失败')
    showBanner('success', `已登记流转单 ${res.data?.movement_no} 并同步更新资产保管信息`)
    await loadAll(true)
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleSaveMaintenance = async (payload: ErpAssetMaintenanceInput) => {
    const res = editingMaint
      ? await opsApi.updateAssetMaintenance(editingMaint.id, payload)
      : await opsApi.createAssetMaintenance(payload)
    if (res.code !== 0) throw new Error(res.message || '保存资产维保记录失败')
    showBanner('success', editingMaint ? '资产维保记录已更新' : '已登记资产维修保养记录')
    await loadAll(true)
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleDeleteMaintenance = async (mt: ErpAssetMaintenance) => {
    if (!window.confirm(`确定删除维保记录「${mt.title}」吗？`)) return
    const res = await opsApi.deleteAssetMaintenance(mt.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除维保记录失败')
      return
    }
    showBanner('success', '已删除资产维保记录')
    await loadAll(true)
  }

  const handleSaveCategory = async (payload: ErpAssetCategoryInput) => {
    const res = editingCat
      ? await opsApi.updateAssetCategory(editingCat.id, payload)
      : await opsApi.createAssetCategory(payload)
    if (res.code !== 0) throw new Error(res.message || '保存资产分类失败')
    showBanner('success', editingCat ? '资产分类配置已更新' : '已新增资产分类')
    await loadAll(true)
  }

  const handleDeleteCategory = async (cat: ErpAssetCategory) => {
    if (!window.confirm(`确定删除资产分类「${cat.name}」吗？`)) return
    const res = await opsApi.deleteAssetCategory(cat.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除资产分类失败')
      return
    }
    showBanner('success', `已删除资产分类「${cat.name}」`)
    await loadAll(true)
  }

  return (
    <ErpModuleShell
      moduleKey="assets"
      title="固定资产"
      description="资产卡片台账、直线/双倍余额/净值法折旧计划、一键月度折旧入总账、领用调拨与维保"
      tabs={[
        { id: 'assets', label: '固定资产台账', count: assets.length, icon: HardDrive },
        { id: 'depreciation', label: '折旧计划与计提', count: schedules.length, icon: Calculator },
        { id: 'movements', label: '领用与调拨', count: movements.length, icon: ArrowLeftRight },
        { id: 'maintenance', label: '维修保养', count: maintList.length, icon: Wrench },
        { id: 'categories', label: '资产分类配置', count: categories.length, icon: FolderCog },
      ]}
      activeTab={activeTab}
      onTabChange={(t) => setActiveTab(t as AssetsTab)}
      kpiCards={kpiCards}
      search={activeTab === 'assets' ? search : undefined}
      onSearchChange={activeTab === 'assets' ? setSearch : undefined}
      searchPlaceholder="搜索资产编号、名称、序列号或存放地点..."
      filters={
        activeTab === 'assets' ? (
          <>
            <select
              aria-label="筛选资产状态"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-32`}
            >
              <option value="">全部状态</option>
              {Object.entries(ASSET_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              aria-label="筛选资产分类"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-36`}
            >
              <option value="">全部分类</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </>
        ) : activeTab === 'depreciation' ? (
          <>
            <input
              type="month"
              aria-label="筛选折旧期间"
              value={deprPeriodFilter}
              onChange={(e) => setDeprPeriodFilter(e.target.value)}
              className={`${OPS_INPUT_CLASS} w-36 font-mono`}
            />
            {deprPeriodFilter && (
              <button
                type="button"
                onClick={() => setDeprPeriodFilter('')}
                className="text-xs font-medium text-[#2F567E] hover:underline"
              >
                查看全周期
              </button>
            )}
            <select
              aria-label="筛选折旧状态"
              value={deprStatusFilter}
              onChange={(e) => setDeprStatusFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-32`}
            >
              <option value="">全部状态</option>
              <option value="scheduled">待计提</option>
              <option value="posted">已过账入总账</option>
              <option value="skipped">已跳过</option>
            </select>
          </>
        ) : undefined
      }
      savedViewDoctype={activeTab === 'assets' ? 'asset' : undefined}
      currentFilters={{ search, status: statusFilter, category_id: categoryFilter }}
      onApplySavedView={(view) => {
        const f = view.filters_json || {}
        setSearch(typeof f.search === 'string' ? f.search : '')
        setStatusFilter(typeof f.status === 'string' ? f.status : '')
        setCategoryFilter(typeof f.category_id === 'string' ? f.category_id : '')
      }}
      onRefresh={() => void loadAll(true)}
      refreshing={refreshing}
      actions={
        !readOnly ? (
          <div className="flex items-center gap-1.5">
            {canWrite && (activeTab === 'assets' || activeTab === 'depreciation') && (
              <button
                type="button"
                onClick={() => setRunDeprModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
              >
                <Calculator className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">一键计提本月折旧（生成总账凭证）</span>
                <span className="sm:hidden">计提折旧</span>
              </button>
            )}
            {canCreate &&
              (activeTab === 'movements' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMovementDefaultAssetId(undefined)
                    setMovementModalOpen(true)
                  }}
                  className={OPS_PRIMARY_BTN}
                >
                  <Plus className="h-3.5 w-3.5" />
                  登记领用 / 调拨
                </button>
              ) : activeTab === 'maintenance' ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMaint(null)
                    setMaintDefaultAssetId(undefined)
                    setMaintModalOpen(true)
                  }}
                  className={OPS_PRIMARY_BTN}
                >
                  <Plus className="h-3.5 w-3.5" />
                  登记维修保养
                </button>
              ) : activeTab === 'categories' ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCat(null)
                    setCatModalOpen(true)
                  }}
                  className={OPS_PRIMARY_BTN}
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建资产分类
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setEditingAsset(null)
                    setAssetModalOpen(true)
                  }}
                  className={OPS_PRIMARY_BTN}
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建资产
                </button>
              ))}
          </div>
        ) : undefined
      }
    >
      <div className="space-y-3">
        <OpsReadOnlyBanner show={readOnly} />
        <OpsNoticeBanner banner={banner} onClose={() => setBanner(null)} />

        {loading ? (
          <OpsLoadingState label="正在加载固定资产台账..." />
        ) : activeTab === 'assets' ? (
          assets.length === 0 ? (
            <OpsEmptyState
              title="暂无固定资产记录"
              description="登记电脑设备、生产机台、车辆或家具后，一键激活自动生成全周期折旧计划并支持月底一键计提入总账。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAsset(null)
                      setAssetModalOpen(true)
                    }}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    登记首项固定资产
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">资产编号 / 名称</th>
                        <th className="px-3 py-2.5">分类 / 折旧法</th>
                        <th className="px-3 py-2.5 text-right">原值 / 残值</th>
                        <th className="px-3 py-2.5 text-right">累计折旧</th>
                        <th className="px-3 py-2.5 text-right">账面净值</th>
                        <th className="px-3 py-2.5">保管人 / 地点</th>
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {assets.map((a) => {
                        const base = Math.max(0, a.purchase_amount - a.salvage_value)
                        const pct = base > 0 ? Math.min(100, (a.accum_depr / base) * 100) : 0
                        return (
                          <tr
                            key={a.id}
                            onClick={() => setSelectedAssetId(a.id)}
                            className="cursor-pointer transition hover:bg-slate-50/80"
                          >
                            <td className="px-4 py-3">
                              <div className="font-mono font-semibold text-[#2F567E]">
                                {a.asset_no}
                              </div>
                              <div className="mt-0.5 font-medium text-slate-900">{a.name}</div>
                              {a.serial_no && (
                                <div className="font-mono text-[10px] text-slate-400">
                                  SN: {a.serial_no}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-medium text-slate-700">
                                {a.category_name || '-'}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {DEPR_METHOD_LABELS[a.depreciation_method] || a.depreciation_method}{' '}
                                · {a.useful_life_months}月
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums">
                              <div className="font-semibold text-slate-900">
                                {formatMoney(a.purchase_amount)}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                残值 {formatMoney(a.salvage_value)}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums">
                              <div className="font-semibold text-amber-700">
                                {formatMoney(a.accum_depr)}
                              </div>
                              <div className="mt-1 w-24 ml-auto">
                                <OpsProgressBar percent={pct} size="xs" showLabel={false} />
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-mono font-bold tabular-nums text-emerald-700">
                              {formatMoney(a.net_book_value)}
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-medium text-slate-700">
                                {a.custodian_name ? formatUserDisplayName(a.custodian_name) : '在库闲置'}
                              </div>
                              <div className="max-w-[140px] truncate text-[11px] text-slate-400">
                                {a.location || a.department_name || '-'}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <DocumentStatusBadge
                                businessStatus={a.status}
                                customLabel={ASSET_STATUS_LABELS[a.status] || a.status}
                              />
                            </td>
                            <td
                              className="whitespace-nowrap px-4 py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {a.status === 'draft' && canWrite && !readOnly ? (
                                <button
                                  type="button"
                                  disabled={activatingId === a.id}
                                  onClick={() => void handleActivateAsset(a)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                                >
                                  <Play className="h-3 w-3" />
                                  激活并生成折旧计划
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setSelectedAssetId(a.id)}
                                  className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-[#2F567E] hover:bg-slate-50"
                                >
                                  折旧明细
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-2.5 md:hidden">
                {assets.map((a) => (
                  <div
                    key={a.id}
                    onClick={() => setSelectedAssetId(a.id)}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-[#2F567E]">{a.asset_no}</div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {a.name}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={a.status}
                        customLabel={ASSET_STATUS_LABELS[a.status] || a.status}
                      />
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2 text-center font-mono tabular-nums">
                      <div>
                        <div className="text-[10px] text-slate-400">原值</div>
                        <div className="font-semibold text-slate-800">
                          {formatMoney(a.purchase_amount)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">累计折旧</div>
                        <div className="font-semibold text-amber-700">
                          {formatMoney(a.accum_depr)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">净值</div>
                        <div className="font-bold text-emerald-700">
                          {formatMoney(a.net_book_value)}
                        </div>
                      </div>
                    </div>
                    {a.status === 'draft' && canWrite && !readOnly && (
                      <div
                        className="mt-2.5 flex justify-end"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={activatingId === a.id}
                          onClick={() => void handleActivateAsset(a)}
                          className={OPS_PRIMARY_BTN}
                        >
                          <Play className="h-3.5 w-3.5" />
                          激活并生成折旧计划
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )
        ) : activeTab === 'depreciation' ? (
          schedules.length === 0 ? (
            <OpsEmptyState
              title="所选条件下暂无折旧明细行"
              description="激活草稿固定资产后将自动生成全周期月度折旧计划，可切换会计期间查看或点击右上角「一键计提本月折旧」。"
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="px-4 py-2.5">资产编号 / 名称</th>
                      <th className="px-3 py-2.5">期次 / 期间</th>
                      <th className="px-3 py-2.5">计划日期</th>
                      <th className="px-3 py-2.5 text-right">本期折旧额</th>
                      <th className="px-3 py-2.5 text-right">折后累计折旧</th>
                      <th className="px-3 py-2.5 text-right">折后账面净值</th>
                      <th className="px-4 py-2.5">过账状态 / 凭证</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {schedules.map((sc) => (
                      <tr key={sc.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => setSelectedAssetId(sc.asset_id)}
                            className="text-left hover:text-[#2F567E]"
                          >
                            <div className="font-mono font-semibold text-[#2F567E]">
                              {sc.asset_no || `#${sc.asset_id}`}
                            </div>
                            <div className="font-medium text-slate-800">{sc.asset_name || '-'}</div>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          <span className="font-semibold text-slate-800">{sc.period}</span>
                          <span className="ml-1.5 text-[11px] text-slate-400">第 {sc.period_no} 期</span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-500">
                          {formatDateShort(sc.schedule_date)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(sc.depr_amount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                          {formatMoney(sc.accum_depr_after)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                          {formatMoney(sc.net_value_after)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <DocumentStatusBadge
                              businessStatus={sc.status === 'posted' ? 'completed' : 'pending'}
                              customLabel={SCHEDULE_STATUS_LABELS[sc.status] || sc.status}
                            />
                            {sc.journal_entry_id && (
                              <Link
                                href={`/erp/finance?tab=journals&id=${sc.journal_entry_id}`}
                                className="font-mono text-[11px] text-[#2F567E] hover:underline"
                              >
                                凭证 #{sc.journal_entry_id}
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        ) : activeTab === 'movements' ? (
          movements.length === 0 ? (
            <OpsEmptyState
              title="暂无资产领用与调拨记录"
              description="完整记录固定资产的领用、跨部门调拨与归还交接轨迹。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMovementDefaultAssetId(undefined)
                      setMovementModalOpen(true)
                    }}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    登记资产流转
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2">
              {movements.map((mv) => (
                <div
                  key={mv.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs shadow-2xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-[#2F567E]">{mv.movement_no}</span>
                      <DocumentStatusBadge
                        businessStatus="open"
                        customLabel={MOVEMENT_TYPE_LABELS[mv.movement_type] || mv.movement_type}
                      />
                      <button
                        type="button"
                        onClick={() => setSelectedAssetId(mv.asset_id)}
                        className="font-semibold text-slate-900 hover:text-[#2F567E]"
                      >
                        {mv.asset_no ? `${mv.asset_no} · ` : ''}
                        {mv.asset_name || `#${mv.asset_id}`}
                      </button>
                    </div>
                    <div className="text-slate-600">
                      保管人：{mv.from_custodian_name ? formatUserDisplayName(mv.from_custodian_name) : '在库'} →{' '}
                      <strong className="text-slate-900">
                        {mv.to_custodian_name ? formatUserDisplayName(mv.to_custodian_name) : '归还在库'}
                      </strong>
                      {' · '}部门：{mv.from_department_name || '-'} → {mv.to_department_name || '-'}
                      {' · '}地点：{mv.from_location || '-'} → {mv.to_location || '-'}
                    </div>
                    {mv.notes && <p className="text-[11px] text-slate-400">{mv.notes}</p>}
                  </div>
                  <div className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                    {formatDateShort(mv.movement_date)}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : activeTab === 'maintenance' ? (
          maintList.length === 0 ? (
            <OpsEmptyState
              title="暂无资产维修与保养记录"
              description="记录设备的预防性保养、故障维修与计量校准费用。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMaint(null)
                      setMaintDefaultAssetId(undefined)
                      setMaintModalOpen(true)
                    }}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    登记维修保养
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2">
              {maintList.map((mt) => (
                <div
                  key={mt.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs shadow-2xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{mt.title}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {ASSET_MAINT_TYPE_LABELS[mt.maintenance_type] || mt.maintenance_type}
                      </span>
                      <DocumentStatusBadge
                        businessStatus={mt.status}
                        customLabel={ASSET_MAINT_STATUS_LABELS[mt.status] || mt.status}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-600">
                      <button
                        type="button"
                        onClick={() => setSelectedAssetId(mt.asset_id)}
                        className="font-mono text-[#2F567E] hover:underline"
                      >
                        {mt.asset_no ? `${mt.asset_no} · ` : ''}
                        {mt.asset_name || `#${mt.asset_id}`}
                      </button>
                      <span>计划：{formatDateShort(mt.scheduled_date)}</span>
                      <span>完成：{formatDateShort(mt.completed_date)}</span>
                      <span className="font-mono font-semibold text-slate-900">
                        费用 {formatMoney(mt.cost_amount, mt.currency)}
                      </span>
                      {mt.vendor_name && <span>服务商：{mt.vendor_name}</span>}
                    </div>
                  </div>
                  {(canWrite || canDelete) && !readOnly && (
                    <div className="flex shrink-0 items-center gap-1">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMaint(mt)
                            setMaintModalOpen(true)
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-[#2F567E]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMaintenance(mt)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-rose-200 text-rose-500 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        ) : (
          /* TAB 5: Asset Categories Config */
          <div className="grid gap-3 sm:grid-cols-2">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 text-xs shadow-2xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                        {cat.code}
                      </span>
                      <h3 className="mt-1.5 text-sm font-semibold text-slate-900">{cat.name}</h3>
                    </div>
                    <DocumentStatusBadge businessStatus={cat.enabled ? 'active' : 'inactive'} />
                  </div>
                  {cat.description && (
                    <p className="mt-1.5 leading-5 text-slate-500">{cat.description}</p>
                  )}
                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5">
                    <div>
                      <div className="text-[10px] text-slate-400">默认折旧法</div>
                      <div className="font-medium text-slate-800">
                        {DEPR_METHOD_LABELS[cat.depreciation_method] || cat.depreciation_method}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">使用寿命</div>
                      <div className="font-mono font-semibold text-slate-800">
                        {cat.useful_life_months} 个月
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">净残值率</div>
                      <div className="font-mono font-semibold text-slate-800">
                        {cat.salvage_rate_pct}%
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-slate-500">
                    <span>资产科目：{cat.asset_account_code}</span>
                    <span>累计折旧：{cat.accum_depr_account_code}</span>
                    <span>折旧费用：{cat.depr_expense_account_code}</span>
                  </div>
                </div>

                {(canWrite || canDelete) && !readOnly && (
                  <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2.5">
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCat(cat)
                          setCatModalOpen(true)
                        }}
                        className={OPS_SECONDARY_BTN}
                      >
                        <Edit3 className="h-3 w-3" />
                        编辑
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteCategory(cat)}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-rose-200 px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        删除
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Drawer & Modals */}
      <AssetDetailDrawer
        assetId={selectedAssetId}
        open={Boolean(selectedAssetId)}
        onClose={() => setSelectedAssetId(null)}
        canWrite={canWrite}
        canDelete={canDelete}
        readOnly={readOnly}
        onEdit={(a) => {
          setEditingAsset(a)
          setAssetModalOpen(true)
        }}
        onDelete={(a) => void handleDeleteAsset(a)}
        onCreateMovement={(aid) => {
          setMovementDefaultAssetId(aid)
          setMovementModalOpen(true)
        }}
        onCreateMaintenance={(aid) => {
          setEditingMaint(null)
          setMaintDefaultAssetId(aid)
          setMaintModalOpen(true)
        }}
        onMutated={() => void loadAll(true)}
        refreshSignal={drawerRefreshSig}
      />

      <AssetFormModal
        open={assetModalOpen}
        onClose={() => setAssetModalOpen(false)}
        initial={editingAsset}
        categories={categories}
        users={users}
        departments={departments}
        suppliers={suppliers}
        onSubmit={handleSaveAsset}
      />

      <RunMonthlyDepreciationModal
        open={runDeprModalOpen}
        onClose={() => setRunDeprModalOpen(false)}
        defaultPeriod={deprPeriodFilter || currentMonthISO()}
        onRun={handleRunMonthlyDepreciation}
      />

      <AssetMovementModal
        open={movementModalOpen}
        onClose={() => setMovementModalOpen(false)}
        assets={assets}
        defaultAssetId={movementDefaultAssetId}
        users={users}
        departments={departments}
        onSubmit={handleCreateMovement}
      />

      <AssetMaintenanceModal
        open={maintModalOpen}
        onClose={() => setMaintModalOpen(false)}
        initial={editingMaint}
        assets={assets}
        defaultAssetId={maintDefaultAssetId}
        users={users}
        onSubmit={handleSaveMaintenance}
      />

      <AssetCategoryModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        initial={editingCat}
        onSubmit={handleSaveCategory}
      />
    </ErpModuleShell>
  )
}

export default function AssetsPage() {
  return (
    <Suspense fallback={<OpsLoadingState label="正在初始化固定资产模块..." />}>
      <AssetsPageInner />
    </Suspense>
  )
}
