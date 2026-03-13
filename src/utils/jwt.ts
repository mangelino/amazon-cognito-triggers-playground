export interface DecodedJWT {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
}

export function decodeJWT(token: string): DecodedJWT | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const header = JSON.parse(atob(parts[0]));
    const payload = JSON.parse(atob(parts[1]));
    const signature = parts[2];

    return { header, payload, signature };
  } catch {
    return null;
  }
}

export function extractTokensFromResult(data: unknown): {
  accessToken?: string;
  idToken?: string;
  refreshToken?: string;
} | null {
  if (!data || typeof data !== "object") return null;

  const result = data as Record<string, unknown>;
  const authResult = result.authenticationResult as Record<string, string> | undefined;

  if (!authResult) return null;

  // Extract full tokens (they were truncated in the response for display)
  // Actually, we need to update the API to return full tokens
  return {
    accessToken: authResult.accessToken,
    idToken: authResult.idToken,
    refreshToken: authResult.refreshToken,
  };
}
