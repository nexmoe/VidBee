import { fanslyAdapter } from "@vidbee/browser-capture/fansly-profile";
import { OnlyFansProfiles, type SavedProfileRecovery } from "./onlyfans-profile.js";
export { fanslyAdapter, fanslyItems, fanslyMediaUrl } from "@vidbee/browser-capture/fansly-profile";
export class FanslyProfiles extends OnlyFansProfiles {
  constructor(storageDir: string, defaultDownloadDir: () => string, recovery?: SavedProfileRecovery) { super(storageDir, defaultDownloadDir, fanslyAdapter, recovery); }
}
