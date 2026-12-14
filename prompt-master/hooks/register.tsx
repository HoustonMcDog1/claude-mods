import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SavedDraft } from '../types'

const isBusy = atom({ plugin: 'prompt-master', key: 'isBusy' } as const, false)
const isArmed = atom({ plugin: 'prompt-master', key: 'isArmed' } as const, false)
// The draft as typed, for Undo / Send original.
const original = atom({ plugin: 'prompt-master', key: 'original' } as const, null as SavedDraft)
// A rewrite the app would not take into the box: shown in the band instead.
const pending = atom({ plugin: 'prompt-master', key: 'pending' } as const, null as SavedDraft)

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

// Rewrite `draft`, then put it in the box; where the app will not take it,
// hold it in the band with Send buttons.
async function run($: EngineInterface, draft: string): Promise<void> {
  await update($, isBusy, () => true)
  try {
    const better = await rewrite($, draft)
    if (!better) {
      $.ui.toast('Prompt Master could not reach the model. Try again.')
      return
    }
    await update($, original, () => draft)
    const filled = await $.prompt.fill({ text: better, mode: 'replace' }).catch(() => null)
    if (filled && filled.isFilled) {
      await update($, pending, () => null)
    } else {
      await update($, pending, () => better)
    }
  } finally {
    await update($, isBusy, () => false)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-master',
      description: 'Rewrite a rough prompt into a better one: /prompt-master <your rough prompt>',
    })
    return next(e)
  })

  on('command.run', { command: 'prompt-master' }, async ($, e) => {
    const draft = e.args.trim()
    if (!draft) return { text: 'Type your rough prompt after /prompt-master, or use the Prompt Master button above the box.' }
    void run($, draft)
    return { text: 'Prompt Master is rewriting it.' }
  })

  // Armed: the next message is rewritten instead of sent.
  on('prompt.submit', async ($, e, next) => {
    const armed = await read($, isArmed).catch(() => false)
    if (armed && !e.command && e.text.trim()) {
      await update($, isArmed, () => false)
      void run($, e.text.trim())
      return { drop: 'Not sent. Prompt Master is rewriting it, and the new version will appear in the box below.' }
    }
    void update($, original, () => null).catch(() => undefined)
    void update($, pending, () => null).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const busy = await read($, isBusy)
    const armed = await read($, isArmed)
    const saved = await read($, original)
    const held = await read($, pending)
    const { Box, Button, Text } = $.ui.resolve(e)

    const press = async () => {
      if (await read($, isBusy)) return
      const { text } = await $.prompt.read()
      if (text.trim()) {
        await run($, text.trim())
        return
      }
      // The app did not share the draft: rewrite the next message instead.
      await update($, isArmed, () => true)
    }

    if (busy) {
      return <Box><Text dimColor>Prompt Master is rewriting your prompt...</Text></Box>
    }

    if (held !== null) {
      return (
        <Box flexDirection="column">
          <Text bold>Prompt Master rewrite:</Text>
          <Text>{held}</Text>
          <Box>
            <Button key="send" label="Send this" onPress={async () => {
              await update($, pending, () => null)
              await update($, original, () => null)
              void $.prompt.submit({ text: held })
            }} />
            <Text> </Text>
            {saved !== null ? (
              <Button key="orig" label="Send my original" onPress={async () => {
                await update($, pending, () => null)
                await update($, original, () => null)
                void $.prompt.submit({ text: saved })
              }} />
            ) : null}
            <Text> </Text>
            <Button key="close" label="Dismiss" onPress={() => update($, pending, () => null)} />
          </Box>
        </Box>
      )
    }

    if (armed) {
      return (
        <Box>
          <Text>✨ Type your rough prompt and press Enter. Prompt Master rewrites it instead of sending. </Text>
          <Button key="cancel" label="Cancel" onPress={() => update($, isArmed, () => false)} />
        </Box>
      )
    }

    return (
      <Box>
        <Button key="pm" label="✨ Prompt Master" onPress={press} />
        {saved !== null ? <Text> </Text> : null}
        {saved !== null ? (
          <Button key="undo" label="Undo" onPress={async () => {
            const before = await read($, original)
            if (before === null) return
            await $.prompt.fill({ text: before, mode: 'replace' })
            await update($, original, () => null)
          }} />
        ) : null}
      </Box>
    )
  })
}
