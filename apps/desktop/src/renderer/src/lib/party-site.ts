const brands: Record<string, string> = {
  instagram: 'Instagram',
  x: 'X',
  tiktok: 'TikTok',
  threads: 'Threads',
  snapchat: 'Snapchat',
  linkedin: 'LinkedIn',
  vsco: 'VSCO',
  pinterest: 'Pinterest',
  facebook: 'Facebook',
  redgifs: 'RedGIFs',
  youtube: 'YouTube',
  vk: 'VK',
  onlyfans: 'OnlyFans',
  fansly: 'Fansly'
}

export const partySite = (site: string) => (Object.hasOwn(brands, site) ? brands[site] : site)
