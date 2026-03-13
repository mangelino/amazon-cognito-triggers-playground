export interface ExecutionResult {
  success: boolean;
  output: unknown;
  logs: LogEntry[];
  error?: string;
  duration: number;
}

export interface LogEntry {
  level: "log" | "warn" | "error" | "info";
  args: string[];
  timestamp: number;
}

export async function executeHandler(
  code: string,
  event: Record<string, unknown>
): Promise<ExecutionResult> {
  const logs: LogEntry[] = [];
  const start = performance.now();

  // Create a fake console that captures logs
  const fakeConsole = {
    log: (...args: unknown[]) =>
      logs.push({ level: "log", args: args.map(stringify), timestamp: performance.now() - start }),
    warn: (...args: unknown[]) =>
      logs.push({ level: "warn", args: args.map(stringify), timestamp: performance.now() - start }),
    error: (...args: unknown[]) =>
      logs.push({ level: "error", args: args.map(stringify), timestamp: performance.now() - start }),
    info: (...args: unknown[]) =>
      logs.push({ level: "info", args: args.map(stringify), timestamp: performance.now() - start }),
  };

  // Create a fake context
  const context = {
    functionName: "CognitoTriggerPlayground",
    functionVersion: "$LATEST",
    invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:playground",
    memoryLimitInMB: "128",
    awsRequestId: crypto.randomUUID(),
    logGroupName: "/aws/lambda/playground",
    logStreamName: "playground-stream",
    getRemainingTimeInMillis: () => 30000,
    callbackWaitsForEmptyEventLoop: true,
    done: () => {},
    fail: () => {},
    succeed: () => {},
  };

  try {
    // Deep clone the event so the user code can mutate it
    const eventClone = JSON.parse(JSON.stringify(event));

    // Wrap the code to extract the handler
    // Support both `exports.handler = ...` and `module.exports.handler = ...`
    const wrappedCode = `
      const exports = {};
      const module = { exports };
      ${code}
      return module.exports.handler || exports.handler;
    `;

    // eslint-disable-next-line no-new-func
    const getHandler = new Function("console", "JSON", "Math", "Date", "Promise", "setTimeout", "Error", wrappedCode);
    const handler = getHandler(fakeConsole, JSON, Math, Date, Promise, setTimeout, Error);

    if (typeof handler !== "function") {
      return {
        success: false,
        output: null,
        logs,
        error: "No handler function found. Make sure your code defines exports.handler.",
        duration: performance.now() - start,
      };
    }

    const result = await handler(eventClone, context);
    const duration = performance.now() - start;

    return { success: true, output: result, logs, duration };
  } catch (err) {
    const duration = performance.now() - start;
    const error = err instanceof Error ? err.message : String(err);
    return { success: false, output: null, logs, error, duration };
  }
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
