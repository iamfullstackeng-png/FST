import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { Toaster } from 'sonner'

import '@/shared/i18n'

/**
 * App-wide providers. SYSTEM_DESIGN §9 — `app/` holds routing, providers and
 * layout shells.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  // Created in state, not at module scope: a module-level client is shared
  // across tests and leaks cache between them.
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Master data changes rarely and the shop floor has poor signal.
            // Refetching on every window focus would spend bandwidth the
            // tablet does not have. SYSTEM_DESIGN §7.
            refetchOnWindowFocus: false,
            staleTime: 60_000,
            retry: 2,
          },
        },
      })
  )

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {/* DP-01 replaced the deprecated shadcn toast with sonner. Bottom-centre
          so a toast never covers the operator's derived readout or save button,
          which sit at the top and bottom of the §8 layout respectively. */}
      <Toaster position="bottom-center" richColors closeButton />
    </QueryClientProvider>
  )
}
