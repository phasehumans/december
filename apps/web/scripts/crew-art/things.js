// the icons in the speech bubbles, and biscuit the dog
window.THINGS = (() => {
    const bubs = new Map()
    const { raster, outline, el, fp, st } = window.ART
    function BUB(i) {
        let c = bubs.get(i)
        if (c) return c
        c = raster(
            null,
            28,
            27,
            (g) => {
                g.fillStyle = '#d8d2c6'
                g.beginPath()
                g.roundRect(1, 2, 26, 21, 6)
                g.fill()
                g.fillStyle = '#f8f5ee'
                g.beginPath()
                g.roundRect(1, 1, 26, 21, 6)
                g.fill()
                fp(g, 'M10.5 21L17.5 21L14 26Z', '#f8f5ee')
                g.translate(14, 11.5)
                if (i === 'check') st(g, 'M-5.5 .5L-1.5 4.5L6 -4.5', '#3fb873', 2.8)
                if (i === 'heart') {
                    fp(
                        g,
                        'M0 6.5Q-7.5 1 -6.5 -2.5Q-5.5 -6.5 -2 -5.5Q0 -5 0 -3Q0 -5 2 -5.5Q5.5 -6.5 6.5 -2.5Q7.5 1 0 6.5Z',
                        '#ee6f90'
                    )
                    el(g, -3.4, -2.6, 1.4, 1.2, '#f8b8c8')
                }
                if (i === 'bug') {
                    for (const s of [-1, 1]) {
                        st(
                            g,
                            `M${s * 3} -2L${s * 6.5} -4.5M${s * 3} 1L${s * 7} 1M${s * 3} 3L${s * 6.5} 6`,
                            '#b04a46',
                            1.3
                        )
                        st(g, `M${s * 1.5} -5L${s * 3} -7.5`, '#b04a46', 1.2)
                    }
                    el(g, 0, -4, 2.8, 2.4, '#b04a46')
                    el(g, 0, 1.6, 4.2, 5, '#ea6b62')
                    st(g, 'M0 -2.5L0 6.5', '#b04a46', 1.1)
                    el(g, -2, 0, 1, 1, '#f8f5ee')
                    el(g, 2.2, 3, 1, 1, '#f8f5ee')
                }
                if (i === 'cup') {
                    st(g, 'M-2.5 -4Q-3.5 -5.5 -2.5 -7.5M1.5 -4Q.5 -5.5 1.5 -7.5', '#b9a58f', 1.2)
                    fp(g, 'M-5.5 -2L4 -2L3 6L-4.5 6Z', '#c98a5a')
                    fp(g, 'M-5.5 -2L4 -2L3.8 0L-5.2 0Z', '#7c4a2a')
                    st(g, 'M4.4 0Q7.4 0 6.6 2.4Q6 4 3.8 4', '#c98a5a', 1.3)
                }
                if (i === 'idea') {
                    el(g, 0, -1.8, 5, 5, '#f0bd45')
                    el(g, -1.6, -3.4, 1.6, 1.6, '#fff0c9')
                    fp(g, 'M-2.4 2.6L2.4 2.6L2 4.4L-2 4.4Z', '#f0bd45')
                    fp(g, 'M-2.2 4.4L2.2 4.4L1.4 7L-1.4 7Z', '#7d8696')
                }
                if (i === 'lock') {
                    st(g, 'M-3 -1L-3 -3.4Q-3 -6.4 0 -6.4Q3 -6.4 3 -3.4L3 -1', '#8e97a8', 1.8)
                    g.fillStyle = '#e0a93c'
                    g.beginPath()
                    g.roundRect(-5, -1.6, 10, 8, 1.6)
                    g.fill()
                    el(g, 0, 1.6, 1.3, 1.3, '#5c3a12')
                    st(g, 'M0 2L0 4', '#5c3a12', 1.1)
                }
                if (i === 'zz') {
                    st(g, 'M-6 -4.5L-.5 -4.5L-6 2L-.5 2', '#6f9cf0', 1.9)
                    st(g, 'M2.4 1L6 1L2.4 5.6L6 5.6', '#6f9cf0', 1.5)
                }
            },
            [
                '#d8d2c6',
                '#f8f5ee',
                '#3fb873',
                '#ee6f90',
                '#f8b8c8',
                '#ea6b62',
                '#b04a46',
                '#b9a58f',
                '#c98a5a',
                '#7c4a2a',
                '#f0bd45',
                '#fff0c9',
                '#7d8696',
                '#8e97a8',
                '#e0a93c',
                '#5c3a12',
                '#6f9cf0',
            ]
        )
        outline(c)
        bubs.set(i, c)
        return c
    }
    const dogs = []
    function DOG(t) {
        const i = Math.floor(t / 900) % 2
        if (dogs[i]) return dogs[i]
        const u = i * 0.6,
            c = raster(
                null,
                52,
                30,
                (g) => {
                    st(g, 'M9 22Q3 21 5 15', '#8f5d31', 4)
                    fp(
                        g,
                        `M7 27Q4 ${14 - u} 18 ${12 - u}Q32 ${11 - u} 37 18L38 28L9 28Z`,
                        '#c98d50'
                    )
                    fp(
                        g,
                        `M12 ${15 - u}Q20 ${11 - u} 29 ${14 - u}Q20 ${15 - u} 12 ${18 - u}Z`,
                        '#e3ad70'
                    )
                    fp(g, 'M8 25L38 25L37 29L10 29Z', '#a8713b')
                    el(g, 37, 19, 8.5, 7.6, '#c98d50')
                    el(g, 36, 15.4, 5, 3, '#e3ad70')
                    fp(g, 'M38 20Q48 18 48 23Q48 27 41 27Q36 27 38 20Z', '#f1d9b5')
                    el(g, 47, 20.6, 1.8, 1.5, '#22130d')
                    fp(g, 'M28 13Q34 9 35 15Q35 24 31 25Q26 23 28 13Z', '#8f5d31')
                    st(g, 'M30 14Q32 12 33 15', '#a8713b', 1.2)
                    st(g, 'M39.5 19.6Q41 21 42.6 19.6', '#22130d', 1.3)
                    st(g, 'M43 25Q45.5 25.6 47 24.4', '#a8713b', 1)
                    el(g, 30, 27.4, 5, 2, '#f1d9b5')
                    el(g, 40, 27.8, 4.6, 1.8, '#f1d9b5')
                    st(g, 'M33 26Q36 28 41 27', '#d05c58', 1.6)
                },
                ['#c98d50', '#e3ad70', '#a8713b', '#8f5d31', '#f1d9b5', '#22130d', '#d05c58']
            )
        outline(c)
        return (dogs[i] = c)
    }
    return { BUB, DOG }
})()
