const BASE = "/api";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
  return data as T;
}

export interface DeploymentStatus {
  status: "idle" | "deploying" | "deployed" | "tearing-down" | "error";
  region: string;
  userPoolId?: string;
  userPoolClientId?: string;
  lambdaFunctions: string[];
  logs: string[];
  error?: string;
}

export interface UserInfo {
  username: string;
  status: string;
  enabled: boolean;
  created: string;
  attributes: Record<string, string>;
}

export const api = {
  setCredentials(creds: { accessKeyId?: string; secretAccessKey?: string; sessionToken?: string; region: string; useDefaultChain?: boolean }) {
    return request("/credentials", { method: "POST", body: JSON.stringify(creds) });
  },

  getStatus() {
    return request<DeploymentStatus>("/status");
  },

  discover() {
    return request<{ found: boolean; userPoolId?: string; lambdaFunctions?: string[] }>("/discover", {
      method: "POST",
    });
  },

  deploy(triggers: string[], lambdaVersion?: "V1_0" | "V2_0" | "V3_0") {
    return request("/deploy", { method: "POST", body: JSON.stringify({ triggers, lambdaVersion }) });
  },

  teardown() {
    return request("/teardown", { method: "POST" });
  },

  updateTriggerCode(triggerKey: string, code: string) {
    return request(`/triggers/${triggerKey}/code`, {
      method: "PUT",
      body: JSON.stringify({ code }),
    });
  },

  signUp(email: string, password: string, name?: string) {
    return request<{ userConfirmed: boolean; userSub: string; codeDeliveryDetails?: unknown }>("/test/signup", {
      method: "POST",
      body: JSON.stringify({ email, password, name }),
    });
  },

  confirmSignUp(email: string, code: string) {
    return request("/test/confirm-signup", { method: "POST", body: JSON.stringify({ email, code }) });
  },

  signIn(email: string, password: string, authFlow?: string) {
    return request<{
      challengeName?: string;
      challengeParameters?: Record<string, string>;
      session?: string;
      authenticationResult?: {
        accessToken: string;
        idToken: string;
        refreshToken?: string;
        expiresIn: number;
        tokenType: string;
      };
    }>("/test/signin", { method: "POST", body: JSON.stringify({ email, password, authFlow }) });
  },

  respondToChallenge(challengeName: string, session: string, answer: string, email: string) {
    return request<{
      challengeName?: string;
      challengeParameters?: Record<string, string>;
      session?: string;
      authenticationResult?: unknown;
    }>("/test/respond-to-challenge", {
      method: "POST",
      body: JSON.stringify({ challengeName, session, answer, email }),
    });
  },

  forgotPassword(email: string) {
    return request("/test/forgot-password", { method: "POST", body: JSON.stringify({ email }) });
  },

  confirmForgotPassword(email: string, code: string, newPassword: string) {
    return request("/test/confirm-forgot-password", {
      method: "POST",
      body: JSON.stringify({ email, code, newPassword }),
    });
  },

  listUsers() {
    return request<{ users: UserInfo[] }>("/test/users");
  },

  deleteUser(username: string) {
    return request(`/test/users/${encodeURIComponent(username)}`, { method: "DELETE" });
  },
};
