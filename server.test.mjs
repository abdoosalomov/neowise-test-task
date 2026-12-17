import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createTriageServer } from "./server.mjs";
import { classify } from "./mock-ai.mjs";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
const modelCalls = [];
let fakeOutput = null;
const server = createTriageServer((text, options) => {
  modelCalls.push(text);
  return fakeOutput ?? classify(text, options);
});
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function post(body) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

const invalidBodies = {
  "пустая строка": '{"text":""}',
  "только пробелы": '{"text":"  \\n\\t "}',
  "нет поля text": "{}",
  "text не строка": '{"text":42}',
  "битый JSON": '{"text":',
  "JSON null": "null",
};

for (const [name, body] of Object.entries(invalidBodies)) {
  test(`пустой ввод: ${name} → 400 invalid_input, модель не вызывается`, async () => {
    modelCalls.length = 0;
    const reply = await post(body);
    assert.equal(reply.status, 400);
    assert.deepEqual(await reply.json(), { status: "invalid_input" });
    assert.equal(modelCalls.length, 0);
  });
}

test("таймаут модели → manual_review за ~300 мс, без зависания", async () => {
  const started = performance.now();
  const reply = await post('{"text":"Где заказ? [timeout]"}');
  const elapsed = performance.now() - started;
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), MANUAL_REVIEW);
  assert.ok(elapsed < 1000, `ответ шёл ${Math.round(elapsed)} мс`);
});

for (const marker of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`сбой имитатора ${marker} → manual_review`, async () => {
    const reply = await post(JSON.stringify({ text: `Заявка ${marker}` }));
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), MANUAL_REVIEW);
  });
}

const badShapes = {
  "лишнее поле": '{"topic":"other","draft":"Ок","extra":1}',
  "нет черновика": '{"topic":"other"}',
  "черновик не строка": '{"topic":"other","draft":42}',
  "массив вместо объекта": '["other","Ок"]',
};

for (const [name, output] of Object.entries(badShapes)) {
  test(`неверная схема ответа AI: ${name} → manual_review`, async (t) => {
    fakeOutput = output;
    t.after(() => {
      fakeOutput = null;
    });
    const reply = await post('{"text":"Обычная заявка"}');
    assert.deepEqual(await reply.json(), MANUAL_REVIEW);
  });
}

test("успешный путь → ready с темой и черновиком, есть X-Request-Id", async () => {
  const reply = await post('{"text":"Когда будет доставка?"}');
  assert.equal(reply.status, 200);
  assert.match(reply.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
  assert.deepEqual(await reply.json(), {
    status: "ready",
    topic: "delivery",
    draft: "Спасибо за обращение. Уточним детали заявки.",
  });
});
