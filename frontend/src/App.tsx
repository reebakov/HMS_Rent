import type { ReactElement } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { AppShell } from '@/components/layout/AppShell'
import { LoginPage } from '@/pages/LoginPage'
import { CatalogPage } from '@/pages/CatalogPage'
import { MyBookingsPage } from '@/pages/MyBookingsPage'
import { FleetPage } from '@/pages/FleetPage'
import { AdminOverviewPage } from '@/pages/admin/AdminOverviewPage'
import { InventoryPage } from '@/pages/admin/InventoryPage'
import { JournalPage } from '@/pages/admin/JournalPage'
import { SyncPage } from '@/pages/admin/SyncPage'
import { PoolsPage } from '@/pages/admin/PoolsPage'
import { ProfilesPage } from '@/pages/admin/ProfilesPage'
import { EventsPage } from '@/pages/admin/EventsPage'
import { SettingsPage } from '@/pages/admin/SettingsPage'
import { TokensPage } from '@/pages/admin/TokensPage'
import { PeoplePage } from '@/pages/admin/PeoplePage'
import { VmsPage } from '@/pages/admin/VmsPage'
import { OverduePage } from '@/pages/admin/OverduePage'
import { ExecutorOrdersPage } from '@/pages/executor/ExecutorOrdersPage'
import { ExecutorOrderPage } from '@/pages/executor/ExecutorOrderPage'
import { ExecutorProblemsPage } from '@/pages/executor/ExecutorProblemsPage'
import { canExecute, canOpenPanel } from '@/lib/dictionaries'

function RequireAuth({ children }: { children: ReactElement }) {
  const { session } = useAuth()
  return session ? children : <Navigate to="/login" replace />
}

function RequireAdmin({ children }: { children: ReactElement }) {
  const { session } = useAuth()
  return session?.user.role === 'admin' ? children : <Navigate to="/" replace />
}

function RequirePanel({ children }: { children: ReactElement }) {
  const { session } = useAuth()
  return session && canOpenPanel(session.user.role) ? children : <Navigate to="/" replace />
}

function RequireExecutor({ children }: { children: ReactElement }) {
  const { session } = useAuth()
  return session && canExecute(session.user.role) ? children : <Navigate to="/" replace />
}

export default function App() {
  const { loading } = useAuth()

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<CatalogPage />} />
        <Route path="my" element={<MyBookingsPage />} />
        <Route path="fleet" element={<FleetPage />} />
        <Route path="executor" element={<RequireExecutor><ExecutorOrdersPage /></RequireExecutor>} />
        <Route path="problems" element={<RequireExecutor><ExecutorProblemsPage /></RequireExecutor>} />
        <Route path="executor/orders/:id" element={<RequireExecutor><ExecutorOrderPage /></RequireExecutor>} />
        <Route path="admin" element={<RequirePanel><AdminOverviewPage /></RequirePanel>} />
        <Route path="admin/inventory" element={<RequirePanel><InventoryPage /></RequirePanel>} />
        <Route path="admin/pools" element={<RequirePanel><PoolsPage /></RequirePanel>} />
        <Route path="admin/profiles" element={<RequirePanel><ProfilesPage /></RequirePanel>} />
        <Route path="admin/journal" element={<RequirePanel><JournalPage /></RequirePanel>} />
        <Route path="admin/events" element={<RequirePanel><EventsPage /></RequirePanel>} />
        <Route path="admin/sync" element={<RequirePanel><SyncPage /></RequirePanel>} />
        <Route path="admin/vms" element={<RequirePanel><VmsPage /></RequirePanel>} />
        <Route path="admin/overdue" element={<RequirePanel><OverduePage /></RequirePanel>} />
        <Route path="admin/people" element={<RequirePanel><PeoplePage /></RequirePanel>} />
        <Route path="admin/tokens" element={<RequireAdmin><TokensPage /></RequireAdmin>} />
        <Route path="admin/settings" element={<RequirePanel><SettingsPage /></RequirePanel>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
