// Shared visual styling tokens for Sites A–E and All Sites view
export const ALL_SITES = ['Site A', 'Site B', 'Site C', 'Site D', 'Site E'];

export function getSitePageBgClass(siteOrAll) {
  if (siteOrAll === 'Site A') return 'bg-[#FFF1F5] dark:bg-[#200811]';
  if (siteOrAll === 'Site B') return 'bg-[#FDF4FF] dark:bg-[#190B24]';
  if (siteOrAll === 'Site C') return 'bg-[#ECFDF5] dark:bg-[#061D15]';
  if (siteOrAll === 'Site D') return 'bg-[#ECFEFF] dark:bg-[#061E26]';
  if (siteOrAll === 'Site E') return 'bg-[#FFFBEB] dark:bg-[#211505]';
  return 'bg-[#EFF6FF] dark:bg-[#08142B]';
}

export function getSiteHeaderClass(siteOrAll) {
  if (siteOrAll === 'Site A') return 'bg-[#FFEBF0]/95 dark:bg-[#2A0A16]/95 border-b-2 border-[#AB274F]/60 dark:border-[#AB274F]/55';
  if (siteOrAll === 'Site B') return 'bg-[#FAF0FF]/95 dark:bg-[#220E30]/95 border-b-2 border-[#B44BC2]/60 dark:border-[#B44BC2]/50';
  if (siteOrAll === 'Site C') return 'bg-[#E6FBF1]/95 dark:bg-[#09291E]/95 border-b-2 border-[#059669]/60 dark:border-[#10B981]/50';
  if (siteOrAll === 'Site D') return 'bg-[#E6FAFF]/95 dark:bg-[#082630]/95 border-b-2 border-[#0891B2]/60 dark:border-[#22D3EE]/50';
  if (siteOrAll === 'Site E') return 'bg-[#FEF3C7]/95 dark:bg-[#291B07]/95 border-b-2 border-[#D97706]/60 dark:border-[#F59E0B]/50';
  return 'bg-[#EBF3FF]/95 dark:bg-[#0C1C3A]/95 border-b-2 border-[#2563EB]/60 dark:border-[#3B82F6]/50';
}

export function getSitePillActiveClass(siteOrAll) {
  if (siteOrAll === 'Site A') return 'bg-[#AB274F] text-white shadow-xs';
  if (siteOrAll === 'Site B') return 'bg-[#B44BC2] text-white shadow-xs';
  if (siteOrAll === 'Site C') return 'bg-[#059669] text-white shadow-xs';
  if (siteOrAll === 'Site D') return 'bg-[#0891B2] text-white shadow-xs';
  if (siteOrAll === 'Site E') return 'bg-[#D97706] text-white shadow-xs';
  return 'bg-[#2563EB] text-white shadow-xs';
}

export function getSiteHeaderBadgeClass(siteOrAll) {
  if (siteOrAll === 'Site A') return 'bg-[#AB274F] border-[#8A1C3E]';
  if (siteOrAll === 'Site B') return 'bg-[#B44BC2] border-[#9636A3]';
  if (siteOrAll === 'Site C') return 'bg-[#059669] border-[#047857]';
  if (siteOrAll === 'Site D') return 'bg-[#0891B2] border-[#0E7490]';
  if (siteOrAll === 'Site E') return 'bg-[#D97706] border-[#B45309]';
  return 'bg-[#2563EB] border-[#1D4ED8]';
}

export function getSiteInlineBadgeClass(siteName) {
  if (siteName === 'Site B') return 'bg-[#B44BC2]/12 text-[#9636A3] dark:text-[#DC84E8] border-[#B44BC2]/30';
  if (siteName === 'Site C') return 'bg-[#059669]/12 text-[#047857] dark:text-[#34D399] border-[#059669]/30';
  if (siteName === 'Site D') return 'bg-[#0891B2]/12 text-[#0E7490] dark:text-[#22D3EE] border-[#0891B2]/30';
  if (siteName === 'Site E') return 'bg-[#D97706]/12 text-[#B45309] dark:text-[#FBBF24] border-[#D97706]/30';
  return 'bg-[#AB274F]/12 text-[#8A1C3E] dark:text-[#FF7AA2] border-[#AB274F]/30';
}

export function getSiteTableHeaderGradient(siteOrAll) {
  if (siteOrAll === 'Site A') return 'from-[#8A1C3E] to-[#AB274F]';
  if (siteOrAll === 'Site B') return 'from-[#9636A3] to-[#C026D3]';
  if (siteOrAll === 'Site C') return 'from-[#047857] to-[#0D9488]';
  if (siteOrAll === 'Site D') return 'from-[#0E7490] to-[#0891B2]';
  if (siteOrAll === 'Site E') return 'from-[#B45309] to-[#D97706]';
  return 'from-[#1D4ED8] to-[#2563EB]';
}
