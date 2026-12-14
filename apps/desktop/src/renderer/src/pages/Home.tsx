import { DownloadDialog } from '../components/download/DownloadDialog'
import { FollowAuthorNotice } from '../components/download/FollowAuthorNotice'
import { UnifiedDownloadHistory } from '../components/download/UnifiedDownloadHistory'
import { UpdateOutdatedNotice } from '../components/update/UpdateOutdatedNotice'
import { UpdateRestartNotice } from '../components/update/UpdateRestartNotice'

interface HomeProps {
  appVersion: string
  onOpenAbout: () => void
  onOpenSettings?: () => void
  onOpenCookiesSettings?: () => void
}

/** Render the desktop homepage and its download library. */
export function Home({
  appVersion,
  onOpenAbout,
  onOpenSettings,
  onOpenCookiesSettings
}: HomeProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <UnifiedDownloadHistory
          onOpenCookiesSettings={onOpenCookiesSettings}
          onOpenSettings={onOpenSettings}
          topContent={
            <>
              <UpdateOutdatedNotice currentVersion={appVersion} onOpenAbout={onOpenAbout} />
              <DownloadDialog />
              <FollowAuthorNotice />
            </>
          }
        />
      </div>
      <UpdateRestartNotice />
    </div>
  )
}
