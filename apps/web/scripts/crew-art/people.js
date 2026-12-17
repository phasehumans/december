// the seven Super Crew people: colours, and head and shoulders as shapes on a 100 x 100 grid (the table
// edge is at y 88). pixel() turns the shapes into pixel art. runs in a browser page, see build.mjs
window.ART = (() => {
    const R = {
        plan: {
            skin: ['#ffe0c0', '#f5c9a2', '#dda078', '#b97955'],
            hair: ['#b57646', '#80502e', '#5c3620', '#3d2315'],
            top: ['#f9cd74', '#e9ae4f', '#bd8230'],
            eye: ['#7a4a2a', '#42240f'],
            lip: '#b9584c',
        },
        backend: {
            skin: ['#b98058', '#98633f', '#764829', '#54311b'],
            hair: ['#55423a', '#2c211d', '#1c1412', '#0f0a09'],
            top: ['#6bcd9c', '#3fa473', '#287250'],
            eye: ['#5a3520', '#1c0f08'],
            lip: '#7c3c31',
        },
        frontend: {
            skin: ['#ffe9d6', '#fbd5b8', '#e6ab88', '#c5805f'],
            hair: ['#f6a06a', '#d9693a', '#ab4725', '#7c2f18'],
            top: ['#8ab4fa', '#5688df', '#3960ab'],
            eye: ['#4fae84', '#1d5640'],
            lip: '#c4584f',
        },
        review: {
            skin: ['#e6b58c', '#cb9368', '#a66f48', '#7d4e30'],
            hair: ['#6d4a36', '#402a1e', '#2a1a12', '#190f0a'],
            top: ['#bb9ff0', '#9474d4', '#674aa3'],
            eye: ['#6a4022', '#2b170a'],
            lip: '#9c4c40',
        },
        test: {
            skin: ['#fbd3ac', '#e9b48a', '#c88a62', '#a1683f'],
            hair: ['#fbe39a', '#e3b95a', '#b98a35', '#8a6222'],
            top: ['#f7a284', '#e07a5f', '#ab5039'],
            eye: ['#5b98c9', '#234f78'],
            lip: '#b9534a',
        },
        ops: {
            skin: ['#f7cfa8', '#e4b189', '#c1875f', '#97633f'],
            hair: ['#a58868', '#7a6049', '#584332', '#3b2c20'],
            top: ['#939cb0', '#6b7386', '#4a5163'],
            eye: ['#6b8fb0', '#2a435c'],
            lip: '#9c5145',
            cap: ['#ee8c80', '#d05750', '#9c3836', '#f4ece4'],
        },
        security: {
            skin: ['#9c6747', '#7b4b32', '#5c3522', '#402315'],
            hair: ['#f0f3f8', '#c0c7d4', '#8e97a8', '#646d7e'],
            top: ['#5c83c6', '#34558f', '#213a68'],
            eye: ['#54331f', '#180c06'],
            lip: '#6a342a',
        },
    }
    const ROLES = Object.keys(R)
    const P = (s) => new Path2D(s)
    const HEAD =
        'M29 42Q28 23 50 23Q72 23 71 42L70 53Q68 63 60 68Q55 71 50 71Q45 71 40 68Q32 63 30 53Z'
    const SH = 'M11 92Q12 77 27 74L40 71Q50 79 60 71L73 74Q88 77 89 92Z'
    function el(g, x, y, a, b, c, rot) {
        g.fillStyle = c
        g.beginPath()
        g.ellipse(x, y, a, b, rot || 0, 0, 7)
        g.fill()
    }
    function fp(g, s, c) {
        g.fillStyle = c
        g.fill(P(s))
    }
    function st(g, s, c, w) {
        g.strokeStyle = c
        g.lineWidth = w
        g.lineCap = 'round'
        g.lineJoin = 'round'
        g.stroke(P(s))
    }
    function clip(g, s, fn) {
        g.save()
        g.clip(P(s))
        fn()
        g.restore()
    }
    const CURLS = [
        [29, 39, 9],
        [27, 29, 9],
        [33, 20, 9],
        [43, 15, 9],
        [54, 14, 9],
        [65, 18, 9],
        [72, 27, 9],
        [73, 38, 9],
        [36, 28, 9],
        [48, 24, 10],
        [60, 26, 9],
    ]
    function backHair(g, k, c) {
        const h = c.hair
        if (k === 'frontend') {
            fp(
                g,
                'M22 40Q20 15 50 14Q80 15 78 40Q79 52 82 62Q86 74 79 86L66 84L34 84L21 86Q14 74 18 62Q21 52 22 40Z',
                h[2]
            )
            st(g, 'M25 46Q24 60 22 70Q21 78 25 83M75 46Q76 60 78 70Q79 78 75 83', h[3], 2)
        }
        if (k === 'test')
            fp(g, 'M23 40Q21 15 50 14Q79 15 77 40L79 66Q73 73 66 71L34 71Q27 73 21 66Z', h[2])
        if (k === 'review') for (const [x, y, r] of CURLS) el(g, x, y + 1, r + 1, r + 1, h[2])
        if (k === 'plan') {
            el(g, 50, 9, 11, 9, h[1])
            el(g, 50, 12, 10, 6, h[2])
            el(g, 47, 5, 5, 2.6, h[0], -0.3)
            st(g, 'M42 8Q50 2 58 9', h[2], 1.4)
        }
    }
    function clothes(g, k, c) {
        const t = c.top
        fp(g, SH, t[1])
        clip(g, SH, () => {
            fp(g, 'M60 70L92 74L92 94L70 94Q72 82 60 70Z', t[2])
            fp(g, 'M14 82Q18 77 28 76L38 74L34 78Q22 79 17 87Z', t[0])
            st(g, 'M26 94Q27 86 24 82M74 94Q73 86 76 82', t[2], 2)
        })
        fp(g, 'M41 60L59 60L59 73Q50 81 41 73Z', c.skin[2])
        fp(g, 'M41 66Q50 75 59 66L59 62L41 62Z', c.skin[3])
        if (k === 'plan') {
            st(g, 'M39 72Q50 83 61 72', t[0], 4)
            st(g, 'M39 75Q50 86 61 75', t[2], 1.4)
            for (const x of [32, 50, 68]) st(g, `M${x} 86L${x} 94`, t[2], 1.6)
        }
        if (k === 'backend') {
            fp(g, 'M36 72Q50 88 64 72L70 76Q52 94 30 76Z', t[2])
            st(g, 'M37 73Q50 86 63 73', t[0], 2.4)
            st(g, 'M44 81L44 91M56 81L56 91', '#e6f6ee', 2)
        }
        if (k === 'frontend') {
            st(g, 'M38 72Q50 84 62 72', '#eaf2ff', 3.4)
            el(g, 50, 87, 3.4, 3, '#ffd36a')
        }
        if (k === 'review') {
            fp(g, 'M38 71L50 81L44 88L33 75Z', '#f5f0ff')
            fp(g, 'M62 71L50 81L56 88L67 75Z', '#d9cdf2')
            st(g, 'M50 82L50 94', t[2], 2)
            el(g, 50, 88, 1.5, 1.5, '#f5f0ff')
        }
        if (k === 'test') {
            fp(g, 'M34 73L42 71Q50 80 58 71L66 73L66 94L34 94Z', '#fbe9dd')
            fp(g, 'M58 76L66 73L66 94L58 94Z', '#e7cbb9')
            fp(g, 'M20 76L36 72L38 94L14 94Z', t[1])
            fp(g, 'M80 76L64 72L62 94L86 94Z', t[2])
            st(g, 'M36 74L38 92', t[0], 1.6)
        }
        if (k === 'ops') {
            fp(g, 'M38 71L50 80L45 87L32 75Z', t[0])
            fp(g, 'M62 71L50 80L55 87L68 75Z', t[2])
            fp(g, 'M23 82L36 82L36 92L23 92Z', t[2])
            st(g, 'M23 82.5L36 82.5', t[0], 1.6)
            st(g, 'M29 79L29 85', '#ffd36a', 2)
        }
        if (k === 'security') {
            fp(g, 'M39 71L50 92L61 71L56 70L50 76L44 70Z', '#e9eef7')
            fp(g, 'M48 78L52 78L53.5 92L46.5 92Z', '#1a2747')
            fp(g, 'M39 71L49 92L36 92L31 75Z', t[1])
            fp(g, 'M61 71L51 92L64 92L69 75Z', t[2])
            st(g, 'M39 71L48 91', t[0], 1.8)
            fp(g, 'M69 79L77 79L77 85Q73 90 69 85Z', '#ffd15c')
            fp(g, 'M73 79L77 79L77 85L73 88Z', '#c8922e')
        }
    }
    function face(g, k, c) {
        const s = c.skin
        el(g, 28, 48, 4.6, 6.4, s[1])
        el(g, 72, 48, 4.6, 6.4, s[2])
        el(g, 28.4, 49, 2.2, 3.6, s[2])
        el(g, 71.6, 49, 2.2, 3.6, s[3])
        fp(g, HEAD, s[1])
        clip(g, HEAD, () => {
            fp(g, 'M72 22L62 26Q68 44 63 56Q58 66 44 70L52 74L76 66Z', s[2])
            el(g, 38, 44, 9, 10, s[0], 0.2)
            if (k === 'ops') {
                fp(
                    g,
                    'M28 47L33 47Q34 57 41 57Q50 53 59 57Q66 57 67 47L73 47L72 74L28 74Z',
                    c.hair[1]
                )
                fp(g, 'M60 56Q66 57 67 47L73 47L72 74L52 74Q62 68 60 56Z', c.hair[2])
                st(g, 'M36 63L38 67M45 66L45 70M55 66L55 70M33 56L35 59', c.hair[0], 1.3)
            }
            if (k === 'security') {
                fp(
                    g,
                    'M28 46L31 46Q33 60 41 60Q44 57 50 57Q56 57 59 60Q67 60 69 46L73 46L72 74L28 74Z',
                    c.hair[2]
                )
                fp(g, 'M29 48L31 48Q33 61 42 62Q41 69 48 71L36 70Z', c.hair[1])
                fp(g, 'M41 60Q50 55 59 60L57 63Q50 59 43 63Z', c.hair[1])
            }
            el(
                g,
                36,
                55,
                5,
                3,
                k === 'backend' || k === 'security' ? 'rgba(190,80,60,.28)' : 'rgba(240,110,95,.36)'
            )
            el(
                g,
                64,
                55,
                5,
                3,
                k === 'backend' || k === 'security' ? 'rgba(190,80,60,.2)' : 'rgba(230,95,85,.3)'
            )
        })
        if (k === 'frontend')
            for (const [x, y] of [
                [34, 52],
                [38, 53.5],
                [62, 53.5],
                [66, 52],
                [47, 52],
                [53, 52],
            ])
                el(g, x, y, 0.8, 0.8, s[2])
    }
    function eyes(g, k, c, o) {
        const e = o.eye || 1,
            lx = (o.lx || 0) * 2,
            ly = (o.ly || 0) * 1.4,
            wink = o.wink
        for (const [x, i] of [
            [40.5, 0],
            [59.5, 1],
        ]) {
            const y = 46.5
            if (o.blink || (wink && i)) {
                st(
                    g,
                    `M${x - 4.5 * e} ${y + 1}Q${x} ${y + 4} ${x + 4.5 * e} ${y + 1}`,
                    c.hair[3] === '#646d7e' ? '#24160f' : c.hair[3],
                    2
                )
            } else {
                el(g, x, y, 4.9 * e, 5.6 * e, '#fffdf8')
                g.save()
                g.beginPath()
                g.ellipse(x, y, 4.9 * e, 5.6 * e, 0, 0, 7)
                g.clip()
                el(g, x + lx, y + 0.7 + ly, 3.7 * e, 4.6 * e, c.eye[0])
                el(g, x + lx, y - 0.6 + ly, 3.7 * e, 3.4 * e, c.eye[1])
                el(g, x + lx, y + 0.6 + ly, 1.9 * e, 2.3 * e, '#140b08')
                el(g, x - 1.5 * e + lx, y - 1.8 * e + ly, 1.5 * e, 1.6 * e, '#fff')
                el(g, x + 1.5 * e + lx, y + 2.4 * e + ly, 0.8 * e, 0.8 * e, 'rgba(255,255,255,.75)')
                g.restore()
                st(
                    g,
                    `M${x - 5.2 * e} ${y - 2.4 * e}Q${x} ${y - 8 * e} ${x + 5.2 * e} ${y - 2.4 * e}`,
                    '#22130d',
                    1.9
                )
                if (k === 'plan' || k === 'frontend' || k === 'test')
                    st(
                        g,
                        i
                            ? `M${x + 5.2 * e} ${y - 2.4 * e}L${x + 7 * e} ${y - 4.6 * e}`
                            : `M${x - 5.2 * e} ${y - 2.4 * e}L${x - 7 * e} ${y - 4.6 * e}`,
                        '#22130d',
                        1.6
                    )
            }
            const by = y - 10.5 * e - (o.brow || 0)
            st(
                g,
                i
                    ? `M${x - 4.6} ${by}Q${x + 1} ${by - 2.2} ${x + 5.4} ${by + 0.8}`
                    : `M${x - 5.4} ${by + 0.8}Q${x - 1} ${by - 2.2} ${x + 4.6} ${by}`,
                c.hair[k === 'security' ? 1 : k === 'test' ? 2 : 2],
                k === 'ops' || k === 'backend' ? 2.8 : 2.1
            )
        }
        st(g, 'M50 51Q52.4 55 49.4 55.6', c.skin[3], 1.5)
        if (o.talk) {
            fp(g, 'M44.5 60Q50 59 55.5 60Q55 67 50 67Q45 67 44.5 60Z', '#6b241f')
            fp(g, 'M46 60.4L54 60.4L53.4 62L46.6 62Z', '#fff')
        } else if (o.smile) {
            fp(g, 'M43 59.5Q50 61.5 57 59.5Q56 66.5 50 66.5Q44 66.5 43 59.5Z', '#7a2c26')
            fp(g, 'M44 60.2Q50 61.8 56 60.2L55.2 62.6Q50 63.8 44.8 62.6Z', '#fff')
        } else {
            st(
                g,
                'M44.5 61Q50 65.4 55.5 61',
                k === 'ops' || k === 'security' ? '#f0b9a0' : c.lip,
                k === 'ops' || k === 'security' ? 1.8 : 1.9
            )
        }
    }
    function frontHair(g, k, c) {
        const h = c.hair
        if (k === 'plan') {
            const f =
                'M26 47Q22 17 50 16Q78 17 74 47Q72 43 71 38Q66 34 60 28Q50 37 31 38Q28 42 26 47Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                fp(g, 'M60 15L80 20L78 50L70 38Q66 24 60 15Z', h[2])
                st(g, 'M33 26Q42 19 54 20M30 32Q38 27 50 27', h[0], 2.6)
                st(g, 'M60 28Q52 34 40 36', h[3], 1.4)
            })
            st(g, 'M42 17Q50 13 58 17', '#f2bb55', 3.4)
            st(g, 'M27 46Q26 54 28 60', h[1], 2.4)
            st(g, 'M73 46Q74 54 72 60', h[2], 2.4)
        }
        if (k === 'backend') {
            const f = 'M27 43Q25 19 50 18Q75 19 73 43L70 37Q69 31 63 30L37 30Q31 31 30 37Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                st(g, 'M36 23Q46 19 58 22', h[0], 2.4)
                st(g, 'M31 36L31 42M69 36L69 42', h[2], 4)
            })
            st(g, 'M24 42Q22 9 50 9Q78 9 76 42', '#c9c6d4', 6.4)
            st(g, 'M24 40Q22 8 50 8Q76 8 76 38', '#f7f5fb', 4)
            for (const [x, a] of [
                [18, 0],
                [72, 1],
            ]) {
                g.fillStyle = a ? '#c9c6d4' : '#f7f5fb'
                g.beginPath()
                g.roundRect(x, 37, 10, 20, 4)
                g.fill()
                g.fillStyle = a ? '#c95b54' : '#f07d74'
                g.beginPath()
                g.roundRect(a ? 77 : 18, 40, 5, 14, 2.4)
                g.fill()
            }
            st(g, 'M22 57Q24 66 38 65.5', '#3a3742', 1.8)
            el(g, 39, 65.5, 2.6, 1.9, '#22202a')
        }
        if (k === 'frontend') {
            const f =
                'M24 52Q20 15 50 14Q80 15 76 52Q73 44 71 38Q66 34 58 24Q52 35 33 39Q27 44 24 52Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                fp(g, 'M60 13L82 18L80 54L71 38Q68 26 60 13Z', h[2])
                st(g, 'M30 28Q38 19 52 19M28 35Q36 28 48 27', h[0], 2.8)
                st(g, 'M58 24Q50 33 38 36', h[3], 1.4)
            })
            fp(g, 'M24 46Q22 60 18 68Q17 78 24 84Q30 80 28 72Q26 62 29 52Z', h[1])
            fp(g, 'M76 46Q78 60 82 68Q83 78 76 84Q70 80 72 72Q74 62 71 52Z', h[2])
            st(g, 'M23 58Q20 68 22 77M26 64Q24 72 26 79', h[0], 1.8)
        }
        if (k === 'review') {
            for (const [x, y, r] of CURLS.slice(0, 8)) {
                el(g, x, y, r, r, x > 60 ? h[2] : h[1])
            }
            for (const [x, y, r] of [
                [34, 29, 7],
                [44, 25, 8],
                [55, 25, 8],
                [65, 30, 7],
            ])
                el(g, x, y, r, r * 0.9, h[1])
            for (const [x, y] of [
                [31, 22],
                [41, 16],
                [52, 14],
                [29, 33],
                [43, 25],
                [56, 23],
                [36, 29],
            ])
                st(g, `M${x - 3} ${y}Q${x} ${y - 4} ${x + 3} ${y - 1}`, h[0], 1.8)
            for (const [x, y] of [
                [38, 21],
                [50, 20],
                [61, 20],
                [67, 27],
                [33, 36],
                [68, 36],
            ])
                st(g, `M${x - 2} ${y + 2}Q${x} ${y + 4} ${x + 3} ${y + 1}`, h[3], 1.5)
        }
        if (k === 'test') {
            const f =
                'M24 50Q20 15 50 14Q80 15 76 50Q74 42 72 38L70 38L66 37L64 39L57 37L54 40L47 37L43 40L37 37L33 40L29 39Q26 44 24 50Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                fp(g, 'M62 13L82 18L80 54L71 38Q70 26 62 13Z', h[2])
                st(g, 'M28 29Q42 20 66 24', h[0], 3.4)
                st(g, 'M43 39Q42 33 44 29M55 39Q56 33 55 30M66 37Q67 33 65 30', h[2], 1.4)
            })
            fp(g, 'M24 44L29 42Q29 58 31 66Q27 70 22 66Z', h[1])
            fp(g, 'M76 44L71 42Q71 58 69 66Q73 70 78 66Z', h[2])
            st(g, 'M25 48L25 61', h[0], 1.8)
            g.save()
            g.translate(68, 33)
            g.rotate(0.5)
            g.fillStyle = '#4fc3a1'
            g.beginPath()
            g.roundRect(-5, -1.6, 10, 3.4, 1.6)
            g.fill()
            g.restore()
        }
        if (k === 'ops') {
            const p = c.cap,
                f = 'M26 37Q24 12 50 11Q76 12 74 37Z'
            st(g, 'M28 39L28 46M72 39L72 46', h[1], 4)
            fp(g, f, p[1])
            clip(g, f, () => {
                fp(g, 'M60 9L80 12L78 40L64 40Q70 22 60 9Z', p[2])
                st(g, 'M33 24Q36 16 46 14', p[0], 3)
                st(g, 'M50 11L50 36', p[2], 1.2)
            })
            fp(g, 'M40 19Q50 15 60 19L60 31L40 31Z', p[3])
            st(g, 'M50 21L50 29M46.5 23L53.5 27M53.5 23L46.5 27', p[1], 1.5)
            fp(g, 'M21 38Q50 27 79 38Q80 42 76 42Q50 34 24 42Q20 42 21 38Z', p[2])
            st(g, 'M24 38Q50 29 74 37.4', p[0], 1.5)
            el(g, 50, 11.4, 2.6, 1.4, p[2])
        }
        if (k === 'security') {
            const f =
                'M27 45Q23 18 44 17Q50 12 62 16Q77 19 73 45L70 38Q69 31 62 31Q48 34 37 28Q31 32 30 38Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                fp(g, 'M62 14L80 18L78 48L70 38Q71 25 62 14Z', h[2])
                st(g, 'M36 24Q44 18 58 20M42 28Q52 30 62 26', h[0], 2.4)
                st(g, 'M37 28Q46 24 60 25', h[2], 1.3)
            })
            st(g, 'M73 50Q77 55 74 60Q71 64 74 69', '#e9eef7', 1.3)
            el(g, 72.6, 49, 1.8, 2, '#e9eef7')
        }
    }
    function hands(g, c, o) {
        const s = c.skin
        for (const [x, a] of [
            [20, 0],
            [80, 1],
        ]) {
            if (o.wave && a) {
                continue
            }
            g.fillStyle = s[3]
            g.beginPath()
            g.roundRect(x - 8, 84.5, 16, 10, 4.5)
            g.fill()
            g.fillStyle = s[a ? 2 : 1]
            g.beginPath()
            g.roundRect(x - 8, 83.6, 16, 9, 4.5)
            g.fill()
            if (!a) {
                g.fillStyle = s[0]
                g.beginPath()
                g.roundRect(x - 6, 84.4, 10, 2.6, 1.3)
                g.fill()
            }
            for (const d of [-3.4, 0.4, 4.2]) st(g, `M${x + d} 88.5L${x + d} 91.6`, s[3], 1.1)
        }
        if (o.wave) {
            const t = o.wave === 2 ? 0.28 : -0.12
            g.save()
            g.translate(87, 82)
            g.rotate(t)
            g.fillStyle = c.top[2]
            g.beginPath()
            g.roundRect(-5, -14, 10, 20, 4)
            g.fill()
            g.fillStyle = s[1]
            g.beginPath()
            g.roundRect(-6, -26, 12, 13, 5)
            g.fill()
            for (const d of [-4.2, -1.4, 1.4, 4.2]) st(g, `M${d} -24L${d * 1.25} -31`, s[1], 2.5)
            st(g, 'M-5 -18L-9 -22', s[1], 2.6)
            g.restore()
        }
    }
    function vec(g, k, o = {}) {
        const c = R[k],
            h = o.head || 1
        g.save()
        const bob = o.bob || 0
        g.save()
        g.translate(50, 74)
        g.scale(h, h)
        g.translate(-50, -74 + bob * 0.6)
        backHair(g, k, c)
        g.restore()
        g.save()
        if (h > 1) {
            g.translate(50, 92)
            g.scale(0.9, 0.84)
            g.translate(-50, -92)
        }
        g.translate(0, bob * 0.3)
        clothes(g, k, c)
        g.restore()
        g.save()
        g.translate(50, 74)
        g.scale(h, h)
        g.rotate((o.tilt || 0) * 0.05)
        g.translate(-50, -74 + bob)
        face(g, k, c)
        eyes(g, k, c, o)
        frontHair(g, k, c)
        g.restore()
        if (!o.nohands) hands(g, c, o)
        g.restore()
    }
    // smooth picture to a pixel grid: the colour in the middle of each cell, few colours, dark outline
    const cv = (w, h) => {
        const c = document.createElement('canvas')
        c.width = w
        c.height = h || w
        return c
    }
    const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16))
    function pal(k) {
        const c = R[k],
            a = []
        for (const q of Object.values(c))
            (Array.isArray(q) ? q : [q]).forEach((x) => a.push(hex(x)))
        for (const x of [
            '#fffdf8',
            '#140b08',
            '#22130d',
            '#f7f5fb',
            '#c9c6d4',
            '#f07d74',
            '#c95b54',
            '#23202b',
            '#ffd15c',
            '#c8922e',
            '#e9eef7',
            '#4fc3a1',
            '#eaf2ff',
            '#f5f0ff',
            '#d9cdf2',
            '#fbe9dd',
            '#e7cbb9',
            '#1a2747',
            '#3a3742',
            '#ffd36a',
            '#f2bb55',
            '#7a2c26',
            '#6b241f',
            '#8e97a8',
            '#8ab4fa',
            '#d05750',
            '#ee8c80',
        ])
            a.push(hex(x))
        const s = c.skin.map(hex)
        a.push(s[1].map((v, i) => Math.round(v * 0.72 + [238, 108, 94][i] * 0.28)))
        return a
    }
    const cache = new Map()
    function pixel(k, N, o = {}) {
        const key = [k, N, JSON.stringify(o)].join()
        if (cache.has(key)) return cache.get(key)
        const S = 12,
            big = cv(N * S),
            b = big.getContext('2d', { willReadFrequently: true }),
            u = (N * S) / 104
        b.scale(u, u)
        b.translate(2, o.head > 1 ? 8 : 5)
        if (o.head > 1) b.scale(1, 0.955)
        vec(b, k, { ...o })
        const d = b.getImageData(0, 0, N * S, N * S).data,
            c = cv(N),
            g = c.getContext('2d'),
            im = g.createImageData(N, N),
            p = pal(k)
        for (let y = 0; y < N; y++)
            for (let x = 0; x < N; x++) {
                // the most common colour of a few points
                const v = {}
                let best = -1,
                    n = 0,
                    al = 0
                for (let j = 2; j < S; j += 3)
                    for (let i = 2; i < S; i += 3) {
                        const q = ((y * S + j) * N * S + x * S + i) * 4
                        if (d[q + 3] < 128) continue
                        al++
                        let m = 0,
                            md = 1e9
                        for (let z = 0; z < p.length; z++) {
                            const e =
                                (p[z][0] - d[q]) ** 2 +
                                (p[z][1] - d[q + 1]) ** 2 * 1.5 +
                                (p[z][2] - d[q + 2]) ** 2
                            if (e < md) {
                                md = e
                                m = z
                            }
                        }
                        v[m] = (v[m] || 0) + 1
                        if (v[m] > n) {
                            n = v[m]
                            best = m
                        }
                    }
                if (al >= 8) {
                    const q = (y * N + x) * 4
                    im.data[q] = p[best][0]
                    im.data[q + 1] = p[best][1]
                    im.data[q + 2] = p[best][2]
                    im.data[q + 3] = 255
                }
            }
        g.putImageData(im, 0, 0)
        if (o.line !== 0) {
            const a = g.getImageData(0, 0, N, N).data,
                on = (x, y) => x >= 0 && y >= 0 && x < N && y < N && a[(y * N + x) * 4 + 3] > 0
            const pts = []
            for (let y = 0; y < N; y++)
                for (let x = 0; x < N; x++)
                    if (!on(x, y)) {
                        const nb = [
                            [x - 1, y],
                            [x + 1, y],
                            [x, y - 1],
                            [x, y + 1],
                        ].find(([i, j]) => on(i, j))
                        if (nb) pts.push([x, y, nb])
                    }
            for (const [x, y, [i, j]] of pts) {
                const q = (j * N + i) * 4
                g.fillStyle = `rgb(${(a[q] * 0.26 + 8) | 0},${(a[q + 1] * 0.2 + 6) | 0},${(a[q + 2] * 0.24 + 12) | 0})`
                g.fillRect(x, y, 1, 1)
            }
        }
        cache.set(key, c)
        return c
    }
    // any drawing to a w x h pixel grid, in the colours of one person, with the same dark outline
    function raster(k, W, H, draw, extra) {
        const S = 8,
            big = cv(W * S, H * S),
            b = big.getContext('2d', { willReadFrequently: true })
        b.scale(S, S)
        draw(b)
        const d = b.getImageData(0, 0, W * S, H * S).data,
            c = cv(W, H),
            g = c.getContext('2d'),
            im = g.createImageData(W, H),
            p = (k ? pal(k) : []).concat((extra || []).map(hex))
        for (let y = 0; y < H; y++)
            for (let x = 0; x < W; x++) {
                const v = {}
                let best = -1,
                    n = 0,
                    al = 0
                for (let j = 1; j < S; j += 2)
                    for (let i = 1; i < S; i += 2) {
                        const q = ((y * S + j) * W * S + x * S + i) * 4
                        if (d[q + 3] < 128) continue
                        al++
                        let m = 0,
                            md = 1e9
                        for (let z = 0; z < p.length; z++) {
                            const e =
                                (p[z][0] - d[q]) ** 2 +
                                (p[z][1] - d[q + 1]) ** 2 * 1.5 +
                                (p[z][2] - d[q + 2]) ** 2
                            if (e < md) {
                                md = e
                                m = z
                            }
                        }
                        v[m] = (v[m] || 0) + 1
                        if (v[m] > n) {
                            n = v[m]
                            best = m
                        }
                    }
                if (al >= 8) {
                    const q = (y * W + x) * 4
                    im.data[q] = p[best][0]
                    im.data[q + 1] = p[best][1]
                    im.data[q + 2] = p[best][2]
                    im.data[q + 3] = 255
                }
            }
        g.putImageData(im, 0, 0)
        return c
    }
    function outline(c) {
        const g = c.getContext('2d'),
            W = c.width,
            H = c.height,
            a = g.getImageData(0, 0, W, H).data,
            on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && a[(y * W + x) * 4 + 3] > 0,
            pts = []
        for (let y = 0; y < H; y++)
            for (let x = 0; x < W; x++)
                if (!on(x, y)) {
                    const nb = [
                        [x - 1, y],
                        [x + 1, y],
                        [x, y - 1],
                        [x, y + 1],
                    ].find(([i, j]) => on(i, j))
                    if (nb) pts.push([x, y, nb])
                }
        for (const [x, y, [i, j]] of pts) {
            const q = (j * W + i) * 4
            g.fillStyle = `rgb(${(a[q] * 0.26 + 8) | 0},${(a[q + 1] * 0.2 + 6) | 0},${(a[q + 2] * 0.24 + 12) | 0})`
            g.fillRect(x, y, 1, 1)
        }
        return c
    }
    return {
        R,
        ROLES,
        vec,
        pixel,
        cv,
        cache,
        raster,
        outline,
        el,
        fp,
        st,
        clip,
        P,
        HEAD,
        CURLS,
        backHair,
        frontHair,
        face,
    }
})()
