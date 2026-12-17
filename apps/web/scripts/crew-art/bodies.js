// the whole people of the office in fine pixels: 40 x 60, with the heads of the C4 faces
window.BODY = (() => {
    const { R, raster, outline, el, fp, st, clip, CURLS, backHair, frontHair, face } = window.ART,
        cache = new Map()
    const PANTS = {
        plan: ['#5a6a92', '#42507a', '#303b5c'],
        backend: ['#4a5470', '#363e56', '#262c3e'],
        frontend: ['#5a6890', '#445076', '#323a58'],
        review: ['#5f5884', '#474266', '#33304b'],
        test: ['#5f6a90', '#485275', '#353c58'],
        ops: ['#5c6478', '#464d5e', '#333946'],
        security: ['#36405a', '#262e42', '#191e2c'],
    }
    const SHOE = {
        plan: ['#d9865c', '#a85a3a'],
        backend: ['#f7f5fb', '#c9c6d4'],
        frontend: ['#f7f5fb', '#c9c6d4'],
        review: ['#8a5634', '#5c3620'],
        test: ['#f7f5fb', '#c9c6d4'],
        ops: ['#a8693c', '#7c4a2a'],
        security: ['#34303c', '#17141c'],
    }
    const H = 0.405
    // front and back. head units: 100 wide, chin at 71
    function headOn(g, fn) {
        g.save()
        g.translate(20 - 50 * H, 30.4 - 71 * H)
        g.scale(H, H)
        fn()
        g.restore()
    }
    function upHead(g, k, c) {
        const h = c.hair,
            s = c.skin
        el(g, 28, 48, 4.6, 6.4, s[1])
        el(g, 72, 48, 4.6, 6.4, s[2])
        fp(g, 'M41 60L59 60L59 78L41 78Z', s[2])
        if (k === 'frontend' || k === 'test') {
            const b = k === 'frontend' ? 88 : 70,
                f = `M22 40Q20 14 50 14Q80 14 78 40L81 ${b - 6}Q76 ${b + 2} 66 ${b - 1}Q50 ${b + 3} 34 ${b - 1}Q24 ${b + 2} 19 ${b - 6}Z`
            fp(g, f, h[1])
            clip(g, f, () => {
                fp(g, `M62 12L84 18L84 ${b + 4}L66 ${b + 4}Q74 50 62 12Z`, h[2])
                st(g, 'M32 26Q44 18 60 21', h[0], 3.4)
                st(g, `M34 36Q29 56 31 ${b - 8}M48 34Q46 56 48 ${b - 6}`, h[0], 2)
                st(g, `M41 40Q39 60 41 ${b - 5}M58 38Q60 60 57 ${b - 5}`, h[2], 2)
            })
            if (k === 'test') el(g, 74, 36, 3, 2, '#4fc3a1', 0.4)
            return
        }
        const f = 'M25 46Q22 15 50 15Q78 15 75 46Q74 62 62 67Q50 70 38 67Q26 62 25 46Z'
        if (k === 'review') {
            fp(g, f, h[1])
            for (const [x, y, r] of [
                ...CURLS,
                [31, 50, 9],
                [69, 50, 9],
                [40, 60, 9],
                [60, 60, 9],
                [50, 44, 12],
            ])
                el(g, x, y, r, r, x > 60 ? h[2] : h[1])
            for (const [x, y] of [
                [33, 22],
                [45, 17],
                [40, 32],
                [53, 28],
                [34, 44],
                [48, 42],
                [42, 54],
                [56, 52],
            ])
                st(g, `M${x - 4} ${y}Q${x} ${y - 5} ${x + 4} ${y - 1}`, h[0], 2.4)
            for (const [x, y] of [
                [62, 38],
                [50, 50],
                [40, 40],
                [64, 56],
            ])
                st(g, `M${x - 3} ${y}Q${x} ${y + 4} ${x + 4} ${y}`, h[3], 2.2)
            return
        }
        fp(g, f, h[1])
        clip(g, f, () => {
            fp(g, 'M62 12L84 14L80 70L58 70Q72 44 62 12Z', h[2])
            st(g, 'M32 28Q42 20 56 22', h[0], 3.6)
        })
        if (k === 'plan') {
            clip(g, f, () => st(g, 'M34 58Q40 34 47 22M62 60Q60 36 54 22M48 62L50 24', h[2], 2))
            backHair(g, k, c)
            st(g, 'M41 18Q50 14 59 18', '#f2bb55', 4)
        }
        if (k === 'backend') {
            st(g, 'M24 42Q22 9 50 9Q78 9 76 42', '#c9c6d4', 7)
            st(g, 'M24 40Q22 8 50 8Q76 8 76 38', '#f7f5fb', 4.6)
            for (const [x, a] of [
                [16, 0],
                [73, 1],
            ]) {
                g.fillStyle = a ? '#c9c6d4' : '#f7f5fb'
                g.beginPath()
                g.roundRect(x, 36, 11, 22, 4)
                g.fill()
                g.fillStyle = a ? '#c95b54' : '#f07d74'
                g.fillRect(a ? x + 7 : x, 40, 4, 14)
            }
        }
        if (k === 'ops') {
            const p = c.cap,
                q = 'M25 44Q23 12 50 11Q77 12 75 44Z'
            fp(g, q, p[1])
            clip(g, q, () => {
                fp(g, 'M60 9L80 12L78 48L64 48Q71 24 60 9Z', p[2])
                st(g, 'M33 24Q37 16 47 14', p[0], 3.4)
            })
            st(g, 'M27 43L73 43', p[2], 3)
            fp(g, 'M41 44Q50 32 59 44Z', h[1])
        }
    }
    // looking right
    function sideHead(g, k, c, bl) {
        const h = c.hair,
            s = c.skin,
            hd =
                'M30 44Q28 20 52 20Q70 20 73 38L74 47L78 53L74 56Q75 68 62 71Q46 72 40 64Q31 58 30 44Z'
        fp(g, 'M42 60L58 60L58 78L42 78Z', s[2])
        if (k === 'frontend' || k === 'test')
            fp(
                g,
                `M22 40Q20 14 50 14L58 34L48 ${k === 'frontend' ? 88 : 70}L24 ${k === 'frontend' ? 90 : 71}Q17 70 22 40Z`,
                h[2]
            )
        fp(g, hd, s[1])
        clip(g, hd, () => {
            fp(g, 'M38 60Q54 70 76 60L72 76L36 76Z', s[2])
            el(g, 64, 42, 8, 8, s[0])
            el(g, 64, 57, 5, 3.6, k === 'backend' || k === 'security' ? s[2] : '#f3a791')
            if (k === 'ops' || k === 'security') {
                fp(
                    g,
                    `M42 46L48 46Q50 58 60 58L70 56L80 58L76 76L44 74Z`,
                    k === 'ops' ? h[1] : h[2]
                )
                fp(g, 'M62 57L78 56L76 60L62 61Z', k === 'ops' ? h[2] : h[1])
            }
        })
        if (bl) st(g, 'M62 49L71 49', s[3], 2.4)
        else {
            fp(g, 'M62 40Q71 38 71 46Q71 53 66 53Q62 53 62 46Z', '#fffdf8')
            fp(g, 'M66 40Q72 40 72 46Q72 53 68 53Q65 52 65 46Z', c.eye[1])
            el(g, 67.4, 43.6, 1.5, 1.7, '#fff')
            st(g, 'M61 40.5Q67 36.6 72 40', '#22130d', 2.2)
        }
        st(g, 'M62 34Q67 31 72 34', h[k === 'security' ? 1 : 2], 2.4)
        st(g, 'M69 62L74 61.4', c.lip, 2)
        el(g, 46, 50, 4.4, 6.2, s[1])
        el(g, 46, 51, 2.2, 3.4, s[2])
        if (k === 'plan' || k === 'frontend' || k === 'test') {
            const f =
                'M24 46Q20 14 50 14Q74 15 75 38Q68 36 64 30Q60 40 50 42L42 46Q42 58 36 62Q26 58 24 46Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                fp(g, 'M20 36L30 34Q32 54 42 64L20 64Z', h[2])
                st(g, 'M34 26Q46 18 60 22M36 36Q46 32 54 28', h[0], 3)
            })
            if (k === 'plan') {
                el(g, 26, 14, 11, 10, h[1])
                el(g, 27, 18, 8, 6, h[2])
                el(g, 23, 9, 5, 3, h[0], -0.4)
                st(g, 'M32 22Q36 18 38 14', '#f2bb55', 4)
            } else {
                const b = k === 'frontend' ? 88 : 69,
                    q = `M24 40L44 42Q46 58 44 ${b - 8}Q38 ${b + 2} 28 ${b - 1}Q20 ${b - 6} 22 60Z`
                fp(g, q, h[1])
                st(g, `M34 48Q32 60 34 ${b - 8}`, h[0], 2.4)
                st(g, `M27 48Q25 60 27 ${b - 8}`, h[2], 2.4)
                if (k === 'test') {
                    fp(g, 'M54 22L75 26L75 39L52 39Z', h[1])
                    st(g, 'M56 27L70 28', h[0], 2.4)
                    el(g, 52, 36, 4, 2, '#4fc3a1', -0.5)
                }
            }
        }
        if (k === 'backend') {
            const f = 'M28 46Q24 17 52 17Q73 18 73 34L62 32Q52 33 50 44L40 46L38 60Q29 56 28 46Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                st(g, 'M38 24Q48 19 60 22', h[0], 3)
                fp(g, 'M22 36L34 36L40 64L22 64Z', h[2])
            })
            st(g, 'M44 42Q43 20 51 13', '#c9c6d4', 7)
            st(g, 'M43 42Q42 20 50 13', '#f7f5fb', 4.4)
            g.fillStyle = '#f7f5fb'
            g.beginPath()
            g.roundRect(36, 38, 16, 22, 6)
            g.fill()
            g.fillStyle = '#f07d74'
            g.beginPath()
            g.roundRect(39, 42, 10, 14, 4)
            g.fill()
            st(g, 'M46 60Q52 68 66 65', '#3a3742', 2.2)
        }
        if (k === 'review') {
            for (const [x, y, r] of [
                [30, 44, 9],
                [28, 33, 9],
                [32, 22, 9],
                [43, 15, 9],
                [55, 15, 9],
                [65, 20, 8],
                [70, 28, 6],
                [36, 54, 8],
                [42, 34, 11],
                [54, 26, 9],
                [40, 46, 7],
            ])
                el(g, x, y, r, r, x < 31 ? h[2] : h[1])
            for (const [x, y] of [
                [36, 20],
                [48, 14],
                [60, 20],
                [36, 34],
                [48, 28],
                [34, 46],
            ])
                st(g, `M${x - 4} ${y}Q${x} ${y - 5} ${x + 4} ${y - 1}`, h[0], 2.4)
            st(g, 'M40 40Q44 44 48 38M54 32Q58 34 62 29', h[3], 2.2)
        }
        if (k === 'ops') {
            const p = c.cap
            fp(g, 'M28 36L44 36L44 54L40 62Q28 56 28 36Z', h[1])
            const q = 'M27 38Q24 12 50 11Q72 12 74 36Z'
            fp(g, q, p[1])
            clip(g, q, () => {
                fp(g, 'M22 14L36 14Q30 26 34 40L22 40Z', p[2])
                st(g, 'M42 19Q50 14 60 18', p[0], 3.4)
            })
            fp(g, 'M62 17Q70 20 73 30L63 31Z', p[3])
            fp(g, 'M60 33Q78 28 94 36Q95 40 90 40L60 39Z', p[2])
            st(g, 'M64 34Q78 31 90 36', p[0], 1.8)
        }
        if (k === 'security') {
            const f =
                'M27 46Q22 17 46 16Q72 13 74 34Q64 30 56 32Q48 34 48 46L41 46L40 62Q28 58 27 46Z'
            fp(g, f, h[1])
            clip(g, f, () => {
                fp(g, 'M20 32L32 30Q32 50 42 64L20 64Z', h[2])
                st(g, 'M36 24Q48 18 64 22M40 32Q50 27 62 27', h[0], 3)
            })
            st(g, 'M46 54Q42 60 46 66Q48 70 44 74', '#e9eef7', 2)
        }
    }
    function torso(g, k, c, dir, step) {
        const t = c.top,
            s = c.skin,
            p = PANTS[k],
            sh = SHOE[k],
            sw = [0, 1, 0, -1][step]
        if (dir === 'right') {
            const leg = (a, q, e) => {
                fp(g, `M16.6 43L22.6 43L${22 + a} 54L${17 + a} 54Z`, q)
                fp(
                    g,
                    `M${16.6 + a} 53.4L${22 + a} 53.4Q${25.4 + a} 54.6 ${25.4 + a} 57L${16.6 + a} 57Z`,
                    e[0]
                )
                fp(g, `M${16.6 + a} 56L${25.4 + a} 56L${25.4 + a} 57.4L${16.6 + a} 57.4Z`, e[1])
            }
            leg(-sw * 4, p[2], [sh[1], sh[1]])
            leg(sw * 4, p[0], sh)
            fp(g, `M18 33L21 33L${22 - sw * 4} 43L${19 - sw * 4} 44Z`, t[2])
            const f = 'M14 32Q15 29.6 20 29.6Q25 30 25.4 34L25 45L14.6 45Z'
            fp(g, f, t[1])
            clip(g, f, () => {
                fp(g, 'M12 28L17 28L17.6 46L12 46Z', t[2])
                fp(g, 'M12 43.6L28 43.6L28 46L12 46Z', t[2])
                fp(g, 'M21 29L26 30L26 33L22 33Z', t[0])
                if (k === 'security') {
                    fp(g, 'M23 29L27 29L27 38Z', '#e9eef7')
                }
                if (k === 'test') fp(g, 'M23 29L27 29L27 46L23.6 46Z', '#fbe9dd')
                if (k === 'review') fp(g, 'M22 29L26 29L25.6 33L22.6 32Z', '#f5f0ff')
                if (k === 'frontend') fp(g, 'M18 29L26 29L26 31L18 31Z', '#eaf2ff')
                if (k === 'plan') fp(g, 'M17 29L25 29L25 31.6L17 31.6Z', t[0])
            })
            if (k === 'backend') {
                fp(g, 'M13 30Q12 37 18 36.6L20 31Z', t[2])
                fp(g, 'M14 30.4Q14 35 18 35L19 31Z', t[0])
            }
            const ax = sw * 3.4
            fp(g, `M17.4 32Q21.6 31 22 34L${22.4 + ax} 41.4L${18.4 + ax} 42.4Z`, t[0])
            fp(g, `M17.4 33L19 33L${20 + ax} 42L${18.4 + ax} 42.4Z`, t[1])
            fp(g, `M${18.2 + ax} 40.4L${22.4 + ax} 39.6L${22.6 + ax} 41.4L${18.4 + ax} 42.2Z`, t[2])
            el(g, 20.8 + ax, 43.4, 2.1, 2, s[1])
            return
        }
        const up = dir === 'up',
            la = step === 1 ? 2 : 0,
            lb = step === 3 ? 2 : 0
        for (const [x, d, i] of [
            [12.8, la, 0],
            [20.4, lb, 1],
        ]) {
            fp(g, `M${x} 43L${x + 6.8} 43L${x + 6.2} ${55 - d}L${x + 0.4} ${55 - d}Z`, p[i ? 1 : 0])
            fp(
                g,
                `M${x + 4.8} 43L${x + 6.8} 43L${x + 6.2} ${54 - d}L${x + 4.4} ${54 - d}Z`,
                p[i ? 2 : 1]
            )
            fp(
                g,
                `M${x - 0.6} ${57.4 - d}Q${x - 0.8} ${53.6 - d} ${x + 3.2} ${53.4 - d}Q${x + 7} ${53.6 - d} ${x + 6.8} ${57.4 - d}Z`,
                sh[0]
            )
            fp(
                g,
                `M${x - 0.6} ${56 - d}L${x + 6.8} ${56 - d}L${x + 6.8} ${57.6 - d}L${x - 0.6} ${57.6 - d}Z`,
                sh[1]
            )
        }
        const f = 'M10.4 34Q11 30 16 29.6L24 29.6Q29 30 29.6 34L28 45.4L12 45.4Z'
        fp(g, f, t[1])
        clip(g, f, () => {
            fp(g, 'M24 28L31 28L31 46L23 46Q26 38 24 28Z', t[2])
            fp(g, 'M11 30L17 29L14.6 33L14 40L11 40Z', t[0])
            fp(g, 'M10 43.8L30 43.8L30 46L10 46Z', t[2])
            if (up) {
                if (k === 'backend') {
                    fp(g, 'M12 29L28 29Q28 37 20 38Q12 37 12 29Z', t[2])
                    fp(g, 'M14 29L25 29Q25 35 19.6 36Q14 35 14 29Z', t[0])
                } else st(g, 'M20 34L20 43', t[2], 0.9)
                return
            }
            fp(g, 'M17 28L23 28L23 31Q20 33.6 17 31Z', s[2])
            if (k === 'plan') {
                st(g, 'M15.6 30.4Q20 34.6 24.4 30.4', t[0], 1.6)
                st(g, 'M16.6 40.6L16.6 43M20 40.6L20 43M23.4 40.6L23.4 43', t[2], 0.9)
            }
            if (k === 'backend') {
                st(g, 'M14.6 30.6Q20 36.4 25.4 30.6', t[2], 2.4)
                st(g, 'M15.6 30Q20 34.6 24.4 30', t[0], 1.2)
                st(g, 'M18 34L18 39M22 34L22 39', '#e6f6ee', 1)
                fp(g, 'M15.6 39.6L24.4 39.6L25 43.6L15 43.6Z', t[2])
            }
            if (k === 'frontend') {
                st(g, 'M15.4 30Q20 34.6 24.6 30', '#eaf2ff', 1.6)
                fp(g, 'M18.6 35.4L21.4 35.4L21.4 38L18.6 38Z', '#ffd36a')
            }
            if (k === 'review') {
                fp(g, 'M15 29.6L20 33.4L17.4 36.4L13.6 31.6Z', '#f5f0ff')
                fp(g, 'M25 29.6L20 33.4L22.6 36.4L26.4 31.6Z', '#d9cdf2')
                st(g, 'M20 34L20 44', t[2], 1)
                for (const y of [37.5, 41]) fp(g, `M19.5 ${y}h1v1h-1Z`, '#f5f0ff')
            }
            if (k === 'test') {
                fp(g, 'M15.6 29L17 29Q20 33.6 23 29L24.4 29L24.6 46L15.4 46Z', '#fbe9dd')
                fp(g, 'M21.6 31L24.4 29L24.6 46L21.8 46Z', '#e7cbb9')
            }
            if (k === 'ops') {
                fp(g, 'M15.4 29.4L20 33L18 36L13.8 31.4Z', t[0])
                fp(g, 'M24.6 29.4L20 33L22 36L26.2 31.4Z', t[2])
                fp(g, 'M13.6 36.4h5v4.4h-5Z', t[2])
                fp(g, 'M13.6 36.4h5v1h-5Z', t[0])
                fp(g, 'M15.4 34.8h1.4v3h-1.4Z', '#ffd36a')
            }
            if (k === 'security') {
                fp(g, 'M15.6 29L20 38.6L24.4 29Z', '#e9eef7')
                fp(g, 'M19 31.4L21 31.4L21.8 38L20 40L18.2 38Z', '#1a2747')
                st(g, 'M15.4 30L19.4 40', t[0], 1)
                fp(g, 'M23.4 35h3.4v3l-1.7 1.6l-1.7 -1.6Z', '#ffd15c')
            }
        })
        for (const [x, i, d] of [
            [9, 0, lb],
            [27, 1, la],
        ]) {
            fp(
                g,
                i
                    ? `M${x} 32Q31 31.4 31.4 35L31.6 ${41 - d}L${x + 0.8} ${41 - d}Z`
                    : `M13 32Q9 31.4 8.6 35L8.4 ${41 - d}L12.2 ${41 - d}Z`,
                i ? t[2] : t[0]
            )
            if (!i) fp(g, `M11 33L13 33L12.2 ${41 - d}L10.6 ${41 - d}Z`, t[1])
            el(g, i ? 29.8 : 10.2, 42 - d, 2.1, 2.2, s[i ? 2 : 1])
        }
    }
    return (k, dir, step, blink) => {
        const key = [k, dir, step, blink].join()
        let c = cache.get(key)
        if (c) return c
        const q = R[k]
        if (dir === 'left') {
            const a = window.BODY(k, 'right', step, blink)
            c = window.ART.cv(40, 60)
            const g = c.getContext('2d')
            g.translate(40, 0)
            g.scale(-1, 1)
            g.drawImage(a, 0, 0)
            cache.set(key, c)
            return c
        }
        c = raster(
            k,
            40,
            60,
            (g) => {
                const bob = step % 2 ? -0.5 : 0
                g.translate(0, bob)
                if (dir !== 'up')
                    headOn(g, () => {
                        if (dir === 'down') backHair(g, k, q)
                    })
                g.translate(0, -bob)
                torso(g, k, q, dir, step)
                g.translate(0, bob)
                headOn(g, () => {
                    if (dir === 'down') {
                        face(g, k, q, {})
                        frontHair(g, k, q)
                    } else if (dir === 'up') upHead(g, k, q)
                    else sideHead(g, k, q, blink)
                })
            },
            [...PANTS[k], ...SHOE[k], '#f3a791']
        )
        if (dir === 'down') {
            const g = c.getContext('2d'),
                r = (x, y, w, h, f) => {
                    g.fillStyle = f
                    g.fillRect(x, y, w, h)
                },
                y = 19,
                dk = k === 'backend' || k === 'security',
                lash = k === 'plan' || k === 'frontend' || k === 'test'
            for (const [x, i] of [
                [14, 0],
                [22, 1],
            ]) {
                if (blink) {
                    r(x, y + 3, 4, 1, q.skin[3])
                    continue
                }
                r(x, y, 4, 5, '#fffdf8')
                const ix = x + (i ? 0 : 1)
                r(ix, y, 3, 5, q.eye[0])
                r(ix, y, 3, 3, q.eye[1])
                r(ix + 1, y + 2, 1, 2, '#140b08')
                r(ix + (i ? 0 : 0), y + 1, 1, 1, '#fff')
                r(x, y - 1, 4, 1, '#3a2018')
                r(i ? x + 4 : x - 1, y - (lash ? 1 : 0), 1, 1, '#22130d')
                if (k !== 'test' && k !== 'ops')
                    r(x + (i ? 1 : 0), y - 3, 3, 1, q.hair[k === 'security' ? 1 : 2])
            }
            r(19, 25, 2, 1, q.skin[2])
            r(18, 27, 4, 1, dk || k === 'ops' ? '#b9755e' : q.lip)
            r(17, 26, 1, 1, dk || k === 'ops' ? '#b9755e' : q.lip)
            r(22, 26, 1, 1, dk || k === 'ops' ? '#b9755e' : q.lip)
        }
        outline(c)
        cache.set(key, c)
        return c
    }
})()
