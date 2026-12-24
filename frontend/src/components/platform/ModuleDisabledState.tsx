'use client'

import Link from 'next/link'
import { ArrowLeft, Layers, Lock, Settings2 } from 'lucide-react'
import { getStoredUser, isRealAdmin } from '@/lib/auth'
import { getCompanyModePreset, getModuleMeta } from './erpModuleRegistry'
import { usePlatform } from './PlatformProvider'

export interface ModuleDisabledStateProps {
  moduleKey: string
  title?: string
  message?: string
  compact?: boolean
}

export function ModuleDisabledState({
  moduleKey,
  title,
  message,
  compact = false,
}: ModuleDisabledStateProps) {
  const { mode, isModuleEnabled } = usePlatform()
  const meta = getModuleMeta(moduleKey)
  const modeMeta = getCompanyModePreset(mode)
  const admin = isRealAdmin(getStoredUser())
  const Icon = meta?.icon || Layers
  const moduleName = meta?.label || moduleKey
  const backHref = isModuleEnabled('erp_workspace') ? '/erp' : '/'

  return (
    <div
      className={`flex flex-col items-center justify-center px-4 text-center ${
        compact ? 'py-10' : 'min-h-[60vh] py-16'
      }`}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:p-8">
        <div className="relative mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
          <Icon className="h-7 w-7" />
          <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-amber-100 text-amber-700">
            <Lock className="h-3 w-3" />
          </span>
        </div>

        <h2 className="text-base font-semibold text-slate-900">
          {title || `「${moduleName}」模块当前未启用`}
        </h2>

        <p className="mt-2 text-sm leading-6 text-slate-500">
          {message ||
            `当前企业模式为「${modeMeta.label}」，该模块已处于隐藏关闭状态。关闭模块仅隐藏入口，不会删除任何历史业务数据。`}
        </p>

        {meta?.requires && meta.requires.length > 0 && (
          <div className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            前置依赖模块：
            {meta.requires
              .map((reqKey) => getModuleMeta(reqKey)?.label || reqKey)
              .join('、')}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          {admin ? (
            <Link
              href={`/admin/company?highlight=${encodeURIComponent(moduleKey)}`}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
            >
              <Settings2 className="h-4 w-4" />
              前往企业模式与模块中心开启
            </Link>
          ) : (
            <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs text-amber-800">
              如需使用「{moduleName}」，请联系系统管理员在企业配置中心开启。
            </div>
          )}
          <Link
            href={backHref}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            返回工作台
          </Link>
        </div>
      </div>
    </div>
  )
}

export default ModuleDisabledState
