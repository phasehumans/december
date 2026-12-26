## [0.4.29] - 2026-12-26

### Features

- One page socket, account memory and skills, /cloud, time worked, vertex us and eu
- _(docs,shared)_ All skills page, git-guardrails and using-december-skills (#675)
- _(server,web,worker,cli)_ Sign in to mcp servers with oauth, 11 new plugins (#671)
- _(server,web,worker)_ The running filter shows sessions with a computer that is on

### Bug Fixes

- _(web)_ No computer line in the phone chat, computer window stays above the iphone home bar
- _(server,web)_ Remove pull request viewed boxes, skip the old github token column (#656)
- _(database)_ Drop the old github token column (#656)
- _(worker)_ Screen benchmark cleanup no longer stops its own shell (#667)
- _(web)_ The plugins page works with a server from before the sign-in (#671)
- _(web)_ The admin panel says changed credits, not added
- _(ci)_ Publish daily model details with the checkout login
- _(ci)_ The windows cli tests do not hang on a server that never answers
- _(cli)_ The shared sign-in test does not need an order of folders (#671)
- _(tools)_ The file mode test skips windows (#671)
- _(cli)_ The account skills test passes with the temp folder of windows
- _(worker,web)_ A resume with no free computer stays paused and says why

### Miscellaneous Tasks

- A deploy waits for ci of the same commit, provider tests run in their own job
- Merge origin/main

## [0.4.28] - 2026-12-25

### Features

- _(cli)_ Download ripgrep when the computer has none
- _(agent)_ Tell the model when it opens one file again and again
- _(server,cli)_ The cost of a cloud session shows in the agents preview (#672)
- December skills and plugins, installable web app, no plan sign-in for anthropic
- _(shared,tools)_ Plugin catalog from skills v0.0.2 (#712)
- Credit fee, mouse selection, pictures, pr checks, claude on vertex, cloud fixes

### Bug Fixes

- _(cli,tools)_ Make the tests pass on the ci machines (#703)
- _(cli)_ Wait for the background task in its test, not a fixed time (#703)
- _(providers,server,agent,cli)_ A long silent thought is not a quiet model
- _(cli,shared)_ The safety checks see the calls of the model
- _(web,worker,server)_ A stop shows at once, and the waiting line names the computer while it starts (#670, #677)
- _(worker)_ Browser tests run in the chrome on the screen, and pictures wait for a css transition (#679, #681)
- _(worker)_ The terminal replay starts at a clean place, old claims are removed (#664)
- _(cli,agent,tools)_ The terminal agent can ask a question, search without rg, check @problems and fill in react forms (#706)
- _(web)_ The pull requests tab counts late pull requests, and offers none with no repository (#680, #686)

### Testing

- _(cli,tools)_ Put fakes back, so the order of the test files does not matter

### Miscellaneous Tasks

- Use the bun version of package.json in every workflow
- _(release)_ V0.4.28

## [0.4.27] - 2026-12-24

### Features

- New tagline, a coding agent with its own computer
- Cloud agent clip popup and crew row on the landing page, home prompt text fix
- _(docs)_ Crew row on phones with the name, plain soon tag on all sizes
- Delete idle e2b computers, wait when e2b is full, archive after 1/7/15 days
- _(web)_ Join waitlist button on the super crew card, phone back goes to the list
- Free plan for users at $0, out of credits card, usage row dialog, chat sync fixes
- Faster cloud agent: early computer start, short clone, repo setup, batched screen steps
- 22 more own-key providers, custom provider removed, github connect fixes
- 22 more own-key providers, custom provider removed (#690)
- _(tui,agent,cli)_ Steer prompts into the running turn
- _(tui,agent,cli)_ Send a steered prompt now with ctrl+shift+enter
- _(docs,web)_ Landing faq to 5, one icon per provider logo, signed-in redirect, calmer phone hero
- _(worker)_ Save the time of a thought (#658)
- _(server,web)_ Read only the hidden lines the changes tab asks for (#659)
- _(web)_ Post a changes tab review on the pull request too (#660)
- _(worker,server,web)_ Suggest setup commands, run .december/setup.sh (#692)
- 3 running computers, safe computer stops, plugin zip upload and fixes
- _(evals)_ Run terminal tasks with a real model under a cost limit (#704)
- _(tui,cli,agent)_ Steady chat with real thoughts, new prompt keys, offline wait

### Bug Fixes

- _(docs)_ Move a comment out of the popup's expression so astro check passes
- Review fixes for pr 690
- _(server,database)_ Credits only for captured razorpay payments, unarchive sticks
- _(server,worker)_ Stop reading the old plain text github tokens (#656)
- _(cli,agent,tools)_ Fix the problems of a real terminal session (#693)
- _(cli,agent,tools)_ Run the tests in ci on linux and windows (#703)

### Testing

- Deprecated model tests use a model models.dev still lists
- Web search usage now carries the model, search count and kind
- Deprecated model tests use a model models.dev still lists (#691)

### Miscellaneous Tasks

- _(docs)_ Better google results, no open source wording
- _(release)_ V0.4.27

## [0.4.26] - 2026-12-20

### Features

- Super crew office and people redrawn in fine pixels
- Cli /agents screen for local and cloud sessions, with pending work

### Miscellaneous Tasks

- Release commits authored by trydecember[bot], no ai co-author trailers
- _(release)_ V0.4.26

## [0.4.25] - 2026-12-17

### Features

- _(computer)_ Computer is for the agent, runs work until done, test login, new desktop live
- Agent quality pass, search modal actions, cli installers, model data sync
- Computer start screen, /workspace start folder, more own-key providers, one readme picture
- New email design, readme and seo pass, cli installer fixes, slash commands cleanup
- Chat and workspace polish, computer on ubuntu 24.04, screen takes the tab size

### Bug Fixes

- _(ci)_ Installer check no longer fails on a missing shell file
- _(ci)_ Installer test server listens on loopback and is waited for

### Testing

- _(providers)_ Drop the context window check for a model the sync removed

### Miscellaneous Tasks

- _(sandbox)_ Track the sandbox desktop scripts
- _(sandbox)_ Mark the sandbox desktop scripts as executable
- _(release)_ V0.4.25

## [0.4.24] - 2026-12-14

### Features

- _(docs)_ Navbar docs and github as text, total downloads in heading, all providers link and list
- _(chat)_ Worded error cards, smoother worked and thought folds, chat spacing and motion
- _(workspace)_ Compact prompt box and editor tab with save to the sandbox
- _(workspace)_ Computer, artifacts and terminal tabs, pr review, announcements
- _(editor)_ Ide layout with explorer, tabs, search and file actions
- _(editor)_ Real ide features and a look that matches the workspace tabs
- _(computer)_ Fix connection lost, one computer tab, start/pause, saved logins and recordings
- _(workspace)_ Computer tab rebuild, new computer desktop, repo git flow and ui fixes

### Miscellaneous Tasks

- _(release)_ V0.4.24

## [0.4.23] - 2026-12-12

### Features

- _(docs)_ Refund and contact pages, terms billing update, announcements from /admin
- _(githubapp,worker)_ December github app runs as sessions, pr review, settings (#568)
- _(web)_ Side list keys in the prompt box menus, web slash commands in the docs (#634)
- _(web)_ /open shows a session file in a file tab (#634)
- Prompt box backend for #632 and the shared checkout's other work
- Settings backends, skills and mcp in cloud runs, spend limits, team base, real stop
- Turn team accounts off, hide the members page and the invite page (#640)
- _(docs)_ Add user quotes under built in public, update /me work and projects
- _(docs)_ Add a blue quote mark above each landing quote
- _(cli,tui,providers)_ Add local ollama provider with auto-detection and setup (#651)
- _(admin)_ Secure admin panel with authenticator, new tabs, analytics, system and cloudflare
- Inbox and email review, pull requests fixes, session dialogs, home tabs, deploy migrations
- _(docs)_ Blog lives on /me, minimal post pages, new posts; pull request page fixes
- _(settings)_ Account, defaults and pull requests pages review
- _(settings, connections)_ Settings pages pass, connections end to end, cloud agents.md
- _(web, server)_ Session prompt box like home, pull request on ask, connections 4 tabs
- _(cloud)_ Pick model and reasoning level, credits run claude only, saved conversation
- Password sign-in, workspace chat review, object storage cleanup, cli fixes
- Env driven limits and timeouts, real tui and web on landing, readme images
- _(workspace)_ Computer and terminal tabs, rounded panel, fixed tabs, ui review rounds 1-2
- _(workspace)_ Changes tab without file tree, plain file names, phone session menu, prompt strip
- Wide screen zoom for web and landing, sign in button in navbar, static black hero heading
- Landing tools and pricing sections, site audit fixes, 404 page, auth and settings updates
- _(docs)_ How it works section, pricing rework, docs page list and legal text from the code

### Bug Fixes

- _(auth)_ Keep active users signed in, retire replaced tokens, drop the chatgpt stub
- _(docs)_ Type the /me projects list so the optional mobile summary passes typecheck
- _(sessions)_ Sessions page bug hunt, remove download zip, archive confirm, tests
- _(github)_ Link github installs after connect, show why a link fails, localhost forward
- _(deploy)_ Keep retrying the health check while the server starts
- _(docs)_ Blog subscribe comment broke the type check
- _(providers)_ Anthropic stream test skips heartbeat chunks

### Miscellaneous Tasks

- _(web)_ Remove the sample auto top-up section from billing (#638)
- _(docs)_ Update sachin's quote on the landing page
- _(docs)_ Shorten sachin's quote
- _(release)_ V0.4.23

## [0.4.22] - 2026-11-24

### Features

- Cloud byok, github login hardening, and landing page refresh (#626)
- _(web,server)_ Email code sign-in and full-screen onboarding (#628)
- _(docs,web)_ Realistic window mocks on landing and onboarding, minimal sign-up header (#629)
- _(web,server)_ Redesigned search modal with ai session filters
- _(web,server)_ Super crew coming-soon card and waitlist (#630)
- _(web)_ Mobile top bar and bottom sheet navigation (#631)
- _(web)_ Connections page in the main sidebar with customize tabs
- _(web)_ Prompt box commands, side menus, fast and deep, pull requests page
- _(web)_ Mobile settings and inbox sheets, prompt box source switch
- Recent list and menus, session pull requests, inbox notifications, mobile fixes
- _(web)_ Settings pages, flat settings list, key and lock icons
- Sessions view menu, recent menu actions, cli sign-in pages, prompt box round 4, repo cleanup
- Pinned sessions, needs answer state and archive merged for the recent list
- _(database)_ Add GitConnection for git host accounts
- _(database)_ Add gitProvider to Session and Project
- _(shared)_ Add the gitlab git provider and token refresh
- _(worker)_ Use the session's git provider for clone, push and pull request
- Free credit requests, admin page and sandbox limits for december cloud
- _(server)_ Connect gitlab, list gitlab repos and start gitlab sessions
- _(web)_ Connect gitlab and pick gitlab repos
- Admin waitlist view, notifications on the account page, settings and docs tweaks

### Bug Fixes

- Keep session rows while filters load, denser mobile dither, landing tweaks
- Undo of an archive brings the pin back, and a refused pin says why
- Gitlab review follow-ups for #627

### Refactor

- _(shared,server,worker)_ Move github behind a git provider interface

### Miscellaneous Tasks

- _(server)_ Remove the unused cli-token route
- _(release)_ V0.4.22

## [0.4.21] - 2026-11-22

### Features

- _(tui,cli,agent,tools,docs)_ Notify when december needs you, and session changes in /diff
- _(docs)_ Tidy the mobile landing page and turn /me into a minimal portfolio
- _(cli,tui,providers)_ Verify provider keys and show only the models each provider serves (#623)
- _(cli,tui,providers)_ Model details from models.dev and /model refresh

### Bug Fixes

- _(tui)_ Show how many plan steps are hidden in a long checklist

### Refactor

- _(cli)_ Move the settings rows into settings-menu and save before applying

### Styling

- _(docs)_ Replace the hatched side gutters with section dividers and darker rails

### Miscellaneous Tasks

- _(release)_ V0.4.21

## [0.4.20] - 2026-11-21

### Features

- _(tui,cli,docs)_ Simplify /memory into a read-only rules viewer
- _(docs,web)_ Refresh landing page, docs code blocks, and cloud nudge
- _(cli,tui,agent,tools,docs)_ Add plugins, hooks, keybindings, and new slash commands
- _(tui,cli,agent,tools)_ Redesign the chat tui, menus, and activity line
- _(tui,cli,agent,tools)_ Redesign the chat tui, menus, and activity line (#620)

### Bug Fixes

- _(tui)_ Report mouse wheel as sgr events instead of arrow keys
- _(tui)_ Validate cached history and settle the abort notice
- _(tui,agent)_ Address review findings on the tui redesign

### Performance

- _(tui)_ Remove butterflow drip so streamed text paints on the next frame
- _(tui)_ Coalesce render calls into one frame per tick
- _(tui)_ Keep frame cost flat as the session grows

### Miscellaneous Tasks

- _(docs,web,cli)_ Drop (so much) from tagline, use a better coding agent
- _(release)_ V0.4.20

## [0.4.19] - 2026-11-18

### Features

- _(mcp)_ Add in-tui lifecycle management, presets wizard, and dynamic tool binding
- _(githubapp,worker)_ Automated github bot and action with issue-to-pr and notifications (#568)
- _(worker,action)_ Verify clean test exit and lowercase runtime pr metadata
- _(docs,action,cli)_ Refresh landing page and docs, publish github action

### Bug Fixes

- _(tui)_ Remove error action details prefix text and deduplicate toasts
- _(cli)_ Refine prefix stripping fallback and strengthen unit test
- _(cli,providers)_ Align model discovery, subscriptions, and byok provider catalogs
- _(cli,docs)_ Map plugin items to menu props and restore blog post descriptions

### Testing

- _(docs)_ Match docs nav list with or without trailing semicolon

### Miscellaneous Tasks

- _(release)_ V0.4.19

## [0.4.18] - 2026-11-13

### Features

- _(docs)_ Update landing chassis borders, restore gutter telemetry, and clean mobile layout
- _(docs)_ Update mobile navbar, hero cta, and footer layout
- _(docs)_ Align mobile header and footer padding and add mistral to mobile providers
- _(tui)_ Optimize renderer with zero-allocation buffers and butterflow
- _(agent,cli)_ Compact at 80% context capacity and default reasoning to fast
- _(tui)_ Collapse successful command output to single line and remove pipe from expanded view
- _(tui)_ Enable inline markdown tail stabilization by default in streaming cache
- _(cli)_ Add amazon q, gitlab duo, and cursor pro subscription adapters
- _(tui)_ Expose amazon q, gitlab duo, and cursor pro in ai subscriptions menu
- _(tui)_ Sort ai subscriptions menu alphabetically from a to z
- _(cli,tui)_ Add custom byok base url, cold boot hydration, and multiline cursor navigation

### Bug Fixes

- _(tui)_ Smooth continuous agent streaming and resolve block rendering lag
- _(agent,tui)_ Prevent swallowed errors, display tool failures, and fix stuck spinner
- _(tui)_ Fix ansi dim transition and unfade initial menu selection
- _(agent,providers,cli)_ Prevent swallowed errors, slash ttft latency, and resolve stream freeze

### Testing

- _(tui)_ Update thought indicator assertion in message line cache

### Miscellaneous Tasks

- _(release)_ V0.4.18

## [0.4.17] - 2026-11-07

### Features

- _(docs)_ Add intelligence section to landing page
- _(docs)_ Add parallel workflows and comparison sections
- _(docs)_ Update footer links, video frame styling, and me email tooltip
- _(docs)_ Embed hero demo video, align web ctas, update mobile providers, and clean assets
- _(docs)_ Add blueprint side pattern to all pages, refine hero flip and add navbar logo
- _(docs)_ Update terminal copy feedback, mobile header nav, footer links, and hero headline layout
- _(docs)_ Hide announcement badge on mobile and add cache busters for illustrations

### Miscellaneous Tasks

- _(docs)_ Remove workflows and comparison sections
- _(docs)_ Remove intelligence section and clean /me social icons
- _(release)_ V0.4.17

## [0.4.16] - 2026-11-02

### Features

- _(githubapp,worker)_ Automated bot issue comment trigger and pr flow (#568)
- _(worker)_ Run autonomous agent loop for issue fixes and remove footers
- _(docs,install)_ Add video section to landing page and improve installer reliability
- _(agent)_ Pi prompt formula, ndjson rpc default, and remove artifacts and grill-me
- _(tui)_ Differential 2d screen buffer rendering engine (closes #598)
- _(providers)_ Cross-provider context migration engine (#599)
- _(cli)_ Unix pipe and quiet print mode (closes #600)
- _(tui)_ Add release highlights announcement banner to header view
- _(tui)_ Add settings, context, skills overlays and fix command execution routing
- _(tui,cli)_ Eliminate react and ink, migrate all menus to 2d differential screen buffer
- _(cli,tui)_ Wire interactive cli to differential tui and eliminate ink
- _(cli,tui)_ Re-wire plan approval and autonomous execution state machine
- _(cli,tui)_ Connect settings overlay to configuration persistence and live agent sync
- _(cli,tui)_ Wire task manager, process termination, and log inspection to /tasks
- _(tui)_ Add multiline navigation, paste badge, ctrl+o toggle, and update feedback url
- _(cli,tui)_ Wire /rewind turn rollback and agent context lifecycle for /clear, /new, /fork
- _(tui,cli)_ Restore native terminal mouse selection and fifo prompt queuing during streams
- _(tui)_ Dynamic multi-line input bar and bracketed paste token collapsing
- _(tui)_ Restore chat micro-interactions and polish
- _(tui)_ Collapsed thought summaries, tool output expansion, and 30fps stream throttler
- _(tui)_ Restore chat micro-interactions, escape stream abort, and readline shortcuts
- _(tui)_ Clean auth badges, memory view spacing, and forget confirmation

### Bug Fixes

- _(githubapp,worker)_ Support trydecember mention and fix sandbox permissions
- _(worker)_ Invoke provider.stream for ai issue explanation generation
- _(worker)_ Register ephemeral sandbox and route issue bot to gemini-3.6-flash
- _(cli,tui)_ Prevent slash commands from parsing as file paths and clean up first launch auth
- _(providers)_ Sanitize tool call ids and handle gemini thought signatures
- _(cli,tui)_ Resolve hitl ask_question deadlock and tool permission git_tracked guard
- _(providers)_ Preserve thought signatures on gemini tools and use daily gateway
- _(tui)_ Add optional args property to commandcontext
- _(models)_ Improve live model matching and preserve curated labels
- _(cli)_ Align reasoning level types with fast and deep options

### Refactor

- _(cli,tui)_ Wire interactive cli to differential tui and eliminate ink (closes #601)
- _(tui)_ Bring full visual and interactive parity to differential tui
- _(cli)_ Collapse provider stubs and prune binary bundle to under 2mb

### Performance

- _(tui,cli)_ Optimize streaming markdown, ripgrep search, and layout windowing
- _(tui)_ Optimize scrolling with input sequence lexer and message line cache

### Testing

- _(providers)_ Import reasoning support helpers in models test

### Miscellaneous Tasks

- _(release)_ V0.4.16

## [0.4.15] - 2026-10-26

### Features

- _(auth,cli,tui)_ Add token login, refine device activation flow, and add context doc
- _(kernel)_ Durable step checkpointing and optimistic epoch fencing (#572)
- _(runtime)_ Durable execution, mailbox, and project runtime
- _(platform,tools,db)_ Replace bespoke abstractions with native git and standard tooling (#579)
- _(cli,tui,docs)_ Deprecate /handoff and decouple local cli from web sessions (#576)
- _(session,worker,web)_ Repository-first session onboarding and sandbox auto-clone (#583)
- _(session,worker,web)_ Multi-session concurrency and afk background execution (#584)
- _(worker,server,web)_ Interactive pty terminal bridge for workbench shell (#585)
- _(worker,server,web)_ Native git diff and sandbox status for changes workspace (#586)
- _(worker,server,web)_ Autonomous task branching, commit, and functional pull requests tab (#587)
- _(worker,server,web)_ Structured plan checklist panel (#588)
- _(worker,server,web)_ Test verification dashboard and dynamic preview ports (#589)
- _(worker,server,web)_ Human-in-the-loop interaction for ask_question (#590)
- _(worker,server,web)_ Headless browser sandbox automation and desktop view (#591)
- _(worker,server,web)_ Sandbox lsp code intelligence and dynamic model routing (#592)
- _(tui)_ Redesign tasks menu and standardize lowercase menu footers
- _(tui)_ Add interactive memory and rules command
- _(tui)_ Simplify memory viewer to tabbed read-only document reader
- _(tui)_ Align memory viewer to exact help tabs and file-view styles
- _(docs)_ Refine landing sections, footer email copy tooltip, and remove pnpm from dropdown

### Bug Fixes

- _(worker,web)_ Escape regex patterns in lsp and resolve react hook dependencies

### Refactor

- _(core)_ Purge legacy lovable features and dead code (#580)
- _(workspace)_ Purge legacy website builder relics and vercel deploy (#582)

### Miscellaneous Tasks

- _(scripts)_ Add announcement email engine and agent marketing standards
- _(release)_ V0.4.15

## [0.4.14] - 2026-10-19

### Features

- _(agent)_ Dynamic subagent spawning with isolated context and workspace delegation (#565)
- _(tools,agent)_ Native model context protocol (mcp) client integration (#566)
- _(agent)_ Recursive subagent delegation up to depth 5, model routing, and batch spawning (#531)
- _(tools)_ Isolated shadow git snapshots and /rewind time-travel command
- _(tui)_ Inline subagent breadcrumb ticker without emojis
- _(cli)_ Ephemeral side questions via /btw with prompt cache prefix reuse
- _(cli,tui,agent)_ Reasoning controls, session artifacts viewer, and interactive menus

### Miscellaneous Tasks

- _(release)_ V0.4.14

## [0.4.13] - 2026-10-18

### Features

- _(tui,providers)_ Clean up providers, update menu navigation status, and refine update banner
- Sync model catalog, add builtin skills, and streamline provider menus

### Bug Fixes

- _(tui)_ Fix wsl blank screen, windows scroll, and installer progress

### Documentation

- Simplify tagline to a (so much) better coding agent

### Miscellaneous Tasks

- _(release)_ V0.4.13

## [0.4.12] - 2026-10-17

### Features

- _(tui)_ Add /diff command to view git and workspace changes

### Bug Fixes

- _(tui)_ Smooth scroll viewport with height compensation and single mouse listener
- _(tui)_ Fix diff status path slicing, persistent footer visibility, and remove full file mode
- _(tui)_ Sanitize mouse escape sequences in text inputs and disable drag tracking
- _(tui)_ Add sliding window to diff file list, lock uniform gutter width, and clean up footer
- _(tui)_ Remove diff summary title and fix uniform background width in diff viewer

### Refactor

- _(tui)_ Remove redundant /tui command
- _(tui)_ Simplify diff viewer, remove tabs and comments, and polish navigation

### Miscellaneous Tasks

- _(release)_ V0.4.12

## [0.4.11] - 2026-10-17

### Features

- _(tui)_ Add fullscreen renderer mode with synchronized updates and mouse auto-copy
- _(tui)_ Update december billing label to december wallet and clean up inline mode
- _(cli)_ Add first-launch device auth and wallet balance transition
- _(tui,cli)_ Restore model name in startup header and format wallet credit errors
- _(tui,cli)_ Rename december-auto display label to humans r1
- _(cli,tui)_ Add confirmation when already logged in via december on re-login
- _(install)_ Add edge cdn fallback, post-install verification, and onboarding ui

### Bug Fixes

- _(tui)_ Cleanly restore terminal buffer and clear screen on exit
- _(cli,tui)_ Add line spacing before login success and fix header memo reactivity on auth change

### Miscellaneous Tasks

- _(release)_ V0.4.11

## [0.4.10] - 2026-10-16

### Features

- _(cli,docs)_ Restore curl and powershell installers with client os detection and binary releases
- _(docs)_ Use official gnu bash and powershell vector icons in install dropdown
- _(cli)_ Show changelog highlights on every launch capped to 3 bullets

### Documentation

- Update install commands to irm style and separate boxes without comments across all readmes

### Miscellaneous Tasks

- _(release)_ V0.4.10

## [0.4.9] - 2026-10-13

### Features

- _(tui)_ Remove expand mode and make thoughts transient with live topic tracking
- _(tui)_ Implement ephemeral discovery and silent reads for clean terminal history
- _(cli)_ Stream transient thinking topics and initialize turn with thinking status
- _(tui)_ Add clickable file links in markdown and login navigation to docs

### Bug Fixes

- _(tui)_ Enable alternate scroll mode and mouse wheel support across terminals

### Performance

- _(tui)_ Optimize scrolling, memoization, and input responsiveness for large chats

### Miscellaneous Tasks

- _(release)_ V0.4.9

## [0.4.8] - 2026-10-10

### Features

- _(cli)_ Remove standalone install script and update installer references to npm

### Miscellaneous Tasks

- _(release)_ V0.4.8

## [0.4.7] - 2026-10-10

### Features

- _(docs)_ Add installer redirects for install.sh and install

### Miscellaneous Tasks

- _(release)_ V0.4.7

## [0.4.6] - 2026-10-10

### Features

- _(providers,scripts)_ Fix anthropic user key auth and update email scripts
- _(docs,web)_ Clean redundant png assets, add marathi readme, and update landing hero
- _(docs)_ Update brand blue banner, navbar links, and profile cards

### Miscellaneous Tasks

- _(release)_ V0.4.6

## [0.4.5] - 2026-10-05

### Features

- _(cli,tui)_ Add voice input dictation and workspace trust verification
- _(tools,cli)_ Interactive cdp browser engine and browser_action tool (#506, #509)

### Miscellaneous Tasks

- _(release)_ V0.4.5

## [0.4.4] - 2026-10-03

### Features

- _(agent)_ Passive workspace memory ingestion and manage_memory tool
- _(agent)_ Lsp client integration for definition and reference navigation

### Bug Fixes

- _(tools)_ Prefer non-import lines when resolving symbol definition in code_intelligence
- _(agent)_ Fix compaction boundaries and add stdout microcompaction (#529)
- _(cli)_ Resolve auriko api key verification probe freeze and budget error recognition (#524)
- _(cli)_ Disable openai sdk retries and strip retry-after to prevent api verification hang

### Testing

- _(agent)_ Add lsp-client unit tests
- _(agent)_ Add workspace memory loop integration tests
- _(cli)_ Add unit tests for lsp and diagnostics in local-operations

### Miscellaneous Tasks

- _(release)_ V0.4.4

## [0.4.3] - 2026-10-02

### Features

- Remove search mode and add prompt focus text animation

### Bug Fixes

- _(tui)_ Eagerly update scroll state ref to support rapid mouse wheel scroll events
- _(tui)_ Prevent layout overflow and ghosting on terminal resize and small heights
- _(worker)_ Remove obsolete user.rules references

### Documentation

- Add multilingual readmes for zh, ja, ko, es, and ru

### Testing

- _(web)_ Remove obsolete getrules spy from profile settings test

### Miscellaneous Tasks

- Apply assorted fixes and improvements across workspace
- _(release)_ V0.4.3

## [0.4.2] - 2026-09-30

### Features

- _(tui)_ Enable mouse wheel, pageup/down, and arrow scrolling
- _(docs)_ Add youtube and x social links to footer and creator navigation schema

### Bug Fixes

- _(tui)_ Remove empty line between tool calls and active loader
- _(tui)_ Make background tasks non-intrusive and dismissible via context menu
- _(cli)_ Align ambient models and preserve low-credit status during auth probe
- _(tui)_ Render active loader and command details during parallel tool execution (#521)
- _(docs)_ Remove youtube link from footer

### Performance

- _(tui)_ Eliminate scroll jitter and enable 60fps streaming

### Testing

- _(billing)_ Verify billing and usage workflows and expand test coverage

### Miscellaneous Tasks

- _(release)_ V0.4.2

## [0.4.1] - 2026-09-30

### Features

- _(cache)_ Implement client and server side caching with redis
- _(auth)_ Redis session cache, rate limiting, and token auth (#349)

### Miscellaneous Tasks

- _(release)_ V0.4.1

## [0.4.0] - 2026-09-29

### Features

- _(auth,docs)_ Enhance device activation flow, expand docs, and enforce repo standards
- _(tui)_ Transition to default fullscreen mode
- _(infra)_ Configure aws rds postgresql connection
- _(infra)_ Mount certs volume in docker-compose for immediate ssl verification

### Bug Fixes

- _(tui)_ Retain status bar on slash menu, remove command footer, and disable mouse tracking
- _(tui)_ Remove streaming below indicator on scroll
- _(infra)_ Bind server port 4000 to localhost to restrict direct public access
- _(ci)_ Hard reset ec2 deployment working tree and bump publish node version

### Miscellaneous Tasks

- _(release)_ V0.4.0

## [0.3.34] - 2026-09-28

### Bug Fixes

- _(githubapp)_ Make userid nullable and update provider count to 150+ (#534)

### Miscellaneous Tasks

- _(release)_ V0.3.34

## [0.3.33] - 2026-09-23

### Features

- _(cli)_ Support 142 direct byok providers from models.dev (#525)

### Bug Fixes

- _(docs)_ Align page margins, harmonize legal pages with docs, and clean up provider strip
- _(tui)_ Sanitize december key urls and remove stale object properties (#525)
- _(providers)_ Sync model context windows and curated models with models.dev (#525)

### Refactor

- Move legal pages to docs site and clean up auth ui
- _(providers)_ Split extended-providers into individual provider files (#525)

### Documentation

- Update cloud cta on landing page and footer links

### Miscellaneous Tasks

- _(release)_ V0.3.33

## [0.3.32] - 2026-09-21

### Features

- _(auth)_ Enforce strict authentication isolation and multi-domain redirects
- _(env)_ Standardize url env vars to web_url, app_url, and server_url

### Miscellaneous Tasks

- _(release)_ V0.3.32

## [0.3.31] - 2026-09-20

### Features

- _(agent)_ Implement dynamic tool discovery and subagent skill delegation
- _(tui)_ Remove /grill and /logout, add delete shortcut to /switch menu
- _(docs)_ Separate landing page and docs to apps/docs and point web app to app.trydecember.com
- _(docs)_ Redesign landing page and update assets

### Bug Fixes

- _(ci)_ Remove strip from standalone linux binary compilation

### Documentation

- Update root and cli readmes and web documentation

### Performance

- _(agent)_ Optimize input tokens via step pruning and jit skills (#511)

### Miscellaneous Tasks

- Remove docs from git tracking and add to gitignore
- _(distribution)_ Standardize on npm distribution and remove curl installer
- _(env)_ Configure web_url, docs_url, landing_url, and local dev port 2000
- _(release)_ V0.3.31

## [0.3.30] - 2026-09-18

### Features

- _(providers)_ Add abliteration.ai as byok provider
- _(providers)_ Add agnes ai as byok provider
- _(providers)_ Add airouter, aiand, aki, and ambient as byok providers
- _(tui)_ Align thought loader with dots spinner and tool-styled completed state
- _(agent)_ Prevent forcing non-reasoning models to think
- _(tui)_ Add paste folding, osc 8 links, diff gutters, task tree
- _(tui)_ Make header link clickable, add context usage to status bar, and fix multiline paste
- _(tui)_ Consolidate parallel read tool calls with relative paths and osc 8 links
- _(cli)_ Add in-session token tracking and weekly ledger to /usage
- _(tui)_ Add subtle delayed inline tips to spinner loaders
- _(providers)_ Add auriko and baseten byok providers
- _(ui)_ Update spinner colors and rate limit retry formatting

### Bug Fixes

- _(cli)_ Provide dynamic provider-aware rate limit notices and simplify thought display

### Miscellaneous Tasks

- _(release)_ V0.3.30

## [0.3.29] - 2026-09-17

### Features

- _(tui,agent)_ Add collapsible reasoning and stop forcing thoughts
- _(cli)_ Add /ask command and december ask headless mode
- _(tui)_ Place /ask command before /clear in command menu
- _(cli,tui)_ Add /ask command, headless mode, and collapsible reasoning (#510)

### Bug Fixes

- _(web)_ Disable skeleton preview flag
- _(cli)_ Handle copilot 403 no_copilot_access with clean human error message
- _(tui)_ Render entire collapsed thought line in uniform grey
- _(tui,cli)_ Preserve actual measured thought duration on completion

### Miscellaneous Tasks

- _(release)_ V0.3.29

## [0.3.28] - 2026-09-12

### Features

- _(providers)_ Add xiaomi byok provider and audit xai and zhipuai
- _(cli,agent)_ Overhaul grill-me and plan workflows (#481) and next-gen runtime (#482)
- _(tui)_ Add inline delete confirmation and improve session rename experience
- _(agent)_ Remove mcp completely across terminal and cloud
- _(cli)_ Implement proposal 2 tree update ui and linux distribution polish
- _(cli,tui)_ Smart background task promotion and simplified tasks menu
- _(tui)_ Autofill slash commands on partial menu selection
- _(auth,githubapp)_ Migrate to github app for repo access and configure credentials
- _(web,worker,agent)_ Wire completion sound notification and user custom rules end-to-end
- _(web)_ Elevate skeleton ui across website and add preview mode
- _(web)_ Polish skeleton ui across profile settings pages

### Bug Fixes

- _(web,server)_ Preserve current origin in github redirects to prevent production fallback
- _(web)_ Remove obsolete password row and extra toggle from account skeleton
- _(web)_ Align account skeleton layout 1:1 with real ui and eliminate unwanted scroll
- _(web)_ Render section titles and descriptive labels as skeletons in settings

### Miscellaneous Tasks

- _(release)_ V0.3.28

## [0.3.27] - 2026-09-11

### Features

- _(providers)_ Add poolside and sakana ai byok providers
- _(cli)_ Add sarvam ai byok provider vertical slice (#491)
- _(cli)_ Add stepfun global byok provider vertical slice (#492)
- _(cli)_ Add upstage solar byok provider vertical slice (#493)
- _(cli)_ Add thinking machines tinker byok provider vertical slice (#494)
- _(cli)_ Unify global config directory to ~/.december with legacy fallback
- _(cli)_ Complete migration to ~/.december with installer, tui, and auto-migration support
- _(cli)_ Add resume command and flag with automatic session hydration and dag fallback
- _(cli,web)_ Add web docs view and docs cli command, remove guide cmd

### Bug Fixes

- _(providers)_ Omit tools parameter when array is empty to satisfy strict openapi schemas
- _(tui)_ Improve terminal width layout, right margin safety buffer, and bullet formatting

### Testing

- _(cli)_ End-to-end byok provider regression and switching verification (#495)
- _(cli)_ Isolate test config directory from user home directory

### Miscellaneous Tasks

- _(release)_ V0.3.27

## [0.3.26] - 2026-09-08

### Features

- _(tui)_ Add search filtering to byok and subscription provider menus
- _(tui)_ Always show persistent gray thoughts and decouple from ctrl+o (#480)
- _(tui)_ Add minimal two-column /skills guide command
- _(tui)_ Refine structured error display with cause and hint without symbols
- Add meta and minimax byok providers with curated models, rates, and endpoints
- _(tui)_ Render /skills guide as non-persistent overlay menu hiding input box
- Add moonshot ai byok provider and verify mistral with curated models, rates, and tui menus
- Enhance provider balance error parsing, thought rendering, and tui display
- _(cli)_ Overhaul grill-me and plan with execution handoff (#481)
- _(tui,cli)_ Overhaul task manager menu, file mutation queue, and byok flow fixes

### Bug Fixes

- _(tui)_ Optimize text-area chunking, input-bar flex wrapping, and eliminate ghost gaps
- _(tui)_ Remove ⚡ emoji from grill question finish menu option
- _(tui)_ Fix configs and tui errors display (#489)

### Testing

- _(tui)_ Update skills_guide block unit test description

### Miscellaneous Tasks

- _(release)_ V0.3.26

### Revert

- _(tui)_ Restore collapsible thoughts and ctrl+o toggle (#480)

## [0.3.25] - 2026-09-06

### Features

- _(skills)_ Implement modular skills system matching agy and remove custom commands
- _(skills)_ Prefix skills with skill: to prevent collision with core commands
- _(providers)_ Add arcee ai byok provider support

### Bug Fixes

- _(tui)_ Expand command column width with margin and truncate long command names
- _(cli)_ Enforce active binary verification and shadowing detection during update

### Miscellaneous Tasks

- _(release)_ V0.3.25

## [0.3.24] - 2026-09-04

### Bug Fixes

- _(auth)_ Improve ai subscription provider endpoints, gcloud fallback, and token refresh
- _(auth)_ Polish subscription success toasts and cards without checkmark symbols
- _(auth)_ Fix google oauth scopes, card formatting, and copilot identity

### Miscellaneous Tasks

- Remove justfile and cspell
- _(release)_ V0.3.24

## [0.3.23] - 2026-09-04

### Features

- Update settings ui, cli updater, integrations, and auth error handling
- _(web,server)_ Live workspace chat streaming and real-time agent updates (#470)
- _(cli)_ Add subscription auth with local detection, copilot device flow, and pkce oauth server
- _(auth)_ Implement 3-pillar auth architecture and subscription select menu
- Implement openai codex and chatgpt subscription oauth and responses backend
- Implement subscription oauth adapters and skills research
- Implement subscription oauth adapters and skills research specification (#479)

### Bug Fixes

- _(web)_ Add missing tailwindcss dependency
- _(web)_ Refine mobile navigation, session loading screen, and settings ui
- _(cli)_ Allow /model picker for subscription users and set copilot default model to gpt-4o
- _(cli)_ Export updateConfig helper in config.ts
- _(copilot)_ Map requested models to supported gpt-4o models
- _(tui)_ Paginate model select menu to 7 items and remove recommended tags
- _(providers)_ Handle undefined indexed access in codex and oauth jwt extraction

### Styling

- Format markdown documentation
- _(tui)_ Remove emojis from auth menus and status row to preserve minimal styling
- _(tui)_ Sort byok providers alphabetically and remove parentheses

### Miscellaneous Tasks

- _(platform,web)_ Remove unused import and downloadzip module
- _(release)_ V0.3.23

## [0.3.22] - 2026-08-31

### Features

- _(web)_ Add cloudflare pages redirects and headers for spa deployment
- _(web)_ Add pulsing logo preloader to index.html for instant startup loading

### Bug Fixes

- _(web)_ Disable code-splitting in bun build to fix blank screen on production html
- _(auth,worker)_ Harden refresh token rotation grace period and fix worker usage select
- _(auth)_ Implement 30-day sliding sessions and fix token race conditions
- _(auth)_ Fix type assertions and repository calls in auth service
- _(secrets,usage)_ Inject user secrets in worker sandbox and correct usage session title mapping
- _(cli)_ Auto-switch model to provider recommended model on provider change
- _(tui)_ Reactively update active model name below input bar on provider switch
- _(auth)_ Resolve rate limiting, remove credits pill and prune unused dependencies

### Refactor

- _(auth)_ Consolidate to single session token architecture and remove dual-token boilerplate
- Simplify workspace tabs, drop in-browser ide, and remove canvas subsystem
- Clean evals package to single index.ts and restore user signup onboarding modal
- _(web)_ Move notification section from account to preferences in settings

### Testing

- Adjust cli benchmark parsing threshold for concurrent suite runs

### Miscellaneous Tasks

- _(web)_ Remove vercel.json after migration to cloudflare pages
- Rename deploy workflow environment to production (ec2)
- Rename deploy workflow environment to production (aws)
- Remove standalone pr review and canvas modules to simplify coding agent
- Remove fake settings stubs, dead modals, and clean diff tokenizer
- Remove dead canvas subsystem, unrendered session filters, and clean unused web code
- _(release)_ V0.3.22

## [0.3.21] - 2026-08-28

### Features

- _(server)_ Implement redis bullmq email queue and worker for asynchronous dispatch
- _(search)_ Implement lightweight streaming conversational search mode (#453)
- _(worker)_ Asynchronous redis-backed email queue worker with bullmq
- Enhance search space, notifications, prompt inputs, and session management
- Enhance search space, notifications, prompt inputs, and session management (#463)
- _(web)_ Redesign minimal borderless skeleton ui across sessions, review, and settings subpages

### Bug Fixes

- _(email)_ Handle resend error response object and enable dev otp fallback
- _(search)_ Add missing json header to streaming search api and sanitize history schema
- _(web)_ Optimize ui latency, fix search streaming race conditions and real-time cache sync

### Performance

- _(web)_ Implement dynamic code-splitting, lazy engines, chat memoization, and immutable caching
- _(stream)_ Implement 60fps raf batching and instant scroll anchoring in workspace and search
- _(stream)_ Add warm socket, raf batching, format cache, and containment

### Miscellaneous Tasks

- _(release)_ V0.3.21

## [0.3.20] - 2026-08-27

### Miscellaneous Tasks

- _(release)_ V0.3.20

## [0.3.19] - 2026-08-27

### Bug Fixes

- _(cli)_ Use scripts/postinstall.js for pre-build compatibility

### Miscellaneous Tasks

- _(release)_ V0.3.19

## [0.3.18] - 2026-08-26

### Features

- _(agent)_ Tracer abstraction and agent loop instrumentation (#445)
- _(agent)_ Implement langfuse tracer and runtime resolution (#446)
- _(agent)_ Implement telemetry and langfuse observability tracer (#450)
- _(billing)_ Enhance wallet credits top-up, payment idempotency, and subcent precision

### Bug Fixes

- _(agent)_ Make telemetry flush detached and document error fallback
- Fix docker files, exclude tests
- _(e2b,usage)_ Remove python repl and standardize usage on sessionid

### Miscellaneous Tasks

- _(release)_ V0.3.18

## [0.3.17] - 2026-08-25

### Features

- _(cli,server)_ Check login and credits sequence with cta on handoff command
- _(cli)_ Remove bold markdown formatting from handoff messages
- _(mcp)_ Implement dynamic presets, lifecycle sync, and tui manager overhaul
- _(auth)_ Issue 30-day tokens for cli sessions
- Optimize cli startup, batch render flushes, ast markdown cache, and tier 1 permissions
- _(agent,cli)_ Implement prompt caching micro-compaction and rich context expansion (#436, #439)
- _(web)_ Replace mock terminal shell with live websocket connection status and streaming
- _(workspace)_ Stream-driven generation progress indicators (#403)
- _(tui)_ Standardize design system tokens, clean prompt overlay collisions, and polish menus
- _(workspace)_ Dynamic header actions, pr badge, and feedback integration (#401)

### Bug Fixes

- _(cli)_ Include byok notice in insufficient credits message
- _(cli)_ Fix proxy route url and handle 401 auth error responses

### Styling

- _(tui)_ Refine mcp manager styling and theme conformance
- _(tui)_ Display mcp command inline in front of server row

### Miscellaneous Tasks

- _(release)_ V0.3.17

## [0.3.16] - 2026-08-24

### Miscellaneous Tasks

- _(release)_ V0.3.16

## [0.3.15] - 2026-08-24

### Features

- _(cli)_ Transition to npm distribution and add december update command

### Bug Fixes

- _(tui)_ Handle double ctrl+c exit globally and abort streaming

### Miscellaneous Tasks

- _(release)_ V0.3.15

## [0.3.14] - 2026-08-24

### Features

- _(cli)_ Add multi-installer detection and /update support for curl and npm
- Migrate to unified github app architecture for auth and repository access
- Migrate to unified github app architecture for auth and repo access (#441)

### Bug Fixes

- _(tui)_ Eliminate cli startup input lag and optimize render pipeline
- _(web)_ Update mobile workspace screen menu and session insights

### Miscellaneous Tasks

- _(release)_ V0.3.14

## [0.3.13] - 2026-08-23

### Features

- _(infra)_ Add production ec2 deployment configs, health checks, and docker setup
- _(infra)_ Add ec2 deployment configs, health checks, and docker setup (#432)
- _(web,docs)_ Improve mobile responsive ui and add research docs
- _(web,docs)_ Improve mobile responsive ui and add research docs (#433)

### Bug Fixes

- _(cli)_ Harden subprocess streams and improve installer display labels
- _(docker)_ Include all workspace package manifests to match frozen lockfile
- _(docker)_ Ignore lifecycle postinstall scripts during docker build
- _(db)_ Add db:deploy script and update docker compose migration command
- _(shared)_ Allow ACCESS_TOKEN_SECRET as fallback for JWT_SECRET in production
- _(infra)_ Bind redis and postgres passwords dynamically from env file
- _(db)_ Set working directory for migration container

### Other

- _(docker)_ Streamline dockerfile for backend server and worker only

### Styling

- _(installer)_ Unify success message color to brand blue

### Testing

- _(server)_ Add extensive unit and integration tests across all server modules

### Miscellaneous Tasks

- Update gitignore for local deploy notes
- _(infra)_ Organize nginx reverse proxy config and remove unused bare-metal files
- _(deploy)_ Add automated ec2 deployment workflow on push to main
- _(release)_ V0.3.13

## [0.3.12] - 2026-08-22

### Features

- _(seo)_ Add robots.txt and sitemap.xml for trydecember and docs
- _(seo)_ Add robots.txt and sitemap.xml for trydecember and docs
- _(seo)_ Update metadata and rich schema for terminal and cloud agent

### Bug Fixes

- Hero section and get started section
- Preflie billing api call
- _(web)_ Unify client environment config and api url resolution
- _(server)_ Resolve session collaborator service typing and repository calls
- _(seo)_ Copy assets to dist and tune meta description lengths

### Refactor

- _(web)_ Use server_url directly for proxy target
- Remove unused docs_url across server, web, and env configs

### Miscellaneous Tasks

- _(release)_ V0.3.12

## [0.3.11] - 2026-08-21

### Features

- Unify environment constants and url resolvers

### Miscellaneous Tasks

- _(web)_ Configure vercel spa routing and server url
- _(release)_ V0.3.11

## [0.3.10] - 2026-08-21

### Features

- _(mcp)_ Support dynamic mcp tools across terminal cli and cloud e2b sandboxes (#413)
- _(cli,worker,server)_ Complete end-to-end cli-to-cloud handoff session migration
- _(agent,tui)_ Add request logger core and granular context token inspector
- _(security)_ Smart permissions, monorepo scoping, commands & guardrails
- _(cli,tui)_ Refine terminal experience, session handling, and prompt history resolution
- _(cli,tui)_ Terminal experience refinements, session handling, and prompt history resolution (#431)
- _(cli)_ Add multi-platform standalone installers and npm onboarding
- _(web)_ Add installer redirect routes for install.sh and install.ps1
- _(web)_ Add landing page with terminal simulator and cloud showcase

### Bug Fixes

- _(agent)_ Disable test logs when workspacedir unset and update clean script
- _(cli)_ Resolve init execution ordering and tui slash command routing

### Testing

- Add e2e, load and smoke tests

### Miscellaneous Tasks

- Ignore .december/logs in git, prettier, eslint and handoff archive
- _(release)_ V0.3.10

## [0.3.9] - 2026-08-18

### Features

- Real-time thought streaming and chat output discipline guardrails
- Automated task.md lifecycle and interactive tasks tab tracking
- Workspace file synchronization and changes tab git diff generation
- _(cli)_ Support dynamic openrouter models with free tier detection and fallback
- Add local ollama provider support with model discovery and setup guidance
- _(server,cli)_ Support multi-provider proxy, dynamic rates & instant device auth
- _(server)_ Unify cli proxy multi-provider dispatch via packages/providers adapters (#405)
- _(cli/tui)_ Comprehensive visual, ergonomic, and functional tui overhaul
- _(cli/tui)_ Direct shell command execution with live stream and context memory
- _(tui)_ Render entire line in brand blue for ! direct shell commands
- _(cli,server,tui)_ Multi-provider dispatch, dynamic rates, direct shell execution, and tui polish (#419)

### Bug Fixes

- _(review)_ Resolve code review standards, boundary guards, and workspace empty states
- _(workspace)_ Fix e2b workspace and agent stream (#404)
- _(openrouter)_ Handle low credits, dynamic token clamping, and clean error messages
- _(providers)_ Fix openrouter and add ollama has provider
- _(server)_ Polish multi-provider dispatch, rates boot sync & integration tests
- _(tui)_ Brand color command styling, cursor position, and arrow nav
- _(tui)_ Highlight standalone @ character in brand color
- _(tui)_ Highlight ? shortcut symbol in brand color
- _(cli)_ Streamline /usage output with direct provider links and minimal formatting

### Styling

- Polish ollama setup menu presentation and remove icons

### Miscellaneous Tasks

- _(env)_ Add .env.example with multi-provider llm configuration
- _(release)_ V0.3.9

## [0.3.8] - 2026-08-15

### Features

- _(web)_ Native agent stream & live thought reasoning display
- _(web)_ Interactive tool call cards & execution diffs
- _(worker)_ Automated multi-turn message persistence & s3 workspace sync
- _(web)_ Align web chat with cli and changes workspace (#388, #389, #390, #391)

### Bug Fixes

- _(template)_ Fix line and mail templates
- _(workspace)_ Fix workspace stream and ui
- _(workspace)_ Fix workspace stream and ui (#392)

### Miscellaneous Tasks

- _(release)_ V0.3.8

## [0.3.7] - 2026-08-13

### Bug Fixes

- Update license MIT
- _(workspace)_ Fix workspace ui and add searchspace
- _(workspace)_ Fix workspace ui and add searchspace (#380)

### Miscellaneous Tasks

- _(release)_ V0.3.7

## [0.3.6] - 2026-08-12

### Features

- _(core)_ Refine prompt task dispatch flow and remote worker operations
- _(worker,web)_ Audit worker and rename OutputScreen to WorkspaceScreen
- _(worker,server)_ Add rich development debug logging across full execution lifecycle

### Bug Fixes

- _(preview)_ Resolve e2b workspace preview redirect and sync sandbox file updates
- Preview screen and add subheader section
- _(worker)_ Worker stream and workspace (#379)

### Refactor

- _(web)_ Remove canvas tab from workspace screen
- _(web)_ Remove canvas tab from workspace screen (#378)

### Styling

- _(worker,server)_ Remove emojis from development log statements

### Testing

- _(worker)_ Add extensive unit and mock integration test suites

### Miscellaneous Tasks

- _(release)_ V0.3.6

## [0.3.5] - 2026-08-10

### Bug Fixes

- Npm prvenance issue
- Npm link issue

### Miscellaneous Tasks

- _(release)_ V0.3.5

## [0.3.4] - 2026-08-10

### Features

- _(tools)_ Add native C++ fuzzy Myers patch engine for edit_diff (#371)
- _(evals)_ Add Python SWE-bench benchmark evaluation runner (#372)
- _(tools)_ Add stateful Python REPL tool python_repl (#375)
- _(evals)_ Add standard HumanEval, MBPP, and TerminalBench task suites and downloader script
- _(evals)_ Replace sample benchmarks with official OpenAI HumanEval and Google MBPP datasets
- _(evals)_ Add TerminalBench task dataset and individual benchmark runner commands
- Pure TS fuzzy patch engine, stateful Python REPL, and official evals framework (#370) (#376)

### Bug Fixes

- Sidebar and cli installation

### Refactor

- _(tools)_ Use pure TypeScript fuzzy patch engine and remove C++ native build overhead (#371)

### Documentation

- _(evals)_ Add EVALS.md guide and standardize evaluation runner framework

### Miscellaneous Tasks

- Add comprehensive build, test, and database entries to .gitignore
- _(release)_ V0.3.4

## [0.3.3] - 2026-08-07

### Miscellaneous Tasks

- _(release)_ V0.3.3

## [0.3.2] - 2026-08-06

### Features

- _(auth)_ Add redis session cache and rate limit fixes (#349)

### Bug Fixes

- Login with github, and seperate githubApp install field
- _(canvas)_ Resolve schema contract and service standards
- _(cli)_ Resolve handoff response unwrapping and sse stream line buffering (#350)
- _(cli)_ Resolve CLI handoff integration and SSE stream buffering (#350) (#351)

### Refactor

- _(server)_ Consolidate rate limiter middleware into single file

### Testing

- _(auth)_ Add unit and integration tests
- _(cli)_ Add unit and integration test coverage for server CLI module

### Miscellaneous Tasks

- _(release)_ V0.3.2

## [0.3.1] - 2026-08-04

### Miscellaneous Tasks

- _(release)_ V0.3.1

## [0.2.29] - 2026-08-04

### Miscellaneous Tasks

- _(release)_ V0.2.29

## [0.2.28] - 2026-08-03

### Miscellaneous Tasks

- _(release)_ V0.2.28

## [0.2.27] - 2026-08-03

### Miscellaneous Tasks

- _(release)_ V0.2.27

## [0.2.26] - 2026-08-03

### Features

- _(cli)_ Implement lazy CLI boot and fast flag handling (#335)
- _(tui)_ Implement stream token frame-budget throttler (#336)
- _(agent)_ Implement partitioned read/write parallel tool scheduler (#337)
- _(providers)_ Add Anthropic ephemeral prompt caching integration (#338)
- _(tui)_ Add optimistic input, grace micro-states & memoization (#339, #340)
- _(cli)_ Optimize TTFT performance, adaptive reasoning, and npm update checker
- _(cli)_ Optimize TTFT performance, adaptive reasoning budget router, and npm update checker (#347)

### Refactor

- _(tui)_ Use single-word status labels (Connecting, Preparing, Thinking)
- _(tui)_ Remove connecting loader & support full action status states

### Testing

- _(providers)_ Add extensive unit test suite for models, OpenAI, and Gemini
- _(tools,providers)_ Add extensive unit & integration tests and cleanup redundant files

### Miscellaneous Tasks

- _(release)_ V0.2.26

## [0.2.25] - 2026-08-02

### Features

- _(e2b)_ Implement spec #312 E2B Cloud MicroVM Sandbox & Extended Agent Architecture
- _(e2b)_ E2B Cloud MicroVM Sandbox & Extended Agent Architecture (#321)
- _(worker)_ Implement in-sandbox agent execution via RemotePlatformAdapter (#323)
- _(cloud)_ Implement HMR preview, terminal streams & MinIO workspace archiving (#324, #325)
- _(cloud)_ Ephemeral PR review sandboxing & disconnect grace period (#324, #326, #327)
- _(tui)_ Refactor MessageList with Ink <Static> to resolve CLI scroll lag (#333)

### Bug Fixes

- _(tui)_ Restore banner on session resume and Ctrl+O expansion for past messages

### Refactor

- _(runtime)_ Clean removal of legacy firecracker architecture (#313)

### Miscellaneous Tasks

- _(release)_ V0.2.25

## [0.2.24] - 2026-08-01

### Features

- _(cli,tui)_ Add /feedback command, prompt queueing, and refine layout spacing (closes #302)
- _(cli,tui)_ Add /feedback command, prompt queueing, and refine layout spacing (#310)
- _(settings)_ Migrate custom design to custom rules and remove MCP section

### Bug Fixes

- Git diffs and codeblocks render

### Miscellaneous Tasks

- _(release)_ V0.2.24

## [0.2.23] - 2026-07-31

### Features

- _(cli,server)_ Fix and improve model, provider, BYOK, and cloud wallet switching
- _(cli,server)_ Fix and improve model, provider, BYOK, and cloud wallet switching (#308)

### Bug Fixes

- Remove login via december browser mode
- _(cli)_ Resolve typescript errors in chat hook and device test

### Miscellaneous Tasks

- _(release)_ V0.2.23

## [0.2.22] - 2026-07-30

### Features

- _(cli/tui)_ Optimize streaming latency and thought blocks (#300)

### Bug Fixes

- Rate limits display err
- Git diff and tui chat layout
- _(cli)_ Clarify LLM rate limit retry and attach custom guidance
- _(cli)_ Clarify LLM rate limit retries & attach custom guidance (#284) (#303)
- Expand and collapse shortcut
- _(cli)_ Enhance LLM tool guidance and update command behavior
- _(tui)_ Resolve key.name type error in Ink event handlers
- _(cli)_ Enhance LLM tool guidance, edit_file fallback, and update command behavior (#304)

### Styling

- _(tui)_ Update auth banner, success status blocks, and file change indicators

### Miscellaneous Tasks

- _(release)_ V0.2.22

## [0.2.21] - 2026-07-29

### Features

- _(evals)_ Scaffold @december/evals package and task loader (#258)
- _(cli)_ Extract runHeadlessTask seam and add integration test suite (#265)
- _(cli)_ Restore console output streams and format headless events (#266)
- _(cli)_ Add structured CLI argument parsing and standard flag dispatch (#267)
- _(cli)_ Isolate readline steering queue during active interactive prompts (#268)
- _(cli)_ Add non-interactive CI/CD automation mode and pre-flight auth check (#269)
- _(cli)_ Implement standalone CLI handlers for logout and init commands (#270)
- _(cli)_ Stream thinking deltas and status events to stdout in headless mode
- _(cli)_ Refactor settings, enforce sandboxing and tasks mode (#298)
- _(cli)_ Refactor settings, enforce sandboxing and tasks mode (#298) (#299)

### Bug Fixes

- _(types)_ Fix child process listener types for typecheck verification
- _(cli)_ Parse CLI flags before console suppression in index.ts
- _(cli)_ Align standalone init command with TUI workspace file scaffolding
- _(cli)_ Expand BYOK provider models, fix agent error formatting, and update TUI styling
- _(cli)_ Expand BYOK provider models, fix agent error formatting, and update TUI styling (#271)
- Headless mode

### Other

- Remove subagents and transition to single-agent CLI architecture (#263)

### Refactor

- _(shared,tui)_ Address code review standards and queue helper deduplication (#246)
- _(test)_ Remove helpers subfolders and flatten helper files into test directory (#246)
- _(tools)_ Remove SubagentTool and spawnSubagent from ToolExecuteContext (#253)
- _(agent)_ Remove subagent spawning and subagent depth checks (#254)
- _(cli,tui)_ Clean up subagent tool registrations, formatters, and TUI status banners (#255)

### Documentation

- _(adr)_ Document single-agent architecture decision (#256)

### Testing

- _(packages)_ Standardize test structure for agent, tools, providers (#246)
- _(root)_ Add test:unit and test:integration scripts (#246)
- _(database)_ Add unit and integration test structure for database (#246)
- _(tui)_ Add unit and integration test structure for tui (#247, #248, #249)
- _(shared)_ Add unit and integration test structure for shared package (#246)
- Comprehensive unit and integration test architecture across packages (#246, #247, #248, #249) (#250)

### Miscellaneous Tasks

- _(release)_ V0.2.21

## [0.2.20] - 2026-07-25

### Features

- _(home)_ Add get started section
- _(hero)_ Add get started section in home page (#217)
- _(wiki)_ Implement Prisma schema & backend wiki foundation (#220)
- _(wiki)_ Implement GitHub repo listing & unconnected CTA view (#221)
- _(wiki)_ Implement stubbed agent wiki generation workflow (#222)
- _(wiki)_ Implement wiki reader and page CRUD management (#223)
- _(wiki)_ Implement interactive WikiChat agent interface (#224)
- _(review/wiki)_ Add review and wiki module and refactor modules on standards (#227)
- Add lint and ci configs
- _(settings)_ Add settings sub pages ui
- _(ui)_ Add review/wiki page updates and settings sub-pages UI (#238)
- _(server)_ Implement rate limits and structured logging (closes #239)
- _(auth)_ Replace bcrypt with SHA-256 for refresh token hashing (#229)
- _(auth)_ Implement refresh token rotation grace period window (#229)
- _(auth)_ Add session caching to authMiddleware with immediate signout invalidation (#229)
- _(auth)_ Enforce strict rate limiting on public auth endpoints (#229)
- _(auth)_ Implement periodic cleanup job to purge expired and revoked sessions (#229)

### Bug Fixes

- _(hero)_ Fix agent switch and more options
- _(sessions)_ Fix sessions ui
- _(sessions)_ Fix sessions ui and insgihts modal
- _(sessions)_ Fix sessions module and ui (#218)
- _(review)_ Fix review module and ui
- Lint configs and auto lint
- Ci pipeline
- Review and wiki page
- _(types)_ Resolve type errors in web and cli to satisfy pre-push typecheck hook
- _(server)_ Resolve code review findings for rate limiting, retryAfter, and logger env
- _(server)_ Resolve code review findings for rate limiter and logger
- _(auth)_ Hardening & Optimization of Server Authentication Architecture (#229) (#245)

### Refactor

- _(server)_ Standardize all modules to match reference architecture (#225)
- _(server)_ Standardize service layer functions, single typed parameters, and exports (#226)
- _(auth)_ Apply code review polish to types, controllers, and test coverage

### Documentation

- Add testing and environment setup instructions to AGENTS.md
- Add server module architecture and service layer standards to AGENTS.md

### Miscellaneous Tasks

- _(release)_ V0.2.20

## [0.2.19] - 2026-07-21

### Features

- Implement uiux improvements for chat and missing dependencies
- Ui/ux improvements for chat and missing dependencies (#216)

### Testing

- Extensive test coverage for all cli domains
- Extensive test coverage for tools and providers

### Miscellaneous Tasks

- _(release)_ V0.2.19

## [0.2.18] - 2026-07-20

### Bug Fixes

- _(usage)_ Add usage redirect and .december workspace

### Miscellaneous Tasks

- _(release)_ V0.2.18

## [0.2.17] - 2026-07-19

### Bug Fixes

- _(handoff)_ Fix handoff and sign url upload to s3
- _(cli)_ Remove stub hooks and fix headless login
- _(cli)_ Fix cli tests:
- _(cli)_ Fix handoff and headless login (#212)

### Testing

- _(cli)_ Add test for cli configs and sessions

### Miscellaneous Tasks

- _(release)_ V0.2.17

## [0.2.16] - 2026-07-18

### Features

- Implement browser DI, add missing CLI tools, and lowercase comments
- Agent tools architecture and test expansion (#209)

### Testing

- _(agent/provider)_ Add test to agent and provider

### Miscellaneous Tasks

- _(release)_ V0.2.16

## [0.2.15] - 2026-07-17

### Miscellaneous Tasks

- _(release)_ V0.2.13
- _(release)_ V0.2.15

## [0.2.14] - 2026-07-17

### Miscellaneous Tasks

- _(release)_ V0.2.14

## [0.2.13] - 2026-07-17

### Features

- _(phase0)_ Database migration, settings cleanup, and monorepo typecheck fixes (#207)
- _(sessions)_ Add session page ui
- _(sessions)_ Add sessions crud and fix sessions ui" (#208)

### Bug Fixes

- _(sessions)_ Fix sessions page, add filters
- _(sessions)_ Link endpoint and add insights option
- _(sidecar and vm)_ Add sidecard and vm boots scripts

### Refactor

- _(lint)_ Lint check

### Miscellaneous Tasks

- _(release)_ V0.2.13

## [0.2.12] - 2026-07-17

### Features

- _(db)_ Change schema as session first approach and auth fix
- _(sessions)_ Sessions migration
- _(sessions)_ Sessions migration (#206)

### Bug Fixes

- _(auth)_ Db migrations fix and merge device flow

### Other

- _(db/auth)_ Fix auth and device code and alter projects into sessions (#205)

### Refactor

- _(server)_ Migrated from project based to session based

### Miscellaneous Tasks

- _(release)_ V0.2.12

## [0.2.11] - 2026-07-15

### Features

- Agent settings in CLI and comprehensive agent tests
- Agent settings in CLI & comprehensive agent tests (#196)
- Add byok fallback config and email display ; log vai december

### Bug Fixes

- _(chaitanya)_ Fix cli renderer err" (#201)
- _(agent)_ Congif overrides
- Comprehensive session persistence and TUI UX fixes
- Comprehensive session persistence and TUI UX fixes (#203)

### Documentation

- Mark Phase 1 and 2 items as complete in AGENTS.md

### Testing

- _(tools)_ Add test to tools
- _(providers)_ Add test to providers, wrap in factory pattern
- _(tui)_ Add test in tui

### Miscellaneous Tasks

- _(release)_ V0.2.11

## [0.2.10] - 2026-07-14

### Miscellaneous Tasks

- _(release)_ V0.2.10

## [0.2.9] - 2026-07-14

### Features

- Implement session architecture
- Implement session architecture (#193)

### Miscellaneous Tasks

- Add remaining refactor and formatting changes
- _(release)_ V0.2.9

## [0.2.8] - 2026-07-13

### Features

- Improve uiux
- Reviews page

### Bug Fixes

- _(tui)_ Fix chat interface and multi loader (#188)

### Miscellaneous Tasks

- _(release)_ V0.2.8

## [0.2.7] - 2026-07-12

### Features

- Improve authflow
- Settings page
- Search agent

### Bug Fixes

- _(ui)_ Fix ui and added zustand, fix mobile view (#186)
- _(tui/cli)_ Refactor bloat and fix quota key err (#187)

### Miscellaneous Tasks

- _(release)_ V0.2.7

## [0.2.6] - 2026-07-11

### Bug Fixes

- _(cli)_ Add robust init command and resolve TUI layout bugs

### Miscellaneous Tasks

- _(release)_ V0.2.6

## [0.2.5] - 2026-07-11

### Features

- Context dipslay
- _(cli)_ Add cmds and impl context display (#184)
- Grillme cmd
- Tasks, settings and resume mcd
- _(cmds)_ Add advance cmds like grill me , settings, hooks, tasks and resume (#185)

### Miscellaneous Tasks

- _(release)_ V0.2.5

## [0.2.4] - 2026-07-09

### Features

- Complete GitHub OAuth login and auto-connect integration
- Integrate github oauth login (#170)
- Add API rate limit retries, OpenRouter model fetching, and TUI session resume
- API rate limit retries, OpenRouter model fetching, and TUI session resume (#179)
- Selector and npm info
- _(tui)_ Polish TUI command menu, input layouts, and fix bash description
- _(tui)_ Polish command menu, input layouts, and fix bash description (#180)

### Bug Fixes

- Add OpenRouter model fallbacks and restore full tool blocks on resume

### Miscellaneous Tasks

- _(release)_ V0.2.4

## [0.2.3] - 2026-07-05

### Features

- Added openai, anthropic and gemmni provider
- _(agent)_ Added custom proviiders and model selection #162
- Add fumadocs
- _(agent)_ Add proxy cmds and fix agent outet steer loop
- _(providers)_ Add providers (#166)
- _(auth)_ Login via december in cli; browser and w/code
- _(auth)_ Login via december in cli; browser and w/code (#168)

### Bug Fixes

- _(agent)_ Fix agent loop and esc agent and improve tui #164

### Miscellaneous Tasks

- _(release)_ V0.2.3

## [0.2.2] - 2026-07-01

### Miscellaneous Tasks

- _(release)_ V0.2.2

## [0.2.1] - 2026-07-01

### Miscellaneous Tasks

- _(release)_ V0.2.1

## [0.2.0] - 2026-07-01

### Features

- Agent loop and cli iteration
- _(agent)_ Add agent loop and fix cli iteration #161

### Miscellaneous Tasks

- _(release)_ V0.2.0

## [0.1.7] - 2026-06-30

### Bug Fixes

- _(ui)_ Improve sidebar visuals with color change, tooltip, and search #157

### Miscellaneous Tasks

- _(release)_ V0.1.7

## [0.1.6] - 2026-06-26

### Features

- Add payments via razorpay and coinbase
- _(billing)_ Add wallet based credits instead of subscription based #117
- Direct deploy via vercel
- _(platform)_ Direct deploy via vercel and fix github + vercel deploy flow
- Implement project collaboration, runtime fixes, publish tab, and extensive tests #149

### Bug Fixes

- _(generattion)_ Fix scaffold paths; mv to runtime #113

### Testing

- _(canavas/notification/import/profile)_ Add test unit and integration #110
- Billing module

### Miscellaneous Tasks

- _(release)_ V0.1.6

## [0.1.5] - 2026-06-22

### Testing

- _(auth)_ Add auth tests #103
- _(canvas)_ Added tests #105

### Miscellaneous Tasks

- _(release)_ V0.1.5

## [0.1.4] - 2026-06-17

### Features

- _(tui)_ Add dropdwon and prompt box in tui
- _(tui)_ Added screens and polish tui
- _(tui)_ Add december tui and main screen mock up #96

### Bug Fixes

- _(db)_ Env load err

### Miscellaneous Tasks

- _(release)_ V0.1.4

## [0.1.3] - 2026-06-16

### Testing

- _(canvas)_ Fix and tested canvas module
- _(canvas/integration/upload)_ Fix and tested modules #93

### Miscellaneous Tasks

- _(release)_ V0.1.3

## [0.1.1] - 2026-06-15

### Features

- Init december cli

### Refactor

- _(module)_ Fix types and inline destructure and types files

### Miscellaneous Tasks

- _(release)_ V0.1.1

## [0.1.0] - 2026-06-14

### Features

- _(auth)_ Add user authentication(#8)
- Auth middleware
- GetProfile endpoint
- Add profile
- _(profile)_ Add getprofile and update profile(#9)
- Add update name and change pass
- Auth
- Profile
- _(ui)_ Init react project/bun
- Projects crud endpoints
- _(project)_ Add projects crud endpoints(#11)
- Ui and canvas
- _(ui)_ Redesign components and canvas context
- Login w/ google route
- Oauth
- Opt verification
- Resend OTP email
- _(oauth)_ Add google login and otp verification
- _(auth)_ Add oauth login and otp verification (#17)
- _(tanstack)_ Connect ui w/ server and implemented optimistic ui updates (#19)
- _(profile)_ Github connect
- _(profile)_ Github integration
- _(profile)_ Implemented github integration and repo sync #21
- Webclipper and playwright
- _(canvas)_ Implemented web clipper
- _(canvas)_ Implemented web clipper #22
- Notification pref
- _(profile)_ Add notification email toggle
- _(profile)_ Implemented email notification and updates #23
- _(project)_ Add duplicate project
- Add sub agents
- Code mirror editor
- _(agent/editor)_ Implemented subagents and config code mirror editor #24
- Prompt validation
- Intent agent to get stritct json intent
- _(agent)_ Implemented intent agent that parse prompt into struct json object with deterministic values#25
- _(agent)_ Implemented planner and dependency agent #26
- _(project)_ Implemented option to duplicate project
- _(project)_ Duplicate opt and projects skeleton ui
- _(project)_ Implemented duplicate project opt and refine skeleton ui #27
- Build agent output struct parse
- Db implemnetd query
- Implemented build agent and db connection verify modal #30
- _(agent)_ Add stream to chat of prompt and plan agent #33
- _(agent)_ Implemented build agent and file streams
- _(agent)_ Implement build agent and code streaming to file exp #34
- Implemented obj storage and tested
- Setup and tested object storage (/minio) #35
- Implemented save code and chat in obj storage/s3 and db #36
- _(agent)_ Implemented fix and edit agent
- _(agent)_ Implemented fix and edit agent #37
- Implement runtime service, obj store -> runtime
- Preview generated web
- _(runtime)_ Add preview and runtime
- _(runtime)_ Add runtime and preview and refactor gen service into more modular files #39
- Add cliper and canvas state persist
- Implemented clipper and canvas state mutation on ui
- _(canvas)_ Implement state persist canvas and add web clipper mutation
- _(canvas)_ Add state persist canvas and web clipper to ui/canvas #44
- _(community)_ Add v0 version of community page
- _(templates)_ Add community templates page
- _(templates)_ Add community templates page frontend and struct the remix option over each templates ref v0/templates #45
- _(import)_ Add import github and codebase opt
- _(setup)_ Add eslint and husky setup #47
- _(project)_ Project sharing as template and restructure remix #53
- _(upload)_ Impl listgithub repos and download zip from url #61
- _(upload)_ Minio code upload of zip and repo #64
- _(templates)_ Add CRUD and like/dislike routes for templates page #65
- _(auth/profile)_ Access and refresh token and sessions, add delete acc and signout all sessions routes #67
- _(template)_ Impl remix template w/ direct copy #72
- Notifications
- _(billing)_ Add razorpay integration and fix billing and usage ui #77
- _(outputscreen)_ Add COT (chain of thoughts) and runtime logs #80
- _(usage)_ Token usage extraction and add model selector in chatbar promptbxo
- _(template)_ Add preview via image for templates
- _(template)_ Add preview image feat in template page; #87
- Create and update repo via gh-api
- _(interation)_ Impl vercel auto deploy integration
- _(integrations)_ Add vercel auto deploy and github auto repo and push integration #88
- Add feedback persist in db

### Bug Fixes

- Profile endpoints
- _(ui)_ Ui #15 from phasehumans/chaitanya/ui-redesign
- Auth module and err handling
- Types and messages
- _(module)_ Fix modules and setup code-gen(#16)
- Google service
- Update project route
- _(projects)_ Projects isStarred and add project status (#18)
- Plugins
- Pen tool, added tool select feat
- Pen smoothing and kbd shortcuts
- Shapes container and point eraser
- _(canvas)_ Enable tools and implment fn like excalidrw #20
- Screen redirect from github
- Clipper bun, spawn node worker
- _(project)_ Layout change and hover fix
- _(ide)_ Folder added and collpase fn
- File exp collapse and active tab
- _(ide)_ Implemented active files and better file explorer with collapse folders and files #28
- Chat bar and implemented capusle w/ chat and preview tab
- Preview screen err and tab switch
- _(output screen)_ Implemented new layout and fix prev. err in output screen in mobile view mode #29
- Updated layout of settings page
- Err message and err state
- Prompt and plan agent res struct
- Updated video card theme and preview
- Animation laoder and bg
- Build agent content parser and input struct
- Add strict types for agent response
- Stream output of agents
- Updated layout of chatbar and change stream flow
- Json parser w/ custom parser
- Custome parser
- Build agent max token
- Auto tab switch betn agent calls
- Rust linker'
- Project version and project page schema err
- _(generation)_ Refactor agent scope just for frontend
- _(generation)_ Refactor agent scope just for frontend #38
- Normalize msg err handler for token-limit
- Prompt agent system calls
- Prompt agent chat msg, use reactive/self approach
- _(agent/chat)_ Improved prompt agent chat message stream #40
- Plan agent stream plan
- Plan agent stream chat and add coT to think agent
- _(agent)_ Add coT / chain of thought to prompt agent and explcit plan struct stream from plan agent #41
- Prompt and plan agent contracts mismatch
- \*\* bullet render from plan agent chat stream
- _(agent)_ Align the agents contract and schema validation #42
- Node worker process web clipper
- Agents contract
- Payload size err
- Clipper blank space load err
- Categoires cards and community page section
- Tsconfig baseurl upadte
- Hero section and o-screen project name
- Home section header
- _(ui)_ Add github and upload project section and improved icons consistency #46
- Improve ui sidebar
- _(sidebar)_ Imporve the ui of sidebar #50
- _(hero/canvas)_ Improved the hero section and canvas position, add slider #51
- _(auth)_ Improved auth modal and CTA pill #52
- Updated project version and canvas state #54
- Runtime and docker sandbox issue
- Blocking paths
- Docker container pull err
- _(runtime)_ Blocking path err and setup exec image #55
- _(home)_ Improved sidebar recent project section and add github repo and code upload form #56
- Github and upload proj forms
- Canvas cards and shadows
- _(hero/canvas)_ Updated canvas ui and fix github forms #58
- _(agents)_ Impl 3 agents arch. #59
- Wsl and postman binding err
- Outputscreen headers and chatsection
- _(outputscreen)_ Fix output screen headers and code editor issues #62
- File parser and extract zip
- _(outputscreen)_ Fix container and add options forms #63
- Error handler and add test script
- Auth middleware; bearer and cookie fallback
- Settings sidebar
- _(profile/settings)_ Ui updation and add integration, billing and usage section #69
- _(projects)_ Add tests and ui for project and routes handlers #70
- CRUD template routes
- _(template)_ Improve template ui and refactor template routes #71
- Replace jwt based to session bases, add guards
- _(auth)_ Replace jwt based auth frontend with session based, remove project mocks #73
- _(sidebar/main)_ Impl modal selector and fix logos and items #74
- Projects route api contracts
- Remove mock template and fix api contacts
- _(project/template)_ Remove mock data and impl api contacts for projects and template #75
- _(agent)_ Update agent config #76
- Outputscreen rollback and error logs #78
- _(outputscreen)_ Add settings modal and fix code editor #79
- _(ui)_ Split into sub components and minor ui fix
- _(plan agent)_ Plan agent cot and plan of action, update cot and poa display in chatbar #83
- Followup edits and add user onboarding #85
- _(view)_ Fix template preview and add email onboarding #86
- _(credits/memory)_ Fix usage and model based credit tracking, impl memory session based and project based #89

### Other

- Portfolio
- Quiz app
- Dairy website
- Countdown timer
- Color picker
- Form validation
- Sidebar and prompt input
- Sidebar collpase state

### Refactor

- _(ui)_ Components(#12)
- Docker setup
- Split into modular sub components:
- _(server)_ Modules generation and deploy
- _(web)_ Split into subcomponents
- Runtime
- _(runtime)_ Rust runtime
- Split generation service file
- Err handler states and proxy
- _(setup)_ Add dev files
- Integration test and removed route tests
- _(agents)_ Generation flow and agent contracts #60
- Split into sub components
- Impl softdelete check on middleware
- Move deploy routes into platform module
- _(sever)_ Extract types and redundant soft delet check
- Moved aws storage interface files to shared

### Documentation

- Del contribution
- Update changelog for v0.1.0

### Testing

- _(agent)_ Test and fix agent based on fs stream #31
- Minio object storage and fix
- Add auth schema test for signin and login
- _(auth/profile)_ Add unit and integration test for auth and profile module w/ bun test #48
- _(project/canvas)_ Add unit and integration test for project and canvas #49
- _(auth)_ Service and route integration test #66
- _(auth/profile)_ Add soft delete and tested auth and profile module; unit & integration tests #68
- _(auth)_ Add more test in auth module
- _(profile)_ Add tests in profile module
- _(project)_ Add unit and integration tests
- _(project)_ Tested project module and add feedback persist
- _(template)_ Add tests and lint fix
- _(template)_ Add tests unit and integration; removed previewHTML from template card #91

### Miscellaneous Tasks

- Initialize changesets
- Add initial changeset
- Remove changesets
- Configure git-cliff
- Add changeset
- Add release automation
- _(release)_ V0.1.1
- Configure .devcontainer and project workspace settings
- Add ai skills and prompts to .december workspace
- Add more ai skills and prompts to .december
- Rename and refine ai skills and prompts
- _(release)_ V0.2.0
- _(release)_ V0.2.0
- _(release)_ V0.2.1
- _(release)_ V0.2.1
- _(release)_ V0.2.2
- _(release)_ V0.3.0
- _(release)_ V0.3.1
- _(release)_ V0.1.0
- _(release)_ V0.1.0
