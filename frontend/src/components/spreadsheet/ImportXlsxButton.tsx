'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Download, Lock, Upload, X } from 'lucide-react'
import api, { resolveApiPath } from '@/lib/api'
import { getActAsUser } from '@/lib/auth'
import type { ApiResponse, Sheet, Workbook } from '@/types'

export interface ImportResponse {
  sheet: Sheet
  sheet_id: number
  imported_rows: number
  imported_images?: number
  attachment_id?: number
  attachment_url?: string
}

export interface WorkbookImportResponse {
  workbook: Workbook
  first_sheet_id: number
  imported_rows: number
  imported_sheets: number
  imported_images?: number
  attachment_id?: number
  attachment_url?: string
}

interface UploadWorkbookXlsxOptions {
  onProgress?: (progress: number) => void
  folderId?: number | null
  workbookName?: string
  password?: string
}

export class ExcelPasswordError extends Error {
  readonly code: 'excel_password_required' | 'excel_password_incorrect'

  constructor(code: 'excel_password_required' | 'excel_password_incorrect', message?: string) {
    super(message || (code === 'excel_password_incorrect' ? 'Excel 打开密码不正确，请重新输入。' : '该 Excel 文件受密码保护，请输入打开密码。'))
    this.name = 'ExcelPasswordError'
    this.code = code
  }
}

export function isExcelPasswordError(error: unknown): error is ExcelPasswordError {
  return error instanceof ExcelPasswordError
}

interface Props {
  workbookId: string | number
  canImport: boolean
  onImported?: () => Promise<void> | void
  onError?: (message: string) => void
  variant?: 'fab' | 'menu-item'
}

export const EXCEL_IMPORT_EXTENSIONS = ['.xlsx', '.xlsm', '.xls', '.xltx', '.xltm'] as const
export const EXCEL_IMPORT_FORMATS_LABEL = 'XLSX、XLSM、XLS、XLTX、XLTM'
export const EXCEL_IMPORT_ACCEPT = [
  ...EXCEL_IMPORT_EXTENSIONS,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  'application/vnd.ms-excel.template.macroEnabled.12',
].join(',')

const EXCEL_IMPORT_MAX_BYTES = 50 * 1024 * 1024

export function getExcelImportExtension(filename: string) {
  const normalized = filename.trim().toLowerCase()
  return EXCEL_IMPORT_EXTENSIONS.find((extension) => normalized.endsWith(extension)) || null
}

export function isSupportedExcelImportFile(file: Pick<File, 'name'>) {
  return getExcelImportExtension(file.name) !== null
}

export function stripExcelImportExtension(filename: string) {
  const extension = getExcelImportExtension(filename)
  return extension ? filename.slice(0, -extension.length) : filename
}

export function ensureExcelDownloadFilename(filename: string) {
  return getExcelImportExtension(filename) ? filename : `${filename}.xlsx`
}

async function prepareExcelImportUpload(file: File, password?: string) {
  const extension = getExcelImportExtension(file.name)
  if (!extension) {
    throw new Error(`仅支持 ${EXCEL_IMPORT_FORMATS_LABEL} 格式。`)
  }
  if (file.size > EXCEL_IMPORT_MAX_BYTES) {
    throw new Error('文件大小不能超过 50MB。')
  }
  if (extension !== '.xls') {
    return { importFile: file, sourceFile: null as File | null }
  }

  try {
    const XLSX = await import('xlsx')
    const source = await file.arrayBuffer()
    const workbook = XLSX.read(source, {
      type: 'array',
      cellDates: true,
      cellFormula: true,
      cellStyles: true,
      cellNF: true,
      ...(password ? { password } : {}),
    })
    if (workbook.SheetNames.length === 0) {
      throw new Error('文件中没有可导入的工作表。')
    }
    const converted = XLSX.write(workbook, {
      type: 'array',
      bookType: 'xlsx',
      compression: true,
      cellStyles: true,
    }) as ArrayBuffer
    const importFile = new File(
      [converted],
      `${stripExcelImportExtension(file.name)}.xlsx`,
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
    )
    if (importFile.size > EXCEL_IMPORT_MAX_BYTES) {
      throw new Error('旧版 Excel 转换后超过 50MB，无法导入。')
    }
    return { importFile, sourceFile: file }
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.includes('50MB') || error.message.includes('工作表')) {
        throw error
      }
      if (/password|encrypt/i.test(error.message)) {
        if (/unsupported/i.test(error.message)) {
          throw new Error('该旧版 XLS 文件使用了受限加密方式，请先在 Excel 中解除密码或另存为 XLSX 后再导入。')
        }
        throw new ExcelPasswordError(password ? 'excel_password_incorrect' : 'excel_password_required')
      }
    }
    throw new Error('无法解析该 XLS 文件，请确认文件未损坏或未加密。')
  }
}

function parseFilenameFromDisposition(disposition: string | null, fallback: string) {
  if (!disposition) return fallback

  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1])
    } catch {
      return utf8Match[1]
    }
  }

  const plainMatch = disposition.match(/filename="?([^";]+)"?/i)
  return plainMatch?.[1] || fallback
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.URL.revokeObjectURL(url)
}

function parseUploadPayloadError(
  payload: ApiResponse<unknown> & { error_code?: string; data?: { row?: number } }
): never {
  if (payload.error_code === 'excel_password_required' || payload.error_code === 'excel_password_incorrect') {
    throw new ExcelPasswordError(payload.error_code, payload.message)
  }
  const rowMessage = payload.data && 'row' in payload.data && payload.data.row
    ? ` (error row: ${payload.data.row})`
    : ''
  throw new Error(`${payload.message || 'Import failed. Please try again later.'}${rowMessage}`)
}

export async function uploadWorkbookXlsx(
  workbookId: string | number,
  file: File,
  options: UploadWorkbookXlsxOptions = {}
) {
  const prepared = await prepareExcelImportUpload(file, options.password)

  const token = typeof window === 'undefined' ? null : localStorage.getItem('access_token')
  const actAs = getActAsUser()
  const formData = new FormData()
  formData.append('file', prepared.importFile)
  if (prepared.sourceFile) {
    formData.append('source_file', prepared.sourceFile)
  }
  if (options.password) {
    formData.append('password', options.password)
  }
  options.onProgress?.(0)

  const { status, responseText } = await new Promise<{ status: number; responseText: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', resolveApiPath(`/api/workbooks/${workbookId}/import/xlsx`))
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }
    if (actAs?.id) {
      xhr.setRequestHeader('X-Act-As-User-Id', String(actAs.id))
    }

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return
      options.onProgress?.(Math.round((event.loaded / event.total) * 100))
    }

    xhr.onload = () => resolve({ status: xhr.status, responseText: xhr.responseText })
    xhr.onerror = () => reject(new Error('Upload failed. Check your network connection and try again.'))
    xhr.onabort = () => reject(new Error('Upload was cancelled.'))
    xhr.send(formData)
  })

  let payload: (ApiResponse<ImportResponse> & { error_code?: string; data?: ImportResponse & { row?: number } }) | null = null
  try {
    payload = JSON.parse(responseText) as ApiResponse<ImportResponse> & { error_code?: string; data?: ImportResponse & { row?: number } }
  } catch {
    throw new Error(status >= 400 ? `导入失败 (HTTP ${status})` : '导入失败，服务端返回了无效响应。')
  }
  if (status < 200 || status >= 300 || payload.code !== 0 || !payload.data?.sheet_id) {
    parseUploadPayloadError(payload)
  }

  options.onProgress?.(100)
  return payload.data
}

export async function uploadNewWorkbookXlsx(
  file: File,
  options: UploadWorkbookXlsxOptions = {}
) {
  const prepared = await prepareExcelImportUpload(file, options.password)

  const token = typeof window === 'undefined' ? null : localStorage.getItem('access_token')
  const actAs = getActAsUser()
  const formData = new FormData()
  formData.append('file', prepared.importFile)
  if (prepared.sourceFile) {
    formData.append('source_file', prepared.sourceFile)
  }
  if (options.password) {
    formData.append('password', options.password)
  }
  if (options.folderId !== undefined && options.folderId !== null) {
    formData.append('folder_id', String(options.folderId))
  }
  if (options.workbookName?.trim()) {
    formData.append('workbook_name', options.workbookName.trim())
  }
  options.onProgress?.(0)

  const { status, responseText } = await new Promise<{ status: number; responseText: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', resolveApiPath('/api/workbooks/import/xlsx'))
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }
    if (actAs?.id) {
      xhr.setRequestHeader('X-Act-As-User-Id', String(actAs.id))
    }

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return
      options.onProgress?.(Math.round((event.loaded / event.total) * 100))
    }

    xhr.onload = () => resolve({ status: xhr.status, responseText: xhr.responseText })
    xhr.onerror = () => reject(new Error('Upload failed. Check your network connection and try again.'))
    xhr.onabort = () => reject(new Error('Upload was cancelled.'))
    xhr.send(formData)
  })

  let payload: (ApiResponse<WorkbookImportResponse> & { error_code?: string; data?: WorkbookImportResponse & { row?: number } }) | null = null
  try {
    payload = JSON.parse(responseText) as ApiResponse<WorkbookImportResponse> & { error_code?: string; data?: WorkbookImportResponse & { row?: number } }
  } catch {
    throw new Error(status >= 400 ? `导入失败 (HTTP ${status})` : '导入失败，服务端返回了无效响应。')
  }
  if (status < 200 || status >= 300 || payload.code !== 0 || !payload.data?.workbook?.id) {
    parseUploadPayloadError(payload)
  }

  options.onProgress?.(100)
  return payload.data
}

export function ExcelPasswordDialog({
  filename,
  error,
  busy,
  onSubmit,
  onCancel,
}: {
  filename: string
  error?: string
  busy?: boolean
  onSubmit: (password: string) => void
  onCancel: () => void
}) {
  const [password, setPassword] = useState('')
  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-950/45 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
      <form
        className="w-full max-w-sm rounded-xl bg-white p-5 shadow-2xl"
        onSubmit={(event) => {
          event.preventDefault()
          if (!password.trim() || busy) return
          onSubmit(password)
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Lock className="h-4 w-4 text-amber-600" />
            输入 Excel 打开密码
          </div>
          <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 truncate text-xs text-slate-500">文件：{filename}</p>
        <input
          autoFocus
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="请输入密码"
          className="mt-3 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
        />
        {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50">
            取消
          </button>
          <button type="submit" disabled={!password.trim() || busy} className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
            {busy ? '正在解密导入...' : '解锁并导入'}
          </button>
        </div>
      </form>
    </div>
  )
}

export default function ImportXlsxButton({ workbookId, canImport, onImported, onError, variant = 'fab' }: Props) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)
  const [downloadingTemplate, setDownloadingTemplate] = useState(false)
  const [progress, setProgress] = useState(0)
  const [pendingPasswordFile, setPendingPasswordFile] = useState<File | null>(null)
  const [passwordError, setPasswordError] = useState('')

  const reportError = (message: string) => {
    onError?.(message)
  }

  const handleTemplateDownload = async () => {
    setDownloadingTemplate(true)
    reportError('')
    try {
      const res = await api.download('/sheets/template')
      if (!res.ok) {
        let message = 'Failed to download template.'
        try {
          const payload = await res.json() as ApiResponse<unknown>
          if (payload.message) {
            message = payload.message
          }
        } catch {
          // Ignore JSON parse errors for non-JSON responses.
        }
        throw new Error(message)
      }

      const blob = await res.blob()
      const filename = parseFilenameFromDisposition(res.headers.get('content-disposition'), 'sheet_import_template.xlsx')
      triggerBrowserDownload(blob, filename)
    } catch (error) {
      reportError(error instanceof Error ? error.message : 'Failed to download template.')
    } finally {
      setDownloadingTemplate(false)
    }
  }

  const handleFileUpload = async (file: File, password?: string) => {
    if (!canImport) {
      reportError('当前账号没有导入 Excel 的权限。')
      return
    }

    setUploading(true)
    setProgress(0)
    reportError('')

    try {
      const result = await uploadWorkbookXlsx(workbookId, file, {
        onProgress: setProgress,
        password,
      })
      setPendingPasswordFile(null)
      setPasswordError('')
      await onImported?.()
      router.push(`/sheets/${workbookId}/${result.sheet_id}`)
    } catch (error) {
      if (isExcelPasswordError(error)) {
        setPendingPasswordFile(file)
        setPasswordError(error.code === 'excel_password_incorrect' ? error.message : '')
      } else {
        setPendingPasswordFile(null)
        setPasswordError('')
        reportError(error instanceof Error ? error.message : 'Import failed. Please try again later.')
      }
    } finally {
      setUploading(false)
      setTimeout(() => setProgress(0), 400)
      if (inputRef.current) {
        inputRef.current.value = ''
      }
    }
  }

  return (
    <>
      {variant === 'menu-item' ? (
        <>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={!canImport || uploading || downloadingTemplate}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
            title="导入 Excel 工作表（支持单元格图片与完整样式）"
            aria-label="导入 Excel 工作表"
          >
            <Upload className="h-4 w-4 shrink-0" />
            <span className="truncate">{uploading ? `正在导入 (${progress}%)` : '导入 Excel / XLS'}</span>
          </button>
          <button
            type="button"
            onClick={handleTemplateDownload}
            disabled={downloadingTemplate || uploading}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            title="下载 Excel 导入模板"
            aria-label="下载 Excel 导入模板"
          >
            <Download className="h-4 w-4 shrink-0 text-slate-500" />
            <span className="truncate">下载导入模板</span>
          </button>
          <input
            ref={inputRef}
            type="file"
            accept={EXCEL_IMPORT_ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) {
                void handleFileUpload(file)
              }
            }}
          />
        </>
      ) : (
        <>
          <div className="group relative">
            <span className="pointer-events-none absolute right-12 top-1/2 z-10 -translate-y-1/2 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-lg transition group-hover:opacity-100 group-focus-within:opacity-100">下载 Excel 导入模板</span>
            <button
              type="button"
              onClick={handleTemplateDownload}
              disabled={downloadingTemplate || uploading}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-lg transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              title="下载 Excel 导入模板"
              aria-label="下载 Excel 导入模板"
            >
              <Download className="h-4 w-4" />
            </button>
          </div>
          <div className="group relative">
            <span className="pointer-events-none absolute right-12 top-1/2 z-10 -translate-y-1/2 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-lg transition group-hover:opacity-100 group-focus-within:opacity-100">导入 Excel 工作表</span>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={!canImport || uploading || downloadingTemplate}
              className="relative flex h-10 w-10 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-indigo-700 shadow-lg transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
              title="导入 Excel 工作表"
              aria-label="导入 Excel 工作表"
            >
              <Upload className="h-4 w-4" />
              <input
                ref={inputRef}
                type="file"
                accept={EXCEL_IMPORT_ACCEPT}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) {
                    void handleFileUpload(file)
                  }
                }}
              />
            </button>
          </div>
          {uploading && (
            <div className="w-40 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                <span>Importing</span>
                <span>{progress}%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full rounded-full bg-indigo-500 transition-all duration-200" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
        </>
      )}
      {pendingPasswordFile && (
        <ExcelPasswordDialog
          filename={pendingPasswordFile.name}
          error={passwordError}
          busy={uploading}
          onCancel={() => {
            setPendingPasswordFile(null)
            setPasswordError('')
          }}
          onSubmit={(password) => {
            void handleFileUpload(pendingPasswordFile, password)
          }}
        />
      )}
    </>
  )
}
