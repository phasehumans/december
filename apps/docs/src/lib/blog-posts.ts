interface BlogFrontmatter {
    title: string
    description: string
    publishDate: string
    currentSlug: string
}

export interface BlogPost {
    slug: string
    title: string
    desc: string
    date: string
    /** The date as shown on the blog, e.g. "10 nov": no year */
    shortDate: string
    timestamp: number
}

// "10 Nov 2026" to midnight UTC that day, so the date never shifts with the build machine's time zone.
// "Sept" is read as "Sep", which Date.parse does not read
export const parsePublishDate = (date: string) => {
    const local = new Date(Date.parse(date.replace('Sept', 'Sep')))
    return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate())
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// "10 nov": lowercase like the rest of /me, no year (the user asked). The <time datetime> keeps the full date
export const formatShortDate = (timestamp: number) => {
    const date = new Date(timestamp)
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`
}

// Read title, date, and slug from each post's frontmatter so every list always matches the posts.
// Lazy (not eager) on purpose: BlogLayout reads this list and every post imports BlogLayout,
// so an eager import here would be circular.
const postModules = import.meta.glob<{ frontmatter: BlogFrontmatter }>('../pages/blog/*.mdx')

/** All blog posts, newest first. */
export const loadBlogPosts = async (): Promise<BlogPost[]> => {
    const modules = await Promise.all(Object.values(postModules).map((load) => load()))
    return modules
        .map(({ frontmatter }) => {
            const timestamp = parsePublishDate(frontmatter.publishDate)
            return {
                slug: frontmatter.currentSlug,
                title: frontmatter.title,
                desc: frontmatter.description,
                date: frontmatter.publishDate,
                shortDate: formatShortDate(timestamp),
                timestamp,
            }
        })
        .sort((a, b) => b.timestamp - a.timestamp || a.slug.localeCompare(b.slug))
}
