// The two outside services the reader uses, and the only files that send anything off this computer. Both get content
// from chosen chats only. Errors carry a status and never the service's reply, which could repeat what was sent.
const fail = (who, status) => Object.assign(Error(`${who} answered ${status || 'nothing'}`), { status });

/** Reads a stretch of conversation and answers through one tool, so the answer is always the same shape. */
export function claude({ key, model = process.env.LAB_MODEL || 'claude-sonnet-5-6', fetch = globalThis.fetch }) {
  return async ({ system, content, tool }) => {
    let res;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 4096, system, tools: [tool], tool_choice: { type: 'tool', name: tool.name }, messages: [{ role: 'user', content }] }) });
    } catch { throw fail('The AI service', 0); }
    if (!res.ok) throw fail('The AI service', res.status);
    const body = await res.json(), used = body.content?.find(c => c.type === 'tool_use');
    if (!used) throw fail('The AI service', 422);
    return { answer: used.input, tokens: { in: body.usage?.input_tokens ?? 0, out: body.usage?.output_tokens ?? 0 } };
  };
}

/** A second voice service, to compare with the first on the same notes. It also takes notes longer than 30 seconds. */
export function openai({ key, model = process.env.LAB_VOICE_MODEL || 'gpt-transcribe', fetch = globalThis.fetch }) {
  return async audio => {
    const form = new FormData();
    form.set('file', new Blob([audio], { type: 'audio/ogg' }), 'note.ogg');
    form.set('model', model);
    let res;
    try { res = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form }); } catch { throw fail('The second voice service', 0); }
    if (!res.ok) throw fail('The second voice service', res.status);
    return { text: String((await res.json()).text ?? '').slice(0, 4000), lang: null };
  };
}

/** Writes down one voice note as it was spoken, Hindi and English mixed. Sarvam takes 30 seconds at most this way. */
export function sarvam({ key, fetch = globalThis.fetch }) {
  return async audio => {
    const form = new FormData();
    form.set('file', new Blob([audio], { type: 'audio/ogg' }), 'note.ogg');
    form.set('mode', 'codemix'); form.set('language_code', 'unknown');
    let res;
    try { res = await fetch('https://api.sarvam.ai/speech-to-text', { method: 'POST', headers: { 'api-subscription-key': key }, body: form }); } catch { throw fail('The voice service', 0); }
    if (!res.ok) throw fail('The voice service', res.status);
    const body = await res.json();
    return { text: String(body.transcript ?? '').slice(0, 4000), lang: typeof body.language_code === 'string' ? body.language_code.slice(0, 12) : null };
  };
}
