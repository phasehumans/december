# The user's shells on the December computer (Terminal tab and xfce4-terminal).
# Read by login shells from /etc/profile.d and by every bash from /etc/bash.bashrc.

# F4: git commit, crontab -e and the like open nano, not a missing editor
export EDITOR=nano
export VISUAL=nano

# F5: ls colours. The defaults, except folders anyone can write to (ow, tw, such as /tmp):
# plain bold blue like other folders, not blue on a green box. ~/.dircolors (made when the
# template is built) holds the same change, for the ~/.bashrc that reads it.
if command -v dircolors >/dev/null 2>&1; then
    if [ -r "$HOME/.dircolors" ]; then
        eval "$(dircolors -b "$HOME/.dircolors")"
    else
        eval "$(dircolors -b)"
        LS_COLORS="${LS_COLORS%:}:ow=01;34:tw=01;34:"
        export LS_COLORS
    fi
fi
