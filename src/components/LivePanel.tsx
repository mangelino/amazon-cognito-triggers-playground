import { useState, useEffect, useCallback, useRef } from "react";
import { api, type DeploymentStatus, type UserInfo } from "../utils/api";
import { triggers } from "../data/triggers";
import { decodeJWT } from "../utils/jwt";

// Map triggerSource values to the keys the server expects
const TRIGGER_KEY_MAP: Record<string, string> = {
  PreSignUp_SignUp: "PreSignUp",
  PreAuthentication_Authentication: "PreAuthentication",
  PostAuthentication_Authentication: "PostAuthentication",
  PostConfirmation_ConfirmSignUp: "PostConfirmation",
  TokenGeneration_HostedAuth: "PreTokenGeneration",
  CustomMessage_SignUp: "CustomMessage",
  UserMigration_Authentication: "UserMigration",
  DefineAuthChallenge_Authentication: "DefineAuthChallenge",
  CreateAuthChallenge_Authentication: "CreateAuthChallenge",
  VerifyAuthChallengeResponse_Authentication: "VerifyAuthChallengeResponse",
};

interface LivePanelProps {
  currentTriggerSource: string;
  currentCode: string;
}

type Tab = "setup" | "test" | "users" | "logs";

export default function LivePanel({ currentTriggerSource, currentCode }: LivePanelProps) {
  const [tab, setTab] = useState<Tab>("setup");
  const [status, setStatus] = useState<DeploymentStatus | null>(null);
  const [polling, setPolling] = useState(false);

  // Credentials
  const [useDefaultChain, setUseDefaultChain] = useState(false);
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [region, setRegion] = useState("us-east-1");
  const [credsSet, setCredsSet] = useState(false);

  // Deploy options
  const [selectedTriggers, setSelectedTriggers] = useState<Set<string>>(
    new Set(Object.values(TRIGGER_KEY_MAP))
  );
  const [lambdaVersion, setLambdaVersion] = useState<"V1_0" | "V2_0" | "V3_0">("V1_0");

  // Test state
  const [testEmail, setTestEmail] = useState("test@example.com");
  const [testPassword, setTestPassword] = useState("TestPass1!");
  const [testName, setTestName] = useState("Test User");
  const [confirmCode, setConfirmCode] = useState("");
  const [testResult, setTestResult] = useState<{ ok: boolean; data: unknown } | null>(null);
  const [testLoading, setTestLoading] = useState(false);

  // Challenge state
  const [challengeSession, setChallengeSession] = useState<string | null>(null);
  const [challengeName, setChallengeName] = useState<string | null>(null);
  const [challengeAnswer, setChallengeAnswer] = useState("");

  // Users
  const [users, setUsers] = useState<UserInfo[]>([]);

  // Pushing code
  const [pushing, setPushing] = useState(false);
  const [pushResult, setPushResult] = useState<string | null>(null);

  // Logs
  const logsEndRef = useRef<HTMLDivElement>(null);

  // Load credentials from sessionStorage on mount
  useEffect(() => {
    const saved = sessionStorage.getItem("cognito-playground-creds");
    if (saved) {
      try {
        const creds = JSON.parse(saved);
        setUseDefaultChain(creds.useDefaultChain || false);
        setAccessKeyId(creds.accessKeyId || "");
        setSecretAccessKey(creds.secretAccessKey || "");
        setSessionToken(creds.sessionToken || "");
        setRegion(creds.region || "us-east-1");

        // Auto-restore connection
        if (creds.useDefaultChain || (creds.accessKeyId && creds.secretAccessKey)) {
          api.setCredentials({
            accessKeyId: creds.accessKeyId,
            secretAccessKey: creds.secretAccessKey,
            sessionToken: creds.sessionToken || undefined,
            region: creds.region || "us-east-1",
            useDefaultChain: creds.useDefaultChain,
          })
            .then(() => {
              setCredsSet(true);
              return api.discover();
            })
            .then((result) => {
              if (result.found) {
                pollStatus();
              }
            })
            .catch(() => {
              // Silently fail - user can reconfigure
            });
        }
      } catch {
        // Invalid stored data
      }
    }
  }, []);

  const pollStatus = useCallback(async () => {
    try {
      const s = await api.getStatus();
      setStatus(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  // Poll while deploying/tearing-down
  useEffect(() => {
    if (!polling) return;
    const id = setInterval(async () => {
      const s = await pollStatus();
      if (s && s.status !== "deploying" && s.status !== "tearing-down") {
        setPolling(false);
      }
    }, 2000);
    return () => clearInterval(id);
  }, [polling, pollStatus]);

  // Scroll logs
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [status?.logs]);

  const handleSetCredentials = async () => {
    try {
      const creds = {
        accessKeyId: useDefaultChain ? undefined : accessKeyId,
        secretAccessKey: useDefaultChain ? undefined : secretAccessKey,
        sessionToken: useDefaultChain ? undefined : (sessionToken || undefined),
        region,
        useDefaultChain,
      };

      // Save to sessionStorage
      sessionStorage.setItem(
        "cognito-playground-creds",
        JSON.stringify(creds)
      );

      await api.setCredentials(creds);
      setCredsSet(true);

      // Discover existing resources
      const result = await api.discover();
      if (result.found) {
        await pollStatus();
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to set credentials");
    }
  };

  const handleDeploy = async () => {
    try {
      await api.deploy(Array.from(selectedTriggers), lambdaVersion);
      setPolling(true);
      setTab("logs");
      // Poll immediately
      setTimeout(pollStatus, 500);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Deploy failed");
    }
  };

  const handleTeardown = async () => {
    if (!confirm("This will delete the User Pool, all Lambda functions, and IAM role. Continue?")) return;
    try {
      await api.teardown();
      setPolling(true);
      setTab("logs");
      setTimeout(pollStatus, 500);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Teardown failed");
    }
  };

  const handlePushCode = async () => {
    const triggerKey = TRIGGER_KEY_MAP[currentTriggerSource];
    if (!triggerKey) {
      setPushResult("Unknown trigger type");
      return;
    }
    setPushing(true);
    setPushResult(null);
    try {
      await api.updateTriggerCode(triggerKey, currentCode);
      setPushResult("Code deployed successfully");
      setTimeout(() => setPushResult(null), 3000);
    } catch (err) {
      setPushResult(err instanceof Error ? err.message : "Failed");
    } finally {
      setPushing(false);
    }
  };

  const runTest = async (_label: string, fn: () => Promise<unknown>) => {
    setTestLoading(true);
    setTestResult(null);
    try {
      const data = await fn();
      setTestResult({ ok: true, data });
    } catch (err) {
      setTestResult({ ok: false, data: err instanceof Error ? err.message : String(err) });
    } finally {
      setTestLoading(false);
    }
  };

  const handleSignUp = () =>
    runTest("Sign Up", () => api.signUp(testEmail, testPassword, testName));

  const handleConfirmSignUp = () =>
    runTest("Confirm", () => api.confirmSignUp(testEmail, confirmCode || "ADMIN_CONFIRM"));

  const handleSignIn = () =>
    runTest("Sign In", async () => {
      const res = await api.signIn(testEmail, testPassword);
      if (res.challengeName && res.session) {
        setChallengeSession(res.session);
        setChallengeName(res.challengeName);
      }
      return res;
    });

  const handleCustomAuth = () =>
    runTest("Custom Auth", async () => {
      const res = await api.signIn(testEmail, "", "CUSTOM_AUTH");
      if (res.challengeName && res.session) {
        setChallengeSession(res.session);
        setChallengeName(res.challengeName);
      }
      return res;
    });

  const handleRespondChallenge = () =>
    runTest("Respond", async () => {
      if (!challengeSession || !challengeName) throw new Error("No active challenge");
      const res = await api.respondToChallenge(challengeName, challengeSession, challengeAnswer, testEmail);
      if (res.challengeName && res.session) {
        setChallengeSession(res.session);
        setChallengeName(res.challengeName);
      } else {
        setChallengeSession(null);
        setChallengeName(null);
      }
      return res;
    });

  const handleForgotPassword = () =>
    runTest("Forgot Password", () => api.forgotPassword(testEmail));

  const handleConfirmForgotPassword = () =>
    runTest("Confirm Reset", () =>
      api.confirmForgotPassword(testEmail, confirmCode, testPassword)
    );

  const handleLoadUsers = async () => {
    try {
      const res = await api.listUsers();
      setUsers(res.users);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to load users");
    }
  };

  const handleDeleteUser = async (username: string) => {
    try {
      await api.deleteUser(username);
      setUsers((prev) => prev.filter((u) => u.username !== username));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to delete user");
    }
  };

  const toggleTrigger = (key: string) => {
    setSelectedTriggers((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleClearCredentials = () => {
    sessionStorage.removeItem("cognito-playground-creds");
    setUseDefaultChain(false);
    setAccessKeyId("");
    setSecretAccessKey("");
    setSessionToken("");
    setCredsSet(false);
  };

  const isDeployed = status?.status === "deployed";
  const isBusy = status?.status === "deploying" || status?.status === "tearing-down";

  const tabClass = (t: Tab) =>
    `text-xs font-medium px-2.5 py-1 rounded transition-colors ${
      tab === t ? "bg-gray-700 text-gray-200" : "text-gray-500 hover:text-gray-300"
    }`;

  return (
    <div className="flex flex-col h-full">
      {/* Push code bar */}
      {isDeployed && (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-950/40 border-b border-emerald-900/50">
          <span className="text-[10px] text-emerald-400 font-mono uppercase tracking-wider flex-1">
            Live &middot; {status?.userPoolId}
          </span>
          <button
            onClick={handlePushCode}
            disabled={pushing}
            className="text-[11px] bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white px-2.5 py-0.5 rounded font-medium transition-colors"
          >
            {pushing ? "Pushing..." : "Push Code to Lambda"}
          </button>
          {pushResult && (
            <span className={`text-[10px] ${pushResult.includes("success") ? "text-emerald-400" : "text-red-400"}`}>
              {pushResult}
            </span>
          )}
        </div>
      )}

      {/* Tab bar */}
      <div className="flex items-center gap-1 px-3 py-1.5 bg-gray-900/80 border-b border-gray-800">
        <button onClick={() => setTab("setup")} className={tabClass("setup")}>Setup</button>
        <button onClick={() => setTab("test")} disabled={!isDeployed} className={tabClass("test")}>Test</button>
        <button onClick={() => { setTab("users"); handleLoadUsers(); }} disabled={!isDeployed} className={tabClass("users")}>Users</button>
        <button onClick={() => setTab("logs")} className={tabClass("logs")}>
          Logs
          {status && status.logs.length > 0 && (
            <span className="ml-1 text-[10px] bg-gray-600 px-1 rounded-full">{status.logs.length}</span>
          )}
        </button>
        <span className={`ml-auto text-[10px] font-mono ${
          isDeployed ? "text-emerald-400" : isBusy ? "text-yellow-400 animate-pulse" : status?.status === "error" ? "text-red-400" : "text-gray-600"
        }`}>
          {status?.status?.toUpperCase() || "NOT CONNECTED"}
        </span>
      </div>

      {/* Tab content */}
      <div className="flex-1 overflow-auto p-3 text-xs">
        {tab === "setup" && (
          <SetupTab
            useDefaultChain={useDefaultChain} setUseDefaultChain={setUseDefaultChain}
            accessKeyId={accessKeyId} setAccessKeyId={setAccessKeyId}
            secretAccessKey={secretAccessKey} setSecretAccessKey={setSecretAccessKey}
            sessionToken={sessionToken} setSessionToken={setSessionToken}
            region={region} setRegion={setRegion}
            credsSet={credsSet} onSetCredentials={handleSetCredentials}
            onClearCredentials={handleClearCredentials}
            selectedTriggers={selectedTriggers} toggleTrigger={toggleTrigger}
            lambdaVersion={lambdaVersion} setLambdaVersion={setLambdaVersion}
            onDeploy={handleDeploy} onTeardown={handleTeardown}
            isDeployed={isDeployed} isBusy={isBusy} status={status}
          />
        )}

        {tab === "test" && isDeployed && (
          <TestTab
            testEmail={testEmail} setTestEmail={setTestEmail}
            testPassword={testPassword} setTestPassword={setTestPassword}
            testName={testName} setTestName={setTestName}
            confirmCode={confirmCode} setConfirmCode={setConfirmCode}
            challengeSession={challengeSession} challengeName={challengeName}
            challengeAnswer={challengeAnswer} setChallengeAnswer={setChallengeAnswer}
            onSignUp={handleSignUp} onConfirmSignUp={handleConfirmSignUp}
            onSignIn={handleSignIn} onCustomAuth={handleCustomAuth}
            onRespondChallenge={handleRespondChallenge}
            onForgotPassword={handleForgotPassword}
            onConfirmForgotPassword={handleConfirmForgotPassword}
            testResult={testResult} testLoading={testLoading}
          />
        )}

        {tab === "users" && isDeployed && (
          <UsersTab users={users} onRefresh={handleLoadUsers} onDelete={handleDeleteUser} />
        )}

        {tab === "logs" && (
          <div className="font-mono text-[11px] space-y-0.5">
            {(!status || status.logs.length === 0) && (
              <p className="text-gray-600 text-center mt-4">No logs yet</p>
            )}
            {status?.logs.map((log, i) => (
              <div key={i} className="text-gray-400 leading-relaxed">
                <span className="text-gray-600">{log.substring(0, 25)}</span>
                {log.substring(25)}
              </div>
            ))}
            {status?.error && (
              <div className="text-red-400 mt-1 pt-1 border-t border-gray-800">{status.error}</div>
            )}
            <div ref={logsEndRef} />
          </div>
        )}
      </div>
    </div>
  );
}

// ── Sub-components ──────────────────────────────────────────────────────────

function SetupTab({
  useDefaultChain, setUseDefaultChain,
  accessKeyId, setAccessKeyId,
  secretAccessKey, setSecretAccessKey,
  sessionToken, setSessionToken,
  region, setRegion,
  credsSet, onSetCredentials, onClearCredentials,
  selectedTriggers, toggleTrigger,
  lambdaVersion, setLambdaVersion,
  onDeploy, onTeardown,
  isDeployed, isBusy, status,
}: {
  useDefaultChain: boolean; setUseDefaultChain: (v: boolean) => void;
  accessKeyId: string; setAccessKeyId: (v: string) => void;
  secretAccessKey: string; setSecretAccessKey: (v: string) => void;
  sessionToken: string; setSessionToken: (v: string) => void;
  region: string; setRegion: (v: string) => void;
  credsSet: boolean; onSetCredentials: () => void; onClearCredentials: () => void;
  selectedTriggers: Set<string>; toggleTrigger: (k: string) => void;
  lambdaVersion: "V1_0" | "V2_0" | "V3_0"; setLambdaVersion: (v: "V1_0" | "V2_0" | "V3_0") => void;
  onDeploy: () => void; onTeardown: () => void;
  isDeployed: boolean; isBusy: boolean; status: DeploymentStatus | null;
}) {
  const inputClass = "w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-200 font-mono focus:outline-none focus:ring-1 focus:ring-orange-500/50";
  const labelClass = "text-[10px] text-gray-500 uppercase tracking-wider mb-0.5 block";

  const regions = [
    "us-east-1", "us-east-2", "us-west-1", "us-west-2",
    "eu-west-1", "eu-west-2", "eu-central-1",
    "ap-southeast-1", "ap-southeast-2", "ap-northeast-1",
  ];

  return (
    <div className="space-y-4">
      {/* Credentials */}
      <div>
        <h3 className="text-sm font-semibold text-gray-300 mb-2">AWS Credentials</h3>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-gray-400 hover:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={useDefaultChain}
              onChange={(e) => setUseDefaultChain(e.target.checked)}
              className="rounded border-gray-600 bg-gray-800 text-orange-500 focus:ring-orange-500/50"
            />
            <div>
              <span className="text-xs text-gray-300">Use AWS Default Credential Chain</span>
              <div className="text-[10px] text-gray-500">
                From environment variables, ~/.aws/credentials, IAM role, etc.
              </div>
            </div>
          </label>

          {!useDefaultChain && (
            <>
              <div>
                <label className={labelClass}>Access Key ID</label>
                <input type="text" value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)}
                  className={inputClass} placeholder="AKIA..." />
              </div>
              <div>
                <label className={labelClass}>Secret Access Key</label>
                <input type="password" value={secretAccessKey} onChange={(e) => setSecretAccessKey(e.target.value)}
                  className={inputClass} placeholder="wJalrXU..." />
              </div>
              <div>
                <label className={labelClass}>Session Token (optional, for temp creds)</label>
                <input type="password" value={sessionToken} onChange={(e) => setSessionToken(e.target.value)}
                  className={inputClass} placeholder="FwoGZX..." />
              </div>
            </>
          )}

          <div>
            <label className={labelClass}>Region</label>
            <select value={region} onChange={(e) => setRegion(e.target.value)} className={inputClass}>
              {regions.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <button onClick={onSetCredentials} disabled={!useDefaultChain && (!accessKeyId || !secretAccessKey)}
              className="flex-1 bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white py-1.5 rounded text-xs font-medium transition-colors">
              {credsSet ? "Update Credentials" : "Set Credentials"}
            </button>
            {credsSet && (
              <button
                onClick={onClearCredentials}
                className="px-3 bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-400 py-1.5 rounded text-xs font-medium transition-colors"
              >
                Clear
              </button>
            )}
          </div>
          {credsSet && (
            <div className="flex items-center justify-between">
              <p className="text-emerald-400 text-[10px]">Credentials configured</p>
              <p className="text-gray-600 text-[10px]">Stored in session</p>
            </div>
          )}
        </div>
      </div>

      {/* Trigger selection */}
      {credsSet && !isDeployed && (
        <div>
          <h3 className="text-sm font-semibold text-gray-300 mb-2">Triggers to Deploy</h3>
          <div className="space-y-1">
            {triggers.map((t) => {
              const key = TRIGGER_KEY_MAP[t.triggerSource];
              return (
                <label key={key} className="flex items-center gap-2 text-gray-400 hover:text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedTriggers.has(key)}
                    onChange={() => toggleTrigger(key)}
                    className="rounded border-gray-600 bg-gray-800 text-orange-500 focus:ring-orange-500/50"
                  />
                  <span>{t.name}</span>
                  <span className="text-gray-600 font-mono text-[10px] ml-auto">{key}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Lambda Version (for PreTokenGeneration) */}
      {credsSet && !isDeployed && selectedTriggers.has("PreTokenGeneration") && (
        <div>
          <h3 className="text-sm font-semibold text-gray-300 mb-2">Pre Token Generation Version</h3>
          <div className="space-y-1.5 text-xs">
            <label className="flex items-start gap-2 text-gray-400 hover:text-gray-300 cursor-pointer">
              <input
                type="radio"
                name="lambdaVersion"
                value="V1_0"
                checked={lambdaVersion === "V1_0"}
                onChange={() => setLambdaVersion("V1_0")}
                className="mt-0.5 border-gray-600 bg-gray-800 text-orange-500 focus:ring-orange-500/50"
              />
              <div>
                <div className="font-medium text-gray-300">V1_0 - Basic features</div>
                <div className="text-[10px] text-gray-500">Standard event format</div>
              </div>
            </label>
            <label className="flex items-start gap-2 text-gray-400 hover:text-gray-300 cursor-pointer">
              <input
                type="radio"
                name="lambdaVersion"
                value="V2_0"
                checked={lambdaVersion === "V2_0"}
                onChange={() => setLambdaVersion("V2_0")}
                className="mt-0.5 border-gray-600 bg-gray-800 text-orange-500 focus:ring-orange-500/50"
              />
              <div>
                <div className="font-medium text-gray-300">V2_0 - Access token customization</div>
                <div className="text-[10px] text-gray-500">For user identities (groups, claims, scopes)</div>
              </div>
            </label>
            <label className="flex items-start gap-2 text-gray-400 hover:text-gray-300 cursor-pointer">
              <input
                type="radio"
                name="lambdaVersion"
                value="V3_0"
                checked={lambdaVersion === "V3_0"}
                onChange={() => setLambdaVersion("V3_0")}
                className="mt-0.5 border-gray-600 bg-gray-800 text-orange-500 focus:ring-orange-500/50"
              />
              <div>
                <div className="font-medium text-gray-300">V3_0 - Extended customization</div>
                <div className="text-[10px] text-gray-500">For user + machine identities (client credentials)</div>
              </div>
            </label>
          </div>
        </div>
      )}

      {/* Deploy / Teardown */}
      {credsSet && (
        <div className="space-y-2">
          {!isDeployed && (
            <button onClick={onDeploy} disabled={isBusy || selectedTriggers.size === 0}
              className="w-full bg-orange-600 hover:bg-orange-500 disabled:opacity-40 text-white py-2 rounded text-xs font-semibold transition-colors">
              {isBusy ? "Deploying..." : `Deploy ${selectedTriggers.size} Trigger(s) to AWS`}
            </button>
          )}
          {isDeployed && (
            <div className="space-y-2">
              <div className="bg-emerald-950/30 border border-emerald-900/50 rounded p-2 text-[11px]">
                <div className="text-emerald-400 font-semibold mb-1">Deployed</div>
                <div className="text-gray-400">Pool: <span className="text-gray-300 font-mono">{status?.userPoolId}</span></div>
                <div className="text-gray-400">Client: <span className="text-gray-300 font-mono">{status?.userPoolClientId}</span></div>
                <div className="text-gray-400">Region: <span className="text-gray-300 font-mono">{status?.region}</span></div>
                <div className="text-gray-400 mt-1">Functions: {status?.lambdaFunctions.join(", ")}</div>
              </div>
              <button onClick={onTeardown} disabled={isBusy}
                className="w-full bg-red-900/60 hover:bg-red-800/60 border border-red-800/50 text-red-300 py-1.5 rounded text-xs font-medium transition-colors">
                {isBusy ? "Tearing down..." : "Teardown All Resources"}
              </button>
            </div>
          )}
          {status?.status === "error" && (
            <div className="bg-red-950/30 border border-red-900/50 rounded p-2 text-[11px] text-red-400">
              {status.error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TestTab({
  testEmail, setTestEmail,
  testPassword, setTestPassword,
  testName, setTestName,
  confirmCode, setConfirmCode,
  challengeSession, challengeName,
  challengeAnswer, setChallengeAnswer,
  onSignUp, onConfirmSignUp,
  onSignIn, onCustomAuth,
  onRespondChallenge,
  onForgotPassword, onConfirmForgotPassword,
  testResult, testLoading,
}: {
  testEmail: string; setTestEmail: (v: string) => void;
  testPassword: string; setTestPassword: (v: string) => void;
  testName: string; setTestName: (v: string) => void;
  confirmCode: string; setConfirmCode: (v: string) => void;
  challengeSession: string | null; challengeName: string | null;
  challengeAnswer: string; setChallengeAnswer: (v: string) => void;
  onSignUp: () => void; onConfirmSignUp: () => void;
  onSignIn: () => void; onCustomAuth: () => void;
  onRespondChallenge: () => void;
  onForgotPassword: () => void; onConfirmForgotPassword: () => void;
  testResult: { ok: boolean; data: unknown } | null; testLoading: boolean;
}) {
  const inputClass = "w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-200 font-mono focus:outline-none focus:ring-1 focus:ring-orange-500/50";
  const labelClass = "text-[10px] text-gray-500 uppercase tracking-wider mb-0.5 block";
  const btnClass = "bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white px-3 py-1.5 rounded text-[11px] font-medium transition-colors";

  return (
    <div className="space-y-4">
      {/* Common fields */}
      <div className="space-y-2">
        <div>
          <label className={labelClass}>Email</label>
          <input type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Password</label>
          <input type="text" value={testPassword} onChange={(e) => setTestPassword(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Name</label>
          <input type="text" value={testName} onChange={(e) => setTestName(e.target.value)} className={inputClass} />
        </div>
      </div>

      {/* Sign Up */}
      <div>
        <h3 className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Registration</h3>
        <div className="flex gap-2">
          <button onClick={onSignUp} disabled={testLoading} className={btnClass}>Sign Up</button>
          <input type="text" value={confirmCode} onChange={(e) => setConfirmCode(e.target.value)}
            placeholder="Code or ADMIN_CONFIRM" className={`${inputClass} flex-1`} />
          <button onClick={onConfirmSignUp} disabled={testLoading} className={btnClass}>Confirm</button>
        </div>
      </div>

      {/* Sign In */}
      <div>
        <h3 className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Authentication</h3>
        <div className="flex gap-2">
          <button onClick={onSignIn} disabled={testLoading} className={btnClass}>Sign In</button>
          <button onClick={onCustomAuth} disabled={testLoading} className={btnClass}>Custom Auth</button>
        </div>
      </div>

      {/* Challenge Response */}
      {challengeSession && (
        <div className="bg-yellow-950/30 border border-yellow-900/50 rounded p-2">
          <h3 className="text-[11px] font-semibold text-yellow-400 mb-1">
            Challenge: {challengeName}
          </h3>
          <div className="flex gap-2">
            <input type="text" value={challengeAnswer} onChange={(e) => setChallengeAnswer(e.target.value)}
              placeholder="Your answer" className={`${inputClass} flex-1`} />
            <button onClick={onRespondChallenge} disabled={testLoading} className={btnClass}>Respond</button>
          </div>
        </div>
      )}

      {/* Forgot Password */}
      <div>
        <h3 className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Password Reset</h3>
        <div className="flex gap-2">
          <button onClick={onForgotPassword} disabled={testLoading} className={btnClass}>Forgot Password</button>
          <button onClick={onConfirmForgotPassword} disabled={testLoading || !confirmCode} className={btnClass}>
            Confirm Reset
          </button>
        </div>
        <p className="text-[10px] text-gray-600 mt-1">Uses the code & password fields above</p>
      </div>

      {/* Result */}
      {(testResult || testLoading) && (
        <div className="space-y-2">
          <div className={`rounded p-2 text-[11px] font-mono ${
            testLoading ? "bg-gray-800 text-gray-500" :
            testResult?.ok ? "bg-emerald-950/30 border border-emerald-900/50 text-emerald-300" :
            "bg-red-950/30 border border-red-900/50 text-red-400"
          }`}>
            {testLoading ? (
              "Running..."
            ) : (
              <pre className="whitespace-pre-wrap overflow-auto max-h-48">
                {typeof testResult?.data === "string"
                  ? testResult.data
                  : JSON.stringify(testResult?.data, null, 2)}
              </pre>
            )}
          </div>
          {testResult?.ok && <TokenInspector data={testResult.data} />}
        </div>
      )}
    </div>
  );
}

function UsersTab({
  users, onRefresh, onDelete,
}: {
  users: UserInfo[];
  onRefresh: () => void;
  onDelete: (username: string) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">User Pool Users</h3>
        <button onClick={onRefresh}
          className="text-[10px] text-gray-500 hover:text-gray-300 transition-colors">
          Refresh
        </button>
      </div>
      {users.length === 0 && (
        <p className="text-gray-600 text-center py-4">No users in the pool</p>
      )}
      {users.map((u) => (
        <div key={u.username} className="bg-gray-800/50 border border-gray-700/50 rounded p-2 text-[11px]">
          <div className="flex items-center justify-between mb-1">
            <span className="text-gray-300 font-mono">{u.attributes.email || u.username}</span>
            <div className="flex items-center gap-2">
              <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                u.status === "CONFIRMED" ? "bg-emerald-900/50 text-emerald-400" :
                "bg-yellow-900/50 text-yellow-400"
              }`}>{u.status}</span>
              <button onClick={() => onDelete(u.username)}
                className="text-[10px] text-red-500 hover:text-red-400 transition-colors">
                Delete
              </button>
            </div>
          </div>
          <div className="text-gray-500 font-mono text-[10px]">
            sub: {u.attributes.sub?.substring(0, 12)}...
            {u.attributes.name && <> &middot; name: {u.attributes.name}</>}
          </div>
        </div>
      ))}
    </div>
  );
}

function TokenInspector({ data }: { data: unknown }) {
  const [expandedToken, setExpandedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  if (!data || typeof data !== "object") return null;

  const result = data as { authenticationResult?: { accessToken?: string; idToken?: string; refreshToken?: string } };
  const authResult = result.authenticationResult;

  if (!authResult || (!authResult.accessToken && !authResult.idToken)) return null;

  const tokens = [
    { name: "Access Token", key: "access", token: authResult.accessToken },
    { name: "ID Token", key: "id", token: authResult.idToken },
    { name: "Refresh Token", key: "refresh", token: authResult.refreshToken },
  ].filter((t) => t.token);

  const copyToken = (token: string, key: string) => {
    navigator.clipboard.writeText(token);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  };

  return (
    <div className="space-y-2">
      <h3 className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">JWT Tokens</h3>
      {tokens.map((t) => {
        const decoded = t.token ? decodeJWT(t.token) : null;
        const isExpanded = expandedToken === t.key;

        return (
          <div key={t.key} className="bg-gray-800/50 border border-gray-700/50 rounded overflow-hidden">
            <div className="flex items-center justify-between px-2 py-1.5 bg-gray-800/80">
              <button
                onClick={() => setExpandedToken(isExpanded ? null : t.key)}
                className="flex items-center gap-2 text-[11px] text-gray-300 hover:text-gray-100 transition-colors flex-1 text-left"
              >
                <span className={`text-[10px] transition-transform ${isExpanded ? "rotate-90" : ""}`}>▶</span>
                <span className="font-medium">{t.name}</span>
                {decoded && (
                  <span className="text-[9px] text-gray-500 font-mono">
                    exp: {new Date((decoded.payload.exp as number) * 1000).toLocaleString()}
                  </span>
                )}
              </button>
              <button
                onClick={() => t.token && copyToken(t.token, t.key)}
                className="text-[10px] text-gray-500 hover:text-gray-300 transition-colors px-1.5"
              >
                {copied === t.key ? "Copied!" : "Copy"}
              </button>
            </div>

            {isExpanded && decoded && (
              <div className="p-2 space-y-2 text-[10px] font-mono">
                <div>
                  <div className="text-gray-500 uppercase tracking-wider mb-1">Header</div>
                  <pre className="bg-gray-900/50 p-2 rounded text-gray-300 overflow-x-auto">
                    {JSON.stringify(decoded.header, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="text-gray-500 uppercase tracking-wider mb-1">Payload</div>
                  <pre className="bg-gray-900/50 p-2 rounded text-gray-300 overflow-x-auto max-h-64 overflow-y-auto">
                    {JSON.stringify(decoded.payload, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="text-gray-500 uppercase tracking-wider mb-1">Signature</div>
                  <pre className="bg-gray-900/50 p-2 rounded text-gray-300 overflow-x-auto break-all">
                    {decoded.signature}
                  </pre>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
