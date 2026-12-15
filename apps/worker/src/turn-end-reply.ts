/**
 * T1-B: every cloud turn that used tools ends with a few words for the user. The rule asks
 * for them; when a turn still ends with no text after its last step, the agent loop sends
 * SILENT_END_MESSAGE once and the answer to it is the turn's reply.
 */

export const TURN_END_PROMPT_LINE =
    'End every turn with 1-3 short sentences for the user: what you did and what is left. Do not end a turn on a tool call.'

export const SILENT_END_MESSAGE =
    'Your turn ended with no message for the user. Write 1-3 short sentences: what you did and what is left, if anything. Do not call tools.'
