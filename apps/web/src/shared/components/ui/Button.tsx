import React from 'react'

import { Spinner } from './Spinner'

import { cn } from '@/shared/lib/utils'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
    size?: 'sm' | 'md' | 'lg' | 'icon'
    isLoading?: boolean
    leftIcon?: React.ReactNode
    rightIcon?: React.ReactNode
}

export const Button: React.FC<ButtonProps> = ({
    className,
    variant = 'primary',
    size = 'md',
    isLoading = false,
    leftIcon,
    rightIcon,
    children,
    disabled,
    ...props
}) => {
    // the house buttons (D2): hex greys, no shadow. a filled or outline button gives under a
    // press (btn-press), the ghost button takes its hover colour
    const variants = {
        primary: 'btn-press bg-[#EDEDED] text-[#141414] hover:bg-white',
        secondary: 'btn-press bg-[#2A2928] text-[#D6D5C9] hover:bg-[#333231]',
        ghost: 'bg-transparent text-[#8F8E8D] hover:text-white hover:bg-white/[0.06] active:bg-white/[0.06]',
        danger: 'btn-press bg-transparent border border-[#5A2A2A] text-[#F87171] hover:bg-[#F87171]/[0.06]',
        outline:
            'btn-press bg-transparent border border-[#383736] text-[#D6D5C9] hover:bg-white/[0.04]',
    }

    const sizes = {
        sm: 'h-7 px-2.5 text-[12px] rounded-[8px]',
        md: 'h-8 px-3 text-[13px] rounded-[8px]',
        lg: 'h-9 px-4 text-[13px] rounded-[8px]',
        icon: 'h-7 w-7 p-0 rounded-md',
    }

    return (
        <button
            className={cn(
                'inline-flex items-center justify-center gap-1.5 font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none',
                variants[variant],
                sizes[size],
                className
            )}
            disabled={disabled || isLoading}
            {...props}
        >
            {isLoading && <Spinner dark={variant === 'primary'} />}
            {!isLoading && leftIcon && <span className="flex shrink-0">{leftIcon}</span>}
            {children}
            {!isLoading && rightIcon && <span className="flex shrink-0">{rightIcon}</span>}
        </button>
    )
}
