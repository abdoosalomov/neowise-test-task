import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { classify } from "./mock-ai.mjs";

const MODEL_TIMEOUT_MS = 300;
const TOPICS = new Set(["delivery", "pricing", "other"]);
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

const html = await readFile(new URL("./index.html", import.meta.url));
const app = await readFile(new URL("./app.mjs", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function log(requestId, status, reason) {
  console.info(JSON.stringify({ requestId, status, reason }));
}

async function readText(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    const { text } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return typeof text === "string" && text.trim() ? text : null;
  } catch {
    return null;
  }
}

function parseModelOutput(raw) {
  let output;
  try {
    output = JSON.parse(raw);
  } catch {
    return { reason: "bad_json" };
  }
  const keys = output && typeof output === "object" ? Object.keys(output).sort().join() : "";
  if (keys !== "draft,topic") return { reason: "bad_shape" };
  if (!TOPICS.has(output.topic)) return { reason: "bad_topic" };
  if (typeof output.draft !== "string" || !output.draft.trim()) return { reason: "empty_draft" };
  return { result: { topic: output.topic, draft: output.draft } };
}

// ponytail: relies on classify honoring the signal (the mock and fetch do); race it against the signal if a provider ignores it.
async function askModel(classifyText, text) {
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  try {
    return parseModelOutput(await classifyText(text, { signal }));
  } catch {
    return { reason: signal.aborted ? "timeout" : "model_error" };
  }
}

async function handleTriage(classifyText, request, response, requestId) {
  const text = await readText(request);
  if (text === null) {
    log(requestId, "invalid_input");
    return json(response, 400, { status: "invalid_input" });
  }
  const { reason, result } = await askModel(classifyText, text);
  if (reason) {
    log(requestId, "manual_review", reason);
    return json(response, 200, MANUAL_REVIEW);
  }
  log(requestId, "ready");
  return json(response, 200, { status: "ready", ...result });
}

export function createTriageServer(classifyText = classify) {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method === "GET" && request.url === "/app.mjs") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(app);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    const requestId = randomUUID();
    response.setHeader("X-Request-Id", requestId);
    try {
      await handleTriage(classifyText, request, response, requestId);
    } catch (error) {
      log(requestId, "server_error", error?.name);
      json(response, 500, { status: "server_error" });
    }
  });
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createTriageServer().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
