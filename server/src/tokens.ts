export const hashToken = (token: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));

/** 43 characters that nobody can guess. */
export const newToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  .replaceAll('+', '-').replaceAll('/', '_').replace('=', '');
