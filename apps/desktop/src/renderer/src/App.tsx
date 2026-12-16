import { RemoteImageProvider } from '@renderer/components/ui/remote-image'
import { TitleBar } from '@renderer/components/ui/title-bar'
import { Matches, RouterContextProvider, useLocation } from '@tanstack/react-router'
import { ShapeProvider } from '@vidbee/ui/lib/shape-context'
import { ThemeProvider } from 'next-themes'
import { type ComponentType, type PropsWithChildren, useEffect } from 'react'
import { ErrorBoundary } from './components/error/ErrorBoundary'
import { KernelPreparationScreen } from './components/kernel/KernelPreparationScreen'
import { desktopRouter } from './router'
import { useYtDlpKernelStatus } from './store/ytdlp-kernel'

// next-themes 0.4.6 declares PropsWithChildren via an interface extension that
// TypeScript 7 currently narrows incorrectly at JSX call sites. Preserve the
// runtime component while restoring its documented children contract locally.
const ThemeProviderWithChildren = ThemeProvider as ComponentType<
  PropsWithChildren<Parameters<typeof ThemeProvider>[0]>
>

function DesktopRoutes() {
  // The router publishes the same router object to Matches on each transition.
  // Rendering Matches on URL changes lets React drain those queued updates
  // without remounting the router, changing history or resetting the layout.
  useLocation({ select: (location) => location.href })
  return <Matches />
}

/**
 * Keep download features unmounted until the managed kernel is usable.
 */
function KernelGate() {
  const platform = window.electron.process.platform
  const { retry, status } = useYtDlpKernelStatus()

  useEffect(() => {
    window.api?.send('app:renderer-ready')
  }, [])

  if (!status.ready) {
    return (
      <div className="flex h-screen flex-col bg-background">
        <TitleBar platform={platform} />
        <KernelPreparationScreen onRetry={retry} status={status} />
      </div>
    )
  }

  return (
    <RouterContextProvider context={{ platform }} router={desktopRouter}>
      <DesktopRoutes />
    </RouterContextProvider>
  )
}

/**
 * Provide global renderer boundaries and theme state.
 */
function App() {
  return (
    <ErrorBoundary>
      <ThemeProviderWithChildren attribute="class" defaultTheme="system" enableSystem>
        <ShapeProvider defaultShape="rounded">
          <RemoteImageProvider>
            <KernelGate />
          </RemoteImageProvider>
        </ShapeProvider>
      </ThemeProviderWithChildren>
    </ErrorBoundary>
  )
}

export default App
