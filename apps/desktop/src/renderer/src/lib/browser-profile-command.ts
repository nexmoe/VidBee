import { fanslyProfile } from '@vidbee/downloader-core/fansly-profile'
import type { OnlyFansCommand, OnlyFansDownload } from '@vidbee/downloader-core/onlyfans-profile'
import { FanslyCommandSchema } from '@vidbee/downloader-core-legacy/fansly-profile'
import { ipcServices } from './ipc'

export const browserProfileCommand = (input: OnlyFansCommand) =>
  fanslyProfile(input.url)
    ? ipcServices.download.fanslyProfileCommand(FanslyCommandSchema.parse(input))
    : ipcServices.download.onlyFansProfileCommand(input)

export const browserProfileDownload = (input: OnlyFansDownload) =>
  fanslyProfile(input.url)
    ? ipcServices.download.downloadFanslyProfile(input)
    : ipcServices.download.downloadOnlyFansProfile(input)
