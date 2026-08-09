import { createBrowserRouter, RouterProvider } from 'react-router-dom'

import { DevComponents } from '@/app/dev-components'
import { Home } from '@/app/home'
import { DashboardNotBuilt, GoodsInNotBuilt } from '@/app/not-built'
import { Shell } from '@/app/shell'
import { OperatorDemo } from '@/app/operator-demo'
import { OperatorPickling } from '@/app/operator-pickling'
import { PipeSkuPage } from '@/features/master-data/PipeSkuPage'
import { ApprovalsPage } from '@/features/approvals'
import { LotsPage } from '@/features/lots'
import { i18n } from '@/shared/i18n'

/**
 * Routing. SYSTEM_DESIGN §9 — `app/` owns routing, providers and layout shells.
 *
 * Only /dev/components exists so far. The four role shells (/dashboard,
 * /office, /supervisor, /operator) and the post-login redirect belong to
 * scaffold deliverable 4 and land with it.
 */

/**
 * Sets the screen's language BEFORE React renders it.
 *
 * SYSTEM_DESIGN §8 principle 4 makes shop-floor screens Urdu-first and office
 * screens English-first. That is a property of the ROUTE, and this is where it
 * belongs -- a loader runs outside render and commit.
 *
 * It was previously a mount effect in the operator screen, which deadlocked:
 * changeLanguage emits, react-i18next re-renders every subscriber, the screen
 * re-renders, and with live queries underneath the cycle never closed --
 * "Maximum update depth exceeded", and the operator screen died before the lot
 * picker appeared.
 *
 * Agent B's discriminating test is what pinned it: starting the app in English
 * crashed, starting it in Urdu worked, because the guard short-circuited and
 * the call never fired. That also explains why /operator/demo looked clean --
 * it has no queries, so nothing re-rendered and the cycle never closed.
 *
 * The demo runs SKUs (English) then the operator screen, which is exactly the
 * crashing order. Starting in Urdu would have hidden it.
 */
function setLanguage(lng: 'en' | 'ur') {
  return () => {
    if (i18n.language !== lng) void i18n.changeLanguage(lng)
    // Loaders must return something; null is "nothing to load".
    return null
  }
}
const router = createBrowserRouter([
  // The landing screen. Scaffold deliverable 4 replaces this with a
  // role-based post-login redirect; until then it is how the system is walked.
  {
    path: '/',
    element: (
      <Shell>
        <Home />
      </Shell>
    ),
    loader: setLanguage('en'),
  },
  { path: '/dev/components', element: <DevComponents />, loader: setLanguage('en') },
  { path: '/operator/demo', element: <OperatorDemo />, loader: setLanguage('ur') },
  { path: '/operator/pickling', element: <OperatorPickling />, loader: setLanguage('ur') },
  {
    path: '/office/skus',
    element: (
      <Shell>
        <PipeSkuPage />
      </Shell>
    ),
    loader: setLanguage('en'),
  },
  // M08. Office/supervisor surface; the role shells that will own it land with
  // scaffold deliverable 4.
  {
    path: '/lots',
    element: (
      <Shell>
        <LotsPage />
      </Shell>
    ),
    loader: setLanguage('en'),
  },
  // Screen 01 in the design. Same component as /lots -- LotsPage already puts
  // the browser and the genealogy tree side by side, so one screen answers both
  // "where is every kilogram" and "where did THIS bundle come from". Two routes
  // rather than one because the nav asks two different questions, and a clerk
  // arriving from "Traceability" should not have to notice they are on a page
  // labelled Stock.
  {
    path: '/traceability',
    element: (
      <Shell>
        <LotsPage />
      </Shell>
    ),
    loader: setLanguage('en'),
  },
  // M14. Supervisor surface, tablet density.
  {
    path: '/approvals',
    element: (
      <Shell>
        <ApprovalsPage />
      </Shell>
    ),
    loader: setLanguage('en'),
  },
  // Designed, not built. These render what the screen will be and which module
  // has to land first -- never sample numbers. See not-built.tsx for why.
  {
    path: '/office/goods-in',
    element: (
      <Shell>
        <GoodsInNotBuilt />
      </Shell>
    ),
    loader: setLanguage('en'),
  },
  {
    path: '/dashboard',
    element: (
      <Shell>
        <DashboardNotBuilt />
      </Shell>
    ),
    loader: setLanguage('en'),
  },
])

export function AppRouter() {
  return <RouterProvider router={router} />
}
