// A refresh can retain fields from the previous account while loading.
export function projectAccountLabel(session) {
  if (session?.status !== 'authenticated') return '';
  const email = session.email?.trim();
  const name = session.displayName?.trim();
  const username = session.username?.trim();
  if (email) return email;
  if (!name || !username || name.includes('@') || name.toLowerCase() === username.toLowerCase()) {
    return name || username || '';
  }
  return `${name} · ${username.includes('@') ? username : '@' + username}`;
}
