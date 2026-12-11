'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ExternalLink, Loader2, Pencil, Save, X } from 'lucide-react'
import api from '@/lib/api'
import type { Channel } from '@/types'

interface ChannelQuickEditModalProps {
  channel: Channel | null
  onClose: () => void
  onSaved: (updated: Channel) => void
}

export function ChannelQuickEditModal({ channel, onClose, onSaved }: ChannelQuickEditModalProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [customName, setCustomName] = useState('')
  const [remark, setRemark] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!channel) return
    setName(channel.name || '')
    setDescription(channel.description || '')
    setCustomName(channel.custom_name || '')
    setRemark(channel.remark || '')
    setError('')
  }, [channel])

  if (!channel) return null

  const canRenameGlobal = channel.can_manage && channel.channel_type !== 'ai_private'

  const handleSave = async () => {
    if (saving) return
    if (canRenameGlobal && !name.trim()) {
      setError('会话/群聊名称不能为空')
      return
    }
    setSaving(true)
    setError('')
    try {
      let latest: Channel = channel
      if (canRenameGlobal && (name.trim() !== channel.name || description.trim() !== (channel.description || ''))) {
        const res = await api.put<Channel>(`/channels/${channel.id}`, {
          name: name.trim(),
          description: description.trim(),
        })
        if (res.code !== 0 || !res.data) {
          setError(res.message || '保存会话名称失败')
          return
        }
        latest = res.data
      }
      if (customName.trim() !== (channel.custom_name || '') || remark.trim() !== (channel.remark || '')) {
        const prefRes = await api.put<Channel>(`/channels/${channel.id}/preferences`, {
          custom_name: customName.trim(),
          remark: remark.trim(),
        })
        if (prefRes.code !== 0 || !prefRes.data) {
          setError(prefRes.message || '保存个人备注失败')
          return
        }
        latest = prefRes.data
      }
      onSaved(latest)
      onClose()
    } catch {
      setError('保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="编辑会话与备注"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Pencil className="h-4 w-4 text-[#07C160]" />
            <span>编辑会话与备注</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {canRenameGlobal && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  会话 / 群聊名称（所有成员可见）
                </label>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void handleSave()
                  }}
                  placeholder="输入会话名称"
                  className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#07C160]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  群简介 / 客户说明
                </label>
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="例如：客户跟进、订单型号或合作备注"
                  className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#07C160]"
                />
              </div>
            </>
          )}

          <div className={canRenameGlobal ? 'border-t border-slate-100 pt-3.5' : ''}>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              个人备注名（仅自己可见，列表优先展示）
            </label>
            <input
              value={customName}
              onChange={(event) => setCustomName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void handleSave()
              }}
              placeholder={`留空则显示原名称「${channel.name}」`}
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#07C160]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              个人备注说明
            </label>
            <textarea
              rows={2}
              value={remark}
              onChange={(event) => setRemark(event.target.value)}
              placeholder="记录客户偏好、联系人角色或跟进要点..."
              className="w-full resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#07C160]"
            />
          </div>

          {channel.linked_customer_id && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-100 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
              <span>已关联外贸 ERP 客户档案</span>
              <Link
                href="/trade?view=customers"
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
              >
                去客户管理编辑
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#07C160] px-4 text-xs font-semibold text-white hover:bg-[#06AD56] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            保存修改
          </button>
        </div>
      </div>
    </div>
  )
}
