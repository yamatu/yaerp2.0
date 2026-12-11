'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { resolveApiPath } from '@/lib/api'

interface Props {
  src?: string | null
  alt?: string
  className?: string
  fallback: ReactNode
}

export function WhatsAppAvatarImage({ src, alt = '', className = 'h-full w-full object-cover', fallback }: Props) {
  const [failed, setFailed] = useState(false)
  const resolvedSrc = src ? resolveApiPath(src) : ''

  useEffect(() => setFailed(false), [resolvedSrc])

  if (!resolvedSrc || failed) return <>{fallback}</>
  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setFailed(true)}
      referrerPolicy="no-referrer"
    />
  )
}
