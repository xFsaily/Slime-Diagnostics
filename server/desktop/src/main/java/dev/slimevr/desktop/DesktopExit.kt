package dev.slimevr.desktop

import java.io.BufferedReader
import java.io.IOException

internal fun awaitDesktopExit(ownedPipe: Boolean, input: BufferedReader = System.`in`.bufferedReader()): Boolean {
	while (true) {
		val line = try {
			input.readLine()
		} catch (_: IOException) {
			null
		}
		when (line) {
			"exit" -> return true
			null -> return ownedPipe
		}
	}
}
