// Shared visual styling tokens for Sites A–E, UNIQUE, and All Sites view
export const ALL_SITES = ['Site A', 'Site B', 'Site C', 'Site D', 'Site E', 'UNIQUE'];

function isUniqueSiteName(val) {
  return val === 'UNIQUE' || val === 'Site UNIQUE';
}

export function getSitePageBgClass() {
  return 'bg-[#EAECEF] dark:bg-[#14161A] fg-glass-canvas';
}

export function getSiteHeaderClass(siteOrAll) {
  if (siteOrAll === 'Site A') return 'bg-[#EAECEF]/72 dark:bg-[#1C1F26]/68 backdrop-blur-md border-b-2 border-[#2563EB]/60 dark:border-[#3B82F6]/50';
  if (siteOrAll === 'Site B') return 'bg-[#EAECEF]/72 dark:bg-[#1C1F26]/68 backdrop-blur-md border-b-2 border-[#B44BC2]/60 dark:border-[#B44BC2]/50';
  if (siteOrAll === 'Site C') return 'bg-[#EAECEF]/72 dark:bg-[#1C1F26]/68 backdrop-blur-md border-b-2 border-[#059669]/60 dark:border-[#10B981]/50';
  if (siteOrAll === 'Site D') return 'bg-[#EAECEF]/72 dark:bg-[#1C1F26]/68 backdrop-blur-md border-b-2 border-[#0891B2]/60 dark:border-[#22D3EE]/50';
  if (siteOrAll === 'Site E') return 'bg-[#EAECEF]/72 dark:bg-[#1C1F26]/68 backdrop-blur-md border-b-2 border-[#D97706]/60 dark:border-[#F59E0B]/50';
  if (isUniqueSiteName(siteOrAll)) return 'bg-[#EAECEF]/72 dark:bg-[#1C1F26]/68 backdrop-blur-md border-b-2 border-[#f7d9c4] dark:border-[#f7d9c4]/85';
  return 'bg-[#EAECEF]/72 dark:bg-[#1C1F26]/68 backdrop-blur-md border-b-2 border-[#AB274F]/60 dark:border-[#AB274F]/55';
}

export function getSitePillActiveClass(siteOrAll) {
  if (siteOrAll === 'Site A') return 'bg-[#2563EB] text-white shadow-xs';
  if (siteOrAll === 'Site B') return 'bg-[#B44BC2] text-white shadow-xs';
  if (siteOrAll === 'Site C') return 'bg-[#059669] text-white shadow-xs';
  if (siteOrAll === 'Site D') return 'bg-[#0891B2] text-white shadow-xs';
  if (siteOrAll === 'Site E') return 'bg-[#D97706] text-white shadow-xs';
  if (isUniqueSiteName(siteOrAll)) return 'bg-[#f7d9c4] text-[#431407] border border-[#e3b596] shadow-xs';
  return 'bg-[#AB274F] text-white shadow-xs';
}

export function getSiteHeaderBadgeClass(siteOrAll) {
  if (siteOrAll === 'Site A') return 'bg-[#2563EB] border-[#1D4ED8]';
  if (siteOrAll === 'Site B') return 'bg-[#B44BC2] border-[#9636A3]';
  if (siteOrAll === 'Site C') return 'bg-[#059669] border-[#047857]';
  if (siteOrAll === 'Site D') return 'bg-[#0891B2] border-[#0E7490]';
  if (siteOrAll === 'Site E') return 'bg-[#D97706] border-[#B45309]';
  if (isUniqueSiteName(siteOrAll)) return 'bg-[#f7d9c4] !text-[#431407] border-[#e3b596]';
  return 'bg-[#AB274F] border-[#8A1C3E]';
}

export function getSiteInlineBadgeClass(siteName) {
  if (siteName === 'Site B') return 'bg-[#B44BC2]/12 text-[#9636A3] dark:text-[#DC84E8] border-[#B44BC2]/30';
  if (siteName === 'Site C') return 'bg-[#059669]/12 text-[#047857] dark:text-[#34D399] border-[#059669]/30';
  if (siteName === 'Site D') return 'bg-[#0891B2]/12 text-[#0E7490] dark:text-[#22D3EE] border-[#0891B2]/30';
  if (siteName === 'Site E') return 'bg-[#D97706]/12 text-[#B45309] dark:text-[#FBBF24] border-[#D97706]/30';
  if (isUniqueSiteName(siteName)) return 'bg-[#f7d9c4]/65 dark:bg-[#f7d9c4]/20 text-[#7C2D12] dark:text-[#f7d9c4] border-[#e6bda1] dark:border-[#f7d9c4]/50';
  return 'bg-[#2563EB]/12 text-[#1D4ED8] dark:text-[#60A5FA] border-[#2563EB]/30';
}

export function getSiteTableHeaderGradient(siteOrAll) {
  if (siteOrAll === 'Site A') return 'from-[#1D4ED8] to-[#2563EB]';
  if (siteOrAll === 'Site B') return 'from-[#9636A3] to-[#C026D3]';
  if (siteOrAll === 'Site C') return 'from-[#047857] to-[#0D9488]';
  if (siteOrAll === 'Site D') return 'from-[#0E7490] to-[#0891B2]';
  if (siteOrAll === 'Site E') return 'from-[#B45309] to-[#D97706]';
  if (isUniqueSiteName(siteOrAll)) return 'from-[#f7d9c4] to-[#efc5a8] !text-[#431407]';
  return 'from-[#8A1C3E] to-[#AB274F]';
}

export const SITE_SCOPE_STORAGE_KEY = 'fleetgate_selected_site_scope_v1';

export function normalizeSiteScopeValue(val, normalizeConcreteSite = null) {
  if (val === null || val === undefined) return '';
  const trimmed = String(val).trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (upper === 'ALL' || upper === 'ALLSITES') return 'ALL';
  if (typeof normalizeConcreteSite === 'function') return normalizeConcreteSite(trimmed);
  if (upper === 'SITEA' || upper === '1') return 'Site A';
  if (upper === 'SITEB' || upper === '2') return 'Site B';
  if (upper === 'SITEC' || upper === '3') return 'Site C';
  if (upper === 'SITED' || upper === '4') return 'Site D';
  if (upper === 'SITEE' || upper === '5') return 'Site E';
  if (upper === 'SITEUNIQUE' || upper === 'UNIQUE') return 'UNIQUE';
  return trimmed;
}

export function readPersistedSiteScope(storage, fallback = 'ALL', normalizeConcreteSite = null) {
  try {
    const raw = storage?.getItem?.(SITE_SCOPE_STORAGE_KEY);
    const norm = normalizeSiteScopeValue(raw, normalizeConcreteSite);
    return norm || fallback;
  } catch {
    return fallback;
  }
}

export function persistSiteScope(storage, nextScope, normalizeConcreteSite = null) {
  const norm = normalizeSiteScopeValue(nextScope, normalizeConcreteSite);
  if (!norm) return '';
  try {
    storage?.setItem?.(SITE_SCOPE_STORAGE_KEY, norm);
  } catch {}
  return norm;
}
