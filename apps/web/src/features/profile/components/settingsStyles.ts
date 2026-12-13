// one look for every settings subpage, taken from the Connections and Sessions pages:
// - the page heading is the Connections heading (20px on desktop) with one grey line under
//   it, like "Manage and view all your sessions." on the Sessions page. phones show the
//   same heading in the page, and the top bar has only "Back"
// - a section heading inside a page is smaller than the page heading and larger than the
//   row text (16px, rows are 14px)
// - no divider lines. each section is a heading with one grey line, above a rounded box
//   that holds its rows. the box is a step lighter than the page and kept compact.
//   sections are 28px apart (26px on phones), so a heading sits nearer to its own box
// - the content column is as wide as the Connections column, so the heading sits at the
//   same place on every subpage
// - the Account page is the model. a list (secrets, keys, usage, history, apps) is a box
//   with the same surface as a section box, with a header band and a line between rows
export const pageTitleClass =
    'text-[20px] md:text-[18px] font-sans font-medium tracking-[-0.025em] text-[#D6D5C9] mb-1'
// one step brighter than the grey of row hints, so the lines under headings read easily
export const pageSubtitleClass = 'text-[13px] text-[#9A9998]'
export const sectionTitleClass = 'text-[16px] md:text-[15px] font-medium text-[#D6D5C9]'
export const sectionDescriptionClass = 'text-[13px] text-[#9A9998]'
/** the surface of every box on a settings page: a step lighter than the page */
export const boxSurfaceClass = 'bg-[#1F1F1F] border border-[#2A2A2A] rounded-xl'
/** the box around the rows of a section */
export const sectionBoxClass = `flex flex-col gap-2.5 ${boxSurfaceClass} px-4 py-3`
/** a list box: the same surface, with no padding, so rows and the header band reach the edge */
export const listBoxClass = `${boxSurfaceClass} overflow-hidden flex flex-col`
/** the header band of a list box, a step lighter than its rows */
export const listHeaderClass =
    'bg-[#252525] border-b border-[#2A2A2A] px-3.5 md:px-4 py-2.5 text-[12px] font-medium text-[#7B7A79]'
/** the rows of a list box, with one line between them */
export const listRowsClass = 'flex flex-col divide-y divide-[#2A2A2A]'
/** one row of a list box: a title with a grey note under it, and what the row can do */
export const listRowClass = 'flex items-center gap-3 px-3.5 md:px-4 py-3 text-[13px]'
export const listRowTitleClass = 'text-[#D6D5C9] font-medium truncate'
export const listRowNoteClass = 'text-[12px] text-[#7B7A79] truncate'
/** a blue text link inside a row (the "PDF" of a receipt) */
export const textLinkClass =
    'text-[#87B2F4] hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-default'
/** a quiet grey text button beside a value ("Change") */
export const quietLinkClass =
    'text-[12.5px] font-medium text-[#8F8E8D] hover:text-[#D6D5D4] transition-colors outline-none cursor-pointer'
/**
 * the desktop columns of the Secrets list, on the grid of the Usage table: name, use in, note
 * (the rest), updated and the ⋯ menu
 */
export const SECRETS_GRID =
    'grid grid-cols-[220px_130px_minmax(0,1fr)_90px_24px] items-center gap-x-3'
/**
 * the desktop columns of the API keys list: provider, key, models, checked, last used and the
 * ⋯ menu
 */
export const MODEL_KEYS_GRID =
    'grid grid-cols-[minmax(0,1fr)_110px_100px_90px_90px_24px] items-center gap-x-3'
/** the one grey line in an empty list box */
export const listEmptyClass = 'px-4 py-6 text-[13px] text-[#7B7A79]'
/** the two-part switch (1d 7d 30d, credits or keys): the look of ChoiceGroup on Account */
export const segmentGroupClass =
    'inline-flex items-center gap-1 bg-[#1a1a1a] p-0.5 rounded-lg border border-[#282828]'
export const segmentClass = (selected: boolean) =>
    `px-2.5 py-1 text-[12px] font-medium rounded-md transition-all whitespace-nowrap cursor-pointer ${
        selected ? 'bg-[#282828] text-white shadow-sm' : 'text-[#8F8E8D] hover:text-[#D6D5C9]'
    }`
/**
 * the outline button inside a row, beside a section heading and in an empty list (Edit, View,
 * Sign out, New rule). desktop: one small size, 28px tall. phones keep the larger size, for a finger
 */
const smallOutlineBase =
    'shrink-0 px-4 py-1.5 md:px-3 md:py-1 rounded-lg border border-[#383736] text-[13px] md:text-[12.5px] md:leading-[18px] md:font-medium hover:bg-[#242323] transition-colors cursor-pointer'
export const outlineButtonClass = `${smallOutlineBase} text-[#D6D5C9]`
/** the outline button beside a search box (Import, Add from GitHub): as tall as the search box and the blue button */
export const toolbarOutlineButtonClass =
    'shrink-0 px-4 py-1.5 rounded-lg border border-[#383736] text-[13px] text-[#D6D5C9] hover:bg-[#242323] transition-colors cursor-pointer'
/** the outline button of an action that deletes (Delete account): the same button with red text */
export const dangerOutlineButtonClass = `${smallOutlineBase} text-[#F87171]`
/** the space between the sections of a page, and under the page heading */
export const sectionGapClass = 'gap-[26px] md:gap-7'
export const sectionSpaceClass = 'mb-[26px] md:mb-7'
/** the one space between a list box and its pager */
export const pagerSpaceClass = 'mt-3'
export const blueButtonClass =
    'shrink-0 px-4 py-1.5 rounded-lg bg-[#87B2F4] text-[#100E12] hover:bg-[#A3C7FF] text-[13px] font-medium transition-colors cursor-pointer'

/** the one grey line under each page heading */
export const PAGE_SUBTITLES = {
    account: 'Your profile, preferences and sign-in.',
    pullRequests: 'How December opens and reviews pull requests.',
    sandbox: 'Cloud machines your sessions run on.',
    yourKeys: 'Your own model keys. Runs on them use no credits.',
    billing: 'Credits, limits and payments.',
    usage: 'Tokens and cost of every session.',
    members: 'Invite people to your team. Shared sessions and billing come later.',
    connections: 'Plugins, skills, MCPs and memory for your sessions.',
} as const
