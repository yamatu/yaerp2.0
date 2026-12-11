'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Clock, Search, X } from 'lucide-react'

const RECENT_EMOJIS_KEY = 'yaerp:chat:recent-emojis'

interface EmojiCategory {
  id: string
  label: string
  icon: string
  items: Array<{ char: string; keywords: string }>
}

const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: '表情',
    icon: '😊',
    items: [
      { char: '😀', keywords: 'smile happy 开心 笑' },
      { char: '😃', keywords: 'grin happy 大笑' },
      { char: '😄', keywords: 'laugh 哈哈' },
      { char: '😁', keywords: 'grinning 嘻嘻' },
      { char: '😆', keywords: 'laughing 笑死' },
      { char: '😅', keywords: 'sweat 尴尬 汗' },
      { char: '🤣', keywords: 'rofl 笑哭' },
      { char: '😂', keywords: 'joy 破涕为笑 笑哭' },
      { char: '🙂', keywords: 'slight smile 微笑' },
      { char: '😉', keywords: 'wink 眨眼' },
      { char: '😊', keywords: 'blush 开心 害羞' },
      { char: '😇', keywords: 'angel 天使' },
      { char: '🥰', keywords: 'love 喜欢 爱心' },
      { char: '😍', keywords: 'heart eyes 爱了 花痴' },
      { char: '🤩', keywords: 'star 崇拜 星星眼' },
      { char: '😘', keywords: 'kiss 飞吻' },
      { char: '😋', keywords: 'yum 好吃' },
      { char: '😜', keywords: 'wink tongue 调皮' },
      { char: '🤪', keywords: 'crazy 搞怪' },
      { char: '🤔', keywords: 'think 思考 想想' },
      { char: '🫡', keywords: 'salute 敬礼 收到' },
      { char: '🤨', keywords: 'raised eyebrow 疑惑' },
      { char: '😐', keywords: 'neutral 无语' },
      { char: '😑', keywords: 'expressionless 面无表情' },
      { char: '😶', keywords: 'silent 沉默' },
      { char: '😏', keywords: 'smirk 得意 坏笑' },
      { char: '😒', keywords: 'unamused 嫌弃' },
      { char: '🙄', keywords: 'eye roll 白眼' },
      { char: '😬', keywords: 'grimace 龇牙 尴尬' },
      { char: '😮‍💨', keywords: 'exhale 叹气' },
      { char: '😌', keywords: 'relieved 放心 安心' },
      { char: '😔', keywords: 'pensive 失落' },
      { char: '😴', keywords: 'sleep 困 睡觉' },
      { char: '😷', keywords: 'mask 口罩 生病' },
      { char: '🤒', keywords: 'sick 发烧' },
      { char: '🤯', keywords: 'mind blown 震惊 炸裂' },
      { char: '😎', keywords: 'cool 酷 墨镜' },
      { char: '🥳', keywords: 'party 庆祝 派对' },
      { char: '🧐', keywords: 'monocle 仔细看 排查' },
      { char: '😕', keywords: 'confused 困惑' },
      { char: '😟', keywords: 'worried 担心' },
      { char: '😮', keywords: 'open mouth 惊讶' },
      { char: '😲', keywords: 'astonished 震惊' },
      { char: '😳', keywords: 'flushed 脸红' },
      { char: '🥺', keywords: 'pleading 拜托 委屈' },
      { char: '😢', keywords: 'cry 难过 哭' },
      { char: '😭', keywords: 'sob 大哭 痛哭' },
      { char: '😱', keywords: 'scream 吓人 惊恐' },
      { char: '😤', keywords: 'triumph 生气 哼' },
      { char: '😡', keywords: 'angry 愤怒 生气' },
      { char: '🤬', keywords: 'cursing 暴怒' },
      { char: '🤝', keywords: 'handshake 合作 成交 握手' },
    ],
  },
  {
    id: 'gestures',
    label: '手势',
    icon: '👍',
    items: [
      { char: '👍', keywords: 'thumbs up 赞 好 收到 ok' },
      { char: '👎', keywords: 'thumbs down 踩 不行' },
      { char: '👌', keywords: 'ok 好的 没问题' },
      { char: '✌️', keywords: 'victory 耶 胜利' },
      { char: '🤞', keywords: 'crossed fingers 好运' },
      { char: '👏', keywords: 'clap 鼓掌 棒' },
      { char: '🙌', keywords: 'raise hands 欢呼 太棒了' },
      { char: '🙏', keywords: 'pray 谢谢 拜托 感谢' },
      { char: '💪', keywords: 'muscle 加油 努力' },
      { char: '👋', keywords: 'wave 你好 再见 挥手' },
      { char: '🤙', keywords: 'call me 联系 电话' },
      { char: '✍️', keywords: 'write 写 签字 确认' },
      { char: '👀', keywords: 'eyes 看看 关注' },
      { char: '🫶', keywords: 'heart hands 比心 感谢' },
      { char: '☝️', keywords: 'point up 注意 第一' },
      { char: '👉', keywords: 'point right 看这里' },
    ],
  },
  {
    id: 'business',
    label: '办公外贸',
    icon: '📦',
    items: [
      { char: '📦', keywords: 'package 包裹 发货 装箱' },
      { char: '🚚', keywords: 'truck 物流 货代 运输' },
      { char: '✈️', keywords: 'airplane 空运 国际快递' },
      { char: '🚢', keywords: 'ship 海运 船运' },
      { char: '🏭', keywords: 'factory 工厂 供应商' },
      { char: '💰', keywords: 'money 付款 利润 报价 钱' },
      { char: '💵', keywords: 'dollar 美元 usd' },
      { char: '💳', keywords: 'card 信用卡 支付' },
      { char: '🧾', keywords: 'receipt 发票 账单 pi' },
      { char: '📄', keywords: 'doc 文件 合同 报价单' },
      { char: '📊', keywords: 'chart 报表 表格 利润' },
      { char: '📈', keywords: 'up 增长 成交' },
      { char: '✅', keywords: 'check 完成 已确认 ok' },
      { char: '❌', keywords: 'cross 取消 缺货 错误' },
      { char: '⚠️', keywords: 'warning 警告 注意 提醒' },
      { char: '🔥', keywords: 'fire 紧急 加急 热门' },
      { char: '⏰', keywords: 'alarm 截止 催促 时间' },
      { char: '📌', keywords: 'pin 置顶 重点' },
      { char: '📞', keywords: 'phone 电话 联系' },
      { char: '📧', keywords: 'email 邮件' },
      { char: '🔍', keywords: 'search 查找 核对' },
      { char: '🏷️', keywords: 'tag 标签 sku 面单' },
      { char: '🎉', keywords: 'celebrate 成交 恭喜 庆祝' },
      { char: '💯', keywords: '100 满分 完美' },
      { char: '❤️', keywords: 'heart 爱心 感谢' },
      { char: '⭐', keywords: 'star 星标 重要' },
      { char: '✨', keywords: 'sparkles 亮点 优秀' },
      { char: '💡', keywords: 'idea 建议 方案' },
    ],
  },
  {
    id: 'nature',
    label: '生活',
    icon: '☕',
    items: [
      { char: '☕', keywords: 'coffee 咖啡 辛苦' },
      { char: '🍵', keywords: 'tea 喝茶 休息' },
      { char: '🌹', keywords: 'rose 玫瑰 感谢' },
      { char: '🌸', keywords: 'flower 花' },
      { char: '☀️', keywords: 'sun 早上好 晴天' },
      { char: '🌙', keywords: 'moon 晚安' },
      { char: '🌧️', keywords: 'rain 下雨' },
      { char: '🎂', keywords: 'cake 生日 蛋糕' },
      { char: '🎁', keywords: 'gift 礼物' },
      { char: '🏆', keywords: 'trophy 冠军 优秀' },
      { char: '🚀', keywords: 'rocket 快速 起飞' },
      { char: '🛡️', keywords: 'shield 安全 保障' },
    ],
  },
]

interface EmojiPickerPopoverProps {
  open: boolean
  onClose: () => void
  onSelect: (emoji: string) => void
  align?: 'left' | 'right'
  className?: string
}

export function EmojiPickerPopover({
  open,
  onClose,
  onSelect,
  align = 'left',
  className = '',
}: EmojiPickerPopoverProps) {
  const [activeCategory, setActiveCategory] = useState<string>('smileys')
  const [search, setSearch] = useState('')
  const [recent, setRecent] = useState<string[]>([])
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    try {
      const raw = window.localStorage.getItem(RECENT_EMOJIS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          setRecent(parsed.filter((item): item is string => typeof item === 'string').slice(0, 18))
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        onClose()
      }
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleEsc)
    }
  }, [open, onClose])

  const filteredItems = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) {
      const cat = EMOJI_CATEGORIES.find((item) => item.id === activeCategory) || EMOJI_CATEGORIES[0]
      return cat.items
    }
    return EMOJI_CATEGORIES.flatMap((cat) => cat.items).filter(
      (item) => item.char.includes(keyword) || item.keywords.toLowerCase().includes(keyword),
    )
  }, [activeCategory, search])

  if (!open) return null

  const pickEmoji = (emoji: string) => {
    onSelect(emoji)
    setRecent((prev) => {
      const next = [emoji, ...prev.filter((item) => item !== emoji)].slice(0, 18)
      try {
        window.localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  return (
    <div
      ref={panelRef}
      className={`absolute bottom-full z-50 mb-2 w-[312px] overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/12 ${
        align === 'right' ? 'right-0' : 'left-0'
      } ${className}`}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-1.5 border-b border-slate-100 px-2.5 py-2">
        <div className="flex flex-1 items-center gap-1.5 rounded-lg bg-slate-100/80 px-2 py-1">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索表情（如：赞、发货、感谢）"
            className="min-w-0 flex-1 bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="app-scroll max-h-56 overflow-y-auto px-2.5 py-2">
        {!search && recent.length > 0 && (
          <div className="mb-2.5">
            <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-slate-400">
              <Clock className="h-3 w-3" />
              最近使用
            </div>
            <div className="grid grid-cols-9 gap-0.5">
              {recent.map((emoji) => (
                <button
                  key={`recent-${emoji}`}
                  type="button"
                  onClick={() => pickEmoji(emoji)}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-lg transition hover:bg-slate-100 active:scale-95"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mb-1 text-[10px] font-semibold text-slate-400">
          {search ? `搜索结果 (${filteredItems.length})` : (EMOJI_CATEGORIES.find((c) => c.id === activeCategory)?.label || '表情')}
        </div>
        {filteredItems.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">没有匹配的表情</div>
        ) : (
          <div className="grid grid-cols-9 gap-0.5">
            {filteredItems.map((item) => (
              <button
                key={`${activeCategory}-${item.char}`}
                type="button"
                onClick={() => pickEmoji(item.char)}
                className="flex h-8 w-8 items-center justify-center rounded-md text-lg transition hover:bg-slate-100 active:scale-95"
                title={item.keywords.split(' ').pop() || item.char}
              >
                {item.char}
              </button>
            ))}
          </div>
        )}
      </div>

      {!search && (
        <div className="flex items-center border-t border-slate-100 bg-slate-50/70 px-1.5 py-1">
          {EMOJI_CATEGORIES.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => setActiveCategory(category.id)}
              className={`flex h-7 flex-1 items-center justify-center gap-1 rounded-md text-xs transition ${
                activeCategory === category.id
                  ? 'bg-white font-semibold text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title={category.label}
            >
              <span className="text-sm leading-none">{category.icon}</span>
              <span className="hidden text-[11px] sm:inline">{category.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
