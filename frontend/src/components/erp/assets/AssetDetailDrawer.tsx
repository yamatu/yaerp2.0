'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  Calculator,
  Edit3,
  ExternalLink,
  HardDrive,
  Loader2,
  Play,
  Plus,
  Printer,
  Trash2,
  Wrench,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import opsApi from '@/lib/erp/opsApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpAsset,
  ErpAssetMaintenance,
  ErpAssetMovement,
} from '@/types/erpOps'
import {
  OPS_PRIMARY_BTN,
  OpsDrawer,
  OpsProgressBar,
  formatDateShort,
  formatMoney,
} from '../projects/OpsSharedUi'
import {
  ASSET_MAINT_STATUS_LABELS,
  ASSET_MAINT_TYPE_LABELS,
  ASSET_STATUS_LABELS,
  DEPR_METHOD_LABELS,
  MOVEMENT_TYPE_LABELS,
  SCHEDULE_STATUS_LABELS,
} from './AssetModals'

export function AssetDetailDrawer({
  assetId,
  open,
  onClose,
  canWrite,
  canDelete,
  readOnly,
  onEdit,
  onDelete,
  onCreateMovement,
  onCreateMaintenance,
  onMutated,
  refreshSignal,
}: {
  assetId: number | null
  open: boolean
  onClose: () => void
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  onEdit: (asset: ErpAsset) => void
  onDelete: (asset: ErpAsset) => void
  onCreateMovement: (assetId: number) => void
  onCreateMaintenance: (assetId: number) => void
  onMutated: () => void
  refreshSignal: number
}) {
  const [tab, setTab] = useState<'overview' | 'schedules' | 'movements' | 'maintenance' | 'links'>('overview')
  const [asset, setAsset] = useState<ErpAsset | null>(null)
  const [movements, setMovements] = useState<ErpAssetMovement[]>([])
  const [maintList, setMaintList] = useState<ErpAssetMaintenance[]>([])
  const [loading, setLoading] = useState(false)
  const [activating, setActivating] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [printOpen, setPrintOpen] = useState(false)

  const loadDetail = useCallback(async () => {
    if (!open || !assetId) return
    setLoading(true)
    setFeedback('')
    try {
      const [aRes, mvRes, mtRes] = await Promise.all([
        opsApi.getAsset(assetId),
        opsApi.listAssetMovements(assetId),
        opsApi.listAssetMaintenance({ asset_id: assetId }),
      ])
      if (aRes.code === 0 && aRes.data) setAsset(aRes.data)
      if (mvRes.code === 0 && Array.isArray(mvRes.data)) setMovements(mvRes.data)
      if (mtRes.code === 0 && Array.isArray(mtRes.data)) setMaintList(mtRes.data)
    } finally {
      setLoading(false)
    }
  }, [assetId, open])

  useEffect(() => {
    if (open) setTab('overview')
  }, [assetId, open])

  useEffect(() => {
    void loadDetail()
  }, [loadDetail, refreshSignal])

  const handleActivate = async () => {
    if (!asset) return
    setActivating(true)
    setFeedback('')
    try {
      const res = await opsApi.activateAsset(asset.id)
      if (res.code !== 0 || !res.data) {
        setFeedback(res.message || '激活固定资产失败')
        return
      }
      setAsset(res.data)
      setTab('schedules')
      onMutated()
    } finally {
      setActivating(false)
    }
  }

  if (!open) return null

  const depreciableBase = asset ? Math.max(0, asset.purchase_amount - asset.salvage_value) : 0
  const deprProgressPct =
    depreciableBase > 0 && asset ? Math.min(100, (asset.accum_depr / depreciableBase) * 100) : 0
  const schedules = asset?.schedules || []

  const printableDoc: PrintableDocumentData | null = asset
    ? {
        doctype: 'asset',
        docTitle: '固定资产卡片与折旧台账',
        docNo: asset.asset_no,
        docDate: formatDateShort(asset.purchase_date),
        statusLabel: ASSET_STATUS_LABELS[asset.status] || asset.status,
        currency: 'CNY',
        metaFields: [
          { label: '资产名称', value: asset.name },
          { label: '资产分类', value: asset.category_name || '-' },
          { label: '折旧方法', value: DEPR_METHOD_LABELS[asset.depreciation_method] || asset.depreciation_method },
          { label: '当前保管人', value: asset.custodian_name ? formatUserDisplayName(asset.custodian_name) : '在库闲置' },
          { label: '存放地点', value: asset.location || '-' },
          { label: '序列号', value: asset.serial_no || '-' },
        ],
        items: [
          {
            code: asset.asset_no,
            name: asset.name,
            spec: `启用日期 ${formatDateShort(asset.available_date)} · 寿命 ${asset.useful_life_months} 月 · 残值 ${formatMoney(asset.salvage_value)}`,
            uom: '台/套',
            qty: 1,
            unitPrice: asset.purchase_amount,
            amount: asset.purchase_amount,
            remark: `累计折旧 ${formatMoney(asset.accum_depr)} · 账面净值 ${formatMoney(asset.net_book_value)}`,
          },
        ],
        grandTotal: asset.purchase_amount,
        remark: asset.notes,
      }
    : null

  return (
    <>
      <OpsDrawer
        open={open}
        onClose={onClose}
        title={asset ? `${asset.asset_no} · ${asset.name}` : '固定资产详情'}
        subtitle={
          asset
            ? `${asset.category_name || '未分类'} · ${DEPR_METHOD_LABELS[asset.depreciation_method] || asset.depreciation_method}`
            : ''
        }
        badge={
          asset ? (
            <DocumentStatusBadge
              businessStatus={asset.status}
              customLabel={ASSET_STATUS_LABELS[asset.status] || asset.status}
            />
          ) : undefined
        }
        widthClass="max-w-4xl"
        headerActions={
          asset ? (
            <>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">资产卡片</span>
              </button>
              {canWrite && !readOnly && asset.status === 'draft' && (
                <button
                  type="button"
                  disabled={activating}
                  onClick={() => void handleActivate()}
                  className={OPS_PRIMARY_BTN}
                >
                  {activating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  激活并生成折旧计划
                </button>
              )}
              {canWrite && !readOnly && (
                <button
                  type="button"
                  onClick={() => onEdit(asset)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
              )}
              {canDelete && !readOnly && (
                <button
                  type="button"
                  onClick={() => onDelete(asset)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          ) : undefined
        }
      >
        {loading && !asset ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载资产与折旧计划...
          </div>
        ) : asset ? (
          <div className="space-y-4">
            {feedback && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {feedback}
              </div>
            )}

            {asset.status === 'draft' && (
              <DocumentNextActionBanner
                docStatus="draft"
                message="该固定资产处于草稿状态，尚未生成折旧计划。确认原值、残值与折旧期数无误后，请点击「激活并生成折旧计划」。"
                action={
                  canWrite && !readOnly ? (
                    <button
                      type="button"
                      disabled={activating}
                      onClick={() => void handleActivate()}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566]"
                    >
                      <Play className="h-3 w-3" />
                      立即激活
                    </button>
                  ) : undefined
                }
              />
            )}

            {/* Financial Value Strip */}
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                <div className="text-[11px] text-slate-400">购置原值</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                  {formatMoney(asset.purchase_amount)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                <div className="text-[11px] text-slate-400">预计净残值</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-slate-700">
                  {formatMoney(asset.salvage_value)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                <div className="text-[11px] text-slate-400">累计折旧</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-amber-700">
                  {formatMoney(asset.accum_depr)}
                </div>
              </div>
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3.5">
                <div className="text-[11px] text-emerald-700">当前账面净值</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-800">
                  {formatMoney(asset.net_book_value)}
                </div>
              </div>
            </div>

            {/* Sub-tabs */}
            <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-200/80 bg-white p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(
                [
                  ['overview', '资产台账信息', HardDrive],
                  ['schedules', `全周期折旧明细 (${schedules.length})`, Calculator],
                  ['movements', `领用调拨 (${movements.length})`, ArrowLeftRight],
                  ['maintenance', `维修保养 (${maintList.length})`, Wrench],
                  ['links', '关联与时间线', ExternalLink],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition ${
                    tab === id
                      ? 'bg-[#2F567E] text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {tab === 'overview' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200/80 bg-white p-4 text-xs">
                  <div className="mb-3">
                    <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span>折旧计提进度（应计折旧额 {formatMoney(depreciableBase)}）</span>
                      <span className="font-mono font-semibold">{deprProgressPct.toFixed(1)}%</span>
                    </div>
                    <OpsProgressBar percent={deprProgressPct} showLabel={false} />
                  </div>
                  <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
                    <div>
                      <dt className="text-[11px] text-slate-400">购置日期</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-800">
                        {formatDateShort(asset.purchase_date)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">起算折旧日期</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-800">
                        {formatDateShort(asset.available_date)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">折旧期数</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-800">
                        {asset.useful_life_months} 个月
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">当前保管人</dt>
                      <dd className="mt-0.5 font-semibold text-slate-800">
                        {asset.custodian_name ? formatUserDisplayName(asset.custodian_name) : '在库闲置'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">所属部门</dt>
                      <dd className="mt-0.5 font-semibold text-slate-800">
                        {asset.department_name || '-'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">存放地点</dt>
                      <dd className="mt-0.5 font-semibold text-slate-800">{asset.location || '-'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">序列号</dt>
                      <dd className="mt-0.5 font-mono text-slate-700">{asset.serial_no || '-'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">供应商</dt>
                      <dd className="mt-0.5 text-slate-700">{asset.supplier_name || '-'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">期初已提折旧</dt>
                      <dd className="mt-0.5 font-mono text-slate-700">
                        {formatMoney(asset.opening_accum_depr)}
                      </dd>
                    </div>
                  </dl>
                  {asset.notes && (
                    <div className="mt-3 border-t border-slate-100 pt-2.5 text-slate-600">
                      <span className="font-semibold text-slate-800">备注：</span>
                      {asset.notes}
                    </div>
                  )}
                </div>
                <CustomFieldsSection doctype="asset" value={asset.custom_fields} readOnly />
              </div>
            )}

            {tab === 'schedules' && (
              <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                {schedules.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    尚未生成折旧计划表，请先激活资产以自动测算全周期月度折旧明细。
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-3.5 py-2.5">期次</th>
                          <th className="px-3 py-2.5">会计期间</th>
                          <th className="px-3 py-2.5">计划计提日</th>
                          <th className="px-3 py-2.5 text-right">本期折旧额</th>
                          <th className="px-3 py-2.5 text-right">折后累计折旧</th>
                          <th className="px-3 py-2.5 text-right">折后账面净值</th>
                          <th className="px-3 py-2.5">状态 / 总账凭证</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {schedules.map((sc) => (
                          <tr key={sc.id} className="hover:bg-slate-50/60">
                            <td className="px-3.5 py-2 font-mono tabular-nums text-slate-500">
                              第 {sc.period_no} 期
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                              {sc.period}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] tabular-nums text-slate-500">
                              {formatDateShort(sc.schedule_date)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {formatMoney(sc.depr_amount)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                              {formatMoney(sc.accum_depr_after)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                              {formatMoney(sc.net_value_after)}
                            </td>
                            <td className="px-3 py-2">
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
                )}
              </div>
            )}

            {tab === 'movements' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">共 {movements.length} 条流转轨迹</span>
                  {canWrite && !readOnly && (
                    <button
                      type="button"
                      onClick={() => onCreateMovement(asset.id)}
                      className={OPS_PRIMARY_BTN}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      登记领用 / 调拨 / 归还
                    </button>
                  )}
                </div>
                {movements.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white py-10 text-center text-xs text-slate-400">
                    暂无领用或调拨记录
                  </div>
                ) : (
                  <div className="space-y-2">
                    {movements.map((mv) => (
                      <div
                        key={mv.id}
                        className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-[#2F567E]">
                              {mv.movement_no}
                            </span>
                            <DocumentStatusBadge
                              businessStatus="open"
                              customLabel={MOVEMENT_TYPE_LABELS[mv.movement_type] || mv.movement_type}
                            />
                          </div>
                          <span className="font-mono text-[11px] text-slate-400">
                            {formatDateShort(mv.movement_date)}
                          </span>
                        </div>
                        <div className="mt-1.5 text-slate-600">
                          保管人：{mv.from_custodian_name ? formatUserDisplayName(mv.from_custodian_name) : '在库'} →{' '}
                          <strong className="text-slate-900">
                            {mv.to_custodian_name ? formatUserDisplayName(mv.to_custodian_name) : '归还在库'}
                          </strong>
                          {' · '}地点：{mv.from_location || '-'} → {mv.to_location || '-'}
                        </div>
                        {mv.notes && <p className="mt-1 text-[11px] text-slate-400">{mv.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'maintenance' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">共 {maintList.length} 条维保记录</span>
                  {canWrite && !readOnly && (
                    <button
                      type="button"
                      onClick={() => onCreateMaintenance(asset.id)}
                      className={OPS_PRIMARY_BTN}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      登记维修保养
                    </button>
                  )}
                </div>
                {maintList.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white py-10 text-center text-xs text-slate-400">
                    暂无维修保养记录
                  </div>
                ) : (
                  <div className="space-y-2">
                    {maintList.map((mt) => (
                      <div
                        key={mt.id}
                        className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">{mt.title}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                              {ASSET_MAINT_TYPE_LABELS[mt.maintenance_type] || mt.maintenance_type}
                            </span>
                          </div>
                          <DocumentStatusBadge
                            businessStatus={mt.status}
                            customLabel={ASSET_MAINT_STATUS_LABELS[mt.status] || mt.status}
                          />
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          <span>计划：{formatDateShort(mt.scheduled_date)}</span>
                          <span>完成：{formatDateShort(mt.completed_date)}</span>
                          <span className="font-mono font-semibold text-slate-800">
                            费用 {formatMoney(mt.cost_amount, mt.currency)}
                          </span>
                          {mt.vendor_name && <span>服务商：{mt.vendor_name}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'links' && (
              <div className="space-y-4">
                <DocumentConnectionsBar
                  doctype="asset"
                  docId={asset.id}
                  docNo={asset.asset_no}
                  targets={[
                    { doctype: 'ap_bill', label: '采购应付账单', disableCreate: true },
                    { doctype: 'journal_entry', label: '折旧总账凭证', disableCreate: true },
                  ]}
                />
                <DocumentTimeline doctype="asset" docId={asset.id} />
              </div>
            )}
          </div>
        ) : null}
      </OpsDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="assets"
      />
    </>
  )
}

export default AssetDetailDrawer
