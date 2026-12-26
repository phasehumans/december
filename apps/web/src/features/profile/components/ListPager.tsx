import { ChevronLeft, ChevronRight } from 'lucide-react'
import React from 'react'

import { PageSizeSelect } from './SettingsUi'

import { cn } from '@/shared/lib/utils'

/** the smallest choice of "Show" (see PageSizeSelect) */
const SMALLEST_PAGE_SIZE = 10

const pageButtonClass =
    'btn-press p-1.5 rounded-lg border border-[#383736] disabled:opacity-50 disabled:cursor-default hover:bg-[#191919] transition-colors bg-[#141414] text-[#D6D5C9] cursor-pointer'

/**
 * The footer of a settings list that the server pages (Usage, Billing history): "Show 10"
 * on the left, "1 of 3" and the two arrows on the right. A list of 10 rows or fewer has no
 * footer. Phones have no "Show" control, and the pager shows there only with a second page.
 * Every page keeps 12px between its list and this footer.
 */
export const ListPager: React.FC<{
    /** the count of every row, not of the rows on this page */
    total: number
    limit: number
    offset: number
    onOffsetChange: (offset: number) => void
    /** a new page size starts at the first page */
    onLimitChange: (limit: number) => void
    className?: string
}> = ({ total, limit, offset, onOffsetChange, onLimitChange, className }) => {
    // every row fits in the smallest page: no "Show 10", no "1 of 1". a page after the
    // first keeps its pager, so there is a way back
    if (total <= SMALLEST_PAGE_SIZE && offset === 0) return null

    const currentPage = Math.floor(offset / limit) + 1
    const totalPages = Math.max(Math.ceil(total / limit), 1)

    return (
        <div
            className={cn(
                'items-center justify-between',
                totalPages > 1 ? 'flex' : 'hidden md:flex',
                className
            )}
        >
            <div className="hidden md:flex">
                <PageSizeSelect value={limit} onChange={onLimitChange} />
            </div>

            <div className="flex items-center gap-4 text-[12.5px] text-[#7B7A79] font-medium ml-auto">
                <span>
                    {currentPage} of {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                    <button
                        type="button"
                        aria-label="Previous page"
                        onClick={() => onOffsetChange(Math.max(offset - limit, 0))}
                        disabled={offset === 0}
                        className={pageButtonClass}
                    >
                        <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                        type="button"
                        aria-label="Next page"
                        onClick={() => onOffsetChange(offset + limit)}
                        disabled={offset + limit >= total}
                        className={pageButtonClass}
                    >
                        <ChevronRight className="w-4 h-4" />
                    </button>
                </div>
            </div>
        </div>
    )
}
