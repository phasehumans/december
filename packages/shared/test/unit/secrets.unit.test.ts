import { describe, expect, it } from 'bun:test'

import {
    SECRET_NAME_MAX,
    SECRET_VALUE_MAX,
    checkSecretName,
    checkSecretValue,
    checkTotpSecret,
    isReservedSecretName,
    isSandboxSecretName,
    toSecretName,
    toTotpSecret,
    maskSecretValues,
    secretRefName,
} from '../../src/secrets'

describe('secret names', () => {
    it('takes capital letters, digits and _, not a digit first', () => {
        for (const name of ['A', '_A', 'API_KEY', 'KEY_2', 'X'.repeat(SECRET_NAME_MAX)]) {
            expect(checkSecretName(name)).toBeNull()
        }
    })

    it('says why a name is refused', () => {
        expect(checkSecretName('')).toBe('Add a name.')
        expect(checkSecretName('X'.repeat(SECRET_NAME_MAX + 1))).toBe(
            `Use ${SECRET_NAME_MAX} characters or fewer.`
        )
        expect(checkSecretName('2FA')).toBe('Start the name with a letter or _.')
        expect(checkSecretName('api_key')).toBe('Use only A-Z, 0-9 and _ in the name.')
        expect(checkSecretName('A-B')).toBe('Use only A-Z, 0-9 and _ in the name.')
        expect(checkSecretName('PATH')).toBe('PATH is a system name. Use a different name.')
    })

    it('keeps the names of the shell, the loader, git and December', () => {
        for (const name of [
            'PATH',
            'HOME',
            'IFS',
            'BASH_ENV',
            'PS4',
            'LD_PRELOAD',
            'LD_AUDIT',
            'DECEMBER_RUN',
            'E2B_ACCESS_TOKEN',
            'GIT_ASKPASS',
            'GIT_CONFIG_COUNT',
            'BASH_FUNC_ls%%',
            '_',
        ]) {
            expect(isReservedSecretName(name)).toBe(true)
        }
        expect(isReservedSecretName('ld_preload')).toBe(true)
        for (const name of ['MY_PATH', 'GITHUB_TOKEN', 'NODE_ENV', 'DATABASE_URL', 'GIT_TOKEN']) {
            expect(isReservedSecretName(name)).toBe(false)
        }
    })

    it('lets an old row of any letter case into a sandbox, but no system name', () => {
        expect(isSandboxSecretName('lower_case')).toBe(true)
        expect(isSandboxSecretName('API_KEY')).toBe(true)
        for (const name of ['PATH', 'path', 'LD_PRELOAD', 'BAD NAME', '1A', '', 'A;B']) {
            expect(isSandboxSecretName(name)).toBe(false)
        }
    })

    it('puts a typed name in the form of a secret name', () => {
        expect(toSecretName(' stripe key ')).toBe('STRIPE_KEY')
        expect(toSecretName('my-api.key')).toBe('MY_API_KEY')
        expect(toSecretName('API_KEY')).toBe('API_KEY')
    })
})

describe('secret values', () => {
    it('takes a value up to the limit, with any characters but NUL', () => {
        expect(checkSecretValue('a')).toBeNull()
        expect(checkSecretValue(`it's "q" $x\nline`)).toBeNull()
        expect(checkSecretValue('a'.repeat(SECRET_VALUE_MAX))).toBeNull()
    })

    it('says why a value is refused', () => {
        expect(checkSecretValue('')).toBe('Add a value.')
        expect(checkSecretValue('  \n')).toBe('Add a value.')
        expect(checkSecretValue('a'.repeat(SECRET_VALUE_MAX + 1))).toBe(
            'Use 16,384 characters or fewer.'
        )
        expect(checkSecretValue('a\0b')).toBe('Remove the NUL characters from the value.')
    })
})

describe('test login 2FA key', () => {
    it('reads the setup key with spaces, dashes, padding and any case', () => {
        expect(toTotpSecret(' jbsw y3dp-ehpk 3pxp ')).toBe('JBSWY3DPEHPK3PXP')
        expect(toTotpSecret('JBSWY3DPEHPK3PXP====')).toBe('JBSWY3DPEHPK3PXP')
    })

    it('reads the key from the otpauth link of a QR code', () => {
        expect(
            toTotpSecret('otpauth://totp/App:qa%40app.dev?secret=jbswy3dpehpk3pxp&issuer=App')
        ).toBe('JBSWY3DPEHPK3PXP')
        expect(toTotpSecret('otpauth://totp/App?issuer=App')).toBe('')
    })

    it('takes a base32 key of 16 or more characters and says why others are refused', () => {
        expect(checkTotpSecret('JBSWY3DPEHPK3PXP')).toBeNull()
        expect(checkTotpSecret('')).toBe('Add the setup key.')
        for (const key of ['JBSWY3DP', 'JBSWY3DPEHPK3PX1', '123456']) {
            expect(checkTotpSecret(key)).toBe(
                'Use the setup key of the 2FA app: 16 or more letters A-Z and digits 2-7.'
            )
        }
    })
})

describe('a secret typed by its name', () => {
    it('reads the name only when the whole text is $NAME or ${NAME}', () => {
        expect(secretRefName('$TEST_LOGIN_PASSWORD')).toBe('TEST_LOGIN_PASSWORD')
        expect(secretRefName(' ${TEST_LOGIN_EMAIL} ')).toBe('TEST_LOGIN_EMAIL')
        expect(secretRefName('$app_pw')).toBe('app_pw')
    })

    it('leaves a text with a dollar sign as it is', () => {
        for (const text of [
            '$5',
            '$5.00',
            '$100 off',
            'costs $TOTAL',
            '$TOTAL and $TAX',
            '$TOTAL.',
            '$',
            '${}',
            '$$PID',
            'TEST_LOGIN_PASSWORD',
        ]) {
            expect(secretRefName(text)).toBeNull()
        }
    })

    it('writes a value as its name, the longer value first', () => {
        const envs = { PW: 'hunter22', LONG: 'hunter22-more', PIN: '123' }
        expect(maskSecretValues('a hunter22-more b hunter22 c 123', envs)).toBe(
            'a $LONG b $PW c 123'
        )
        expect(maskSecretValues('nothing here', envs)).toBe('nothing here')
        expect(maskSecretValues('hunter22', undefined)).toBe('hunter22')
    })
})
