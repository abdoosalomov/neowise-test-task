const TOPIC_LABELS = { delivery: "Доставка", pricing: "Цена", other: "Другое" };
const STATUS_TEXT = {
  loading: "Разбираем заявку…",
  invalid: "Введите текст заявки: пустую заявку разобрать нельзя.",
};

function isReady(body) {
  return (
    body?.status === "ready" &&
    Object.hasOwn(TOPIC_LABELS, body.topic) &&
    typeof body.draft === "string" &&
    body.draft.trim() !== ""
  );
}

export function render(view, state) {
  view.status.textContent = STATUS_TEXT[state.kind] ?? "";
  view.ready.hidden = state.kind !== "ready";
  view.topic.textContent = state.kind === "ready" ? TOPIC_LABELS[state.topic] : "";
  view.draft.textContent = state.kind === "ready" ? state.draft : "";
  view.manual.hidden = state.kind !== "manual";
  view.source.textContent = state.kind === "manual" ? state.text : "";
  for (const input of view.topicInputs) input.checked = false;
}

export function createTriage(view, request = fetch) {
  let latest = null;

  return async function submit(text) {
    latest?.abort();
    const controller = new AbortController();
    latest = controller;
    if (!text.trim()) return render(view, { kind: "invalid" });

    render(view, { kind: "loading" });
    let body = null;
    try {
      const reply = await request("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      body = await reply.json();
    } catch {
      body = null;
    }
    if (controller !== latest) return;

    if (body?.status === "invalid_input") return render(view, { kind: "invalid" });
    render(view, isReady(body) ? { kind: "ready", topic: body.topic, draft: body.draft } : { kind: "manual", text });
  };
}

export function mount(doc) {
  const $ = (selector) => doc.querySelector(selector);
  const form = $("form");
  const input = $("#message");
  const button = $("button[type=submit]");
  const submit = createTriage({
    status: $("#status"),
    ready: $("#ready"),
    topic: $("#topic"),
    draft: $("#draft"),
    manual: $("#manual"),
    source: $("#source"),
    topicInputs: doc.querySelectorAll("input[name=topic]"),
  });

  const syncButton = () => {
    button.disabled = !input.value.trim();
  };
  input.addEventListener("input", syncButton);
  syncButton();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit(input.value);
  });
}
