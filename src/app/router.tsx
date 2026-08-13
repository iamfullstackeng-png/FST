import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom'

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
import { MasterDataScreen, supplierConfig } from '@/features/master-data'
import { ApprovalsPage } from '@/features/approvals'
import { LotsPage } from '@/features/lots'
import { InventoryPage } from '@/features/inventory'
import { CoilJourneyPage } from '@/features/coil-history'
import { StandardsPage } from '@/features/standards'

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
 * LANGUAGE IS NO LONGER A PROPERTY OF THE ROUTE.
 *
 * This file used to carry a `setLanguage` loader on every route: English for the
 * office, Urdu for the shop floor, per SYSTEM_DESIGN §8 principle 4. The plant
 * owner asked for English everywhere with a toggle, and a per-route loader
 * cannot deliver that -- it re-asserted the route's language on every
 * navigation, so a tablet switched to Urdu snapped back to English the moment
 * the operator picked a lot. The toggle would have looked broken.
 *
 * So the language is now owned by ONE place: `shared/i18n`, which reads the
 * operator's last choice from localStorage and falls back to English. Routes no
 * longer have an opinion, and `LanguageSwitcher` is on every screen -- office
 * sidebar and wall tablet alike.
 */

/** Everything the office and supervisor see sits inside the shell. */
function shell(element: React.ReactNode) {
  return <AppShell>{element}</AppShell>
}

/**
 * EVERY ROUTE GETS THE ERROR BOUNDARY, AND NOT BY BEING REMEMBERED.
 *
 * A render throw with no `errorElement` puts React Router's development error
 * page on the screen — which on a wall tablet bolted to a pickling line is a
 * stack trace an operator cannot read, in a language they do not speak, with no
 * way back. It happened: `calc.widthSplit` refuses to widen a coil, an operator
 * typed a weight into the width field, and the throw escaped a `useMemo`.
 *
 * That specific bug is fixed at source in derive.ts. This is the guard for the
 * next one, so it is applied by construction rather than repeated on each entry:
 * a route added tomorrow cannot be added without it. Spread last, so a route that
 * wants its own boundary still overrides this one.
 */
const routes: RouteObject[] = [
  // One door. The shell bounces anyone without a session here, so an expired
  // token can never render as a plant with nothing in it.
  { path: '/login', element: <Login /> },

  // Stock is the home screen: "what have we got, and where is it" is the
  // question someone opening an ERP actually has.
  { path: '/', element: <Navigate to="/stock" replace /> },

  // --- The line, in order -------------------------------------------------
  {
    path: '/production/goods-in',
    element: shell(<GoodsInPage />),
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
  },

  // --- Inventory ----------------------------------------------------------
  { path: '/stock', element: shell(<LotsPage />) },
  // Same component, different question. LotsPage already puts the browser and
  // the genealogy side by side, so one screen answers both "where is every
  // kilogram" and "where did THIS bundle come from" -- but a clerk arriving
  // from Traceability should not have to notice they are on a page called Stock.
  { path: '/traceability', element: shell(<LotsPage />) },
  // Item 7. Finished goods, which is a different question from /stock: that one
  // is every lot of every type by where it stands, this one is product, pieces
  // and metres, and which coil each bundle came off.
  { path: '/inventory', element: shell(<InventoryPage />) },
  // Item 8. One coil, receipt to pipe. Reached in one click from any coil in the
  // lots browser and from any bundle in finished stock — a screen this direct
  // should never be more than a click from the thing it is about.
  { path: '/traceability/coil/:lotId', element: shell(<CoilJourneyPage />) },

  // --- Supervision and master data ----------------------------------------
  { path: '/approvals', element: shell(<ApprovalsPage />) },
  { path: '/catalogue', element: shell(<PipeSkuPage />) },
  // M05's first entity. The screen is the generic engine; `supplierConfig` is
  // the whole of what makes it suppliers.
  {
    path: '/master-data/suppliers',
    element: shell(<MasterDataScreen config={supplierConfig} />),
  },
  // Item 9. The numbers the plant runs on, editable without a developer.
  { path: '/master-data/standards', element: shell(<StandardsPage />) },

  // --- Insight ------------------------------------------------------------
  { path: '/reports', element: shell(<ReportsPage />) },
  { path: '/dashboard', element: shell(<OwnerDashboard />) },

  // --- Bare: the wall tablet ----------------------------------------------
  // Not wrapped, deliberately. §8 gives the operator no navigation at all.
  // One route for every stage. `:process` is the kebab-case slug; the screen
  // resolves it to a config, and a slug with no config says so in prose.
  { path: '/operator/:process', element: <OperatorStage /> },
  { path: '/operator/demo', element: <OperatorDemo /> },

  // --- Development --------------------------------------------------------
  { path: '/dev/components', element: <DevComponents /> },

  // Old paths from before the shell landed. Kept as redirects rather than left
  // to 404: bookmarks and the demo run sheet both point at some of them.
  { path: '/lots', element: <Navigate to="/stock" replace /> },
  { path: '/office/skus', element: <Navigate to="/catalogue" replace /> },
  { path: '/office/goods-in', element: <Navigate to="/production/goods-in" replace /> },

  // Anything else. A wrong URL is not an empty screen.
  { path: '*', element: <Navigate to="/stock" replace /> },
]

const router = createBrowserRouter(
  routes.map((route) => ({ errorElement: <RouteError />, ...route }))
)

export function AppRouter() {
  return <RouterProvider router={router} />
}
