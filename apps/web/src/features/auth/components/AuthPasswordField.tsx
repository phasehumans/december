import { Eye, EyeOff } from 'lucide-react'
import React from 'react'

import { authInputClass } from './authModalStyles'

type AuthPasswordFieldProps = Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'className'
> & {
    inputRef?: React.Ref<HTMLInputElement>
}

/** a password field of the sign-in pages with the eye that shows the password (U7) */
export const AuthPasswordField: React.FC<AuthPasswordFieldProps> = ({ inputRef, ...props }) => {
    const [showPassword, setShowPassword] = React.useState(false)
    return (
        <div className="relative">
            <input
                {...props}
                ref={inputRef}
                type={showPassword ? 'text' : 'password'}
                className={`${authInputClass} pr-9`}
            />
            <button
                type="button"
                onClick={() => setShowPassword((shown) => !shown)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                // A25: 22px to look at, 40px to tap on a touch screen
                className="tap-area [--tap:9px] absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#737373] hover:text-[#EDEDED] transition-colors cursor-pointer"
            >
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
        </div>
    )
}
