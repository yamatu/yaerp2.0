'use client'

import { ArchiveRestore, ArrowLeft, BriefcaseBusiness, Clock3, FileSpreadsheet, FileText, Folder, RefreshCw, Search, Trash2, X } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import api from '@/lib/api'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { DeletedTradeOrder, DeletedTradePaymentProof, Folder as FolderResource, RecycleBinContents, Workbook } from '@/types'

const TRADE_STAGE_LABELS: Record<string, string> = {
  inquiry: '客户询价',
  supplier_quote: '供应商询价',
  quotation: '对客报价与议价',
  purchase: '采购执行',
  receiving: '仓库到货',
  inspection: '质量检验',
  packing: '装箱',
  forwarder: '发往货代',
  shipment: '国际发货',
  completed: '业务完成',
  cancelled: '已取消',
}

function formatDate(value?: string) {
  if (!value) return '未知时间'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

function remainingDays(deletedAt: string | undefined, retentionDays: number) {
  if (!deletedAt) return retentionDays
  const expiresAt = new Date(deletedAt).getTime() + retentionDays * 24 * 60 * 60 * 1000
  return Math.max(0, Math.ceil((expiresAt - Date.now()) / (24 * 60 * 60 * 1000)))
}

function formatFileSize(size = 0) {
  if (size <= 0) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

export default function RecycleBinPage() {
  return (
    <AuthGuard>
      <RecycleBinPageContent />
    </AuthGuard>
  )
}

function RecycleBinPageContent() {
  const [contents, setContents] = useState<RecycleBinContents>({ folders: [], workbooks: [], trade_orders: [], trade_payment_proofs: [], retention_days: 30 })
  const [loading, setLoading] = useState(true)
  const [actionKey, setActionKey] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'orders' | 'proofs' | 'folders' | 'workbooks'>('all')

  const loadContents = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await api.get<RecycleBinContents>('/recycle-bin')
      if (response.code !== 0 || !response.data) throw new Error(response.message || '加载回收站失败')
      setContents({
        ...response.data,
        folders: response.data.folders || [],
        workbooks: response.data.workbooks || [],
        trade_orders: response.data.trade_orders || [],
        trade_payment_proofs: response.data.trade_payment_proofs || [],
        retention_days: response.data.retention_days || 30,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载回收站失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadContents()
  }, [loadContents])

  const total = contents.folders.length + contents.workbooks.length + contents.trade_orders.length + contents.trade_payment_proofs.length
  const retentionDays = contents.retention_days || 30
  const kw = searchQuery.trim().toLowerCase()
  const filteredOrders = useMemo(
    () =>
      categoryFilter !== 'all' && categoryFilter !== 'orders'
        ? []
        : contents.trade_orders.filter((o) =>
            !kw || `${o.order_no} ${o.title} ${o.customer_company || ''} ${o.customer_name || ''} ${o.owner_name || ''} ${o.deleted_by_name || ''}`.toLowerCase().includes(kw),
          ),
    [categoryFilter, contents.trade_orders, kw],
  )
  const filteredProofs = useMemo(
    () =>
      categoryFilter !== 'all' && categoryFilter !== 'proofs'
        ? []
        : contents.trade_payment_proofs.filter((p) =>
            !kw || `${p.filename || ''} ${p.order_no || ''} ${p.order_title || ''} ${p.note || ''} ${p.deleted_by_name || ''}`.toLowerCase().includes(kw),
          ),
    [categoryFilter, contents.trade_payment_proofs, kw],
  )
  const filteredFolders = useMemo(
    () =>
      categoryFilter !== 'all' && categoryFilter !== 'folders'
        ? []
        : contents.folders.filter((f) =>
            !kw || `${f.name} ${f.deleted_by_name || ''}`.toLowerCase().includes(kw),
          ),
    [categoryFilter, contents.folders, kw],
  )
  const filteredWorkbooks = useMemo(
    () =>
      categoryFilter !== 'all' && categoryFilter !== 'workbooks'
        ? []
        : contents.workbooks.filter((w) =>
            !kw || `${w.name} ${w.owner_name || ''} ${w.deleted_by_name || ''}`.toLowerCase().includes(kw),
          ),
    [categoryFilter, contents.workbooks, kw],
  )
  const visibleTotal = filteredOrders.length + filteredProofs.length + filteredFolders.length + filteredWorkbooks.length
  const oldestRemaining = useMemo(() => {
    const days = [
      ...contents.folders.map((folder) => remainingDays(folder.deleted_at, retentionDays)),
      ...contents.workbooks.map((workbook) => remainingDays(workbook.deleted_at, retentionDays)),
      ...contents.trade_orders.map((order) => remainingDays(order.deleted_at, retentionDays)),
      ...contents.trade_payment_proofs.map((proof) => remainingDays(proof.deleted_at, retentionDays)),
    ]
    return days.length > 0 ? Math.min(...days) : retentionDays
  }, [contents.folders, contents.trade_orders, contents.trade_payment_proofs, contents.workbooks, retentionDays])

  const runAction = async (kind: 'folders' | 'workbooks' | 'trade-orders' | 'trade-payment-proofs', id: number, action: 'restore' | 'delete', name: string) => {
    if (action === 'delete') {
      const detail = kind === 'trade-orders'
        ? '订单内的产品、报价、流程记录和关联工作簿都会永久删除，且无法还原。'
        : kind === 'trade-payment-proofs'
          ? '付款凭证文件会同时永久删除，且无法还原。'
          : '此操作无法还原。'
      if (!window.confirm(`确定要永久删除「${name}」吗？${detail}`)) return
    }
    const key = `${kind}-${id}-${action}`
    setActionKey(key)
    setError('')
    setMessage('')
    try {
      const endpoint = `/recycle-bin/${kind}/${id}${action === 'restore' ? '/restore' : ''}`
      const response = action === 'restore' ? await api.post(endpoint) : await api.delete(endpoint)
      if (response.code !== 0) throw new Error(response.message || '操作失败')
      setMessage(action === 'restore' ? `已还原「${name}」` : `已永久删除「${name}」`)
      await loadContents()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setActionKey('')
    }
  }

  const renderWorkbook = (workbook: Workbook) => (
    <div key={workbook.id} className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 last:border-b-0 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700"><FileSpreadsheet className="h-5 w-5" /></div>
        <div className="min-w-0">
          <div className="break-words text-sm font-semibold text-slate-900 sm:truncate">{workbook.name}</div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>所有者：{formatUserDisplayName(workbook.owner_name) || `用户 #${workbook.owner_id}`}</span>
            <span>删除人：{formatUserDisplayName(workbook.deleted_by_name) || `用户 #${workbook.deleted_by_id || '-'}`}</span>
            <span>{formatDate(workbook.deleted_at)}</span>
          </div>
        </div>
      </div>
      <ResourceActions days={remainingDays(workbook.deleted_at, retentionDays)} busy={actionKey.startsWith(`workbooks-${workbook.id}-`)} onRestore={() => void runAction('workbooks', workbook.id, 'restore', workbook.name)} onDelete={() => void runAction('workbooks', workbook.id, 'delete', workbook.name)} />
    </div>
  )

  const renderFolder = (folder: FolderResource) => (
    <div key={folder.id} className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 last:border-b-0 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700"><Folder className="h-5 w-5" /></div>
        <div className="min-w-0">
          <div className="break-words text-sm font-semibold text-slate-900 sm:truncate">{folder.name}</div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>包含删除时的子目录和工作簿</span>
            <span>删除人：{formatUserDisplayName(folder.deleted_by_name) || `用户 #${folder.deleted_by_id || '-'}`}</span>
            <span>{formatDate(folder.deleted_at)}</span>
          </div>
        </div>
      </div>
      <ResourceActions days={remainingDays(folder.deleted_at, retentionDays)} busy={actionKey.startsWith(`folders-${folder.id}-`)} onRestore={() => void runAction('folders', folder.id, 'restore', folder.name)} onDelete={() => void runAction('folders', folder.id, 'delete', folder.name)} />
    </div>
  )

  const renderTradeOrder = (order: DeletedTradeOrder) => {
    const customer = order.customer_company || order.customer_name || '未命名客户'
    const name = `${order.order_no} ${order.title}`.trim()
    return (
      <div key={order.id} className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 last:border-b-0 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><BriefcaseBusiness className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-semibold text-slate-950">{order.order_no}</span>
              <span className="min-w-0 break-words text-sm text-slate-700 sm:truncate">{order.title}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>客户：{customer}</span>
              <span>阶段：{TRADE_STAGE_LABELS[order.stage] || order.stage}</span>
              <span>负责人：{formatUserDisplayName(order.owner_name) || `用户 #${order.owner_id}`}</span>
              <span>删除人：{formatUserDisplayName(order.deleted_by_name) || `用户 #${order.deleted_by_id || '-'}`}</span>
              <span>{formatDate(order.deleted_at)}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-slate-600">
              <span>产品 {order.item_count}</span>
              <span>供应商报价 {order.supplier_quote_count}</span>
              <span>对客报价 {order.customer_quote_count}</span>
              <span>流程记录 {order.stage_event_count}</span>
              {order.inspection_photo_count > 0 && <span>质检照片 {order.inspection_photo_count}</span>}
              {order.workbook_name && <span>工作簿：{order.workbook_name}</span>}
            </div>
          </div>
        </div>
        <ResourceActions days={remainingDays(order.deleted_at, retentionDays)} busy={actionKey.startsWith(`trade-orders-${order.id}-`)} onRestore={() => void runAction('trade-orders', order.id, 'restore', name)} onDelete={() => void runAction('trade-orders', order.id, 'delete', name)} />
      </div>
    )
  }

  const renderPaymentProof = (proof: DeletedTradePaymentProof) => {
    const name = proof.filename || `付款凭证 #${proof.id}`
    const isImage = proof.mime_type?.toLowerCase().startsWith('image/')
    return (
      <div key={proof.id} className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 last:border-b-0 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-rose-50 text-rose-700">
            {isImage && proof.thumbnail_url ? <img src={proof.thumbnail_url} alt={name} className="h-full w-full object-cover" /> : <FileText className="h-5 w-5" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="break-all text-sm font-semibold text-slate-950 sm:truncate">{name}</div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>业务单：{proof.order_no} {proof.order_title}</span>
              <span>第 {proof.quote_round_no} 轮报价</span>
              <span>上传人：{formatUserDisplayName(proof.uploaded_by_name) || `用户 #${proof.uploaded_by}`}</span>
              {proof.size > 0 && <span>{formatFileSize(proof.size)}</span>}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-400">
              <span>删除人：{formatUserDisplayName(proof.deleted_by_name) || `用户 #${proof.deleted_by_id || '-'}`}</span>
              <span>{formatDate(proof.deleted_at)}</span>
              {proof.note && <span className="min-w-0 break-words">备注：{proof.note}</span>}
            </div>
          </div>
        </div>
        <ResourceActions days={remainingDays(proof.deleted_at, retentionDays)} busy={actionKey.startsWith(`trade-payment-proofs-${proof.id}-`)} onRestore={() => void runAction('trade-payment-proofs', proof.id, 'restore', name)} onDelete={() => void runAction('trade-payment-proofs', proof.id, 'delete', name)} />
      </div>
    )
  }

  return (
      <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] pb-4 md:min-h-[calc(100dvh-var(--app-topbar-height))] md:p-5">
        <div className="mx-auto max-w-[1200px] space-y-2 md:space-y-3">
          <header className="sticky top-[var(--mobile-impersonation-offset)] z-20 flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-3 pb-2.5 pt-[max(0.625rem,var(--safe-top))] shadow-[0_1px_2px_rgba(15,23,42,0.03)] md:static md:rounded-xl md:border md:px-5 md:py-4">
            <div className="flex min-w-0 items-center gap-3">
              <Link href="/" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 md:hidden" title="返回工作台" aria-label="返回工作台"><ArrowLeft className="h-4 w-4" /></Link>
              <div className="min-w-0">
                <h1 className="text-base font-semibold text-slate-950 md:text-lg">回收站</h1>
                <p className="mt-0.5 truncate text-xs text-slate-500">删除内容保留 {retentionDays} 天，过期后自动清理</p>
              </div>
            </div>
            <button type="button" onClick={() => void loadContents()} disabled={loading} className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 md:h-9 md:w-auto md:px-3" aria-label="刷新"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /><span className="hidden md:inline">刷新</span></button>
          </header>

          <div className="space-y-2 px-2 md:space-y-3 md:px-0">
          <section className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-5">
            <div className="col-span-2 rounded-xl border border-slate-200/80 bg-white px-3 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4 sm:py-4 lg:col-span-1"><div className="text-xs text-slate-500">待处理内容</div><div className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{total}</div></div>
            <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4 sm:py-4"><div className="text-xs text-slate-500">业务订单</div><div className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{contents.trade_orders.length}</div></div>
            <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4 sm:py-4"><div className="text-xs text-slate-500">付款凭证</div><div className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{contents.trade_payment_proofs.length}</div></div>
            <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4 sm:py-4"><div className="text-xs text-slate-500">工作簿与目录</div><div className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{contents.workbooks.length + contents.folders.length}</div></div>
            <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4 sm:py-4"><div className="text-xs text-slate-500">最近到期</div><div className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{total > 0 ? `${oldestRemaining} 天` : '-'}</div></div>
          </section>

          {error && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
              <span className="min-w-0 break-words">{error}</span>
              <button type="button" onClick={() => setError('')} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-rose-500 hover:bg-rose-100" aria-label="关闭错误提示"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}
          {message && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700">
              <span className="min-w-0 break-words">{message}</span>
              <button type="button" onClick={() => setMessage('')} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-100" aria-label="关闭成功提示"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}

          {!loading && total > 0 && (
            <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 transition focus-within:border-[#2F567E] focus-within:bg-white sm:max-w-xs">
                <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索单号、名称、删除人..."
                  className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-slate-800 outline-none placeholder:text-slate-400"
                />
                {searchQuery && (
                  <button type="button" onClick={() => setSearchQuery('')} className="mr-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="清空搜索">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {([
                  ['all', `全部 (${total})`],
                  ['orders', `订单 (${contents.trade_orders.length})`],
                  ['proofs', `凭证 (${contents.trade_payment_proofs.length})`],
                  ['workbooks', `工作簿 (${contents.workbooks.length})`],
                  ['folders', `文件夹 (${contents.folders.length})`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCategoryFilter(key)}
                    className={`h-8 shrink-0 rounded-lg border px-2.5 text-xs font-medium transition ${
                      categoryFilter === key
                        ? 'border-[#2F567E] bg-[#2F567E] text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {loading ? (
            <div className="flex h-56 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-sm text-slate-500"><RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#2F567E]" />正在加载回收站</div>
          ) : total === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-slate-200/80 bg-white text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)]"><Trash2 className="h-8 w-8 text-slate-300" /><div className="mt-3 text-sm font-semibold text-slate-700">回收站为空</div><div className="mt-1 text-xs text-slate-400">删除的业务订单、付款凭证、工作簿和文件夹会出现在这里</div></div>
          ) : visibleTotal === 0 ? (
            <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-slate-200/80 bg-white text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <Search className="h-7 w-7 text-slate-300" />
              <div className="mt-2.5 text-sm font-semibold text-slate-700">没有匹配的已删除项目</div>
              <button type="button" onClick={() => { setSearchQuery(''); setCategoryFilter('all') }} className="mt-3 inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50">
                <X className="h-3.5 w-3.5" />
                清除筛选
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOrders.length > 0 && <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"><div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-4 py-3"><div><div className="text-sm font-semibold text-slate-800">已删除业务订单</div><div className="mt-0.5 text-xs text-slate-500">还原时会一并恢复产品、报价、流程记录和关联工作簿</div></div><span className="text-xs text-slate-500">{filteredOrders.length} 个</span></div>{filteredOrders.map(renderTradeOrder)}</section>}
              {filteredProofs.length > 0 && <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"><div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-4 py-3"><div><div className="text-sm font-semibold text-slate-800">已删除付款凭证</div><div className="mt-0.5 text-xs text-slate-500">仅管理员可恢复或永久删除，恢复后会回到原报价轮次</div></div><span className="text-xs text-slate-500">{filteredProofs.length} 个</span></div>{filteredProofs.map(renderPaymentProof)}</section>}
              {filteredFolders.length > 0 && <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"><div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-4 py-3"><span className="text-sm font-semibold text-slate-800">已删除文件夹</span><span className="text-xs text-slate-500">{filteredFolders.length} 个</span></div>{filteredFolders.map(renderFolder)}</section>}
              {filteredWorkbooks.length > 0 && <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"><div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-4 py-3"><span className="text-sm font-semibold text-slate-800">已删除工作簿</span><span className="text-xs text-slate-500">{filteredWorkbooks.length} 个</span></div>{filteredWorkbooks.map(renderWorkbook)}</section>}
            </div>
          )}
          </div>
        </div>
      </div>
  )
}

function ResourceActions({ days, busy, onRestore, onDelete }: { days: number; busy: boolean; onRestore: () => void; onDelete: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-2 sm:flex-wrap sm:justify-end">
      <span className={`mr-auto inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium sm:mr-0 ${days <= 3 ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`}><Clock3 className="h-3.5 w-3.5" />剩余 {days} 天</span>
      <button type="button" onClick={onRestore} disabled={busy} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.05] px-4 text-sm font-medium text-[#2F567E] transition hover:bg-[#2F567E]/[0.12] disabled:opacity-50 sm:h-8 sm:px-2.5 sm:text-xs"><ArchiveRestore className="h-3.5 w-3.5" />还原</button>
      <button type="button" onClick={onDelete} disabled={busy} className="ui-tooltip inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-50 sm:h-8 sm:w-8" title="永久删除" aria-label="永久删除" data-tooltip="永久删除"><Trash2 className="h-3.5 w-3.5" /></button>
    </div>
  )
}
