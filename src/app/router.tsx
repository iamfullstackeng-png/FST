import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'

import { DevComponents } from '@/app/dev-components'
import { OperatorDemo } from '@/app/operator-demo'
import { OperatorPickling } from '@/app/operator-pickling'
import { PipeSkuPage } from '@/features/master-data/PipeSkuPage'
import { ApprovalsPage } from '@/features/approvals'
import { LotsPage } from '@/features/lots'

/**
 * Routing. SYSTEM_DESIGN §9 — `app/` owns routing, providers and layout shells.
 *
 * Only /dev/components exists so far. The four role shells (/dashboard,
 * /office, /supervisor, /operator) and the post-login redirect belong to
 * scaffold deliverable 4 and land with it.
 */
const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/dev/components" replace /> },
  { path: '/dev/components', element: <DevComponents /> },
  { path: '/operator/demo', element: <OperatorDemo /> },
  { path: '/operator/pickling', element: <OperatorPickling /> },
  { path: '/office/skus', element: <PipeSkuPage /> },
  // M08. Office/supervisor surface; the role shells that will own it land with
  // scaffold deliverable 4.
  { path: '/lots', element: <LotsPage /> },
  // M14. Supervisor surface, tablet density.
  { path: '/approvals', element: <ApprovalsPage /> },
])

export function AppRouter() {
  return <RouterProvider router={router} />
}
