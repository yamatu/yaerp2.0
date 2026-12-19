'use client'

import type { ReactNode } from 'react'
import { AdminProviders } from '@/components/admin/feedback'
import { AuthGuard } from '@/components/auth/AuthGuard'

/**
 * Admin pages call `useToast()` / `useConfirm()` in the page component itself,
 * so the providers must sit above the page, not inside AdminShell. Wrapping
 * them in AuthGuard(requireRole="admin") also ensures non-admin visitors never
 * mount admin page effects or fire unauthorized API requests before redirect.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGuard requireRole="admin">
      <AdminProviders>{children}</AdminProviders>
    </AuthGuard>
  )
}
