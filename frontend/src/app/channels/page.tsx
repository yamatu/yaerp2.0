'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  BellOff,
  Bot,
  Camera,
  Check,
  CheckSquare,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  DatabaseBackup,
  Download,
  Eye,
  EyeOff,
  FileText,
  FileUp,
  Folder,
  FlipHorizontal2,
  FlipVertical2,
  GripVertical,
  Globe2,
  Hash,
  Home,
  Image as ImageIcon,
  ImagePlus,
  Images,
  Languages,
  LogOut,
  MessageSquare,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Send,
  Settings,
  Share2,
  SlidersHorizontal,
  Smile,
  Square,
  Table2,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  Undo2,
  X,
} from 'lucide-react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import { EmojiPickerPopover } from '@/components/chat/EmojiPickerPopover'
import { ChannelBatchForwardModal } from '@/components/channels/ChannelBatchForwardModal'
import { ChannelInfoDrawer } from '@/components/channels/ChannelInfoDrawer'
import { ChannelQuickEditModal } from '@/components/channels/ChannelQuickEditModal'
import { WhatsAppAvatarImage } from '@/components/whatsapp/WhatsAppAvatarImage'
import AIMessageContent from '@/components/ai/AIMessageContent'
import { useWorkbooks } from '@/hooks/useSheet'
import { useFileManager } from '@/hooks/useFileManager'
import { isBooleanPreference, isNullablePositiveIntegerPreference, useUserPreference } from '@/hooks/useUserPreference'
import api from '@/lib/api'
import { getStoredUser, isAdmin } from '@/lib/auth'
import { notifyDataChanged } from '@/lib/dataEvents'
import { consumeReturnTarget } from '@/lib/returnNavigation'
import { imageThumbnailUrl, imageTransformLabel, transformRemoteImage, type ImageTransform } from '@/lib/imageTransform'
import { FilePreviewModal, type FilePreviewItem } from '@/components/ui/FilePreviewModal'
import { matchesWhatsAppChat, matchesWhatsAppSearch, normalizeWhatsAppSearchText } from '@/lib/whatsappSearch'
import { wsClient } from '@/lib/ws'
import { COARSE_POINTER_QUERY, MOBILE_QUERY, matchesMedia, useBodyClass, useHistoryLayer, useKeyboardViewport, useLongPress, useMediaQuery } from '@/hooks/useMobileGestures'
import type { AIAssistant, Channel, ChannelAIAskResult, ChannelAIMember, ChannelBackup, ChannelBackupRestore, ChannelMember, ChannelMessage, ChannelMessageSearchResult, GalleryDirectory, GalleryImage, PageData, Sheet, User, WhatsAppAccount, WhatsAppChannelLink, WhatsAppChat, WhatsAppContactSyncResult, WhatsAppHistorySyncResult, Workbook, WorkbookImportResult } from '@/types'

const API_BASE = process.env.NEXT_PUBLIC_API_URL || '/api'

function getChannelAIProgress(elapsedSeconds: number) {
  if (elapsedSeconds < 3) return { label: '正在理解频道问题', progress: 20 + elapsedSeconds * 6 }
  if (elapsedSeconds < 8) return { label: '正在读取消息与附件', progress: 40 + (elapsedSeconds - 3) * 5 }
  if (elapsedSeconds < 18) return { label: '正在分析表格或执行工具', progress: 65 + (elapsedSeconds - 8) * 1.8 }
  return { label: '正在整理频道回答', progress: Math.min(94, 83 + Math.floor((elapsedSeconds - 18) / 4)) }
}

interface PendingTable {
  workbook: Workbook
  sheet?: Sheet
}

interface ContextMenuState {
  x: number
  y: number
  kind: 'message' | 'composer' | 'channel'
  message?: ChannelMessage
  channel?: Channel
  /** Phones get the menu as a bottom action sheet instead of a popover. */
  sheet?: boolean
}

function channelDisplayName(channel: Channel) {
  return channel.custom_name?.trim() || channel.name
}

// Below lg the channel list and the conversation are stacked screens.
const COMPACT_LAYOUT_QUERY = '(max-width: 1023px)'

function prefersActionSheet() {
  return matchesMedia(MOBILE_QUERY) || matchesMedia(COARSE_POINTER_QUERY)
}


type SidebarSearchMode = 'channels' | 'history'
type ChannelFilterTab = 'all' | 'unread' | 'group' | 'ai'
type HistoryMatchMode = 'contains' | 'exact' | 'regex'
type HistoryMessageType = 'all' | 'text' | 'image'
type GalleryPickerMode = 'message' | 'channel-avatar'
const CHANNEL_QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '👌', '🙏']

function formatBubbleClock(iso?: string) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatDayPill(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(d, now)) return `今天 ${formatBubbleClock(iso)}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (sameDay(d, yesterday)) return `昨天 ${formatBubbleClock(iso)}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${formatBubbleClock(iso)}`
}

function channelStorageKey(userId: number, suffix: string) {
  return `yaerp:channels:${userId}:${suffix}`
}

function readChannelSoundSetting(userId: number | null) {
  if (typeof window === 'undefined' || !userId) return true
  return localStorage.getItem(channelStorageKey(userId, 'sound-enabled')) !== 'false'
}

function readStoredNumber(key: string) {
  if (typeof window === 'undefined') return null
  const raw = localStorage.getItem(key)
  if (raw === null || raw === '') return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

function hasDraggedFiles(dataTransfer: DataTransfer) {
  return Array.from(dataTransfer.types || []).includes('Files')
}

function authHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {}
  const headers: Record<string, string> = {}
  const token = localStorage.getItem('access_token')
  if (token) headers['Authorization'] = `Bearer ${token}`
  try {
    const raw = localStorage.getItem('yaerp:act_as_user')
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: number }
      if (typeof parsed?.id === 'number' && parsed.id > 0) {
        headers['X-Act-As-User-Id'] = String(parsed.id)
      }
    }
  } catch {
    // ignore malformed storage
  }
  return headers
}

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatChannelTime(value: string) {
  const date = new Date(value)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function formatFileSize(size: number) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

function isImageMessage(message: ChannelMessage) {
  return Boolean(message.attachment_url && message.attachment_mime_type?.startsWith('image/'))
}

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || '#'
}

function messagePreview(message: ChannelMessage) {
  if (message.recalled_at) return '消息已撤回'
  return message.content || message.attachment_filename || message.linked_sheet_name || message.linked_workbook_name || message.linked_summary_title || '消息'
}

function canRecallMessage(message: ChannelMessage, currentUserId: number | null) {
	return message.sender_type === 'user'
    && currentUserId === message.sender_id
    && !message.recalled_at
    && Date.now() - new Date(message.created_at).getTime() <= 3 * 60 * 1000
}

function canEditMessage(message: ChannelMessage, currentUserId: number | null) {
  return message.sender_type === 'user'
    && currentUserId === message.sender_id
    && !message.recalled_at
    && Boolean(message.content)
    && Date.now() - new Date(message.created_at).getTime() <= 3 * 60 * 1000
}

function isExcelWorkbookMessage(message: ChannelMessage) {
  const filename = message.attachment_filename?.toLowerCase() || ''
  const mimeType = message.attachment_mime_type?.toLowerCase() || ''
  return Boolean(message.attachment_url && (
    ['.xlsx', '.xlsm', '.xltx', '.xltm'].some((extension) => filename.endsWith(extension))
    || mimeType.includes('spreadsheetml')
    || mimeType.includes('macroenabled')
  ))
}

function sameMessages(left: ChannelMessage[], right: ChannelMessage[]) {
  if (left.length !== right.length) return false
  return left.every((message, index) => {
    const next = right[index]
    return message.id === next.id
      && message.content === next.content
      && message.sender_type === next.sender_type
      && message.assistant_id === next.assistant_id
      && message.attachment_url === next.attachment_url
      && message.attachment_filename === next.attachment_filename
      && message.linked_workbook_id === next.linked_workbook_id
      && message.linked_sheet_id === next.linked_sheet_id
      && message.linked_summary_id === next.linked_summary_id
      && message.reply_to_message_id === next.reply_to_message_id
      && message.reply_content === next.reply_content
	  && message.reply_external_message_id === next.reply_external_message_id
	  && message.reply_snapshot_sender === next.reply_snapshot_sender
	  && message.reply_snapshot_content === next.reply_snapshot_content
	  && message.reply_recalled_at === next.reply_recalled_at
	  && message.recalled_at === next.recalled_at
	  && message.edited_at === next.edited_at
	  && message.translated_content === next.translated_content
	  && message.staff_read_count === next.staff_read_count
	  && message.staff_read_names === next.staff_read_names
	  && message.whatsapp_ack === next.whatsapp_ack
	  && message.whatsapp_direction === next.whatsapp_direction
	  && JSON.stringify(message.reactions || []) === JSON.stringify(next.reactions || [])
  })
}

function MessageReadReceipts({ message, isMine }: { message: ChannelMessage; isMine?: boolean }) {
  const timeText = formatBubbleClock(message.created_at)
  const readCount = message.sender_type === 'user' ? message.staff_read_count : 0
  const readTitle = readCount > 0
    ? `已读：${message.staff_read_names || `${readCount} 人`}`
    : '已发送'

  return (
    <span
      title={isMine ? readTitle : undefined}
      className={`inline-flex select-none items-center gap-1 text-[10.5px] leading-none tabular-nums ${
        isMine ? 'text-[#2481CC]/80' : 'text-slate-400'
      }`}
    >
      {message.edited_at && <span className="opacity-80">已编辑</span>}
      <span>{timeText}</span>
      {isMine && message.sender_type === 'user' && (
        <span className={`inline-flex items-center gap-0.5 ${readCount > 0 ? 'text-[#2481CC]' : 'text-slate-400'}`}>
          {readCount > 0 ? <CheckCheck className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          {readCount > 1 && <span className="text-[9.5px] font-semibold">{readCount}</span>}
        </span>
      )}
    </span>
  )
}

export default function ChannelsPage() {
  const { workbooks } = useWorkbooks()
  const tableFileManager = useFileManager()
  const [currentUser] = useState(() => getStoredUser())
  const [channels, setChannels] = useState<Channel[]>([])
  const [activeChannelId, setActiveChannelId] = useState<number | null>(() => {
    const user = getStoredUser()
    return user ? readStoredNumber(channelStorageKey(user.id, 'active-channel')) : null
  })
  const [messages, setMessages] = useState<ChannelMessage[]>([])
  const [directories, setDirectories] = useState<GalleryDirectory[]>([])
  const [currentUserId] = useState<number | null>(() => getStoredUser()?.id || null)
  const [tablePickerOnlyMine, setTablePickerOnlyMine, tablePickerOnlyMineLoaded] = useUserPreference(
    currentUserId,
    'channels.table-picker-only-mine',
    false,
    isBooleanPreference
  )
  const [rememberedTableFolderId, setRememberedTableFolderId, rememberedTableFolderLoaded] = useUserPreference<number | null>(
    currentUserId,
    'channels.table-picker-folder-id',
    null,
    isNullablePositiveIntegerPreference
  )
  const [rememberedTableWorkbookId, setRememberedTableWorkbookId, rememberedTableWorkbookLoaded] = useUserPreference<number | null>(
    currentUserId,
    'channels.table-picker-workbook-id',
    null,
    isNullablePositiveIntegerPreference
  )
  const [loadingChannels, setLoadingChannels] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [showScrollToLatest, setShowScrollToLatest] = useState(false)
  const [sending, setSending] = useState(false)
  const [creatingChannel, setCreatingChannel] = useState(false)
  const [forwarding, setForwarding] = useState(false)
  const [pinningChannelId, setPinningChannelId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [notificationSettingsOpen, setNotificationSettingsOpen] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(() => readChannelSoundSetting(getStoredUser()?.id || null))

  const [channelSearch, setChannelSearch] = useState('')
  const [sidebarSearchMode, setSidebarSearchMode] = useState<SidebarSearchMode>('channels')
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false)
  const [inChatSearchQuery, setInChatSearchQuery] = useState('')
  const [inChatSearchIndex, setInChatSearchIndex] = useState(0)
  const [historySearchOpen, setHistorySearchOpen] = useState(false)
  const [historyKeyword, setHistoryKeyword] = useState('')
  const [historyMatchMode, setHistoryMatchMode] = useState<HistoryMatchMode>('contains')
  const [historyChannelId, setHistoryChannelId] = useState('')
  const [historySenderId, setHistorySenderId] = useState('')
  const [historyMessageType, setHistoryMessageType] = useState<HistoryMessageType>('all')
  const [historyFrom, setHistoryFrom] = useState('')
  const [historyTo, setHistoryTo] = useState('')
  const [historyResults, setHistoryResults] = useState<ChannelMessageSearchResult[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [searchingHistory, setSearchingHistory] = useState(false)
  const [highlightMessageId, setHighlightMessageId] = useState<number | null>(null)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [newChannelName, setNewChannelName] = useState('')
  const [newChannelDescription, setNewChannelDescription] = useState('')

  const [messageText, setMessageText] = useState('')
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [pendingFilePreviewUrls, setPendingFilePreviewUrls] = useState<string[]>([])
  const [pendingGalleryImages, setPendingGalleryImages] = useState<GalleryImage[]>([])
  const [savePendingImage, setSavePendingImage] = useState(false)
  const [selectedDirectoryId, setSelectedDirectoryId] = useState('')
  const [pendingTable, setPendingTable] = useState<PendingTable | null>(null)
  const [makePendingTablePublic, setMakePendingTablePublic] = useState(false)
  const [replyingToMessage, setReplyingToMessage] = useState<ChannelMessage | null>(null)
  const [editingMessage, setEditingMessage] = useState<ChannelMessage | null>(null)
  const [recallingMessageId, setRecallingMessageId] = useState<number | null>(null)
  const [translatingMessageId, setTranslatingMessageId] = useState<number | null>(null)
  const [importingWorkbookMessageId, setImportingWorkbookMessageId] = useState<number | null>(null)

  const [isTablePickerOpen, setIsTablePickerOpen] = useState(false)
  const [tableSearch, setTableSearch] = useState('')
  const [tableSheetSearch, setTableSheetSearch] = useState('')
  const [tablePickerMobileStep, setTablePickerMobileStep] = useState<'workbooks' | 'sheets'>('workbooks')
  const [tablePickerWorkbookId, setTablePickerWorkbookId] = useState('')
  const [tablePickerSheetId, setTablePickerSheetId] = useState('')
  const [tablePickerSheets, setTablePickerSheets] = useState<Sheet[]>([])
  const [loadingTableSheets, setLoadingTableSheets] = useState(false)
  const [tablePickerPage, setTablePickerPage] = useState(1)
  const tablePickerInitDoneRef = useRef(false)
  const tablePickerSheetCacheRef = useRef<Map<string, Sheet[]>>(new Map())

  const [isGalleryPickerOpen, setIsGalleryPickerOpen] = useState(false)
  const [galleryPickerMode, setGalleryPickerMode] = useState<GalleryPickerMode>('message')
  const [galleryImages, setGalleryImages] = useState<GalleryImage[]>([])
  const [galleryImageSearch, setGalleryImageSearch] = useState('')
  const [selectedGalleryImageIds, setSelectedGalleryImageIds] = useState<number[]>([])
  const [loadingGalleryImages, setLoadingGalleryImages] = useState(false)
  const [renamingGalleryImage, setRenamingGalleryImage] = useState<GalleryImage | null>(null)
  const [galleryRenameValue, setGalleryRenameValue] = useState('')
  const [savingGalleryRename, setSavingGalleryRename] = useState(false)
  const [galleryRenameError, setGalleryRenameError] = useState('')

  const [forwardingMessage, setForwardingMessage] = useState<ChannelMessage | null>(null)
  const [forwardSearch, setForwardSearch] = useState('')
  const [forwardTargetChannelId, setForwardTargetChannelId] = useState('')

  const [isManageOpen, setIsManageOpen] = useState(false)
  const [isAssistantPickerOpen, setIsAssistantPickerOpen] = useState(false)
  const [channelMembers, setChannelMembers] = useState<ChannelMember[]>([])
  const [availableAssistants, setAvailableAssistants] = useState<AIAssistant[]>([])
  const [channelAIMembers, setChannelAIMembers] = useState<ChannelAIMember[]>([])
  const [selectedChannelAssistantIds, setSelectedChannelAssistantIds] = useState<number[]>([])
  const [loadingAssistants, setLoadingAssistants] = useState(false)
  const [savingAssistants, setSavingAssistants] = useState(false)
  const [openingAssistantId, setOpeningAssistantId] = useState<number | null>(null)
  const [selectedAskAssistantId, setSelectedAskAssistantId] = useState<number | null>(null)
  const [askingAI, setAskingAI] = useState(false)
  const [aiThinkingElapsed, setAIThinkingElapsed] = useState(0)
  const [shareableUsers, setShareableUsers] = useState<User[]>([])
  const [memberSearch, setMemberSearch] = useState('')
  const [selectedMemberIds, setSelectedMemberIds] = useState<number[]>([])
  const [manageChannelName, setManageChannelName] = useState('')
  const [manageChannelDescription, setManageChannelDescription] = useState('')
  const [loadingMembers, setLoadingMembers] = useState(false)
  const [savingChannel, setSavingChannel] = useState(false)
  const [addingMembers, setAddingMembers] = useState(false)
  const [removingMemberId, setRemovingMemberId] = useState<number | null>(null)
  const [uploadingChannelAvatar, setUploadingChannelAvatar] = useState(false)
  const [whatsAppLink, setWhatsAppLink] = useState<WhatsAppChannelLink | null>(null)
  const [whatsAppAccounts, setWhatsAppAccounts] = useState<WhatsAppAccount[]>([])
  const [selectedWhatsAppAccountId, setSelectedWhatsAppAccountId] = useState('')
  const [whatsAppChats, setWhatsAppChats] = useState<WhatsAppChat[]>([])
  const [whatsAppChatSearch, setWhatsAppChatSearch] = useState('')
  const [selectedWhatsAppChatId, setSelectedWhatsAppChatId] = useState('')
  const [syncWhatsAppInbound, setSyncWhatsAppInbound] = useState(true)
  const [syncWhatsAppOutbound, setSyncWhatsAppOutbound] = useState(true)
  const [loadingWhatsApp, setLoadingWhatsApp] = useState(false)
  const [refreshingWhatsAppChats, setRefreshingWhatsAppChats] = useState(false)
  const [savingWhatsApp, setSavingWhatsApp] = useState(false)
  const [syncingWhatsAppHistory, setSyncingWhatsAppHistory] = useState(false)
  const [syncingWhatsAppContacts, setSyncingWhatsAppContacts] = useState(false)
  const [channelBackups, setChannelBackups] = useState<ChannelBackup[]>([])
  const [backupRestores, setBackupRestores] = useState<ChannelBackupRestore[]>([])
  const [selectedBackupId, setSelectedBackupId] = useState<number | null>(null)
  const [loadingBackups, setLoadingBackups] = useState(false)
  const [creatingBackup, setCreatingBackup] = useState(false)
  const [restoringBackupId, setRestoringBackupId] = useState<number | null>(null)
  const [deletingBackupId, setDeletingBackupId] = useState<number | null>(null)

  const [previewImageMessage, setPreviewImageMessage] = useState<ChannelMessage | null>(null)
  const previewableImages = useMemo(
    () => messages.filter((message) => !message.recalled_at && isImageMessage(message) && Boolean(message.attachment_url)),
    [messages],
  )
  const previewImageIndex = previewImageMessage
    ? previewableImages.findIndex((message) => message.id === previewImageMessage.id)
    : -1
  // The shared viewer works on a plain item list. A recalled or otherwise
  // filtered message that is still open falls back to a one item list.
  const previewImageItems = useMemo<FilePreviewItem[]>(() => {
    const toItem = (message: ChannelMessage): FilePreviewItem => ({
      key: String(message.id),
      name: message.attachment_filename || '频道图片',
      url: message.attachment_url || undefined,
      mimeType: message.attachment_mime_type || undefined,
      size: message.attachment_size ?? undefined,
      meta: message.created_at ? formatTime(message.created_at) : undefined,
    })
    if (previewImageMessage && previewImageIndex < 0) return [toItem(previewImageMessage)]
    return previewableImages.map(toItem)
  }, [previewImageMessage, previewImageIndex, previewableImages])
  const [transformingMessageImage, setTransformingMessageImage] = useState<ImageTransform | null>(null)
  const closeImagePreview = useCallback(() => {
    if (transformingMessageImage) return
    setPreviewImageMessage(null)
  }, [transformingMessageImage])
  const [previewDirectoryId, setPreviewDirectoryId] = useState('')
  const [savingImage, setSavingImage] = useState(false)
  const [savedImageIds, setSavedImageIds] = useState<number[]>([])

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  // Long press on a message opens the same actions as the right click menu.
  const messageLongPress = useLongPress<ChannelMessage>((message) => {
    setContextMenu({ x: 0, y: 0, kind: 'message', message, sheet: true })
  })
  const [composerSheetOpen, setComposerSheetOpen] = useState(false)
  const cameraInputRef = useRef<HTMLInputElement | null>(null)
  const closeContextMenu = useCallback(() => setContextMenu(null), [])
  const closeComposerSheet = useCallback(() => setComposerSheetOpen(false), [])
  const closeHistorySearch = useCallback(() => setHistorySearchOpen(false), [])
  useHistoryLayer(Boolean(contextMenu?.sheet), closeContextMenu)
  useHistoryLayer(composerSheetOpen, closeComposerSheet)
  const [draggingMessageId, setDraggingMessageId] = useState<number | null>(null)
  const [dropTargetChannelId, setDropTargetChannelId] = useState<number | null>(null)
  const [isExternalFileDragging, setIsExternalFileDragging] = useState(false)
  const [draggingPinnedChannelId, setDraggingPinnedChannelId] = useState<number | null>(null)
  const [reorderingPins, setReorderingPins] = useState(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const channelAvatarInputRef = useRef<HTMLInputElement | null>(null)
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const messagesViewportRef = useRef<HTMLDivElement | null>(null)
  const channelListRef = useRef<HTMLDivElement | null>(null)
  const shouldStickToBottomRef = useRef(true)
  const suppressImageClickRef = useRef(false)
  const pendingMessageScrollRef = useRef<number | 'bottom' | null>(null)
  const loadedMessagesChannelIdRef = useRef<number | null>(null)
  const externalDragDepthRef = useRef(0)
  const soundEnabledRef = useRef(soundEnabled)
  const audioContextRef = useRef<AudioContext | null>(null)
  const whatsAppRequestSequenceRef = useRef(0)
  const whatsAppSearchRefreshRef = useRef('')
  const latestMessageIdsRef = useRef<Map<number, number>>(new Map())
  const channelsInitializedRef = useRef(false)

  const activeChannel = channels.find((channel) => channel.id === activeChannelId) || null

  // Phone layout: the channel list and the open conversation are two stacked
  // screens. Opening a conversation pushes a history entry so the browser /
  // Android back button returns to the list.
  const compactLayout = useMediaQuery(COMPACT_LAYOUT_QUERY)
  const [mobileChatOpen, setMobileChatOpen] = useState(false)
  const conversationVisible = !compactLayout || (mobileChatOpen && Boolean(activeChannel))
  const conversationVisibleRef = useRef(typeof window === 'undefined' || !matchesMedia(COMPACT_LAYOUT_QUERY))
  const closeMobileChat = useCallback(() => setMobileChatOpen(false), [])
  useHistoryLayer(compactLayout && mobileChatOpen, closeMobileChat)
  // Channels has native AI bot integration, so hide the floating bottom-right AI FAB for a clean WeChat layout.
  useBodyClass('fab-hidden', true)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [quickEditChannel, setQuickEditChannel] = useState<Channel | null>(null)
  const [showArchivedChannels, setShowArchivedChannels] = useState(false)
  const [channelFilterTab, setChannelFilterTab] = useState<ChannelFilterTab>('all')
  const [infoDrawerOpen, setInfoDrawerOpen] = useState(false)
  const closeInfoDrawer = useCallback(() => setInfoDrawerOpen(false), [])
  useHistoryLayer(infoDrawerOpen, closeInfoDrawer)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedMessageIds, setSelectedMessageIds] = useState<number[]>([])
  const [batchForwardOpen, setBatchForwardOpen] = useState(false)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionSelectedIndex, setMentionSelectedIndex] = useState(0)
  const [deletingMessageId, setDeletingMessageId] = useState<number | null>(null)
  const [hasOlderMessages, setHasOlderMessages] = useState(false)
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false)
  const channelLoadSeqRef = useRef(0)
  const activeChannelIdRef = useRef<number | null>(null)
  const prevChannelIdRef = useRef<number | null>(null)
  const draftsByChannelRef = useRef<Map<number, string>>(new Map())
  const messageTextRef = useRef(messageText)
  const scrollPersistTimerRef = useRef<number | null>(null)
  const channelListScrollTimerRef = useRef<number | null>(null)
  const markReadTimerRef = useRef<number | null>(null)
  const highlightPendingRef = useRef<number | null>(null)
  const keyboardViewport = useKeyboardViewport(compactLayout)
  const keyboardOpen = compactLayout && keyboardViewport.keyboardInset > 0
  const openChannel = useCallback((channelId: number) => {
    setActiveChannelId(channelId)
    setMobileChatOpen(true)
  }, [])
  useHistoryLayer(compactLayout && historySearchOpen, closeHistorySearch)
  useEffect(() => { activeChannelIdRef.current = activeChannelId }, [activeChannelId])
  useEffect(() => { messageTextRef.current = messageText }, [messageText])

  const totalUnreadCount = useMemo(
    () => channels.reduce((sum, channel) => sum + (!channel.is_muted && !channel.is_archived ? (channel.unread_count || 0) : 0), 0),
    [channels],
  )
  const selectedAskAssistantName = useMemo(() => {
    if (!selectedAskAssistantId) return ''
    return channelAIMembers.find((assistant) => assistant.assistant_id === selectedAskAssistantId)?.name
      || availableAssistants.find((assistant) => assistant.id === selectedAskAssistantId)?.name
      || activeChannel?.ai_assistant_name
      || 'AI 助手'
  }, [activeChannel?.ai_assistant_name, availableAssistants, channelAIMembers, selectedAskAssistantId])
  const selectedAskAssistant = useMemo(() => {
    if (!selectedAskAssistantId) return null
    const channelAssistant = channelAIMembers.find((assistant) => assistant.assistant_id === selectedAskAssistantId)
    if (channelAssistant) return channelAssistant
    return availableAssistants.find((assistant) => assistant.id === selectedAskAssistantId) || null
  }, [availableAssistants, channelAIMembers, selectedAskAssistantId])
  const channelAIProgress = getChannelAIProgress(aiThinkingElapsed)

  useEffect(() => {
    if (!askingAI) {
      setAIThinkingElapsed(0)
      return
    }
    const startedAt = Date.now()
    const update = () => setAIThinkingElapsed(Math.floor((Date.now() - startedAt) / 1000))
    update()
    const timer = window.setInterval(update, 700)
    return () => window.clearInterval(timer)
  }, [askingAI])

  const sortedChannels = useMemo(
    () => [...channels]
      .filter((ch) => !ch.whatsapp_chat_id)
      .sort((left, right) => {
        if (left.is_pinned !== right.is_pinned) return left.is_pinned ? -1 : 1
        if (left.is_pinned && right.is_pinned && left.pin_sort_order !== right.pin_sort_order) {
          return left.pin_sort_order - right.pin_sort_order
        }
        return right.updated_at.localeCompare(left.updated_at)
      }),
    [channels]
  )

  const archivedChannels = useMemo(
    () => sortedChannels.filter((channel) => Boolean(channel.is_archived)),
    [sortedChannels],
  )

  const filteredChannels = useMemo(() => {
    const keyword = channelSearch.trim()
    return sortedChannels.filter((channel) => {
      if (!keyword && !showArchivedChannels && channel.is_archived) return false
      if (channelFilterTab === 'unread' && !(channel.unread_count > 0 || channel.manual_unread)) return false
      if (channelFilterTab === 'group' && channel.channel_type === 'ai_private') return false
      if (channelFilterTab === 'ai' && channel.channel_type !== 'ai_private' && !(channel.ai_assistant_id) && !(channel.ai_assistant_count > 0)) return false
      return matchesWhatsAppSearch(
        [channel.custom_name, channel.name, channel.remark, channel.description, channel.owner_name, channel.search_text],
        channelSearch,
      )
    })
  }, [channelFilterTab, channelSearch, showArchivedChannels, sortedChannels])

  const inChatMatches = useMemo(() => {
    const q = inChatSearchQuery.trim().toLowerCase()
    if (!q) return []
    return messages
      .filter((m) => !m.recalled_at && (
        (m.content || '').toLowerCase().includes(q) ||
        (m.attachment_filename || '').toLowerCase().includes(q) ||
        (m.sender_name || '').toLowerCase().includes(q)
      ))
      .map((m) => m.id)
  }, [inChatSearchQuery, messages])

  const jumpInChatMatch = useCallback((nextIndex: number) => {
    if (inChatMatches.length === 0) return
    const wrapped = ((nextIndex % inChatMatches.length) + inChatMatches.length) % inChatMatches.length
    setInChatSearchIndex(wrapped)
    const msgId = inChatMatches[wrapped]
    setHighlightMessageId(msgId)
    const target = document.querySelector<HTMLElement>(`[data-message-id="${msgId}"]`)
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [inChatMatches])

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return []
    const kw = mentionQuery.toLowerCase()
    const list: Array<{ key: string; label: string; kind: 'member' | 'ai'; assistantId?: number; avatar?: string | null }> = []
    for (const ai of channelAIMembers) {
      if (!kw || ai.name.toLowerCase().includes(kw)) {
        list.push({ key: `ai-${ai.assistant_id}`, label: ai.name, kind: 'ai', assistantId: ai.assistant_id })
      }
    }
    for (const member of channelMembers) {
      if (member.user_id === currentUserId) continue
      if (!kw || member.username.toLowerCase().includes(kw)) {
        list.push({ key: `u-${member.user_id}`, label: member.username, kind: 'member', avatar: member.avatar })
      }
    }
    return list.slice(0, 8)
  }, [channelAIMembers, channelMembers, currentUserId, mentionQuery])

  const filteredForwardChannels = useMemo(() => {
    return sortedChannels.filter((channel) => channel.id !== activeChannelId
      && matchesWhatsAppSearch([channel.name, channel.description, channel.search_text], forwardSearch))
  }, [activeChannelId, forwardSearch, sortedChannels])

  const filteredWhatsAppChats = useMemo(() => {
    return whatsAppChats.filter((chat) => matchesWhatsAppChat(chat, whatsAppChatSearch))
  }, [whatsAppChatSearch, whatsAppChats])
  const selectedWhatsAppAccount = whatsAppAccounts.find((account) => String(account.id) === selectedWhatsAppAccountId) || null

  const refreshSelectedWhatsAppChats = useCallback(async () => {
    if (!selectedWhatsAppAccount || selectedWhatsAppAccount.status !== 'ready' || refreshingWhatsAppChats) return
    const requestSequence = ++whatsAppRequestSequenceRef.current
    setRefreshingWhatsAppChats(true)
    try {
      const response = currentUser && isAdmin(currentUser)
        ? await api.get<WhatsAppChat[]>(`/admin/whatsapp/accounts/${selectedWhatsAppAccount.user_id}/chats`)
        : await api.get<WhatsAppChat[]>('/whatsapp/chats')
      if (requestSequence !== whatsAppRequestSequenceRef.current) return
      if (response.code === 0 && response.data) setWhatsAppChats(response.data)
    } catch {
      if (requestSequence === whatsAppRequestSequenceRef.current) setError('刷新 WhatsApp 联系人失败')
    } finally {
      if (requestSequence === whatsAppRequestSequenceRef.current) setRefreshingWhatsAppChats(false)
    }
  }, [currentUser, refreshingWhatsAppChats, selectedWhatsAppAccount])

  useEffect(() => {
    const keyword = normalizeWhatsAppSearchText(whatsAppChatSearch)
    if (!keyword) {
      whatsAppSearchRefreshRef.current = ''
      return
    }
    if (!isManageOpen || loadingWhatsApp || refreshingWhatsAppChats || selectedWhatsAppAccount?.status !== 'ready' || whatsAppChats.length === 0 || filteredWhatsAppChats.length > 0) return
    const refreshKey = `${selectedWhatsAppAccount.id}:${keyword}`
    if (whatsAppSearchRefreshRef.current === refreshKey) return
    const timer = window.setTimeout(() => {
      whatsAppSearchRefreshRef.current = refreshKey
      void refreshSelectedWhatsAppChats()
    }, 450)
    return () => window.clearTimeout(timer)
  }, [filteredWhatsAppChats.length, isManageOpen, loadingWhatsApp, refreshSelectedWhatsAppChats, refreshingWhatsAppChats, selectedWhatsAppAccount, whatsAppChatSearch, whatsAppChats.length])

  const filteredTableWorkbooks = useMemo(() => {
    const keyword = tableSearch.trim().toLowerCase()
    const source = keyword ? workbooks : tableFileManager.contents.workbooks
    return [...source]
      .filter((workbook) => !tablePickerOnlyMine || workbook.owner_id === currentUserId)
      .filter((workbook) => !keyword || [workbook.name, workbook.owner_name, workbook.description]
        .some((value) => value?.toLowerCase().includes(keyword)))
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at) || left.name.localeCompare(right.name, 'zh-CN'))
  }, [currentUserId, tableFileManager.contents.workbooks, tablePickerOnlyMine, tableSearch, workbooks])

  const tablePickerFolders = useMemo(
    () => tableFileManager.contents.folders
      .filter((folder) => !tablePickerOnlyMine || folder.owner_id === currentUserId)
      .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN')),
    [currentUserId, tableFileManager.contents.folders, tablePickerOnlyMine]
  )

  const tablePickerPageSize = 30
  const totalTablePickerPages = Math.max(1, Math.ceil(filteredTableWorkbooks.length / tablePickerPageSize))
  const paginatedTableWorkbooks = useMemo(() => {
    const start = (tablePickerPage - 1) * tablePickerPageSize
    return filteredTableWorkbooks.slice(start, start + tablePickerPageSize)
  }, [filteredTableWorkbooks, tablePickerPage])

  const filteredGalleryImages = useMemo(() => {
    const keyword = galleryImageSearch.trim().toLowerCase()
    if (!keyword) return galleryImages
    return galleryImages.filter((image) => image.filename.toLowerCase().includes(keyword))
  }, [galleryImageSearch, galleryImages])

  const selectedPickerWorkbook = workbooks.find((workbook) => (
    String(workbook.id) === tablePickerWorkbookId
    && (!tablePickerOnlyMine || workbook.owner_id === currentUserId)
  )) || null
  const canPublishSelectedPickerWorkbook = Boolean(
    currentUser && selectedPickerWorkbook && (currentUser.id === selectedPickerWorkbook.owner_id || isAdmin(currentUser))
  )

  const selectTablePickerWorkbook = useCallback((workbook: Workbook | null, advanceMobile = false) => {
    setTablePickerWorkbookId(workbook ? String(workbook.id) : '')
    setRememberedTableWorkbookId(workbook?.id || null)
    setTablePickerSheetId('')
    setTableSheetSearch('')
    setMakePendingTablePublic(Boolean(workbook?.is_public))
    if (advanceMobile && workbook) {
      setTablePickerMobileStep('sheets')
    }
  }, [setRememberedTableWorkbookId])

  const navigateTablePickerFolder = useCallback(async (folderId: number | null) => {
    setTableSearch('')
    setTablePickerPage(1)
    setRememberedTableFolderId(folderId)
    await tableFileManager.navigateTo(folderId)
  }, [setRememberedTableFolderId, tableFileManager.navigateTo])

  const toggleTablePickerOnlyMine = useCallback(() => {
    const nextValue = !tablePickerOnlyMine
    setTablePickerOnlyMine(nextValue)
    if (!nextValue) return
    if (selectedPickerWorkbook && selectedPickerWorkbook.owner_id !== currentUserId) {
      selectTablePickerWorkbook(null)
    }
    const currentFolder = tableFileManager.breadcrumb.at(-1)
    if (currentFolder && currentFolder.owner_id !== currentUserId) {
      void navigateTablePickerFolder(null)
    }
  }, [
    currentUserId,
    navigateTablePickerFolder,
    selectTablePickerWorkbook,
    selectedPickerWorkbook,
    setTablePickerOnlyMine,
    tableFileManager.breadcrumb,
    tablePickerOnlyMine,
  ])

  const availableDirectories = useMemo(
    () => directories.filter((directory) => !directory.channel_id || directory.channel_id === activeChannelId),
    [activeChannelId, directories]
  )

  const filteredMemberCandidates = useMemo(() => {
    const memberIds = new Set(channelMembers.map((member) => member.user_id))
    const keyword = memberSearch.trim().toLowerCase()
    return shareableUsers.filter((user) => {
      if (memberIds.has(user.id)) return false
      if (!keyword) return true
      return user.username.toLowerCase().includes(keyword) || user.email.toLowerCase().includes(keyword)
    })
  }, [channelMembers, memberSearch, shareableUsers])

  const historyUsers = useMemo(() => {
    const users = new Map<number, User>()
    if (currentUser) users.set(currentUser.id, currentUser)
    shareableUsers.forEach((user) => users.set(user.id, user))
    return [...users.values()].sort((left, right) => left.username.localeCompare(right.username, 'zh-CN'))
  }, [currentUser, shareableUsers])

  const ensureNotificationAudio = useCallback(async () => {
    if (typeof window === 'undefined') return null
    const AudioContextClass = window.AudioContext
      || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextClass) return null
    if (!audioContextRef.current) audioContextRef.current = new AudioContextClass()
    if (audioContextRef.current.state === 'suspended') {
      try {
        await audioContextRef.current.resume()
      } catch {
        return null
      }
    }
    return audioContextRef.current
  }, [])

  const playNotificationSound = useCallback(async (force = false) => {
    if (!force && !soundEnabledRef.current) return
    const context = await ensureNotificationAudio()
    if (!context) return
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    const now = context.currentTime
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(660, now)
    oscillator.frequency.setValueAtTime(880, now + 0.12)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(now)
    oscillator.stop(now + 0.3)
  }, [ensureNotificationAudio])

  const loadChannels = useCallback(async (silent = false) => {
    if (!silent) setLoadingChannels(true)
    try {
      const res = await api.get<Channel[]>('/channels')
      if (res.code !== 0 || !res.data) {
        if (!silent) setError(res.message || '加载频道失败')
        return
      }
      const nextChannels = res.data
      const nextLatestMessageIds = new Map<number, number>()
      const newMessageChannels: Channel[] = []
      nextChannels.forEach((channel) => {
        const latestMessageId = channel.last_message_id || 0
        nextLatestMessageIds.set(channel.id, latestMessageId)
        const previousMessageId = latestMessageIdsRef.current.get(channel.id)
        if (channelsInitializedRef.current
          && previousMessageId !== undefined
          && latestMessageId > previousMessageId
          && channel.last_message_sender_id !== currentUserId
          && !channel.is_muted
          && channel.unread_count > 0) {
          newMessageChannels.push(channel)
        }
      })
      latestMessageIdsRef.current = nextLatestMessageIds
      if (channelsInitializedRef.current && newMessageChannels.length > 0) {
        void playNotificationSound()
      }
      channelsInitializedRef.current = true
      setChannels(nextChannels)
      setActiveChannelId((current) => {
        if (current && nextChannels.some((channel) => channel.id === current)) return current
        const stored = currentUserId ? readStoredNumber(channelStorageKey(currentUserId, 'active-channel')) : null
        if (stored && nextChannels.some((channel) => channel.id === stored)) return stored
        return nextChannels.find((channel) => !channel.is_archived)?.id ?? nextChannels[0]?.id ?? null
      })
    } catch {
      if (!silent) setError('加载频道失败')
    } finally {
      if (!silent) setLoadingChannels(false)
    }
  }, [currentUserId, playNotificationSound])

  const loadMessages = useCallback(async (channelId: number | null, silent = false, opts?: { aroundId?: number }) => {
    const seq = ++channelLoadSeqRef.current
    if (!channelId) {
      setMessages([])
      setHasOlderMessages(false)
      loadedMessagesChannelIdRef.current = null
      return
    }
    if (!silent) setLoadingMessages(true)
    try {
      const qs = opts?.aroundId
        ? `around_id=${opts.aroundId}&size=60`
        : 'page=1&size=60'
      const res = await api.get<PageData<ChannelMessage>>(`/channels/${channelId}/messages?${qs}`)
      if (seq !== channelLoadSeqRef.current || activeChannelIdRef.current !== channelId) return
      const nextMessages = res.code === 0 && res.data ? res.data.list : []
      const total = res.code === 0 && res.data ? res.data.total : nextMessages.length
      setMessages((current) => sameMessages(current, nextMessages) ? current : nextMessages)
      setHasOlderMessages(total > nextMessages.length)
    } catch {
      if (seq === channelLoadSeqRef.current && !silent) setMessages([])
    } finally {
      if (seq === channelLoadSeqRef.current) {
        loadedMessagesChannelIdRef.current = channelId
        if (!silent) setLoadingMessages(false)
      }
    }
  }, [])

  const loadOlderMessages = useCallback(async () => {
    if (!activeChannelId || loadingOlderMessages || !hasOlderMessages || messages.length === 0) return
    const oldestId = messages[0]?.id
    if (!oldestId) return
    const targetChannelId = activeChannelId
    const viewport = messagesViewportRef.current
    const prevScrollHeight = viewport?.scrollHeight ?? 0
    const prevScrollTop = viewport?.scrollTop ?? 0
    setLoadingOlderMessages(true)
    try {
      const res = await api.get<PageData<ChannelMessage>>(`/channels/${targetChannelId}/messages?before_id=${oldestId}&size=50`)
      if (activeChannelIdRef.current !== targetChannelId) return
      const older = res.code === 0 && res.data ? res.data.list : []
      if (older.length === 0) {
        setHasOlderMessages(false)
        return
      }
      shouldStickToBottomRef.current = false
      setMessages((current) => {
        const existingIds = new Set(current.map((m) => m.id))
        const uniqueOlder = older.filter((m) => !existingIds.has(m.id))
        if (uniqueOlder.length === 0) return current
        const merged = [...uniqueOlder, ...current]
        const total = res.data?.total ?? merged.length
        setHasOlderMessages(merged.length < total && older.length >= 50)
        return merged
      })
      window.requestAnimationFrame(() => {
        const vp = messagesViewportRef.current
        if (!vp) return
        const delta = vp.scrollHeight - prevScrollHeight
        vp.scrollTop = prevScrollTop + Math.max(0, delta)
      })
    } catch {
      // ignore transient error
    } finally {
      setLoadingOlderMessages(false)
    }
  }, [activeChannelId, hasOlderMessages, loadingOlderMessages, messages])

  const jumpToMessage = useCallback(async (channelId: number, messageId: number) => {
    highlightPendingRef.current = messageId
    shouldStickToBottomRef.current = false
    pendingMessageScrollRef.current = null
    setHighlightMessageId(messageId)
    if (channelId !== activeChannelIdRef.current) {
      openChannel(channelId)
      await loadMessages(channelId, false, { aroundId: messageId })
      return
    }
    const existing = document.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`)
    if (existing) {
      existing.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    await loadMessages(channelId, false, { aroundId: messageId })
  }, [loadMessages, openChannel])

  const markChannelRead = useCallback(async (channelId: number, force = false) => {
    // On phones the remembered channel stays selected behind the list; only
    // mark it read once the conversation screen is actually showing (unless forced by Mark All Read).
    if (!force && !conversationVisibleRef.current) return
    try {
      const res = await api.post(`/channels/${channelId}/read`)
      if (res.code === 0) {
        setChannels((current) => current.map((channel) => channel.id === channelId
          ? { ...channel, unread_count: 0, manual_unread: false }
          : channel))
      }
    } catch {
      // A failed read receipt should not interrupt message viewing.
    }
  }, [])

  const loadDirectories = useCallback(async () => {
    try {
      const res = await api.get<GalleryDirectory[]>('/gallery/directories')
      setDirectories(res.code === 0 && res.data ? res.data : [])
    } catch {
      setDirectories([])
    }
  }, [])

  const loadGalleryImages = useCallback(async () => {
    setLoadingGalleryImages(true)
    try {
      const res = await api.get<PageData<GalleryImage>>('/attachments/images?page=1&size=100')
      setGalleryImages(res.code === 0 && res.data ? res.data.list : [])
    } catch {
      setGalleryImages([])
    } finally {
      setLoadingGalleryImages(false)
    }
  }, [])

  const loadChannelMembers = useCallback(async (channelId: number) => {
    setLoadingMembers(true)
    try {
      const res = await api.get<ChannelMember[]>(`/channels/${channelId}/members`)
      if (activeChannelIdRef.current !== channelId) return
      setChannelMembers(res.code === 0 && res.data ? res.data : [])
    } catch {
      if (activeChannelIdRef.current === channelId) setChannelMembers([])
    } finally {
      if (activeChannelIdRef.current === channelId) setLoadingMembers(false)
    }
  }, [])

  const loadAvailableAssistants = useCallback(async () => {
    setLoadingAssistants(true)
    try {
      const res = await api.get<AIAssistant[]>('/ai/assistants')
      setAvailableAssistants(res.code === 0 && res.data ? res.data.filter((assistant) => assistant.enabled && assistant.id > 0) : [])
    } catch {
      setAvailableAssistants([])
    } finally {
      setLoadingAssistants(false)
    }
  }, [])

  const loadChannelAIMembers = useCallback(async (channelId: number) => {
    try {
      const res = await api.get<ChannelAIMember[]>(`/channels/${channelId}/ai-members`)
      if (activeChannelIdRef.current !== channelId) return
      const members = res.code === 0 && res.data ? res.data : []
      setChannelAIMembers(members)
      setSelectedChannelAssistantIds(members.map((member) => member.assistant_id))
    } catch {
      if (activeChannelIdRef.current === channelId) {
        setChannelAIMembers([])
        setSelectedChannelAssistantIds([])
      }
    }
  }, [])

  const loadShareableUsers = useCallback(async () => {
    try {
      const res = await api.get<User[]>('/users/shareable')
      setShareableUsers(res.code === 0 && res.data ? res.data : [])
    } catch {
      setShareableUsers([])
    }
  }, [])

  useEffect(() => {
    void Promise.all([loadChannels(), loadDirectories(), loadAvailableAssistants()])
  }, [loadAvailableAssistants, loadChannels, loadDirectories])

  useEffect(() => {
    soundEnabledRef.current = soundEnabled
    if (currentUserId) {
      localStorage.setItem(channelStorageKey(currentUserId, 'sound-enabled'), String(soundEnabled))
    }
  }, [currentUserId, soundEnabled])

  useEffect(() => {
    const baseTitle = '频道 - YaERP 2.0'
    document.title = totalUnreadCount > 0 ? `(${totalUnreadCount}) ${baseTitle}` : baseTitle
    return () => {
      document.title = 'YaERP 2.0'
    }
  }, [totalUnreadCount])

  useEffect(() => {
    const unlockAudio = () => {
      if (soundEnabledRef.current) void ensureNotificationAudio()
    }
    window.addEventListener('pointerdown', unlockAudio, { once: true })
    window.addEventListener('keydown', unlockAudio, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlockAudio)
      window.removeEventListener('keydown', unlockAudio)
    }
  }, [ensureNotificationAudio])

  useEffect(() => () => {
    const context = audioContextRef.current
    audioContextRef.current = null
    if (context && context.state !== 'closed') void context.close()
  }, [])

  // Support deep linking directly into a specific channel via /channels?channel=123
  useEffect(() => {
    if (typeof window === 'undefined' || channels.length === 0) return
    const syncChannelQuery = () => {
      const params = new URLSearchParams(window.location.search)
      const targetRaw = params.get('channel')
      if (!targetRaw) return
      const targetId = Number.parseInt(targetRaw, 10)
      if (!Number.isFinite(targetId) || targetId <= 0) return
      const matched = channels.find((ch) => ch.id === targetId)
      if (!matched) return
      setActiveChannelId(matched.id)
      if (compactLayout) setMobileChatOpen(true)
      const cleanUrl = new URL(window.location.href)
      cleanUrl.searchParams.delete('channel')
      window.history.replaceState(window.history.state, '', cleanUrl.toString())
    }
    syncChannelQuery()
    window.addEventListener('yaerp:url-query-changed', syncChannelQuery)
    return () => window.removeEventListener('yaerp:url-query-changed', syncChannelQuery)
  }, [channels, compactLayout])

  useEffect(() => {
    // Save outgoing channel draft before restoring the new channel's draft
    if (prevChannelIdRef.current && prevChannelIdRef.current !== activeChannelId) {
      const draft = messageTextRef.current
      if (draft.trim()) draftsByChannelRef.current.set(prevChannelIdRef.current, draft)
      else draftsByChannelRef.current.delete(prevChannelIdRef.current)
    }
    prevChannelIdRef.current = activeChannelId

    loadedMessagesChannelIdRef.current = null
    setHasOlderMessages(false)
    const pendingHighlight = highlightPendingRef.current
    const rawStored = activeChannelId && currentUserId
      ? localStorage.getItem(channelStorageKey(currentUserId, `message-scroll:${activeChannelId}`))
      : null
    const isAiPrivate = activeChannel?.channel_type === 'ai_private'
    const storedScroll = (!isAiPrivate && rawStored && rawStored !== 'bottom')
      ? Number(rawStored)
      : null
    const validStored = storedScroll !== null && Number.isFinite(storedScroll) && storedScroll > 0
      ? storedScroll
      : null
    if (pendingHighlight) {
      pendingMessageScrollRef.current = null
      shouldStickToBottomRef.current = false
    } else {
      pendingMessageScrollRef.current = validStored ?? 'bottom'
      shouldStickToBottomRef.current = validStored === null
    }
    setShowScrollToLatest(false)
    setSelectedDirectoryId('')
    setSavePendingImage(false)
    setMessageText(activeChannelId ? (draftsByChannelRef.current.get(activeChannelId) || '') : '')
    setPendingFiles([])
    setPendingGalleryImages([])
    setPendingTable(null)
    setMakePendingTablePublic(false)
    setReplyingToMessage(null)
    setEditingMessage(null)
    setSelectedAskAssistantId(null)
    setContextMenu(null)
    setSelectMode(false)
    setSelectedMessageIds([])
    setMentionQuery(null)
    setMentionSelectedIndex(0)
    externalDragDepthRef.current = 0
    setIsExternalFileDragging(false)
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (imageInputRef.current) imageInputRef.current.value = ''
    if (!activeChannelId) {
      void loadMessages(null)
      setChannelAIMembers([])
      setChannelMembers([])
      return
    }
    const targetId = activeChannelId
    void (async () => {
      await Promise.all([
        loadMessages(targetId, false, pendingHighlight ? { aroundId: pendingHighlight } : undefined),
        loadChannelAIMembers(targetId),
        loadChannelMembers(targetId),
      ])
      if (activeChannelIdRef.current === targetId && document.visibilityState === 'visible') {
        await markChannelRead(targetId)
      }
    })()
  }, [activeChannelId, currentUserId, loadChannelAIMembers, loadChannelMembers, loadMessages, markChannelRead])

  useEffect(() => {
    conversationVisibleRef.current = conversationVisible
  }, [conversationVisible])

  // Entering the conversation screen on a phone: jump straight to the latest message
  // (never restore a stale 0 from when the pane was hidden) and mark it read.
  useLayoutEffect(() => {
    if (!compactLayout || !mobileChatOpen || !activeChannelId) return
    pendingMessageScrollRef.current = 'bottom'
    shouldStickToBottomRef.current = true
    setShowScrollToLatest(false)
    const viewport = messagesViewportRef.current
    if (viewport) viewport.scrollTop = viewport.scrollHeight
    void markChannelRead(activeChannelId).then(() => loadChannels(true))
  }, [activeChannelId, compactLayout, loadChannels, markChannelRead, mobileChatOpen])

  useEffect(() => {
    if (mobileChatOpen && channels.length > 0 && !activeChannel) setMobileChatOpen(false)
  }, [activeChannel, channels.length, mobileChatOpen])

  // Keep the newest message in view while images finish loading, the composer
  // grows or the on-screen keyboard shrinks the viewport.
  const hasLoadedMessages = messages.length > 0
  useEffect(() => {
    const viewport = messagesViewportRef.current
    const content = viewport?.firstElementChild
    if (!viewport || !content || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (shouldStickToBottomRef.current && !highlightPendingRef.current) viewport.scrollTop = viewport.scrollHeight
    })
    observer.observe(content)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [activeChannelId, conversationVisible, hasLoadedMessages, loadingMessages])

  useEffect(() => {
    if (activeChannel?.channel_type !== 'ai_private' || !activeChannel.ai_assistant_id) return
    setSelectedAskAssistantId(activeChannel.ai_assistant_id)
  }, [activeChannel?.ai_assistant_id, activeChannel?.channel_type])

  useEffect(() => {
    if (!activeChannelId || !currentUserId) return
    localStorage.setItem(channelStorageKey(currentUserId, 'active-channel'), String(activeChannelId))
  }, [activeChannelId, currentUserId])

  useEffect(() => {
    if (!currentUserId) return
    const persistChannelPosition = () => {
      if (activeChannelId) {
        localStorage.setItem(channelStorageKey(currentUserId, 'active-channel'), String(activeChannelId))
        const viewport = messagesViewportRef.current
        // Only persist scroll position when the conversation viewport is actually
        // visible and loaded; when hidden on mobile (display:none), scrollTop is 0!
        if (viewport && viewport.offsetParent !== null && loadedMessagesChannelIdRef.current === activeChannelId) {
          const atBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120
          localStorage.setItem(
            channelStorageKey(currentUserId, `message-scroll:${activeChannelId}`),
            atBottom ? 'bottom' : String(Math.max(0, Math.round(viewport.scrollTop)))
          )
        }
      }
      if (channelListRef.current) {
        localStorage.setItem(
          channelStorageKey(currentUserId, 'channel-list-scroll'),
          String(Math.max(0, Math.round(channelListRef.current.scrollTop)))
        )
      }
    }
    window.addEventListener('pagehide', persistChannelPosition)
    return () => {
      persistChannelPosition()
      window.removeEventListener('pagehide', persistChannelPosition)
    }
  }, [activeChannelId, currentUserId])

  useEffect(() => {
    setWhatsAppLink(null)
    setInChatSearchOpen(false)
    setInChatSearchQuery('')
    setInChatSearchIndex(0)
  }, [activeChannelId])

  useEffect(() => {
    if (loadingChannels || !currentUserId || sidebarSearchMode !== 'channels') return
    const storedScroll = readStoredNumber(channelStorageKey(currentUserId, 'channel-list-scroll'))
    if (storedScroll === null) return
    const frame = window.requestAnimationFrame(() => {
      if (channelListRef.current) channelListRef.current.scrollTop = storedScroll
    })
    return () => window.cancelAnimationFrame(frame)
  }, [currentUserId, loadingChannels, sidebarSearchMode, sortedChannels.length])

  useEffect(() => {
    if (!isGalleryPickerOpen) return
    setGalleryImageSearch('')
    setSelectedGalleryImageIds(galleryPickerMode === 'channel-avatar'
      ? (activeChannel?.avatar_attachment_id ? [activeChannel.avatar_attachment_id] : [])
      : pendingGalleryImages.map((image) => image.id))
    void loadGalleryImages()
  }, [activeChannel?.avatar_attachment_id, galleryPickerMode, isGalleryPickerOpen, loadGalleryImages, pendingGalleryImages])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2400)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const input = messageInputRef.current
    if (!input) return
    // Phones: grow the one-line composer with its content (up to ~5 lines).
    if (!matchesMedia(MOBILE_QUERY)) {
      input.style.height = ''
      return
    }
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`
  }, [messageText, activeChannelId, compactLayout])

  useEffect(() => {
    const closeMenu = () => {
      // Some browsers fire a click when the finger lifts after a long press.
      if (messageLongPress.justLongPressed()) return
      setContextMenu(null)
    }
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('click', closeMenu)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('blur', closeMenu)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [messageLongPress])

  // Event-driven WebSocket updates (zero 8-second polling storms!).
  // Keep only a gentle 60-second safety fallback when the tab is visible.
  useEffect(() => {
    if (!activeChannelId) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void loadChannels(true)
    }, 60000)
    return () => window.clearInterval(timer)
  }, [activeChannelId, loadChannels])

  useEffect(() => {
    wsClient.connect()
    const offMsg = wsClient.on('channel_message', (event) => {
      const payload = (event.value && typeof event.value === 'object')
        ? (event.value as {
            action?: string
            channelId?: number
            messageId?: number
            senderId?: number
            senderName?: string
            senderType?: string
            preview?: string
            message?: ChannelMessage
          })
        : null
      const evChannelId = event.channelId || payload?.channelId || 0
      const action = payload?.action || 'created'
      const incoming = payload?.message

      if (incoming && incoming.id && evChannelId > 0) {
        if (evChannelId === activeChannelIdRef.current) {
          const vp = messagesViewportRef.current
          if (vp && !highlightPendingRef.current) {
            shouldStickToBottomRef.current = shouldStickToBottomRef.current || (vp.scrollHeight - vp.scrollTop - vp.clientHeight < 120)
          }
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === incoming.id)
            if (idx >= 0) {
              const copy = [...prev]
              copy[idx] = { ...copy[idx], ...incoming }
              return copy
            }
            if (action === 'updated') return prev
            return [...prev, incoming]
          })
          if (action === 'created' && document.visibilityState === 'visible' && conversationVisibleRef.current && (incoming.sender_type === 'ai' || incoming.sender_id !== currentUserId)) {
            if (markReadTimerRef.current) window.clearTimeout(markReadTimerRef.current)
            markReadTimerRef.current = window.setTimeout(() => {
              void markChannelRead(evChannelId)
            }, 500)
          }
        }
        // Update sidebar channel preview & unread badge in memory (no GET /channels storm)
        setChannels((prev) => {
          const exists = prev.some((ch) => ch.id === evChannelId)
          if (!exists) {
            void loadChannels(true)
            return prev
          }
          return prev.map((ch) => {
            if (ch.id !== evChannelId) return ch
            const isViewingNow = evChannelId === activeChannelIdRef.current && conversationVisibleRef.current && document.visibilityState === 'visible'
            const isOwn = incoming.sender_type === 'user' && incoming.sender_id === currentUserId
            const shouldIncUnread = action === 'created' && !isOwn && !isViewingNow
            const nextPreview = incoming.recalled_at
              ? '[已撤回一条消息]'
              : (payload?.preview || incoming.content || ch.last_message_preview)
            if (shouldIncUnread && !ch.is_muted) {
              void playNotificationSound()
            }
            return {
              ...ch,
              last_message_id: action === 'created' ? Math.max(ch.last_message_id || 0, incoming.id) : ch.last_message_id,
              last_message_at: action === 'created' ? incoming.created_at : ch.last_message_at,
              last_message_sender_id: action === 'created' ? (incoming.sender_type === 'ai' ? null : incoming.sender_id) : ch.last_message_sender_id,
              last_message_sender_name: action === 'created' ? (payload?.senderName || incoming.sender_name || ch.last_message_sender_name) : ch.last_message_sender_name,
              last_message_preview: (action === 'created' || incoming.id === ch.last_message_id) ? nextPreview : ch.last_message_preview,
              unread_count: shouldIncUnread ? (ch.unread_count || 0) + 1 : ch.unread_count,
              updated_at: action === 'created' ? incoming.created_at : ch.updated_at,
            }
          })
        })
        return
      }

      // Fallback for legacy WS payloads without embedded message object
      void loadChannels(true)
      if (evChannelId === activeChannelIdRef.current) {
        shouldStickToBottomRef.current = shouldStickToBottomRef.current || Boolean(messagesViewportRef.current && messagesViewportRef.current.scrollHeight - messagesViewportRef.current.scrollTop - messagesViewportRef.current.clientHeight < 120)
        void loadMessages(evChannelId, true)
      }
    })

    // Lightweight read-receipt event: updates staff_read_count/names in-place with ZERO HTTP queries!
    const offRead = wsClient.on('channel_read', (event) => {
      const payload = (event.value && typeof event.value === 'object')
        ? (event.value as { channelId?: number; userId?: number; username?: string; lastReadMessageId?: number })
        : null
      const evChannelId = event.channelId || payload?.channelId || 0
      const readerId = event.userId || payload?.userId || 0
      const readerName = (event.username || payload?.username || '').trim()
      const upToId = payload?.lastReadMessageId || 0
      if (!evChannelId || !readerId) return
      if (readerId === currentUserId) {
        setChannels((prev) => prev.map((ch) => (ch.id === evChannelId ? { ...ch, unread_count: 0, manual_unread: false } : ch)))
        return
      }
      if (evChannelId !== activeChannelIdRef.current || !readerName) return
      setMessages((prev) => prev.map((msg) => {
        if (msg.sender_type === 'user' && msg.sender_id === readerId) return msg
        if (upToId > 0 && msg.id > upToId) return msg
        const existingNames = (msg.staff_read_names || '').split(',').map((s) => s.trim()).filter(Boolean)
        if (existingNames.includes(readerName)) return msg
        const nextNames = [...existingNames, readerName].sort()
        return {
          ...msg,
          staff_read_count: nextNames.length,
          staff_read_names: nextNames.join(', '),
        }
      }))
    })

    return () => {
      offMsg()
      offRead()
      if (markReadTimerRef.current) window.clearTimeout(markReadTimerRef.current)
    }
  }, [currentUserId, loadChannels, loadMessages, markChannelRead, playNotificationSound])

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !activeChannelId) return
      void (async () => {
        await loadMessages(activeChannelId, true)
        await markChannelRead(activeChannelId)
        await loadChannels(true)
      })()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [activeChannelId, loadChannels, loadMessages, markChannelRead])

  useEffect(() => {
    const previewUrls = pendingFiles.map((file) => file.type.startsWith('image/') ? URL.createObjectURL(file) : '')
    setPendingFilePreviewUrls(previewUrls)
    return () => previewUrls.forEach((url) => {
      if (url) URL.revokeObjectURL(url)
    })
  }, [pendingFiles])

  // Position synchronously BEFORE browser paint so entering a channel or AI
  // assistant chat opens immediately at the newest message (zero top-to-bottom jump).
  const lastLoadedMessageId = messages[messages.length - 1]?.id ?? 0
  useLayoutEffect(() => {
    const viewport = messagesViewportRef.current
    if (!viewport || !activeChannelId || loadedMessagesChannelIdRef.current !== activeChannelId) return
    if (highlightPendingRef.current) return
    const pendingScroll = pendingMessageScrollRef.current
    if (pendingScroll === 'bottom') {
      viewport.scrollTop = viewport.scrollHeight
      shouldStickToBottomRef.current = true
      setShowScrollToLatest(false)
      pendingMessageScrollRef.current = null
      return
    }
    if (typeof pendingScroll === 'number') {
      viewport.scrollTop = Math.min(pendingScroll, Math.max(0, viewport.scrollHeight - viewport.clientHeight))
      shouldStickToBottomRef.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120
      setShowScrollToLatest(!shouldStickToBottomRef.current)
      pendingMessageScrollRef.current = null
      return
    }
    if (shouldStickToBottomRef.current) {
      viewport.scrollTop = viewport.scrollHeight
      setShowScrollToLatest(false)
    } else {
      setShowScrollToLatest(true)
    }
  }, [activeChannelId, loadingMessages, lastLoadedMessageId])

  useEffect(() => {
    if (!highlightMessageId || loadedMessagesChannelIdRef.current !== activeChannelId) return
    const frame = window.requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(`[data-message-id="${highlightMessageId}"]`)
      target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
    const timer = window.setTimeout(() => {
      highlightPendingRef.current = null
      setHighlightMessageId(null)
    }, 3200)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [activeChannelId, highlightMessageId, messages])

  // Initialize workbook picker ONCE per modal open transition (never re-triggering
  // when the user clicks another workbook, searches, or navigates folders!).
  useEffect(() => {
    if (!isTablePickerOpen) {
      tablePickerInitDoneRef.current = false
      return
    }
    if (tablePickerInitDoneRef.current) return
    if (!tablePickerOnlyMineLoaded || !rememberedTableFolderLoaded || !rememberedTableWorkbookLoaded) return
    tablePickerInitDoneRef.current = true

    const preferredWorkbookId = pendingTable?.workbook.id || rememberedTableWorkbookId
    const initialWorkbook = workbooks.find((workbook) => (
      workbook.id === preferredWorkbookId
      && (!tablePickerOnlyMine || workbook.owner_id === currentUserId)
    )) || null
    setTablePickerWorkbookId(initialWorkbook ? String(initialWorkbook.id) : '')
    setTablePickerSheetId(pendingTable?.sheet ? String(pendingTable.sheet.id) : '')
    setTablePickerMobileStep('workbooks')
    setTableSheetSearch('')
    if (!pendingTable) {
      setMakePendingTablePublic(Boolean(initialWorkbook?.is_public))
    }
    setTableSearch('')
    setTablePickerPage(1)
    const initialFolderId = pendingTable?.workbook.folder_id ?? rememberedTableFolderId
    void tableFileManager.navigateTo(initialFolderId || null)
  }, [
    currentUserId,
    isTablePickerOpen,
    pendingTable,
    rememberedTableFolderId,
    rememberedTableFolderLoaded,
    rememberedTableWorkbookId,
    rememberedTableWorkbookLoaded,
    tableFileManager.navigateTo,
    tablePickerOnlyMine,
    tablePickerOnlyMineLoaded,
    workbooks,
  ])

  useEffect(() => {
    if (!isTablePickerOpen || tableSearch.trim() || tableFileManager.loading || tablePickerWorkbookId) return
    if (filteredTableWorkbooks.length > 0) {
      selectTablePickerWorkbook(filteredTableWorkbooks[0], false)
    }
  }, [
    filteredTableWorkbooks,
    isTablePickerOpen,
    selectTablePickerWorkbook,
    tableFileManager.loading,
    tablePickerWorkbookId,
    tableSearch,
  ])

  useEffect(() => {
    if (!isTablePickerOpen || !tableFileManager.error || tableFileManager.currentFolderId === null) return
    setRememberedTableFolderId(null)
    void tableFileManager.navigateTo(null)
  }, [isTablePickerOpen, setRememberedTableFolderId, tableFileManager.currentFolderId, tableFileManager.error, tableFileManager.navigateTo])

  useEffect(() => {
    if (!isTablePickerOpen || !tablePickerOnlyMine || tableFileManager.currentFolderId === null) return
    const currentFolder = tableFileManager.breadcrumb.at(-1)
    if (!currentFolder || currentFolder.owner_id === currentUserId) return
    setRememberedTableFolderId(null)
    void tableFileManager.navigateTo(null)
  }, [
    currentUserId,
    isTablePickerOpen,
    setRememberedTableFolderId,
    tableFileManager.breadcrumb,
    tableFileManager.currentFolderId,
    tableFileManager.navigateTo,
    tablePickerOnlyMine,
  ])

  useEffect(() => {
    setTablePickerPage(1)
  }, [tableSearch])

  useEffect(() => {
    if (tablePickerPage > totalTablePickerPages) setTablePickerPage(totalTablePickerPages)
  }, [tablePickerPage, totalTablePickerPages])

  useEffect(() => {
    const resetExternalDrag = () => {
      externalDragDepthRef.current = 0
      setIsExternalFileDragging(false)
    }
    window.addEventListener('dragend', resetExternalDrag)
    window.addEventListener('drop', resetExternalDrag)
    return () => {
      window.removeEventListener('dragend', resetExternalDrag)
      window.removeEventListener('drop', resetExternalDrag)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!tablePickerWorkbookId) {
      setTablePickerSheets([])
      setLoadingTableSheets(false)
      return () => {
        cancelled = true
      }
    }
    const cached = tablePickerSheetCacheRef.current.get(tablePickerWorkbookId)
    if (cached) {
      setTablePickerSheets(cached)
      setLoadingTableSheets(false)
      return () => {
        cancelled = true
      }
    }

    setTablePickerSheets([])
    setLoadingTableSheets(true)
    ;(async () => {
      try {
        // Use ?summary=1 so we fetch sheet metadata only (avoids downloading MBs of cells)
        const res = await api.get<Workbook>(`/workbooks/${tablePickerWorkbookId}?summary=1`)
        if (!cancelled) {
          const sheets = res.code === 0 && res.data?.sheets ? res.data.sheets : []
          tablePickerSheetCacheRef.current.set(tablePickerWorkbookId, sheets)
          setTablePickerSheets(sheets)
        }
      } catch {
        if (!cancelled) setTablePickerSheets([])
      } finally {
        if (!cancelled) setLoadingTableSheets(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [tablePickerWorkbookId])

  useEffect(() => {
    if (!previewImageMessage) return
    setPreviewDirectoryId('')
  }, [previewImageMessage])

  const handleCreateChannel = async () => {
    if (!newChannelName.trim() || creatingChannel) return
    setCreatingChannel(true)
    setError('')
    try {
      const res = await api.post<Channel>('/channels', {
        name: newChannelName.trim(),
        description: newChannelDescription.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        setError(res.message || '创建频道失败')
        return
      }
      setNewChannelName('')
      setNewChannelDescription('')
      setIsCreateOpen(false)
      await loadChannels(true)
      openChannel(res.data.id)
    } catch {
      setError('创建频道失败')
    } finally {
      setCreatingChannel(false)
    }
  }

  const sendMessage = async () => {
    if (!activeChannelId || sending) return
    if (editingMessage) {
      const content = messageText.trim()
      if (!content) return
      setSending(true)
      setError('')
      try {
        const response = await api.put<ChannelMessage>(`/channels/${activeChannelId}/messages/${editingMessage.id}`, { content })
        if (response.code !== 0 || !response.data) {
          setError(response.message || '编辑消息失败')
          return
        }
        setMessages((current) => current.map((message) => message.id === response.data?.id ? response.data : message))
        setEditingMessage(null)
        setMessageText('')
        setNotice('消息已编辑')
      } catch {
        setError('编辑消息失败')
      } finally {
        setSending(false)
      }
      return
    }
    const hasMessage = messageText.trim() || pendingFiles.length > 0 || pendingGalleryImages.length > 0 || pendingTable
    if (!hasMessage) return
    if (selectedAskAssistantId && !messageText.trim()) {
      setError('向机器人提问时需要输入文字问题。')
      return
    }
    if (selectedAskAssistantId && pendingFiles.length + pendingGalleryImages.length > 1) {
      setError('机器人每次只能读取一张图片，请移除多余图片后再发送。')
      return
    }
    setSending(true)
    setAskingAI(Boolean(selectedAskAssistantId))
    setError('')
    shouldStickToBottomRef.current = true
    const targetChannelId = activeChannelId
    let sentAttachmentCount = 0
    const preserveUnsentAttachments = async () => {
      const totalAttachments = pendingFiles.length || pendingGalleryImages.length
      if (sentAttachmentCount <= 0 || totalAttachments === 0 || sentAttachmentCount >= totalAttachments) return
      if (activeChannelIdRef.current !== targetChannelId) return
      setMessageText('')
      draftsByChannelRef.current.delete(targetChannelId)
      if (pendingFiles.length > 0) {
        setPendingFiles(pendingFiles.slice(sentAttachmentCount))
      } else {
        setPendingGalleryImages(pendingGalleryImages.slice(sentAttachmentCount))
      }
      setPendingTable(null)
      setMakePendingTablePublic(false)
      setReplyingToMessage(null)
      setNotice(`已发送 ${sentAttachmentCount} 张图片，剩余 ${totalAttachments - sentAttachmentCount} 张待重试`)
      await Promise.all([loadMessages(targetChannelId, true), loadChannels(true)])
    }
    try {
      if (selectedAskAssistantId) {
        let attachmentId = pendingGalleryImages[0]?.id
        if (pendingFiles[0]) {
          const uploadRes = await api.upload(pendingFiles[0])
          if (uploadRes.code !== 0 || !uploadRes.data?.id) {
            setError(uploadRes.message || '附件上传失败')
            return
          }
          attachmentId = uploadRes.data.id
        }
        const response = await api.post<ChannelAIAskResult>(`/channels/${targetChannelId}/ai/ask`, {
          assistant_id: selectedAskAssistantId,
          content: messageText.trim(),
          reply_to_message_id: replyingToMessage?.id,
          attachment_id: attachmentId,
          workbook_id: pendingTable?.workbook.id,
          sheet_ids: pendingTable?.sheet ? [pendingTable.sheet.id] : [],
        })
        if (response.code !== 0 || !response.data) {
          setError(response.message || '机器人回答失败')
          return
        }
        draftsByChannelRef.current.delete(targetChannelId)
        if (activeChannelIdRef.current === targetChannelId) {
          setMessageText('')
          setPendingFiles([])
          setPendingGalleryImages([])
          setPendingTable(null)
          setMakePendingTablePublic(false)
          setReplyingToMessage(null)
          if (fileInputRef.current) fileInputRef.current.value = ''
          if (imageInputRef.current) imageInputRef.current.value = ''
          if (activeChannel?.channel_type !== 'ai_private') setSelectedAskAssistantId(null)
          const aiAdded = [response.data.user_message, response.data.assistant_message].filter(Boolean) as ChannelMessage[]
          if (aiAdded.length > 0) {
            shouldStickToBottomRef.current = true
            setMessages((prev) => {
              const map = new Map(prev.map((m) => [m.id, m]))
              for (const m of aiAdded) map.set(m.id, m)
              return Array.from(map.values()).sort((a, b) => a.id - b.id)
            })
          }
        }
        notifyDataChanged({
          source: 'ai',
          sheetIds: response.data.changed_sheet_ids || response.data.touched_sheet_ids || [],
          resourcesChanged: Boolean(response.data.resources_changed),
        })
        return
      }

      const attachmentsToSend: Array<{ file?: File; galleryImage?: GalleryImage }> = pendingFiles.length > 0
        ? pendingFiles.map((file) => ({ file }))
        : pendingGalleryImages.length > 0
          ? pendingGalleryImages.map((galleryImage) => ({ galleryImage }))
          : [{}]
      const createdMessages: ChannelMessage[] = []
      for (let index = 0; index < attachmentsToSend.length; index += 1) {
        const { file, galleryImage } = attachmentsToSend[index]
        const isFirstMessage = index === 0
        const formData = new FormData()
        formData.append('content', isFirstMessage ? messageText.trim() : '')
        if (file) formData.append('file', file)
        if (galleryImage) formData.append('attachment_id', String(galleryImage.id))
        if (isFirstMessage && pendingTable) {
          formData.append('linked_workbook_id', String(pendingTable.workbook.id))
          if (pendingTable.sheet) formData.append('linked_sheet_id', String(pendingTable.sheet.id))
          if (makePendingTablePublic) formData.append('make_workbook_public', 'true')
        }
        if (isFirstMessage && replyingToMessage) formData.append('reply_to_message_id', String(replyingToMessage.id))
        if (file?.type.startsWith('image/') && savePendingImage) {
          formData.append('save_to_gallery', 'true')
          if (selectedDirectoryId) formData.append('gallery_directory_id', selectedDirectoryId)
        }
        const data = await api.form<ChannelMessage>(`/channels/${targetChannelId}/messages`, formData, 'POST')
        if (data.code !== 0) {
          await preserveUnsentAttachments()
          setError(data.message || '发送失败')
          return
        }
        if (data.data) createdMessages.push(data.data)
        if (file || galleryImage) sentAttachmentCount += 1
      }
      draftsByChannelRef.current.delete(targetChannelId)
      if (activeChannelIdRef.current === targetChannelId) {
        setMessageText('')
        setPendingFiles([])
        setPendingGalleryImages([])
        setPendingTable(null)
        setMakePendingTablePublic(false)
        setReplyingToMessage(null)
        setSavePendingImage(false)
        setSelectedDirectoryId('')
        if (fileInputRef.current) fileInputRef.current.value = ''
        if (imageInputRef.current) imageInputRef.current.value = ''
        if (createdMessages.length > 0) {
          shouldStickToBottomRef.current = true
          setMessages((prev) => {
            const map = new Map(prev.map((m) => [m.id, m]))
            for (const m of createdMessages) map.set(m.id, m)
            return Array.from(map.values()).sort((a, b) => a.id - b.id)
          })
        }
      }
      if (savePendingImage) void loadDirectories()
    } catch (sendError) {
      await preserveUnsentAttachments()
      setError(sendError instanceof Error ? sendError.message : '发送失败')
    } finally {
      setSending(false)
      setAskingAI(false)
    }
  }

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && mentionCandidates.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionSelectedIndex((idx) => (idx + 1) % mentionCandidates.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionSelectedIndex((idx) => (idx - 1 + mentionCandidates.length) % mentionCandidates.length)
        return
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) {
        event.preventDefault()
        const picked = mentionCandidates[Math.min(mentionSelectedIndex, mentionCandidates.length - 1)]
        if (picked) handlePickMention(picked)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setMentionQuery(null)
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    // On-screen keyboards use Enter for new lines; the send button sends.
    if (matchesMedia(COARSE_POINTER_QUERY) && matchesMedia(MOBILE_QUERY)) return
    event.preventDefault()
    void sendMessage()
  }

  const selectPendingFiles = (files: File[]) => {
    const selectedFiles = files.filter((file) => file.size > 0)
    if (selectedFiles.length === 0) return
    if (editingMessage) {
      setError('编辑消息时不能添加附件')
      return
    }
    if (selectedFiles.length > 1 && selectedFiles.some((file) => !file.type.startsWith('image/'))) {
      setError('批量上传仅支持图片，其他文件请单独发送。')
      return
    }
    if (selectedAskAssistantId && selectedFiles.length > 1) {
      setError('机器人每次只能读取一张图片。')
      return
    }
    if (selectedAskAssistantId) {
      const file = selectedFiles[0]
      const isImage = file.type.startsWith('image/')
      if (isImage && !selectedAskAssistant?.supports_vision) {
        setError('当前机器人未启用图片理解能力。')
        return
      }
      if (!isImage && !selectedAskAssistant?.supports_files) {
        setError('当前机器人未启用文件读取能力。')
        return
      }
    }
    const allImages = selectedFiles.every((file) => file.type.startsWith('image/'))
    let nextFiles = selectedFiles
    if (allImages && !selectedAskAssistantId && pendingFiles.every((file) => file.type.startsWith('image/'))) {
      const next = [...pendingFiles]
      for (const file of selectedFiles) {
        if (!next.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) {
          next.push(file)
        }
      }
      nextFiles = next
    }
    setPendingFiles(nextFiles)
    setPendingGalleryImages([])
    setSavePendingImage(false)
    setSelectedDirectoryId('')
    setError('')
    if (nextFiles.length > 1) setNotice(`已选择 ${nextFiles.length} 张图片，将按顺序发送`)
    window.requestAnimationFrame(() => messageInputRef.current?.focus())
  }

  const handleExternalFileDragEnter = (event: ReactDragEvent<HTMLElement>) => {
    if (!activeChannel || sending || !hasDraggedFiles(event.dataTransfer)) return
    event.preventDefault()
    externalDragDepthRef.current += 1
    setIsExternalFileDragging(true)
  }

  const handleExternalFileDragOver = (event: ReactDragEvent<HTMLElement>) => {
    if (!activeChannel || sending || !hasDraggedFiles(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (!isExternalFileDragging) setIsExternalFileDragging(true)
  }

  const handleExternalFileDragLeave = (event: ReactDragEvent<HTMLElement>) => {
    if (!isExternalFileDragging) return
    event.preventDefault()
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1)
    if (externalDragDepthRef.current === 0) setIsExternalFileDragging(false)
  }

  const handleExternalFileDrop = (event: ReactDragEvent<HTMLElement>) => {
    if (!activeChannel || sending || !hasDraggedFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    externalDragDepthRef.current = 0
    setIsExternalFileDragging(false)
    const files = Array.from(event.dataTransfer.files || [])
    if (files.length === 0) return
    if (files.length > 1 && files.every((file) => file.type.startsWith('image/'))) {
      selectPendingFiles(files)
      return
    }
    selectPendingFiles([files[0]])
    if (files.length > 1) setNotice(`已添加 ${files[0].name}；批量拖拽仅支持图片`)
  }

  const clearPendingFiles = () => {
    setPendingFiles([])
    setSavePendingImage(false)
    setSelectedDirectoryId('')
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (imageInputRef.current) imageInputRef.current.value = ''
  }

  const removePendingFile = (index: number) => {
    const next = pendingFiles.filter((_, itemIndex) => itemIndex !== index)
    setPendingFiles(next)
    if (next.length === 0) {
      setSavePendingImage(false)
      setSelectedDirectoryId('')
      if (fileInputRef.current) fileInputRef.current.value = ''
      if (imageInputRef.current) imageInputRef.current.value = ''
    }
  }

  const clearPendingGalleryImages = () => {
    setPendingGalleryImages([])
  }

  const removePendingGalleryImage = (imageId: number) => {
    setPendingGalleryImages((current) => current.filter((image) => image.id !== imageId))
  }

  const confirmGallerySelection = async () => {
    const selected = selectedGalleryImageIds
      .map((imageId) => galleryImages.find((image) => image.id === imageId))
      .filter((image): image is GalleryImage => Boolean(image))
    if (selected.length === 0) return
    if (galleryPickerMode === 'channel-avatar') {
      await setChannelAvatar(selected[0].id)
      setIsGalleryPickerOpen(false)
      return
    }
    if (selectedAskAssistantId && selected.length > 1) {
      setError('机器人每次只能读取一张图库图片。')
      return
    }
    setPendingGalleryImages(selected)
    setPendingFiles([])
    setSavePendingImage(false)
    setSelectedDirectoryId('')
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (imageInputRef.current) imageInputRef.current.value = ''
    setIsGalleryPickerOpen(false)
  }

  const toggleGalleryImageSelection = (imageId: number) => {
    if (galleryPickerMode === 'channel-avatar' || selectedAskAssistantId) {
      setSelectedGalleryImageIds([imageId])
      return
    }
    setSelectedGalleryImageIds((current) => current.includes(imageId)
      ? current.filter((id) => id !== imageId)
      : [...current, imageId])
  }

  const confirmTableSelection = (overrideSheet?: Sheet | null) => {
    if (!selectedPickerWorkbook) return
    const selectedSheet = overrideSheet !== undefined
      ? (overrideSheet || undefined)
      : (tablePickerSheetId
          ? tablePickerSheets.find((sheet) => String(sheet.id) === tablePickerSheetId)
          : undefined)
    setPendingTable({ workbook: selectedPickerWorkbook, sheet: selectedSheet })
    setIsTablePickerOpen(false)
  }

  const openForwardDialog = (message: ChannelMessage) => {
    setForwardingMessage(message)
    setForwardTargetChannelId('')
    setForwardSearch('')
  }

  const forwardMessageToChannel = async (message: ChannelMessage, targetChannelId: number) => {
    if (message.channel_id === targetChannelId) return false
    setForwarding(true)
    setError('')
    try {
      const res = await api.post<ChannelMessage>(
        `/channels/${message.channel_id}/messages/${message.id}/forward`,
        { target_channel_id: targetChannelId }
      )
      if (res.code !== 0) {
        setError(res.message || '转发失败')
        return false
      }
      await loadChannels(true)
      return true
    } catch {
      setError('转发失败')
      return false
    } finally {
      setForwarding(false)
    }
  }

  const handleForward = async () => {
    if (!forwardingMessage || !forwardTargetChannelId || forwarding) return
    const success = await forwardMessageToChannel(forwardingMessage, Number(forwardTargetChannelId))
    if (!success) return
    setForwardingMessage(null)
    setForwardTargetChannelId('')
    setNotice('消息已转发')
  }

  const handleTogglePin = async (channel: Channel) => {
    if (pinningChannelId) return
    setPinningChannelId(channel.id)
    try {
      const res = await api.post(`/channels/${channel.id}/pin`, { pinned: !channel.is_pinned })
      if (res.code !== 0) {
        setError(res.message || '置顶操作失败')
        return
      }
      await loadChannels(true)
    } catch {
      setError('置顶操作失败')
    } finally {
      setPinningChannelId(null)
    }
  }

  const handlePinnedChannelDrop = async (targetChannelId: number) => {
    if (!draggingPinnedChannelId || draggingPinnedChannelId === targetChannelId || reorderingPins) return
    const pinnedChannels = sortedChannels.filter((channel) => channel.is_pinned)
    const fromIndex = pinnedChannels.findIndex((channel) => channel.id === draggingPinnedChannelId)
    const targetIndex = pinnedChannels.findIndex((channel) => channel.id === targetChannelId)
    if (fromIndex < 0 || targetIndex < 0) return
    const reordered = [...pinnedChannels]
    const [moved] = reordered.splice(fromIndex, 1)
    reordered.splice(targetIndex, 0, moved)
    const orderIds = reordered.map((channel) => channel.id)
    setChannels((current) => current.map((channel) => {
      const orderIndex = orderIds.indexOf(channel.id)
      return orderIndex >= 0 ? { ...channel, pin_sort_order: orderIndex + 1 } : channel
    }))
    setReorderingPins(true)
    try {
      const res = await api.put('/channels/pins/order', { channel_ids: orderIds })
      if (res.code !== 0) {
        setError(res.message || '保存置顶顺序失败')
        await loadChannels(true)
      }
    } catch {
      setError('保存置顶顺序失败')
      await loadChannels(true)
    } finally {
      setDraggingPinnedChannelId(null)
      setReorderingPins(false)
    }
  }

  const setChannelAvatar = async (attachmentId: number) => {
    if (!activeChannel) return
    const res = await api.put<Channel>(`/channels/${activeChannel.id}/avatar`, { attachment_id: attachmentId })
    if (res.code !== 0) throw new Error(res.message || '设置频道头像失败')
    await loadChannels(true)
    setNotice('频道头像已更新')
  }

  const handleChannelAvatarUpload = async (file: File | null) => {
    if (!file || !activeChannel || uploadingChannelAvatar) return
    if (!file.type.startsWith('image/')) {
      setError('频道头像必须是图片')
      return
    }
    setUploadingChannelAvatar(true)
    try {
      const uploadRes = await api.upload(file)
      if (uploadRes.code !== 0 || !uploadRes.data?.id) throw new Error(uploadRes.message || '上传头像失败')
      await setChannelAvatar(uploadRes.data.id)
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : '上传头像失败')
    } finally {
      setUploadingChannelAvatar(false)
      if (channelAvatarInputRef.current) channelAvatarInputRef.current.value = ''
    }
  }

  const startReply = (message: ChannelMessage) => {
    if (message.recalled_at) return
    setEditingMessage(null)
    setReplyingToMessage(message)
    setContextMenu(null)
    window.requestAnimationFrame(() => messageInputRef.current?.focus())
  }

  const startEditMessage = (message: ChannelMessage) => {
    if (!canEditMessage(message, currentUserId)) return
    setContextMenu(null)
    setReplyingToMessage(null)
    setSelectedAskAssistantId(null)
    setPendingFiles([])
    setPendingGalleryImages([])
    setPendingTable(null)
    setEditingMessage(message)
    setMessageText(message.content)
    window.requestAnimationFrame(() => {
      messageInputRef.current?.focus()
      messageInputRef.current?.setSelectionRange(message.content.length, message.content.length)
    })
  }

  const cancelEditMessage = () => {
    setEditingMessage(null)
    setMessageText('')
  }

  const handleRecallMessage = async (message: ChannelMessage) => {
    if (!canRecallMessage(message, currentUserId) || recallingMessageId) return
    setRecallingMessageId(message.id)
    setContextMenu(null)
    try {
      const res = await api.post<ChannelMessage>(`/channels/${message.channel_id}/messages/${message.id}/recall`)
      if (res.code !== 0) {
        setError(res.message || '撤回消息失败')
        return
      }
      setMessages((current) => current.map((item) => item.id === message.id && res.data ? res.data : item))
      setReplyingToMessage((current) => current?.id === message.id ? null : current)
      setNotice('消息已撤回')
      await loadChannels(true)
    } catch {
      setError('撤回消息失败')
    } finally {
      setRecallingMessageId(null)
    }
  }

  const handleTranslateMessage = async (message: ChannelMessage) => {
    if (!message.content || message.recalled_at || translatingMessageId) return
    setTranslatingMessageId(message.id)
    setContextMenu(null)
    setError('')
    try {
      const response = await api.post<ChannelMessage>(`/channels/${message.channel_id}/messages/${message.id}/translate`, {
        target_language: 'zh-CN',
      })
      if (response.code !== 0 || !response.data) {
        setError(response.message || 'AI 翻译失败')
        return
      }
      setMessages((current) => current.map((item) => item.id === message.id ? response.data! : item))
      setNotice('译文已显示在原文下方')
    } catch {
      setError('AI 翻译失败')
    } finally {
      setTranslatingMessageId(null)
    }
  }

  const handleImportWorkbook = async (message: ChannelMessage) => {
    if (!isExcelWorkbookMessage(message) || message.linked_workbook_id || importingWorkbookMessageId) return
    setImportingWorkbookMessageId(message.id)
    setContextMenu(null)
    setError('')
    try {
      const response = await api.post<WorkbookImportResult>(`/channels/${message.channel_id}/messages/${message.id}/import-workbook`, {})
      if (response.code !== 0 || !response.data) {
        setError(response.message || '保存工作簿失败')
        return
      }
      notifyDataChanged({ source: 'ai', sheetIds: [], resourcesChanged: true })
      await Promise.all([loadMessages(message.channel_id, true), loadChannels(true)])
      setNotice(`已保存工作簿「${response.data.workbook.name}」`)
    } catch {
      setError('保存工作簿失败')
    } finally {
      setImportingWorkbookMessageId(null)
    }
  }

  const loadBackups = async () => {
    setLoadingBackups(true)
    try {
      const response = await api.get<ChannelBackup[]>('/channel-backups')
      setChannelBackups(response.code === 0 && response.data ? response.data : [])
    } catch {
      setChannelBackups([])
    } finally {
      setLoadingBackups(false)
    }
  }

  const loadBackupRestores = async (backupId: number) => {
    setSelectedBackupId(backupId)
    try {
      const response = await api.get<ChannelBackupRestore[]>(`/channel-backups/${backupId}/restores`)
      setBackupRestores(response.code === 0 && response.data ? response.data : [])
    } catch {
      setBackupRestores([])
    }
  }

  const handleCreateBackup = async () => {
    if (!activeChannel || creatingBackup) return
    setCreatingBackup(true)
    setError('')
    try {
      const response = await api.post<ChannelBackup>(`/channels/${activeChannel.id}/backups`)
      if (response.code !== 0 || !response.data) {
        setError(response.message || '创建频道备份失败')
        return
      }
      await loadBackups()
      setNotice(`已备份 ${response.data.message_count} 条消息`)
    } catch {
      setError('创建频道备份失败')
    } finally {
      setCreatingBackup(false)
    }
  }

  const handleRestoreBackup = async (backup: ChannelBackup) => {
    if (!activeChannel || restoringBackupId) return
    if (!window.confirm(`将备份「${backup.source_channel_name}」中的 ${backup.message_count} 条消息追加到当前频道，是否继续？`)) return
    setRestoringBackupId(backup.id)
    setError('')
    try {
      const response = await api.post<ChannelBackupRestore>(`/channels/${activeChannel.id}/backups/${backup.id}/restore`)
      if (response.code !== 0 || !response.data) {
        setError(response.message || '恢复频道备份失败')
        return
      }
      shouldStickToBottomRef.current = true
      await Promise.all([loadBackups(), loadMessages(activeChannel.id, true), loadChannels(true)])
      if (selectedBackupId === backup.id) await loadBackupRestores(backup.id)
      setNotice(`已恢复 ${response.data.message_count} 条消息`)
    } catch {
      setError('恢复频道备份失败')
    } finally {
      setRestoringBackupId(null)
    }
  }

  const handleDeleteBackup = async (backup: ChannelBackup) => {
    if (deletingBackupId || !window.confirm(`确认删除备份「${backup.filename}」？`)) return
    setDeletingBackupId(backup.id)
    try {
      const response = await api.delete(`/channel-backups/${backup.id}`)
      if (response.code !== 0) {
        setError(response.message || '删除备份失败')
        return
      }
      if (selectedBackupId === backup.id) {
        setSelectedBackupId(null)
        setBackupRestores([])
      }
      await loadBackups()
      setNotice('频道备份已删除')
    } catch {
      setError('删除备份失败')
    } finally {
      setDeletingBackupId(null)
    }
  }

  const handleSaveChannelSettings = async () => {
    if (!activeChannel || !manageChannelName.trim() || savingChannel) return
    setSavingChannel(true)
    try {
      const res = await api.put<Channel>(`/channels/${activeChannel.id}`, {
        name: manageChannelName.trim(),
        description: manageChannelDescription.trim(),
      })
      if (res.code !== 0) {
        setError(res.message || '保存频道设置失败')
        return
      }
      await loadChannels(true)
      setNotice('频道设置已保存')
    } catch {
      setError('保存频道设置失败')
    } finally {
      setSavingChannel(false)
    }
  }

  const loadWhatsAppLink = async (channelId: number) => {
    const requestSequence = ++whatsAppRequestSequenceRef.current
    setLoadingWhatsApp(true)
    setRefreshingWhatsAppChats(false)
    whatsAppSearchRefreshRef.current = ''
    setWhatsAppChatSearch('')
    try {
      const [linkResponse, accountsResponse] = await Promise.all([
        api.get<WhatsAppChannelLink | null>(`/channels/${channelId}/whatsapp-link`),
        currentUser && isAdmin(currentUser)
          ? api.get<WhatsAppAccount[]>('/admin/whatsapp/accounts')
          : api.get<WhatsAppAccount>('/whatsapp/account'),
      ])
      const link = linkResponse.code === 0 ? linkResponse.data || null : null
      const accounts = currentUser && isAdmin(currentUser)
        ? ((accountsResponse.data as WhatsAppAccount[] | undefined) || [])
        : (accountsResponse.data ? [accountsResponse.data as WhatsAppAccount] : [])
      if (requestSequence !== whatsAppRequestSequenceRef.current) return
      setWhatsAppAccounts(accounts)
      setWhatsAppLink(link)
      const accountId = link?.whatsapp_account_id || accounts[0]?.id || 0
      setSelectedWhatsAppAccountId(accountId ? String(accountId) : '')
      setSelectedWhatsAppChatId(link?.whatsapp_chat_id || '')
      setSyncWhatsAppInbound(link?.sync_inbound ?? true)
      setSyncWhatsAppOutbound(link?.sync_outbound ?? true)
      const account = accounts.find((item) => item.id === accountId)
      if (account?.status === 'ready') {
        const chatsResponse = currentUser && isAdmin(currentUser)
          ? await api.get<WhatsAppChat[]>(`/admin/whatsapp/accounts/${account.user_id}/chats`)
          : await api.get<WhatsAppChat[]>('/whatsapp/chats')
        if (requestSequence === whatsAppRequestSequenceRef.current) setWhatsAppChats(chatsResponse.code === 0 && chatsResponse.data ? chatsResponse.data : [])
      } else {
        setWhatsAppChats([])
      }
    } catch {
      if (requestSequence === whatsAppRequestSequenceRef.current) {
        setWhatsAppAccounts([])
        setWhatsAppChats([])
      }
    } finally {
      if (requestSequence === whatsAppRequestSequenceRef.current) setLoadingWhatsApp(false)
    }
  }

  const handleWhatsAppAccountSelection = async (accountId: string) => {
    const requestSequence = ++whatsAppRequestSequenceRef.current
    setSelectedWhatsAppAccountId(accountId)
    setSelectedWhatsAppChatId('')
    setRefreshingWhatsAppChats(false)
    whatsAppSearchRefreshRef.current = ''
    setWhatsAppChatSearch('')
    setWhatsAppChats([])
    const account = whatsAppAccounts.find((item) => String(item.id) === accountId)
    if (!account || account.status !== 'ready') {
      setLoadingWhatsApp(false)
      return
    }
    setLoadingWhatsApp(true)
    try {
      const response = currentUser && isAdmin(currentUser)
        ? await api.get<WhatsAppChat[]>(`/admin/whatsapp/accounts/${account.user_id}/chats`)
        : await api.get<WhatsAppChat[]>('/whatsapp/chats')
      if (requestSequence === whatsAppRequestSequenceRef.current) setWhatsAppChats(response.code === 0 && response.data ? response.data : [])
    } finally {
      if (requestSequence === whatsAppRequestSequenceRef.current) setLoadingWhatsApp(false)
    }
  }

  const handleSaveWhatsAppLink = async () => {
    if (!activeChannel || !selectedWhatsAppAccountId || !selectedWhatsAppChatId || savingWhatsApp) return
    const chat = whatsAppChats.find((item) => item.id === selectedWhatsAppChatId)
    setSavingWhatsApp(true)
    setError('')
    try {
      const response = await api.put<WhatsAppChannelLink>(`/channels/${activeChannel.id}/whatsapp-link`, {
        whatsapp_account_id: Number(selectedWhatsAppAccountId),
        whatsapp_chat_id: selectedWhatsAppChatId,
        whatsapp_chat_name: chat?.name || whatsAppLink?.whatsapp_chat_name || selectedWhatsAppChatId,
        sync_inbound: syncWhatsAppInbound,
        sync_outbound: syncWhatsAppOutbound,
      })
      if (response.code !== 0 || !response.data) {
        setError(response.message || '保存 WhatsApp 关联失败')
        return
      }
      setWhatsAppLink(response.data)
      setNotice('频道 WhatsApp 关联已保存')
    } catch {
      setError('保存 WhatsApp 关联失败')
    } finally {
      setSavingWhatsApp(false)
    }
  }

  const handleDeleteWhatsAppLink = async () => {
    if (!activeChannel || !whatsAppLink || savingWhatsApp) return
    setSavingWhatsApp(true)
    try {
      const response = await api.delete(`/channels/${activeChannel.id}/whatsapp-link`)
      if (response.code !== 0) {
        setError(response.message || '取消 WhatsApp 关联失败')
        return
      }
      setWhatsAppLink(null)
      setSelectedWhatsAppAccountId(whatsAppAccounts[0]?.id ? String(whatsAppAccounts[0].id) : '')
      setSelectedWhatsAppChatId('')
      setNotice('已取消 WhatsApp 关联')
    } finally {
      setSavingWhatsApp(false)
    }
  }

  const handleSyncWhatsAppHistory = async () => {
    if (!activeChannel || !whatsAppLink || syncingWhatsAppHistory) return
    setSyncingWhatsAppHistory(true)
    setError('')
    try {
      const response = await api.post<WhatsAppHistorySyncResult>(`/channels/${activeChannel.id}/whatsapp/sync-history`, { limit: 500 })
      if (response.code !== 0 || !response.data) {
        setError(response.message || '同步 WhatsApp 历史消息失败')
        return
      }
      shouldStickToBottomRef.current = true
      await Promise.all([loadMessages(activeChannel.id, true), loadChannels(true)])
      setNotice(`已同步 ${response.data.imported} 条历史消息，跳过 ${response.data.skipped} 条已有消息`)
    } catch {
      setError('同步 WhatsApp 历史消息失败')
    } finally {
      setSyncingWhatsAppHistory(false)
    }
  }

  const handleSyncWhatsAppContacts = async () => {
    if (!selectedWhatsAppAccountId || syncingWhatsAppContacts) return
    setSyncingWhatsAppContacts(true)
    setError('')
    try {
      const response = await api.post<WhatsAppContactSyncResult>('/whatsapp/contacts/sync-channels', {
        whatsapp_account_id: Number(selectedWhatsAppAccountId),
        limit: 1000,
      })
      if (response.code !== 0 || !response.data) {
        setError(response.message || '同步 WhatsApp 客户失败')
        return
      }
      await loadChannels(true)
      const failureText = response.data.failed > 0 ? `，${response.data.failed} 个失败` : ''
      const warningText = response.data.errors?.length ? `，${response.data.errors.length} 个头像或联系人信息未完整同步` : ''
      setNotice(`已创建 ${response.data.created} 个客户频道，检查并更新 ${response.data.skipped} 个已有联系人${failureText}${warningText}`)
    } catch {
      setError('同步 WhatsApp 客户失败')
    } finally {
      setSyncingWhatsAppContacts(false)
    }
  }

  const handleSendMessageToWhatsApp = async (message: ChannelMessage) => {
    setContextMenu(null)
    try {
      const response = await api.post(`/channels/${message.channel_id}/messages/${message.id}/whatsapp`)
      if (response.code !== 0) {
        setError(response.message || '发送到 WhatsApp 失败')
        return
      }
      setNotice('消息已发送到 WhatsApp')
    } catch {
      setError('发送到 WhatsApp 失败')
    }
  }

  const openManageChannel = () => {
    if (!activeChannel) return
    setManageChannelName(activeChannel.name)
    setManageChannelDescription(activeChannel.description || '')
    setMemberSearch('')
    setSelectedMemberIds([])
    setChannelMembers([])
    setChannelAIMembers([])
    setSelectedChannelAssistantIds([])
    setWhatsAppChatSearch('')
    setBackupRestores([])
    setSelectedBackupId(null)
    setIsManageOpen(true)
    void Promise.all([loadChannelMembers(activeChannel.id), loadShareableUsers(), loadAvailableAssistants(), loadChannelAIMembers(activeChannel.id), loadBackups()])
  }

  const handleSaveAIMembers = async () => {
    if (!activeChannel || savingAssistants) return
    setSavingAssistants(true)
    setError('')
    try {
      const res = await api.put<ChannelAIMember[]>(`/channels/${activeChannel.id}/ai-members`, {
        assistant_ids: selectedChannelAssistantIds,
      })
      if (res.code !== 0 || !res.data) {
        setError(res.message || '保存频道机器人失败')
        return
      }
      setChannelAIMembers(res.data)
      await loadChannels(true)
      setNotice('频道机器人已更新')
    } catch {
      setError('保存频道机器人失败')
    } finally {
      setSavingAssistants(false)
    }
  }

  const handleOpenAIPrivateChannel = async (assistant: AIAssistant) => {
    if (openingAssistantId !== null) return
    setOpeningAssistantId(assistant.id)
    setError('')
    try {
      const res = await api.post<Channel>('/channels/ai/private', { assistant_id: assistant.id })
      if (res.code !== 0 || !res.data) {
        setError(res.message || '打开机器人私聊失败')
        return
      }
      await loadChannels(true)
      openChannel(res.data.id)
      setSelectedAskAssistantId(assistant.id)
      setIsAssistantPickerOpen(false)
    } catch {
      setError('打开机器人私聊失败')
    } finally {
      setOpeningAssistantId(null)
    }
  }

  const selectAssistantForQuestion = (assistantID: number, message?: ChannelMessage) => {
    if (pendingFiles.length > 0 || pendingGalleryImages.length > 0 || pendingTable) {
      setError('当前已有待发送附件，请先移除附件再向机器人提问。')
      setContextMenu(null)
      return
    }
    const assistant = channelAIMembers.find((item) => item.assistant_id === assistantID)
    setSelectedAskAssistantId(assistantID)
    if (message) {
      setReplyingToMessage(message)
      setMessageText((current) => current.trim() ? current : `请结合这条消息回答：${messagePreview(message)}`)
    }
    setContextMenu(null)
    window.requestAnimationFrame(() => messageInputRef.current?.focus())
    if (assistant) setNotice(`已 @${assistant.name}`)
  }

  const toggleSelectedMember = (userId: number) => {
    setSelectedMemberIds((current) => current.includes(userId)
      ? current.filter((id) => id !== userId)
      : [...current, userId])
  }

  const toggleSelectedAssistant = (assistantId: number) => {
    setSelectedChannelAssistantIds((current) => current.includes(assistantId)
      ? current.filter((id) => id !== assistantId)
      : [...current, assistantId])
  }

  const handleAskAssistantSelection = (value: string) => {
    const assistantId = Number(value)
    setSelectedAskAssistantId(assistantId > 0 ? assistantId : null)
    window.requestAnimationFrame(() => messageInputRef.current?.focus())
  }

  const handleAddMembers = async () => {
    if (!activeChannel || selectedMemberIds.length === 0 || addingMembers) return
    setAddingMembers(true)
    try {
      const res = await api.post<ChannelMember[]>(`/channels/${activeChannel.id}/members`, { user_ids: selectedMemberIds })
      if (res.code !== 0 || !res.data) {
        setError(res.message || '添加成员失败')
        return
      }
      setChannelMembers(res.data)
      setSelectedMemberIds([])
      await loadChannels(true)
      setNotice('成员已添加')
    } catch {
      setError('添加成员失败')
    } finally {
      setAddingMembers(false)
    }
  }

  const handleRemoveMember = async (member: ChannelMember) => {
    if (!activeChannel || member.role === 'owner' || removingMemberId) return
    setRemovingMemberId(member.user_id)
    try {
      const res = await api.delete(`/channels/${activeChannel.id}/members/${member.user_id}`)
      if (res.code !== 0) {
        setError(res.message || '移除成员失败')
        return
      }
      await Promise.all([loadChannelMembers(activeChannel.id), loadChannels(true)])
    } catch {
      setError('移除成员失败')
    } finally {
      setRemovingMemberId(null)
    }
  }

  const handleDeleteChannel = async () => {
    if (!activeChannel || !window.confirm(`确定删除频道“${activeChannel.name}”吗？频道消息也会一并删除。`)) return
    try {
      const res = await api.delete(`/channels/${activeChannel.id}`)
      if (res.code !== 0) {
        setError(res.message || '删除频道失败')
        return
      }
      setIsManageOpen(false)
      setActiveChannelId(null)
      setMobileChatOpen(false)
      await loadChannels(true)
    } catch {
      setError('删除频道失败')
    }
  }

  const handleSaveImage = async (message: ChannelMessage, directoryId = previewDirectoryId) => {
    if (savingImage || !message.attachment_id) return
    setSavingImage(true)
    try {
      const res = await api.post(`/channels/${message.channel_id}/messages/${message.id}/save-image`, {
        gallery_directory_id: directoryId ? Number(directoryId) : undefined,
      })
      if (res.code !== 0) {
        setError(res.message || '保存图片失败')
        return
      }
      setSavedImageIds((current) => current.includes(message.id) ? current : [...current, message.id])
      setNotice('图片已保存到图库')
      await loadDirectories()
    } catch {
      setError('保存图片失败')
    } finally {
      setSavingImage(false)
    }
  }

  const handleTransformMessageImage = async (transform: ImageTransform) => {
    const message = previewImageMessage
    if (!message?.attachment_url || !message.attachment_id || transformingMessageImage) return
    setTransformingMessageImage(transform)
    setError('')
    try {
      const file = await transformRemoteImage(
        message.attachment_url,
        message.attachment_filename || 'channel-image',
        message.attachment_mime_type || 'image/png',
        transform,
      )
      const formData = new FormData()
      formData.append('file', file)
      const res = await api.form<ChannelMessage>(`/channels/${message.channel_id}/messages/${message.id}/image`, formData, 'PUT')
      if (res.code !== 0 || !res.data) {
        setError(res.message || `${imageTransformLabel(transform)}失败`)
        return
      }
      const updated = res.data
      setMessages((current) => current.map((item) => item.id === updated.id ? updated : item))
      setHistoryResults((current) => current.map((item) => item.id === updated.id ? {
        ...item,
        attachment_url: updated.attachment_url,
        attachment_filename: updated.attachment_filename,
        attachment_mime_type: updated.attachment_mime_type,
        attachment_size: updated.attachment_size,
      } : item))
      setGalleryImages((current) => current.map((image) => image.id === updated.attachment_id ? {
        ...image,
        url: updated.attachment_url || image.url,
        thumbnail_url: imageThumbnailUrl(updated.attachment_url || image.url, 320),
        filename: updated.attachment_filename || image.filename,
        mime_type: updated.attachment_mime_type || image.mime_type,
        size: updated.attachment_size ?? image.size,
      } : image))
      setPreviewImageMessage(updated)
      setNotice(`${imageTransformLabel(transform)}完成，图片已自动保存`)
    } catch (error) {
      setError(error instanceof Error ? error.message : `${imageTransformLabel(transform)}失败`)
    } finally {
      setTransformingMessageImage(null)
    }
  }

  const openHistorySearch = (channelId?: number) => {
    const nextChannelId = channelId ? String(channelId) : ''
    if (nextChannelId !== historyChannelId) {
      setHistoryResults([])
      setHistoryTotal(0)
    }
    setHistoryChannelId(nextChannelId)
    setHistorySearchOpen(true)
    void loadShareableUsers()
  }

  const runHistorySearch = async (channelOverride?: string) => {
    if (searchingHistory) return
    setSearchingHistory(true)
    setError('')
    try {
      const params = new URLSearchParams({
        match: historyMatchMode,
        type: historyMessageType,
        page: '1',
        size: '100',
      })
      const keyword = historyKeyword.trim()
      const scopedChannelId = channelOverride === undefined ? historyChannelId : channelOverride
      if (keyword) params.set('q', keyword)
      if (scopedChannelId) params.set('channel_id', scopedChannelId)
      if (historySenderId) params.set('sender_id', historySenderId)
      if (historyFrom) params.set('from', new Date(historyFrom).toISOString())
      if (historyTo) params.set('to', new Date(historyTo).toISOString())

      const res = await api.get<PageData<ChannelMessageSearchResult>>(`/channels/search/messages?${params.toString()}`)
      if (res.code !== 0 || !res.data) {
        setHistoryResults([])
        setHistoryTotal(0)
        setError(res.message || '搜索历史消息失败')
        return
      }
      setHistoryResults(res.data.list || [])
      setHistoryTotal(res.data.total)
    } catch {
      setHistoryResults([])
      setHistoryTotal(0)
      setError('搜索历史消息失败')
    } finally {
      setSearchingHistory(false)
    }
  }

  const selectHistoryResult = (result: ChannelMessageSearchResult) => {
    if (compactLayout) setHistorySearchOpen(false)
    void jumpToMessage(result.channel_id, result.id)
  }

  const updateSoundEnabled = (enabled: boolean) => {
    soundEnabledRef.current = enabled
    setSoundEnabled(enabled)
    if (currentUserId) localStorage.setItem(channelStorageKey(currentUserId, 'sound-enabled'), String(enabled))
    if (enabled) void playNotificationSound(true)
  }

  const markAllChannelsRead = async () => {
    const unreadChannelIds = channels.filter((channel) => channel.unread_count > 0 || channel.manual_unread).map((channel) => channel.id)
    if (unreadChannelIds.length === 0) return
    await Promise.all(unreadChannelIds.map((channelId) => markChannelRead(channelId, true)))
    await loadChannels(true)
  }

  const openGalleryImageRename = (image: GalleryImage, event?: ReactMouseEvent) => {
    event?.preventDefault()
    event?.stopPropagation()
    setRenamingGalleryImage(image)
    setGalleryRenameValue(image.filename)
    setGalleryRenameError('')
  }

  const handleGalleryImageRename = async () => {
    if (!renamingGalleryImage || !galleryRenameValue.trim() || savingGalleryRename) return
    setSavingGalleryRename(true)
    setGalleryRenameError('')
    try {
      const res = await api.put<GalleryImage>(`/gallery/images/${renamingGalleryImage.id}/name`, {
        filename: galleryRenameValue.trim(),
      })
      if (res.code !== 0 || !res.data) {
        setGalleryRenameError(res.message || '重命名失败')
        return
      }
      const renamed = res.data
      setGalleryImages((current) => current.map((image) => image.id === renamed.id ? renamed : image))
      setPendingGalleryImages((current) => current.map((image) => image.id === renamed.id ? renamed : image))
      setMessages((current) => current.map((message) => message.attachment_id === renamed.id
        ? { ...message, attachment_filename: renamed.filename }
        : message))
      setHistoryResults((current) => current.map((message) => message.attachment_id === renamed.id
        ? { ...message, attachment_filename: renamed.filename }
        : message))
      setPreviewImageMessage((current) => current?.attachment_id === renamed.id
        ? { ...current, attachment_filename: renamed.filename }
        : current)
      setRenamingGalleryImage(null)
      setNotice('图片名称已更新')
    } catch {
      setGalleryRenameError('重命名失败')
    } finally {
      setSavingGalleryRename(false)
    }
  }

  const openMessageContextMenu = (event: ReactMouseEvent, message: ChannelMessage) => {
    event.preventDefault()
    event.stopPropagation()
    if (messageLongPress.justLongPressed() || prefersActionSheet()) {
      setContextMenu({ x: 0, y: 0, kind: 'message', message, sheet: true })
      return
    }
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 240)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 420)),
      kind: 'message',
      message,
    })
  }

  const openChannelContextMenu = (event: ReactMouseEvent, channel: Channel) => {
    event.preventDefault()
    event.stopPropagation()
    if (prefersActionSheet()) {
      setContextMenu({ x: 0, y: 0, kind: 'channel', channel, sheet: true })
      return
    }
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 236)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 360)),
      kind: 'channel',
      channel,
    })
  }

  const handleUpdateChannelPrefs = async (
    channel: Channel,
    prefs: { is_muted?: boolean; is_archived?: boolean; is_pinned?: boolean },
    successMsg: string,
  ) => {
    setContextMenu(null)
    try {
      const res = await api.put<Channel>(`/channels/${channel.id}/preferences`, prefs)
      if (res.code !== 0 || !res.data) {
        setError(res.message || '更新会话设置失败')
        return
      }
      setChannels((prev) => prev.map((item) => (item.id === channel.id ? res.data! : item)))
      setNotice(successMsg)
    } catch {
      setError('更新会话设置失败')
    }
  }

  const handleToggleChannelReadState = async (channel: Channel) => {
    setContextMenu(null)
    try {
      const markAsRead = (channel.unread_count || 0) > 0
      const res = await api.post(`/channels/${channel.id}/${markAsRead ? 'read' : 'unread'}`)
      if (res.code !== 0) {
        setError(res.message || '更新未读状态失败')
        return
      }
      setChannels((prev) =>
        prev.map((item) =>
          item.id === channel.id
            ? { ...item, unread_count: markAsRead ? 0 : Math.max(1, item.unread_count || 1), manual_unread: !markAsRead }
            : item,
        ),
      )
      setNotice(markAsRead ? '已标为已读' : '已标为未读')
    } catch {
      setError('更新未读状态失败')
    }
  }

  const handleLeaveChannel = async (channel: Channel) => {
    setContextMenu(null)
    if (!window.confirm(`确认退出会话「${channelDisplayName(channel)}」吗？`)) return
    try {
      const res = await api.post(`/channels/${channel.id}/leave`)
      if (res.code !== 0) {
        setError(res.message || '退出会话失败')
        return
      }
      setChannels((prev) => prev.filter((item) => item.id !== channel.id))
      if (activeChannelId === channel.id) setActiveChannelId(null)
      setNotice('已退出该会话')
    } catch {
      setError('退出会话失败')
    }
  }

  const handleDeleteChannelFromMenu = async (channel: Channel) => {
    setContextMenu(null)
    if (!window.confirm(`确认永久删除群聊「${channelDisplayName(channel)}」及全部聊天记录吗？此操作不可撤销。`)) return
    try {
      const res = await api.delete(`/channels/${channel.id}`)
      if (res.code !== 0) {
        setError(res.message || '删除群聊失败')
        return
      }
      setChannels((prev) => prev.filter((item) => item.id !== channel.id))
      if (activeChannelId === channel.id) setActiveChannelId(null)
      setNotice('群聊已删除')
    } catch {
      setError('删除群聊失败')
    }
  }

  const handleComposerPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (sending || Boolean(editingMessage)) return
    const items = Array.from(event.clipboardData?.items || [])
    const pastedImages: File[] = []
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const blob = item.getAsFile()
        if (blob) {
          const ext = (blob.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png'
          pastedImages.push(new File([blob], `pasted-image-${Date.now()}-${pastedImages.length + 1}.${ext}`, { type: blob.type || 'image/png' }))
        }
      }
    }
    if (pastedImages.length === 0 && event.clipboardData?.files?.length) {
      for (const file of Array.from(event.clipboardData.files)) {
        if (file.type.startsWith('image/')) pastedImages.push(file)
      }
    }
    if (pastedImages.length === 0) return
    event.preventDefault()
    selectPendingFiles(pastedImages)
    setNotice(pastedImages.length > 1 ? `已粘贴 ${pastedImages.length} 张图片，按 Enter 即可发送` : '已粘贴剪贴板图片，按 Enter 即可发送')
  }

  const insertEmojiIntoComposer = (emoji: string) => {
    const input = messageInputRef.current
    if (!input) {
      setMessageText((prev) => prev + emoji)
      return
    }
    const start = input.selectionStart ?? messageText.length
    const end = input.selectionEnd ?? messageText.length
    const nextValue = `${messageText.slice(0, start)}${emoji}${messageText.slice(end)}`
    setMessageText(nextValue)
    window.requestAnimationFrame(() => {
      const caret = start + emoji.length
      input.focus()
      input.setSelectionRange(caret, caret)
    })
  }

  const openComposerContextMenu = (event: ReactMouseEvent<HTMLTextAreaElement>) => {
    if (matchesMedia(COARSE_POINTER_QUERY)) return
    event.preventDefault()
    event.stopPropagation()
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 190)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 170)),
      kind: 'composer',
    })
  }

  const copyText = async (value: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setNotice(successMessage)
    } catch {
      setError('浏览器未允许复制到剪贴板')
    }
    setContextMenu(null)
  }

  const copyComposerSelection = async () => {
    const input = messageInputRef.current
    if (!input) return
    const start = input.selectionStart || 0
    const end = input.selectionEnd || 0
    const selected = messageText.slice(start, end) || messageText
    await copyText(selected, '文字已复制')
  }

  const pasteIntoComposer = async () => {
    const input = messageInputRef.current
    if (!input) return
    try {
      if (typeof navigator.clipboard?.read === 'function') {
        try {
          const clipItems = await navigator.clipboard.read()
          const images: File[] = []
          for (const clipItem of clipItems) {
            const imageType = clipItem.types.find((t) => t.startsWith('image/'))
            if (imageType) {
              const blob = await clipItem.getType(imageType)
              const ext = (imageType.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png'
              images.push(new File([blob], `pasted-image-${Date.now()}-${images.length + 1}.${ext}`, { type: imageType }))
            }
          }
          if (images.length > 0) {
            selectPendingFiles(images)
            setNotice(`已粘贴 ${images.length} 张图片，按 Enter 即可发送`)
            setContextMenu(null)
            return
          }
        } catch {
          // Fall back to text paste below
        }
      }
      const clipboardText = await navigator.clipboard.readText()
      const start = input.selectionStart || messageText.length
      const end = input.selectionEnd || start
      const nextValue = `${messageText.slice(0, start)}${clipboardText}${messageText.slice(end)}`
      setMessageText(nextValue)
      window.requestAnimationFrame(() => {
        const caret = start + clipboardText.length
        input.focus()
        input.setSelectionRange(caret, caret)
      })
    } catch {
      setError('浏览器未允许读取剪贴板，请直接使用 Ctrl+V 粘贴')
    }
    setContextMenu(null)
  }

  const selectAllComposerText = () => {
    messageInputRef.current?.focus()
    messageInputRef.current?.select()
    setContextMenu(null)
  }

  const handleImagePointerDown = (event: ReactPointerEvent<HTMLButtonElement>, message: ChannelMessage) => {
    if (event.button !== 0 || event.pointerType !== 'mouse') return
    const startX = event.clientX
    const startY = event.clientY
    let dragged = false

    const resolveTargetChannelId = (x: number, y: number) => {
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-channel-drop-id]')
      const channelId = Number(target?.dataset.channelDropId || 0)
      return channelId > 0 && channelId !== message.channel_id ? channelId : null
    }

    const handlePointerMove = (moveEvent: globalThis.PointerEvent) => {
      if (!dragged && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 8) return
      dragged = true
      moveEvent.preventDefault()
      setDraggingMessageId(message.id)
      setDropTargetChannelId(resolveTargetChannelId(moveEvent.clientX, moveEvent.clientY))
    }

    const handlePointerUp = (upEvent: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      if (!dragged) return

      suppressImageClickRef.current = true
      window.setTimeout(() => {
        suppressImageClickRef.current = false
      }, 0)
      const targetChannelId = resolveTargetChannelId(upEvent.clientX, upEvent.clientY)
      setDraggingMessageId(null)
      setDropTargetChannelId(null)
      if (!targetChannelId) return
      void forwardMessageToChannel(message, targetChannelId).then((success) => {
        if (success) setNotice('图片已拖动转发')
      })
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: false })
    window.addEventListener('pointerup', handlePointerUp, { once: true })
  }

  const handleMessagesScroll = () => {
    const viewport = messagesViewportRef.current
    if (!viewport || viewport.offsetParent === null) return
    const nearBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120
    shouldStickToBottomRef.current = nearBottom
    setShowScrollToLatest(!nearBottom)
    if (viewport.scrollTop < 120 && hasOlderMessages && !loadingOlderMessages) {
      void loadOlderMessages()
    }
    if (activeChannelId && currentUserId && loadedMessagesChannelIdRef.current === activeChannelId) {
      const chId = activeChannelId
      const scrollVal = nearBottom ? 'bottom' : String(Math.max(0, Math.round(viewport.scrollTop)))
      if (scrollPersistTimerRef.current) window.clearTimeout(scrollPersistTimerRef.current)
      scrollPersistTimerRef.current = window.setTimeout(() => {
        localStorage.setItem(channelStorageKey(currentUserId, `message-scroll:${chId}`), scrollVal)
      }, 250)
    }
  }

  const scrollToLatestMessage = () => {
    const viewport = messagesViewportRef.current
    if (!viewport) return
    shouldStickToBottomRef.current = true
    setShowScrollToLatest(false)
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' })
    if (activeChannelId && currentUserId) {
      localStorage.setItem(
        channelStorageKey(currentUserId, `message-scroll:${activeChannelId}`),
        'bottom'
      )
    }
  }

  const handleChannelListScroll = () => {
    if (!channelListRef.current || !currentUserId || sidebarSearchMode !== 'channels') return
    const top = Math.max(0, Math.round(channelListRef.current.scrollTop))
    if (channelListScrollTimerRef.current) window.clearTimeout(channelListScrollTimerRef.current)
    channelListScrollTimerRef.current = window.setTimeout(() => {
      localStorage.setItem(channelStorageKey(currentUserId, 'channel-list-scroll'), String(top))
    }, 250)
  }

  const handleToggleReaction = async (message: ChannelMessage, emoji: string) => {
    if (!activeChannelId || message.recalled_at) return
    setContextMenu(null)
    try {
      const res = await api.post<Array<{ emoji: string; count: number; reacted_by_me: boolean; users?: string[] }>>(
        `/channels/${message.channel_id}/messages/${message.id}/reactions`,
        { emoji },
      )
      if (res.code === 0 && Array.isArray(res.data)) {
        setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, reactions: res.data } : m)))
      }
    } catch {
      setError('添加表情回应失败')
    }
  }

  const handleDeleteMessageByManager = async (message: ChannelMessage) => {
    setContextMenu(null)
    if (deletingMessageId) return
    if (!window.confirm('确认永久删除该条消息吗？删除后群内所有成员都将不再看到。')) return
    setDeletingMessageId(message.id)
    try {
      const res = await api.delete<ChannelMessage>(`/channels/${message.channel_id}/messages/${message.id}`)
      if (res.code !== 0) {
        setError(res.message || '删除消息失败')
        return
      }
      if (res.data) {
        setMessages((prev) => prev.map((item) => (item.id === message.id ? res.data! : item)))
      } else {
        setMessages((prev) => prev.map((item) => (item.id === message.id ? { ...item, recalled_at: new Date().toISOString(), content: '' } : item)))
      }
      setNotice('消息已删除')
    } catch {
      setError('删除消息失败')
    } finally {
      setDeletingMessageId(null)
    }
  }

  const toggleSelectMessage = (messageId: number) => {
    setSelectedMessageIds((prev) => (prev.includes(messageId) ? prev.filter((id) => id !== messageId) : [...prev, messageId]))
  }

  const handleBatchForward = async (targetChannelIds: number[]) => {
    if (!activeChannelId || selectedMessageIds.length === 0 || targetChannelIds.length === 0) return
    const res = await api.post<{ forwarded: number }>(`/channels/${activeChannelId}/messages/batch-forward`, {
      message_ids: selectedMessageIds,
      target_channel_ids: targetChannelIds,
    })
    if (res.code !== 0) {
      setError(res.message || '批量转发失败')
      return
    }
    setSelectMode(false)
    setSelectedMessageIds([])
    setNotice(`已批量转发至 ${targetChannelIds.length} 个频道`)
    void loadChannels(true)
  }

  const handleCopySelectedMessages = async () => {
    const selected = messages.filter((m) => selectedMessageIds.includes(m.id) && !m.recalled_at)
    if (selected.length === 0) return
    const text = selected
      .map((m) => `${m.sender_name || m.assistant_name || m.external_sender_name || '成员'} (${formatTime(m.created_at)}): ${messagePreview(m)}`)
      .join('\n')
    await copyText(text, `已合并复制 ${selected.length} 条消息`)
  }

  const handleComposerTextChange = (nextValue: string) => {
    setMessageText(nextValue)
    const caret = messageInputRef.current?.selectionStart ?? nextValue.length
    const beforeCaret = nextValue.slice(0, caret)
    const atMatch = beforeCaret.match(/(?:^|\s)@([^\s@]{0,20})$/)
    if (atMatch) {
      setMentionQuery(atMatch[1])
      setMentionSelectedIndex(0)
    } else {
      setMentionQuery(null)
      setMentionSelectedIndex(0)
    }
  }

  const handlePickMention = (candidate: { label: string; kind: 'member' | 'ai'; assistantId?: number }) => {
    if (candidate.kind === 'ai' && candidate.assistantId) {
      setSelectedAskAssistantId(candidate.assistantId)
    }
    const input = messageInputRef.current
    const caret = input?.selectionStart ?? messageText.length
    const beforeCaret = messageText.slice(0, caret)
    const afterCaret = messageText.slice(caret)
    const replacedBefore = beforeCaret.replace(/(^|\s)@([^\s@]{0,20})$/, `$1@${candidate.label} `)
    setMessageText(replacedBefore + afterCaret)
    setMentionQuery(null)
    window.requestAnimationFrame(() => {
      if (!input) return
      input.focus()
      input.setSelectionRange(replacedBefore.length, replacedBefore.length)
    })
  }

  return (
    <AuthGuard>
      <div
        className={`overflow-hidden bg-[#E9EFF5] p-0 ${keyboardOpen ? 'fixed inset-x-0 z-[61]' : 'h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] md:h-[calc(100dvh-var(--app-topbar-height))]'}`}
        // While the on-screen keyboard is up, pin the page to the visible part
        // of the viewport so the composer sits right on top of the keyboard.
        style={keyboardOpen ? { top: keyboardViewport.offsetTop, height: keyboardViewport.height } : undefined}
      >
        <div className="flex h-full w-full flex-col overflow-hidden bg-[#E9EFF5]">
          {error && (
            <div className="flex items-center justify-between border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
              <span>{error}</span>
              <button type="button" onClick={() => setError('')} className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-rose-100" title="关闭提示">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {notice && (
            <div className="border-b border-sky-200 bg-sky-50 px-4 py-2 text-sm font-medium text-[#1D6FA5]">
              {notice}
            </div>
          )}

          <main className="flex min-h-0 flex-1 overflow-hidden bg-[#E9EFF5]">
            {/* Telegram-Style Left Conversation Rail */}
            <aside className={`${mobileChatOpen && activeChannel ? 'hidden lg:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col overflow-hidden border-r border-slate-200/90 bg-white lg:w-[326px] xl:w-[348px]`}>
              <div className="flex shrink-0 flex-col gap-2.5 border-b border-slate-100 bg-white px-3 pb-2.5 pt-[calc(0.625rem+var(--safe-top))] lg:pt-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <a
                      href="/settings"
                      title="点击设置个人头像与资料"
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#2481CC] to-[#2F567E] text-xs font-bold text-white shadow-2xs ring-2 ring-[#2481CC]/15 transition hover:opacity-90"
                    >
                      {currentUser?.avatar ? (
                        <img src={currentUser.avatar} alt={currentUser.username} className="h-full w-full object-cover" />
                      ) : (
                        initials(currentUser?.username || 'ME')
                      )}
                    </a>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[14.5px] font-bold leading-none text-slate-900">团队频道</span>
                        {totalUnreadCount > 0 && (
                          <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#2481CC] px-1.5 text-[10px] font-bold leading-none text-white">
                            {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] leading-none text-slate-400">{sortedChannels.length} 个内部协作频道</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button type="button" onClick={() => setNotificationSettingsOpen(true)} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" title="通知与提示音设置" aria-label="通知与提示音设置">
                      {soundEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
                    </button>
                    <button type="button" onClick={() => { setIsAssistantPickerOpen(true); void loadAvailableAssistants() }} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-violet-600" title="AI 机器人私聊" aria-label="AI 机器人私聊">
                      <Bot className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => void Promise.all([loadChannels(), activeChannelId ? loadMessages(activeChannelId) : Promise.resolve()])} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" title="刷新频道">
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => setIsCreateOpen(true)} className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#2481CC] text-white shadow-2xs transition hover:bg-[#1D6FA5]" title="发起新群聊" aria-label="发起新群聊">
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Telegram-style Pill Search Row */}
                <div className="flex items-center gap-2">
                  <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full bg-slate-100 px-3 text-xs text-slate-600 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2481CC]/30">
                    <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <input
                      value={sidebarSearchMode === 'channels' ? channelSearch : historyKeyword}
                      onChange={(event) => sidebarSearchMode === 'channels' ? setChannelSearch(event.target.value) : setHistoryKeyword(event.target.value)}
                      onKeyDown={(event) => { if (sidebarSearchMode === 'history' && event.key === 'Enter') void runHistorySearch('') }}
                      placeholder={sidebarSearchMode === 'channels' ? '搜索团队群聊或成员' : '全局搜索团队聊天记录'}
                      className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                    />
                    {(sidebarSearchMode === 'channels' ? channelSearch : historyKeyword) && (
                      <button
                        type="button"
                        onClick={() => sidebarSearchMode === 'channels' ? setChannelSearch('') : setHistoryKeyword('')}
                        className="text-slate-400 hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </label>
                  {sidebarSearchMode === 'history' && (
                    <button type="button" onClick={() => openHistorySearch()} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-slate-200 hover:text-slate-900" title="高级筛选">
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Telegram Folder Tabs */}
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                  {([
                    ['all', '全部'],
                    ['unread', '未读'],
                    ['group', '群聊'],
                    ['ai', 'AI'],
                  ] as const).map(([key, label]) => {
                    const active = sidebarSearchMode === 'channels' && channelFilterTab === key
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setSidebarSearchMode('channels')
                          setChannelFilterTab(key)
                        }}
                        className={`inline-flex h-7 shrink-0 items-center justify-center rounded-full px-3 text-[11.5px] font-semibold transition ${
                          active
                            ? 'bg-[#2481CC]/12 text-[#2481CC]'
                            : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                        }`}
                      >
                        {label}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    onClick={() => { setSidebarSearchMode('history'); setHistoryChannelId(''); setHistoryResults([]); setHistoryTotal(0); void loadShareableUsers() }}
                    className={`ml-auto inline-flex h-7 shrink-0 items-center justify-center rounded-full px-2.5 text-[11.5px] font-semibold transition ${
                      sidebarSearchMode === 'history'
                        ? 'bg-[#2481CC]/12 text-[#2481CC]'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                  >
                    搜记录
                  </button>
                </div>

                {sidebarSearchMode === 'history' && (
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{historyTotal ? `找到 ${historyTotal} 条记录` : '支持按关键词 / 正则全局检索'}</span>
                    <button type="button" onClick={() => void runHistorySearch('')} disabled={searchingHistory} className="rounded-full px-2.5 py-0.5 font-semibold text-[#2481CC] hover:bg-sky-50 disabled:text-slate-300">{searchingHistory ? '搜索中...' : '立即搜索'}</button>
                  </div>
                )}
              </div>

              <div ref={channelListRef} onScroll={handleChannelListScroll} className="app-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 py-1.5 [scrollbar-gutter:stable]">
                {sidebarSearchMode === 'history' ? (
                  searchingHistory ? (
                    <div className="p-6 text-center text-xs text-slate-400">正在搜索聊天记录...</div>
                  ) : historyResults.length === 0 ? (
                    <div className="flex h-48 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-slate-400">
                      <Search className="h-6 w-6 text-slate-300" />
                      输入关键词搜索团队聊天记录，或点击右侧筛选按钮精确查询。
                    </div>
                  ) : historyResults.map((result) => (
                    <button key={`${result.channel_id}-${result.id}`} type="button" onClick={() => selectHistoryResult(result)} className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-100 ${highlightMessageId === result.id ? 'bg-sky-50' : ''}`}>
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-slate-500">
                        {isImageMessage(result) ? <img src={imageThumbnailUrl(result.attachment_url, 160)} alt="" className="h-full w-full object-cover" /> : <MessageSquare className="h-4 w-4 text-[#2481CC]" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-900">{result.channel_name}</span>
                          <span className="shrink-0 text-[10.5px] text-slate-400">{formatChannelTime(result.created_at)}</span>
                        </div>
                        <div className="mt-0.5 line-clamp-1 text-xs text-slate-600">{result.content || result.attachment_filename || result.linked_sheet_name || result.linked_workbook_name || '消息'}</div>
                        <div className="mt-0.5 truncate text-[10.5px] text-slate-400">{result.sender_name || `用户 #${result.sender_id}`}</div>
                      </div>
                    </button>
                  ))
                ) : loadingChannels ? (
                  <div className="p-6 text-center text-xs text-slate-400">正在加载频道...</div>
                ) : filteredChannels.length === 0 ? (
                  <div className="flex h-48 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-slate-400">
                    <MessageSquare className="h-7 w-7 text-slate-300" />
                    {sortedChannels.length === 0 ? '还没有内部群聊，点击右上角「+」创建团队群。' : '没有匹配的频道。'}
                  </div>
                ) : filteredChannels.map((channel) => {
                  const isActive = channel.id === activeChannelId && !compactLayout
                  const displayName = channelDisplayName(channel)
                  const subtitle = channel.last_message_preview
                    ? `${channel.last_message_sender_name ? `${channel.last_message_sender_name}: ` : ''}${channel.last_message_preview}`
                    : channel.channel_type === 'ai_private'
                      ? 'AI 专属助手对话'
                      : (channel.remark || channel.description || `${channel.owner_name || '成员'} 创建的群聊`)
                  return (
                  <div
                    key={channel.id}
                    data-channel-drop-id={channel.id}
                    draggable={channel.is_pinned && !channelSearch.trim()}
                    onContextMenu={(event) => openChannelContextMenu(event, channel)}
                    onDragStart={(event) => {
                      if (!channel.is_pinned || channelSearch.trim()) return
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('application/x-yaerp-pinned-channel', String(channel.id))
                      setDraggingPinnedChannelId(channel.id)
                    }}
                    onDragOver={(event) => {
                      if (!draggingPinnedChannelId || !channel.is_pinned) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                    }}
                    onDrop={(event) => {
                      if (!draggingPinnedChannelId || !channel.is_pinned) return
                      event.preventDefault()
                      event.stopPropagation()
                      void handlePinnedChannelDrop(channel.id)
                    }}
                    onDragEnd={() => setDraggingPinnedChannelId(null)}
                    className={`group/channel mb-0.5 flex items-center rounded-xl transition ${draggingPinnedChannelId === channel.id ? 'opacity-45' : ''} ${dropTargetChannelId === channel.id ? 'bg-sky-50 ring-2 ring-inset ring-[#2481CC]' : isActive ? 'bg-[#2481CC] text-white shadow-2xs' : 'hover:bg-slate-100/90'}`}
                  >
                    {channel.is_pinned && !channelSearch.trim() && (
                      <div className={`flex w-4 shrink-0 cursor-grab items-center justify-center active:cursor-grabbing ${isActive ? 'text-white/70' : 'text-slate-300'}`} title="拖动调整置顶顺序">
                        <GripVertical className="h-3.5 w-3.5" />
                      </div>
                    )}
                    <button type="button" onClick={() => openChannel(channel.id)} className={`flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-2 text-left ${channel.is_pinned && !channelSearch.trim() ? 'pl-1' : 'pl-2.5'}`}>
                      {/* Telegram Circular Avatar */}
                      <div className="relative shrink-0">
                        <div className={`flex h-11 w-11 items-center justify-center overflow-hidden rounded-full text-xs font-bold shadow-2xs ${channel.channel_type === 'ai_private' ? 'bg-gradient-to-br from-indigo-500 to-violet-600 text-white' : isActive ? 'bg-white/20 text-white ring-1 ring-white/30' : 'bg-gradient-to-br from-[#2F6EA5] to-[#1E3A5F] text-white'}`}>
                          <WhatsAppAvatarImage src={channel.avatar_url} alt={displayName} fallback={channel.channel_type === 'ai_private' ? <Bot className="h-5 w-5" /> : <span>{initials(displayName)}</span>} />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex min-w-0 items-center gap-1">
                            <span className={`truncate text-[13.5px] font-semibold ${isActive ? 'text-white' : 'text-slate-900'}`}>{displayName}</span>
                            {channel.is_muted && <BellOff className={`h-3 w-3 shrink-0 ${isActive ? 'text-white/70' : 'text-slate-400'}`} />}
                          </div>
                          <span className={`shrink-0 text-[11px] tabular-nums ${isActive ? 'text-white/80' : 'text-slate-400'}`}>{formatChannelTime(channel.last_message_at || channel.updated_at)}</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                          <span className={`min-w-0 flex-1 truncate ${isActive ? 'text-white/85' : 'text-slate-500'}`}>{subtitle}</span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {channel.is_pinned && channel.unread_count === 0 && (
                              <Pin className={`h-3 w-3 ${isActive ? 'text-white/75' : 'text-slate-400'}`} />
                            )}
                            {channel.unread_count > 0 && (
                              <span
                                className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-none ${
                                  isActive
                                    ? 'bg-white text-[#2481CC]'
                                    : channel.is_muted
                                      ? 'bg-slate-300 text-white'
                                      : 'bg-[#2481CC] text-white'
                                }`}
                              >
                                {channel.unread_count > 99 ? '99+' : channel.unread_count}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        setQuickEditChannel(channel)
                      }}
                      className={`mr-1.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-0 transition group-hover/channel:opacity-100 focus-visible:opacity-100 ${isActive ? 'text-white/80 hover:bg-white/20 hover:text-white' : 'text-slate-400 hover:bg-white hover:text-[#2481CC]'}`}
                      title="编辑备注或名称（右键查看更多操作）"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )})}
                {sidebarSearchMode === 'channels' && archivedChannels.length > 0 && !channelSearch.trim() && (
                  <button
                    type="button"
                    onClick={() => setShowArchivedChannels((prev) => !prev)}
                    className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    {showArchivedChannels ? `收起归档频道 (${archivedChannels.length})` : `归档频道 (${archivedChannels.length})`}
                  </button>
                )}
              </div>
            </aside>

            {/* Telegram-Style Right Chat Canvas */}
            <section
              onDragEnter={handleExternalFileDragEnter}
              onDragOver={handleExternalFileDragOver}
              onDragLeave={handleExternalFileDragLeave}
              onDrop={handleExternalFileDrop}
              className={`${mobileChatOpen && activeChannel ? 'flex' : 'hidden lg:flex'} relative min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#E9EFF5]`}
            >
              {isExternalFileDragging && activeChannel && (
                <div className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-[#2481CC] bg-sky-50/95 shadow-xl">
                  <div className="text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#2481CC] text-white shadow-md">
                      <FileUp className="h-6 w-6" />
                    </div>
                    <div className="mt-3 text-base font-bold text-slate-900">松开即可发送文件到当前频道</div>
                    <div className="mt-1 max-w-sm px-6 text-xs text-slate-600">支持图片、文档与工作簿附件</div>
                  </div>
                </div>
              )}
              {activeChannel ? (
                <>
                  {/* Sleek Telegram Top Chat Header (Zero safe-area top blank inside APK!) */}
                  <div className="flex h-[calc(3.25rem+var(--safe-top))] shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-3 pt-[var(--safe-top)] backdrop-blur lg:h-[56px] lg:px-4 lg:pt-0">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <button type="button" onClick={closeMobileChat} className="-ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 lg:hidden" title="返回频道列表" aria-label="返回频道列表">
                        <ChevronLeft className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setInfoDrawerOpen((prev) => !prev)}
                        className="flex min-w-0 items-center gap-2.5 text-left"
                      >
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-bold text-white shadow-2xs ${activeChannel.channel_type === 'ai_private' ? 'bg-gradient-to-br from-indigo-500 to-violet-600' : 'bg-gradient-to-br from-[#2F6EA5] to-[#1E3A5F]'}`}>
                          <WhatsAppAvatarImage src={activeChannel.avatar_url} alt={channelDisplayName(activeChannel)} fallback={activeChannel.channel_type === 'ai_private' ? <Bot className="h-4 w-4" /> : <span>{initials(channelDisplayName(activeChannel))}</span>} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h1 className="truncate text-[14.5px] font-bold text-slate-900">{channelDisplayName(activeChannel)}</h1>
                            {activeChannel.is_muted && <BellOff className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-400">
                            {activeChannel.channel_type === 'ai_private' ? '专属 AI 智能助手' : `${activeChannel.member_count || 1} 位成员${activeChannel.description ? ` · ${activeChannel.description}` : ''}`}
                          </div>
                        </div>
                      </button>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setInChatSearchOpen((prev) => !prev)}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${inChatSearchOpen ? 'bg-[#2481CC]/15 text-[#2481CC]' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'}`}
                        title="在当前频道中搜索消息"
                        aria-label="当前频道搜索"
                      >
                        <Search className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectMode((cur) => {
                            if (cur) setSelectedMessageIds([])
                            return !cur
                          })
                        }}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${selectMode ? 'bg-[#2481CC] text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'}`}
                        title="多选消息批量转发或复制"
                        aria-label="多选消息"
                      >
                        <CheckSquare className="h-4 w-4" />
                      </button>
                      {activeChannel.can_manage && activeChannel.channel_type !== 'ai_private' && (
                        <button type="button" onClick={openManageChannel} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" title="频道管理（成员 / 机器人 / 备份）" aria-label="频道管理">
                          <Settings className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setInfoDrawerOpen((prev) => !prev)}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${infoDrawerOpen ? 'bg-[#2481CC]/15 text-[#2481CC]' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'}`}
                        title="群资料、成员与共享文件"
                        aria-label="群资料"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Telegram-Style Slide-Down In-Chat Search Bar */}
                  {inChatSearchOpen && (
                    <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5 text-xs">
                      <Search className="h-3.5 w-3.5 shrink-0 text-[#2481CC]" />
                      <input
                        autoFocus
                        value={inChatSearchQuery}
                        onChange={(e) => {
                          setInChatSearchQuery(e.target.value)
                          setInChatSearchIndex(0)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') jumpInChatMatch(e.shiftKey ? inChatSearchIndex - 1 : inChatSearchIndex + 1)
                          if (e.key === 'Escape') setInChatSearchOpen(false)
                        }}
                        placeholder="在当前对话中搜索关键词..."
                        className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none"
                      />
                      {inChatSearchQuery.trim() && (
                        <span className="shrink-0 font-mono text-[11px] text-slate-400">
                          {inChatMatches.length > 0 ? `${inChatSearchIndex + 1}/${inChatMatches.length}` : '0 匹配'}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={inChatMatches.length === 0}
                        onClick={() => jumpInChatMatch(inChatSearchIndex - 1)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        title="上一条匹配"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={inChatMatches.length === 0}
                        onClick={() => jumpInChatMatch(inChatSearchIndex + 1)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        title="下一条匹配"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInChatSearchOpen(false)
                          setInChatSearchQuery('')
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title="关闭搜索"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Multi-select Batch Action Bar */}
                  {selectMode && (
                    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-sky-200 bg-sky-50 px-4 py-2 text-xs">
                      <span className="font-semibold text-[#1D6FA5]">已选 <strong>{selectedMessageIds.length}</strong> 条消息</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedMessageIds(messages.filter((m) => !m.recalled_at).map((m) => m.id))}
                          className="rounded-full px-2.5 py-1 font-semibold text-[#2481CC] hover:bg-sky-100"
                        >
                          全选
                        </button>
                        <button
                          type="button"
                          disabled={selectedMessageIds.length === 0}
                          onClick={() => void handleCopySelectedMessages()}
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-sky-200 bg-white px-3 text-xs font-semibold text-[#1D6FA5] hover:bg-sky-50 disabled:opacity-40"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          合并复制
                        </button>
                        <button
                          type="button"
                          disabled={selectedMessageIds.length === 0}
                          onClick={() => setBatchForwardOpen(true)}
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-[#2481CC] px-3 text-xs font-semibold text-white hover:bg-[#1D6FA5] disabled:opacity-40"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          转发 ({selectedMessageIds.length})
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Telegram Message Stream */}
                  <div
                    ref={messagesViewportRef}
                    onScroll={handleMessagesScroll}
                    style={{
                      backgroundImage: 'radial-gradient(rgba(36, 129, 204, 0.06) 1px, transparent 1px)',
                      backgroundSize: '20px 20px',
                    }}
                    className="app-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#E9EFF5] px-3 py-3 [scrollbar-gutter:stable] sm:px-5 lg:px-7"
                  >
                    {loadingMessages ? (
                      <div className="flex h-full items-center justify-center text-xs text-slate-400">正在加载聊天记录...</div>
                    ) : messages.length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-slate-400">
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#2481CC] shadow-sm">
                          <MessageSquare className="h-6 w-6" />
                        </div>
                        <span className="font-medium text-slate-500">发送第一条消息，开启高效团队协作</span>
                      </div>
                    ) : (
                      <div className="w-full space-y-2.5">
                        {hasOlderMessages && (
                          <div className="flex justify-center py-1">
                            <button
                              type="button"
                              onClick={() => void loadOlderMessages()}
                              disabled={loadingOlderMessages}
                              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/90 px-3.5 py-1 text-xs font-medium text-slate-600 shadow-2xs transition hover:border-[#2481CC]/40 hover:text-[#2481CC] disabled:opacity-50"
                            >
                              {loadingOlderMessages ? <RefreshCw className="h-3 w-3 animate-spin" /> : null}
                              {loadingOlderMessages ? '正在加载更早消息...' : '加载更早消息'}
                            </button>
                          </div>
                        )}
                        {messages.map((message, idx) => {
                          const isAI = message.sender_type === 'ai'
                          const isMine = !isAI && message.sender_type !== 'whatsapp' && currentUserId === message.sender_id
                          const senderName = isAI ? (message.assistant_name || 'AI 助手') : (message.external_sender_name || message.sender_name || `用户 #${message.sender_id}`)
                          const prevMessage = idx > 0 ? messages[idx - 1] : null
                          const showTimeDivider = !prevMessage || (new Date(message.created_at).getTime() - new Date(prevMessage.created_at).getTime()) > 8 * 60 * 1000
                          const sameSenderAsPrev = Boolean(
                            prevMessage
                            && !prevMessage.recalled_at
                            && !showTimeDivider
                            && prevMessage.sender_type === message.sender_type
                            && prevMessage.sender_id === message.sender_id
                            && prevMessage.assistant_id === message.assistant_id
                            && prevMessage.external_sender_name === message.external_sender_name
                          )
                          const isSelected = selectedMessageIds.includes(message.id)
                          if (message.recalled_at) {
                            return (
                              <div data-message-id={message.id} key={message.id} className={`flex justify-center ${highlightMessageId === message.id ? 'outline outline-2 outline-offset-4 outline-sky-400' : ''}`}>
                                <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-900/10 px-3 py-1 text-[11px] font-medium text-slate-600 backdrop-blur-xs">
                                  <Undo2 className="h-3 w-3" />
                                  {isMine ? '你' : senderName}撤回了一条消息
                                </div>
                              </div>
                            )
                          }
                          return (
                            <div key={message.id} className={sameSenderAsPrev ? 'space-y-0.5' : 'space-y-2'}>
                              {showTimeDivider && (
                                <div className="my-2 flex justify-center">
                                  <span className="inline-flex items-center justify-center rounded-full bg-slate-900/10 px-3 py-0.5 text-[11px] font-semibold leading-4 text-slate-600 backdrop-blur-xs">
                                    {formatDayPill(message.created_at)}
                                  </span>
                                </div>
                              )}
                              <div
                                data-message-id={message.id}
                                {...messageLongPress.bind(message)}
                                onClick={() => { if (selectMode) toggleSelectMessage(message.id) }}
                                onDoubleClick={() => { if (!selectMode && !compactLayout) startReply(message) }}
                                onContextMenu={(event) => { if (!selectMode) openMessageContextMenu(event, message) }}
                                className={`group flex items-end gap-2 rounded-xl transition [-webkit-touch-callout:none] pointer-coarse:select-none ${isMine ? 'flex-row-reverse' : ''} ${selectMode ? 'cursor-pointer px-2 py-1 hover:bg-black/5' : ''} ${isSelected ? 'bg-[#2481CC]/12' : ''} ${highlightMessageId === message.id ? 'ring-2 ring-[#2481CC] ring-offset-2' : ''} ${contextMenu?.sheet && contextMenu.message?.id === message.id ? 'bg-sky-100/70' : ''}`}
                              >
                                {selectMode && (
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); toggleSelectMessage(message.id) }}
                                    className={`mb-1 shrink-0 ${isSelected ? 'text-[#2481CC]' : 'text-slate-400'}`}
                                  >
                                    {isSelected ? <CheckSquare className="h-5 w-5" /> : <Square className="h-5 w-5" />}
                                  </button>
                                )}
                                {/* Telegram Circular Avatar */}
                                {sameSenderAsPrev ? (
                                  <div className="h-8 w-8 shrink-0" aria-hidden="true" />
                                ) : (
                                  <div className={`flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-[11px] font-bold shadow-2xs ${isMine ? 'bg-gradient-to-br from-[#2481CC] to-[#1E3A5F] text-white' : isAI ? 'bg-gradient-to-br from-indigo-500 to-violet-600 text-white' : 'bg-gradient-to-br from-[#3B7CA8] to-[#2F567E] text-white'}`}>
                                    {isAI ? <Bot className="h-4 w-4" /> : message.sender_avatar ? <img src={message.sender_avatar} alt={senderName} className="h-full w-full object-cover" /> : initials(senderName)}
                                  </div>
                                )}
                                <div className={`flex min-w-0 max-w-[calc(100%-3rem)] flex-col sm:max-w-[min(74%,760px)] ${isMine ? 'items-end' : 'items-start'}`}>
                                  {message.forwarded_from_message_id && (
                                    <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-[#2481CC] shadow-2xs">
                                      <Share2 className="h-2.5 w-2.5" />
                                      转发自团队频道
                                    </div>
                                  )}
                                  {!sameSenderAsPrev && !isMine && !(message.content || message.reply_to_message_id || message.reply_external_message_id) && (
                                    <div className="mb-1 flex items-center gap-1.5 px-1 text-[11.5px]">
                                      <span className={`truncate font-bold ${isAI ? 'text-indigo-600' : 'text-[#2481CC]'}`}>{senderName}</span>
                                      {isAI && <span className="inline-flex items-center rounded bg-indigo-50 px-1 py-0.5 text-[9.5px] font-bold leading-none text-indigo-600">AI</span>}
                                    </div>
                                  )}
                                  <div className={`flex max-w-full items-center gap-1.5 ${isMine ? 'flex-row-reverse' : ''}`}>
                                    <div className={`relative min-w-0 ${(message.content || message.reply_to_message_id || message.reply_external_message_id) ? `rounded-2xl px-3.5 py-2 text-[14px] leading-relaxed shadow-[0_1px_2px_rgba(15,23,42,0.06)] ${isMine ? 'rounded-br-[4px] border border-[#C5E3FA] bg-[#DFF1FF] text-slate-900' : isAI ? 'rounded-bl-[4px] border border-indigo-100 bg-white text-slate-900' : 'rounded-bl-[4px] border border-white bg-white text-slate-900'}` : ''}`}>
                                      {!sameSenderAsPrev && !isMine && (message.content || message.reply_to_message_id || message.reply_external_message_id) && (
                                        <div className="mb-0.5 flex items-center gap-1.5 text-[11.5px]">
                                          <span className={`truncate font-bold ${isAI ? 'text-indigo-600' : 'text-[#2481CC]'}`}>{senderName}</span>
                                          {isAI && <span className="inline-flex items-center rounded bg-indigo-50 px-1 py-0.5 text-[9.5px] font-bold leading-none text-indigo-600">AI</span>}
                                        </div>
                                      )}
                                      {(message.reply_to_message_id || message.reply_external_message_id) && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (message.reply_to_message_id && activeChannelId) {
                                              void jumpToMessage(activeChannelId, message.reply_to_message_id)
                                            }
                                          }}
                                          className={`mb-1.5 block w-full min-w-0 rounded-lg border-l-[3px] px-2.5 py-1 text-left text-xs transition ${isMine ? 'border-[#2481CC] bg-[#2481CC]/8 text-slate-700 hover:bg-[#2481CC]/12' : 'border-[#2481CC] bg-sky-50/80 text-slate-600 hover:bg-sky-50'}`}
                                        >
                                          <span className="block truncate font-semibold text-[#1D6FA5]">{message.reply_sender_name || message.reply_snapshot_sender || '引用消息'}</span>
                                          <span className="mt-0.5 block max-w-[min(28rem,70vw)] truncate opacity-80">{message.reply_recalled_at ? '原消息已撤回' : (message.reply_content || message.reply_attachment_filename || message.reply_snapshot_content || '引用消息')}</span>
                                        </button>
                                      )}
                                      {message.content && (isAI
                                        ? <div className="text-sm"><AIMessageContent content={message.content} /></div>
                                        : <div className="whitespace-pre-wrap break-words text-[14px] leading-6">{message.content}</div>)}
                                      {message.translated_content && (
                                        <div className={`mt-1.5 border-t pt-1.5 ${isMine ? 'border-[#2481CC]/15' : 'border-slate-100'}`}>
                                          <div className="mb-0.5 flex items-center gap-1 text-[10px] font-bold text-[#2481CC]"><Languages className="h-3 w-3" />AI 译文</div>
                                          <div className="whitespace-pre-wrap break-words text-[13px] leading-6 text-slate-800">{message.translated_content}</div>
                                        </div>
                                      )}
                                      {translatingMessageId === message.id && (
                                        <div className="mt-1 flex items-center gap-1.5 border-t border-black/5 pt-1.5 text-xs text-[#2481CC]"><RefreshCw className="h-3.5 w-3.5 animate-spin" />AI 正在翻译...</div>
                                      )}
                                      {(message.content || message.reply_to_message_id || message.reply_external_message_id) && (
                                        <div className="mt-1 flex justify-end">
                                          <MessageReadReceipts message={message} isMine={isMine} />
                                        </div>
                                      )}
                                    </div>
                                    {/* Telegram Desktop Hover Quick Bar */}
                                    <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-white/90 px-1 py-0.5 opacity-0 shadow-xs backdrop-blur transition pointer-coarse:hidden sm:group-hover:opacity-100">
                                      <button type="button" onClick={() => void handleToggleReaction(message, '👍')} className="inline-flex h-6 w-6 items-center justify-center rounded-full text-xs transition hover:bg-slate-100" title="点赞 👍">
                                        👍
                                      </button>
                                      <button type="button" onClick={() => startReply(message)} className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-500 transition hover:bg-sky-50 hover:text-[#2481CC]" title="引用回复（双击消息也可回复）">
                                        <Reply className="h-3.5 w-3.5" />
                                      </button>
                                      <button type="button" onClick={() => openForwardDialog(message)} className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-500 transition hover:bg-sky-50 hover:text-[#2481CC]" title="转发到其他频道">
                                        <Share2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>

                                {isImageMessage(message) && (
                                  <button
                                    type="button"
                                    onPointerDown={(event) => handleImagePointerDown(event, message)}
                                    onClick={() => { if (!suppressImageClickRef.current) setPreviewImageMessage(message) }}
                                    className={`relative mt-2 block max-w-full cursor-grab touch-pan-y overflow-hidden rounded-lg border border-slate-200 bg-white p-1 text-left shadow-sm transition active:cursor-grabbing ${draggingMessageId === message.id ? 'opacity-50' : 'hover:border-sky-300'}`}
                                    title="查看图片"
                                  >
                                    <img src={imageThumbnailUrl(message.attachment_url, 640)} alt={message.attachment_filename || '频道图片'} className="max-h-72 max-w-full object-contain [-webkit-touch-callout:none]" loading="lazy" decoding="async" draggable={false} />
                                    {savedImageIds.includes(message.id) && (
                                      <span className="absolute bottom-2 right-2 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] text-white">已保存</span>
                                    )}
                                  </button>
                                )}

                                {message.attachment_url && !isImageMessage(message) && (
                                  <div className="mt-2 w-full max-w-sm overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                                    <a href={message.attachment_url} target="_blank" rel="noreferrer" className="flex items-center gap-3 px-3 py-2.5 text-left transition hover:bg-slate-50">
                                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                                        <FileText className="h-4 w-4" />
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <div className="truncate text-sm font-semibold text-slate-800">{message.attachment_filename || '下载附件'}</div>
                                        <div className="mt-0.5 text-xs text-slate-400">{message.attachment_size ? formatFileSize(message.attachment_size) : '文件附件'}</div>
                                      </div>
                                      <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                                    </a>
                                    {isExcelWorkbookMessage(message) && !message.linked_workbook_id && (
                                      <button type="button" onClick={() => void handleImportWorkbook(message)} disabled={importingWorkbookMessageId === message.id} className="flex h-10 w-full items-center justify-center gap-2 border-t border-slate-100 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 sm:h-9">
                                        {importingWorkbookMessageId === message.id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Table2 className="h-3.5 w-3.5" />}
                                        {importingWorkbookMessageId === message.id ? '正在导入' : '保存为系统工作簿'}
                                      </button>
                                    )}
                                  </div>
                                )}

                                {message.linked_workbook_id && (
                                  <a href={`/sheets/${message.linked_workbook_id}${message.linked_sheet_id ? `/${message.linked_sheet_id}` : ''}`} className="mt-2 flex w-full max-w-sm items-center gap-3 rounded-lg border border-sky-100 bg-white px-3 py-3 text-left shadow-sm transition hover:border-sky-300">
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
                                      <Table2 className="h-5 w-5" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-sm font-semibold text-slate-900">{message.linked_sheet_name || message.linked_workbook_name || '共享表格'}</div>
                                      <div className="mt-1 truncate text-xs text-slate-500">
                                        {message.linked_sheet_name ? `${message.linked_workbook_name || '工作簿'} / 工作表` : '整个工作簿'}
                                      </div>
                                    </div>
                                    <ArrowRight className="h-4 w-4 shrink-0 text-sky-500" />
                                  </a>
                                )}
                                {message.linked_summary_id && (
                                  <a href={`/ai/summaries?selected=${message.linked_summary_id}`} className="mt-2 flex w-full max-w-sm items-center gap-3 rounded-lg border border-violet-100 bg-white px-3 py-3 text-left shadow-sm transition hover:border-violet-300">
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600"><BarChart3 className="h-5 w-5" /></div>
                                    <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold text-slate-900">{message.linked_summary_title || 'AI 数据总结'}</div><div className="mt-1 truncate text-xs text-slate-500">频道共享的 AI 总结页面</div></div>
                                    <ArrowRight className="h-4 w-4 shrink-0 text-violet-500" />
                                  </a>
                                )}
                                {message.reactions && message.reactions.length > 0 && (
                                  <div className={`mt-1 flex flex-wrap gap-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
                                    {message.reactions.map((r) => (
                                      <button
                                        key={r.emoji}
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); void handleToggleReaction(message, r.emoji) }}
                                        title={r.users?.length ? `${r.users.join('、')} 回应了 ${r.emoji}` : `点击回应 ${r.emoji}`}
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium shadow-2xs transition ${
                                          r.reacted_by_me
                                            ? 'border-[#2481CC]/40 bg-[#DFF1FF] text-[#1D6FA5]'
                                            : 'border-white bg-white/95 text-slate-600 hover:border-slate-200'
                                        }`}
                                      >
                                        <span>{r.emoji}</span>
                                        <span className="tabular-nums">{r.count}</span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {!(message.content || message.reply_to_message_id || message.reply_external_message_id) && (
                                  <div className="mt-1">
                                    <MessageReadReceipts message={message} isMine={isMine} />
                                  </div>
                                )}
                              </div>
                            </div>
                            </div>
                          )
                        })}
                        <div ref={messagesEndRef} />
                      </div>
                    )}
                  </div>

                  {showScrollToLatest && (
                    <button type="button" onClick={scrollToLatestMessage} className="absolute bottom-[168px] right-4 z-20 inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-semibold leading-none text-[#2481CC] shadow-md transition hover:bg-sky-50 md:right-6" title="回到最新消息">
                      <ChevronDown className="h-4 w-4" />
                      <span>回到底部</span>
                    </button>
                  )}

                  {/* Telegram-Style Bottom Composer */}
                  <div className="shrink-0 border-t border-slate-200/80 bg-white px-2.5 py-2 md:px-5 md:py-2.5">
                    <div className="w-full">
                      {editingMessage && (
                        <div className="flex items-center gap-3 border-b border-amber-100 bg-amber-50 px-3 py-2">
                          <Pencil className="h-4 w-4 shrink-0 text-amber-600" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-amber-800">编辑消息</div>
                            <div className="mt-0.5 truncate text-xs text-amber-700/70">发送后三分钟内可以修改文字内容</div>
                          </div>
                          <button type="button" onClick={cancelEditMessage} className="inline-flex h-10 w-10 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg text-amber-700 hover:bg-white" title="取消编辑"><X className="h-3.5 w-3.5" /></button>
                        </div>
                      )}
                      {selectedAskAssistantId && (
                        <div className="flex items-center gap-3 border-b border-emerald-100 bg-emerald-50 px-3 py-2">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white"><Bot className="h-3.5 w-3.5" /></div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-emerald-800">{askingAI ? channelAIProgress.label : `正在向 ${selectedAskAssistantName} 提问`}</div>
                            <div className="mt-0.5 truncate text-[11px] text-emerald-700/70">{askingAI ? `${selectedAskAssistantName} 已思考 ${aiThinkingElapsed} 秒，进度为估算值` : '回答支持 Markdown、表格、公式和工作表操作'}</div>
                            {askingAI && <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-emerald-100"><div className="h-full rounded-full bg-emerald-500 transition-[width] duration-700" style={{ width: `${channelAIProgress.progress}%` }} /></div>}
                          </div>
                          {activeChannel.channel_type !== 'ai_private' && (
                            <button type="button" onClick={() => setSelectedAskAssistantId(null)} className="inline-flex h-10 w-10 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg text-emerald-700 hover:bg-white" title="退出机器人提问"><X className="h-3.5 w-3.5" /></button>
                          )}
                        </div>
                      )}
                      {replyingToMessage && (
                        <div className="flex items-center gap-3 border-b border-sky-100 bg-sky-50 px-3 py-2">
                          <Reply className="h-4 w-4 shrink-0 text-sky-600" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-sky-800">回复 {replyingToMessage.sender_name || `用户 #${replyingToMessage.sender_id}`}</div>
                            <div className="mt-0.5 truncate text-xs text-slate-500">{messagePreview(replyingToMessage)}</div>
                          </div>
                          <button type="button" onClick={() => setReplyingToMessage(null)} className="inline-flex h-10 w-10 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white hover:text-slate-700" title="取消回复"><X className="h-3.5 w-3.5" /></button>
                        </div>
                      )}
                      {(pendingFiles.length > 0 || pendingGalleryImages.length > 0 || pendingTable) && (
                        <div className="flex flex-wrap gap-2 border-b border-slate-100 bg-slate-50 p-2">
                          {pendingFiles.length > 0 && (
                            <div className="min-w-0 basis-full">
                              {pendingFiles.length > 1 && (
                                <div className="mb-1.5 flex items-center justify-between gap-3 px-0.5 text-[11px] text-slate-500">
                                  <span>已选择 {pendingFiles.length} 张图片，将按顺序发送</span>
                                  <button type="button" onClick={clearPendingFiles} className="shrink-0 font-medium text-rose-500 hover:text-rose-700">全部移除</button>
                                </div>
                              )}
                              <div className="flex max-w-full gap-2.5 overflow-x-auto pb-1 pt-1">
                                {pendingFiles.map((file, index) => (
                                  pendingFilePreviewUrls[index] ? (
                                    <div key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="group relative h-[68px] w-[68px] shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xs">
                                      <img src={pendingFilePreviewUrls[index]} alt={file.name} className="h-full w-full object-cover" />
                                      <button type="button" onClick={() => removePendingFile(index)} className="absolute right-0.5 top-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/70 text-white hover:bg-rose-600" title={`移除 ${file.name}`}>
                                        <X className="h-3 w-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="flex w-52 shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
                                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Paperclip className="h-4 w-4" /></div>
                                      <div className="min-w-0 flex-1">
                                        <div className="truncate text-xs font-semibold text-slate-700">{file.name}</div>
                                        <div className="text-[11px] text-slate-400">{formatFileSize(file.size)}</div>
                                      </div>
                                      <button type="button" onClick={() => removePendingFile(index)} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title={`移除 ${file.name}`}><X className="h-3.5 w-3.5" /></button>
                                    </div>
                                  )
                                ))}
                              </div>
                            </div>
                          )}
                          {pendingGalleryImages.length > 0 && (
                            <div className="min-w-0 basis-full">
                              {pendingGalleryImages.length > 1 && (
                                <div className="mb-1.5 flex items-center justify-between gap-3 px-0.5 text-[11px] text-emerald-700">
                                  <span>已从图库选择 {pendingGalleryImages.length} 张图片</span>
                                  <button type="button" onClick={clearPendingGalleryImages} className="shrink-0 font-medium text-rose-500 hover:text-rose-700">全部移除</button>
                                </div>
                              )}
                              <div className="flex max-w-full gap-2 overflow-x-auto pb-1">
                                {pendingGalleryImages.map((image) => (
                                  <div key={image.id} className="flex w-52 shrink-0 items-center gap-2 rounded-lg border border-emerald-100 bg-white p-2">
                                    <img src={image.thumbnail_url || imageThumbnailUrl(image.url, 160)} alt={image.filename} className="h-9 w-9 shrink-0 rounded-lg bg-slate-100 object-cover" />
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-xs font-semibold text-slate-700">{image.filename}</div>
                                      <div className="text-[11px] text-emerald-600">来自图库</div>
                                    </div>
                                    <button type="button" onClick={() => removePendingGalleryImage(image.id)} className="inline-flex h-10 w-10 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title={`移除 ${image.filename}`}><X className="h-3.5 w-3.5" /></button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                          {pendingTable && (
                            <div className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-sky-100 bg-white p-2">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600"><Table2 className="h-4 w-4" /></div>
                              <div className="min-w-0">
                                <div className="max-w-56 truncate text-xs font-semibold text-slate-700">{pendingTable.sheet?.name || pendingTable.workbook.name}</div>
                                <div className="flex max-w-56 items-center gap-1 truncate text-[11px] text-slate-400">
                                  <span className="truncate">{pendingTable.sheet ? `${pendingTable.workbook.name} / 工作表` : '整个工作簿'}</span>
                                  {makePendingTablePublic && <span className="inline-flex shrink-0 items-center gap-1 text-emerald-600"><Globe2 className="h-3 w-3" />公共</span>}
                                </div>
                              </div>
                              <button type="button" onClick={() => { setPendingTable(null); setMakePendingTablePublic(false) }} className="inline-flex h-10 w-10 sm:h-7 sm:w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="移除表格"><X className="h-3.5 w-3.5" /></button>
                            </div>
                          )}
                        </div>
                      )}

                      {pendingFiles.length > 0 && pendingFiles.every((file) => file.type.startsWith('image/')) && (
                        <div className="flex min-w-0 items-center gap-2 border-b border-slate-100 px-2 py-1.5 md:hidden">
                          <button type="button" onClick={() => { setSavePendingImage((current) => !current); if (savePendingImage) setSelectedDirectoryId('') }} className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition ${savePendingImage ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-500'}`}>
                            {savePendingImage ? <Check className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                            保存到图库
                          </button>
                          {savePendingImage && (
                            <select value={selectedDirectoryId} onChange={(event) => setSelectedDirectoryId(event.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-600 outline-none" aria-label="图片保存目录">
                              <option value="">频道默认目录</option>
                              {availableDirectories.map((directory) => <option key={directory.id} value={directory.id}>{directory.name}</option>)}
                            </select>
                          )}
                        </div>
                      )}

                      {/* Always-mounted file/image inputs so mobile Safari / Flutter WebView triggers never fail */}
                      <input ref={fileInputRef} type="file" className="hidden" onChange={(event) => { selectPendingFiles(Array.from(event.target.files || [])); event.target.value = '' }} />
                      <input ref={imageInputRef} type="file" accept="image/*" multiple={!selectedAskAssistantId} className="hidden" onChange={(event) => { selectPendingFiles(Array.from(event.target.files || [])); event.target.value = '' }} />

                      {/* WeChat Desktop Toolbar Above Editor */}
                      <div className="hidden items-center justify-between gap-2 pb-1.5 md:flex">
                        <div className="flex min-w-0 flex-wrap items-center gap-1">
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setEmojiPickerOpen((prev) => !prev)}
                              disabled={sending}
                              className={`inline-flex h-8 w-8 items-center justify-center rounded-[6px] transition hover:bg-slate-100 hover:text-[#07C160] disabled:opacity-40 ${emojiPickerOpen ? 'bg-emerald-50 text-[#07C160]' : 'text-slate-600'}`}
                              title="插入 Emoji 表情"
                              aria-label="插入表情"
                            >
                              <Smile className="h-[18px] w-[18px]" />
                            </button>
                            <EmojiPickerPopover
                              open={emojiPickerOpen}
                              onClose={() => setEmojiPickerOpen(false)}
                              onSelect={insertEmojiIntoComposer}
                              align="left"
                            />
                          </div>
                          <button type="button" onClick={() => imageInputRef.current?.click()} disabled={sending || Boolean(editingMessage) || Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_vision)} className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-slate-600 transition hover:bg-slate-100 hover:text-[#07C160] disabled:opacity-40" title={selectedAskAssistantId ? '添加图片给 AI' : '发送图片（支持 Ctrl+V 粘贴截图）'}>
                            <ImagePlus className="h-[18px] w-[18px]" />
                          </button>
                          <button type="button" onClick={() => fileInputRef.current?.click()} disabled={sending || Boolean(editingMessage) || Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_files && !selectedAskAssistant?.supports_vision)} className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-slate-600 transition hover:bg-slate-100 hover:text-blue-600 disabled:opacity-40" title={selectedAskAssistantId ? '添加文件给 AI' : '发送文件'}>
                            <Paperclip className="h-[18px] w-[18px]" />
                          </button>
                          <button type="button" onClick={() => setIsTablePickerOpen(true)} disabled={sending || Boolean(editingMessage) || workbooks.length === 0} className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 disabled:opacity-40" title={selectedAskAssistantId ? '选择工作簿或工作表给 AI' : '发送工作簿 / 表格'}>
                            <Table2 className="h-[18px] w-[18px]" />
                          </button>
                          <button type="button" onClick={() => { setGalleryPickerMode('message'); setIsGalleryPickerOpen(true) }} disabled={sending || Boolean(editingMessage) || Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_vision)} className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-slate-600 transition hover:bg-slate-100 hover:text-teal-600 disabled:opacity-40" title="从图库素材发送图片">
                            <Images className="h-[18px] w-[18px]" />
                          </button>
                          {channelAIMembers.length > 0 && (
                            <label className={`ml-1 flex h-7 max-w-52 items-center gap-1.5 rounded-[6px] border px-2 text-xs font-medium ${selectedAskAssistantId ? 'border-violet-300 bg-violet-50 text-violet-700' : 'border-slate-200 bg-slate-50 text-slate-600'}`} title="选择频道 AI 机器人">
                              <Bot className="h-3.5 w-3.5 shrink-0" />
                              <select value={selectedAskAssistantId || ''} onChange={(event) => handleAskAssistantSelection(event.target.value)} disabled={sending || Boolean(editingMessage) || activeChannel.channel_type === 'ai_private'} className="min-w-0 flex-1 bg-transparent outline-none disabled:opacity-100">
                                {activeChannel.channel_type !== 'ai_private' && <option value="">普通群聊</option>}
                                {channelAIMembers.map((assistant) => <option key={assistant.assistant_id} value={assistant.assistant_id}>@{assistant.name}</option>)}
                              </select>
                            </label>
                          )}
                          {pendingFiles.length > 0 && pendingFiles.every((file) => file.type.startsWith('image/')) && (
                            <>
                              <button type="button" onClick={() => { setSavePendingImage((current) => !current); if (savePendingImage) setSelectedDirectoryId('') }} className={`ml-1 inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-xs font-medium transition ${savePendingImage ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`} title="是否保存到图库">
                                {savePendingImage ? <Check className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                                保存到图库
                              </button>
                              {savePendingImage && (
                                <select value={selectedDirectoryId} onChange={(event) => setSelectedDirectoryId(event.target.value)} className="h-7 min-w-0 max-w-44 rounded-[6px] border border-slate-200 bg-white px-2 text-xs text-slate-600 outline-none focus:border-emerald-400" title="图片保存目录">
                                  <option value="">频道默认目录</option>
                                  {availableDirectories.map((directory) => <option key={directory.id} value={directory.id}>{directory.name}</option>)}
                                </select>
                              )}
                            </>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400">Enter 发送 · Shift+Enter 换行 · Ctrl+V 粘贴图片</span>
                      </div>

                      {/* @Member / @AI Mention Autocomplete Popup */}
                      {mentionQuery !== null && mentionCandidates.length > 0 && (
                        <div className="mb-1.5 max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                          <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-400">选择要 @ 提及的成员或 AI 助手</div>
                          {mentionCandidates.map((cand, candIdx) => (
                            <button
                              key={cand.key}
                              type="button"
                              onClick={() => handlePickMention(cand)}
                              onMouseEnter={() => setMentionSelectedIndex(candIdx)}
                              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${candIdx === mentionSelectedIndex ? 'bg-emerald-50 text-emerald-900' : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-900'}`}
                            >
                              <span className={`flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full text-[10px] font-bold text-white ${cand.kind === 'ai' ? 'bg-indigo-600' : 'bg-[#2481CC]'}`}>
                                {cand.kind === 'ai' ? <Bot className="h-3.5 w-3.5" /> : cand.avatar ? <img src={cand.avatar} alt={cand.label} className="h-full w-full object-cover" /> : initials(cand.label)}
                              </span>
                              <span className="truncate font-medium">@{cand.label}</span>
                              {cand.kind === 'ai' && <span className="ml-auto rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">AI 助手</span>}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Phones: one row like a native chat app, [+] text [camera] [send]. */}
                      <div className="flex items-end gap-1 rounded-xl bg-slate-50 p-1 md:block md:rounded-none md:bg-transparent md:p-0">
                        <button type="button" onClick={() => setComposerSheetOpen(true)} disabled={sending || Boolean(editingMessage)} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 transition active:bg-slate-200 disabled:opacity-40 md:hidden" title="添加图片、文件或表格" aria-label="添加图片、文件或表格">
                          <Plus className="h-6 w-6" />
                        </button>
                        <textarea ref={messageInputRef} value={messageText} onChange={(event) => handleComposerTextChange(event.target.value)} onKeyDown={handleComposerKeyDown} onPaste={handleComposerPaste} onContextMenu={openComposerContextMenu} enterKeyHint={compactLayout ? 'enter' : 'send'} rows={1} placeholder={editingMessage ? '修改消息内容...' : selectedAskAssistantId ? `向 ${selectedAskAssistantName} 提问...` : replyingToMessage ? `回复 ${replyingToMessage.sender_name || '成员'}...` : '输入消息...（输入 @ 可提及成员/AI，支持 Ctrl+V 粘贴截图）'} className="block max-h-32 min-h-10 w-full min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base leading-6 text-slate-900 outline-none placeholder:text-slate-400 md:max-h-32 md:min-h-[52px] md:px-1 md:py-1 md:text-[14px] md:leading-relaxed" />
                        <button type="button" onClick={() => cameraInputRef.current?.click()} disabled={sending || Boolean(editingMessage) || Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_vision)} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 transition active:bg-slate-200 disabled:opacity-40 md:hidden" title="拍照发送" aria-label="拍照发送">
                          <Camera className="h-5 w-5" />
                        </button>
                        <button type="button" onClick={() => void sendMessage()} disabled={sending || (!messageText.trim() && pendingFiles.length === 0 && pendingGalleryImages.length === 0 && !pendingTable)} className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition disabled:bg-slate-200 disabled:text-slate-400 md:hidden ${selectedAskAssistantId ? 'bg-indigo-600' : 'bg-[#2481CC]'}`} title={editingMessage ? '保存修改' : '发送'} aria-label={editingMessage ? '保存修改' : '发送'}>
                          {askingAI || sending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                        </button>
                      </div>
                      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(event) => { selectPendingFiles(Array.from(event.target.files || [])); event.target.value = '' }} />

                      <div className="hidden items-center justify-end gap-2 pt-1.5 md:flex">
                        <button
                          type="button"
                          onClick={() => void sendMessage()}
                          disabled={sending || (!messageText.trim() && pendingFiles.length === 0 && pendingGalleryImages.length === 0 && !pendingTable)}
                          className={`inline-flex h-8 min-w-[92px] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold leading-none transition disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 ${selectedAskAssistantId ? 'bg-indigo-600 text-white hover:bg-indigo-700' : 'bg-[#2481CC] text-white hover:bg-[#1D6FA5]'}`}
                          title={editingMessage ? '保存修改' : askingAI ? 'AI 正在回答' : selectedAskAssistantId ? `发送给 ${selectedAskAssistantName}` : '发送消息 (Enter)'}
                        >
                          {askingAI || sending ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                          <span>{editingMessage ? '保存修改' : askingAI ? '思考中...' : '发送'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-slate-400">
                  <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-white text-slate-300 shadow-sm"><MessageSquare className="h-6 w-6" /></div>
                  从左侧选择一个频道
                </div>
              )}
            </section>

            {/* WeChat Desktop Right-side Channel Info & Media Drawer */}
            <ChannelInfoDrawer
              open={infoDrawerOpen && Boolean(activeChannel)}
              channel={activeChannel}
              currentUserId={currentUserId}
              members={channelMembers}
              whatsAppLink={whatsAppLink}
              onClose={() => setInfoDrawerOpen(false)}
              onEditQuick={(ch) => setQuickEditChannel(ch)}
              onOpenManage={() => {
                setInfoDrawerOpen(false)
                openManageChannel()
              }}
              onTogglePin={handleTogglePin}
              onUpdatePrefs={handleUpdateChannelPrefs}
              onLeaveChannel={handleLeaveChannel}
              onDeleteChannel={handleDeleteChannelFromMenu}
              onPreviewImage={(msg) => setPreviewImageMessage(msg)}
            />
          </main>
        </div>

        {historySearchOpen && (
          <section className="fixed inset-0 z-[95] flex flex-col overflow-hidden bg-white pb-[env(safe-area-inset-bottom)] pt-[var(--safe-top)] md:inset-auto md:right-8 md:top-20 md:z-[55] md:max-h-[calc(100vh-5rem)] md:w-[460px] md:rounded-xl md:border md:border-slate-200 md:pb-0 md:pt-0 md:shadow-2xl">
            <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4">
              <div>
                <div className="text-sm font-semibold text-slate-900">搜索历史消息</div>
                <div className="mt-0.5 text-[11px] text-slate-400">关键词、时间、账号和消息类型可以组合筛选</div>
              </div>
              <button type="button" onClick={() => setHistorySearchOpen(false)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable]">
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">关键词</span>
                  <div className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 focus-within:border-sky-300">
                    <Search className="h-4 w-4 shrink-0 text-slate-400" />
                    <input autoFocus value={historyKeyword} onChange={(event) => setHistoryKeyword(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void runHistorySearch() }} placeholder="消息文字、图片名、工作簿或工作表" className="min-w-0 flex-1 text-sm outline-none placeholder:text-slate-400" />
                  </div>
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">匹配方式</span>
                    <select value={historyMatchMode} onChange={(event) => setHistoryMatchMode(event.target.value as HistoryMatchMode)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300">
                      <option value="contains">包含关键词</option>
                      <option value="exact">精确匹配</option>
                      <option value="regex">正则表达式</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">消息类型</span>
                    <select value={historyMessageType} onChange={(event) => setHistoryMessageType(event.target.value as HistoryMessageType)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300">
                      <option value="all">全部消息</option>
                      <option value="text">文本消息</option>
                      <option value="image">图片消息</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">频道范围</span>
                    <select value={historyChannelId} onChange={(event) => setHistoryChannelId(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300">
                      <option value="">全部可访问频道</option>
                      {sortedChannels.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">发送账号</span>
                    <select value={historySenderId} onChange={(event) => setHistorySenderId(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300">
                      <option value="">全部账号</option>
                      {historyUsers.map((user) => <option key={user.id} value={user.id}>{user.username}</option>)}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">开始时间</span>
                    <input type="datetime-local" value={historyFrom} onChange={(event) => setHistoryFrom(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-700 outline-none focus:border-sky-300" />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">结束时间</span>
                    <input type="datetime-local" value={historyTo} onChange={(event) => setHistoryTo(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-700 outline-none focus:border-sky-300" />
                  </label>
                </div>

                <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <button type="button" onClick={() => { setHistoryKeyword(''); setHistoryMatchMode('contains'); setHistorySenderId(''); setHistoryMessageType('all'); setHistoryFrom(''); setHistoryTo('') }} className="h-10 sm:h-9 rounded-lg px-3 text-sm text-slate-500 hover:bg-slate-100">重置条件</button>
                  <button type="button" onClick={() => void runHistorySearch()} disabled={searchingHistory} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                    <Search className="h-4 w-4" />
                    {searchingHistory ? '搜索中...' : '搜索'}
                  </button>
                </div>
              </div>

              <div className="pt-3">
                <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                  <span>搜索结果</span>
                  <span>{historyTotal} 条</span>
                </div>
                {historyResults.length === 0 ? (
                  <div className="rounded-lg bg-slate-50 px-4 py-8 text-center text-sm text-slate-400">设置条件后点击搜索</div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-slate-200">
                    {historyResults.map((result) => (
                      <button key={`panel-${result.channel_id}-${result.id}`} type="button" onClick={() => selectHistoryResult(result)} className="flex w-full gap-3 border-b border-slate-100 px-3 py-3 text-left last:border-b-0 hover:bg-slate-50">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-slate-500">
                          {isImageMessage(result) ? <img src={imageThumbnailUrl(result.attachment_url, 160)} alt="" className="h-full w-full object-cover" /> : <MessageSquare className="h-4 w-4" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-[11px] text-slate-400">
                            <span className="min-w-0 flex-1 truncate font-medium text-slate-600">#{result.channel_name} · {result.sender_name || `用户 #${result.sender_id}`}</span>
                            <span className="shrink-0">{formatTime(result.created_at)}</span>
                          </div>
                          <div className="mt-1 line-clamp-2 text-xs leading-5 text-slate-700">{result.content || result.attachment_filename || result.linked_sheet_name || result.linked_workbook_name || '消息'}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {notificationSettingsOpen && (
          <div data-movable-dialog className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setNotificationSettingsOpen(false) }}>
            <div className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-2xl max-h-[92dvh] overflow-y-auto sm:max-h-none sm:overflow-visible pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-slate-900">频道通知设置</div>
                  <div className="mt-1 text-xs text-slate-400">管理未读消息和新消息提示音</div>
                </div>
                <button type="button" onClick={() => setNotificationSettingsOpen(false)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>

              <div className="space-y-3 p-5">
                <div className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-800">当前未读消息</div>
                    <div className="mt-1 text-xs text-slate-400">来自你已加入频道的同事消息</div>
                  </div>
                  <div className="text-2xl font-semibold text-slate-900">{totalUnreadCount}</div>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Volume2 className="h-4 w-4 text-sky-600" />新消息提示音</div>
                    <div className="mt-1 text-xs leading-5 text-slate-400">关闭后仍显示未读数量，但不会播放声音。</div>
                  </div>
                  <button type="button" role="switch" aria-checked={soundEnabled} onClick={() => updateSoundEnabled(!soundEnabled)} className={`relative h-6 w-11 shrink-0 rounded-full transition ${soundEnabled ? 'bg-sky-600' : 'bg-slate-300'}`} title={soundEnabled ? '关闭提示音' : '开启提示音'}>
                    <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${soundEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                  </button>
                </div>

                <button type="button" onClick={() => void playNotificationSound(true)} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900">
                  <Volume2 className="h-4 w-4" />
                  播放测试音
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
                <button type="button" onClick={() => void markAllChannelsRead()} disabled={totalUnreadCount === 0} className="h-10 sm:h-9 rounded-lg px-3 text-sm text-sky-700 hover:bg-sky-50 disabled:text-slate-300 disabled:hover:bg-transparent">全部标记已读</button>
                <button type="button" onClick={() => setNotificationSettingsOpen(false)} className="h-10 sm:h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-700">完成</button>
              </div>
            </div>
          </div>
        )}

        {isAssistantPickerOpen && (
          <div data-movable-dialog className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsAssistantPickerOpen(false) }}>
            <div className="flex max-h-[92dvh] sm:max-h-[78vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="flex items-center gap-2 text-base font-semibold text-slate-900"><Bot className="h-4 w-4 text-emerald-600" />AI 机器人</div>
                  <div className="mt-1 text-xs text-slate-400">选择一个机器人打开专属私聊</div>
                </div>
                <button type="button" onClick={() => setIsAssistantPickerOpen(false)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {loadingAssistants ? (
                  <div className="flex h-32 items-center justify-center gap-2 text-sm text-slate-400"><RefreshCw className="h-4 w-4 animate-spin" />正在加载机器人...</div>
                ) : availableAssistants.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 px-5 py-10 text-center">
                    <Bot className="mx-auto h-7 w-7 text-slate-300" />
                    <div className="mt-3 text-sm font-medium text-slate-600">暂无可用机器人</div>
                    <div className="mt-1 text-xs text-slate-400">管理员可在 AI 配置中启用助手</div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {availableAssistants.map((assistant) => (
                      <button key={assistant.id} type="button" onClick={() => void handleOpenAIPrivateChannel(assistant)} disabled={openingAssistantId !== null} className="flex w-full items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-left transition hover:border-emerald-200 hover:bg-emerald-50/60 disabled:opacity-50">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white"><Bot className="h-4 w-4" /></div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-slate-900">{assistant.name}</span>
                            {assistant.is_default && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">默认</span>}
                          </div>
                          <div className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{assistant.description || `${assistant.model} 模型`}</div>
                        </div>
                        {openingAssistantId === assistant.id ? <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" /> : <ArrowRight className="h-4 w-4 text-slate-400" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {isCreateOpen && (
          <div data-movable-dialog className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsCreateOpen(false) }}>
            <div className="w-full max-w-md rounded-t-2xl sm:rounded-lg bg-white shadow-2xl max-h-[92dvh] overflow-y-auto sm:max-h-none sm:overflow-visible pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-slate-900">新建频道</div>
                  <div className="mt-1 text-xs text-slate-400">频道创建后即可发送消息和表格</div>
                </div>
                <button type="button" onClick={() => setIsCreateOpen(false)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>
              <div className="space-y-4 p-5">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">频道名称</span>
                  <input autoFocus value={newChannelName} onChange={(event) => setNewChannelName(event.target.value)} placeholder="例如：销售协作" className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-sky-300" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">频道说明</span>
                  <textarea value={newChannelDescription} onChange={(event) => setNewChannelDescription(event.target.value)} placeholder="选填" className="min-h-20 w-full resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-sky-300" />
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
                <button type="button" onClick={() => setIsCreateOpen(false)} className="h-10 sm:h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50">取消</button>
                <button type="button" onClick={() => void handleCreateChannel()} disabled={creatingChannel || !newChannelName.trim()} className="h-10 sm:h-9 rounded-lg bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">创建</button>
              </div>
            </div>
          </div>
        )}

        {isTablePickerOpen && (
          <div
            data-movable-dialog
            className="fixed inset-x-0 top-[var(--vv-top)] z-[85] flex h-[var(--vv-height)] items-end justify-center bg-slate-950/40 p-0 backdrop-blur-[1px] sm:inset-0 sm:h-auto sm:items-center sm:p-4"
            onMouseDown={(event) => { if (event.target === event.currentTarget) setIsTablePickerOpen(false) }}
          >
            <div className="flex h-[88%] max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:h-[min(640px,86vh)] sm:rounded-2xl sm:border sm:border-slate-200/90 sm:pb-0">
              {/* Top Header */}
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-3 sm:px-5 sm:py-3.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2481CC]/10 text-[#2481CC]">
                    <Table2 className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-bold text-slate-900">选择工作簿 / 工作表</div>
                    <div className="truncate text-[11px] text-slate-400">支持跨文件夹搜索 · 双击或点右侧快捷按钮即可一步添加</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsTablePickerOpen(false)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  title="关闭"
                  aria-label="关闭"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>

              {/* Mobile 2-Step Segmented Switcher (< md) */}
              <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-100 bg-slate-50/80 px-3 py-2 md:hidden">
                <button
                  type="button"
                  onClick={() => setTablePickerMobileStep('workbooks')}
                  className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    tablePickerMobileStep === 'workbooks'
                      ? 'bg-white text-[#2481CC] shadow-2xs ring-1 ring-slate-200/80'
                      : 'text-slate-500'
                  }`}
                >
                  <Folder className="h-3.5 w-3.5" />
                  <span>1. 选工作簿</span>
                </button>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                <button
                  type="button"
                  disabled={!selectedPickerWorkbook}
                  onClick={() => setTablePickerMobileStep('sheets')}
                  className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition disabled:opacity-45 ${
                    tablePickerMobileStep === 'sheets'
                      ? 'bg-white text-[#2481CC] shadow-2xs ring-1 ring-slate-200/80'
                      : 'text-slate-500'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span className="truncate">
                    2. 选工作表{selectedPickerWorkbook ? ` (${tablePickerSheets.length})` : ''}
                  </span>
                </button>
              </div>

              {/* Dual-Pane Desktop / Smooth Step-Drilldown Mobile */}
              <div className="flex min-h-0 flex-1 overflow-hidden md:grid md:grid-cols-[360px_minmax(0,1fr)]">
                {/* Left Pane: Folder & Workbook Browser */}
                <div className={`${tablePickerMobileStep === 'workbooks' ? 'flex' : 'hidden md:flex'} min-h-0 w-full flex-col border-slate-200/80 md:border-r`}>
                  <div className="shrink-0 space-y-2 border-b border-slate-100 bg-white p-3">
                    <label className="flex h-9 items-center gap-2 rounded-xl bg-slate-100 px-3 text-sm text-slate-600 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2481CC]/25">
                      <Search className="h-4 w-4 shrink-0 text-slate-400" />
                      <input
                        value={tableSearch}
                        onChange={(event) => setTableSearch(event.target.value)}
                        placeholder="跨文件夹搜索工作簿名称 / 负责人..."
                        className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400 sm:text-[13px]"
                      />
                      {tableSearch && (
                        <button type="button" onClick={() => setTableSearch('')} className="text-slate-400 hover:text-slate-700">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </label>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={toggleTablePickerOnlyMine}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                          tablePickerOnlyMine
                            ? 'border-[#2481CC]/30 bg-sky-50 text-[#2481CC]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                        aria-pressed={tablePickerOnlyMine}
                      >
                        {tablePickerOnlyMine ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                        仅看自己的表
                      </button>
                      <span className="truncate text-[11px] text-slate-400">
                        {tableSearch.trim()
                          ? `找到 ${filteredTableWorkbooks.length} 个工作簿`
                          : `${tablePickerFolders.length} 文件夹 · ${filteredTableWorkbooks.length} 工作簿`}
                      </span>
                    </div>
                    {!tableSearch.trim() && (
                      <div className="flex min-w-0 items-center gap-1 overflow-x-auto pb-0.5 text-xs [scrollbar-width:none]">
                        <button
                          type="button"
                          onClick={() => void navigateTablePickerFolder(null)}
                          className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 font-medium transition ${
                            tableFileManager.currentFolderId === null
                              ? 'bg-[#2481CC] text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          <Home className="h-3 w-3" />
                          全部目录
                        </button>
                        {tableFileManager.breadcrumb.map((folder) => (
                          <div key={folder.id} className="flex shrink-0 items-center gap-1">
                            <ChevronRight className="h-3 w-3 text-slate-300" />
                            <button
                              type="button"
                              onClick={() => void navigateTablePickerFolder(folder.id)}
                              className={`max-w-32 truncate rounded-full px-2.5 py-1 font-medium transition ${
                                folder.id === tableFileManager.currentFolderId
                                  ? 'bg-[#2481CC] text-white'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                              }`}
                            >
                              {folder.name}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="app-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 [scrollbar-gutter:stable]">
                    {!tableSearch.trim() && tablePickerFolders.map((folder) => (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => void navigateTablePickerFolder(folder.id)}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-amber-50/70 active:bg-amber-100/60"
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                          <Folder className="h-4.5 w-4.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-semibold text-slate-800">{folder.name}</div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-400">文件夹 · {folder.owner_name || `用户 #${folder.owner_id}`}</div>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                      </button>
                    ))}
                    {tableFileManager.loading && !tableSearch.trim() && (
                      <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-400">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        正在加载目录...
                      </div>
                    )}
                    {paginatedTableWorkbooks.map((workbook) => {
                      const active = String(workbook.id) === tablePickerWorkbookId
                      return (
                        <button
                          key={workbook.id}
                          type="button"
                          onClick={() => selectTablePickerWorkbook(workbook, true)}
                          className={`mb-0.5 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition ${
                            active
                              ? 'bg-[#2481CC]/10 ring-1 ring-[#2481CC]/25'
                              : 'hover:bg-slate-100/80 active:bg-slate-100'
                          }`}
                        >
                          <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${active ? 'bg-[#2481CC] text-white' : 'bg-emerald-50 text-emerald-600'}`}>
                            <Table2 className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className={`truncate text-[13.5px] font-semibold ${active ? 'text-[#1D6FA5]' : 'text-slate-800'}`}>
                              {workbook.name}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                              <span className="min-w-0 flex-1 truncate">{workbook.owner_name || `用户 #${workbook.owner_id}`}</span>
                              <span className="shrink-0">{formatChannelTime(workbook.updated_at)}</span>
                            </div>
                          </div>
                          {active ? (
                            <Check className="h-4 w-4 shrink-0 text-[#2481CC]" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 md:hidden" />
                          )}
                        </button>
                      )
                    })}
                    {!tableFileManager.loading && filteredTableWorkbooks.length === 0 && (tableSearch.trim() || tablePickerFolders.length === 0) && (
                      <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-slate-400">
                        <Table2 className="mb-2 h-7 w-7 text-slate-300" />
                        {tableSearch.trim() ? '没有匹配的工作簿，换个关键词试试' : '当前目录暂无可发送的工作簿'}
                      </div>
                    )}
                  </div>

                  {totalTablePickerPages > 1 && (
                    <div className="flex h-10 shrink-0 items-center justify-between border-t border-slate-100 px-3 text-xs text-slate-500">
                      <span>第 {tablePickerPage} / {totalTablePickerPages} 页</span>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => setTablePickerPage((page) => Math.max(1, page - 1))} disabled={tablePickerPage <= 1} className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-100 disabled:text-slate-300" title="上一页"><ChevronLeft className="h-4 w-4" /></button>
                        <button type="button" onClick={() => setTablePickerPage((page) => Math.min(totalTablePickerPages, page + 1))} disabled={tablePickerPage >= totalTablePickerPages} className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-100 disabled:text-slate-300" title="下一页"><ChevronRight className="h-4 w-4" /></button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Pane: Sheet Selector */}
                <div className={`${tablePickerMobileStep === 'sheets' ? 'flex' : 'hidden md:flex'} min-h-0 w-full flex-col bg-slate-50/40`}>
                  {selectedPickerWorkbook ? (
                    <>
                      <div className="shrink-0 space-y-2 border-b border-slate-100 bg-white px-3.5 py-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setTablePickerMobileStep('workbooks')}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 md:hidden"
                              aria-label="返回工作簿列表"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </button>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold text-slate-900">{selectedPickerWorkbook.name}</div>
                              <div className="text-[11px] text-slate-400">
                                共 {tablePickerSheets.length} 个工作表 · 点击选中，点右侧按钮直接添加
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => confirmTableSelection(null)}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#2481CC]/30 bg-sky-50 px-2.5 text-xs font-semibold text-[#2481CC] transition hover:bg-[#2481CC] hover:text-white"
                          >
                            发整本
                          </button>
                        </div>
                        {tablePickerSheets.length > 5 && (
                          <label className="flex h-8 items-center gap-2 rounded-lg bg-slate-100 px-2.5 text-xs text-slate-600 focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2481CC]/25">
                            <Search className="h-3.5 w-3.5 text-slate-400" />
                            <input
                              value={tableSheetSearch}
                              onChange={(event) => setTableSheetSearch(event.target.value)}
                              placeholder="筛选当前工作簿内的工作表..."
                              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-slate-400"
                            />
                            {tableSheetSearch && (
                              <button type="button" onClick={() => setTableSheetSearch('')} className="text-slate-400 hover:text-slate-700">
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </label>
                        )}
                      </div>

                      <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-3 [scrollbar-gutter:stable]">
                        <button
                          type="button"
                          onClick={() => setTablePickerSheetId('')}
                          onDoubleClick={() => confirmTableSelection(null)}
                          className={`mb-2.5 flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                            tablePickerSheetId === ''
                              ? 'border-[#2481CC]/40 bg-sky-50/80 shadow-2xs'
                              : 'border-slate-200/80 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tablePickerSheetId === '' ? 'bg-[#2481CC] text-white' : 'bg-slate-100 text-slate-500'}`}>
                            <Table2 className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13.5px] font-semibold text-slate-900">发送整个工作簿（含全部工作表）</div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-400">{selectedPickerWorkbook.name}</div>
                          </div>
                          {tablePickerSheetId === '' && <Check className="h-4 w-4 shrink-0 text-[#2481CC]" />}
                        </button>

                        <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold text-slate-400">
                          <span>指定单个工作表</span>
                          <span>{tablePickerSheets.length} 个</span>
                        </div>

                        {loadingTableSheets ? (
                          <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                            <RefreshCw className="h-4 w-4 animate-spin text-[#2481CC]" />
                            正在极速读取工作表列表...
                          </div>
                        ) : tablePickerSheets.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-slate-200 bg-white py-10 text-center text-xs text-slate-400">
                            该工作簿暂无工作表
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {tablePickerSheets
                              .filter((sheet) => !tableSheetSearch.trim() || sheet.name.toLowerCase().includes(tableSheetSearch.trim().toLowerCase()))
                              .map((sheet, idx) => {
                                const selected = String(sheet.id) === tablePickerSheetId
                                return (
                                  <div
                                    key={sheet.id}
                                    className={`group flex items-center gap-2 rounded-xl border p-2 transition ${
                                      selected
                                        ? 'border-[#2481CC] bg-sky-50/90 shadow-2xs'
                                        : 'border-slate-200/80 bg-white hover:border-[#2481CC]/40 hover:bg-sky-50/30'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setTablePickerSheetId(String(sheet.id))}
                                      onDoubleClick={() => confirmTableSelection(sheet)}
                                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                    >
                                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${selected ? 'bg-[#2481CC] text-white' : 'bg-slate-100 text-slate-500'}`}>
                                        {idx + 1}
                                      </span>
                                      <span className={`min-w-0 flex-1 truncate text-[13px] font-medium ${selected ? 'text-[#1D6FA5]' : 'text-slate-700'}`}>
                                        {sheet.name}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => confirmTableSelection(sheet)}
                                      className="inline-flex h-7 shrink-0 items-center rounded-lg bg-[#2481CC]/10 px-2 text-[11px] font-semibold text-[#2481CC] transition hover:bg-[#2481CC] hover:text-white"
                                      title={`立即添加「${sheet.name}」到消息`}
                                    >
                                      选用
                                    </button>
                                  </div>
                                )
                              })}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-slate-400">
                      <Table2 className="mb-2 h-8 w-8 text-slate-300" />
                      请先在左侧选择一个工作簿
                    </div>
                  )}
                </div>
              </div>

              {/* Clean Responsive Footer */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-slate-200/80 bg-white px-4 py-3 sm:px-5">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <span className="truncate text-xs font-medium text-slate-600">
                    {selectedPickerWorkbook
                      ? `已选：${selectedPickerWorkbook.name}${tablePickerSheetId ? ` / ${tablePickerSheets.find((sheet) => String(sheet.id) === tablePickerSheetId)?.name || ''}` : '（整本）'}`
                      : '尚未选择工作簿'}
                  </span>
                  {selectedPickerWorkbook && canPublishSelectedPickerWorkbook && (
                    <button
                      type="button"
                      onClick={() => setMakePendingTablePublic((current) => !current)}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition ${
                        makePendingTablePublic
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      <Globe2 className="h-3 w-3" />
                      {makePendingTablePublic ? '发送时设为公共表' : '按现有权限发送'}
                    </button>
                  )}
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsTablePickerOpen(false)}
                    className="h-9 rounded-xl border border-slate-200 px-3.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => confirmTableSelection()}
                    disabled={!selectedPickerWorkbook}
                    className="h-9 rounded-xl bg-[#2481CC] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#1D6FA5] disabled:opacity-45"
                  >
                    添加到消息
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {isGalleryPickerOpen && (
          <div data-movable-dialog className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsGalleryPickerOpen(false) }}>
            <div className="flex max-h-[92dvh] sm:max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl sm:rounded-lg bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-slate-900">{galleryPickerMode === 'channel-avatar' ? '选择频道头像' : '从图库选择图片'}</div>
                  <div className="mt-1 text-xs text-slate-400">{galleryPickerMode === 'channel-avatar' ? '仅显示你当前有权查看的图库图片' : selectedAskAssistantId ? '机器人每次只能读取一张图片' : '可多选已经保存到图库的图片并批量发送'}</div>
                </div>
                <button type="button" onClick={() => setIsGalleryPickerOpen(false)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>

              <div className="border-b border-slate-100 p-3">
                <label className="flex h-9 items-center gap-2 rounded-lg bg-slate-100 px-3 text-sm text-slate-500 focus-within:ring-1 focus-within:ring-emerald-300">
                  <Search className="h-4 w-4" />
                  <input value={galleryImageSearch} onChange={(event) => setGalleryImageSearch(event.target.value)} placeholder="搜索图片名称" className="min-w-0 flex-1 bg-transparent outline-none" />
                </label>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable]">
                {loadingGalleryImages ? (
                  <div className="flex h-52 items-center justify-center text-sm text-slate-400">正在加载图库...</div>
                ) : filteredGalleryImages.length === 0 ? (
                  <div className="flex h-52 flex-col items-center justify-center gap-2 text-sm text-slate-400">
                    <Images className="h-7 w-7 text-slate-300" />
                    图库中没有匹配的图片
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                    {filteredGalleryImages.map((image) => {
                      const selected = selectedGalleryImageIds.includes(image.id)
                      return (
                        <div key={image.id} className={`group relative overflow-hidden rounded-lg border bg-slate-50 text-left transition ${selected ? 'border-emerald-500 ring-2 ring-emerald-100' : 'border-slate-200 hover:border-emerald-300'}`}>
                          <button type="button" onClick={() => toggleGalleryImageSelection(image.id)} className="block w-full text-left">
                            <div className="aspect-square overflow-hidden bg-slate-100">
                              <img src={image.thumbnail_url || imageThumbnailUrl(image.url, 320)} alt={image.filename} className="h-full w-full object-cover transition group-hover:scale-105" loading="lazy" decoding="async" />
                            </div>
                            <div className="px-2 py-2 pr-9">
                              <div className="truncate text-xs font-semibold text-slate-700">{image.filename}</div>
                              <div className="mt-0.5 truncate text-[11px] text-slate-400">{image.uploader_name || `用户 #${image.uploader_id}`} · {formatFileSize(image.size)}</div>
                            </div>
                          </button>
                          <button type="button" onClick={(event) => openGalleryImageRename(image, event)} className="absolute bottom-1.5 right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/95 text-slate-500 shadow-sm transition hover:text-emerald-600" title="重命名图片">
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {selected && <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-600 text-white"><Check className="h-4 w-4" /></span>}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 px-5 py-4">
                <span className="text-xs text-slate-400">{selectedGalleryImageIds.length > 0 ? `已选择 ${selectedGalleryImageIds.length} 张` : `共 ${galleryImages.length} 张已保存图片`}</span>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setIsGalleryPickerOpen(false)} className="h-10 sm:h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50">取消</button>
                  <button type="button" onClick={() => void confirmGallerySelection()} disabled={selectedGalleryImageIds.length === 0} className="h-10 sm:h-9 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40">{galleryPickerMode === 'channel-avatar' ? '设为频道头像' : selectedGalleryImageIds.length > 1 ? `添加 ${selectedGalleryImageIds.length} 张` : '添加到消息'}</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {renamingGalleryImage && (
          <div data-movable-dialog className="fixed inset-0 z-[85] flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) setRenamingGalleryImage(null) }}>
            <div className="w-full max-w-md rounded-t-2xl sm:rounded-lg bg-white shadow-2xl max-h-[92dvh] overflow-y-auto sm:max-h-none sm:overflow-visible pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-slate-900">重命名图片</div>
                  <div className="mt-1 text-xs text-slate-400">修改后图库和频道消息中的名称会同步更新</div>
                </div>
                <button type="button" onClick={() => setRenamingGalleryImage(null)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>
              <div className="p-5">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">图片名称</span>
                  <input autoFocus value={galleryRenameValue} onChange={(event) => setGalleryRenameValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void handleGalleryImageRename() }} className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-emerald-300" />
                </label>
                <div className="mt-2 text-xs text-slate-400">不填写扩展名时会保留原图片扩展名。</div>
                {galleryRenameError && <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{galleryRenameError}</div>}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
                <button type="button" onClick={() => setRenamingGalleryImage(null)} className="h-10 sm:h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50">取消</button>
                <button type="button" onClick={() => void handleGalleryImageRename()} disabled={savingGalleryRename || !galleryRenameValue.trim()} className="h-10 sm:h-9 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">{savingGalleryRename ? '保存中...' : '保存名称'}</button>
              </div>
            </div>
          </div>
        )}

        {forwardingMessage && (
          <div data-movable-dialog className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setForwardingMessage(null) }}>
            <div className="flex max-h-[92dvh] sm:max-h-[72vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl sm:rounded-lg bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-slate-900">转发消息</div>
                  <div className="mt-1 text-xs text-slate-400">选择接收频道</div>
                </div>
                <button type="button" onClick={() => setForwardingMessage(null)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>
              <div className="border-b border-slate-100 p-3">
                <label className="flex h-9 items-center gap-2 rounded-lg bg-slate-100 px-3 text-sm text-slate-500 focus-within:ring-1 focus-within:ring-sky-300">
                  <Search className="h-4 w-4" />
                  <input autoFocus value={forwardSearch} onChange={(event) => setForwardSearch(event.target.value)} placeholder="搜索频道" className="min-w-0 flex-1 bg-transparent outline-none" />
                </label>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {filteredForwardChannels.length === 0 ? (
                  <div className="p-6 text-center text-sm text-slate-400">没有可转发的频道</div>
                ) : filteredForwardChannels.map((channel) => (
                  <button key={channel.id} type="button" onClick={() => setForwardTargetChannelId(String(channel.id))} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${String(channel.id) === forwardTargetChannelId ? 'bg-sky-50' : 'hover:bg-slate-50'}`}>
                    <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${String(channel.id) === forwardTargetChannelId ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-500'}`}><Hash className="h-4 w-4" /></div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-slate-800">{channel.name}</div>
                      <div className="mt-0.5 truncate text-xs text-slate-400">{channel.description || '频道会话'}</div>
                    </div>
                    {String(channel.id) === forwardTargetChannelId && <Check className="h-4 w-4 text-sky-600" />}
                  </button>
                ))}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
                <button type="button" onClick={() => setForwardingMessage(null)} className="h-10 sm:h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50">取消</button>
                <button type="button" onClick={() => void handleForward()} disabled={!forwardTargetChannelId || forwarding} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"><Share2 className="h-4 w-4" />转发</button>
              </div>
            </div>
          </div>
        )}

        {isManageOpen && activeChannel && (
          <div data-movable-dialog className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsManageOpen(false) }}>
            <div className="flex max-h-[92dvh] sm:max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl sm:rounded-lg bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-slate-900">管理频道</div>
                  <div className="mt-1 text-xs text-slate-400">{activeChannel.member_count || channelMembers.length || 1} 位成员</div>
                </div>
                <button type="button" onClick={() => setIsManageOpen(false)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="关闭"><X className="h-4 w-4" /></button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                <section className="border-b border-slate-200 p-5">
                  <div className="mb-3 text-sm font-semibold text-slate-800">频道信息</div>
                  <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-sky-600 text-white">
                      <WhatsAppAvatarImage src={activeChannel.avatar_url} alt={activeChannel.name} fallback={<span className="text-sm font-semibold">{initials(activeChannel.name)}</span>} />
                    </div>
                    <div className="min-w-[9rem] flex-1">
                      <div className="text-sm font-semibold text-slate-800">频道头像</div>
                      <div className="mt-1 text-xs text-slate-400">支持直接上传图片，或从当前可访问的图库中选择。</div>
                    </div>
                    <input ref={channelAvatarInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => void handleChannelAvatarUpload(event.target.files?.[0] || null)} />
                    <div className="flex shrink-0 gap-2">
                      <button type="button" onClick={() => channelAvatarInputRef.current?.click()} disabled={uploadingChannelAvatar} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-50"><ImageIcon className="h-4 w-4" />{uploadingChannelAvatar ? '上传中' : '上传'}</button>
                      <button type="button" onClick={() => { setGalleryPickerMode('channel-avatar'); setIsGalleryPickerOpen(true) }} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-600 hover:bg-slate-50"><Images className="h-4 w-4" />图库选择</button>
                    </div>
                  </div>
                  <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
                    <input value={manageChannelName} onChange={(event) => setManageChannelName(event.target.value)} placeholder="频道名称" className="h-10 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-sky-300" />
                    <input value={manageChannelDescription} onChange={(event) => setManageChannelDescription(event.target.value)} placeholder="频道说明" className="h-10 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-sky-300" />
                    <button type="button" onClick={() => void handleSaveChannelSettings()} disabled={savingChannel || !manageChannelName.trim()} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                      <Save className="h-4 w-4" />
                      保存
                    </button>
                  </div>
                </section>

                <section className="border-b border-slate-200 p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><DatabaseBackup className="h-4 w-4 text-sky-600" />聊天备份与恢复</div>
                      <div className="mt-1 text-xs text-slate-500">备份包含频道消息、引用关系和附件，可下载，也可以恢复到当前频道。</div>
                    </div>
                    <button type="button" onClick={() => void handleCreateBackup()} disabled={creatingBackup} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                      {creatingBackup ? <RefreshCw className="h-4 w-4 animate-spin" /> : <DatabaseBackup className="h-4 w-4" />}
                      {creatingBackup ? '备份中' : '立即备份'}
                    </button>
                  </div>
                  {loadingBackups ? (
                    <div className="flex items-center gap-2 py-6 text-sm text-slate-400"><RefreshCw className="h-4 w-4 animate-spin" />正在读取备份记录...</div>
                  ) : channelBackups.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-400">暂无频道备份记录</div>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {channelBackups.map((backup) => (
                        <div key={backup.id} className={`rounded-lg border p-3 ${backup.source_channel_id === activeChannel.id ? 'border-sky-200 bg-sky-50/50' : 'border-slate-200 bg-white'}`}>
                          <div className="flex items-start gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700"><DatabaseBackup className="h-4 w-4" /></div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-semibold text-slate-800">{backup.source_channel_name}</div>
                              <div className="mt-1 text-xs text-slate-400">{backup.message_count} 条消息 · {formatFileSize(backup.size)} · {formatTime(backup.created_at)}</div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                                <span>创建人 {backup.created_by_name || '已删除账号'}{backup.restore_count > 0 ? ` · 已恢复 ${backup.restore_count} 次` : ''}</span>
                                <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium ${backup.verified_at ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`} title={backup.verified_at ? `SHA-256 已校验${backup.checksum ? `：${backup.checksum}` : ''}` : '旧备份会在首次恢复前进行完整性校验'}>
                                  <CheckCheck className="h-3 w-3" />
                                  {backup.verified_at ? '完整性已校验' : '恢复前校验'}
                                </span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <a href={backup.download_url} download={backup.filename} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white hover:text-sky-700" title="下载备份"><Download className="h-4 w-4" /></a>
                              <button type="button" onClick={() => void handleRestoreBackup(backup)} disabled={restoringBackupId === backup.id} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white hover:text-emerald-700 disabled:opacity-50" title="恢复到当前频道">{restoringBackupId === backup.id ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ArchiveRestore className="h-4 w-4" />}</button>
                              <button type="button" onClick={() => void loadBackupRestores(backup.id)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white hover:text-sky-700" title="查看恢复记录"><RotateCcw className="h-4 w-4" /></button>
                              {currentUser && (isAdmin(currentUser) || backup.created_by === currentUser.id) && <button type="button" onClick={() => void handleDeleteBackup(backup)} disabled={deletingBackupId === backup.id} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50" title="删除备份"><Trash2 className="h-4 w-4" /></button>}
                            </div>
                          </div>
                          {selectedBackupId === backup.id && (
                            <div className="mt-3 border-t border-slate-200 pt-2">
                              {backupRestores.length === 0 ? <div className="text-xs text-slate-400">该备份还没有恢复记录。</div> : backupRestores.map((restore) => (
                                <div key={restore.id} className="flex items-center justify-between gap-3 py-1 text-xs text-slate-500">
                                  <span className="truncate">恢复到 {restore.target_channel_name || '已删除频道'} · {restore.message_count} 条</span>
                                  <span className="shrink-0">{restore.restored_by_name || '已删除账号'} · {formatTime(restore.created_at)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="border-b border-slate-200 p-5">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Bot className="h-4 w-4 text-[#2481CC]" />频道机器人</div>
                    <span className="text-xs text-slate-400">已选择 {selectedChannelAssistantIds.length} 个</span>
                  </div>
                  <div className="mb-3 text-xs leading-5 text-slate-500">加入后，成员可以在输入区选择机器人，或右键消息通过 @机器人 继续提问。</div>
                  {loadingAssistants ? (
                    <div className="flex items-center gap-2 py-5 text-sm text-slate-400"><RefreshCw className="h-4 w-4 animate-spin" />正在加载机器人...</div>
                  ) : availableAssistants.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-400">暂无已启用的 AI 机器人</div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {availableAssistants.map((assistant) => {
                        const selected = selectedChannelAssistantIds.includes(assistant.id)
                        return (
                          <button key={assistant.id} type="button" onClick={() => toggleSelectedAssistant(assistant.id)} className={`flex min-w-0 items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${selected ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${selected ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}><Bot className="h-4 w-4" /></div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-semibold text-slate-800">{assistant.name}</div>
                              <div className="mt-0.5 truncate text-xs text-slate-400">{assistant.description || assistant.model}</div>
                            </div>
                            <div className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${selected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white'}`}>{selected && <Check className="h-3.5 w-3.5" />}</div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <div className="mt-3 flex justify-end">
                    <button type="button" onClick={() => void handleSaveAIMembers()} disabled={savingAssistants || loadingAssistants} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                      {savingAssistants ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                      保存机器人
                    </button>
                  </div>
                </section>

                <section className="border-b border-slate-200 p-5">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Users className="h-4 w-4 text-sky-600" />频道成员</div>
                    <span className="text-xs text-slate-400">{channelMembers.length} 人</span>
                  </div>
                  {loadingMembers ? (
                    <div className="py-6 text-sm text-slate-400">正在加载成员...</div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {channelMembers.map((member) => (
                        <div key={member.user_id} className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-xs font-semibold text-slate-600">{member.avatar ? <img src={member.avatar} alt="" className="h-full w-full object-cover" /> : initials(member.username)}</div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-semibold text-slate-800">{member.username}</span>
                              {member.role === 'owner' && <span className="rounded-lg bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700">创建者</span>}
                            </div>
                            <div className="truncate text-xs text-slate-400">{member.email}</div>
                          </div>
                          {member.role !== 'owner' && (
                            <button type="button" onClick={() => void handleRemoveMember(member)} disabled={removingMemberId === member.user_id} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40" title="移除成员"><X className="h-4 w-4" /></button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="p-5">
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800"><UserPlus className="h-4 w-4 text-sky-600" />添加成员</div>
                  <label className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-500 focus-within:border-sky-300 focus-within:bg-white">
                    <Search className="h-4 w-4 shrink-0" />
                    <input value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="搜索员工姓名或邮箱" className="min-w-0 flex-1 bg-transparent outline-none" />
                  </label>
                  <div className="mt-3 max-h-60 overflow-y-auto rounded-lg border border-slate-200">
                    {filteredMemberCandidates.length === 0 ? (
                      <div className="p-6 text-center text-sm text-slate-400">没有可添加的员工</div>
                    ) : filteredMemberCandidates.map((user) => {
                      const selected = selectedMemberIds.includes(user.id)
                      return (
                        <button key={user.id} type="button" onClick={() => toggleSelectedMember(user.id)} className={`flex w-full items-center gap-3 border-b border-slate-100 px-3 py-2.5 text-left last:border-b-0 ${selected ? 'bg-sky-50' : 'hover:bg-slate-50'}`}>
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-600">{initials(user.username)}</div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-slate-800">{user.username}</div>
                            <div className="truncate text-xs text-slate-400">{user.email}</div>
                          </div>
                          <div className={`flex h-5 w-5 items-center justify-center rounded border ${selected ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-300 bg-white'}`}>
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-400">已选择 {selectedMemberIds.length} 人</span>
                    <button type="button" onClick={() => void handleAddMembers()} disabled={addingMembers || selectedMemberIds.length === 0} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-40">
                      <UserPlus className="h-4 w-4" />
                      添加已选
                    </button>
                  </div>
                </section>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 px-5 py-4">
                <button type="button" onClick={() => void handleDeleteChannel()} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg px-3 text-sm text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" />删除频道</button>
                <button type="button" onClick={() => setIsManageOpen(false)} className="h-10 sm:h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50">完成</button>
              </div>
            </div>
          </div>
        )}

        {previewImageMessage?.attachment_url && (
          <FilePreviewModal
            items={previewImageItems}
            index={previewImageIndex >= 0 ? previewImageIndex : 0}
            onIndexChange={(next) => {
              if (transformingMessageImage || previewImageIndex < 0) return
              const target = previewableImages[next]
              if (target) setPreviewImageMessage(target)
            }}
            onClose={closeImagePreview}
            dimmed={Boolean(transformingMessageImage)}
            zIndexClass="z-[100]"
            footer={
              <>
                <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 p-1">
                  <button type="button" onClick={() => void handleTransformMessageImage('rotate-left')} disabled={Boolean(transformingMessageImage)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40" title="向左旋转并保存"><RotateCcw className="h-4 w-4" /></button>
                  <button type="button" onClick={() => void handleTransformMessageImage('rotate-right')} disabled={Boolean(transformingMessageImage)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40" title="向右旋转并保存"><RotateCw className="h-4 w-4" /></button>
                  <button type="button" onClick={() => void handleTransformMessageImage('flip-horizontal')} disabled={Boolean(transformingMessageImage)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40" title="水平翻转并保存"><FlipHorizontal2 className="h-4 w-4" /></button>
                  <button type="button" onClick={() => void handleTransformMessageImage('flip-vertical')} disabled={Boolean(transformingMessageImage)} className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40" title="垂直翻转并保存"><FlipVertical2 className="h-4 w-4" /></button>
                </div>
                <select value={previewDirectoryId} onChange={(event) => setPreviewDirectoryId(event.target.value)} className="h-9 max-w-56 rounded-lg border border-white/15 bg-slate-900 px-3 text-sm text-slate-200 outline-none">
                  <option value="">频道默认目录</option>
                  {availableDirectories.map((directory) => <option key={directory.id} value={directory.id}>{directory.name}</option>)}
                </select>
                <button type="button" onClick={() => void handleSaveImage(previewImageMessage)} disabled={savingImage || savedImageIds.includes(previewImageMessage.id)} className="inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400">
                  <Save className="h-4 w-4" />
                  {savedImageIds.includes(previewImageMessage.id) ? '已保存到图库' : savingImage ? '保存中...' : '保存到图库'}
                </button>
                {transformingMessageImage && <span className="inline-flex h-10 sm:h-9 items-center gap-2 px-2 text-xs text-slate-300"><RefreshCw className="h-3.5 w-3.5 animate-spin" />{imageTransformLabel(transformingMessageImage)}并保存中...</span>}
              </>
            }
          />
        )}

        {composerSheetOpen && activeChannel && (
          <div className="fixed inset-0 z-[90] flex items-end bg-slate-950/40" onClick={() => setComposerSheetOpen(false)}>
            <div className="w-full rounded-t-2xl bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-2xl" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="添加内容">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" />
              <div className="grid grid-cols-4 gap-2 text-xs text-slate-600">
                {[
                  { key: 'camera', label: '拍照', icon: Camera, tone: 'bg-rose-50 text-rose-600', disabled: Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_vision), run: () => cameraInputRef.current?.click() },
                  { key: 'album', label: '相册', icon: ImagePlus, tone: 'bg-emerald-50 text-emerald-600', disabled: Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_vision), run: () => imageInputRef.current?.click() },
                  { key: 'file', label: '文件', icon: Paperclip, tone: 'bg-sky-50 text-sky-600', disabled: Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_files && !selectedAskAssistant?.supports_vision), run: () => fileInputRef.current?.click() },
                  { key: 'gallery', label: '图库', icon: Images, tone: 'bg-violet-50 text-violet-600', disabled: Boolean(selectedAskAssistantId && !selectedAskAssistant?.supports_vision), run: () => { setGalleryPickerMode('message'); setIsGalleryPickerOpen(true) } },
                  { key: 'table', label: '表格', icon: Table2, tone: 'bg-amber-50 text-amber-600', disabled: workbooks.length === 0, run: () => setIsTablePickerOpen(true) },
                ].map((option) => {
                  const Icon = option.icon
                  return (
                    <button key={option.key} type="button" disabled={option.disabled} onClick={() => { setComposerSheetOpen(false); option.run() }} className="flex flex-col items-center gap-1.5 rounded-xl py-2 transition active:bg-slate-100 disabled:opacity-40">
                      <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${option.tone}`}><Icon className="h-6 w-6" /></span>
                      {option.label}
                    </button>
                  )
                })}
              </div>
              {channelAIMembers.length > 0 && (
                <label className="mt-3 flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm text-slate-600">
                  <Bot className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="shrink-0">发送对象</span>
                  <select value={selectedAskAssistantId || ''} onChange={(event) => { handleAskAssistantSelection(event.target.value); setComposerSheetOpen(false) }} disabled={sending || activeChannel.channel_type === 'ai_private'} className="min-w-0 flex-1 bg-transparent text-right text-base outline-none">
                    {activeChannel.channel_type !== 'ai_private' && <option value="">普通消息</option>}
                    {channelAIMembers.map((assistant) => <option key={assistant.assistant_id} value={assistant.assistant_id}>@{assistant.name}</option>)}
                  </select>
                </label>
              )}
              <button type="button" onClick={() => setComposerSheetOpen(false)} className="mt-3 h-11 w-full rounded-xl bg-slate-100 text-sm font-medium text-slate-600">取消</button>
            </div>
          </div>
        )}

        {contextMenu?.sheet && (
          // Backdrop clicks reach the window listener that closes the menu.
          <div className="fixed inset-0 z-[89] bg-slate-950/40" aria-hidden="true" />
        )}
        {contextMenu && (
          <div
            className={contextMenu.sheet
              ? 'fixed inset-x-0 bottom-0 z-[90] max-h-[75dvh] overflow-y-auto overscroll-contain rounded-t-2xl bg-white px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 shadow-2xl [&_button]:h-12 [&_button]:rounded-xl [&_button]:text-[15px]'
              : 'fixed z-[70] max-h-[70vh] w-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl'}
            style={contextMenu.sheet ? undefined : { left: contextMenu.x, top: contextMenu.y }}
            onClick={(event) => event.stopPropagation()}
            onClickCapture={(event) => {
              // The finger that long-pressed may lift over the sheet; that
              // release must not trigger the action underneath it.
              if (contextMenu.sheet && messageLongPress.justLongPressed()) {
                event.preventDefault()
                event.stopPropagation()
              }
            }}
            role="menu"
          >
            {contextMenu.sheet && (
              <>
                <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-200" />
                {contextMenu.message && (
                  <div className="mx-2 mb-1 line-clamp-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-500">
                    {messagePreview(contextMenu.message)}
                  </div>
                )}
              </>
            )}
            {contextMenu.kind === 'channel' && contextMenu.channel ? (
              <>
                <div className="border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-400 truncate">
                  {channelDisplayName(contextMenu.channel)}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const ch = contextMenu.channel
                    setContextMenu(null)
                    if (ch) setQuickEditChannel(ch)
                  }}
                  className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  <Pencil className="h-4 w-4 text-[#07C160]" />
                  编辑名称与备注
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ch = contextMenu.channel
                    setContextMenu(null)
                    if (ch) void handleTogglePin(ch)
                  }}
                  className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  {contextMenu.channel.is_pinned ? <PinOff className="h-4 w-4 text-slate-400" /> : <Pin className="h-4 w-4 text-slate-400" />}
                  {contextMenu.channel.is_pinned ? '取消置顶' : '置顶聊天'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ch = contextMenu.channel
                    if (ch) void handleToggleChannelReadState(ch)
                  }}
                  className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  {(contextMenu.channel.unread_count || 0) > 0 ? <Eye className="h-4 w-4 text-slate-400" /> : <EyeOff className="h-4 w-4 text-slate-400" />}
                  {(contextMenu.channel.unread_count || 0) > 0 ? '标为已读' : '标为未读'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ch = contextMenu.channel
                    if (ch) void handleUpdateChannelPrefs(ch, { is_muted: !ch.is_muted }, ch.is_muted ? '已恢复消息提醒' : '已设为消息免打扰')
                  }}
                  className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  {contextMenu.channel.is_muted ? <Bell className="h-4 w-4 text-slate-400" /> : <BellOff className="h-4 w-4 text-slate-400" />}
                  {contextMenu.channel.is_muted ? '取消免打扰' : '消息免打扰'}
                </button>
                {contextMenu.channel.can_manage && contextMenu.channel.channel_type !== 'ai_private' && (
                  <button
                    type="button"
                    onClick={() => {
                      const ch = contextMenu.channel
                      setContextMenu(null)
                      if (ch) {
                        openChannel(ch.id)
                        window.setTimeout(() => openManageChannel(), 50)
                      }
                    }}
                    className="flex h-9 w-full items-center gap-2.5 border-t border-slate-100 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <Settings className="h-4 w-4 text-slate-400" />
                    群设置与成员管理
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const ch = contextMenu.channel
                    if (ch) void handleUpdateChannelPrefs(ch, { is_archived: !ch.is_archived }, ch.is_archived ? '已恢复到聊天列表' : '已隐藏该会话')
                  }}
                  className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  {contextMenu.channel.is_archived ? <ArchiveRestore className="h-4 w-4 text-slate-400" /> : <Archive className="h-4 w-4 text-slate-400" />}
                  {contextMenu.channel.is_archived ? '取消隐藏会话' : '不显示该聊天'}
                </button>
                {contextMenu.channel.owner_id !== currentUserId && contextMenu.channel.channel_type !== 'ai_private' && (
                  <button
                    type="button"
                    onClick={() => {
                      const ch = contextMenu.channel
                      if (ch) void handleLeaveChannel(ch)
                    }}
                    className="flex h-9 w-full items-center gap-2.5 border-t border-slate-100 px-3 text-left text-sm text-rose-600 hover:bg-rose-50"
                  >
                    <LogOut className="h-4 w-4" />
                    退出群聊
                  </button>
                )}
                {contextMenu.channel.can_manage && (
                  <button
                    type="button"
                    onClick={() => {
                      const ch = contextMenu.channel
                      if (ch) void handleDeleteChannelFromMenu(ch)
                    }}
                    className="flex h-9 w-full items-center gap-2.5 border-t border-slate-100 px-3 text-left text-sm text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    删除会话
                  </button>
                )}
                {contextMenu.sheet && (
                  <button type="button" onClick={() => setContextMenu(null)} className="mt-1 flex w-full items-center justify-center bg-slate-100 text-sm font-medium text-slate-600">取消</button>
                )}
              </>
            ) : contextMenu.kind === 'message' && contextMenu.message ? (
              <>
                {!contextMenu.message.recalled_at && (
                  <div className="flex items-center justify-between border-b border-slate-100 px-2.5 pb-1.5 pt-1">
                    {CHANNEL_QUICK_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          const m = contextMenu.message
                          if (m) void handleToggleReaction(m, emoji)
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-base transition hover:scale-115 hover:bg-slate-100"
                        title={`回应 ${emoji}`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
                {!contextMenu.message.recalled_at && (
                  <button type="button" onClick={() => { const message = contextMenu.message; if (message) startReply(message) }} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Reply className="h-4 w-4 text-slate-400" />回复消息</button>
                )}
                {canEditMessage(contextMenu.message, currentUserId) && (
                  <button type="button" onClick={() => { const message = contextMenu.message; if (message) startEditMessage(message) }} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Pencil className="h-4 w-4 text-slate-400" />编辑消息</button>
                )}
                {!contextMenu.message.recalled_at && channelAIMembers.length > 0 && (
                  <div className="border-y border-slate-100 py-1">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">@机器人提问</div>
                    {channelAIMembers.map((assistant) => (
                      <button key={assistant.assistant_id} type="button" onClick={() => { const message = contextMenu.message; selectAssistantForQuestion(assistant.assistant_id, message) }} className="flex min-h-9 w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50 hover:text-emerald-800">
                        <Bot className="h-4 w-4 shrink-0 text-emerald-600" />
                        <span className="min-w-0 flex-1 truncate">@{assistant.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {!contextMenu.message.recalled_at && contextMenu.message.content && (
                  <>
                    {!contextMenu.message.translated_content ? (
                      <button type="button" onClick={() => { const message = contextMenu.message; if (message) void handleTranslateMessage(message) }} disabled={translatingMessageId === contextMenu.message.id} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-sky-50 hover:text-sky-700 disabled:opacity-50"><Languages className={`h-4 w-4 ${translatingMessageId === contextMenu.message.id ? 'animate-pulse text-sky-500' : 'text-slate-400'}`} />{translatingMessageId === contextMenu.message.id ? 'AI 翻译中...' : 'AI 翻译成中文'}</button>
                    ) : (
                      <button type="button" onClick={() => void copyText(contextMenu.message?.translated_content || '', '译文已复制')} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-sky-700 hover:bg-sky-50"><Languages className="h-4 w-4" />复制 AI 译文</button>
                    )}
                    <button type="button" onClick={() => void copyText(contextMenu.message?.content || '', '消息文字已复制')} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Copy className="h-4 w-4 text-slate-400" />复制文字</button>
                  </>
                )}
                {!contextMenu.message.recalled_at && isImageMessage(contextMenu.message) && (
                  <>
                    <button type="button" onClick={() => { setPreviewImageMessage(contextMenu.message || null); setContextMenu(null) }} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><ImageIcon className="h-4 w-4 text-slate-400" />查看图片</button>
                    <button type="button" onClick={() => void copyText(contextMenu.message?.attachment_url || '', '图片地址已复制')} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Copy className="h-4 w-4 text-slate-400" />复制图片地址</button>
                    <button type="button" onClick={() => { const message = contextMenu.message; setContextMenu(null); if (message) void handleSaveImage(message, '') }} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Save className="h-4 w-4 text-slate-400" />保存到图库</button>
                  </>
                )}
                {!contextMenu.message.recalled_at && isExcelWorkbookMessage(contextMenu.message) && !contextMenu.message.linked_workbook_id && (
                  <button type="button" onClick={() => { const message = contextMenu.message; if (message) void handleImportWorkbook(message) }} disabled={importingWorkbookMessageId === contextMenu.message.id} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"><Table2 className="h-4 w-4" />保存为系统工作簿</button>
                )}
                {!contextMenu.message.recalled_at && contextMenu.message.sender_type !== 'whatsapp' && (
                  <button type="button" onClick={() => { const message = contextMenu.message; if (message) void handleSendMessageToWhatsApp(message) }} className="flex h-9 w-full items-center gap-2.5 border-t border-slate-100 px-3 text-left text-sm text-slate-700 hover:bg-emerald-50 hover:text-emerald-800"><MessageCircle className="h-4 w-4 text-emerald-600" />发送到 WhatsApp</button>
                )}
                {!contextMenu.message.recalled_at && (
                  <>
                    <button type="button" onClick={() => { const message = contextMenu.message; setContextMenu(null); if (message) openForwardDialog(message) }} className="flex h-9 w-full items-center gap-2.5 border-t border-slate-100 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><Share2 className="h-4 w-4 text-slate-400" />转发消息</button>
                    <button
                      type="button"
                      onClick={() => {
                        const message = contextMenu.message
                        setContextMenu(null)
                        if (message) {
                          setSelectMode(true)
                          setSelectedMessageIds([message.id])
                        }
                      }}
                      className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <CheckSquare className="h-4 w-4 text-slate-400" />
                      多选消息
                    </button>
                  </>
                )}
                {canRecallMessage(contextMenu.message, currentUserId) && (
                  <button type="button" onClick={() => { const message = contextMenu.message; if (message) void handleRecallMessage(message) }} disabled={recallingMessageId === contextMenu.message.id} className="flex h-9 w-full items-center gap-2.5 border-t border-slate-100 px-3 text-left text-sm text-rose-600 hover:bg-rose-50 disabled:opacity-50"><Undo2 className="h-4 w-4" />撤回消息</button>
                )}
                {!contextMenu.message.recalled_at && (activeChannel?.can_manage || (contextMenu.message.sender_type === 'user' && contextMenu.message.sender_id === currentUserId)) && (
                  <button
                    type="button"
                    onClick={() => { const message = contextMenu.message; if (message) void handleDeleteMessageByManager(message) }}
                    disabled={deletingMessageId === contextMenu.message.id}
                    className="flex h-9 w-full items-center gap-2.5 border-t border-slate-100 px-3 text-left text-sm text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    永久删除消息
                  </button>
                )}
                {contextMenu.message.recalled_at && <div className="px-3 py-2 text-xs text-slate-400">该消息已撤回</div>}
                {contextMenu.sheet && (
                  <button type="button" onClick={() => setContextMenu(null)} className="mt-1 flex w-full items-center justify-center bg-slate-100 text-sm font-medium text-slate-600">取消</button>
                )}
              </>
            ) : (
              <>
                <button type="button" onClick={() => void copyComposerSelection()} disabled={!messageText} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:text-slate-300"><Copy className="h-4 w-4" />复制</button>
                <button type="button" onClick={() => void pasteIntoComposer()} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50"><ClipboardPaste className="h-4 w-4" />粘贴</button>
                <button type="button" onClick={selectAllComposerText} disabled={!messageText} className="flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:text-slate-300"><Check className="h-4 w-4" />全选</button>
              </>
            )}
          </div>
        )}

        <ChannelQuickEditModal
          channel={quickEditChannel}
          onClose={() => setQuickEditChannel(null)}
          onSaved={(updated) => {
            setChannels((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
            setNotice('会话名称与备注已更新')
          }}
        />

        <ChannelBatchForwardModal
          open={batchForwardOpen}
          selectedCount={selectedMessageIds.length}
          channels={sortedChannels}
          currentChannelId={activeChannelId}
          onClose={() => setBatchForwardOpen(false)}
          onForward={handleBatchForward}
        />
      </div>
    </AuthGuard>
  )
}
