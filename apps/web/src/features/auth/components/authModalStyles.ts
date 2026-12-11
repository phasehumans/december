// phones get 40px controls and 16px input text: iPhone Safari zooms the page when a
// focused input's text is under 16px.

export const authButtonClass =
    'relative w-full bg-[#1e1e1e] hover:bg-[#252525] text-white font-sans text-xs sm:text-[13px] font-medium h-10 sm:h-9 border border-[#2A2A2A] hover:border-[#3A3A3A] rounded-md flex items-center justify-center px-9 transition-all cursor-pointer disabled:opacity-50'

// disabled: a dark button like the others, not a half see-through white one
export const authPrimaryButtonClass =
    'w-full bg-[#EDEDED] hover:bg-white text-[#090a0f] font-sans text-xs sm:text-[13px] font-medium h-10 sm:h-9 border border-transparent rounded-md flex items-center justify-center transition-colors cursor-pointer disabled:cursor-default disabled:bg-[#1e1e1e] disabled:text-[#737373] disabled:border-[#2A2A2A]'

export const authInputClass =
    'w-full bg-[#141414] border border-[#2A2A2A] rounded-md h-10 sm:h-9 px-3 font-sans text-base sm:text-[13px] text-white placeholder-[#666666] outline-none focus:border-[#525252] transition-colors'

export const authTextLinkClass =
    'text-white hover:text-[#EDEDED] transition-colors cursor-pointer disabled:opacity-50'
