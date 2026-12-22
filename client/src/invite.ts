/** Room code from an invite link (`?code=ABCD`), or null. */
export function inviteCode(): string | null {
  const code = (new URLSearchParams(location.search).get('code') ?? '').toUpperCase();
  return /^[A-Z]{4}$/.test(code) ? code : null;
}

/** Drop the code from the address bar once it's been used or dismissed. */
export function clearInvite(): void {
  if (location.search) history.replaceState(null, '', location.pathname);
}
