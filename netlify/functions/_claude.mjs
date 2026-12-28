/* Shared call to Claude Haiku (Anthropic Messages API) for the weather summary
   headline and the "Ask the stations" chat box. No web search or tools: the
   model only sees the station snapshot it is given.

   Env vars:
     CLAUDE_API_KEY  required  Anthropic API key. Deliberately not named
                               ANTHROPIC_API_KEY, which Netlify's AI Gateway can
                               fill in by itself and bill as Netlify credits. */

export const DEFAULT_MODEL = "claude-haiku-5-5";
const ENDPOINT = "https://api.anthropic.com/v1/messages";

/* The API needs the first turn to come from the user; a clamped chat history
   can start with an assistant turn. */
export function startWithUser(messages) {
  const first = messages.findIndex((m) => m.role === "user");
  return first === -1 ? [] : messages.slice(first);
}

/* Returns { ok: true, text, usage } or { ok: false, status, detail }. */
export async function askClaude({ apiKey, model = DEFAULT_MODEL, system, messages, maxTokens }, fetchImpl = fetch) {
  const response = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      thinking: { type: "disabled" }, /* on by default, and it would use up max_tokens */
      system,
      messages: startWithUser(messages)
    })
  });

  if (!response.ok) {
    return { ok: false, status: response.status, detail: await response.text().catch(() => "") };
  }
  const data = await response.json().catch(() => null);
  const text = (data?.content || [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
  return { ok: true, text, usage: data?.usage ?? null };
}
