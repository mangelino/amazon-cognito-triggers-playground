export interface TriggerDefinition {
  name: string;
  description: string;
  triggerSource: string;
  defaultCode: string;
  sampleEvent: Record<string, unknown>;
}

const baseEvent = (triggerSource: string, extra: Record<string, unknown> = {}) => ({
  version: "1",
  region: "us-east-1",
  userPoolId: "us-east-1_EXAMPLE",
  userName: "testuser",
  callerContext: {
    awsSdkVersion: "aws-sdk-js-3.0.0",
    clientId: "1example23456789",
  },
  triggerSource,
  request: {
    userAttributes: {
      sub: "a1b2c3d4-5678-90ab-cdef-EXAMPLE11111",
      email: "testuser@example.com",
      email_verified: "true",
      name: "Test User",
    },
    ...extra,
  },
  response: {},
});

export const triggers: TriggerDefinition[] = [
  {
    name: "Pre Sign-up",
    triggerSource: "PreSignUp_SignUp",
    description:
      "Invoked before a new user is confirmed. Use it to accept/deny registration or auto-confirm/auto-verify.",
    defaultCode: `// Pre Sign-up trigger
// Return the modified event to auto-confirm or auto-verify the user
exports.handler = async (event, context) => {
  console.log("Pre Sign-up trigger invoked for:", event.userName);

  // Auto-confirm the user
  event.response.autoConfirmUser = true;

  // Auto-verify email
  event.response.autoVerifyEmail = true;

  // To reject sign-up, throw an error:
  // throw new Error("Sign-up not allowed");

  return event;
};`,
    sampleEvent: baseEvent("PreSignUp_SignUp", {
      validationData: { source: "web" },
    }),
  },
  {
    name: "Pre Authentication",
    triggerSource: "PreAuthentication_Authentication",
    description:
      "Invoked before authentication. Use it to implement custom validations or deny sign-in.",
    defaultCode: `// Pre Authentication trigger
// Validate custom conditions before allowing sign-in
exports.handler = async (event, context) => {
  console.log("Pre Authentication for:", event.userName);

  // Example: block certain users
  if (event.userName === "blocked_user") {
    throw new Error("User is blocked from signing in");
  }

  return event;
};`,
    sampleEvent: baseEvent("PreAuthentication_Authentication", {
      validationData: {},
    }),
  },
  {
    name: "Post Authentication",
    triggerSource: "PostAuthentication_Authentication",
    description:
      "Invoked after authentication. Use it for logging, analytics, or triggering downstream actions.",
    defaultCode: `// Post Authentication trigger
// Perform actions after successful authentication
exports.handler = async (event, context) => {
  console.log("Post Authentication for:", event.userName);
  console.log("User attributes:", JSON.stringify(event.request.userAttributes, null, 2));

  // Example: log sign-in event
  console.log("Sign-in successful at:", new Date().toISOString());

  return event;
};`,
    sampleEvent: baseEvent("PostAuthentication_Authentication"),
  },
  {
    name: "Post Confirmation",
    triggerSource: "PostConfirmation_ConfirmSignUp",
    description:
      "Invoked after a user is confirmed. Use it to send welcome emails, create user records in other systems, etc.",
    defaultCode: `// Post Confirmation trigger
// Perform actions after user confirmation
exports.handler = async (event, context) => {
  console.log("Post Confirmation for:", event.userName);

  // Example: log the new confirmed user
  console.log("New user confirmed:", {
    username: event.userName,
    email: event.request.userAttributes.email,
    timestamp: new Date().toISOString(),
  });

  // In a real scenario, you might:
  // - Send a welcome email via SES
  // - Create a record in DynamoDB
  // - Notify an SNS topic

  return event;
};`,
    sampleEvent: baseEvent("PostConfirmation_ConfirmSignUp"),
  },
  {
    name: "Pre Token Generation",
    triggerSource: "TokenGeneration_HostedAuth",
    description:
      "Invoked before token generation. Use it to add/suppress/override claims in the ID and access tokens.",
    defaultCode: `// Pre Token Generation trigger
// Customize ID and access token claims
exports.handler = async (event, context) => {
  console.log("Pre Token Generation for:", event.userName);

  // Add custom claims to the ID token
  event.response.claimsOverrideDetails = {
    claimsToAddOrOverride: {
      custom_role: "admin",
      custom_tier: "premium",
    },
    claimsToSuppress: ["email_verified"],
    groupOverrideDetails: {
      groupsToOverride: ["admin", "premium-users"],
    },
  };

  return event;
};`,
    sampleEvent: {
      ...baseEvent("TokenGeneration_HostedAuth"),
      response: {
        claimsOverrideDetails: null,
      },
    },
  },
  {
    name: "Custom Message",
    triggerSource: "CustomMessage_SignUp",
    description:
      "Invoked to customize an email or SMS message. Use it to personalize verification/confirmation messages.",
    defaultCode: `// Custom Message trigger
// Customize the message sent to the user
exports.handler = async (event, context) => {
  console.log("Custom Message trigger:", event.triggerSource);

  if (event.triggerSource === "CustomMessage_SignUp") {
    const code = event.request.codeParameter;
    event.response.smsMessage = "Welcome! Your code is " + code;
    event.response.emailSubject = "Welcome to Our App!";
    event.response.emailMessage = \`
      <h1>Welcome, \${event.request.userAttributes.name}!</h1>
      <p>Your verification code is: <strong>\${code}</strong></p>
      <p>Thanks for signing up.</p>
    \`;
  }

  return event;
};`,
    sampleEvent: baseEvent("CustomMessage_SignUp", {
      codeParameter: "{####}",
      linkParameter: "{##Click Here##}",
      usernameParameter: "testuser",
    }),
  },
  {
    name: "User Migration",
    triggerSource: "UserMigration_Authentication",
    description:
      "Invoked when a user doesn't exist in the pool but tries to sign in. Use it to migrate users from a legacy system.",
    defaultCode: `// User Migration trigger
// Migrate users from a legacy system
exports.handler = async (event, context) => {
  console.log("User Migration for:", event.userName);

  // Simulate looking up user in a legacy database
  const legacyUsers = {
    testuser: { email: "testuser@example.com", name: "Test User" },
  };

  const legacyUser = legacyUsers[event.userName];
  if (legacyUser && event.request.password === "legacy-password") {
    event.response.userAttributes = {
      email: legacyUser.email,
      email_verified: "true",
      name: legacyUser.name,
    };
    event.response.finalUserStatus = "CONFIRMED";
    event.response.messageAction = "SUPPRESS";
    console.log("User migrated successfully!");
  } else {
    throw new Error("Bad credentials for migration");
  }

  return event;
};`,
    sampleEvent: baseEvent("UserMigration_Authentication", {
      password: "legacy-password",
    }),
  },
  {
    name: "Define Auth Challenge",
    triggerSource: "DefineAuthChallenge_Authentication",
    description:
      "Defines the sequence of challenges for custom authentication flows.",
    defaultCode: `// Define Auth Challenge trigger
// Define the sequence of challenges
exports.handler = async (event, context) => {
  console.log("Define Auth Challenge");
  console.log("Previous sessions:", JSON.stringify(event.request.session));

  const session = event.request.session || [];

  if (session.length === 0) {
    // First challenge: ask for CUSTOM_CHALLENGE
    event.response.challengeName = "CUSTOM_CHALLENGE";
    event.response.issueTokens = false;
    event.response.failAuthentication = false;
  } else if (
    session.length === 1 &&
    session[0].challengeName === "CUSTOM_CHALLENGE" &&
    session[0].challengeResult === true
  ) {
    // Challenge answered correctly, issue tokens
    event.response.issueTokens = true;
    event.response.failAuthentication = false;
  } else {
    // Wrong answer, fail auth
    event.response.issueTokens = false;
    event.response.failAuthentication = true;
  }

  return event;
};`,
    sampleEvent: baseEvent("DefineAuthChallenge_Authentication", {
      session: [],
    }),
  },
  {
    name: "Create Auth Challenge",
    triggerSource: "CreateAuthChallenge_Authentication",
    description:
      "Creates a custom challenge (e.g., CAPTCHA, OTP). Called after Define Auth Challenge.",
    defaultCode: `// Create Auth Challenge trigger
// Generate a challenge for the user
exports.handler = async (event, context) => {
  console.log("Create Auth Challenge");

  if (event.request.challengeName === "CUSTOM_CHALLENGE") {
    // Generate a random 6-digit code
    const secretCode = Math.floor(100000 + Math.random() * 900000).toString();

    // In a real scenario, send this code via SMS/email
    console.log("Generated challenge code:", secretCode);

    event.response.publicChallengeParameters = {
      hint: "Enter the 6-digit code sent to your phone",
    };
    event.response.privateChallengeParameters = {
      answer: secretCode,
    };
    event.response.challengeMetadata = "CUSTOM_CHALLENGE_" + secretCode;
  }

  return event;
};`,
    sampleEvent: baseEvent("CreateAuthChallenge_Authentication", {
      challengeName: "CUSTOM_CHALLENGE",
      session: [],
    }),
  },
  {
    name: "Verify Auth Challenge",
    triggerSource: "VerifyAuthChallengeResponse_Authentication",
    description:
      "Verifies the user's response to a custom auth challenge.",
    defaultCode: `// Verify Auth Challenge Response trigger
// Check if the user's answer is correct
exports.handler = async (event, context) => {
  console.log("Verify Auth Challenge Response");

  const expectedAnswer = event.request.privateChallengeParameters.answer;
  const userAnswer = event.request.challengeAnswer;

  console.log("Expected:", expectedAnswer);
  console.log("User answered:", userAnswer);

  event.response.answerCorrect = (userAnswer === expectedAnswer);

  console.log("Answer correct:", event.response.answerCorrect);

  return event;
};`,
    sampleEvent: baseEvent("VerifyAuthChallengeResponse_Authentication", {
      privateChallengeParameters: { answer: "123456" },
      challengeAnswer: "123456",
    }),
  },
];
