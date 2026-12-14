import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SavedDraft } from '../types'

const isBusy = atom({ plugin: 'prompt-master', key: 'isBusy' } as const, false)
const original = atom({ plugin: 'prompt-master', key: 'original' } as const, null as SavedDraft)

const SYSTEM = `You rewrite rough prompts into clear, effective prompts for an AI assistant.

Rules:
- Keep the person's intent, facts, names, numbers and tone. Never invent details, clients, deadlines or requirements they did not give.
- State the goal first, then context, then any constraints and the format of the answer they want.
- Fix typos and vague wording. Turn run-on thoughts into short sentences or a short list when that reads better.
- If something important is missing, add a short line asking the assistant to ask about it, rather than guessing.
- Keep it as short as it can be while still complete. A one-line ask stays short.
- Write in first person, as the person.
- Never use em dashes or double hyphens.
- Output ONLY the rewritten prompt. No preamble, no quotes, no explanation.`

async function rewrite($: EngineInterface, draft: string): Promise<string | null> {
  const r = await $.model.complete({
    model: 'sonnet',
    system: SYSTEM,
    prompt: `Rough prompt to rewrite:\n\n${draft}`,
    maxTokens: 2000,
  })
  if (!r.isAnswered) return null
  const text = r.text.trim()
  return text.length > 0 ? text : null
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-master',
      description: 'Rewrite a rough prompt into a better one: /prompt-master <your rough prompt>',
    })
    return next(e)
  })

  // Slash command fallback: /prompt-master <rough text> puts the rewrite in the box.
  on('command.run', { command: 'prompt-master' }, async ($, e) => {
    const draft = e.args.trim()
    if (!draft) return { text: 'Type your rough prompt after /prompt-master, or use the Prompt Master button above the box.' }
    const better = await rewrite($, draft)
    if (!better) return { text: 'Prompt Master could not reach the model. Try again.' }
    await update($, original, () => draft)
    await $.prompt.fill({ text: better, mode: 'replace' })
    return { text: 'Rewritten prompt is in the box. Edit it or hit send.' }
  })

  // Clear the undo once a prompt is sent.
  on('prompt.submit', async ($, e, next) => {
    void update($, original, () => null).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const busy = await read($, isBusy)
    const saved = await read($, original)
    const { Box, Button, Text } = $.ui.resolve(e)

    const run = async () => {
      if (await read($, isBusy)) return
      const { text } = await $.prompt.read()
      const draft = text.trim()
      if (!draft) {
        $.ui.toast('Type a rough prompt first, then hit Prompt Master.')
        return
      }
      await update($, isBusy, () => true)
      try {
        const better = await rewrite($, draft)
        if (!better) {
          $.ui.toast('Prompt Master could not reach the model. Try again.')
          return
        }
        await update($, original, () => text)
        const filled = await $.prompt.fill({ text: better, mode: 'replace' })
        if (!filled.isFilled) $.ui.toast('Could not put the rewrite in the box right now.')
      } finally {
        await update($, isBusy, () => false)
      }
    }

    const undo = async () => {
      const before = await read($, original)
      if (before === null) return
      await $.prompt.fill({ text: before, mode: 'replace' })
      await update($, original, () => null)
    }

    return (
      <Box>
        {busy ? (
          <Text dimColor>Prompt Master is rewriting your draft...</Text>
        ) : (
          <Button key="pm" label="✨ Prompt Master" onPress={run} />
        )}
        {!busy && saved !== null ? <Text> </Text> : null}
        {!busy && saved !== null ? <Button key="undo" label="Undo" onPress={undo} /> : null}
      </Box>
    )
  })
}
