export interface FooterLink {
    label: string
    url: string
}

export interface BaseEmailOptions {
    previewText: string
    content: string
    supportEmail: string
    webUrl?: string
    footerLinks?: FooterLink[]
}

// Mail apps load the cloud picture and the fonts from the live site, also for mails sent in development
const ASSETS_URL = 'https://trydecember.com'

const SANS = `Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`
const MONO = `'Geist Mono', Menlo, Consolas, 'Courier New', monospace`

// Inline styles are the light theme. The classes are for the dark theme in renderBaseEmail.
export const emailHeading = (text: string) =>
    `<h1 class="text-primary" style="margin: 0 0 12px 0; font-family: 'Geist Pixel Square', ${SANS}; font-size: 26px; line-height: 32px; font-weight: 400; color: #090a0f;">${text}</h1>`

export const emailParagraph = (html: string) =>
    `<p class="text-secondary" style="margin: 0 0 16px 0; font-size: 15px; line-height: 24px; color: #52525b;">${html}</p>`

export const emailNote = (html: string) =>
    `<p class="text-muted" style="margin: 0; font-size: 13px; line-height: 20px; color: #64748b;">${html}</p>`

export const emailButton = (data: { label: string; url: string }) =>
    `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin: 6px 0 22px 0;"><tr><td class="btn" bgcolor="#090a0f" style="background-color: #090a0f;"><a class="btn-text" href="${data.url}" target="_blank" style="display: inline-block; padding: 10px 18px; font-size: 14px; line-height: 20px; font-weight: 500; color: #ffffff; text-decoration: none;">${data.label}</a></td></tr></table>`

/** One box for each digit. No spaces between the boxes, so the code copies as one number. */
export const emailCode = (code: string) =>
    `<div style="margin: 8px 0 20px 0; white-space: nowrap; font-size: 0; line-height: 0;">${[
        ...code,
    ]
        .map(
            (digit) =>
                `<span class="cell" style="display: inline-block; width: 38px; margin-right: 5px; border: 1px solid #cbd5e1; font-family: ${MONO}; font-size: 24px; line-height: 48px; font-weight: 500; text-align: center; color: #090a0f;">${digit}</span>`
        )
        .join('')}</div>`

/** The layout of every December email: a card on the blue clouds of the landing page. */
export const renderBaseEmail = ({
    previewText,
    content,
    supportEmail,
    footerLinks,
}: BaseEmailOptions): string => {
    const footerLinksHtml =
        footerLinks && footerLinks.length > 0
            ? `<p class="text-muted" style="margin: 0 0 8px 0; font-size: 13px; line-height: 20px; color: #64748b;">${footerLinks
                  .map(
                      (link) =>
                          `<a class="text-muted" href="${link.url}" target="_blank" style="color: #64748b; text-decoration: none;">${link.label}</a>`
                  )
                  .join(' &nbsp; ')}</p>`
            : ''
    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>December</title>
    <style>
      @font-face {
        font-family: 'Geist';
        src: url('${ASSETS_URL}/fonts/Geist-latin.woff2') format('woff2');
        font-weight: 100 900;
      }
      @font-face {
        font-family: 'Geist Mono';
        src: url('${ASSETS_URL}/fonts/GeistMono-latin.woff2') format('woff2');
        font-weight: 100 900;
      }
      @font-face {
        font-family: 'Geist Pixel Square';
        src: url('${ASSETS_URL}/fonts/GeistPixel-Square.woff2') format('woff2');
      }
    </style>
    <style>
      :root {
        color-scheme: light dark;
        supported-color-schemes: light dark;
      }
      body {
        margin: 0;
        padding: 0;
        width: 100% !important;
        -webkit-text-size-adjust: 100%;
        -ms-text-size-adjust: 100%;
      }
      @media (max-width: 480px) {
        .clouds {
          padding: 36px 14px !important;
        }
        .card {
          padding: 24px 20px !important;
        }
      }
      @media (max-width: 374px) {
        .cell {
          width: 32px !important;
        }
      }
      @media (prefers-color-scheme: dark) {
        .page,
        .card {
          background-color: #141414 !important;
        }
        .cell {
          border-color: #3d3d3d !important;
        }
        .box,
        .footer {
          border-color: #2a2a2a !important;
        }
        .text-primary,
        .cell {
          color: #fafafa !important;
        }
        .text-secondary {
          color: #a6a6a6 !important;
        }
        .text-muted {
          color: #929292 !important;
        }
        .btn {
          background-color: #fafafa !important;
        }
        .btn-text {
          color: #090a0f !important;
        }
      }
    </style>
  </head>
  <body class="page" style="margin: 0; padding: 0; background-color: #ffffff; color: #090a0f; font-family: ${SANS}; -webkit-font-smoothing: antialiased;">
    <!-- Hidden Preheader -->
    <div style="display: none; font-size: 1px; color: #ffffff; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden;">
      ${previewText}
      &#847; &zwnj; &nbsp; &#8199; &shy; &#847; &zwnj; &nbsp; &#8199; &shy; &#847; &zwnj; &nbsp; &#8199; &shy; &#847; &zwnj; &nbsp; &#8199; &shy;
    </div>

    <table class="page" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="background-color: #ffffff;">
      <tr>
        <!-- The clouds are a see-through picture, so they work on a light and a dark background -->
        <td class="clouds" align="center" background="${ASSETS_URL}/email/clouds.png" style="padding: 56px 24px; background-image: url('${ASSETS_URL}/email/clouds.png'); background-position: top center; background-repeat: repeat; background-size: 1200px 1200px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 500px; margin: 0 auto; text-align: left;">
            <tr>
              <td class="card" bgcolor="#ffffff" style="padding: 28px 32px; background-color: #ffffff;">
                ${content}
                <div class="footer" style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #e2e8f0;">
                  ${footerLinksHtml}
                  <p class="text-muted" style="margin: 0; font-family: ${MONO}; font-size: 13px; line-height: 20px; color: #64748b;"><a class="text-muted" href="mailto:${supportEmail}" style="color: #64748b; text-decoration: none;">${supportEmail}</a></p>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}
