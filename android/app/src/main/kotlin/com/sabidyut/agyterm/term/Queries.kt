package com.sabidyut.agyterm.term

private const val ESC = 0x1b.toByte()
private const val BEL = 0x07.toByte()

/**
 * The output asks the terminal something — its cursor position, colours, what it can do — or
 * asks the app to open a link: the page answers, and the program may be waiting for it. (Such
 * output goes to the page at once, also while the app is out of sight.)
 */
fun asksTerminal(b: ByteArray, n: Int): Boolean {
    fun at(i: Int) = if (i < n) b[i].toInt().toChar() else '\u0000'
    var i = 0
    while (i < n - 1) {
        if (b[i] != ESC) {
            i++
            continue
        }
        when (at(i + 1)) {
            '[' -> {
                var j = i + 2
                while (j < n && b[j] in 0x20..0x3f) j++
                val asks = when (at(j)) {
                    'c', 'n' -> true // device attributes, status / cursor position
                    'q' -> at(i + 2) == '>' // the terminal's name
                    'p' -> at(j - 1) == '$' // is this mode on?
                    'u' -> at(i + 2) == '?' // keyboard protocol
                    else -> false
                }
                if (asks) return true
                i = j
            }
            ']' -> {
                var j = i + 2
                while (j < n && b[j] != BEL && b[j] != ESC) j++
                val osc = String(b, i + 2, minOf(j - i - 2, 64), Charsets.ISO_8859_1)
                if (";?" in osc || osc.startsWith("7770;open") || osc.startsWith("7770;storage")) return true
                i = j
            }
            'P' -> return true // (requests for settings and capabilities)
            else -> i += 2
        }
    }
    return false
}
