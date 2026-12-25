export function interpolateSkillPrompt(
    skillName: string,
    body: string,
    args: string[],
    skillDir?: string
): string {
    const fullArgs = args.join(' ').trim()
    const firstArg = args[0] || ''

    let result = body

    // $ARGUMENTS (the Agent Skills name), $FILE, $PKG, $ARG, $@, $* and $1..$9. Only whole
    // names: $FILENAME in a shell example stays. A replacer function keeps "$&" in an
    // argument as it is.
    result = result.replace(/\$ARGUMENTS\b/g, () => fullArgs)
    result = result.replace(/\$(?:FILE|PKG|ARG)\b/g, () => firstArg || fullArgs)
    result = result.replace(/\$[@*]/g, () => fullArgs)
    // a number with no argument stays: it is part of a command, like awk '{print $1}'
    result = result.replace(/\$([1-9])(?!\d)/g, (match, index) => args[Number(index) - 1] ?? match)

    const header = fullArgs
        ? `[Skill Invocation: /${skillName} ${fullArgs}]`
        : `[Skill Invocation: /${skillName}]`
    const dirInfo = skillDir ? ` (Skill Directory: ${skillDir})` : ''

    return `${header}${dirInfo}\n\nPlease follow the procedures from skill '${skillName}':\n\n${result.trim()}`
}
