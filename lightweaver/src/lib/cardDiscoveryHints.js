// resetWifi (LightweaverStorage.cpp) uses the last four digits of a
// hardware ID. A name is only a route to try, never proof of identity.
export function cardNameFromId(cardId = '') {
  return typeof cardId === 'string' && /^lw-[a-f\d]{12}$/.test(cardId) ? `lightweaver-${cardId.slice(-4)}.local` : '';
}

// Use the same set of routes for polling a tab, queuing an early press
// and offering a verified first-visit choice. Only the record's actual
// address fields are ever passed on as remembered addresses.
export function cardTabHosts(record) {
  return [...new Set([record.address, record.host, record.hostname, ...(record.lookupHosts || [])].filter(Boolean))];
}
