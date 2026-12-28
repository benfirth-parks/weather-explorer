import test from "node:test";
import assert from "node:assert/strict";
import { askClaude, DEFAULT_MODEL, startWithUser } from "../netlify/functions/_claude.mjs";

const args = { apiKey: "k", system: "rules", messages: [{ role: "assistant", content: "a" }, { role: "user", content: "q" }], maxTokens: 200 };

test("sends a Messages API request that starts with a user turn", async () => {
  let sent;
  const reply = await askClaude(args, async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ content: [{ type: "text", text: " Cold. " }], usage: { output_tokens: 2 } }));
  });
  assert.equal(sent.url, "https://api.anthropic.com/v1/messages");
  assert.equal(sent.init.headers["x-api-key"], "k");
  assert.equal(sent.body.model, DEFAULT_MODEL);
  assert.equal(sent.body.system, "rules");
  assert.deepEqual(sent.body.messages, [{ role: "user", content: "q" }]);
  assert.deepEqual(sent.body.thinking, { type: "disabled" });
  assert.equal("temperature" in sent.body, false);
  assert.deepEqual(reply, { ok: true, text: "Cold.", usage: { output_tokens: 2 } });
});

test("passes an API error back instead of throwing", async () => {
  const reply = await askClaude(args, async () => new Response("no credit", { status: 400 }));
  assert.deepEqual(reply, { ok: false, status: 400, detail: "no credit" });
});

test("a reply with no text is empty", async () => {
  const reply = await askClaude(args, async () => new Response(JSON.stringify({ content: [] })));
  assert.equal(reply.text, "");
});

test("history with no user turn gives no messages", () => {
  assert.deepEqual(startWithUser([{ role: "assistant", content: "a" }]), []);
});
