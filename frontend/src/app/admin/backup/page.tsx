'use client'

import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock3,
  Database,
  Download,
  FileJson,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdminShell } from '@/components/admin/AdminShell'
import { backupHelp } from '@/components/admin/adminHelp'
import { errorText, formatDateTime, formatFileSize, translateApiMessage } from '@/components/admin/adminApi'
import { useConfirm, useToast } from '@/components/admin/feedback'
import { Button, CheckboxRow, IconButton, LoadingState, Notice, SectionCard, StatusBadge } from '@/components/admin/ui'
import api, { resolveApiPath } from '@/lib/api'
import { formatUserDisplayName } from '@/lib/formatUserName'

interface BackupJob {
  id: string
  type: 'database' | 'full' | 'restore' | 'verify'
  trigger: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  phase: string
  phase_label: string
  percent: number
  bytes_done: number
  bytes_total: number
  objects_done: number
  objects_total: number
  speed_bps: number
  eta_seconds: number
  filename?: string
  sha256?: string
  duration_ms: number
  error?: string
  stderr_tail?: string
  actor_name?: string
  started_at: string
  finished_at?: string
}

interface BackupFileMeta {
  filename: string
  type: 'database' | 'full' | 'pre_restore' | 'legacy'
  format: string
  trigger?: string
  actor_name?: string
  size: number
  db_size?: number
  db_raw_estimate?: number
  objects_count?: number
  objects_bytes?: number
  sha256?: string
  duration_ms?: number
  throughput_mbps?: number
  compression_ratio?: number
  created_at: string
  verified_at?: string
  verified_ok?: boolean
  verify_note?: string
}

interface BackupScheduleConfig {
  enabled: boolean
  mode: 'database' | 'full'
  cron_expr: string
  retention_days: number
  retention_min_keep: number
  retention_max_count: number
  retention_max_gb: number
  include_app_releases: boolean
  next_run_at?: string
}

interface BackupStorageHealth {
  database_name: string
  database_size_bytes: number
  postgres_version: string
  pg_dump_available: boolean
  pg_restore_available: boolean
  minio_connected: boolean
  minio_objects_count: number
  minio_objects_bytes: number
  backup_directory: string
  host_directory: string
  backups_total_bytes: number
  backups_count: number
  disk_free_bytes: number
  disk_total_bytes: number
}

interface BackupOverview {
  health: BackupStorageHealth
  schedule: BackupScheduleConfig
  active_job: BackupJob | null
  recent_jobs: BackupJob[]
  files: BackupFileMeta[]
}

interface BackupInspectResult {
  source: string
  filename: string
  size: number
  format: string
  valid: boolean
  sha256: string
  checksum_match?: boolean
  has_database: boolean
  db_format?: string
  db_size?: number
  table_count?: number
  has_objects: boolean
  objects_count?: number
  objects_bytes?: number
  exported_at?: string
  database_name?: string
  warnings?: string[]
  staged_upload_id?: string
}

const CRON_PRESETS = [
  { label: '每日凌晨 03:00', value: '0 3 * * *' },
  { label: '每 12 小时', value: '0 */12 * * *' },
  { label: '每 6 小时', value: '0 */6 * * *' },
  { label: '每周日 03:00', value: '0 3 * * 0' },
]

function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '—'
  const mbps = bps / (1024 * 1024)
  if (mbps >= 1) return `${mbps.toFixed(1)} MB/s`
  return `${(bps / 1024).toFixed(0)} KB/s`
}

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return '—'
  if (ms < 1000) return `${ms} ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)} 秒`
  const min = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${min} 分 ${rem} 秒`
}

function formatEta(sec: number): string {
  if (!sec || sec <= 0) return '计算中'
  if (sec < 60) return `约 ${sec} 秒`
  return `约 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒`
}

function jobTypeLabel(type: BackupJob['type']): string {
  switch (type) {
    case 'full':
      return '完整备份（库 + 附件）'
    case 'restore':
      return '安全恢复任务'
    case 'verify':
      return '完整性校验'
    default:
      return '高速数据库备份'
  }
}

function fileTypeBadge(type: BackupFileMeta['type']) {
  switch (type) {
    case 'full':
      return { label: '完整包', tone: 'emerald' as const }
    case 'pre_restore':
      return { label: '恢复前快照', tone: 'amber' as const }
    default:
      return { label: '数据库', tone: 'sky' as const }
  }
}

function uploadChunkXHR(
  url: string,
  blob: Blob,
  onProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url, true)
    const token = typeof window !== 'undefined' ? window.localStorage.getItem('access_token') : null
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(ev.loaded)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(blob.size)
        resolve()
        return
      }
      let msg = `分片上传失败（HTTP ${xhr.status}）`
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: string }
        if (parsed.message) msg = parsed.message
      } catch {
        // ignore
      }
      reject(new Error(msg))
    }
    xhr.onerror = () => reject(new Error('分片上传网络中断'))
    xhr.onabort = () => reject(new Error('上传已取消'))
    if (signal) {
      if (signal.aborted) {
        xhr.abort()
        return
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }
    xhr.send(blob)
  })
}

export default function BackupPage() {
  const toast = useToast()
  const confirm = useConfirm()

  const [overview, setOverview] = useState<BackupOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [startingType, setStartingType] = useState<'database' | 'full' | null>(null)
  const [includeReleasesInFull, setIncludeReleasesInFull] = useState(false)
  const [downloadingConfig, setDownloadingConfig] = useState(false)
  const [verifyingName, setVerifyingName] = useState<string | null>(null)
  const [deletingName, setDeletingName] = useState<string | null>(null)
  const [cancellingJob, setCancellingJob] = useState(false)
  const [showStderrId, setShowStderrId] = useState<string | null>(null)

  // Schedule config form
  const [scheduleDraft, setScheduleDraft] = useState<BackupScheduleConfig | null>(null)
  const [savingSchedule, setSavingSchedule] = useState(false)
  const scheduleDirtyRef = useRef(false)

  // Safe Restore Wizard
  const [restoreSourceTab, setRestoreSourceTab] = useState<'server' | 'upload'>('server')
  const [selectedServerBackup, setSelectedServerBackup] = useState('')
  const [inspectResult, setInspectResult] = useState<BackupInspectResult | null>(null)
  const [inspecting, setInspecting] = useState(false)
  const [inspectError, setInspectError] = useState('')
  const [createSafetySnapshot, setCreateSafetySnapshot] = useState(true)
  const [restoreObjects, setRestoreObjects] = useState(false)
  const [overwriteObjects, setOverwriteObjects] = useState(false)
  const [restoreAck, setRestoreAck] = useState(false)
  const [startingRestore, setStartingRestore] = useState(false)

  // Chunked Upload state (2 MB x 3 parallel workers)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadPct, setUploadPct] = useState(0)
  const [uploadSpeed, setUploadSpeed] = useState(0)
  const [uploadEta, setUploadEta] = useState(0)
  const [uploadStageText, setUploadStageText] = useState('')
  const uploadAbortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const prevActiveJobIdRef = useRef<string | null>(null)
  const overviewLoadingRef = useRef(false)

  useEffect(() => () => {
    uploadAbortRef.current?.abort()
  }, [])

  const loadOverview = useCallback(async (silent = false) => {
    if (silent && overviewLoadingRef.current) return
    overviewLoadingRef.current = true
    if (!silent) setLoading(true)
    setLoadError('')
    try {
      const res = await api.get<BackupOverview>('/admin/backup/overview')
      if (res.code !== 0 || !res.data) {
        throw new Error(translateApiMessage(res.message, '读取备份系统概览失败'))
      }
      setOverview(res.data)
      if (!scheduleDirtyRef.current) {
        setScheduleDraft(res.data.schedule)
      }
      const curActiveId = res.data.active_job?.id ?? null
      if (prevActiveJobIdRef.current && !curActiveId) {
        const finished = res.data.recent_jobs.find((j) => j.id === prevActiveJobIdRef.current)
        if (finished?.status === 'completed') {
          toast.success(`${jobTypeLabel(finished.type)}已完成（耗时 ${formatDuration(finished.duration_ms)}）`)
        } else if (finished?.status === 'failed') {
          toast.error(`${jobTypeLabel(finished.type)}失败：${finished.error || '请查看诊断日志'}`)
        }
      }
      prevActiveJobIdRef.current = curActiveId
    } catch (err) {
      setLoadError(errorText(err, '读取备份系统概览失败'))
    } finally {
      overviewLoadingRef.current = false
      if (!silent) setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void loadOverview(false)
  }, [loadOverview])

  const activeJob = overview?.active_job ?? null
  const hasActiveJob = Boolean(activeJob?.id)

  // Poll live job progress every 1s while a backup/restore job is active (paused in hidden tabs)
  useEffect(() => {
    if (!hasActiveJob) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void loadOverview(true)
    }, 1000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadOverview(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [hasActiveJob, loadOverview])

  const startBackup = async (type: 'database' | 'full') => {
    setStartingType(type)
    try {
      const res = await api.post<BackupJob>('/admin/backup/jobs', {
        type,
        include_app_releases: type === 'full' ? includeReleasesInFull : false,
      })
      if (res.code !== 0) {
        throw new Error(translateApiMessage(res.message, '启动备份任务失败'))
      }
      prevActiveJobIdRef.current = res.data?.id ?? null
      toast.success(type === 'full' ? '完整备份已启动（多核 Zstd + 8 路并发打包）' : '数据库极速备份已启动')
      await loadOverview(true)
    } catch (err) {
      toast.error(errorText(err, '启动备份任务失败'))
    } finally {
      setStartingType(null)
    }
  }

  const cancelActiveJob = async () => {
    if (!activeJob) return
    setCancellingJob(true)
    try {
      const res = await api.post(`/admin/backup/jobs/${activeJob.id}/cancel`)
      if (res.code !== 0) throw new Error(res.message || '取消失败')
      toast.info('已发送取消指令，正在安全清理临时文件')
      await loadOverview(true)
    } catch (err) {
      toast.error(errorText(err, '取消任务失败'))
    } finally {
      setCancellingJob(false)
    }
  }

  const downloadServerFile = async (filename: string) => {
    try {
      const res = await api.post<{ token: string; url: string }>(
        `/admin/backup/files/${encodeURIComponent(filename)}/download-token`,
      )
      if (res.code !== 0 || !res.data?.url) {
        throw new Error(res.message || '签发下载链接失败')
      }
      // Native browser streaming download: 0 MB JS RAM, supports multi-GB files & Range resume!
      const link = document.createElement('a')
      link.href = res.data.url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      toast.success(`已开始流式下载：${filename}`)
    } catch (err) {
      toast.error(errorText(err, '下载备份失败'))
    }
  }

  const downloadConfigJSON = async () => {
    setDownloadingConfig(true)
    try {
      const res = await api.download('/admin/backup/config')
      if (!res.ok) throw new Error(`导出配置失败（HTTP ${res.status}）`)
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `yaerp_config_${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
      toast.success('运行配置已导出（不含敏感密码）')
    } catch (err) {
      toast.error(errorText(err, '导出配置失败'))
    } finally {
      setDownloadingConfig(false)
    }
  }

  const verifyServerFile = async (filename: string) => {
    setVerifyingName(filename)
    try {
      const res = await api.post<BackupInspectResult>(
        `/admin/backup/files/${encodeURIComponent(filename)}/verify`,
      )
      if (res.code !== 0 || !res.data) throw new Error(res.message || '校验失败')
      if (res.data.valid) {
        toast.success(`校验通过：${filename}（SHA-256 完整，${res.data.table_count || 0} 张表 / ${res.data.objects_count || 0} 个附件）`)
      } else {
        toast.error(`校验异常：${(res.data.warnings || []).join('；') || '文件不完整'}`)
      }
      await loadOverview(true)
    } catch (err) {
      toast.error(errorText(err, '校验备份失败'))
    } finally {
      setVerifyingName(null)
    }
  }

  const deleteServerFile = async (filename: string) => {
    const ok = await confirm({
      title: '删除服务器备份文件',
      message: `确认永久删除 ${filename} 吗？删除后无法恢复该历史快照。`,
      confirmText: '确认删除',
      tone: 'danger',
    })
    if (!ok) return
    setDeletingName(filename)
    try {
      const res = await api.delete(`/admin/backup/files/${encodeURIComponent(filename)}`)
      if (res.code !== 0) throw new Error(res.message || '删除失败')
      toast.success(`已删除 ${filename}`)
      if (selectedServerBackup === filename) {
        setSelectedServerBackup('')
        setInspectResult(null)
      }
      await loadOverview(true)
    } catch (err) {
      toast.error(errorText(err, '删除备份失败'))
    } finally {
      setDeletingName(null)
    }
  }

  const saveSchedule = async () => {
    if (!scheduleDraft) return
    setSavingSchedule(true)
    try {
      const res = await api.put<BackupScheduleConfig>('/admin/backup/schedule', scheduleDraft)
      if (res.code !== 0 || !res.data) throw new Error(res.message || '保存定时策略失败')
      scheduleDirtyRef.current = false
      setScheduleDraft(res.data)
      toast.success('定时备份与保留策略已保存并实时生效')
      await loadOverview(true)
    } catch (err) {
      toast.error(errorText(err, '保存定时策略失败'))
    } finally {
      setSavingSchedule(false)
    }
  }

  const inspectServerBackup = async (filename: string) => {
    if (!filename) return
    setRestoreSourceTab('server')
    setSelectedServerBackup(filename)
    setInspecting(true)
    setInspectError('')
    setInspectResult(null)
    setRestoreAck(false)
    try {
      const res = await api.post<BackupInspectResult>('/admin/backup/inspect', {
        server_filename: filename,
      })
      if (res.code !== 0 || !res.data) throw new Error(res.message || '预检备份失败')
      setInspectResult(res.data)
      setRestoreObjects(Boolean(res.data.has_objects))
    } catch (err) {
      setInspectError(errorText(err, '预检备份失败'))
    } finally {
      setInspecting(false)
    }
  }

  const uploadAndInspectRestoreFile = async (file: File) => {
    setUploadFile(file)
    setUploading(true)
    setUploadPct(0)
    setUploadSpeed(0)
    setUploadEta(0)
    setUploadStageText('正在初始化并发分片上传...')
    setInspectError('')
    setInspectResult(null)
    setRestoreAck(false)

    const controller = new AbortController()
    uploadAbortRef.current = controller
    let uploadId = ''

    try {
      const initRes = await api.post<{ upload_id: string; chunk_size: number; total_chunks: number }>(
        '/admin/backup/uploads/init',
        { filename: file.name, total_size: file.size },
      )
      if (initRes.code !== 0 || !initRes.data) {
        throw new Error(initRes.message || '初始化恢复包上传失败')
      }
      uploadId = initRes.data.upload_id
      const { chunk_size: chunkSize, total_chunks: totalChunks } = initRes.data

      const chunkLoaded = new Array<number>(totalChunks).fill(0)
      const startTime = performance.now()
      let nextIndex = 0

      const updateUploadMetrics = () => {
        const done = chunkLoaded.reduce((sum, v) => sum + v, 0)
        const elapsed = (performance.now() - startTime) / 1000
        const bps = elapsed > 0.1 ? done / elapsed : 0
        setUploadSpeed(bps)
        setUploadPct(Math.min(92, Math.round((done / Math.max(1, file.size)) * 92)))
        setUploadEta(bps > 0 && file.size > done ? Math.ceil((file.size - done) / bps) : 0)
        setUploadStageText(`3 路并发上传中（${formatFileSize(done)} / ${formatFileSize(file.size)} · ${formatSpeed(bps)}）`)
      }

      const worker = async () => {
        while (true) {
          const idx = nextIndex++
          if (idx >= totalChunks) return
          const start = idx * chunkSize
          const end = Math.min(file.size, start + chunkSize)
          const slice = file.slice(start, end)
          let attempt = 0
          while (true) {
            try {
              await uploadChunkXHR(
                resolveApiPath(`/api/admin/backup/uploads/${encodeURIComponent(uploadId)}/part?index=${idx}`),
                slice,
                (loaded) => {
                  chunkLoaded[idx] = loaded
                  updateUploadMetrics()
                },
                controller.signal,
              )
              break
            } catch (err) {
              attempt++
              if (controller.signal.aborted || attempt >= 3) throw err
              await new Promise((r) => setTimeout(r, 400 * attempt))
            }
          }
        }
      }

      const concurrency = Math.min(3, totalChunks)
      await Promise.all(Array.from({ length: concurrency }, () => worker()))

      setUploadPct(95)
      setUploadStageText('服务端正在合并文件并执行 SHA-256 与目录预检...')
      const completeRes = await api.post<BackupInspectResult>(
        `/admin/backup/uploads/${encodeURIComponent(uploadId)}/complete`,
      )
      if (completeRes.code !== 0 || !completeRes.data) {
        throw new Error(completeRes.message || '合并并预检恢复包失败')
      }
      setUploadPct(100)
      setUploadStageText('上传与预检完成')
      setInspectResult(completeRes.data)
      setRestoreObjects(Boolean(completeRes.data.has_objects))
      toast.success('恢复包上传并预检完成，请核对信息后启动恢复')
    } catch (err) {
      if (uploadId) {
        void api.delete(`/admin/backup/uploads/${encodeURIComponent(uploadId)}`).catch(() => undefined)
      }
      setInspectError(errorText(err, '恢复包上传或预检失败'))
    } finally {
      setUploading(false)
      uploadAbortRef.current = null
    }
  }

  const executeSafeRestore = async () => {
    if (!inspectResult || !inspectResult.valid || !restoreAck) return
    const ok = await confirm({
      title: '确认执行数据库安全恢复',
      message: `即将使用 ${inspectResult.filename} 覆盖当前 PostgreSQL 数据库${createSafetySnapshot ? '（将先自动创建恢复前安全快照）' : ''}。确认继续吗？`,
      confirmText: '开始恢复',
      tone: 'danger',
    })
    if (!ok) return

    setStartingRestore(true)
    try {
      const payload = {
        server_filename: inspectResult.source === 'server' ? inspectResult.filename : '',
        staged_upload_id: inspectResult.staged_upload_id || '',
        create_safety_snapshot: createSafetySnapshot,
        restore_objects: inspectResult.has_objects && restoreObjects,
        overwrite_objects: overwriteObjects,
      }
      const res = await api.post<BackupJob>('/admin/backup/restore-job', payload)
      if (res.code !== 0) throw new Error(translateApiMessage(res.message, '启动恢复任务失败'))
      prevActiveJobIdRef.current = res.data?.id ?? null
      setRestoreAck(false)
      toast.success('安全恢复任务已启动，请观察上方实时进度条')
      await loadOverview(true)
    } catch (err) {
      toast.error(errorText(err, '启动恢复任务失败'))
    } finally {
      setStartingRestore(false)
    }
  }

  const diskUsedPct = useMemo(() => {
    const h = overview?.health
    if (!h || !h.disk_total_bytes) return 0
    const used = h.disk_total_bytes - h.disk_free_bytes
    return Math.min(100, Math.max(0, Math.round((used / h.disk_total_bytes) * 100)))
  }, [overview])

  const health = overview?.health
  const files = overview?.files || []
  const recentJobs = overview?.recent_jobs || []

  return (
    <AdminShell
      title="极速备份与安全还原"
      description="多核 Zstd 数据库导出 · 8 路并发 MinIO 零内存打包 · 自动预检与恢复前快照"
      help={backupHelp}
      actions={
        <IconButton
          icon={RefreshCw}
          spin={loading}
          label="刷新备份概览"
          onClick={() => void loadOverview(false)}
          disabled={loading}
        />
      }
    >
      {loadError && <Notice tone="danger" title="读取备份状态失败">{loadError}</Notice>}

      {loading && !overview ? (
        <LoadingState label="正在加载存储健康度与历史备份目录..." />
      ) : (
        <>
          {/* 1. Storage & Environment Health Strip */}
          {health && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">PostgreSQL 数据库</span>
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${health.pg_dump_available && health.pg_restore_available ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                    <Database className="h-3 w-3" />
                    {health.pg_dump_available ? '工具就绪' : '缺少 pg_dump'}
                  </span>
                </div>
                <div className="mt-2 text-xl font-bold tabular-nums text-slate-900">
                  {formatFileSize(health.database_size_bytes)}
                </div>
                <div className="mt-1 truncate text-xs text-slate-500">
                  库名 {health.database_name} · PG {health.postgres_version || '16'}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">MinIO 附件存储</span>
                  <StatusBadge tone={health.minio_connected ? 'emerald' : 'slate'}>
                    {health.minio_connected ? '已连接' : '未连接'}
                  </StatusBadge>
                </div>
                <div className="mt-2 text-xl font-bold tabular-nums text-slate-900">
                  {formatFileSize(health.minio_objects_bytes)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {health.minio_objects_count.toLocaleString()} 个业务附件（自动跳过缩略图缓存）
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">服务器备份空间</span>
                  <span className="text-xs font-semibold tabular-nums text-slate-600">{health.backups_count} 份</span>
                </div>
                <div className="mt-2 text-xl font-bold tabular-nums text-slate-900">
                  {formatFileSize(health.backups_total_bytes)}
                </div>
                {health.disk_total_bytes > 0 ? (
                  <div className="mt-2">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${diskUsedPct > 85 ? 'bg-rose-500' : diskUsedPct > 70 ? 'bg-amber-500' : 'bg-[#2F567E]'}`}
                        style={{ width: `${diskUsedPct}%` }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                      <span>磁盘已用 {diskUsedPct}%</span>
                      <span>可用 {formatFileSize(health.disk_free_bytes)}</span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-1 truncate font-mono text-[11px] text-slate-500">{health.host_directory || health.backup_directory}</div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">自动定时备份</span>
                  <StatusBadge tone={overview?.schedule.enabled ? 'emerald' : 'slate'}>
                    {overview?.schedule.enabled ? '已开启' : '未开启'}
                  </StatusBadge>
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900">
                  {overview?.schedule.enabled && overview.schedule.next_run_at
                    ? formatDateTime(overview.schedule.next_run_at)
                    : '未启用计划任务'}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {overview?.schedule.mode === 'full' ? '完整包（库+附件）' : '仅数据库'} · Cron <span className="font-mono">{overview?.schedule.cron_expr}</span>
                </div>
              </div>
            </div>
          )}

          {/* 2. Live Active Job Monitor */}
          {activeJob && (
            <div className="rounded-2xl border border-[#2F567E]/30 bg-gradient-to-r from-[#2F567E]/[0.05] via-white to-sky-50/40 p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2F567E] text-white">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{jobTypeLabel(activeJob.type)}</span>
                      <StatusBadge tone="sky">执行中</StatusBadge>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600">{activeJob.phase_label}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-lg font-bold tabular-nums text-[#2F567E]">{activeJob.percent}%</span>
                  <Button
                    variant="danger"
                    size="sm"
                    icon={XCircle}
                    onClick={() => void cancelActiveJob()}
                    loading={cancellingJob}
                  >
                    取消任务
                  </Button>
                </div>
              </div>

              <div className="mt-3.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                <div
                  className="h-full rounded-full bg-[#2F567E] transition-all duration-300"
                  style={{ width: `${Math.max(4, activeJob.percent)}%` }}
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600">
                <span>实时吞吐：<strong className="tabular-nums text-slate-900">{formatSpeed(activeJob.speed_bps)}</strong></span>
                {activeJob.bytes_done > 0 && (
                  <span>
                    已处理：<strong className="tabular-nums text-slate-900">{formatFileSize(activeJob.bytes_done)}</strong>
                    {activeJob.bytes_total > 0 ? ` / ${formatFileSize(activeJob.bytes_total)}` : ''}
                  </span>
                )}
                {activeJob.objects_total > 0 && (
                  <span>附件进度：<strong className="tabular-nums text-slate-900">{activeJob.objects_done} / {activeJob.objects_total}</strong></span>
                )}
                <span>已用时：<strong className="tabular-nums text-slate-900">{formatDuration(activeJob.duration_ms)}</strong></span>
                {activeJob.eta_seconds > 0 && (
                  <span>预计剩余：<strong className="tabular-nums text-slate-900">{formatEta(activeJob.eta_seconds)}</strong></span>
                )}
              </div>
            </div>
          )}

          {/* 3. One-Click High-Performance Backup Triggers */}
          <SectionCard
            title="一键极速创建备份"
            description="全部任务均在服务端异步流式落盘（零内存上限、刷新页面不中断），完成后自动生成 SHA-256 校验清单"
          >
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                        <Zap className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">极速数据库备份</h3>
                        <span className="font-mono text-[11px] text-slate-500">.dump.zst (PG16 Custom + 多核 Zstd)</span>
                      </div>
                    </div>
                    <StatusBadge tone="sky">日常首选</StatusBadge>
                  </div>
                  <p className="mt-3 text-xs leading-5 text-slate-600">
                    使用 PostgreSQL 原生二进制归档流式直连多核 Zstd 压缩，比传统明文 SQL 快 5~8 倍、体积缩小 80%+，支持事务安全还原。
                  </p>
                </div>
                <div className="mt-4">
                  <Button
                    variant="primary"
                    className="w-full"
                    icon={Play}
                    onClick={() => void startBackup('database')}
                    loading={startingType === 'database'}
                    disabled={Boolean(activeJob)}
                  >
                    立即创建数据库备份
                  </Button>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                        <Archive className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">全量迁移完整备份</h3>
                        <span className="font-mono text-[11px] text-slate-500">.tar (Zstd 库 + 8 路并发 MinIO 附件)</span>
                      </div>
                    </div>
                    <StatusBadge tone="emerald">无体积上限</StatusBadge>
                  </div>
                  <p className="mt-3 text-xs leading-5 text-slate-600">
                    彻底打破 256MB 限制：数据库多核压缩，图片/PDF/表格附件采用 8 路并发直存归档，逐文件计算 SHA-256，支持数据库 + 附件双还原。
                  </p>
                  <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={includeReleasesInFull}
                      onChange={(e) => setIncludeReleasesInFull(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    同时打包移动端 APK 发布安装包（体积较大）
                  </label>
                </div>
                <div className="mt-4">
                  <Button
                    variant="secondary"
                    className="w-full"
                    icon={Archive}
                    onClick={() => void startBackup('full')}
                    loading={startingType === 'full'}
                    disabled={Boolean(activeJob)}
                  >
                    立即创建全量完整备份
                  </Button>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                        <FileJson className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">导出环境运行配置</h3>
                        <span className="font-mono text-[11px] text-slate-500">.json (脱敏参数清单)</span>
                      </div>
                    </div>
                    <StatusBadge tone="amber">仅核对</StatusBadge>
                  </div>
                  <p className="mt-3 text-xs leading-5 text-slate-600">
                    导出 PostgreSQL、Redis、MinIO 端点与端口结构用于迁移核对，自动剔除所有密码、JWT 密钥与第三方凭据。
                  </p>
                </div>
                <div className="mt-4">
                  <Button
                    variant="secondary"
                    className="w-full"
                    icon={Download}
                    onClick={() => void downloadConfigJSON()}
                    loading={downloadingConfig}
                  >
                    下载脱敏配置 JSON
                  </Button>
                </div>
              </div>
            </div>
          </SectionCard>

          {/* 4. Server Backup Catalog Table */}
          <SectionCard
            title={`服务器历史备份目录 (${files.length})`}
            description="流式下载直通浏览器磁盘（零标签页内存占用，支持断点续传）；可一键校验 SHA-256 或直接发起安全恢复"
          >
            {files.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">
                服务器目录中还没有备份快照，点击上方按钮即可秒级创建首份备份。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2.5">备份文件与类型</th>
                      <th className="px-3 py-2.5">内容构成</th>
                      <th className="px-3 py-2.5">体积 / 压缩率</th>
                      <th className="px-3 py-2.5">耗时与速度</th>
                      <th className="px-3 py-2.5">完整性校验</th>
                      <th className="px-3 py-2.5">创建时间</th>
                      <th className="px-3 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {files.map((item) => {
                      const badge = fileTypeBadge(item.type)
                      return (
                        <tr key={item.filename} className="hover:bg-slate-50/70">
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                              <span className="font-mono font-semibold text-slate-900">{item.filename}</span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                              <span>格式：{item.format}</span>
                              {item.actor_name && <span>· 操作人：{formatUserDisplayName(item.actor_name)}</span>}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div>库：{item.db_size ? formatFileSize(item.db_size) : '包含'}</div>
                            {(item.objects_count ?? 0) > 0 ? (
                              <div className="text-[11px] text-emerald-700">
                                附件：{item.objects_count} 个 ({formatFileSize(item.objects_bytes || 0)})
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-400">仅数据库</div>
                            )}
                          </td>
                          <td className="px-3 py-3 tabular-nums">
                            <div className="font-semibold text-slate-900">{formatFileSize(item.size)}</div>
                            {(item.compression_ratio ?? 0) > 0 && (
                              <div className="text-[11px] text-emerald-700">节省 {item.compression_ratio}%</div>
                            )}
                          </td>
                          <td className="px-3 py-3 tabular-nums text-slate-600">
                            <div>{item.duration_ms ? formatDuration(item.duration_ms) : '—'}</div>
                            {(item.throughput_mbps ?? 0) > 0 && (
                              <div className="text-[11px] text-slate-500">{item.throughput_mbps} MB/s</div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            {item.verified_ok === true ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700" title={item.verify_note}>
                                <CheckCircle2 className="h-3 w-3" />
                                已通过
                              </span>
                            ) : item.verified_ok === false ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700" title={item.verify_note}>
                                <AlertTriangle className="h-3 w-3" />
                                校验异常
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">未校验</span>
                            )}
                            {item.sha256 && (
                              <div className="mt-0.5 font-mono text-[10px] text-slate-400" title={item.sha256}>
                                {item.sha256.slice(0, 12)}…
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap text-slate-600">
                            {formatDateTime(item.created_at)}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={Download}
                                onClick={() => void downloadServerFile(item.filename)}
                              >
                                下载
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={ShieldCheck}
                                onClick={() => void verifyServerFile(item.filename)}
                                loading={verifyingName === item.filename}
                              >
                                校验
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={RotateCcw}
                                onClick={() => void inspectServerBackup(item.filename)}
                                disabled={Boolean(activeJob)}
                              >
                                恢复
                              </Button>
                              <button
                                type="button"
                                onClick={() => void deleteServerFile(item.filename)}
                                disabled={deletingName === item.filename}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                                title="删除该备份"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          {/* 5. Two-column bottom: Schedule & Retention Config + Safe Restore Wizard */}
          <div className="grid gap-5 xl:grid-cols-12">
            {/* Schedule & Retention */}
            <div className="xl:col-span-5">
              <SectionCard
                title="定时自动备份与保留策略"
                description="保存后即时生效，无需修改 .env 或重启容器；至少保留最近 N 份防止误清理"
              >
                {scheduleDraft && (
                  <div className="space-y-4 text-sm">
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3">
                      <div>
                        <div className="font-semibold text-slate-900">启用定时自动备份</div>
                        <div className="text-xs text-slate-500">按 Cron 计划自动落盘并执行智能清理</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          scheduleDirtyRef.current = true
                          setScheduleDraft({ ...scheduleDraft, enabled: !scheduleDraft.enabled })
                        }}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${scheduleDraft.enabled ? 'bg-[#2F567E]' : 'bg-slate-300'}`}
                      >
                        <span className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition ${scheduleDraft.enabled ? 'translate-x-5.5' : 'translate-x-1'}`} />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600">定时备份模式</span>
                        <select
                          value={scheduleDraft.mode}
                          onChange={(e) => {
                            scheduleDirtyRef.current = true
                            setScheduleDraft({ ...scheduleDraft, mode: e.target.value as 'database' | 'full' })
                          }}
                          className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-[#2F567E]"
                        >
                          <option value="database">极速数据库 (.dump.zst)</option>
                          <option value="full">全量完整包 (.tar 含附件)</option>
                        </select>
                      </label>

                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600">Cron 表达式 (5 段)</span>
                        <input
                          type="text"
                          value={scheduleDraft.cron_expr}
                          onChange={(e) => {
                            scheduleDirtyRef.current = true
                            setScheduleDraft({ ...scheduleDraft, cron_expr: e.target.value })
                          }}
                          placeholder="0 3 * * *"
                          className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-800 outline-none focus:border-[#2F567E]"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {CRON_PRESETS.map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => {
                            scheduleDirtyRef.current = true
                            setScheduleDraft({ ...scheduleDraft, cron_expr: p.value })
                          }}
                          className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${scheduleDraft.cron_expr === p.value ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600">保留天数</span>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={scheduleDraft.retention_days}
                          onChange={(e) => {
                            scheduleDirtyRef.current = true
                            setScheduleDraft({ ...scheduleDraft, retention_days: Number(e.target.value) || 14 })
                          }}
                          className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums text-slate-800 outline-none focus:border-[#2F567E]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600">最少保留份数（保底）</span>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={scheduleDraft.retention_min_keep}
                          onChange={(e) => {
                            scheduleDirtyRef.current = true
                            setScheduleDraft({ ...scheduleDraft, retention_min_keep: Number(e.target.value) || 3 })
                          }}
                          className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums text-slate-800 outline-none focus:border-[#2F567E]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600">最多保留份数</span>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          value={scheduleDraft.retention_max_count}
                          onChange={(e) => {
                            scheduleDirtyRef.current = true
                            setScheduleDraft({ ...scheduleDraft, retention_max_count: Number(e.target.value) || 30 })
                          }}
                          className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums text-slate-800 outline-none focus:border-[#2F567E]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600">磁盘预算上限 (GB)</span>
                        <input
                          type="number"
                          min={1}
                          max={1000}
                          value={scheduleDraft.retention_max_gb}
                          onChange={(e) => {
                            scheduleDirtyRef.current = true
                            setScheduleDraft({ ...scheduleDraft, retention_max_gb: Number(e.target.value) || 20 })
                          }}
                          className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums text-slate-800 outline-none focus:border-[#2F567E]"
                        />
                      </label>
                    </div>

                    <Button
                      variant="primary"
                      className="w-full"
                      icon={Save}
                      onClick={() => void saveSchedule()}
                      loading={savingSchedule}
                    >
                      保存定时与保留策略
                    </Button>
                  </div>
                )}
              </SectionCard>
            </div>

            {/* Safe 2-Step Restore Wizard */}
            <div className="xl:col-span-7">
              <SectionCard
                title="安全还原向导（预检 + 自动回滚快照）"
                description="支持直接还原服务器历史快照，或通过 3 路并发分片上传数 GB 级本地备份包，自动预检校验后再执行事务还原"
              >
                <div className="space-y-4">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setRestoreSourceTab('server')}
                      className={`rounded-md px-3 py-1.5 transition ${restoreSourceTab === 'server' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                    >
                      从服务器备份目录还原
                    </button>
                    <button
                      type="button"
                      onClick={() => setRestoreSourceTab('upload')}
                      className={`rounded-md px-3 py-1.5 transition ${restoreSourceTab === 'upload' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                    >
                      上传本地备份文件（大文件并发分片）
                    </button>
                  </div>

                  {restoreSourceTab === 'server' ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={selectedServerBackup}
                        onChange={(e) => {
                          const val = e.target.value
                          setSelectedServerBackup(val)
                          if (val) void inspectServerBackup(val)
                        }}
                        className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-800 outline-none focus:border-[#2F567E]"
                      >
                        <option value="">请选择一个服务器备份文件进行预检...</option>
                        {files.map((f) => (
                          <option key={f.filename} value={f.filename}>
                            {f.filename} ({formatFileSize(f.size)} · {formatDateTime(f.created_at)})
                          </option>
                        ))}
                      </select>
                      <Button
                        variant="secondary"
                        icon={ShieldCheck}
                        onClick={() => void inspectServerBackup(selectedServerBackup)}
                        loading={inspecting}
                        disabled={!selectedServerBackup}
                      >
                        重新预检
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".tar,.zst,.dump,.sql,.gz,.tgz"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void uploadAndInspectRestoreFile(f)
                          e.target.value = ''
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
                        <Button
                          variant="secondary"
                          icon={Upload}
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploading || Boolean(activeJob)}
                        >
                          {uploadFile ? '重新选择备份文件' : '选择本地备份包 (.tar / .dump.zst / .sql.gz / .sql)'}
                        </Button>
                        {uploadFile && (
                          <div className="min-w-0 flex-1 text-xs text-slate-700">
                            <div className="truncate font-mono font-semibold">{uploadFile.name}</div>
                            <div className="text-slate-500">{formatFileSize(uploadFile.size)}</div>
                          </div>
                        )}
                        {uploading && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => uploadAbortRef.current?.abort()}
                          >
                            取消上传
                          </Button>
                        )}
                      </div>

                      {uploading && (
                        <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3">
                          <div className="flex items-center justify-between text-xs font-medium text-sky-900">
                            <span>{uploadStageText}</span>
                            <span className="tabular-nums font-bold">{uploadPct}% {uploadEta > 0 ? `· ${formatEta(uploadEta)}` : ''}</span>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-sky-100">
                            <div className="h-full rounded-full bg-[#2F567E] transition-all" style={{ width: `${uploadPct}%` }} />
                          </div>
                          {uploadSpeed > 0 && (
                            <div className="mt-1 text-[11px] text-sky-700">实时上传速率：{formatSpeed(uploadSpeed)}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {inspectError && <Notice tone="danger" title="预检失败">{inspectError}</Notice>}

                  {inspectResult && (
                    <div className={`rounded-xl border p-4 ${inspectResult.valid ? 'border-emerald-200 bg-emerald-50/40' : 'border-rose-200 bg-rose-50/50'}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {inspectResult.valid ? (
                            <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600" />
                          ) : (
                            <AlertTriangle className="h-4.5 w-4.5 text-rose-600" />
                          )}
                          <span className="text-sm font-bold text-slate-900">
                            {inspectResult.valid ? '预检通过，可执行安全恢复' : '预检发现异常，已禁止还原'}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">SHA256: {inspectResult.sha256.slice(0, 16)}…</span>
                      </div>

                      <div className="mt-3 grid gap-2 text-xs text-slate-700 sm:grid-cols-3">
                        <div className="rounded-lg bg-white/80 px-3 py-2">
                          <div className="text-[11px] text-slate-400">归档格式</div>
                          <div className="font-semibold">{inspectResult.format}</div>
                        </div>
                        <div className="rounded-lg bg-white/80 px-3 py-2">
                          <div className="text-[11px] text-slate-400">数据库内容</div>
                          <div className="font-semibold">
                            {inspectResult.has_database
                              ? `${formatFileSize(inspectResult.db_size || inspectResult.size)}${inspectResult.table_count ? ` · ${inspectResult.table_count} 张表` : ''}`
                              : '无数据库'}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/80 px-3 py-2">
                          <div className="text-[11px] text-slate-400">MinIO 附件</div>
                          <div className="font-semibold">
                            {inspectResult.has_objects
                              ? `${inspectResult.objects_count || 0} 个 (${formatFileSize(inspectResult.objects_bytes || 0)})`
                              : '无附件数据'}
                          </div>
                        </div>
                      </div>

                      {inspectResult.warnings && inspectResult.warnings.length > 0 && (
                        <ul className="mt-2.5 list-disc space-y-1 pl-5 text-xs text-rose-700">
                          {inspectResult.warnings.map((w, idx) => <li key={idx}>{w}</li>)}
                        </ul>
                      )}

                      {inspectResult.valid && (
                        <div className="mt-3.5 space-y-2 border-t border-slate-200/70 pt-3">
                          <CheckboxRow
                            checked={createSafetySnapshot}
                            onChange={setCreateSafetySnapshot}
                            label="恢复前自动创建当前数据库安全快照（推荐）"
                            hint="如恢复异常或误操作，可直接在上方服务器备份列表一键回滚"
                          />
                          {inspectResult.has_objects && (
                            <>
                              <CheckboxRow
                                checked={restoreObjects}
                                onChange={setRestoreObjects}
                                label={`同步恢复包内 ${inspectResult.objects_count || 0} 个 MinIO 附件对象`}
                                hint="默认跳过已存在的同大小对象，安全无损补齐缺失附件"
                              />
                              {restoreObjects && (
                                <CheckboxRow
                                  checked={overwriteObjects}
                                  onChange={setOverwriteObjects}
                                  label="强制覆盖 MinIO 中同名附件"
                                />
                              )}
                            </>
                          )}
                          <CheckboxRow
                            checked={restoreAck}
                            onChange={setRestoreAck}
                            label="我已核对备份信息，确认覆盖当前数据库并自动补齐迁移"
                          />
                          <div className="pt-1">
                            <Button
                              variant="danger"
                              icon={RotateCcw}
                              onClick={() => void executeSafeRestore()}
                              loading={startingRestore}
                              disabled={!restoreAck || Boolean(activeJob)}
                            >
                              开始事务安全恢复
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </SectionCard>
            </div>
          </div>

          {/* 6. Recent Job History & Error Diagnostics */}
          {recentJobs.length > 0 && (
            <SectionCard
              title="最近备份与恢复任务记录"
              description="保留最近 30 次执行耗时、吞吐率与失败诊断详情"
            >
              <div className="space-y-2">
                {recentJobs.slice(0, 10).map((job) => (
                  <div key={job.id} className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StatusBadge tone={job.status === 'completed' ? 'emerald' : job.status === 'cancelled' ? 'amber' : 'rose'}>
                          {job.status === 'completed' ? '成功' : job.status === 'cancelled' ? '已取消' : '失败'}
                        </StatusBadge>
                        <span className="font-semibold text-slate-900">{jobTypeLabel(job.type)}</span>
                        {job.filename && <span className="font-mono text-slate-500">{job.filename}</span>}
                      </div>
                      <div className="flex items-center gap-3 text-slate-500">
                        <span>耗时 {formatDuration(job.duration_ms)}</span>
                        {job.speed_bps > 0 && <span>{formatSpeed(job.speed_bps)}</span>}
                        <span>{formatDateTime(job.started_at)}</span>
                        {(job.error || job.stderr_tail) && (
                          <button
                            type="button"
                            onClick={() => setShowStderrId(showStderrId === job.id ? null : job.id)}
                            className="font-semibold text-rose-600 hover:underline"
                          >
                            {showStderrId === job.id ? '收起诊断' : '查看诊断'}
                          </button>
                        )}
                      </div>
                    </div>
                    {showStderrId === job.id && (job.error || job.stderr_tail) && (
                      <div className="mt-2 rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-rose-200">
                        {job.error && <div className="mb-1 font-semibold text-rose-300">{job.error}</div>}
                        {job.stderr_tail && <pre className="max-h-40 overflow-auto whitespace-pre-wrap">{job.stderr_tail}</pre>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </SectionCard>
          )}
        </>
      )}
    </AdminShell>
  )
}
