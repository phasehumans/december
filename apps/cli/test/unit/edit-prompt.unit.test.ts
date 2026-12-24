import { describe, expect, it } from 'bun:test'

import { editInEditor, editorCommand } from '../../src/utils/edit-prompt'

const onPosix = process.platform === 'win32' ? it.skip : it

describe('the prompt in the editor (C3)', () => {
    it('takes $VISUAL, then $EDITOR, then an editor that is installed', () => {
        expect(editorCommand({ VISUAL: 'code --wait', EDITOR: 'vim' }, 'linux')).toBe('code --wait')
        expect(editorCommand({ EDITOR: 'vim' }, 'linux')).toBe('vim')
        expect(editorCommand({}, 'win32')).toBe('notepad')
        expect(editorCommand({}, 'linux')).toContain('nano')
    })

    onPosix('returns the text as the editor saved it', async () => {
        const text = await editInEditor('hello', "sed -i.bak 's/hello/hello world/'")
        expect(text).toBe('hello world')
    })

    onPosix('rejects when the editor ends with an error', async () => {
        expect(editInEditor('hello', 'false')).rejects.toThrow('code 1')
    })
})
