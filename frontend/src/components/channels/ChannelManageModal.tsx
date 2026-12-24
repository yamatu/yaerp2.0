'use client'

import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArchiveRestore,
  Bot,
  Check,
  CheckCheck,
  DatabaseBackup,
  Download,
  Image as ImageIcon,
  Images,
  Info,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { WhatsAppAvatarImage } from '@/components/whatsapp/WhatsAppAvatarImage'
import { formatUserDisplayName } from '@/lib/formatUserName'
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from '@/lib/formValidation'
import type {
  AIAssistant,
  AuthUser,
  Channel,
  ChannelAIMember,
  ChannelBackup,
  ChannelBackupRestore,
  ChannelMember,
  User,
} from '@/types'

type ManageTab = 'general' | 'members' | 'bots' | 'backups' | 'danger'

interface ChannelManageModalProps {
  open: boolean
  channel: Channel | null
  currentUser: AuthUser | null
  isAdminUser: boolean
  // General
  name: string
  description: string
  onNameChange: (val: string) => void
  onDescriptionChange: (val: string) => void
  savingChannel: boolean
  onSaveChannel: () => Promise<void> | void
  uploadingAvatar: boolean
  onUploadAvatar: (file: File | null) => Promise<void> | void
  onOpenGalleryPicker: () => void
  // Members
  members: ChannelMember[]
  loadingMembers: boolean
  shareableUsers: User[]
  memberSearch: string
  onMemberSearchChange: (val: string) => void
  selectedMemberIds: number[]
  onToggleSelectedMember: (userId: number) => void
  onClearSelectedMembers: () => void
  addingMembers: boolean
  onAddMembers: () => Promise<void> | void
  removingMemberId: number | null
  onRemoveMember: (member: ChannelMember) => Promise<void> | void
  // AI Bots
  availableAssistants: AIAssistant[]
  channelAIMembers: ChannelAIMember[]
  loadingAssistants: boolean
  selectedAssistantIds: number[]
  onToggleSelectedAssistant: (assistantId: number) => void
  savingAssistants: boolean
  onSaveAIMembers: () => Promise<void> | void
  // Backups
  backups: ChannelBackup[]
  loadingBackups: boolean
  creatingBackup: boolean
  onCreateBackup: () => Promise<void> | void
  restoringBackupId: number | null
  onRestoreBackup: (backup: ChannelBackup) => Promise<void> | void
  deletingBackupId: number | null
  onDeleteBackup: (backup: ChannelBackup) => Promise<void> | void
  selectedBackupId: number | null
  backupRestores: ChannelBackupRestore[]
  onLoadBackupRestores: (backupId: number) => Promise<void> | void
  // Danger & Lifecycle
  onDeleteChannel: () => Promise<void> | void
  onClose: () => void
  // Helpers
  initials: (name: string) => string
  formatFileSize: (size: number) => string
  formatTime: (iso: string) => string
}

export function ChannelManageModal({
  open,
  channel,
  currentUser,
  isAdminUser,
  name,
  description,
  onNameChange,
  onDescriptionChange,
  savingChannel,
  onSaveChannel,
  uploadingAvatar,
  onUploadAvatar,
  onOpenGalleryPicker,
  members,
  loadingMembers,
  shareableUsers,
  memberSearch,
  onMemberSearchChange,
  selectedMemberIds,
  onToggleSelectedMember,
  onClearSelectedMembers,
  addingMembers,
  onAddMembers,
  removingMemberId,
  onRemoveMember,
  availableAssistants,
  channelAIMembers,
  loadingAssistants,
  selectedAssistantIds,
  onToggleSelectedAssistant,
  savingAssistants,
  onSaveAIMembers,
  backups,
  loadingBackups,
  creatingBackup,
  onCreateBackup,
  restoringBackupId,
  onRestoreBackup,
  deletingBackupId,
  onDeleteBackup,
  selectedBackupId,
  backupRestores,
  onLoadBackupRestores,
  onDeleteChannel,
  onClose,
  initials,
  formatFileSize,
  formatTime,
}: ChannelManageModalProps) {
  const [activeTab, setActiveTab] = useState<ManageTab>('general')
  const [existingMemberSearch, setExistingMemberSearch] = useState('')
  const [confirmDeleteText, setConfirmDeleteText] = useState('')
  const [deletingChannel, setDeletingChannel] = useState(false)
  const [nameError, setNameError] = useState('')
  const generalFormRef = useRef<HTMLDivElement>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const memberCount = Math.max(members.length, channel?.member_count || 0, 1)

  const memberIdSet = useMemo(() => new Set(members.map((m) => m.user_id)), [members])

  const filteredExistingMembers = useMemo(() => {
    const q = existingMemberSearch.trim().toLowerCase()
    if (!q) return members
    return members.filter((m) => `${m.username} ${m.email || ''}`.toLowerCase().includes(q))
  }, [existingMemberSearch, members])

  const filteredCandidates = useMemo(() => {
    const q = memberSearch.trim().toLowerCase()
    return shareableUsers.filter((u) => {
      if (memberIdSet.has(u.id)) return false
      if (!q) return true
      return `${u.username} ${u.email || ''}`.toLowerCase().includes(q)
    })
  }, [memberIdSet, memberSearch, shareableUsers])

  const generalDirty = Boolean(
    channel &&
      (name.trim() !== (channel.name || '').trim() ||
        description.trim() !== (channel.description || '').trim()),
  )

  const botsDirty = useMemo(() => {
    const saved = new Set(channelAIMembers.map((a) => a.assistant_id))
    if (saved.size !== selectedAssistantIds.length) return true
    return selectedAssistantIds.some((id) => !saved.has(id))
  }, [channelAIMembers, selectedAssistantIds])

  const currentChannelBackups = useMemo(
    () => backups.filter((b) => channel && b.source_channel_id === channel.id),
    [backups, channel],
  )

  if (!open || !channel) return null

  const tabs: Array<{ id: ManageTab; label: string; icon: typeof Info; badge?: number; danger?: boolean }> = [
    { id: 'general', label: '基本信息', icon: Info },
    { id: 'members', label: '成员管理', icon: Users, badge: memberCount },
    { id: 'bots', label: 'AI 机器人', icon: Bot, badge: selectedAssistantIds.length },
    { id: 'backups', label: '备份与恢复', icon: DatabaseBackup, badge: backups.length },
    { id: 'danger', label: '危险操作', icon: ShieldAlert, danger: true },
  ]

  const executeDelete = async () => {
    if (deletingChannel) return
    setDeletingChannel(true)
    try {
      await onDeleteChannel()
    } finally {
      setDeletingChannel(false)
      setConfirmDeleteText('')
    }
  }

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="flex h-[90dvh] sm:h-[640px] sm:max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border border-slate-200/90 bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0">
        {/* Clean Top Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#2F567E] text-white shadow-2xs">
              <WhatsAppAvatarImage
                src={channel.avatar_url}
                alt={channel.name}
                fallback={<span className="text-xs font-bold">{initials(channel.name)}</span>}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-bold text-slate-900">管理频道 · {channel.name}</h2>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                <span>{memberCount} 位成员</span>
                <span className="text-slate-300">·</span>
                <span>{channelAIMembers.length} 个 AI 助手</span>
                <span className="text-slate-300">·</span>
                <span>{currentChannelBackups.length} 份本频道备份</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            title="关闭"
            aria-label="关闭频道管理"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mobile Horizontal Tab Strip (< md) */}
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200/80 bg-slate-50/80 px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:hidden">
          {tabs.map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? tab.danger
                      ? 'bg-rose-600 text-white shadow-2xs'
                      : 'bg-[#2F567E] text-white shadow-2xs'
                    : tab.danger
                      ? 'text-rose-600 hover:bg-rose-50'
                      : 'text-slate-600 hover:bg-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {typeof tab.badge === 'number' && (
                  <span
                    className={`rounded-full px-1.5 text-[10px] tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* 2-Column Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Desktop Left Settings Sidebar */}
          <aside className="hidden w-48 shrink-0 flex-col justify-between border-r border-slate-200/80 bg-slate-50/60 p-2.5 md:flex">
            <nav className="space-y-1">
              {tabs
                .filter((t) => !t.danger)
                .map((tab) => {
                  const Icon = tab.icon
                  const active = activeTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition ${
                        active
                          ? 'bg-[#2F567E] text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{tab.label}</span>
                      </span>
                      {typeof tab.badge === 'number' && (
                        <span
                          className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                            active ? 'bg-white/20 text-white' : 'bg-slate-200/70 text-slate-600'
                          }`}
                        >
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  )
                })}
            </nav>

            <div className="border-t border-slate-200/80 pt-2">
              <button
                type="button"
                onClick={() => setActiveTab('danger')}
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition ${
                  activeTab === 'danger'
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'text-rose-600 hover:bg-rose-50'
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>危险操作</span>
              </button>
            </div>
          </aside>

          {/* Right Scrollable Content Pane */}
          <div className="app-scroll min-w-0 flex-1 overflow-y-auto p-5">
            {/* TAB 1: GENERAL */}
            {activeTab === 'general' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">频道基本信息</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    设置频道头像、名称与用途说明，修改后所有成员即时可见。
                  </p>
                </div>

                {/* Avatar Card */}
                <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200/90 bg-slate-50/60 p-4">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#2F567E] text-white shadow-xs">
                    <WhatsAppAvatarImage
                      src={channel.avatar_url}
                      alt={channel.name}
                      fallback={<span className="text-lg font-bold">{initials(channel.name)}</span>}
                    />
                  </div>
                  <div className="min-w-[10rem] flex-1">
                    <div className="text-xs font-semibold text-slate-900">频道头像</div>
                    <div className="mt-0.5 text-[11px] leading-5 text-slate-500">
                      支持上传本地图片，或直接从团队图库选择产品/客户标识。
                    </div>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => {
                        void onUploadAvatar(event.target.files?.[0] || null)
                        event.target.value = ''
                      }}
                    />
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        disabled={uploadingAvatar}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        {uploadingAvatar ? '上传中…' : '上传图片'}
                      </button>
                      <button
                        type="button"
                        onClick={onOpenGalleryPicker}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
                      >
                        <Images className="h-3.5 w-3.5" />
                        从图库选择
                      </button>
                    </div>
                  </div>
                </div>

                {/* Name & Description Form */}
                <div ref={generalFormRef} className="space-y-3.5">
                  <div>
                    <label className="mb-1.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                      <span>
                        频道名称<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
                      </span>
                      {isBlank(name) && !nameError && (
                        <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
                      )}
                    </label>
                    <input
                      value={name}
                      onChange={(e) => {
                        const next = e.target.value
                        onNameChange(next)
                        if (nameError && !isBlank(next)) setNameError('')
                      }}
                      placeholder="例如：博睿凯订单协作群"
                      {...requiredFieldDataAttrs(Boolean(nameError), isBlank(name))}
                      className={`h-10 w-full rounded-lg border px-3 text-sm text-slate-900 outline-none transition ${requiredFieldClass({
                        error: Boolean(nameError),
                        missing: isBlank(name),
                        normalClass: 'border-slate-200 bg-white focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/15',
                      })}`}
                    />
                    {nameError && (
                      <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                        {nameError}
                      </span>
                    )}
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">频道说明</label>
                    <textarea
                      rows={3}
                      value={description}
                      onChange={(e) => onDescriptionChange(e.target.value)}
                      placeholder="描述该频道负责的业务、客户或协作约定（可选）"
                      className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/15"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3">
                  <span className="text-xs text-slate-500">
                    {generalDirty ? (
                      <span className="font-medium text-amber-700">检测到未保存的名称/说明修改</span>
                    ) : (
                      '频道基本信息已同步'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (isBlank(name)) {
                        setNameError('请输入频道名称')
                        focusFirstInvalidAfterRender(() => generalFormRef.current)
                        return
                      }
                      setNameError('')
                      void onSaveChannel()
                    }}
                    disabled={savingChannel || !generalDirty}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#244668] disabled:opacity-45"
                  >
                    {savingChannel ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    {savingChannel ? '保存中…' : '保存基本信息'}
                  </button>
                </div>
              </div>
            )}

            {/* TAB 2: MEMBERS */}
            {activeTab === 'members' && (
              <div className="space-y-5">
                {/* Current Members */}
                <div>
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        当前成员 <span className="ml-1 font-normal text-slate-400">({members.length} 人)</span>
                      </h3>
                      <p className="text-[11px] text-slate-500">管理已加入本频道的同事权限与进退群</p>
                    </div>
                    {members.length > 4 && (
                      <div className="relative w-48">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          value={existingMemberSearch}
                          onChange={(e) => setExistingMemberSearch(e.target.value)}
                          placeholder="筛选已加入成员"
                          className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2 text-xs outline-none focus:border-[#2F567E] focus:bg-white"
                        />
                      </div>
                    )}
                  </div>

                  {loadingMembers && members.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 px-4 py-6 text-xs text-slate-400">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      正在加载频道成员...
                    </div>
                  ) : filteredExistingMembers.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-400">
                      {existingMemberSearch ? '没有匹配的成员' : '暂无成员记录'}
                    </div>
                  ) : (
                    <div className="grid max-h-56 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                      {filteredExistingMembers.map((member) => (
                        <div
                          key={member.user_id}
                          className="flex min-w-0 items-center gap-2.5 rounded-xl border border-slate-200/90 bg-white px-3 py-2"
                        >
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#2F567E]/10 text-xs font-bold text-[#2F567E]">
                            {member.avatar ? (
                              <img src={member.avatar} alt="" className="h-full w-full object-cover" />
                            ) : (
                              initials(member.username)
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-slate-900">
                                {formatUserDisplayName(member.username)}
                              </span>
                              {member.role === 'owner' && (
                                <span className="shrink-0 rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                                  创建者
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-slate-400">{member.email || '团队成员'}</div>
                          </div>
                          {member.role !== 'owner' && (
                            <button
                              type="button"
                              onClick={() => void onRemoveMember(member)}
                              disabled={removingMemberId === member.user_id}
                              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                              title="移出频道"
                            >
                              {removingMemberId === member.user_id ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <X className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Invite New Members */}
                <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 p-4">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <UserPlus className="h-3.5 w-3.5 text-[#2F567E]" />
                      邀请同事加入频道
                    </div>
                    {selectedMemberIds.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearSelectedMembers}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                      >
                        清空已选 ({selectedMemberIds.length})
                      </button>
                    )}
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      value={memberSearch}
                      onChange={(e) => onMemberSearchChange(e.target.value)}
                      placeholder="按姓名或邮箱搜索未加入的员工..."
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 outline-none focus:border-[#2F567E]"
                    />
                  </div>

                  <div className="mt-2.5 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                    {filteredCandidates.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs text-slate-400">
                        {memberSearch ? '没有找到匹配的同事' : '所有可邀请员工均已在频道中'}
                      </div>
                    ) : (
                      filteredCandidates.map((user) => {
                        const selected = selectedMemberIds.includes(user.id)
                        return (
                          <button
                            key={user.id}
                            type="button"
                            onClick={() => onToggleSelectedMember(user.id)}
                            className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition ${
                              selected ? 'bg-[#2F567E]/[0.06]' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[11px] font-semibold text-slate-600">
                              {initials(user.username)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-semibold text-slate-800">{formatUserDisplayName(user.username)}</div>
                              <div className="truncate text-[11px] text-slate-400">{user.email}</div>
                            </div>
                            <span
                              className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition ${
                                selected
                                  ? 'border-[#2F567E] bg-[#2F567E] text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {selected && <Check className="h-3 w-3" />}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      已勾选 <strong className="text-slate-800">{selectedMemberIds.length}</strong> 位同事
                    </span>
                    <button
                      type="button"
                      onClick={() => void onAddMembers()}
                      disabled={addingMembers || selectedMemberIds.length === 0}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#244668] disabled:opacity-40"
                    >
                      {addingMembers ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                      批量添加成员
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: AI BOTS */}
            {activeTab === 'bots' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">频道 AI 机器人</h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      启用后，频道成员可在输入框直接 @机器人 协同分析订单、表格或总结聊天记录。
                    </p>
                  </div>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums">
                    已启用 {selectedAssistantIds.length} / {availableAssistants.length}
                  </span>
                </div>

                {loadingAssistants ? (
                  <div className="flex items-center gap-2 py-8 text-xs text-slate-400">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    正在加载可用 AI 助手...
                  </div>
                ) : availableAssistants.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-400">
                    暂无已启用的 AI 助手，请先在「管理后台 → AI 配置」中添加模型。
                  </div>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {availableAssistants.map((assistant) => {
                      const selected = selectedAssistantIds.includes(assistant.id)
                      return (
                        <button
                          key={assistant.id}
                          type="button"
                          onClick={() => onToggleSelectedAssistant(assistant.id)}
                          className={`flex min-w-0 items-start gap-3 rounded-xl border p-3 text-left transition ${
                            selected
                              ? 'border-[#2F567E] bg-[#2F567E]/[0.05] shadow-2xs'
                              : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                          }`}
                        >
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                              selected ? 'bg-[#2F567E] text-white' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            <Bot className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-slate-900">{assistant.name}</span>
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-500">
                              {assistant.description || assistant.model}
                            </p>
                            <span className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                              {assistant.model}
                            </span>
                          </div>
                          <div
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                              selected
                                ? 'border-[#2F567E] bg-[#2F567E] text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}

                <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3">
                  <span className="text-xs text-slate-500">
                    {botsDirty ? (
                      <span className="font-medium text-amber-700">机器人列表已变更，请点击保存生效</span>
                    ) : (
                      '机器人配置已同步'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => void onSaveAIMembers()}
                    disabled={savingAssistants || loadingAssistants || !botsDirty}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#244668] disabled:opacity-45"
                  >
                    {savingAssistants ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    {savingAssistants ? '保存中…' : '保存机器人配置'}
                  </button>
                </div>
              </div>
            )}

            {/* TAB 4: BACKUPS */}
            {activeTab === 'backups' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">频道聊天备份与恢复</h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      完整归档当前频道的消息、引用回复与图片附件，支持随时下载或恢复到本频道。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onCreateBackup()}
                    disabled={creatingBackup}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#244668] disabled:opacity-50"
                  >
                    {creatingBackup ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <DatabaseBackup className="h-3.5 w-3.5" />
                    )}
                    {creatingBackup ? '正在备份…' : '立即创建备份'}
                  </button>
                </div>

                {loadingBackups ? (
                  <div className="flex items-center gap-2 py-8 text-xs text-slate-400">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    正在读取备份列表...
                  </div>
                ) : backups.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-xs text-slate-400">
                    暂无频道备份记录，点击右上角「立即创建备份」即可一键生成。
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {backups.map((backup) => {
                      const isCurrent = backup.source_channel_id === channel.id
                      const canDelete = Boolean(
                        currentUser && (isAdminUser || backup.created_by === currentUser.id),
                      )
                      return (
                        <div
                          key={backup.id}
                          className={`rounded-xl border p-3.5 transition ${
                            isCurrent ? 'border-[#2F567E]/30 bg-[#2F567E]/[0.03]' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-bold text-slate-900">
                                  {backup.source_channel_name}
                                </span>
                                {isCurrent && (
                                  <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                                    当前频道
                                  </span>
                                )}
                                <span
                                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                    backup.verified_at
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-amber-50 text-amber-700'
                                  }`}
                                >
                                  <CheckCheck className="h-3 w-3" />
                                  {backup.verified_at ? 'SHA-256 已校验' : '恢复前自动校验'}
                                </span>
                              </div>
                              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                                {backup.message_count} 条消息 · {formatFileSize(backup.size)} ·{' '}
                                {formatTime(backup.created_at)} · 创建人 {backup.created_by_name || '已删除账号'}
                                {backup.restore_count > 0 ? ` · 已恢复 ${backup.restore_count} 次` : ''}
                              </div>
                            </div>

                            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                              <a
                                href={backup.download_url}
                                download={backup.filename}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Download className="h-3 w-3" />
                                下载
                              </a>
                              <button
                                type="button"
                                onClick={() => void onRestoreBackup(backup)}
                                disabled={restoringBackupId === backup.id}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                {restoringBackupId === backup.id ? (
                                  <RefreshCw className="h-3 w-3 animate-spin" />
                                ) : (
                                  <ArchiveRestore className="h-3 w-3" />
                                )}
                                恢复
                              </button>
                              <button
                                type="button"
                                onClick={() => void onLoadBackupRestores(backup.id)}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                title="查看恢复历史"
                              >
                                <RotateCcw className="h-3 w-3" />
                                记录
                              </button>
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteBackup(backup)}
                                  disabled={deletingBackupId === backup.id}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                                  title="删除备份"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {selectedBackupId === backup.id && (
                            <div className="mt-2.5 border-t border-slate-200/80 pt-2">
                              {backupRestores.length === 0 ? (
                                <div className="text-[11px] text-slate-400">该备份尚未执行过恢复操作。</div>
                              ) : (
                                backupRestores.map((restore) => (
                                  <div
                                    key={restore.id}
                                    className="flex items-center justify-between gap-2 py-1 text-[11px] text-slate-600"
                                  >
                                    <span className="truncate">
                                      恢复至 {restore.target_channel_name || '已删除频道'} · {restore.message_count} 条
                                    </span>
                                    <span className="shrink-0 text-slate-400">
                                      {restore.restored_by_name || '已删除账号'} · {formatTime(restore.created_at)}
                                    </span>
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 5: DANGER ZONE */}
            {activeTab === 'danger' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-rose-700">危险操作区域</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    以下操作不可撤销，建议在删除前先前往「备份与恢复」创建一份频道归档。
                  </p>
                </div>

                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
                      <AlertTriangle className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-rose-900">永久删除频道「{channel.name}」</h4>
                      <p className="mt-1 text-[11px] leading-5 text-rose-800/80">
                        将一并移除频道内的所有聊天消息与成员关系（已创建的聊天备份文件仍保留在服务器备份列表中）。
                      </p>
                      <div className="mt-3">
                        <label className="mb-1 block text-[11px] font-medium text-rose-900">
                          请输入频道名称 <span className="font-mono font-bold">{channel.name}</span> 以确认删除：
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            value={confirmDeleteText}
                            onChange={(e) => setConfirmDeleteText(e.target.value)}
                            placeholder={channel.name}
                            className="h-9 min-w-[180px] flex-1 rounded-lg border border-rose-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-rose-400"
                          />
                          <button
                            type="button"
                            disabled={deletingChannel || confirmDeleteText.trim() !== channel.name.trim()}
                            onClick={() => void executeDelete()}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {deletingChannel ? '删除中…' : '确认永久删除'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Clean Bottom Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200/80 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
