/**
 * A cloud run that ends before the task is done, and waits for the user (ST1-B, ST6-B).
 *
 * - `step_limit`: the run used all its model turns. The chat shows "Step limit reached"
 *   with Continue, which sends `CONTINUE_PROMPT` as a normal message.
 * - `question`: the agent asked with ask_question and nobody answered while the run could
 *   wait. The run parks: the question stays open in the chat, and the answer goes out as
 *   a normal message, which starts the next run.
 *
 * Such a run is not a normal finish: no pull request opens, and the user gets no
 * "finished" notification. The worker sends its AgentEnd with `waiting` set.
 */

export type RunWaiting = 'step_limit' | 'question'

/** the message that goes on with the work: Continue at the step limit, a worker restart */
export const CONTINUE_PROMPT = 'Continue'

/**
 * The result of an ask_question call that nobody answered while the run could wait. The
 * agent reads it, the run ends after this turn, and the web reads it to keep the question
 * open for an answer.
 */
export const PARKED_QUESTION_RESULT =
    'No answer yet. The question stays open in the chat and this run ends here. The answer of the user comes as their next message: go on from it.'

/** true for the result of an ask_question call that is parked */
export const isParkedQuestionResult = (output: unknown): boolean =>
    typeof output === 'string' && output.trim() === PARKED_QUESTION_RESULT

/** the `waiting` value of an AgentEnd event, or null when the run ended as usual */
export const readRunWaiting = (value: unknown): RunWaiting | null =>
    value === 'step_limit' || value === 'question' ? value : null
