import express from "express";
import cors from "cors";
import {
  CognitoIdentityProviderClient,
  CreateUserPoolCommand,
  CreateUserPoolClientCommand,
  DeleteUserPoolCommand,
  UpdateUserPoolCommand,
  ListUserPoolsCommand,
  DescribeUserPoolCommand,
  ListUserPoolClientsCommand,
  TagResourceCommand as CognitoTagResourceCommand,
  type ExplicitAuthFlowsType,
  SignUpCommand,
  ConfirmSignUpCommand,
  AdminConfirmSignUpCommand,
  InitiateAuthCommand,
  ForgotPasswordCommand,
  ConfirmForgotPasswordCommand,
  RespondToAuthChallengeCommand,
  AdminGetUserCommand,
  ListUsersCommand,
  AdminDeleteUserCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  LambdaClient,
  CreateFunctionCommand,
  UpdateFunctionCodeCommand,
  DeleteFunctionCommand,
  GetFunctionCommand,
  ListFunctionsCommand,
  TagResourceCommand as LambdaTagResourceCommand,
  waitUntilFunctionActiveV2,
  waitUntilFunctionUpdatedV2,
} from "@aws-sdk/client-lambda";
import {
  IAMClient,
  CreateRoleCommand,
  DeleteRoleCommand,
  AttachRolePolicyCommand,
  DetachRolePolicyCommand,
  GetRoleCommand,
} from "@aws-sdk/client-iam";
import AdmZip from "adm-zip";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// ── State ───────────────────────────────────────────────────────────────────

interface DeploymentState {
  region: string;
  userPoolId?: string;
  userPoolClientId?: string;
  roleArn?: string;
  roleName?: string;
  lambdaFunctions: Record<string, string>; // triggerKey -> functionArn
  status: "idle" | "deploying" | "deployed" | "tearing-down" | "error";
  logs: string[];
  error?: string;
}

let state: DeploymentState = {
  region: "us-east-1",
  lambdaFunctions: {},
  status: "idle",
  logs: [],
};

let cognitoClient: CognitoIdentityProviderClient | null = null;
let lambdaClient: LambdaClient | null = null;
let iamClient: IAMClient | null = null;

const RESOURCE_PREFIX = "cognito-playground";
const RESOURCE_TAGS = {
  Project: "CognitoPlayground",
  ManagedBy: "CognitoPlaygroundUI",
};

// Trigger key -> Cognito trigger config key mapping
const TRIGGER_CONFIG_MAP: Record<string, string> = {
  PreSignUp: "PreSignUp",
  PreAuthentication: "PreAuthentication",
  PostAuthentication: "PostAuthentication",
  PostConfirmation: "PostConfirmation",
  PreTokenGeneration: "PreTokenGeneration",
  CustomMessage: "CustomMessage",
  UserMigration: "UserMigration",
  DefineAuthChallenge: "DefineAuthChallenge",
  CreateAuthChallenge: "CreateAuthChallenge",
  VerifyAuthChallengeResponse: "VerifyAuthChallengeResponse",
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function log(msg: string) {
  const entry = `[${new Date().toISOString()}] ${msg}`;
  console.log(entry);
  state.logs.push(entry);
}

function zipCode(code: string): Buffer {
  const zip = new AdmZip();
  zip.addFile("index.js", Buffer.from(code, "utf-8"));
  return zip.toBuffer();
}

function defaultLambdaCode(triggerKey: string): string {
  return `exports.handler = async (event, context) => {
  console.log("${triggerKey} trigger invoked:", JSON.stringify(event, null, 2));
  return event;
};`;
}

function initClients(credentials?: { accessKeyId?: string; secretAccessKey?: string; sessionToken?: string; region: string }) {
  const region = credentials?.region || "us-east-1";
  state.region = region;

  // If explicit credentials are provided, use them
  if (credentials?.accessKeyId && credentials?.secretAccessKey) {
    const creds = {
      accessKeyId: credentials.accessKeyId,
      secretAccessKey: credentials.secretAccessKey,
      ...(credentials.sessionToken ? { sessionToken: credentials.sessionToken } : {}),
    };
    cognitoClient = new CognitoIdentityProviderClient({ region, credentials: creds });
    lambdaClient = new LambdaClient({ region, credentials: creds });
    iamClient = new IAMClient({ region, credentials: creds });
    log("Using explicit credentials");
  } else {
    // Otherwise, use default credential chain (env vars, IAM role, etc.)
    cognitoClient = new CognitoIdentityProviderClient({ region });
    lambdaClient = new LambdaClient({ region });
    iamClient = new IAMClient({ region });
    log("Using default AWS credential chain");
  }
}

// ── Routes ──────────────────────────────────────────────────────────────────

// Configure credentials
app.post("/api/credentials", (req, res) => {
  const { accessKeyId, secretAccessKey, sessionToken, region, useDefaultChain } = req.body;

  // If useDefaultChain is true, use default AWS credential chain
  if (useDefaultChain) {
    initClients({ region: region || "us-east-1" });
    log(`Using default AWS credential chain for region ${region || "us-east-1"}`);
    res.json({ ok: true });
    return;
  }

  // Otherwise, require explicit credentials
  if (!accessKeyId || !secretAccessKey) {
    res.status(400).json({ error: "accessKeyId and secretAccessKey are required (or set useDefaultChain: true)" });
    return;
  }

  initClients({ accessKeyId, secretAccessKey, sessionToken, region: region || "us-east-1" });
  log(`Credentials configured for region ${region || "us-east-1"}`);
  res.json({ ok: true });
});

// Get current deployment status
app.get("/api/status", (_req, res) => {
  res.json({
    status: state.status,
    region: state.region,
    userPoolId: state.userPoolId,
    userPoolClientId: state.userPoolClientId,
    lambdaFunctions: Object.keys(state.lambdaFunctions),
    logs: state.logs.slice(-50),
    error: state.error,
  });
});

// Discover existing resources
app.post("/api/discover", async (_req, res) => {
  if (!cognitoClient || !lambdaClient || !iamClient) {
    res.status(400).json({ error: "Configure credentials first" });
    return;
  }

  try {
    log("Scanning for existing resources...");

    // Check for IAM role
    const roleName = `${RESOURCE_PREFIX}-lambda-role`;
    try {
      const roleResult = await iamClient.send(new GetRoleCommand({ RoleName: roleName }));
      state.roleArn = roleResult.Role!.Arn!;
      state.roleName = roleName;
      log(`Found IAM role: ${state.roleArn}`);
    } catch {
      log("No existing IAM role found");
    }

    // Check for Lambda functions
    const funcList = await lambdaClient.send(new ListFunctionsCommand({}));
    const playgroundFunctions = (funcList.Functions || []).filter((f) =>
      f.FunctionName?.startsWith(RESOURCE_PREFIX)
    );

    for (const func of playgroundFunctions) {
      const triggerKey = func.FunctionName!.replace(`${RESOURCE_PREFIX}-`, "");
      if (TRIGGER_CONFIG_MAP[triggerKey]) {
        state.lambdaFunctions[triggerKey] = func.FunctionArn!;
        log(`Found Lambda function: ${func.FunctionName}`);
      }
    }

    // Check for User Pool
    const poolsList = await cognitoClient.send(new ListUserPoolsCommand({ MaxResults: 60 }));
    const playgroundPool = (poolsList.UserPools || []).find((p) =>
      p.Name === `${RESOURCE_PREFIX}-pool`
    );

    if (playgroundPool) {
      state.userPoolId = playgroundPool.Id!;
      log(`Found User Pool: ${state.userPoolId}`);

      // Get pool clients
      const clientsList = await cognitoClient.send(
        new ListUserPoolClientsCommand({
          UserPoolId: state.userPoolId,
          MaxResults: 60,
        })
      );
      const playgroundClient = (clientsList.UserPoolClients || []).find((c) =>
        c.ClientName === `${RESOURCE_PREFIX}-client`
      );

      if (playgroundClient) {
        state.userPoolClientId = playgroundClient.ClientId!;
        log(`Found User Pool Client: ${state.userPoolClientId}`);
      }
    }

    if (state.userPoolId || Object.keys(state.lambdaFunctions).length > 0) {
      state.status = "deployed";
      log("Resource discovery complete - found existing deployment");
      res.json({
        found: true,
        userPoolId: state.userPoolId,
        lambdaFunctions: Object.keys(state.lambdaFunctions),
      });
    } else {
      log("No existing resources found");
      res.json({ found: false });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Discovery failed: ${msg}`);
    res.status(500).json({ error: msg });
  }
});

// Deploy all resources
app.post("/api/deploy", async (req, res) => {
  if (!cognitoClient || !lambdaClient || !iamClient) {
    res.status(400).json({ error: "Configure credentials first" });
    return;
  }
  if (state.status === "deploying") {
    res.status(409).json({ error: "Deployment already in progress" });
    return;
  }

  const { triggers: enabledTriggers, lambdaVersion } = req.body as {
    triggers: string[];
    lambdaVersion?: "V1_0" | "V2_0" | "V3_0";
  };
  if (!enabledTriggers || enabledTriggers.length === 0) {
    res.status(400).json({ error: "Select at least one trigger to deploy" });
    return;
  }

  const selectedLambdaVersion = lambdaVersion || "V1_0";
  log(`Lambda version: ${selectedLambdaVersion}`);

  state.status = "deploying";
  state.error = undefined;
  state.logs = [];
  res.json({ ok: true, message: "Deployment started" });

  try {
    // 1. Create IAM Role for Lambda
    const roleName = `${RESOURCE_PREFIX}-lambda-role`;
    log("Creating IAM role for Lambda functions...");

    let roleArn: string;
    try {
      const existing = await iamClient.send(new GetRoleCommand({ RoleName: roleName }));
      roleArn = existing.Role!.Arn!;
      log(`IAM role already exists: ${roleArn}`);
    } catch {
      const roleResult = await iamClient.send(
        new CreateRoleCommand({
          RoleName: roleName,
          AssumeRolePolicyDocument: JSON.stringify({
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Principal: { Service: "lambda.amazonaws.com" },
                Action: "sts:AssumeRole",
              },
            ],
          }),
          Description: "Role for Cognito Triggers Playground Lambda functions",
          Tags: Object.entries(RESOURCE_TAGS).map(([Key, Value]) => ({ Key, Value })),
        })
      );
      roleArn = roleResult.Role!.Arn!;

      await iamClient.send(
        new AttachRolePolicyCommand({
          RoleName: roleName,
          PolicyArn: "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
        })
      );

      // Wait for role to propagate
      log("Waiting for IAM role to propagate...");
      await new Promise((r) => setTimeout(r, 10000));
    }
    state.roleArn = roleArn;
    state.roleName = roleName;
    log(`IAM role ready: ${roleArn}`);

    // 2. Create Lambda functions
    for (const triggerKey of enabledTriggers) {
      const funcName = `${RESOURCE_PREFIX}-${triggerKey}`;
      log(`Creating Lambda function: ${funcName}...`);

      try {
        await lambdaClient.send(new GetFunctionCommand({ FunctionName: funcName }));
        log(`Lambda function ${funcName} already exists, updating code...`);
        await lambdaClient.send(
          new UpdateFunctionCodeCommand({
            FunctionName: funcName,
            ZipFile: zipCode(defaultLambdaCode(triggerKey)),
          })
        );
        await waitUntilFunctionUpdatedV2(
          { client: lambdaClient, maxWaitTime: 60 },
          { FunctionName: funcName }
        );
      } catch {
        await lambdaClient.send(
          new CreateFunctionCommand({
            FunctionName: funcName,
            Runtime: "nodejs20.x",
            Role: roleArn,
            Handler: "index.handler",
            Code: { ZipFile: zipCode(defaultLambdaCode(triggerKey)) },
            Timeout: 30,
            MemorySize: 128,
            Description: `Cognito Playground - ${triggerKey} trigger`,
          })
        );
        await waitUntilFunctionActiveV2(
          { client: lambdaClient, maxWaitTime: 60 },
          { FunctionName: funcName }
        );
      }

      // Get the function ARN
      const funcInfo = await lambdaClient.send(new GetFunctionCommand({ FunctionName: funcName }));
      state.lambdaFunctions[triggerKey] = funcInfo.Configuration!.FunctionArn!;
      log(`Lambda function ready: ${funcInfo.Configuration!.FunctionArn}`);

      // Tag the function
      try {
        await lambdaClient.send(
          new LambdaTagResourceCommand({
            Resource: funcInfo.Configuration!.FunctionArn!,
            Tags: RESOURCE_TAGS,
          })
        );
      } catch {
        // Tags may already exist
      }

      // Add permission for Cognito to invoke the function
      try {
        const { AddPermissionCommand } = await import("@aws-sdk/client-lambda");
        await lambdaClient.send(
          new AddPermissionCommand({
            FunctionName: funcName,
            StatementId: "CognitoInvoke",
            Action: "lambda:InvokeFunction",
            Principal: "cognito-idp.amazonaws.com",
          })
        );
      } catch {
        // Permission may already exist
      }
    }

    // 3. Create Cognito User Pool
    log("Creating Cognito User Pool...");
    const lambdaConfig: Record<string, string | { LambdaVersion: string; LambdaArn: string }> = {};

    // Build lambda config with proper structure for PreTokenGeneration
    for (const [triggerKey, arn] of Object.entries(state.lambdaFunctions)) {
      const configKey = TRIGGER_CONFIG_MAP[triggerKey];
      if (!configKey) continue;

      if (configKey === "PreTokenGeneration" && selectedLambdaVersion !== "V1_0") {
        // Use PreTokenGenerationConfig for V2_0 and V3_0
        lambdaConfig.PreTokenGenerationConfig = {
          LambdaVersion: selectedLambdaVersion,
          LambdaArn: arn,
        };
      } else {
        // Use direct ARN for other triggers and V1_0
        lambdaConfig[configKey] = arn;
      }
    }

    const poolResult = await cognitoClient.send(
      new CreateUserPoolCommand({
        PoolName: `${RESOURCE_PREFIX}-pool`,
        AutoVerifiedAttributes: ["email"],
        UsernameAttributes: ["email"],
        Policies: {
          PasswordPolicy: {
            MinimumLength: 8,
            RequireLowercase: true,
            RequireUppercase: true,
            RequireNumbers: true,
            RequireSymbols: false,
          },
        },
        Schema: [
          {
            Name: "email",
            AttributeDataType: "String",
            Required: true,
            Mutable: true,
          },
          {
            Name: "name",
            AttributeDataType: "String",
            Required: false,
            Mutable: true,
          },
        ],
        LambdaConfig: lambdaConfig,
        UserPoolTags: RESOURCE_TAGS,
      })
    );
    state.userPoolId = poolResult.UserPool!.Id!;
    log(`User Pool created: ${state.userPoolId}`);

    // 4. Create User Pool Client
    log("Creating User Pool Client...");

    const hasCustomAuth = enabledTriggers.some((t) =>
      ["DefineAuthChallenge", "CreateAuthChallenge", "VerifyAuthChallengeResponse"].includes(t)
    );

    const authFlows: ExplicitAuthFlowsType[] = [
      "ALLOW_USER_PASSWORD_AUTH" as ExplicitAuthFlowsType,
      "ALLOW_REFRESH_TOKEN_AUTH" as ExplicitAuthFlowsType,
      "ALLOW_USER_SRP_AUTH" as ExplicitAuthFlowsType,
    ];
    if (hasCustomAuth) {
      authFlows.push("ALLOW_CUSTOM_AUTH" as ExplicitAuthFlowsType);
    }

    const clientResult = await cognitoClient.send(
      new CreateUserPoolClientCommand({
        UserPoolId: state.userPoolId,
        ClientName: `${RESOURCE_PREFIX}-client`,
        ExplicitAuthFlows: authFlows,
        GenerateSecret: false,
      })
    );
    state.userPoolClientId = clientResult.UserPoolClient!.ClientId!;
    log(`User Pool Client created: ${state.userPoolClientId}`);

    state.status = "deployed";
    log("Deployment complete!");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    state.error = msg;
    state.status = "error";
    log(`Deployment failed: ${msg}`);
  }
});

// Update a single Lambda function's code
app.put("/api/triggers/:triggerKey/code", async (req, res) => {
  if (!lambdaClient) {
    res.status(400).json({ error: "Configure credentials first" });
    return;
  }
  if (state.status !== "deployed") {
    res.status(400).json({ error: "Resources not deployed" });
    return;
  }

  const { triggerKey } = req.params;
  const { code } = req.body;

  if (!code) {
    res.status(400).json({ error: "code is required" });
    return;
  }

  const funcName = `${RESOURCE_PREFIX}-${triggerKey}`;
  log(`Updating code for ${funcName}...`);

  try {
    await lambdaClient.send(
      new UpdateFunctionCodeCommand({
        FunctionName: funcName,
        ZipFile: zipCode(code),
      })
    );
    await waitUntilFunctionUpdatedV2(
      { client: lambdaClient, maxWaitTime: 60 },
      { FunctionName: funcName }
    );
    log(`Code updated for ${funcName}`);
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Failed to update ${funcName}: ${msg}`);
    res.status(500).json({ error: msg });
  }
});

// ── Test Operations ─────────────────────────────────────────────────────────

app.post("/api/test/signup", async (req, res) => {
  if (!cognitoClient || !state.userPoolClientId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  const { email, password, name } = req.body;
  try {
    log(`Testing sign-up for ${email}...`);
    const result = await cognitoClient.send(
      new SignUpCommand({
        ClientId: state.userPoolClientId,
        Username: email,
        Password: password,
        UserAttributes: [
          { Name: "email", Value: email },
          { Name: "name", Value: name || "Test User" },
        ],
      })
    );
    log(`Sign-up result: confirmed=${result.UserConfirmed}, sub=${result.UserSub}`);
    res.json({
      userConfirmed: result.UserConfirmed,
      userSub: result.UserSub,
      codeDeliveryDetails: result.CodeDeliveryDetails,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Sign-up error: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.post("/api/test/confirm-signup", async (req, res) => {
  if (!cognitoClient || !state.userPoolClientId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  const { email, code } = req.body;
  try {
    if (code === "ADMIN_CONFIRM") {
      log(`Admin-confirming user ${email}...`);
      await cognitoClient.send(
        new AdminConfirmSignUpCommand({
          UserPoolId: state.userPoolId!,
          Username: email,
        })
      );
    } else {
      log(`Confirming sign-up for ${email} with code ${code}...`);
      await cognitoClient.send(
        new ConfirmSignUpCommand({
          ClientId: state.userPoolClientId,
          Username: email,
          ConfirmationCode: code,
        })
      );
    }
    log(`User ${email} confirmed`);
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Confirm error: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.post("/api/test/signin", async (req, res) => {
  if (!cognitoClient || !state.userPoolClientId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  const { email, password, authFlow } = req.body;
  try {
    const flow = authFlow || "USER_PASSWORD_AUTH";
    log(`Testing sign-in for ${email} (flow: ${flow})...`);

    const authParams: Record<string, string> = { USERNAME: email };
    if (flow === "USER_PASSWORD_AUTH") {
      authParams.PASSWORD = password;
    }

    const result = await cognitoClient.send(
      new InitiateAuthCommand({
        ClientId: state.userPoolClientId,
        AuthFlow: flow,
        AuthParameters: authParams,
      })
    );

    log(`Sign-in result: challenge=${result.ChallengeName || "none"}`);
    res.json({
      challengeName: result.ChallengeName,
      challengeParameters: result.ChallengeParameters,
      session: result.Session,
      authenticationResult: result.AuthenticationResult
        ? {
            accessToken: result.AuthenticationResult.AccessToken,
            idToken: result.AuthenticationResult.IdToken,
            refreshToken: result.AuthenticationResult.RefreshToken,
            expiresIn: result.AuthenticationResult.ExpiresIn,
            tokenType: result.AuthenticationResult.TokenType,
          }
        : undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Sign-in error: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.post("/api/test/respond-to-challenge", async (req, res) => {
  if (!cognitoClient || !state.userPoolClientId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  const { challengeName, session, answer, email } = req.body;
  try {
    log(`Responding to challenge ${challengeName} for ${email}...`);
    const result = await cognitoClient.send(
      new RespondToAuthChallengeCommand({
        ClientId: state.userPoolClientId,
        ChallengeName: challengeName,
        Session: session,
        ChallengeResponses: {
          USERNAME: email,
          ANSWER: answer,
        },
      })
    );
    log(`Challenge response: nextChallenge=${result.ChallengeName || "none"}`);
    res.json({
      challengeName: result.ChallengeName,
      challengeParameters: result.ChallengeParameters,
      session: result.Session,
      authenticationResult: result.AuthenticationResult
        ? {
            accessToken: result.AuthenticationResult.AccessToken,
            idToken: result.AuthenticationResult.IdToken,
            refreshToken: result.AuthenticationResult.RefreshToken,
            expiresIn: result.AuthenticationResult.ExpiresIn,
            tokenType: result.AuthenticationResult.TokenType,
          }
        : undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Challenge response error: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.post("/api/test/forgot-password", async (req, res) => {
  if (!cognitoClient || !state.userPoolClientId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  const { email } = req.body;
  try {
    log(`Initiating forgot-password for ${email}...`);
    const result = await cognitoClient.send(
      new ForgotPasswordCommand({
        ClientId: state.userPoolClientId,
        Username: email,
      })
    );
    log(`Forgot password code sent`);
    res.json({ codeDeliveryDetails: result.CodeDeliveryDetails });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Forgot password error: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.post("/api/test/confirm-forgot-password", async (req, res) => {
  if (!cognitoClient || !state.userPoolClientId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  const { email, code, newPassword } = req.body;
  try {
    log(`Confirming forgot-password for ${email}...`);
    await cognitoClient.send(
      new ConfirmForgotPasswordCommand({
        ClientId: state.userPoolClientId,
        Username: email,
        ConfirmationCode: code,
        Password: newPassword,
      })
    );
    log(`Password reset confirmed for ${email}`);
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Confirm forgot password error: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.get("/api/test/users", async (_req, res) => {
  if (!cognitoClient || !state.userPoolId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  try {
    const result = await cognitoClient.send(
      new ListUsersCommand({ UserPoolId: state.userPoolId, Limit: 20 })
    );
    res.json({
      users: (result.Users || []).map((u) => ({
        username: u.Username,
        status: u.UserStatus,
        enabled: u.Enabled,
        created: u.UserCreateDate,
        attributes: Object.fromEntries(
          (u.Attributes || []).map((a) => [a.Name, a.Value])
        ),
      })),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
});

app.delete("/api/test/users/:username", async (req, res) => {
  if (!cognitoClient || !state.userPoolId) {
    res.status(400).json({ error: "Not deployed" });
    return;
  }
  try {
    await cognitoClient.send(
      new AdminDeleteUserCommand({
        UserPoolId: state.userPoolId!,
        Username: req.params.username,
      })
    );
    log(`Deleted user ${req.params.username}`);
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
});

// Teardown all resources
app.post("/api/teardown", async (_req, res) => {
  if (!cognitoClient || !lambdaClient || !iamClient) {
    res.status(400).json({ error: "Configure credentials first" });
    return;
  }
  if (state.status === "tearing-down") {
    res.status(409).json({ error: "Teardown already in progress" });
    return;
  }

  state.status = "tearing-down";
  state.error = undefined;
  res.json({ ok: true, message: "Teardown started" });

  try {
    // Delete User Pool first (removes trigger associations)
    if (state.userPoolId) {
      log(`Deleting User Pool ${state.userPoolId}...`);
      // First delete all users
      try {
        const users = await cognitoClient.send(
          new ListUsersCommand({ UserPoolId: state.userPoolId })
        );
        for (const user of users.Users || []) {
          await cognitoClient.send(
            new AdminDeleteUserCommand({
              UserPoolId: state.userPoolId,
              Username: user.Username!,
            })
          );
        }
      } catch {
        // ignore
      }
      await cognitoClient.send(new DeleteUserPoolCommand({ UserPoolId: state.userPoolId }));
      log("User Pool deleted");
    }

    // Delete Lambda functions
    for (const [triggerKey] of Object.entries(state.lambdaFunctions)) {
      const funcName = `${RESOURCE_PREFIX}-${triggerKey}`;
      log(`Deleting Lambda function ${funcName}...`);
      try {
        await lambdaClient.send(new DeleteFunctionCommand({ FunctionName: funcName }));
        log(`Deleted ${funcName}`);
      } catch {
        log(`Function ${funcName} not found or already deleted`);
      }
    }

    // Delete IAM Role
    if (state.roleName) {
      log(`Cleaning up IAM role ${state.roleName}...`);
      try {
        await iamClient.send(
          new DetachRolePolicyCommand({
            RoleName: state.roleName,
            PolicyArn: "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
          })
        );
        await iamClient.send(new DeleteRoleCommand({ RoleName: state.roleName }));
        log("IAM role deleted");
      } catch {
        log("IAM role cleanup skipped (may not exist)");
      }
    }

    state.userPoolId = undefined;
    state.userPoolClientId = undefined;
    state.roleArn = undefined;
    state.roleName = undefined;
    state.lambdaFunctions = {};
    state.status = "idle";
    log("Teardown complete!");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    state.error = msg;
    state.status = "error";
    log(`Teardown failed: ${msg}`);
  }
});

const PORT = parseInt(process.env.PORT || "3001", 10);
app.listen(PORT, () => {
  console.log(`Cognito Playground API running on http://localhost:${PORT}`);
});
