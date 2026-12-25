// src/utils/teamOrder.js
// Natural order-wise Duty Team sorting (Team 1, Team 2, Team 3, ...)
// and site-specific default Duty Team resolution (Site A -> Team 1, Site B -> Team 2).

export function extractTeamOrderNumber(teamOrName) {
  if (!teamOrName) return null;
  const name = typeof teamOrName === 'string' ? teamOrName : (teamOrName.name || teamOrName.team_name || teamOrName.team || '');
  const id = typeof teamOrName === 'string' ? '' : (teamOrName.id || '');
  const nameMatch = String(name).match(/\bteam\s*(\d+)\b/i) || String(name).match(/^\s*(\d+)\s*$/);
  if (nameMatch) return parseInt(nameMatch[1], 10);
  const idMatch = String(id).match(/^team[-_]?(\d+)$/i);
  if (idMatch) return parseInt(idMatch[1], 10);
  const anyNum = String(name).match(/(\d+)/);
  return anyNum ? parseInt(anyNum[1], 10) : null;
}

export function compareTeamEntries(a, b) {
  const numA = extractTeamOrderNumber(a);
  const numB = extractTeamOrderNumber(b);
  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;
  const nameA = typeof a === 'string' ? a : String(a?.name || a?.team_name || a?.team || '');
  const nameB = typeof b === 'string' ? b : String(b?.name || b?.team_name || b?.team || '');
  return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
}

export function sortTeamsInOrder(teams = []) {
  if (!Array.isArray(teams)) return [];
  return [...teams].sort(compareTeamEntries);
}

export function resolveDefaultTeamForSite(teams = [], location = 'Site A') {
  const ordered = sortTeamsInOrder(teams);
  const locNorm = String(location || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const isSiteB = locNorm === 'SITEB' || locNorm === 'LOCATIONB' || locNorm === 'LOCB' || locNorm === '2';
  const isSiteC = locNorm === 'SITEC' || locNorm === 'LOCATIONC' || locNorm === 'LOCC' || locNorm === '3';
  const isSiteD = locNorm === 'SITED' || locNorm === 'LOCATIOND' || locNorm === 'LOCD' || locNorm === '4';
  const targetNum = isSiteB ? 2 : (isSiteC ? 3 : (isSiteD ? 4 : 1));

  const isTargetMatch = (t) => extractTeamOrderNumber(t) === targetNum;

  const activeTarget = ordered.find(t => t && t.is_active !== false && isTargetMatch(t));
  if (activeTarget) return activeTarget;

  const firstActive = ordered.find(t => t && t.is_active !== false);
  if (firstActive) return firstActive;

  const anyTarget = ordered.find(t => t && isTargetMatch(t));
  if (anyTarget) return anyTarget;

  return ordered[0] || {
    id: `team-${targetNum}`,
    name: `Team ${targetNum}`,
    members: targetNum === 2 ? 'Murugan & Tamil' : 'Saravanan & Muthuraj',
    is_active: true
  };
}
