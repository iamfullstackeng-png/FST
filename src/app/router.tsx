import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'

import { AppShell } from '@/app/app-shell'
import { DevComponents } from '@/app/dev-components'
import { Login } from '@/app/login'
import { RouteError } from '@/app/route-error'
import { GoodsInPage } from '@/features/receipt/GoodsInPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { OwnerDashboard } from '@/features/dashboard/OwnerDashboard'
import { OperatorDemo } from '@/app/operator-demo'
import { OperatorStage } from '@/app/operator-stage'
import { StageLive } from '@/app/stage-live'
import { PipeSkuPage } from '@/features/master-data/PipeSkuPage'
import { ApprovalsPage } from '@/features/approvals'
import { LotsPage } from '@/features/lots'
import { i18n } from '@/shared/i18n'

/**
 * Routing. SYSTEM_DESIGN §9 — `app/` owns routing, providers and layout shells.
 *
 * TWO SHAPES OF SCREEN, and the difference is physical:
 *
 *   AppShell     a laptop or a carried tablet. Sidebar, navigation, a way out.
 *   bare         a wall tablet bolted to a machine. §8: "No back button, no
 *                menu, no navigation." Never wrapped.
 *
 * The production routes are ordered the way steel moves, which is the order the
 * sidebar renders them in and the order the stages are numbered on the machines.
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
 * the call never fired.
 */
function setLanguage(lng: 'en' | 'ur') {
  return () => {
    if (i18n.language !== lng) void i18n.changeLanguage(lng)
    // Loaders must return something; null is "nothing to load".
    return null
  }
}

/** Everything the office and supervisor see sits inside the shell. */
function shell(element: React.ReactNode) {
  return <AppShell>{element}</AppShell>
}

const router = createBrowserRouter([
  // One door. The shell bounces anyone without a session here, so an expired
  // token can never render as a plant with nothing in it.
  { path: '/login', element: <Login />, loader: setLanguage('en'), errorElement: <RouteError /> },

  // Stock is the home screen: "what have we got, and where is it" is the
  // question someone opening an ERP actually has.
  { path: '/', element: <Navigate to="/stock" replace /> },

  // --- The line, in order -------------------------------------------------
  {
    path: '/production/goods-in',
    element: shell(<GoodsInPage />),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  {
    path: '/production/hr-cutter',
    element: shell(
      <StageLive
        process="hr_cutter"
        slug="hr-cutter"
        titleKey="stage.hrCutterTitle"
        purposeKey="stage.hrCutterPurpose"
      />
    ),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  {
    path: '/production/pickling',
    element: shell(
      <StageLive
        process="pickling"
        slug="pickling"
        titleKey="nav.stagePickling"
        purposeKey="stage.picklingPurpose"
      />
    ),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  {
    path: '/production/rolling',
    element: shell(
      <StageLive
        process="rolling"
        slug="rolling"
        titleKey="stage.rollingTitle"
        purposeKey="stage.rollingPurpose"
      />
    ),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  {
    path: '/production/slitting',
    element: shell(
      <StageLive
        process="slitting"
        slug="slitting"
        titleKey="stage.slittingTitle"
        purposeKey="stage.slittingPurpose"
      />
    ),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  {
    path: '/production/pipe-mill',
    element: shell(
      <StageLive
        process="pipe_mill"
        slug="pipe-mill"
        titleKey="stage.pipeMillTitle"
        purposeKey="stage.pipeMillPurpose"
      />
    ),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },

  // --- Inventory ----------------------------------------------------------
  {
    path: '/stock',
    element: shell(<LotsPage />),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  // Same component, different question. LotsPage already puts the browser and
  // the genealogy side by side, so one screen answers both "where is every
  // kilogram" and "where did THIS bundle come from" -- but a clerk arriving
  // from Traceability should not have to notice they are on a page called Stock.
  {
    path: '/traceability',
    element: shell(<LotsPage />),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },

  // --- Supervision and master data ----------------------------------------
  {
    path: '/approvals',
    element: shell(<ApprovalsPage />),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  {
    path: '/catalogue',
    element: shell(<PipeSkuPage />),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },

  // --- Insight ------------------------------------------------------------
  {
    path: '/reports',
    element: shell(<ReportsPage />),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },
  {
    path: '/dashboard',
    element: shell(<OwnerDashboard />),
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },

  // --- Bare: the wall tablet ----------------------------------------------
  // Not wrapped, deliberately. §8 gives the operator no navigation at all.
  // One route for every stage. `:process` is the kebab-case slug; the screen
  // resolves it to a config, and a slug with no config says so in prose.
  {
    path: '/operator/:process',
    element: <OperatorStage />,
    loader: setLanguage('ur'),
    errorElement: <RouteError />,
  },
  {
    path: '/operator/demo',
    element: <OperatorDemo />,
    loader: setLanguage('ur'),
    errorElement: <RouteError />,
  },

  // --- Development --------------------------------------------------------
  {
    path: '/dev/components',
    element: <DevComponents />,
    loader: setLanguage('en'),
    errorElement: <RouteError />,
  },

  // Old paths from before the shell landed. Kept as redirects rather than left
  // to 404: bookmarks and the demo run sheet both point at some of them.
  { path: '/lots', element: <Navigate to="/stock" replace /> },
  { path: '/office/skus', element: <Navigate to="/catalogue" replace /> },
  { path: '/office/goods-in', element: <Navigate to="/production/goods-in" replace /> },

  // Anything else. A wrong URL is not an empty screen.
  { path: '*', element: <Navigate to="/stock" replace /> },
])

export function AppRouter() {
  return <RouterProvider router={router} />
}
