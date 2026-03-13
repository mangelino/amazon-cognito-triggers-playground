import { useState, useCallback, useRef } from "react";
import Editor from "@monaco-editor/react";
import { triggers, type TriggerDefinition } from "./data/triggers";
import { executeHandler, type ExecutionResult } from "./utils/executor";
import LivePanel from "./components/LivePanel";

type RightPanel = "sandbox" | "live";

function App() {
  const [selectedTrigger, setSelectedTrigger] = useState<TriggerDefinition>(triggers[0]);
  const [code, setCode] = useState(triggers[0].defaultCode);
  const [eventJson, setEventJson] = useState(JSON.stringify(triggers[0].sampleEvent, null, 2));
  const [result, setResult] = useState<ExecutionResult | null>(null);
  const [running, setRunning] = useState(false);
  const [activeOutputTab, setActiveOutputTab] = useState<"result" | "logs">("result");
  const [rightPanel, setRightPanel] = useState<RightPanel>("sandbox");
  const codeRef = useRef(code);
  const eventRef = useRef(eventJson);

  codeRef.current = code;
  eventRef.current = eventJson;

  const handleTriggerChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const trigger = triggers.find((t) => t.triggerSource === e.target.value)!;
    setSelectedTrigger(trigger);
    setCode(trigger.defaultCode);
    setEventJson(JSON.stringify(trigger.sampleEvent, null, 2));
    setResult(null);
  }, []);

  const handleExecute = useCallback(async () => {
    setRunning(true);
    try {
      const event = JSON.parse(eventRef.current);
      const res = await executeHandler(codeRef.current, event);
      setResult(res);
      setActiveOutputTab(res.success ? "result" : "logs");
    } catch (err) {
      setResult({
        success: false,
        output: null,
        logs: [],
        error: `Invalid event JSON: ${err instanceof Error ? err.message : String(err)}`,
        duration: 0,
      });
    } finally {
      setRunning(false);
    }
  }, []);

  const handleResetCode = useCallback(() => {
    setCode(selectedTrigger.defaultCode);
  }, [selectedTrigger]);

  const handleResetEvent = useCallback(() => {
    setEventJson(JSON.stringify(selectedTrigger.sampleEvent, null, 2));
  }, [selectedTrigger]);

  return (
    <div className="h-screen flex flex-col bg-gray-950 text-gray-100">
      {/* Header */}
      <header className="flex items-center justify-between px-5 py-3 bg-gray-900 border-b border-gray-800">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-orange-500 to-amber-600 flex items-center justify-center text-sm font-bold">
            C
          </div>
          <h1 className="text-lg font-semibold tracking-tight">Cognito Triggers Playground</h1>
        </div>
        <div className="flex items-center gap-3">
          {/* Mode toggle */}
          <div className="flex bg-gray-800 rounded-lg border border-gray-700 p-0.5">
            <button
              onClick={() => setRightPanel("sandbox")}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                rightPanel === "sandbox" ? "bg-gray-600 text-white" : "text-gray-400 hover:text-gray-300"
              }`}
            >
              Sandbox
            </button>
            <button
              onClick={() => setRightPanel("live")}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                rightPanel === "live" ? "bg-emerald-700 text-white" : "text-gray-400 hover:text-gray-300"
              }`}
            >
              Live AWS
            </button>
          </div>

          <select
            value={selectedTrigger.triggerSource}
            onChange={handleTriggerChange}
            className="bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50 cursor-pointer"
          >
            {triggers.map((t) => (
              <option key={t.triggerSource} value={t.triggerSource}>
                {t.name}
              </option>
            ))}
          </select>
          {rightPanel === "sandbox" && (
            <button
              onClick={handleExecute}
              disabled={running}
              className="bg-orange-600 hover:bg-orange-500 disabled:opacity-50 disabled:cursor-not-allowed text-white px-4 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2"
            >
              {running ? (
                <span className="inline-block w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <span className="text-xs">&#9654;</span>
              )}
              {running ? "Running..." : "Execute"}
            </button>
          )}
        </div>
      </header>

      {/* Trigger description */}
      <div className="px-5 py-2 bg-gray-900/50 border-b border-gray-800 text-sm text-gray-400">
        <span className="text-gray-500 font-mono text-xs mr-2">{selectedTrigger.triggerSource}</span>
        {selectedTrigger.description}
      </div>

      {/* Main content */}
      <div className="flex-1 flex min-h-0">
        {/* Left: Code editor */}
        <div className="flex-1 flex flex-col min-w-0 border-r border-gray-800">
          <div className="flex items-center justify-between px-3 py-1.5 bg-gray-900/80 border-b border-gray-800">
            <span className="text-xs font-medium text-gray-400 uppercase tracking-wider">Lambda Handler</span>
            <button onClick={handleResetCode} className="text-xs text-gray-500 hover:text-gray-300 transition-colors">
              Reset
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <Editor
              height="100%"
              defaultLanguage="javascript"
              value={code}
              onChange={(v) => setCode(v || "")}
              theme="vs-dark"
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                lineNumbers: "on",
                scrollBeyondLastLine: false,
                padding: { top: 12 },
                wordWrap: "on",
                tabSize: 2,
              }}
            />
          </div>
        </div>

        {/* Right panel */}
        <div className="w-[480px] flex flex-col min-h-0">
          {rightPanel === "sandbox" ? (
            <SandboxPanel
              eventJson={eventJson}
              setEventJson={setEventJson}
              handleResetEvent={handleResetEvent}
              result={result}
              activeOutputTab={activeOutputTab}
              setActiveOutputTab={setActiveOutputTab}
            />
          ) : (
            <LivePanel
              currentTriggerSource={selectedTrigger.triggerSource}
              currentCode={code}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function SandboxPanel({
  eventJson,
  setEventJson,
  handleResetEvent,
  result,
  activeOutputTab,
  setActiveOutputTab,
}: {
  eventJson: string;
  setEventJson: (v: string) => void;
  handleResetEvent: () => void;
  result: ExecutionResult | null;
  activeOutputTab: "result" | "logs";
  setActiveOutputTab: (v: "result" | "logs") => void;
}) {
  return (
    <>
      {/* Event editor */}
      <div className="flex-1 flex flex-col min-h-0 border-b border-gray-800">
        <div className="flex items-center justify-between px-3 py-1.5 bg-gray-900/80 border-b border-gray-800">
          <span className="text-xs font-medium text-gray-400 uppercase tracking-wider">Event Payload</span>
          <button onClick={handleResetEvent} className="text-xs text-gray-500 hover:text-gray-300 transition-colors">
            Reset
          </button>
        </div>
        <div className="flex-1 min-h-0">
          <Editor
            height="100%"
            defaultLanguage="json"
            value={eventJson}
            onChange={(v) => setEventJson(v || "")}
            theme="vs-dark"
            options={{
              minimap: { enabled: false },
              fontSize: 12,
              lineNumbers: "off",
              scrollBeyondLastLine: false,
              padding: { top: 8 },
              wordWrap: "on",
              tabSize: 2,
              folding: true,
            }}
          />
        </div>
      </div>

      {/* Output */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="flex items-center gap-1 px-3 py-1.5 bg-gray-900/80 border-b border-gray-800">
          <button
            onClick={() => setActiveOutputTab("result")}
            className={`text-xs font-medium px-2 py-0.5 rounded transition-colors ${
              activeOutputTab === "result"
                ? "bg-gray-700 text-gray-200"
                : "text-gray-500 hover:text-gray-300"
            }`}
          >
            Result
          </button>
          <button
            onClick={() => setActiveOutputTab("logs")}
            className={`text-xs font-medium px-2 py-0.5 rounded transition-colors ${
              activeOutputTab === "logs"
                ? "bg-gray-700 text-gray-200"
                : "text-gray-500 hover:text-gray-300"
            }`}
          >
            Logs{result && result.logs.length > 0 && (
              <span className="ml-1 text-[10px] bg-gray-600 px-1 rounded-full">{result.logs.length}</span>
            )}
          </button>
          {result && (
            <span className={`ml-auto text-[10px] font-mono ${result.success ? "text-green-400" : "text-red-400"}`}>
              {result.success ? "SUCCESS" : "ERROR"} &middot; {result.duration.toFixed(1)}ms
            </span>
          )}
        </div>
        <div className="flex-1 overflow-auto p-3 font-mono text-xs">
          {!result ? (
            <p className="text-gray-600 text-center mt-8">Click Execute to run the trigger</p>
          ) : activeOutputTab === "result" ? (
            <ResultView result={result} />
          ) : (
            <LogsView result={result} />
          )}
        </div>
      </div>
    </>
  );
}

function ResultView({ result }: { result: ExecutionResult }) {
  if (result.error) {
    return (
      <div className="text-red-400">
        <div className="text-red-500 font-semibold mb-1">Error</div>
        <pre className="whitespace-pre-wrap">{result.error}</pre>
      </div>
    );
  }

  return (
    <pre className="whitespace-pre-wrap text-green-300">
      {JSON.stringify(result.output, null, 2)}
    </pre>
  );
}

function LogsView({ result }: { result: ExecutionResult }) {
  if (result.logs.length === 0 && !result.error) {
    return <p className="text-gray-600 text-center mt-4">No logs captured</p>;
  }

  return (
    <div className="space-y-0.5">
      {result.logs.map((log, i) => (
        <div
          key={i}
          className={`flex gap-2 py-0.5 ${
            log.level === "error"
              ? "text-red-400"
              : log.level === "warn"
              ? "text-yellow-400"
              : "text-gray-300"
          }`}
        >
          <span className="text-gray-600 shrink-0 w-14 text-right">{log.timestamp.toFixed(1)}ms</span>
          <span className="whitespace-pre-wrap">{log.args.join(" ")}</span>
        </div>
      ))}
      {result.error && (
        <div className="flex gap-2 py-0.5 text-red-400 mt-1 pt-1 border-t border-gray-800">
          <span className="text-gray-600 shrink-0 w-14 text-right">throw</span>
          <span>{result.error}</span>
        </div>
      )}
    </div>
  );
}

export default App;
