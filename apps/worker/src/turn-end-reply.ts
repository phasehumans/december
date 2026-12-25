import { SILENT_END_START } from '@december/agent'

/**
 * T1-B: every cloud turn that used tools ends with a few words for the user. The rule asks
 * for them; when a turn still ends with no text after its last step, the agent loop sends
 * SILENT_END_MESSAGE once and the answer to it is the turn's reply.
 */

export const TURN_END_PROMPT_LINE =
    'End every turn with a short message for the user. After a turn that changed files, write three short lines with these labels: "Changed:" what you changed and where, "Checked:" the commands you ran and their result, "Not checked:" what you could not verify and why, or "nothing". After a turn that changed no file, write 1-3 short sentences. Do not end a turn on a tool call.'

export const SILENT_END_MESSAGE = `${SILENT_END_START} If you changed files, write three short lines: "Changed:", "Checked:" and "Not checked:". If not, write 1-3 short sentences: what you did and what is left, if anything. Do not call tools.`
