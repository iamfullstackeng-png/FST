import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'

import { DevComponents } from '@/app/dev-components'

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
])

export function AppRouter() {
  return <RouterProvider router={router} />
}
