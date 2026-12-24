'use client'

import {
  BellRing,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  PencilLine,
  RefreshCw,
  Rocket,
  ShieldAlert,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdminShell } from '@/components/admin/AdminShell'
import { ensureOk, errorText, formatDateTime } from '@/components/admin/adminApi'
import { useConfirm, useToast } from '@/components/admin/feedback'
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  IconButton,
  Modal,
  Notice,
  SectionCard,
  StatGrid,
  StatusBadge,
  SwitchField,
  TextInput,
  type DataColumn,
} from '@/components/admin/ui'
import api, { resolveApiPath } from '@/lib/api'
import { getActAsUser } from '@/lib/auth'
import {
  REQUIRED_ERROR_RING_CLASS,
  REQUIRED_MISSING_RING_CLASS,
  focusFirstInvalidAfterRender,
  requiredFieldDataAttrs,
} from '@/lib/formValidation'
import type { HelpContent } from '@/components/admin/HelpPanel'

interface AppRelease {
  id: number
  platform: string
  channel: string
  version_name: string
  version_code: number
  min_version_code: number
  force_update: boolean
  title: string
  release_notes: string
  file_name: string
  file_size: number
  sha256: string
  download_count: number
  is_active: boolean
  published_by?: number
  published_by_name?: string
  published_at: string
  created_at: string
  updated_at: string
  download_url: string
}

const CHUNK_SIZE_BYTES = 2 * 1024 * 1024 // 2 MB chunks — fast parallel WAN upload through any reverse proxy
const UPLOAD_CONCURRENCY = 3 // 3 concurrent upload streams saturate WAN uplink cleanly
const CHUNK_MAX_RETRIES = 3

const appReleasesHelp: HelpContent = {
  intro: '将编译好的 Flutter Android APK 或 ZIP 更新包上传至本系统后，所有员工的 YaERP 手机端都会直接通过当前 ERP 域名识别最新版本、收到系统更新通知并在 App 内一键下载自动解压安装。',
  sections: [
    {
      title: '发布流程',
      items: [
        '点击「发布新版本」，拖入或选择编译后的 .zip（内含 .apk，推荐，体积减半）或 .apk 文件，系统会自动识别版本号与版本码。',
        '大文件采用 2 MB × 3 并发分片流式上传并支持断片自动重试，实时显示上传速率与进度，不卡顿、不受反向代理单次请求体限制。',
        '勾选「发布后立即推送更新」后，所有在线手机将通过 WebSocket 秒级弹出更新提醒通知。',
      ],
    },
    {
      title: '版本码规则与强制更新',
      items: [
        'Android 客户端通过 version_code（正整数，例如 2.2.0 对应 220）判断是否有新版本：只有服务器上的 version_code 大于手机当前安装版本码时才会提示更新。',
        '开启「强制更新」或设置「最低兼容版本码」后，低于该版本的员工手机将无法跳过升级弹窗，适合包含关键修复的版本。',
        '可将「最新安装包直链」发给新同事，在手机浏览器中打开即可直接下载最新 APK。',
      ],
    },
  ],
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function parseVersionFromFilename(filename: string): { versionName: string; versionCode: number | null } | null {
  const match = filename.match(/(\d+)\.(\d+)\.(\d+)(?:\+(\d+))?/)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  const explicitCode = match[4] ? Number(match[4]) : null
  const versionName = `${major}.${minor}.${patch}`
  // Only trust an explicit +versionCode suffix from the filename; otherwise let the
  // backend extract the authoritative android:versionCode directly from AndroidManifest.xml.
  const versionCode = explicitCode && explicitCode > 0 ? explicitCode : null
  return { versionName, versionCode }
}

export default function AdminAppReleasesPage() {
  const toast = useToast()
  const confirm = useConfirm()

  const [releases, setReleases] = useState<AppRelease[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [origin, setOrigin] = useState('')

  // Publish modal state
  const [publishOpen, setPublishOpen] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [versionName, setVersionName] = useState('')
  const [versionCode, setVersionCode] = useState('')
  const [minVersionCode, setMinVersionCode] = useState('0')
  const [title, setTitle] = useState('')
  const [releaseNotes, setReleaseNotes] = useState('')
  const [forceUpdate, setForceUpdate] = useState(false)
  const [pushNotify, setPushNotify] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [uploadStage, setUploadStage] = useState('')
  const [uploadPercent, setUploadPercent] = useState(0)
  const [publishError, setPublishError] = useState('')
  const [publishFieldErrors, setPublishFieldErrors] = useState<{ file?: string; versionCode?: string }>({})
  const publishFormRef = useRef<HTMLDivElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const activeUploadIdRef = useRef<string | null>(null)
  const publishLockRef = useRef(false)
  const saveEditLockRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Edit modal state
  const [editing, setEditing] = useState<AppRelease | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editMinCode, setEditMinCode] = useState('0')
  const [editForce, setEditForce] = useState(false)
  const [editActive, setEditActive] = useState(true)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState('')

  const [pushingId, setPushingId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin)
    }
  }, [])

  const loadReleases = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const res = await api.get<AppRelease[]>('/admin/app-releases?platform=android&limit=50')
      ensureOk(res, '加载客户端版本列表失败')
      setReleases(Array.isArray(res.data) ? res.data : [])
    } catch (err) {
      setLoadError(errorText(err, '加载客户端版本列表失败'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadReleases()
  }, [loadReleases])

  const latestActive = useMemo(
    () => releases.find((item) => item.is_active) || null,
    [releases],
  )

  const stats = useMemo(() => {
    const activeCount = releases.filter((item) => item.is_active).length
    const totalDownloads = releases.reduce((sum, item) => sum + (item.download_count || 0), 0)
    return {
      total: releases.length,
      active: activeCount,
      totalDownloads,
    }
  }, [releases])

  const latestDownloadLink = useMemo(() => {
    const path = resolveApiPath('/api/app/releases/latest/download?platform=android&channel=stable')
    return origin ? `${origin}${path}` : path
  }, [origin])

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`已复制${label}`)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  /* ---------------- Publish / Chunked Upload ---------------- */

  const openPublishModal = () => {
    setSelectedFile(null)
    setVersionName('')
    setVersionCode('')
    setMinVersionCode('0')
    setTitle('')
    setReleaseNotes('')
    setForceUpdate(false)
    setPushNotify(true)
    setUploadPercent(0)
    setUploadStage('')
    setPublishError('')
    setPublishFieldErrors({})
    setPublishOpen(true)
  }

  const handleFilePicked = (file: File | null) => {
    if (!file) return
    const lower = file.name.toLowerCase()
    if (!lower.endsWith('.apk') && !lower.endsWith('.zip')) {
      setPublishError('仅支持上传 .zip 压缩包（内含 .apk，客户端自动解压安装）或 .apk 安装包')
      return
    }
    if (file.size <= 0) {
      setPublishError('所选安装包为空文件（0 字节），请重新选择有效的安装包')
      return
    }
    if (file.size > 300 * 1024 * 1024) {
      setPublishError('安装包超过 300 MB 大小上限，请检查文件后再上传')
      return
    }
    setPublishError('')
    setPublishFieldErrors((prev) => ({ ...prev, file: undefined }))
    setSelectedFile(file)
    const parsed = parseVersionFromFilename(file.name)
    if (parsed) {
      setVersionName(parsed.versionName)
      setVersionCode(parsed.versionCode ? String(parsed.versionCode) : '')
      setTitle((prev) =>
        !prev.trim() || /^YaERP\s+[\w.+-]+\s+移动端更新$/.test(prev.trim())
          ? `YaERP ${parsed.versionName} 移动端更新`
          : prev,
      )
    }
  }

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      const uid = activeUploadIdRef.current
      if (uid) {
        activeUploadIdRef.current = null
        void api.delete(`/admin/app-releases/uploads/${uid}`).catch(() => {})
      }
    }
  }, [])

  const cancelUpload = async () => {
    abortRef.current?.abort()
    const uploadId = activeUploadIdRef.current
    if (uploadId) {
      activeUploadIdRef.current = null
      await api.delete(`/admin/app-releases/uploads/${uploadId}`).catch(() => {})
    }
    setUploading(false)
    setUploadStage('')
    setUploadPercent(0)
  }

  const handlePublish = async () => {
    if (publishLockRef.current || uploading) return
    const nextFieldErrors: { file?: string; versionCode?: string } = {}
    if (!selectedFile) {
      nextFieldErrors.file = '请先选择编译好的 .zip 压缩包或 .apk 安装包文件'
    }
    const cleanVersion = versionName.trim()
    const codeRaw = versionCode.trim()
    const codeNum = codeRaw ? Number.parseInt(codeRaw, 10) : 0
    const minCodeNum = Number.parseInt(minVersionCode.trim() || '0', 10) || 0
    if (codeRaw && (!Number.isFinite(codeNum) || codeNum <= 0)) {
      nextFieldErrors.versionCode = '内部版本码必须为正整数，或留空自动识别'
    }
    if (nextFieldErrors.file || nextFieldErrors.versionCode) {
      setPublishFieldErrors(nextFieldErrors)
      setPublishError(nextFieldErrors.file || nextFieldErrors.versionCode || '请检查标红字段')
      focusFirstInvalidAfterRender(() => publishFormRef.current)
      return
    }
    if (!selectedFile) return
    setPublishFieldErrors({})

    const totalChunks = Math.max(1, Math.ceil(selectedFile.size / CHUNK_SIZE_BYTES))
    const controller = new AbortController()
    abortRef.current = controller
    publishLockRef.current = true

    setUploading(true)
    setPublishError('')
    setUploadPercent(1)
    setUploadStage('初始化分片上传会话…')

    let uploadId = ''
    try {
      const initRes = await api.post<{ upload_id: string; chunk_size: number }>(
        '/admin/app-releases/uploads/init',
        {
          file_name: selectedFile.name,
          file_size: selectedFile.size,
          total_chunks: totalChunks,
        },
      )
      ensureOk(initRes, '初始化上传会话失败')
      uploadId = initRes.data?.upload_id || ''
      if (!uploadId) {
        throw new Error('服务端未返回上传会话 ID')
      }
      activeUploadIdRef.current = uploadId

      const chunkLoaded = new Array<number>(totalChunks).fill(0)
      const startedAt = Date.now()
      let lastUiUpdateAt = 0

      const updateProgressUi = (force = false) => {
        const now = Date.now()
        if (!force && now - lastUiUpdateAt < 180) return
        lastUiUpdateAt = now
        const loadedTotal = chunkLoaded.reduce((acc, v) => acc + v, 0)
        const elapsedSec = Math.max(0.25, (now - startedAt) / 1000)
        const speedBytesPerSec = loadedTotal / elapsedSec
        const remainingBytes = Math.max(0, selectedFile.size - loadedTotal)
        const etaSec = speedBytesPerSec > 1024 ? Math.ceil(remainingBytes / speedBytesPerSec) : 0
        const pct = Math.min(92, Math.max(2, Math.round((loadedTotal / selectedFile.size) * 90)))
        setUploadPercent(pct)
        setUploadStage(
          `并发加速上传中（${formatBytes(loadedTotal)} / ${formatBytes(selectedFile.size)} · ${formatBytes(speedBytesPerSec)}/s${etaSec > 0 ? ` · 约 ${etaSec}s` : ''}）`,
        )
      }

      const uploadSinglePart = (idx: number, blob: Blob): Promise<void> =>
        new Promise((resolve, reject) => {
          if (controller.signal.aborted) {
            reject(new Error('已取消上传'))
            return
          }
          const xhr = new XMLHttpRequest()
          const partUrl = resolveApiPath(`/api/admin/app-releases/uploads/${uploadId}/part?index=${idx}`)
          const onAbort = () => xhr.abort()
          controller.signal.addEventListener('abort', onAbort, { once: true })

          xhr.open('PUT', partUrl, true)
          xhr.setRequestHeader('Content-Type', 'application/octet-stream')
          const currentToken =
            typeof window !== 'undefined' ? window.localStorage.getItem('access_token') : null
          if (currentToken) {
            xhr.setRequestHeader('Authorization', `Bearer ${currentToken}`)
          }
          const actAs = getActAsUser()
          if (actAs?.id) {
            xhr.setRequestHeader('X-Act-As-User-Id', String(actAs.id))
          }
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable) {
              chunkLoaded[idx] = Math.min(blob.size, ev.loaded)
              updateProgressUi(false)
            }
          }
          xhr.onload = () => {
            controller.signal.removeEventListener('abort', onAbort)
            let json: { code?: number; message?: string } | null = null
            try {
              json = JSON.parse(xhr.responseText || '{}') as { code?: number; message?: string }
            } catch {
              json = null
            }
            if (xhr.status >= 200 && xhr.status < 300 && (!json || json.code === 0)) {
              chunkLoaded[idx] = blob.size
              updateProgressUi(true)
              resolve()
            } else {
              const err = new Error(json?.message || `分片 ${idx + 1} 上传失败 (HTTP ${xhr.status})`) as Error & { status?: number }
              err.status = xhr.status
              reject(err)
            }
          }
          xhr.onerror = () => {
            controller.signal.removeEventListener('abort', onAbort)
            reject(new Error(`分片 ${idx + 1} 网络连接中断`))
          }
          xhr.onabort = () => {
            controller.signal.removeEventListener('abort', onAbort)
            reject(new Error('已取消上传'))
          }
          xhr.send(blob)
        })

      let nextIdx = 0
      const workerCount = Math.min(UPLOAD_CONCURRENCY, totalChunks)
      const workers = Array.from({ length: workerCount }, async () => {
        while (true) {
          if (controller.signal.aborted) throw new Error('已取消上传')
          const idx = nextIdx++
          if (idx >= totalChunks) return
          const start = idx * CHUNK_SIZE_BYTES
          const end = Math.min(selectedFile.size, start + CHUNK_SIZE_BYTES)
          const blob = selectedFile.slice(start, end)
          let attempt = 0
          while (true) {
            try {
              await uploadSinglePart(idx, blob)
              break
            } catch (err) {
              if (controller.signal.aborted || attempt >= CHUNK_MAX_RETRIES - 1) {
                throw err
              }
              attempt++
              chunkLoaded[idx] = 0
              if ((err as { status?: number })?.status === 401) {
                await api.get('/auth/me').catch(() => {})
              }
              await new Promise((r) => window.setTimeout(r, 400 * attempt))
            }
          }
        }
      })

      await Promise.all(workers)
      updateProgressUi(true)

      setUploadStage('服务端正在合并文件、自动解包校验 APK 清单并写入存储…')
      setUploadPercent(95)

      const completeRes = await api.post<AppRelease>(
        `/admin/app-releases/uploads/${uploadId}/complete`,
        {
          platform: 'android',
          channel: 'stable',
          version_name: cleanVersion,
          version_code: codeNum,
          min_version_code: minCodeNum,
          force_update: forceUpdate,
          title: title.trim() || (cleanVersion ? `YaERP ${cleanVersion} 移动端更新` : ''),
          release_notes: releaseNotes.trim(),
          is_active: true,
          push_notify: pushNotify,
        },
      )
      if (controller.signal.aborted) return
      ensureOk(completeRes, '发布客户端版本失败')
      activeUploadIdRef.current = null
      setUploadPercent(100)
      setPublishOpen(false)
      const savedVersion = completeRes.data?.version_name || cleanVersion
      const savedCode = completeRes.data?.version_code || codeNum
      const calibratedNote =
        codeNum > 0 && savedCode > 0 && savedCode !== codeNum
          ? `（已自动按 APK 清单校准版本码为 ${savedCode}）`
          : ''
      toast.success(
        pushNotify
          ? `版本 v${savedVersion}（${savedCode}）已发布${calibratedNote}，并已向所有在线手机推送更新通知`
          : `版本 v${savedVersion}（${savedCode}）已上传发布${calibratedNote}`,
      )
      await loadReleases()
    } catch (err) {
      if (uploadId && activeUploadIdRef.current === uploadId) {
        activeUploadIdRef.current = null
        await api.delete(`/admin/app-releases/uploads/${uploadId}`).catch(() => {})
      }
      if (!controller.signal.aborted) {
        setPublishError(errorText(err, '上传发布失败'))
      }
    } finally {
      publishLockRef.current = false
      if (abortRef.current === controller) {
        abortRef.current = null
        setUploading(false)
        setUploadStage('')
      }
    }
  }

  /* ---------------- Edit / Push / Delete ---------------- */

  const openEdit = (rel: AppRelease) => {
    setEditing(rel)
    setEditTitle(rel.title || '')
    setEditNotes(rel.release_notes || '')
    setEditMinCode(String(rel.min_version_code || 0))
    setEditForce(rel.force_update)
    setEditActive(rel.is_active)
    setEditError('')
  }

  const handleSaveEdit = async () => {
    if (!editing || saveEditLockRef.current) return
    saveEditLockRef.current = true
    setSavingEdit(true)
    setEditError('')
    try {
      const res = await api.put<AppRelease>(`/admin/app-releases/${editing.id}`, {
        title: editTitle.trim(),
        release_notes: editNotes.trim(),
        min_version_code: Number.parseInt(editMinCode.trim() || '0', 10) || 0,
        force_update: editForce,
        is_active: editActive,
      })
      ensureOk(res, '保存版本信息失败')
      toast.success(`版本 v${editing.version_name} 配置已更新`)
      setEditing(null)
      await loadReleases()
    } catch (err) {
      setEditError(errorText(err, '保存版本信息失败'))
    } finally {
      saveEditLockRef.current = false
      setSavingEdit(false)
    }
  }

  const handlePush = async (rel: AppRelease) => {
    setPushingId(rel.id)
    try {
      const res = await api.post<AppRelease>(`/admin/app-releases/${rel.id}/push`)
      ensureOk(res, '推送更新通知失败')
      toast.success(`已向所有在线手机推送 v${rel.version_name} 更新提醒`)
    } catch (err) {
      toast.error(errorText(err, '推送更新通知失败'))
    } finally {
      setPushingId(null)
    }
  }

  const handleDelete = async (rel: AppRelease) => {
    const ok = await confirm({
      title: `删除客户端版本 v${rel.version_name} (${rel.version_code})？`,
      message: '删除后将同时清理 MinIO 中的 APK 文件，员工将无法再下载此版本。',
      confirmText: '确认删除',
    })
    if (!ok) return
    setDeletingId(rel.id)
    try {
      const res = await api.delete(`/admin/app-releases/${rel.id}`)
      ensureOk(res, '删除版本失败')
      toast.success(`已删除版本 v${rel.version_name}`)
      await loadReleases()
    } catch (err) {
      toast.error(errorText(err, '删除版本失败'))
    } finally {
      setDeletingId(null)
    }
  }

  const columns: Array<DataColumn<AppRelease>> = [
    {
      key: 'version',
      header: '版本',
      mobile: 'title',
      render: (rel) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-sm font-bold text-slate-900">v{rel.version_name}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
              code {rel.version_code}
            </span>
            {latestActive?.id === rel.id && <StatusBadge tone="emerald">当前线上最新</StatusBadge>}
            {rel.force_update && <StatusBadge tone="amber">强制更新</StatusBadge>}
            {!rel.is_active && <StatusBadge tone="slate">已停用</StatusBadge>}
          </div>
          <p className="mt-1 truncate text-xs font-medium text-slate-700">{rel.title || rel.file_name}</p>
          {rel.release_notes && (
            <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-slate-500">{rel.release_notes}</p>
          )}
        </div>
      ),
    },
    {
      key: 'file',
      header: '安装包与校验',
      render: (rel) => (
        <div className="space-y-1 text-xs">
          <div className="font-medium text-slate-700">{rel.file_name}</div>
          <div className="text-slate-500">
            {formatBytes(rel.file_size)} · 已下载 <strong className="text-slate-800">{rel.download_count}</strong> 次
          </div>
          <button
            type="button"
            onClick={() => void copyText(rel.sha256, 'SHA-256 校验值')}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400 hover:text-slate-700"
            title="点击复制完整 SHA-256"
          >
            SHA256: {rel.sha256.slice(0, 14)}…
            <Copy className="h-3 w-3" />
          </button>
        </div>
      ),
    },
    {
      key: 'published',
      header: '发布信息',
      render: (rel) => (
        <div className="text-xs text-slate-600">
          <div>{formatDateTime(rel.published_at)}</div>
          <div className="mt-0.5 text-slate-400">发布人：{rel.published_by_name || '管理员'}</div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      mobile: 'actions',
      render: (rel) => (
        <div className="flex items-center justify-end gap-1.5">
          {rel.is_active && (
            <Button
              size="sm"
              variant="accent"
              icon={BellRing}
              loading={pushingId === rel.id}
              onClick={() => void handlePush(rel)}
            >
              推送更新
            </Button>
          )}
          <a
            href={resolveApiPath(rel.download_url)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            下载
          </a>
          <IconButton icon={PencilLine} label="编辑配置" onClick={() => openEdit(rel)} />
          <IconButton
            icon={Trash2}
            label="删除版本"
            disabled={deletingId === rel.id}
            onClick={() => void handleDelete(rel)}
          />
        </div>
      ),
    },
  ]

  return (
    <AdminShell
      title="移动端更新发布"
      description="上传 Flutter 编译的 Android APK，员工手机端通过当前 ERP 域名自动检测、接收实时推送并一键下载安装"
      help={appReleasesHelp}
      actions={
        <div className="flex items-center gap-2">
          <IconButton icon={RefreshCw} label="刷新" spin={loading} onClick={() => void loadReleases()} />
          <Button variant="primary" icon={Upload} onClick={openPublishModal}>
            上传并发布 APK
          </Button>
        </div>
      }
    >
      <StatGrid
        items={[
          {
            label: '当前线上最新',
            value: latestActive ? `v${latestActive.version_name}` : '未发布',
            icon: Smartphone,
            tone: latestActive ? 'emerald' : 'slate',
            hint: latestActive ? `versionCode ${latestActive.version_code} · ${formatBytes(latestActive.file_size)}` : '请点击右上角上传首个 APK',
          },
          { label: '累计历史版本', value: stats.total, icon: FileArchive, hint: `${stats.active} 个启用中` },
          { label: '累计安装下载', value: stats.totalDownloads, icon: Download, tone: 'sky' },
          {
            label: 'OTA 推送通道',
            value: '在线就绪',
            icon: Rocket,
            tone: 'violet',
            hint: '直连当前 ERP 域名 + WebSocket 秒级推送',
          },
        ]}
      />

      {loadError && (
        <Notice tone="danger" action={<Button size="sm" icon={RefreshCw} onClick={() => void loadReleases()}>重试</Button>}>
          {loadError}
        </Notice>
      )}

      {latestActive && (
        <SectionCard
          title={`当前生效版本：v${latestActive.version_name}（版本码 ${latestActive.version_code}）`}
          description="所有运行旧版本 YaERP 手机端的员工都会自动匹配此版本；可将直链发给新同事直接安装。"
          icon={CheckCircle2}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={Copy}
                onClick={() => void copyText(latestDownloadLink, '最新 APK 下载直链')}
              >
                复制下载直链
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={BellRing}
                loading={pushingId === latestActive.id}
                onClick={() => void handlePush(latestActive)}
              >
                立即推送给全部手机
              </Button>
            </div>
          }
        >
          <div className="grid gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-slate-500">客户端更新检查接口</div>
              <div className="mt-1 break-all font-mono text-[11.5px] font-medium text-slate-800">
                {origin}/api/app/releases/latest?platform=android
              </div>
            </div>
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-slate-500">浏览器 / 微信直装下载链接</div>
              <div className="mt-1 break-all font-mono text-[11.5px] font-medium text-slate-800">
                {latestDownloadLink}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-slate-500">SHA-256 完整性校验</div>
              <div className="mt-1 break-all font-mono text-[11px] font-medium text-slate-700">
                {latestActive.sha256}
              </div>
            </div>
          </div>
        </SectionCard>
      )}

      <SectionCard
        title="已发布版本历史"
        description="支持切换启停状态、修改更新日志、设置强制更新或重新触发全员手机推送"
        icon={Smartphone}
        flush
      >
        <DataTable
          rows={releases}
          columns={columns}
          rowKey={(item) => item.id}
          loading={loading}
          loadingLabel="正在加载版本列表…"
          empty={
            <EmptyState
              icon={Smartphone}
              title="还没有上传移动端 APK"
              description="点击「上传并发布 APK」上传编译好的安装包，员工手机端将自动识别并接收更新推送。"
              action={
                <Button variant="primary" icon={Upload} onClick={openPublishModal}>
                  上传首个 APK
                </Button>
              }
            />
          }
        />
      </SectionCard>

      {/* Upload & Publish Modal */}
      <Modal
        open={publishOpen}
        onClose={() => {
          if (uploading) {
            void cancelUpload()
          }
          setPublishOpen(false)
        }}
        busy={uploading}
        title="上传并发布 Android 客户端"
        description="采用 2 MB × 3 并发分片上传，支持 .zip 自动服务端解包为直装 .apk 并自动读取清单版本码"
        icon={Upload}
        size="lg"
        footer={
          <>
            <Button
              onClick={() => {
                if (uploading) {
                  void cancelUpload()
                } else {
                  setPublishOpen(false)
                }
              }}
            >
              {uploading ? '取消上传' : '取消'}
            </Button>
            <Button variant="primary" icon={Rocket} loading={uploading} onClick={() => void handlePublish()}>
              {uploading ? `上传中 ${uploadPercent}%` : '开始上传并发布'}
            </Button>
          </>
        }
      >
        <div ref={publishFormRef} className="space-y-4">
          {publishError && <Notice tone="danger">{publishError}</Notice>}

          {/* APK Dropzone */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
              <span>
                安装包文件 (.zip / .apk)<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
              </span>
              {!selectedFile && !publishFieldErrors.file && (
                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待选</span>
              )}
            </div>
            <div
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
                  e.preventDefault()
                  fileInputRef.current?.click()
                }
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (uploading) return
                handleFilePicked(e.dataTransfer.files?.[0] || null)
              }}
              onClick={() => {
                if (!uploading) fileInputRef.current?.click()
              }}
              {...requiredFieldDataAttrs(Boolean(publishFieldErrors.file), !selectedFile)}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-5 text-center outline-none transition ${
                selectedFile
                  ? 'border-emerald-300 bg-emerald-50/40'
                  : publishFieldErrors.file
                    ? REQUIRED_ERROR_RING_CLASS
                    : REQUIRED_MISSING_RING_CLASS
              }`}
            >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.apk,application/zip,application/x-zip-compressed,application/vnd.android.package-archive"
              className="hidden"
              onChange={(e) => {
                handleFilePicked(e.target.files?.[0] || null)
                e.target.value = ''
              }}
            />
            {selectedFile ? (
              <div className="flex items-center justify-between gap-3 text-left">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <FileArchive className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-slate-900">{selectedFile.name}</span>
                      <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                        {selectedFile.name.toLowerCase().endsWith('.zip') ? 'ZIP 服务端自动解包' : 'APK 直装'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatBytes(selectedFile.size)} · 将分为 {Math.max(1, Math.ceil(selectedFile.size / CHUNK_SIZE_BYTES))} 片上传
                    </div>
                  </div>
                </div>
                {!uploading && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setSelectedFile(null)
                    }}
                    className="rounded-md p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                    aria-label="移除文件"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <Upload className="mx-auto h-7 w-7 text-slate-400" />
                <div className="text-sm font-semibold text-slate-700">点击选择或拖拽 .zip 更新压缩包 / .apk 安装包到此处</div>
                <div className="text-xs text-slate-400">支持上传 .zip（上传体积减半，服务端自动解压校验为直装 .apk）或 .apk 安装包（最大 300 MB）</div>
              </div>
            )}
            </div>
            {publishFieldErrors.file && (
              <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                {publishFieldErrors.file}
              </span>
            )}
          </div>

          {uploading && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5">
              <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-sky-900">
                <span>{uploadStage || '正在上传…'}</span>
                <span className="font-mono">{uploadPercent}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-sky-200/70">
                <div
                  className="h-full rounded-full bg-[#2F567E] transition-all duration-200"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="版本号 (versionName)" hint="留空自动从 APK 读取，如 2.13.1">
              <TextInput
                value={versionName}
                disabled={uploading}
                onChange={(e) => setVersionName(e.target.value)}
                placeholder="自动识别"
                className="font-mono"
              />
            </Field>
            <Field label="版本码 (versionCode)" error={publishFieldErrors.versionCode} hint="留空自动从 APK 清单读取（防强更循环）">
              <TextInput
                type="number"
                min={1}
                value={versionCode}
                disabled={uploading}
                invalid={Boolean(publishFieldErrors.versionCode)}
                onChange={(e) => {
                  setVersionCode(e.target.value)
                  if (publishFieldErrors.versionCode) setPublishFieldErrors((prev) => ({ ...prev, versionCode: undefined }))
                }}
                placeholder="自动识别"
                className="font-mono"
              />
            </Field>
            <Field label="最低兼容版本码" hint="低于此码将强制更新（0=不限）">
              <TextInput
                type="number"
                min={0}
                value={minVersionCode}
                disabled={uploading}
                onChange={(e) => setMinVersionCode(e.target.value)}
                placeholder="0"
                className="font-mono"
              />
            </Field>
          </div>

          <Field label="更新标题" hint="展示在手机更新弹窗与通知栏顶部">
            <TextInput
              value={title}
              disabled={uploading}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：YaERP 2.2.0 样式重构与性能优化"
            />
          </Field>

          <Field label="更新内容说明" hint="每行一条，员工将在手机升级弹窗中看到">
            <textarea
              rows={4}
              value={releaseNotes}
              disabled={uploading}
              onChange={(e) => setReleaseNotes(e.target.value)}
              placeholder={'1. 全新极简商务排版，清除移动端重复底栏\n2. 支持管理员修改员工账号名称\n3. 新增应用内一键在线升级与实况推送'}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/15 disabled:opacity-60"
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <SwitchField
              label="发布后立即推送通知"
              hint="通过 WebSocket 即时提醒全部在线员工手机端升级"
              checked={pushNotify}
              disabled={uploading}
              onChange={setPushNotify}
            />
            <SwitchField
              label="强制更新"
              hint="旧版本无法关闭升级提示，需完成安装后继续使用"
              checked={forceUpdate}
              disabled={uploading}
              onChange={setForceUpdate}
            />
          </div>
        </div>
      </Modal>

      {/* Edit Metadata Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        busy={savingEdit}
        variant="drawer"
        title={editing ? `编辑版本：v${editing.version_name}` : ''}
        description={editing ? `versionCode ${editing.version_code} · ${formatBytes(editing.file_size)}` : ''}
        icon={PencilLine}
        footer={
          <>
            <Button onClick={() => setEditing(null)} disabled={savingEdit}>取消</Button>
            <Button variant="primary" loading={savingEdit} onClick={() => void handleSaveEdit()}>
              保存更改
            </Button>
          </>
        }
      >
        {editing && (
          <div className="space-y-4">
            {editError && <Notice tone="danger">{editError}</Notice>}
            <Field label="更新标题">
              <TextInput value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
            </Field>
            <Field label="更新内容说明">
              <textarea
                rows={5}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/15"
              />
            </Field>
            <Field label="最低兼容版本码" hint="手机当前 versionCode 小于此值时自动触发强制更新">
              <TextInput
                type="number"
                min={0}
                value={editMinCode}
                onChange={(e) => setEditMinCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <SwitchField
              label="启用此版本"
              hint="关闭后该版本不再向手机端下发，也不允许通过直链下载"
              checked={editActive}
              onChange={setEditActive}
            />
            <SwitchField
              label="强制更新"
              hint="开启后员工手机端不可跳过此版本升级"
              checked={editForce}
              onChange={setEditForce}
            />
            {editForce && (
              <Notice tone="warning">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  已开启强制更新，请确认安装包已在真机测试可正常覆盖安装。
                </span>
              </Notice>
            )}
          </div>
        )}
      </Modal>
    </AdminShell>
  )
}
