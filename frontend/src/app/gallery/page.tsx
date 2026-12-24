'use client'

import Link from 'next/link'
import { useEffect, useState, useRef, useCallback, useMemo, type MouseEvent as ReactMouseEvent } from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FolderCog,
  FlipHorizontal2,
  FlipVertical2,
  FolderInput,
  FolderPlus,
  Globe2,
  ImagePlus,
  Images,
  LockKeyhole,
  MessageCircle,
  Pencil,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanSearch,
  ScanText,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  UsersRound,
  X,
  ZoomIn,
} from 'lucide-react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import { WhatsAppSendDialog, type WhatsAppSendResource } from '@/components/whatsapp/WhatsAppSendDialog'
import api from '@/lib/api'
import { getStoredUser, isAdmin } from '@/lib/auth'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { imageThumbnailUrl, imageTransformLabel, transformRemoteImage, type ImageTransform } from '@/lib/imageTransform'
import { FilePreviewModal, type FilePreviewItem } from '@/components/ui/FilePreviewModal'
import { MOBILE_QUERY, useBodyClass, useHistoryLayer, useLongPress, useMediaQuery } from '@/hooks/useMobileGestures'
import type {
  AuthUser,
  GalleryDirectory,
  GalleryDirectoryAccess,
  GalleryImage,
  GalleryImageOCRSearchResult,
  GalleryOCRStatusSummary,
  User,
} from '@/types'

function compactSkuToken(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, '')
}

function skuMatchesSearch(sku: string, query: string) {
  const q = query.trim()
  if (!q) return false
  if (sku.toLowerCase().includes(q.toLowerCase())) return true
  const compactQ = compactSkuToken(q)
  return compactQ.length >= 2 && compactSkuToken(sku).includes(compactQ)
}

function mergeImageSKUs(img: GalleryImage): Array<{ sku: string; fromOrder: boolean }> {
  const seen = new Set<string>()
  const out: Array<{ sku: string; fromOrder: boolean }> = []
  for (const raw of img.linked_skus || []) {
    const sku = raw.trim()
    if (!sku) continue
    const key = compactSkuToken(sku) || sku.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ sku, fromOrder: true })
  }
  for (const raw of img.ocr_skus || []) {
    const sku = raw.trim()
    if (!sku) continue
    const key = compactSkuToken(sku) || sku.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ sku, fromOrder: false })
  }
  return out
}

function generateRandomSkuSuffix(length = 6) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const bytes = new Uint8Array(length)
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  let suffix = ''
  for (let i = 0; i < length; i += 1) suffix += alphabet[bytes[i] % alphabet.length]
  return suffix
}

function buildSkuRenamedFilename(skus: string[], currentFilename: string) {
  const base = skus.slice(0, 3).map((s) => s.trim().replace(/[/\\:*?"<>|\s]+/g, '-')).filter(Boolean).join('+').slice(0, 96)
  if (!base) return currentFilename
  const dot = currentFilename.lastIndexOf('.')
  const ext = dot > 0 && currentFilename.length - dot <= 6 ? currentFilename.slice(dot).toLowerCase() : '.jpg'
  return `${base}_${generateRandomSkuSuffix(6)}${ext}`
}

function ocrStatusBadge(status?: string) {
  switch (status) {
    case 'done':
      return { label: 'AI 已识别', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
    case 'manual':
      return { label: '人工已校对', cls: 'bg-sky-50 text-sky-700 border-sky-200' }
    case 'processing':
      return { label: '识别中…', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
    case 'filename_only':
      return { label: '文件名提取', cls: 'bg-slate-100 text-slate-600 border-slate-200' }
    case 'failed':
      return { label: '识别失败', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
    default:
      return { label: '待识别', cls: 'bg-slate-50 text-slate-500 border-slate-200' }
  }
}

interface GalleryImagesMoveResult {
  directory_id: number
  moved_count: number
  duplicates_removed: number
}

export default function GalleryPage() {
  const [images, setImages] = useState<GalleryImage[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [preview, setPreview] = useState<GalleryImage | null>(null)
  const [transformingImage, setTransformingImage] = useState<ImageTransform | null>(null)
  const [transformError, setTransformError] = useState('')
  const [deleting, setDeleting] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<GalleryImage | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [savingRename, setSavingRename] = useState(false)
  const [renameError, setRenameError] = useState('')
  const [directories, setDirectories] = useState<GalleryDirectory[]>([])
  const [selectedDirectoryId, setSelectedDirectoryId] = useState('')
  const [newDirectoryName, setNewDirectoryName] = useState('')
  const [creatingDirectory, setCreatingDirectory] = useState(false)
  const [deletingDirectory, setDeletingDirectory] = useState(false)
  const [directoryError, setDirectoryError] = useState('')
  const [accessDirectory, setAccessDirectory] = useState<GalleryDirectory | null>(null)
  const [directoryAccess, setDirectoryAccess] = useState<GalleryDirectoryAccess | null>(null)
  const [accessUsers, setAccessUsers] = useState<User[]>([])
  const [accessUserSearch, setAccessUserSearch] = useState('')
  const [loadingAccess, setLoadingAccess] = useState(false)
  const [savingAccess, setSavingAccess] = useState(false)
  const [accessError, setAccessError] = useState('')
  const [selectedImageIds, setSelectedImageIds] = useState<number[]>([])
  const [moveDirectoryId, setMoveDirectoryId] = useState('')
  const [movingImages, setMovingImages] = useState(false)
  const [selectingAllImages, setSelectingAllImages] = useState(false)
  const [moveError, setMoveError] = useState('')
  const [moveNotice, setMoveNotice] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const imageSearchInputRef = useRef<HTMLInputElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [whatsAppResource, setWhatsAppResource] = useState<WhatsAppSendResource | null>(null)

  // Advanced OCR & SKU Search State
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [ocrOnly, setOcrOnly] = useState(false)
  const [ocrStatus, setOcrStatus] = useState<GalleryOCRStatusSummary | null>(null)
  const [batchIndexing, setBatchIndexing] = useState(false)
  const [syncingOrderSKUs, setSyncingOrderSKUs] = useState(false)
  const [ocrNotice, setOcrNotice] = useState('')
  const [ocrError, setOcrError] = useState('')
  const [imageSearchLoading, setImageSearchLoading] = useState(false)
  const [imageSearchResult, setImageSearchResult] = useState<GalleryImageOCRSearchResult | null>(null)
  const [ocrInspect, setOcrInspect] = useState<GalleryImage | null>(null)
  const [recognizingId, setRecognizingId] = useState<number | null>(null)
  const [editingOCR, setEditingOCR] = useState(false)
  const [editSKUsText, setEditSKUsText] = useState('')
  const [editBrand, setEditBrand] = useState('')
  const [editSummary, setEditSummary] = useState('')
  const [editOCRText, setEditOCRText] = useState('')
  const [savingOCR, setSavingOCR] = useState(false)
  const [copiedToken, setCopiedToken] = useState('')
  const wasPollingOcrRef = useRef(false)
  const imagesSeqRef = useRef(0)
  const ocrStatusSeqRef = useRef(0)

  // Phones: a plain photo grid. Long press (or "选择") enters selection mode,
  // where taps toggle photos and a bar above the tab bar holds the actions.
  const isPhone = useMediaQuery(MOBILE_QUERY)
  const [selectMode, setSelectMode] = useState(false)
  const [directorySheetOpen, setDirectorySheetOpen] = useState(false)
  const phoneSelecting = isPhone && (selectMode || selectedImageIds.length > 0)
  const exitSelection = useCallback(() => {
    setSelectMode(false)
    setSelectedImageIds([])
    setMoveDirectoryId('')
    setMoveError('')
  }, [])
  const closeDirectorySheet = useCallback(() => setDirectorySheetOpen(false), [])
  useHistoryLayer(phoneSelecting, exitSelection)
  // The selection bar uses the corner where the AI launcher floats.
  useBodyClass('fab-hidden', phoneSelecting)
  useHistoryLayer(isPhone && directorySheetOpen, closeDirectorySheet)
  const imageLongPress = useLongPress<GalleryImage>((image) => {
    if (!image.can_manage || movingImages) return
    setSelectMode(true)
    setMoveError('')
    setMoveNotice('')
    setSelectedImageIds((current) => current.includes(image.id) ? current : [...current, image.id])
  })

  const [profile] = useState<AuthUser | null>(getStoredUser())
  const admin = isAdmin(profile)
  const pageSize = 20
  const selectedDirectory = directories.find((directory) => String(directory.id) === selectedDirectoryId) || null
  const selectedImageIdSet = useMemo(() => new Set(selectedImageIds), [selectedImageIds])
  const movablePageImageIds = useMemo(() => images.filter((image) => image.can_manage).map((image) => image.id), [images])
  const allMovablePageImagesSelected = movablePageImageIds.length > 0 && movablePageImageIds.every((id) => selectedImageIdSet.has(id))
  const editableMoveDirectories = useMemo(() => directories.filter((directory) => directory.can_edit && String(directory.id) !== selectedDirectoryId), [directories, selectedDirectoryId])
  const filteredAccessUsers = accessUsers.filter((user) => {
    const keyword = accessUserSearch.trim().toLowerCase()
    return !keyword || user.username.toLowerCase().includes(keyword) || user.email.toLowerCase().includes(keyword)
  })

  // Sync deep-link query params (?q=SKU or ?focus=search) from Flutter Scanner / Workbench
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const initialQ = (params.get('q') || '').trim()
    if (initialQ) {
      setSearchInput(initialQ)
      setDebouncedSearch(initialQ)
      setPage(1)
    }
    if (params.get('focus') === 'search') {
      setTimeout(() => searchInputRef.current?.focus(), 180)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch((prev) => {
        const next = searchInput.trim()
        if (prev !== next) setPage(1)
        return next
      })
    }, 240)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const fetchOCRStatus = useCallback(async () => {
    const seq = ++ocrStatusSeqRef.current
    try {
      const dirParam = selectedDirectoryId ? `?directory_id=${selectedDirectoryId}` : ''
      const res = await api.get<GalleryOCRStatusSummary>(`/gallery/ocr/status${dirParam}`)
      if (seq === ocrStatusSeqRef.current && res.code === 0 && res.data) {
        setOcrStatus(res.data)
      }
    } catch {
      // ignore transient OCR status errors
    }
  }, [selectedDirectoryId])

  const fetchDirectories = useCallback(async () => {
    try {
      const res = await api.get<GalleryDirectory[]>('/gallery/directories')
      setDirectories(res.code === 0 && res.data ? res.data : [])
    } catch {
      setDirectories([])
    }
  }, [])

  const galleryImagesPath = useCallback((targetPage: number, size: number) => {
    const params = new URLSearchParams({
      page: String(targetPage),
      size: String(size),
    })
    if (selectedDirectoryId) params.set('directory_id', selectedDirectoryId)
    if (debouncedSearch) params.set('q', debouncedSearch)
    if (ocrOnly) params.set('ocr_only', '1')
    return `/attachments/images?${params.toString()}`
  }, [selectedDirectoryId, debouncedSearch, ocrOnly])

  const fetchImages = useCallback(async (p: number) => {
    const seq = ++imagesSeqRef.current
    setLoading(true)
    try {
      const res = await api.get<{ list: GalleryImage[]; total: number; page: number; size: number }>(
        galleryImagesPath(p, pageSize)
      )
      if (seq !== imagesSeqRef.current) return
      if (res.code === 0 && res.data) {
        setImages(res.data.list || [])
        setTotal(res.data.total)
      }
    } catch (err) {
      if (seq === imagesSeqRef.current) {
        console.error('Failed to load images:', err)
      }
    } finally {
      if (seq === imagesSeqRef.current) setLoading(false)
    }
  }, [galleryImagesPath])

  useEffect(() => {
    fetchImages(page)
  }, [page, fetchImages])

  useEffect(() => {
    fetchDirectories()
  }, [fetchDirectories])

  useEffect(() => {
    void fetchOCRStatus()
  }, [fetchOCRStatus])

  // Poll OCR status gently while background indexing queue is active
  const ocrActive = Boolean(ocrStatus && (ocrStatus.processing > 0 || ocrStatus.queue_depth > 0))
  useEffect(() => {
    if (ocrActive) {
      wasPollingOcrRef.current = true
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'hidden') return
        void fetchOCRStatus()
      }, 3500)
      return () => window.clearInterval(timer)
    }
    if (wasPollingOcrRef.current) {
      wasPollingOcrRef.current = false
      void fetchImages(page)
    }
  }, [ocrActive, fetchOCRStatus, fetchImages, page])

  const mergeImageOCRUpdate = useCallback((attachmentId: number, patch: Partial<GalleryImage>) => {
    setImages((current) => current.map((item) => item.id === attachmentId ? { ...item, ...patch } : item))
    setPreview((current) => current?.id === attachmentId ? { ...current, ...patch } : current)
    setOcrInspect((current) => current?.id === attachmentId ? { ...current, ...patch } : current)
  }, [])

  const openOCRInspector = useCallback((image: GalleryImage) => {
    setOcrInspect(image)
    setEditingOCR(false)
    setEditSKUsText((image.ocr_skus || []).join(', '))
    setEditBrand(image.ocr_brand || '')
    setEditSummary(image.ocr_summary || '')
    setEditOCRText(image.ocr_text || '')
    setOcrError('')
  }, [])

  const handleRecognizeSingleOCR = async (image: GalleryImage) => {
    if (recognizingId !== null) return
    setRecognizingId(image.id)
    setOcrError('')
    setOcrNotice('')
    try {
      const res = await api.post<{
        ocr_status: string
        ocr_skus: string[]
        ocr_brand: string
        ocr_summary: string
        ocr_text: string
        ocr_model: string
        ocr_error?: string
        ocr_updated_at?: string
      }>(`/gallery/images/${image.id}/ocr`)
      if (res.code !== 0 || !res.data) {
        setOcrError(res.message || 'AI OCR 识别失败，请检查 AI 助手是否开启视觉能力')
        return
      }
      mergeImageOCRUpdate(image.id, res.data)
      setEditSKUsText((res.data.ocr_skus || []).join(', '))
      setEditBrand(res.data.ocr_brand || '')
      setEditSummary(res.data.ocr_summary || '')
      setEditOCRText(res.data.ocr_text || '')
      setOcrNotice(
        res.data.ocr_skus?.length
          ? `识别完成：提取到 ${res.data.ocr_skus.length} 个型号（${res.data.ocr_skus.slice(0, 3).join(' / ')}）`
          : '识别完成：已更新图片 OCR 文字索引'
      )
      void fetchOCRStatus()
    } catch {
      setOcrError('调用 OCR 识别接口失败')
    } finally {
      setRecognizingId(null)
    }
  }

  const handleSaveManualOCR = async () => {
    if (!ocrInspect || savingOCR) return
    setSavingOCR(true)
    setOcrError('')
    try {
      const skus = editSKUsText
        .split(/[\n,，;；]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await api.put<{
        ocr_status: string
        ocr_skus: string[]
        ocr_brand: string
        ocr_summary: string
        ocr_text: string
        ocr_model: string
        ocr_updated_at?: string
      }>(`/gallery/images/${ocrInspect.id}/ocr`, {
        ocr_skus: skus,
        ocr_brand: editBrand.trim(),
        ocr_summary: editSummary.trim(),
        ocr_text: editOCRText.trim(),
      })
      if (res.code !== 0 || !res.data) {
        setOcrError(res.message || '保存 OCR 型号标签失败')
        return
      }
      mergeImageOCRUpdate(ocrInspect.id, res.data)
      setEditingOCR(false)
      setOcrNotice('已保存人工校对的型号与 OCR 信息，立即可被检索。')
      void fetchOCRStatus()
    } catch {
      setOcrError('保存 OCR 型号标签失败')
    } finally {
      setSavingOCR(false)
    }
  }

  const handleBatchOCR = async (force = false) => {
    if (batchIndexing) return
    setBatchIndexing(true)
    setOcrError('')
    setOcrNotice('')
    try {
      const payload: { directory_id?: number; force: boolean; limit: number } = { force, limit: 200 }
      if (selectedDirectoryId) payload.directory_id = Number(selectedDirectoryId)
      const res = await api.post<{
        queued: number
        skipped: number
        vision_available: boolean
        vision_model: string
      }>('/gallery/ocr/batch', payload)
      if (res.code !== 0 || !res.data) {
        setOcrError(res.message || '启动批量 OCR 识别失败')
        return
      }
      if (res.data.queued === 0) {
        setOcrNotice('当前范围内所有图片均已完成 OCR 索引，无需重复识别。')
      } else if (!res.data.vision_available) {
        setOcrNotice(`已提交 ${res.data.queued} 张图片提取文件名型号；如需识别图内铭牌文字，请在后台「AI 助手」中开启视觉(Vision)能力。`)
      } else {
        setOcrNotice(`已将 ${res.data.queued} 张图片加入后台 AI 视觉 OCR 队列（${res.data.vision_model}），完成后自动刷新结果。`)
      }
      void fetchOCRStatus()
    } catch {
      setOcrError('启动批量 OCR 识别失败')
    } finally {
      setBatchIndexing(false)
    }
  }

  const handleSyncOrderSKUNames = async () => {
    if (syncingOrderSKUs) return
    setSyncingOrderSKUs(true)
    setOcrError('')
    setOcrNotice('')
    try {
      const res = await api.post<{
        total_scanned: number
        renamed_count: number
        added_to_gallery_count: number
        skipped_count: number
      }>('/gallery/sync-order-sku-names', { force: false })
      if (res.code !== 0 || !res.data) {
        setOcrError(res.message || '按关联订单型号命名失败')
        return
      }
      const { renamed_count, added_to_gallery_count, total_scanned } = res.data
      if (renamed_count === 0 && added_to_gallery_count === 0) {
        setOcrNotice(`已扫描 ${total_scanned} 张订单关联图片，均已按型号命名，无需重复处理。`)
      } else {
        const parts: string[] = []
        if (renamed_count > 0) parts.push(`重命名 ${renamed_count} 张图片为「订单型号_随机后缀」`)
        if (added_to_gallery_count > 0) parts.push(`同步补录 ${added_to_gallery_count} 张订单产品图进图库`)
        setOcrNotice(`已完成：${parts.join('，')}，现在可直接搜型号找到对应图片。`)
      }
      await Promise.all([fetchImages(page), fetchDirectories(), fetchOCRStatus()])
    } catch {
      setOcrError('按关联订单型号命名请求失败')
    } finally {
      setSyncingOrderSKUs(false)
    }
  }

  const handleSearchByImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target
    const file = input.files?.[0]
    if (!file) return
    setImageSearchLoading(true)
    setOcrError('')
    setOcrNotice('')
    try {
      const formData = new FormData()
      formData.append('file', file)
      if (selectedDirectoryId) formData.append('directory_id', selectedDirectoryId)
      const res = await api.form<GalleryImageOCRSearchResult>('/gallery/ocr/search-by-image', formData, 'POST')
      if (res.code !== 0 || !res.data) {
        setOcrError(res.message || '拍图搜型号失败，请确认后台已配置视觉 AI 助手')
        return
      }
      setImageSearchResult(res.data)
      if (res.data.query_used) {
        setSearchInput(res.data.query_used)
        setDebouncedSearch(res.data.query_used)
        setPage(1)
      }
    } catch {
      setOcrError('拍图搜型号请求失败')
    } finally {
      setImageSearchLoading(false)
      input.value = ''
    }
  }

  const copyTextToken = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedToken(text)
      window.setTimeout(() => setCopiedToken((prev) => (prev === text ? '' : prev)), 1500)
    } catch {
      // ignore clipboard errors on restricted WebViews
    }
  }

  useEffect(() => {
    setSelectedImageIds([])
    setMoveDirectoryId('')
    setMoveError('')
    setMoveNotice('')
  }, [selectedDirectoryId])

  useEffect(() => {
    if (!ocrInspect && !renaming) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (ocrInspect) {
        setOcrInspect(null)
      } else if (renaming) {
        setRenaming(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [ocrInspect, renaming])

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target
    // Copy first: clearing the input below empties the live FileList.
    const files = Array.from(input.files || [])
    if (!files.length) return
    setUploading(true)
    setOcrError('')
    try {
      let uploadedCount = 0
      const failedNames: string[] = []
      for (let i = 0; i < files.length; i++) {
        const formData = new FormData()
        formData.append('file', files[i])
        if (selectedDirectoryId) {
          formData.append('gallery_directory_id', selectedDirectoryId)
        }
        const res = await api.download('/gallery/upload', { method: 'POST', body: formData })
        if (!res.ok) {
          failedNames.push(files[i].name)
        } else {
          uploadedCount++
        }
      }
      if (uploadedCount > 0) {
        await Promise.all([fetchImages(page), fetchOCRStatus()])
        setOcrNotice(`已上传 ${uploadedCount} 张图片，后台正在自动执行 AI OCR 型号识别索引…`)
      }
      if (failedNames.length > 0) {
        setOcrError(`有 ${failedNames.length} 张图片上传失败：${failedNames.slice(0, 3).join('、')}`)
      }
    } catch (err) {
      console.error('Upload failed:', err)
      setOcrError(err instanceof Error ? err.message : '上传图片失败，请稍后重试')
    } finally {
      setUploading(false)
      input.value = ''
    }
  }

  const handleCreateDirectory = async () => {
    if (!newDirectoryName.trim() || creatingDirectory) return
    setCreatingDirectory(true)
    setDirectoryError('')
    try {
      const res = await api.post<GalleryDirectory>('/gallery/directories', { name: newDirectoryName.trim() })
      if (res.code === 0 && res.data) {
        setNewDirectoryName('')
        setSelectedDirectoryId(String(res.data.id))
        setPage(1)
        await fetchDirectories()
      }
    } finally {
      setCreatingDirectory(false)
    }
  }

  const handleDeleteDirectory = async () => {
    if (!admin || !selectedDirectory || deletingDirectory) return
    if (!window.confirm(`确定删除图库目录“${selectedDirectory.name}”吗？目录中的图片不会被删除，会继续保留在“全部图片”中。`)) return
    setDeletingDirectory(true)
    setDirectoryError('')
    try {
      const res = await api.delete(`/gallery/directories/${selectedDirectory.id}`)
      if (res.code !== 0) {
        setDirectoryError(res.message || '删除图库目录失败')
        return
      }
      setSelectedDirectoryId('')
      setPage(1)
      await fetchDirectories()
    } catch {
      setDirectoryError('删除图库目录失败')
    } finally {
      setDeletingDirectory(false)
    }
  }

  const handleDelete = async (id: number) => {
    if (!confirm('确定要删除这张图片吗？此操作不可恢复。')) return
    setDeleting(id)
    try {
      await api.delete(`/attachments/${id}`)
      setSelectedImageIds((current) => current.filter((imageId) => imageId !== id))
      await fetchImages(page)
    } catch (err) {
      console.error('Delete failed:', err)
    } finally {
      setDeleting(null)
    }
  }

  const toggleImageSelection = (image: GalleryImage) => {
    if (!image.can_manage || movingImages) return
    setMoveError('')
    setMoveNotice('')
    setSelectedImageIds((current) => current.includes(image.id)
      ? current.filter((id) => id !== image.id)
      : [...current, image.id])
  }

  const toggleCurrentPageSelection = () => {
    if (movablePageImageIds.length === 0 || movingImages) return
    setMoveError('')
    setMoveNotice('')
    setSelectedImageIds((current) => {
      const next = new Set(current)
      if (allMovablePageImagesSelected) {
        movablePageImageIds.forEach((id) => next.delete(id))
      } else {
        movablePageImageIds.forEach((id) => next.add(id))
      }
      return Array.from(next)
    })
  }

  const selectAllMovableImages = async () => {
    if (selectingAllImages || movingImages || total === 0) return
    setSelectingAllImages(true)
    setMoveError('')
    setMoveNotice('')
    try {
      const ids: number[] = []
      let targetPage = 1
      let expectedTotal = total
      do {
        const res = await api.get<{ list: GalleryImage[]; total: number; page: number; size: number }>(galleryImagesPath(targetPage, 100))
        if (res.code !== 0 || !res.data) {
          throw new Error(res.message || '读取图库图片失败')
        }
        expectedTotal = res.data.total
        res.data.list.forEach((image) => {
          if (image.can_manage && ids.length < 5000) ids.push(image.id)
        })
        targetPage += 1
      } while ((targetPage - 1) * 100 < expectedTotal && ids.length < 5000)
      setSelectedImageIds(Array.from(new Set(ids)))
      if (ids.length >= 5000 && expectedTotal > ids.length) {
        setMoveNotice(`单次最多移动 5000 张图片，已选择前 ${ids.length} 张可移动图片。`)
      } else if (ids.length < expectedTotal) {
        setMoveNotice(`已选择 ${ids.length} 张可移动图片，另有 ${expectedTotal - ids.length} 张仅可查看。`)
      }
    } catch (error) {
      setMoveError(error instanceof Error ? error.message : '全选图片失败')
    } finally {
      setSelectingAllImages(false)
    }
  }

  const handleMoveImages = async () => {
    if (selectedImageIds.length === 0 || !moveDirectoryId || movingImages) return
    const targetDirectory = directories.find((directory) => String(directory.id) === moveDirectoryId)
    if (!targetDirectory?.can_edit) {
      setMoveError('请选择有编辑权限的目标目录')
      return
    }
    setMovingImages(true)
    setMoveError('')
    setMoveNotice('')
    try {
      const res = await api.put<GalleryImagesMoveResult>('/gallery/images/move', {
        attachment_ids: selectedImageIds,
        directory_id: targetDirectory.id,
      })
      if (res.code !== 0 || !res.data) {
        setMoveError(res.message || '移动图片失败')
        return
      }
      const movedCount = res.data.moved_count - res.data.duplicates_removed
      setMoveNotice(`已将 ${Math.max(0, movedCount)} 张图片移动到「${targetDirectory.name}」${res.data.duplicates_removed > 0 ? `，并合并 ${res.data.duplicates_removed} 张重复图片` : ''}。`)
      setSelectedImageIds([])
      setMoveDirectoryId('')
      await Promise.all([fetchImages(page), fetchDirectories()])
    } catch {
      setMoveError('移动图片失败')
    } finally {
      setMovingImages(false)
    }
  }

  const openDirectoryAccess = async (directory: GalleryDirectory) => {
    setAccessDirectory(directory)
    setDirectoryAccess(null)
    setAccessUsers([])
    setAccessUserSearch('')
    setAccessError('')
    setLoadingAccess(true)
    try {
      const [accessRes, usersRes] = await Promise.all([
        api.get<GalleryDirectoryAccess>(`/gallery/directories/${directory.id}/access`),
        api.get<User[]>('/users/shareable'),
      ])
      if (accessRes.code !== 0 || !accessRes.data) {
        setAccessError(accessRes.message || '加载目录权限失败')
        return
      }
      setDirectoryAccess(accessRes.data)
      setAccessUsers(usersRes.code === 0 && usersRes.data ? usersRes.data : [])
    } catch {
      setAccessError('加载目录权限失败')
    } finally {
      setLoadingAccess(false)
    }
  }

  const updateDirectoryUserAccess = (userId: number, level: 'none' | 'view' | 'edit') => {
    setDirectoryAccess((current) => {
      if (!current) return current
      const viewIds = current.view_user_ids.filter((id) => id !== userId)
      const editIds = current.edit_user_ids.filter((id) => id !== userId)
      if (level === 'view') viewIds.push(userId)
      if (level === 'edit') editIds.push(userId)
      return { ...current, view_user_ids: viewIds, edit_user_ids: editIds }
    })
  }

  const saveDirectoryAccess = async () => {
    if (!accessDirectory || !directoryAccess || savingAccess) return
    setSavingAccess(true)
    setAccessError('')
    try {
      const res = await api.put<GalleryDirectoryAccess>(`/gallery/directories/${accessDirectory.id}/access`, {
        visibility: directoryAccess.visibility,
        view_user_ids: directoryAccess.view_user_ids,
        edit_user_ids: directoryAccess.edit_user_ids,
      })
      if (res.code !== 0 || !res.data) {
        setAccessError(res.message || '保存目录权限失败')
        return
      }
      setDirectoryAccess(res.data)
      await fetchDirectories()
      setAccessDirectory(null)
    } catch {
      setAccessError('保存目录权限失败')
    } finally {
      setSavingAccess(false)
    }
  }

  const openRename = (image: GalleryImage, event?: ReactMouseEvent) => {
    event?.preventDefault()
    event?.stopPropagation()
    setRenaming(image)
    setRenameValue(image.filename)
    setRenameError('')
  }

  const handleRename = async () => {
    if (!renaming || !renameValue.trim() || savingRename) return
    setSavingRename(true)
    setRenameError('')
    try {
      const res = await api.put<GalleryImage>(`/gallery/images/${renaming.id}/name`, { filename: renameValue.trim() })
      if (res.code !== 0 || !res.data) {
        setRenameError(res.message || '重命名失败')
        return
      }
      const renamed = res.data
      setImages((current) => current.map((image) => image.id === renamed.id ? renamed : image))
      setPreview((current) => current?.id === renamed.id ? renamed : current)
      setRenaming(null)
    } catch {
      setRenameError('重命名失败')
    } finally {
      setSavingRename(false)
    }
  }

  const handleTransformImage = async (transform: ImageTransform) => {
    if (!preview || transformingImage) return
    setTransformingImage(transform)
    setTransformError('')
    try {
      const file = await transformRemoteImage(preview.url, preview.filename, preview.mime_type, transform)
      const formData = new FormData()
      formData.append('file', file)
      const res = await api.form<GalleryImage>(`/gallery/images/${preview.id}/content`, formData, 'PUT')
      if (res.code !== 0 || !res.data) {
        setTransformError(res.message || `${imageTransformLabel(transform)}失败`)
        return
      }
      const updated = res.data
      setImages((current) => current.map((image) => image.id === updated.id ? updated : image))
      setPreview(updated)
    } catch (error) {
      setTransformError(error instanceof Error ? error.message : `${imageTransformLabel(transform)}失败`)
    } finally {
      setTransformingImage(null)
    }
  }

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const downloadURL = (image: GalleryImage) => `${image.url}${image.url.includes('?') ? '&' : '?'}download=1`

  // The shared viewer works on a plain item list; the open image stays visible
  // even when a filter removed it from the current page.
  const previewItems = useMemo<FilePreviewItem[]>(() => {
    const toItem = (image: GalleryImage): FilePreviewItem => ({
      key: String(image.id),
      name: image.filename,
      url: image.url,
      mimeType: image.mime_type,
      size: image.size,
      meta: `上传者：${image.uploader_name || `用户 #${image.uploader_id}`}`,
    })
    if (preview && !images.some((image) => image.id === preview.id)) return [toItem(preview)]
    return images.map(toItem)
  }, [images, preview])
  const previewIndex = preview ? images.findIndex((image) => image.id === preview.id) : -1
  const closePreview = useCallback(() => {
    if (transformingImage) return
    setPreview(null)
    setTransformError('')
  }, [transformingImage])

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  useEffect(() => {
    if (!loading && page > totalPages) setPage(totalPages)
  }, [loading, page, totalPages])

  return (
    <AuthGuard>
      <main className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] md:min-h-[calc(100dvh-var(--app-topbar-height))]">
        {/* Header */}
        <div className={`mx-auto max-w-7xl px-2 sm:px-6 md:py-5 ${phoneSelecting ? 'pb-40' : 'pb-6'}`}>
          <div className="sticky top-[var(--mobile-impersonation-offset)] z-30 -mx-2 mb-2 flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-2 pb-2 pt-[max(0.5rem,var(--safe-top))] backdrop-blur sm:-mx-6 sm:px-6 md:static md:mx-0 md:mb-4 md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
            <div className="flex min-w-0 items-center gap-2 md:gap-3">
              <Link
                href="/"
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-sm text-slate-500 transition hover:bg-white/80 hover:text-slate-900 md:hidden"
                aria-label="返回首页"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div className="flex min-w-0 items-center gap-3">
                <div className="hidden h-9 w-9 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E] md:flex">
                  <Images className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-base font-semibold text-slate-900 md:text-lg">图库素材</h1>
                  <p className="truncate text-xs text-slate-500">
                    {uploading ? '正在上传...' : `共 ${total} 张图片`}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1 md:gap-2">
              <button
                type="button"
                onClick={() => { if (phoneSelecting) exitSelection(); else setSelectMode(true) }}
                disabled={movablePageImageIds.length === 0 && !phoneSelecting}
                className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition disabled:opacity-40 md:hidden ${phoneSelecting ? 'bg-[#2F567E] text-white' : 'text-slate-600 active:bg-slate-100'}`}
              >
                <CheckSquare className="h-4 w-4" />
                {phoneSelecting ? '完成' : '选择'}
              </button>
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                disabled={uploading || (Boolean(selectedDirectory) && !selectedDirectory?.can_edit)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 transition active:bg-slate-100 disabled:opacity-50 md:hidden"
                title={selectedDirectory && !selectedDirectory.can_edit ? '当前目录仅支持查看，无上传权限' : '拍照上传'}
                aria-label="拍照上传"
              >
                <Camera className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || (Boolean(selectedDirectory) && !selectedDirectory?.can_edit)}
                className="inline-flex h-10 w-10 items-center justify-center gap-2 rounded-xl bg-[#2F567E] text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50 md:w-auto md:px-4"
                title={selectedDirectory && !selectedDirectory.can_edit ? '当前目录仅支持查看，无上传权限' : '从相册或文件上传图片'}
                aria-label="上传图片"
              >
                {uploading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-5 w-5 md:h-4 md:w-4" />}
                <span className="hidden md:inline">{uploading ? '上传中...' : '上传图片'}</span>
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleUpload}
              className="hidden"
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleUpload}
              className="hidden"
            />
            <input
              ref={imageSearchInputRef}
              type="file"
              accept="image/*"
              onChange={handleSearchByImage}
              className="hidden"
            />
          </div>

          {/* Advanced Industrial SKU / Model OCR Search Panel */}
          <div className="mb-3 rounded-xl border border-slate-200/90 bg-white p-2.5 shadow-2xs sm:p-3.5 md:mb-4">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
              <div className="relative flex min-w-0 flex-1 items-center">
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value)
                    if (!e.target.value.trim()) setImageSearchResult(null)
                  }}
                  placeholder="输入型号 / SKU / 订单号 / 品牌 / 铭牌文字搜图（自动忽略横杠，如 EFC3600、CPV10、FT-20261210）"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-9 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:bg-white"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('')
                      setDebouncedSearch('')
                      setImageSearchResult(null)
                      setPage(1)
                    }}
                    className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    title="清空搜索"
                    aria-label="清空搜索"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5 lg:flex lg:flex-wrap lg:items-center lg:gap-2">
                <button
                  type="button"
                  onClick={() => void handleSyncOrderSKUNames()}
                  disabled={syncingOrderSKUs}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 lg:h-10 lg:px-3 lg:text-sm"
                  title="自动用关联订单的产品型号 + 随机后缀命名图片，并将订单产品图同步进图库，方便按型号秒搜"
                >
                  {syncingOrderSKUs ? <RefreshCw className="h-3.5 w-3.5 animate-spin lg:h-4 lg:w-4" /> : <Tag className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
                  <span className="truncate">{syncingOrderSKUs ? '同步命名中…' : '按订单型号命名'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => imageSearchInputRef.current?.click()}
                  disabled={imageSearchLoading}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/80 px-2.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50 lg:h-10 lg:px-3 lg:text-sm"
                  title="拍一张铭牌或选择产品图，自动识别型号并搜索图库匹配照片"
                >
                  {imageSearchLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin lg:h-4 lg:w-4" /> : <ScanSearch className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
                  <span className="truncate">{imageSearchLoading ? '识图搜型号中…' : '拍图搜型号'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => { setOcrOnly((v) => !v); setPage(1) }}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition lg:h-10 lg:px-3 lg:text-sm ${ocrOnly ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  <ScanText className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
                  <span className="truncate">仅看已识别</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleBatchOCR(false)}
                  disabled={batchIndexing || Boolean(ocrStatus && ocrStatus.total === 0)}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#2F567E] px-2.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-45 lg:h-10 lg:px-3 lg:text-sm"
                  title="对当前目录未识别的图片执行后台 AI 视觉 OCR 型号提取"
                >
                  {batchIndexing || (ocrStatus && (ocrStatus.processing > 0 || ocrStatus.queue_depth > 0))
                    ? <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    : <Sparkles className="h-3.5 w-3.5" />}
                  <span className="truncate">
                    {ocrStatus && (ocrStatus.processing > 0 || ocrStatus.queue_depth > 0)
                      ? `识别队列 ${ocrStatus.processing + ocrStatus.queue_depth}`
                      : '一键批量 OCR'}
                  </span>
                </button>
              </div>
            </div>

            {/* OCR Index Progress & Active Filter Strip */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs text-slate-500">
              <div className="flex flex-wrap items-center gap-2">
                {ocrStatus ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                      <Sparkles className="h-3 w-3 text-indigo-500" />
                      OCR 已索引 {ocrStatus.indexed} / {ocrStatus.total} 张
                    </span>
                    {ocrStatus.pending + ocrStatus.filename_only + ocrStatus.failed > 0 && (
                      <span className="text-slate-400">
                        待识别 {ocrStatus.pending + ocrStatus.filename_only + ocrStatus.failed} 张
                      </span>
                    )}
                    {ocrStatus.vision_available ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                        视觉引擎：{ocrStatus.vision_model}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                        当前仅解析文件名（前往系统管理→AI助手开启视觉能力即可识图铭牌）
                      </span>
                    )}
                  </>
                ) : (
                  <span>支持按工业型号、SKU、品牌、箱贴文字精准检索图片</span>
                )}
              </div>

              {debouncedSearch && (
                <div className="flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 font-semibold text-sky-700">
                  <span>正在搜「{debouncedSearch}」· 找到 {total} 张</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('')
                      setDebouncedSearch('')
                      setImageSearchResult(null)
                      setPage(1)
                    }}
                    className="rounded-full p-0.5 hover:bg-sky-100"
                    aria-label="取消筛选"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            {ocrNotice && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-700">
                <span>{ocrNotice}</span>
                <button type="button" onClick={() => setOcrNotice('')} className="shrink-0 text-emerald-600 hover:text-emerald-800"><X className="h-3.5 w-3.5" /></button>
              </div>
            )}
            {ocrError && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
                <span>{ocrError}</span>
                <button type="button" onClick={() => setOcrError('')} className="shrink-0 text-rose-500 hover:text-rose-700"><X className="h-3.5 w-3.5" /></button>
              </div>
            )}

            {imageSearchResult && (
              <div className="mt-2.5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-indigo-900">
                      拍图识别结果{imageSearchResult.brand ? ` · 品牌：${imageSearchResult.brand}` : ''}
                      {imageSearchResult.summary ? `（${imageSearchResult.summary}）` : ''}
                    </div>
                    {imageSearchResult.recognized_skus.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-indigo-700">识别到型号（点选切换搜索）：</span>
                        {imageSearchResult.recognized_skus.map((sku) => (
                          <button
                            key={sku}
                            type="button"
                            onClick={() => {
                              setSearchInput(sku)
                              setDebouncedSearch(sku)
                              setPage(1)
                            }}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                              debouncedSearch === sku
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-100'
                            }`}
                          >
                            <Tag className="h-3 w-3" />
                            {sku}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-1 text-indigo-700">未检测到明确型号编码，已尝试按文字搜索。</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setImageSearchResult(null)}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-indigo-500 hover:bg-indigo-100"
                    aria-label="关闭拍图结果"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Phones: directory picker plus a sheet for the management actions. */}
          <div className="mb-2 flex items-center gap-2 md:hidden">
            <select
              value={selectedDirectoryId}
              onChange={(event) => {
                setSelectedDirectoryId(event.target.value)
                setPage(1)
                setDirectoryError('')
              }}
              className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-700 outline-none focus:border-sky-300"
              aria-label="图库目录"
            >
              <option value="">全部图片</option>
              {directories.map((directory) => (
                <option key={directory.id} value={directory.id}>
                  {directory.channel_id ? '频道 / ' : ''}{directory.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setDirectorySheetOpen(true)}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 active:bg-slate-50"
              title="目录管理"
              aria-label="目录管理"
            >
              <FolderCog className="h-5 w-5" />
            </button>
          </div>

          <div
            className={`${directorySheetOpen ? 'fixed inset-0 z-[90] flex items-end bg-slate-950/40' : 'hidden'} md:static md:z-auto md:mb-8 md:block md:bg-transparent`}
            onClick={() => setDirectorySheetOpen(false)}
          >
          <div
            className="grid w-full gap-3 rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-sm md:grid-cols-[220px_minmax(0,1fr)_140px_auto_auto] md:rounded-lg md:border md:border-slate-200 md:p-3"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between md:hidden">
              <div>
                <div className="text-base font-semibold text-slate-900">目录管理</div>
                <div className="mt-0.5 text-xs text-slate-500">当前：{selectedDirectory ? selectedDirectory.name : '全部图片'}</div>
              </div>
              <button type="button" onClick={() => setDirectorySheetOpen(false)} className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 active:bg-slate-100" aria-label="关闭"><X className="h-5 w-5" /></button>
            </div>
            <select
              value={selectedDirectoryId}
              onChange={(event) => {
                setSelectedDirectoryId(event.target.value)
                setPage(1)
                setDirectoryError('')
              }}
              className="hidden h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-sky-300 md:block"
            >
              <option value="">全部图片</option>
              {directories.map((directory) => (
                <option key={directory.id} value={directory.id}>
                  {directory.channel_id ? '频道 / ' : ''}{directory.name}
                  {directory.visibility === 'private' ? ' / 私有' : directory.visibility === 'public' ? ' / 全员' : ' / 频道成员'}
                </option>
              ))}
            </select>
            <input
              value={newDirectoryName}
              onChange={(event) => setNewDirectoryName(event.target.value)}
              placeholder="新建图库目录，例如：销售频道素材"
              className="h-11 min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-base outline-none focus:border-sky-300 md:h-10 md:text-sm"
            />
            <button
              type="button"
              onClick={() => void handleCreateDirectory()}
              disabled={!newDirectoryName.trim() || creatingDirectory}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 md:h-10"
            >
              <FolderPlus className="h-4 w-4" />
              新建目录
            </button>
            <button
              type="button"
              onClick={() => { if (selectedDirectory) { setDirectorySheetOpen(false); void openDirectoryAccess(selectedDirectory) } }}
              disabled={!selectedDirectory?.can_manage}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 md:h-10"
              title={selectedDirectory?.can_manage ? '管理当前目录权限' : '选择你可以管理的目录'}
            >
              <ShieldCheck className="h-4 w-4" />
              目录权限
            </button>
            {admin && (
              <button
                type="button"
                onClick={() => void handleDeleteDirectory()}
                disabled={!selectedDirectory || deletingDirectory}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-sm font-semibold text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 md:h-10"
                title={selectedDirectory ? '删除当前图库目录，图片会保留' : '请先选择要删除的目录'}
              >
                <Trash2 className="h-4 w-4" />
                {deletingDirectory ? '删除中...' : '删除目录'}
              </button>
            )}
            {directoryError && <div className="md:col-span-full rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{directoryError}</div>}
          </div>
          </div>

          {(images.length > 0 || selectedImageIds.length > 0) && (
            <div className={`${phoneSelecting ? 'fixed inset-x-0 bottom-[var(--mobile-tabbar-offset)] z-40 flex rounded-none border-x-0 border-b-0 shadow-[0_-6px_16px_rgba(15,23,42,0.08)]' : 'hidden'} flex-col gap-2 border border-slate-200 bg-white p-3 md:static md:z-auto md:mb-5 md:flex md:gap-3 md:rounded-lg md:border md:shadow-sm lg:flex-row lg:items-center lg:justify-between`}>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleCurrentPageSelection}
                  disabled={movablePageImageIds.length === 0 || movingImages}
                  className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition md:h-9 ${allMovablePageImagesSelected ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'} disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  <span className={`flex h-4 w-4 items-center justify-center rounded border ${allMovablePageImagesSelected ? 'border-sky-500 bg-sky-500 text-white' : 'border-slate-300'}`}>
                    {allMovablePageImagesSelected && <Check className="h-3 w-3" />}
                  </span>
                  {allMovablePageImagesSelected ? '取消本页' : '全选本页'}
                </button>
                <button
                  type="button"
                  onClick={() => void selectAllMovableImages()}
                  disabled={selectingAllImages || movingImages || total === 0}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 md:h-9"
                >
                  {selectingAllImages ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Images className="h-4 w-4" />}
                  {selectingAllImages ? '正在全选...' : selectedDirectory ? '全选当前目录' : '全选全部图片'}
                </button>
                <span className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${selectedImageIds.length > 0 ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-500'}`}>
                  已选 {selectedImageIds.length} 张
                </span>
              </div>

              <div className="flex min-w-0 items-center gap-2">
                <select
                  value={moveDirectoryId}
                  onChange={(event) => { setMoveDirectoryId(event.target.value); setMoveError(''); setMoveNotice('') }}
                  disabled={editableMoveDirectories.length === 0 || movingImages}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-sky-300 md:h-9 md:w-56 md:flex-none"
                  aria-label="选择图片目标目录"
                >
                  <option value="">选择目标目录</option>
                  {editableMoveDirectories.map((directory) => (
                    <option key={directory.id} value={directory.id}>{directory.channel_id ? '频道 / ' : ''}{directory.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleMoveImages()}
                  disabled={selectedImageIds.length === 0 || !moveDirectoryId || movingImages}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-40 md:h-9"
                >
                  {movingImages ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FolderInput className="h-4 w-4" />}
                  {movingImages ? '移动中...' : '移动图片'}
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedImageIds([]); setMoveDirectoryId(''); setMoveError(''); setMoveNotice('') }}
                  disabled={selectedImageIds.length === 0 || movingImages}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-400 transition hover:bg-slate-50 hover:text-slate-700 disabled:opacity-40 md:h-9 md:w-9"
                  title="清除图片选择"
                  aria-label="清除图片选择"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {moveError && <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{moveError}</div>}
          {moveNotice && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{moveNotice}</div>}

          {/* Grid */}
          {loading && images.length === 0 ? (
            <div className="flex min-h-[360px] flex-col items-center justify-center gap-2.5 rounded-xl border border-slate-200/80 bg-white text-sm text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <RefreshCw className="h-5 w-5 animate-spin text-[#2F567E]" />
              <span>正在加载图库素材...</span>
            </div>
          ) : images.length === 0 ? (
            <div className="flex min-h-[50dvh] items-center justify-center md:min-h-[400px]">
              <div className="max-w-md px-4 text-center">
                {debouncedSearch || ocrOnly ? (
                  <>
                    <ScanSearch className="mx-auto mb-3 h-14 w-14 text-slate-300" />
                    <h2 className="text-lg font-semibold text-slate-900">
                      {debouncedSearch ? `未找到匹配「${debouncedSearch}」的图片` : '暂无已完成 OCR 识别的图片'}
                    </h2>
                    <p className="mt-1.5 text-xs leading-5 text-slate-500">
                      如果历史照片还没有做过 OCR 识别，可点击下方按钮一键扫描图库铭牌与箱贴型号，几秒后即可搜到。
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSearchInput('')
                          setDebouncedSearch('')
                          setOcrOnly(false)
                          setImageSearchResult(null)
                          setPage(1)
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        清空搜索条件
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBatchOCR(false)}
                        disabled={batchIndexing}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        一键批量 OCR 识别
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <Images className="mx-auto mb-4 h-16 w-16 text-slate-300" />
                    <h2 className="text-xl font-semibold text-slate-900">
                      还没有图片
                    </h2>
                    <p className="mt-2 text-sm text-slate-500">
                      <span className="md:hidden">点右上角拍照，或从相册选择图片上传。</span>
                      <span className="hidden md:inline">点击右上角「上传图片」开始使用。</span>
                    </p>
                  </>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Phones get an edge-to-edge photo grid; the card details and
                  per-image actions live in the full-screen viewer instead. */}
              <div className="-mx-2 grid grid-cols-3 gap-0.5 sm:mx-0 sm:gap-2 md:grid-cols-4 md:gap-4 lg:grid-cols-5">
                {images.map((img) => {
                  const displaySKUs = mergeImageSKUs(img)
                  return (
                  <div
                    key={img.id}
                    {...imageLongPress.bind(img)}
                    onContextMenu={(event) => { if (isPhone) event.preventDefault() }}
                    className={`group relative overflow-hidden bg-white transition [-webkit-touch-callout:none] md:rounded-lg md:border md:shadow-sm md:hover:shadow-md ${selectedImageIdSet.has(img.id) ? 'md:border-sky-400 md:ring-2 md:ring-sky-100' : 'md:border-slate-200/80 md:hover:border-sky-200'}`}
                  >
                    {img.can_manage ? (
                      <button type="button" onClick={() => toggleImageSelection(img)} className={`absolute left-1.5 top-1.5 z-10 h-7 w-7 items-center justify-center rounded-full border shadow-sm transition md:left-2 md:top-2 md:inline-flex md:h-8 md:w-8 md:rounded-lg ${phoneSelecting ? 'pointer-events-none inline-flex' : 'hidden'} ${selectedImageIdSet.has(img.id) ? 'border-sky-500 bg-sky-500 text-white' : 'border-white/80 bg-white/95 text-slate-400 hover:text-sky-600'}`} title={selectedImageIdSet.has(img.id) ? '取消选择图片' : '选择图片'} aria-label={`${selectedImageIdSet.has(img.id) ? '取消选择' : '选择'} ${img.filename}`}>
                        {selectedImageIdSet.has(img.id) && <Check className="h-4 w-4" />}
                      </button>
                    ) : (
                      <span className={`absolute left-1.5 top-1.5 z-10 h-7 w-7 items-center justify-center rounded-full bg-white/95 text-slate-400 shadow-sm md:left-2 md:top-2 md:inline-flex md:h-8 md:w-8 md:rounded-lg ${phoneSelecting ? 'inline-flex' : 'hidden'}`} title="仅可查看，不能移动"><LockKeyhole className="h-3.5 w-3.5" /></span>
                    )}
                    {img.can_manage && <button type="button" onClick={(event) => openRename(img, event)} className="absolute right-2 top-2 z-10 hidden h-8 w-8 items-center justify-center rounded-lg bg-white/95 text-slate-600 shadow-sm transition hover:text-sky-600 md:inline-flex" title="重命名图片">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>}
                    <button
                      type="button"
                      onClick={() => {
                        if (phoneSelecting) {
                          toggleImageSelection(img)
                          return
                        }
                        setPreview(img)
                        setTransformError('')
                      }}
                      className="relative block aspect-square w-full select-none overflow-hidden bg-slate-100 text-left"
                      title="查看图片"
                    >
                      <img
                        src={img.thumbnail_url || imageThumbnailUrl(img.url, 320)}
                        alt={img.filename}
                        draggable={false}
                        className={`h-full w-full object-cover transition [-webkit-touch-callout:none] md:group-hover:scale-105 ${phoneSelecting && selectedImageIdSet.has(img.id) ? 'scale-90 rounded-lg opacity-80' : ''}`}
                        loading="lazy"
                      />
                      {/* Mobile & quick visual SKU chip overlay */}
                      {displaySKUs.length > 0 && (
                        <span className="pointer-events-none absolute inset-x-1 bottom-1 truncate rounded bg-slate-900/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-xs md:hidden">
                          {displaySKUs[0].sku}{displaySKUs.length > 1 ? ` +${displaySKUs.length - 1}` : ''}
                        </span>
                      )}
                    </button>
                    <div className="hidden p-2 sm:p-3 md:block">
                      <p className="truncate text-xs font-semibold text-slate-800" title={img.filename}>{img.filename}</p>
                      {displaySKUs.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {displaySKUs.slice(0, 2).map(({ sku, fromOrder }) => (
                            <button
                              key={sku}
                              type="button"
                              onClick={() => {
                                setSearchInput(sku)
                                setDebouncedSearch(sku)
                                setPage(1)
                              }}
                              className={`inline-flex max-w-full items-center gap-1 truncate rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                                skuMatchesSearch(sku, debouncedSearch)
                                  ? 'border-emerald-400 bg-emerald-100 text-emerald-900'
                                  : fromOrder
                                    ? 'border-emerald-200/90 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-100'
                                    : 'border-indigo-200/80 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100'
                              }`}
                              title={fromOrder ? `订单关联型号（点击搜同型号）：${sku}` : `OCR 型号（点击搜同型号）：${sku}`}
                            >
                              {fromOrder && <Tag className="h-2.5 w-2.5 shrink-0" />}
                              <span className="truncate">{sku}</span>
                            </button>
                          ))}
                          {displaySKUs.length > 2 && (
                            <button
                              type="button"
                              onClick={() => openOCRInspector(img)}
                              className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
                            >
                              +{displaySKUs.length - 2}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${ocrStatusBadge(img.ocr_status).cls}`}>
                            {ocrStatusBadge(img.ocr_status).label}
                          </span>
                          {img.ocr_brand && (
                            <span className="truncate text-[10px] font-medium text-slate-500">{img.ocr_brand}</span>
                          )}
                        </div>
                      )}
                      {img.linked_order_nos && img.linked_order_nos.length > 0 && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {img.linked_order_nos.slice(0, 2).map((orderNo) => (
                            <a
                              key={orderNo}
                              href={`/trade?view=orders&search=${encodeURIComponent(orderNo)}`}
                              className="inline-flex max-w-full items-center gap-0.5 truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 transition hover:bg-sky-50 hover:text-sky-700"
                              title={`查看关联业务单 ${orderNo}`}
                            >
                              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                              <span className="truncate">{orderNo}</span>
                            </a>
                          ))}
                        </div>
                      )}
                      <p className="mt-1 truncate text-[11px] text-slate-500">上传者：{img.uploader_name || `用户 #${img.uploader_id}`}</p>
                      <span className="mt-1 block text-[10px] text-slate-400">{formatSize(img.size)}</span>
                      <div className={`mt-2 grid gap-1 ${admin ? 'grid-cols-5' : 'grid-cols-4'}`}>
                        <button type="button" onClick={() => { setPreview(img); setTransformError('') }} className="flex h-8 w-full items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-sky-200 hover:bg-sky-50 hover:text-sky-600" title="查看大图" aria-label={`查看 ${img.filename}`}><ZoomIn className="h-3.5 w-3.5" /></button>
                        <button type="button" onClick={() => openOCRInspector(img)} className={`flex h-8 w-full items-center justify-center rounded-lg border transition ${displaySKUs.length ? 'border-indigo-200 bg-indigo-50/70 text-indigo-600 hover:bg-indigo-100' : 'border-slate-200 text-slate-500 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600'}`} title="OCR 识别型号与详情" aria-label={`OCR 详情 ${img.filename}`}><ScanText className="h-3.5 w-3.5" /></button>
                        <a href={downloadURL(img)} download={img.filename} className="flex h-8 w-full items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-600" title="下载原图" aria-label={`下载原图 ${img.filename}`}><Download className="h-3.5 w-3.5" /></a>
                        <button type="button" onClick={() => setWhatsAppResource({ attachmentId: img.id, title: img.filename, defaultContent: img.filename })} className="flex h-8 w-full items-center justify-center rounded-lg border border-emerald-200 text-emerald-600 transition hover:bg-emerald-50" title="发送到 WhatsApp" aria-label={`发送 ${img.filename} 到 WhatsApp`}><MessageCircle className="h-3.5 w-3.5" /></button>
                        {admin && <button type="button" onClick={() => handleDelete(img.id)} disabled={deleting === img.id} className="flex h-8 w-full items-center justify-center rounded-lg border border-rose-200 text-rose-500 transition hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50" title="删除图片" aria-label={`删除 ${img.filename}`}><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                    </div>
                  </div>
                  )
                })}
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="mt-4 flex items-center justify-center gap-2 md:mt-8">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 transition hover:bg-white disabled:opacity-40"
                  >
                    上一页
                  </button>
                  <span className="px-3 text-sm text-slate-500">
                    {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page >= totalPages}
                    className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 transition hover:bg-white disabled:opacity-40"
                  >
                    下一页
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {accessDirectory && (
          <div data-movable-dialog className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccessDirectory(null) }}>
            <div className="flex max-h-[92dvh] sm:max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-xl bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4 sm:px-5">
                <div className="min-w-0">
                  <div className="truncate text-base font-semibold text-slate-900">目录权限 · {accessDirectory.name}</div>
                  <div className="mt-1 text-xs text-slate-400">管理员或目录所有者可以配置可见范围和编辑人员</div>
                </div>
                <button type="button" onClick={() => setAccessDirectory(null)} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100" title="关闭"><X className="h-4 w-4" /></button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
                {loadingAccess ? (
                  <div className="flex h-64 items-center justify-center text-sm text-slate-400">正在加载权限...</div>
                ) : directoryAccess ? (
                  <div className="space-y-5">
                    <section>
                      <div className="mb-2 text-sm font-semibold text-slate-800">默认可见范围</div>
                      <div className={`grid gap-2 rounded-lg bg-slate-100 p-1 ${accessDirectory.channel_id ? 'grid-cols-3' : 'grid-cols-2'}`}>
                        <button type="button" onClick={() => setDirectoryAccess((current) => current ? { ...current, visibility: 'private' } : current)} className={`flex min-h-10 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium transition ${directoryAccess.visibility === 'private' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}><LockKeyhole className="h-4 w-4" />仅指定人员</button>
                        {accessDirectory.channel_id && <button type="button" onClick={() => setDirectoryAccess((current) => current ? { ...current, visibility: 'channel' } : current)} className={`flex min-h-10 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium transition ${directoryAccess.visibility === 'channel' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}><UsersRound className="h-4 w-4" />频道成员</button>}
                        <button type="button" onClick={() => setDirectoryAccess((current) => current ? { ...current, visibility: 'public' } : current)} className={`flex min-h-10 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium transition ${directoryAccess.visibility === 'public' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}><Globe2 className="h-4 w-4" />全部员工</button>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-slate-400">指定人员权限优先；“可编辑”人员同时拥有查看、上传、保存和重命名权限。</p>
                    </section>

                    <section>
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <div className="text-sm font-semibold text-slate-800">指定员工权限</div>
                        <span className="text-xs text-slate-400">{directoryAccess.view_user_ids.length + directoryAccess.edit_user_ids.length} 人已授权</span>
                      </div>
                      <label className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-500 focus-within:border-sky-300 focus-within:bg-white">
                        <Search className="h-4 w-4 shrink-0" />
                        <input value={accessUserSearch} onChange={(event) => setAccessUserSearch(event.target.value)} placeholder="搜索员工姓名或邮箱" className="min-w-0 flex-1 bg-transparent outline-none" />
                      </label>
                      <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-slate-200">
                        {filteredAccessUsers.length === 0 ? (
                          <div className="p-8 text-center text-sm text-slate-400">没有匹配的员工</div>
                        ) : filteredAccessUsers.map((user) => {
                          const level = directoryAccess.edit_user_ids.includes(user.id)
                            ? 'edit'
                            : directoryAccess.view_user_ids.includes(user.id) ? 'view' : 'none'
                          return (
                            <div key={user.id} className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-b-0">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-xs font-semibold text-slate-600">{user.avatar ? <img src={user.avatar} alt="" className="h-full w-full object-cover" /> : user.username.slice(0, 2).toUpperCase()}</div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-medium text-slate-800">{formatUserDisplayName(user.username)}</div>
                                <div className="truncate text-xs text-slate-400">{user.email}</div>
                              </div>
                              <select value={level} onChange={(event) => updateDirectoryUserAccess(user.id, event.target.value as 'none' | 'view' | 'edit')} className="h-9 shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-600 outline-none focus:border-sky-300">
                                <option value="none">不授权</option>
                                <option value="view">可查看</option>
                                <option value="edit">可编辑</option>
                              </select>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  </div>
                ) : (
                  <div className="flex h-64 items-center justify-center text-sm text-rose-600">{accessError || '无法加载目录权限'}</div>
                )}
                {accessError && directoryAccess && <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{accessError}</div>}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/60 px-4 py-3 sm:px-5">
                <button type="button" onClick={() => setAccessDirectory(null)} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-50">取消</button>
                <button type="button" onClick={() => void saveDirectoryAccess()} disabled={!directoryAccess || savingAccess} className="h-9 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50">{savingAccess ? '保存中...' : '保存权限'}</button>
              </div>
            </div>
          </div>
        )}

        {/* Preview Modal */}
        {preview && (
          <FilePreviewModal
            items={previewItems}
            index={previewIndex >= 0 ? previewIndex : 0}
            onIndexChange={(next) => {
              if (transformingImage || previewIndex < 0) return
              const target = images[next]
              if (target) {
                setPreview(target)
                setTransformError('')
              }
            }}
            onClose={closePreview}
            dimmed={Boolean(transformingImage)}
            errorMessage={transformError || undefined}
            showDownload={false}
            zIndexClass="z-[100]"
            active={!ocrInspect && !renaming}
            footer={
              <>
                {preview.can_manage && (
                  <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 p-1">
                    <button type="button" onClick={() => void handleTransformImage('rotate-left')} disabled={Boolean(transformingImage)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-40" title="向左旋转并保存" aria-label="向左旋转并保存"><RotateCcw className="h-4 w-4" /></button>
                    <button type="button" onClick={() => void handleTransformImage('rotate-right')} disabled={Boolean(transformingImage)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-40" title="向右旋转并保存" aria-label="向右旋转并保存"><RotateCw className="h-4 w-4" /></button>
                    <button type="button" onClick={() => void handleTransformImage('flip-horizontal')} disabled={Boolean(transformingImage)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-40" title="水平翻转并保存" aria-label="水平翻转并保存"><FlipHorizontal2 className="h-4 w-4" /></button>
                    <button type="button" onClick={() => void handleTransformImage('flip-vertical')} disabled={Boolean(transformingImage)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-40" title="垂直翻转并保存" aria-label="垂直翻转并保存"><FlipVertical2 className="h-4 w-4" /></button>
                  </div>
                )}
                {transformingImage && <span className="inline-flex h-9 items-center gap-2 px-2 text-xs text-white/75"><RefreshCw className="h-3.5 w-3.5 animate-spin" />{imageTransformLabel(transformingImage)}并保存中...</span>}
                {/* Per-image actions that the phone grid no longer shows on each tile. */}
                <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 p-1 md:hidden">
                  {preview.can_manage && <button type="button" onClick={() => openRename(preview)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/80" title="重命名图片" aria-label="重命名图片"><Pencil className="h-4 w-4" /></button>}
                  <button type="button" onClick={() => { const image = preview; closePreview(); setWhatsAppResource({ attachmentId: image.id, title: image.filename, defaultContent: image.filename }) }} disabled={Boolean(transformingImage)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-300 disabled:opacity-40" title="发送到 WhatsApp" aria-label="发送到 WhatsApp"><MessageCircle className="h-4 w-4" /></button>
                  {admin && <button type="button" onClick={() => { const image = preview; closePreview(); void handleDelete(image.id) }} disabled={Boolean(transformingImage) || deleting === preview.id} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-300 disabled:opacity-40" title="删除图片" aria-label="删除图片"><Trash2 className="h-4 w-4" /></button>}
                </div>
                <button
                  type="button"
                  onClick={() => openOCRInspector(preview)}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3 text-sm font-semibold text-white transition hover:bg-indigo-600 md:h-9"
                  title="查看或识别图片中的工业型号与 OCR 文字"
                >
                  <ScanText className="h-4 w-4" />
                  <span>{preview.ocr_skus?.length ? `型号 (${preview.ocr_skus.length})` : 'OCR 识型号'}</span>
                </button>
                <a href={downloadURL(preview)} download={preview.filename} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-white px-3 text-sm font-semibold text-slate-800 transition hover:bg-slate-100 md:h-9"><Download className="h-4 w-4" /><span className="max-[380px]:hidden">下载图片</span></a>
              </>
            }
          />
        )}

        {/* Advanced OCR Inspector & Manual SKU Editor Modal */}
        {ocrInspect && (
          <div
            data-movable-dialog
            className="fixed inset-0 z-[130] flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4"
            onMouseDown={(event) => { if (event.target === event.currentTarget) setOcrInspect(null) }}
          >
            <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:max-h-[88vh] sm:rounded-xl sm:pb-0">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <ScanText className="h-4 w-4 shrink-0 text-indigo-600" />
                    <span className="truncate text-base font-semibold text-slate-900">OCR 型号识别详情</span>
                    <span className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${ocrStatusBadge(ocrInspect.ocr_status).cls}`}>
                      {ocrStatusBadge(ocrInspect.ocr_status).label}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-slate-400">{ocrInspect.filename}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setOcrInspect(null)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
                <div className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-2.5">
                  <img
                    src={ocrInspect.thumbnail_url || imageThumbnailUrl(ocrInspect.url, 320)}
                    alt={ocrInspect.filename}
                    className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    {ocrInspect.ocr_brand && (
                      <div className="text-xs font-semibold text-slate-700">品牌：{ocrInspect.ocr_brand}</div>
                    )}
                    <div className="text-xs text-slate-600">
                      {ocrInspect.ocr_summary || '点击下方按钮执行 AI 视觉高精度识别，提取铭牌型号、品牌与箱贴文字。'}
                    </div>
                    {ocrInspect.ocr_model && (
                      <div className="text-[11px] text-slate-400">识别引擎：{ocrInspect.ocr_model}</div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRecognizeSingleOCR(ocrInspect)}
                    disabled={recognizingId === ocrInspect.id}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50"
                  >
                    {recognizingId === ocrInspect.id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {recognizingId === ocrInspect.id ? 'AI 识别中…' : 'AI 高精度重新识别'}
                  </button>
                  {ocrInspect.can_manage && (
                    <button
                      type="button"
                      onClick={() => setEditingOCR((v) => !v)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {editingOCR ? '取消编辑' : '手动补充 / 校对型号'}
                    </button>
                  )}
                </div>

                {ocrError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{ocrError}</div>
                )}

                {!editingOCR ? (
                  <>
                    <div>
                      <div className="mb-2 text-xs font-semibold text-slate-700">
                        提取到的工业型号 / SKU（{ocrInspect.ocr_skus?.length || 0} 个）
                      </div>
                      {ocrInspect.ocr_skus && ocrInspect.ocr_skus.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {ocrInspect.ocr_skus.map((sku) => (
                            <div
                              key={sku}
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2 py-1"
                            >
                              <span className="font-mono text-xs font-bold text-indigo-800">{sku}</span>
                              <button
                                type="button"
                                onClick={() => void copyTextToken(sku)}
                                className="inline-flex h-5 w-5 items-center justify-center rounded text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800"
                                title="复制型号"
                              >
                                {copiedToken === sku ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOcrInspect(null)
                                  setPreview(null)
                                  setSearchInput(sku)
                                  setDebouncedSearch(sku)
                                  setPage(1)
                                }}
                                className="inline-flex h-5 w-5 items-center justify-center rounded text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800"
                                title="在图库搜此型号"
                              >
                                <Search className="h-3 w-3" />
                              </button>
                              <a
                                href={`/trade?view=orders&search=${encodeURIComponent(sku)}`}
                                className="inline-flex h-5 w-5 items-center justify-center rounded text-emerald-600 hover:bg-emerald-100"
                                title="去外贸订单搜此型号"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">
                          暂未提取到明确型号，可点击上方「AI 高精度重新识别」或手动补充型号。
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">OCR 识别全文</span>
                        {ocrInspect.ocr_text && (
                          <button
                            type="button"
                            onClick={() => void copyTextToken(ocrInspect.ocr_text || '')}
                            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
                          >
                            {copiedToken === ocrInspect.ocr_text ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copiedToken === ocrInspect.ocr_text ? '已复制' : '复制全文'}
                          </button>
                        )}
                      </div>
                      <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-700">
                        {ocrInspect.ocr_text || '暂无识别文本'}
                      </pre>
                    </div>
                  </>
                ) : (
                  <div className="space-y-3">
                    <label className="block">
                      <span className="mb-1 block text-xs font-semibold text-slate-700">产品型号 / SKU（多个请用逗号或换行分隔）</span>
                      <textarea
                        rows={2}
                        value={editSKUsText}
                        onChange={(e) => setEditSKUsText(e.target.value)}
                        placeholder="例如：6SL3120-1TE22-4AC0, A660-2005-T506#L14R03, DSQC679"
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-indigo-400"
                      />
                    </label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-slate-700">品牌</span>
                        <input
                          value={editBrand}
                          onChange={(e) => setEditBrand(e.target.value)}
                          placeholder="如：SIEMENS / FANUC / ABB"
                          className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-indigo-400"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-slate-700">简短描述</span>
                        <input
                          value={editSummary}
                          onChange={(e) => setEditSummary(e.target.value)}
                          placeholder="如：伺服驱动模块铭牌实拍"
                          className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-indigo-400"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="mb-1 block text-xs font-semibold text-slate-700">OCR 原文备注</span>
                      <textarea
                        rows={4}
                        value={editOCRText}
                        onChange={(e) => setEditOCRText(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-indigo-400"
                      />
                    </label>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingOCR(false)}
                        className="h-9 rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveManualOCR()}
                        disabled={savingOCR}
                        className="h-9 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50"
                      >
                        {savingOCR ? '保存中…' : '保存并立即生效'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {renaming && (
          <div data-movable-dialog className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setRenaming(null) }}>
            <div className="w-full max-w-md rounded-t-2xl sm:rounded-xl bg-white shadow-2xl max-h-[92dvh] overflow-y-auto sm:max-h-none sm:overflow-visible pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-slate-900">重命名图片</div>
                  <div className="mt-1 text-xs text-slate-400">图库和频道消息中的文件名会同步更新</div>
                </div>
                <button type="button" onClick={() => setRenaming(null)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>
              <div className="p-5">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">图片名称</span>
                  <input autoFocus value={renameValue} onChange={(event) => setRenameValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void handleRename() }} className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12" />
                </label>
                {mergeImageSKUs(renaming).length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const skus = mergeImageSKUs(renaming).map((item) => item.sku)
                      setRenameValue(buildSkuRenamedFilename(skus, renaming.filename))
                    }}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                  >
                    <Tag className="h-3.5 w-3.5" />
                    填入关联型号 + 随机后缀（{mergeImageSKUs(renaming)[0].sku}）
                  </button>
                )}
                <div className="mt-2 text-xs text-slate-400">不填写扩展名时会保留原图片扩展名。</div>
                {renameError && <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{renameError}</div>}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50/60 px-5 py-3">
                <button type="button" onClick={() => setRenaming(null)} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-50">取消</button>
                <button type="button" onClick={() => void handleRename()} disabled={savingRename || !renameValue.trim()} className="h-9 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50">{savingRename ? '保存中...' : '保存名称'}</button>
              </div>
            </div>
          </div>
        )}
      </main>
        <WhatsAppSendDialog open={Boolean(whatsAppResource)} resource={whatsAppResource} onClose={() => setWhatsAppResource(null)} />
      </AuthGuard>
  )
}
