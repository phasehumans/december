/**
 * Pictures that the user pasted into the prompt of a terminal session. Each one is a file
 * in a temp folder of the process of the session. The model opens it with view_image, and
 * the folder is removed when the session ends.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** the folder of this process; it is made when the first picture is saved */
export const pastedPicturesDir = (): string =>
    path.join(os.tmpdir(), `december-pictures-${process.pid}`)

/** true for a file in the folder of this process */
export const isPastedPicture = (file: string): boolean =>
    path.dirname(path.resolve(file)) === path.resolve(pastedPicturesDir())

/**
 * The mention of a file for the prompt box, as the user types it (`@shot.png`). A path with
 * a space is put in quotes, so the mention does not end at the space.
 */
export const fileMention = (file: string): string => (/\s/.test(file) ? `@"${file}"` : `@${file}`)

/** removes the folder with all pasted pictures of this process */
export const removePastedPictures = (): void => {
    try {
        fs.rmSync(pastedPicturesDir(), { recursive: true, force: true })
    } catch {
        // Intentionally swallowed: the system clears its temp folder, and the exit must go on
    }
}
