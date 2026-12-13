export class AppError extends Error {
    statusCode: number
    /** a machine-readable reason the web can tell apart (e.g. `no_credits`); sent in the body */
    code?: string

    constructor(message: string, statusCode = 500, code?: string) {
        super(message)
        this.statusCode = statusCode
        this.name = 'AppError'
        if (code) this.code = code
    }
}
