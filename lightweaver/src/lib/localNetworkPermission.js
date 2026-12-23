// A query only reads the setting. The browser asks on the first local GET.
// The status object stays live while the native permission question is open.
export async function localNetworkPermission(permissions = globalThis.navigator?.permissions) {
  if (!permissions?.query) return null;
  for (const name of ['local-network-access', 'local-network']) {
    try {
      const permission = await permissions.query({ name });
      if (['granted', 'prompt', 'denied'].includes(permission?.state)) return permission;
    } catch { /* try the other name */ }
  }
  return null;
}

export async function localNetworkAnswer(permissions) {
  return (await localNetworkPermission(permissions))?.state || 'unknown';
}
