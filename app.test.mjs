import { test } from "node:test";
import assert from "node:assert/strict";
import { createTriage } from "./app.mjs";

const READY = { status: "ready", topic: "delivery", draft: "Спасибо, доставим завтра." };
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

function fakeView() {
  const element = () => ({ textContent: "", hidden: true });
  return {
    status: element(),
    ready: element(),
    topic: element(),
    draft: element(),
    manual: element(),
    source: element(),
    topicInputs: [{ checked: false }, { checked: false }, { checked: false }],
  };
}

function fakeServer() {
  const calls = [];
  const request = (url, init) =>
    new Promise((resolve, reject) => {
      calls.push({ init, reject, reply: (body) => resolve({ json: async () => body }) });
    });
  return { calls, request };
}

test("при сбое старый черновик очищается и показывается заявка для ручного разбора", async () => {
  const view = fakeView();
  const server = fakeServer();
  const submit = createTriage(view, server.request);

  const first = submit("Когда доставка?");
  server.calls[0].reply(READY);
  await first;
  assert.equal(view.draft.textContent, READY.draft);
  assert.equal(view.ready.hidden, false);

  view.topicInputs[1].checked = true;
  const second = submit("Где заказ? [timeout]");
  server.calls[1].reply(MANUAL_REVIEW);
  await second;

  assert.equal(view.draft.textContent, "");
  assert.equal(view.topic.textContent, "");
  assert.equal(view.ready.hidden, true);
  assert.equal(view.manual.hidden, false);
  assert.equal(view.source.textContent, "Где заказ? [timeout]");
  assert.ok(view.topicInputs.every((input) => !input.checked));
});

test("черновик пропадает с экрана сразу после отправки новой заявки", async () => {
  const view = fakeView();
  const server = fakeServer();
  const submit = createTriage(view, server.request);

  const first = submit("Когда доставка?");
  server.calls[0].reply(READY);
  await first;
  submit("Сколько стоит?");

  assert.equal(view.draft.textContent, "");
  assert.equal(view.ready.hidden, true);
  assert.equal(view.status.textContent, "Разбираем заявку…");
});

test("запоздавший ответ старого запроса не перетирает ответ нового", async () => {
  const view = fakeView();
  const server = fakeServer();
  const submit = createTriage(view, server.request);

  const stale = submit("Старая заявка");
  const fresh = submit("Когда доставка?");
  assert.equal(server.calls[0].init.signal.aborted, true);

  server.calls[1].reply(READY);
  await fresh;
  server.calls[0].reply(MANUAL_REVIEW);
  await stale;

  assert.equal(view.draft.textContent, READY.draft);
  assert.equal(view.manual.hidden, true);
});

test("пустой ввод не уходит на сервер и показывает понятную ошибку", async () => {
  const view = fakeView();
  const server = fakeServer();
  const submit = createTriage(view, server.request);

  await submit("   \n ");

  assert.equal(server.calls.length, 0);
  assert.match(view.status.textContent, /Введите текст заявки/);
});

test("сетевая ошибка и неожиданный ответ API → ручной разбор, не успех", async () => {
  for (const fail of [
    (call) => call.reject(new TypeError("Failed to fetch")),
    (call) => call.reply({ status: "ready", topic: "refund", draft: "Ок" }),
  ]) {
    const view = fakeView();
    const server = fakeServer();
    const submit = createTriage(view, server.request);

    const pending = submit("Заявка");
    fail(server.calls[0]);
    await pending;

    assert.equal(view.manual.hidden, false);
    assert.equal(view.ready.hidden, true);
    assert.equal(view.draft.textContent, "");
  }
});
