/** Category names live in three i18n namespaces, by the platform that owns them. */
export const categoryLabelKey = (platform: string | undefined, key: string): string => {
  if (key === 'reels') {
    return 'instagramProfile.categories.reels'
  }
  if (
    platform === 'facebook' ||
    platform === 'vsco' ||
    ((platform === 'linkedin' || platform === 'vk') && key === 'photos')
  ) {
    return `profileCollections.${key}`
  }
  return `socialMedia.categories.${key}`
}
